import { deleteDoc, doc, getDoc, onSnapshot, serverTimestamp, setDoc, type Timestamp } from 'firebase/firestore'
import { activeFamily, familyCol } from './family'
import { commit } from './firestore'
import { familyKey, useLiveQuery } from './liveQuery'

// ---- Quản lý Prompt AI tuỳ chỉnh theo từng GIA ĐÌNH ----
// Lưu tại: families/{familyId}/aiPrompts/{promptId} { customBody, updatedAt, updatedByName }
// Rules: thành viên đọc được (máy ai gọi AI thì đọc bản tuỳ chỉnh của gia đình), CHỈ CHỦ GIA ĐÌNH sửa / reset.
// Nguyên tắc:
// - Chỉ lưu phần quy ước người dùng được phép sửa (`customBody`); khi Reset thì xoá tài liệu để quay về mặc định mới nhất trong code.
// - Phần mở đầu (`lockedBefore`) và phần định dạng JSON / đầu vào (`lockedAfter`, `inputPreview`) bị KHOÁ CỨNG trong code để không bao giờ hỏng parser.
// - Sau này nhóm (app con) nào thêm tính năng AI chỉ cần khai báo thêm 1 mục vào `AI_PROMPTS` là tự hiện trong màn Cài đặt của nhóm đó.

export type AiPromptId = 'note_unit' | 'baby_dish_ingredients' | 'baby_meal_photo_dishes' | 'baby_food_classify' | 'baby_weekly_review'
export type AiPromptApp = 'note' | 'baby'

export interface AiPromptDef {
  id: AiPromptId
  app: AiPromptApp
  title: string
  description: string
  lockedBefore: string
  defaultBody: string
  lockedAfter: string
  inputPreview: string
  extraNote?: string
}

export interface SavedAiPrompt {
  id: string
  customBody: string
  updatedAt: Date | null
  updatedByName: string
}

export const MAX_CUSTOM_PROMPT = 2000

export const AI_PROMPTS: AiPromptDef[] = [
  {
    id: 'note_unit',
    app: 'note',
    title: 'Xác định đơn vị tính',
    description: 'Quy ước đơn vị khi nhập số lượng sản phẩm trong ghi chú',
    lockedBefore:
      'Bạn là trợ lý đi chợ gia đình Việt Nam. Hãy xác định ĐƠN VỊ TÍNH ngắn gọn (1-2 từ tiếng Việt, chữ thường) cho từng mục trong danh sách sau.',
    defaultBody: [
      'Quy ước của gia đình:',
      '- Quả (bắp, bí đao, bí đỏ, su su, dưa leo, cà chua, chanh, ớt chuông, trái cây...): "trái"',
      '- Củ (cà rốt, khoai tây, khoai lang, củ cải, hành tây, tỏi, gừng...): "củ"',
      '- Rau ăn lá (cải ngọt, rau muống, mồng tơi, cải thìa, xà lách, hành lá, ngò...): "bó"',
      '- Thịt các loại (thịt bò, thịt heo, thịt gà, sườn, ba rọi, thịt bằm...): tính theo tiền -> "ngàn" (vd số lượng 50 nghĩa là 50 ngàn)',
      '- Cá (cá rô, cá lóc, cá thu, cá hồi...): "con" (nếu có ghi BHX / siêu thị / phi lê / khay thì "khay")',
      '- Tôm / mực / hải sản nhỏ: "ngàn" hoặc "khay" (nếu số lượng nhỏ <= 5 và không rõ giá thì "khay" hoặc "g")',
      '- Mì gói / đồ đóng gói dạng bịch: "bịch" (hoặc "gói"); trứng: "quả"; sữa hộp: "hộp" hoặc "lốc"; đậu hũ: "miếng"; bánh mì: "ổ"; gia vị lỏng: "chai"',
      '- Nếu mục KHÔNG PHẢI sản phẩm/thực phẩm mua sắm (vd việc nhà, đóng tiền, sửa đồ, gọi điện...) thì trả chuỗi rỗng "".',
    ].join('\n'),
    lockedAfter:
      'Chỉ trả về ĐÚNG 1 mảng JSON gồm các chuỗi đơn vị theo đúng thứ tự danh sách, độ dài bằng đúng số mục đầu vào. Không giải thích, không kèm số lượng.',
    inputPreview: 'Danh sách:\n1. <tên sản phẩm> (số lượng: <SL>)',
    extraNote:
      'Thay đổi áp dụng cho các món mới chưa nhớ đơn vị. Món cũ đã từng lưu đơn vị trong Thẻ ghi chú vẫn giữ đơn vị cũ trừ khi bạn sửa trên thẻ hoặc xoá bộ nhớ đơn vị bên dưới.',
  },
  {
    id: 'baby_dish_ingredients',
    app: 'baby',
    title: 'Trích xuất nguyên liệu món ăn',
    description: 'Quy tắc tách nguyên liệu từ tên món ở Thực đơn ăn dặm',
    lockedBefore:
      'Bạn là trợ lý lập thực đơn ăn dặm cho bé tại Việt Nam. Hãy đọc tên từng món ăn và trích xuất các NGUYÊN LIỆU CHÍNH có xuất hiện trong tên món nhưng CHƯA CÓ trong mục "đã có" của món đó.',
    defaultBody: [
      'Quy tắc bắt buộc:',
      '- CHỈ trích xuất nguyên liệu thực sự có nhắc đến trong tên món ăn (vd "Cháo thịt gà bầu" -> ["Thịt gà", "Bầu"]; "Súp tôm bí đỏ" đã có Tôm -> ["Bí đỏ"]).',
      '- KHÔNG lặp lại nguyên liệu đã có sẵn trong mục "đã có" (kể cả cách viết đồng nghĩa như "Gà" khi đã có "Thịt gà", hoặc "Bí ngô" khi đã có "Bí đỏ").',
      '- BỎ QUA từ chỉ cách chế biến / món nền chung (cháo, súp, canh, cơm, xào, hấp, luộc, chiên, nướng, nghiền, rây...) và từ loại thừa (quả, củ, trái, lá, miếng, lát...). Giữ lại ngũ cốc / tinh bột đặc biệt nếu có nêu trong tên (vd yến mạch, khoai lang, khoai tây, hạt sen, đậu xanh, bắp, nui, mì...).',
      '- KHÔNG tự suy diễn thêm gia vị phụ hay nguyên liệu không nêu trong tên món (không tự thêm gạo, nước, muối, đường, dầu ăn, hành nếu tên món không nhắc tới).',
      '- Nếu món không còn nguyên liệu mới nào hoặc tên món không nêu rõ nguyên liệu (vd "Bánh flan", "Cháo trắng", "Sữa chua") -> trả mảng rỗng [].',
      '- Viết hoa chữ cái đầu mỗi nguyên liệu, ngắn gọn, tự nhiên (vd "Thịt gà", "Bầu", "Cải bó xôi", "Cá hồi").',
    ].join('\n'),
    lockedAfter:
      'Chỉ trả về ĐÚNG 1 mảng JSON 2 chiều (mảng gồm các mảng chuỗi) theo đúng thứ tự danh sách món, độ dài bằng đúng số món đầu vào. Ví dụ: [["Thịt gà", "Bầu"], []]. Không giải thích thêm.',
    inputPreview:
      'Danh sách tên nguyên liệu gia đình đang dùng: <tự động lấy từ thực đơn>.\nDanh sách món ăn:\n1. <tên món> (đã có: <nguyên liệu hiện có>)',
  },
  {
    id: 'baby_meal_photo_dishes',
    app: 'baby',
    title: 'Nhận diện món ăn từ hình ảnh',
    description: 'Quy tắc AI nhìn ảnh buổi ăn dặm để tạo danh sách món ăn và nguyên liệu',
    lockedBefore:
      'Bạn là trợ lý lập thực đơn ăn dặm cho bé tại Việt Nam. Hãy quan sát các hình ảnh bữa ăn dặm được gửi kèm và liệt kê các MÓN ĂN cùng NGUYÊN LIỆU CHÍNH có trong bữa ăn đó.',
    defaultBody: [
      'Quy tắc nhận diện:',
      '- Liệt kê mỗi món ăn trong khay / bát thành 1 mục riêng (vd cháo, súp, rau củ hấp, thịt/cá, trái cây, bánh, sữa chua...).',
      '- Tên món ngắn gọn, tự nhiên bằng tiếng Việt, viết hoa chữ cái đầu (vd "Cháo thịt gà bí đỏ", "Bông cải xanh hấp", "Chuối chín").',
      '- Nếu có nhiều hình chụp cùng 1 bữa ăn (góc chụp khác nhau), hãy gộp lại thành 1 danh sách duy nhất, KHÔNG lặp lại món đã liệt kê.',
      '- Với mỗi món, liệt kê các nguyên liệu chính nhận thấy rõ (không tự thêm gia vị chung như nước, muối, dầu ăn).',
      '- Nếu món hoặc nguyên liệu trùng ý với danh sách quen thuộc của gia đình gửi kèm, ưu tiên dùng đúng cách viết trong danh sách đó.',
      '- Nếu ảnh không phải đồ ăn hoặc quá mờ không nhận diện được món nào thì trả mảng rỗng [].',
    ].join('\n'),
    lockedAfter:
      'Chỉ trả về ĐÚNG 1 mảng JSON gồm các object dạng {"name": "Tên món", "ingredients": ["Nguyên liệu 1", "Nguyên liệu 2"]}. Không giải thích thêm.',
    inputPreview:
      'Kèm 1–2 hình ảnh buổi ăn + danh sách món ăn và nguyên liệu quen thuộc của gia đình.',
  },
  {
    id: 'baby_food_classify',
    app: 'baby',
    title: 'Phân loại nhóm thực phẩm WHO',
    description: 'Quy tắc xếp nguyên liệu vào 8 nhóm thực phẩm WHO và đánh dấu giàu sắt',
    lockedBefore: [
      'Bạn là chuyên gia dinh dưỡng trẻ em. Phân loại từng thực phẩm (nguyên liệu hoặc tên món ăn dặm của bé tại Việt Nam) vào 8 NHÓM THỰC PHẨM của WHO:',
      '- "breastmilk": Sữa mẹ',
      '- "grain": Ngũ cốc, củ (gạo, mì, khoai…)',
      '- "legume": Đậu, hạt',
      '- "dairy": Sữa, chế phẩm sữa (sữa chua, phô mai, sữa công thức)',
      '- "meat": Thịt, cá, hải sản, nội tạng',
      '- "egg": Trứng',
      '- "vitA": Rau quả giàu vitamin A (cam, vàng, xanh đậm)',
      '- "fruitveg": Rau quả khác',
    ].join('\n'),
    defaultBody: [
      'Quy tắc phân loại:',
      '- 1 thực phẩm có thể thuộc nhiều nhóm nếu là món gồm nhiều thứ (vd "Cháo trứng" -> ["grain", "egg"]).',
      '- Gia vị, dầu ăn, nước, đường, muối -> [].',
      '- Sữa công thức -> ["dairy"].',
      '- Bí đỏ, cà rốt, khoai lang cam, rau ngót, cải bó xôi, xoài chín, đu đủ -> "vitA".',
      '- Trường "iron" = true nếu là thực phẩm GIÀU SẮT (thịt đỏ, gan, lòng đỏ trứng, cá, tôm, đậu, rau xanh đậm, ngũ cốc bổ sung sắt).',
    ].join('\n'),
    lockedAfter:
      'Chỉ trả về ĐÚNG 1 mảng JSON theo đúng thứ tự, độ dài bằng số thực phẩm, mỗi phần tử dạng {"groups": ["..."], "iron": true/false}. Không giải thích.',
    inputPreview: 'Danh sách:\n1. <tên nguyên liệu / món ăn>',
    extraNote:
      'Thay đổi áp dụng cho các nguyên liệu mới chưa từng phân loại. Muốn áp dụng quy tắc mới cho toàn bộ nguyên liệu cũ, hãy bấm xoá bộ nhớ phân loại bên dưới rồi đánh giá lại tuần.',
  },
  {
    id: 'baby_weekly_review',
    app: 'baby',
    title: 'Đánh giá & gợi ý dinh dưỡng tuần',
    description: 'Yêu cầu nhận xét và gợi ý món ăn bù nhóm thiếu ở màn Đánh giá tuần',
    lockedBefore:
      'Bạn là chuyên gia dinh dưỡng nhi khoa tại Việt Nam. Hãy đánh giá thực đơn ăn dặm 1 tuần của bé so với khuyến nghị (WHO / Viện Dinh dưỡng Quốc gia) cho đúng độ tuổi.',
    defaultBody: [
      'Yêu cầu đánh giá & gợi ý:',
      '- KHÔNG bịa số calo / số gam (không có dữ liệu).',
      '- Dựa vào số nhóm thực phẩm, độ đa dạng, thực phẩm giàu sắt và kết cấu phù hợp theo tháng tuổi của bé.',
      '- Văn phong ngắn gọn, thân thiện, tiếng Việt.',
      '- Ưu tiên gợi ý thực phẩm bù các nhóm còn thiếu và bổ sung sắt, tên món & nguyên liệu viết hoa chữ cái đầu, ngắn gọn (vd "Cháo thịt bò cải bó xôi").',
    ].join('\n'),
    lockedAfter: [
      'Trả về ĐÚNG 1 object JSON:',
      '{"summary": "2-3 câu nhận xét chung", "strengths": ["điểm tốt", ...] (tối đa 3), "gaps": ["điểm còn thiếu", ...] (tối đa 4),',
      ' "suggestions": [{"food": "tên thực phẩm nên ăn bổ sung", "group": "1 trong breastmilk / grain / legume / dairy / meat / egg / vitA / fruitveg", "reason": "vì sao, 1 câu",',
      '   "dishes": [{"name": "tên món ăn dặm phù hợp tuổi", "ingredients": ["Nguyên liệu", ...]}] (1-2 món)}] (3-5 gợi ý)}',
      'Không giải thích ngoài JSON.',
    ].join('\n'),
    inputPreview:
      'Dữ liệu tuần (tự động điền): tháng tuổi của bé, tình trạng bú mẹ, thực đơn 7 ngày, bảng điểm 8 nhóm WHO, nguyên liệu mới thử và danh sách món gia đình đã có.',
  },
]

export const promptsForApp = (app: AiPromptApp): AiPromptDef[] => AI_PROMPTS.filter((p) => p.app === app)

export const getPromptDef = (id: string | undefined): AiPromptDef | undefined => AI_PROMPTS.find((p) => p.id === id)

export const aiPromptsCol = () => familyCol('aiPrompts')
export const aiPromptDoc = (id: AiPromptId) => doc(aiPromptsCol(), id)

// Danh sách prompt đã tuỳ chỉnh của gia đình hiện tại (realtime, có nhớ tạm liveQuery)
export function useFamilyAiPrompts(uid: string | undefined): Record<string, SavedAiPrompt> | null {
  const fid = activeFamily()
  return useLiveQuery<Record<string, SavedAiPrompt>>(uid && fid ? familyKey('aiPrompts') : null, (on) =>
    onSnapshot(aiPromptsCol(), (snap) => {
      const out: Record<string, SavedAiPrompt> = {}
      for (const d of snap.docs) {
        const data = d.data({ serverTimestamps: 'estimate' })
        const customBody = String(data.customBody ?? '').trim()
        if (!customBody) continue
        out[d.id] = {
          id: d.id,
          customBody,
          updatedAt: data.updatedAt ? (data.updatedAt as Timestamp).toDate() : null,
          updatedByName: String(data.updatedByName ?? ''),
        }
      }
      on(out, snap.metadata.fromCache)
    }),
  )
}

// Đọc phần thân prompt thực tế khi gọi Gemini (gia đình đã tuỳ chỉnh thì dùng bản tuỳ chỉnh, chưa thì dùng mặc định)
export async function loadPromptBody(id: AiPromptId): Promise<string> {
  const def = getPromptDef(id)
  if (!def) return ''
  try {
    const snap = await getDoc(aiPromptDoc(id))
    const custom = snap.exists() ? String(snap.data().customBody ?? '').trim() : ''
    return custom || def.defaultBody
  } catch {
    return def.defaultBody
  }
}

// Chủ gia đình lưu phần tuỳ chỉnh (nếu khớp y hệt mặc định thì xoá luôn để trở về mặc định)
export async function saveAiPrompt(id: AiPromptId, customBody: string, byName: string) {
  const def = getPromptDef(id)
  const trimmed = customBody.trim()
  if (def && trimmed === def.defaultBody.trim()) {
    await commit(deleteDoc(aiPromptDoc(id)))
    return
  }
  await commit(
    setDoc(aiPromptDoc(id), {
      customBody: trimmed,
      updatedAt: serverTimestamp(),
      updatedByName: byName,
    }),
  )
}

// Chủ gia đình đặt lại về mặc định
export async function resetAiPrompt(id: AiPromptId) {
  await commit(deleteDoc(aiPromptDoc(id)))
}
