import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { familyCol } from './family'

// ---- Gemini AI của gia đình: xác định đơn vị tính cho các mục ghi chú (gọi THẲNG TỪ ĐIỆN THOẠI, không có máy chủ) ----
// Cấu hình: families/{familyId}/botConfig/gemini { apiKey, enabled, updatedAt, updatedByName }
//   Rules: dùng chung collection `botConfig/{id}` (thành viên đọc được để máy mình gọi API, CHỈ CHỦ GIA ĐÌNH sửa).
//   Khác với Zalo Bot, Gemini REST API hỗ trợ CORS nên app đọc được kết quả JSON và kiểm tra kết nối trực tiếp.
//   Không dùng AbortSignal.timeout hay regex lookbehind để giữ tương thích iOS 15.1.

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
// Thử lần lượt các model Flash nhanh / miễn phí (nếu model đầu bị 404 do đổi phiên bản thì thử model tiếp theo)
const MODELS = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash']
const TIMEOUT_MS = 7000
const MAX_UNIT_LEN = 16

export interface GeminiConfig {
  apiKey: string
  enabled: boolean
}

export interface UnitQuery {
  text: string
  qty?: string
}

export const geminiConfigDoc = () => doc(familyCol('botConfig'), 'gemini')

export async function loadGeminiConfig(): Promise<GeminiConfig | null> {
  const snap = await getDoc(geminiConfigDoc())
  if (!snap.exists()) return null
  const d = snap.data()
  return { apiKey: String(d.apiKey ?? ''), enabled: d.enabled !== false }
}

// Chủ gia đình lưu cài đặt; apiKey để trống = giữ nguyên key đã lưu
export async function saveGeminiConfig(v: { apiKey?: string; enabled: boolean }, byName: string) {
  await setDoc(
    geminiConfigDoc(),
    {
      enabled: v.enabled,
      ...(v.apiKey ? { apiKey: v.apiKey } : {}),
      updatedAt: serverTimestamp(),
      updatedByName: byName,
    },
    { merge: true },
  )
}

const normKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

function cleanUnit(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  // Bỏ số / dấu ngoặc dư thừa nếu AI trả kèm, giữ tối đa 16 ký tự chữ thường gọn gàng
  const s = raw
    .trim()
    .replace(/^[()[\]"'`.,;:\s]+|[()[\]"'`.,;:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
  return s.length <= MAX_UNIT_LEN ? s : s.slice(0, MAX_UNIT_LEN).trim()
}

// Gọi Gemini REST API với timeout kiểu AbortController (tương thích iOS 15.1)
async function callGemini(
  apiKey: string,
  body: Record<string, unknown>,
  timeoutMs = TIMEOUT_MS,
): Promise<{ text: string; model: string }> {
  let lastError: Error | null = null
  for (const model of MODELS) {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(`${API_BASE}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      })
      if (res.status === 404) {
        lastError = new Error(`Model ${model} không khả dụng.`)
        continue
      }
      if (!res.ok) {
        let detail = ''
        try {
          const errJson = (await res.json()) as { error?: { message?: string } }
          detail = errJson.error?.message ?? ''
        } catch {
          /* bỏ qua */
        }
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          throw new Error(detail ? `API Key không hợp lệ (${detail}).` : 'API Key không hợp lệ hoặc không có quyền truy cập.')
        }
        if (res.status === 429) {
          throw new Error('Đã vượt giới hạn gọi miễn phí của Gemini. Vui lòng thử lại sau.')
        }
        throw new Error(detail || `Lỗi Gemini (HTTP ${res.status}).`)
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
      }
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
      return { text, model }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Kết nối Gemini quá thời gian chờ.')
      }
      lastError = err instanceof Error ? err : new Error('Không gọi được Gemini.')
      // Chỉ thử model tiếp theo khi model trước không tồn tại (404 đã continue ở trên)
      throw lastError
    } finally {
      window.clearTimeout(timer)
    }
  }
  throw lastError ?? new Error('Không tìm thấy model Gemini khả dụng.')
}

function buildPrompt(items: UnitQuery[]): string {
  const lines = items.map((it, idx) => `${idx + 1}. ${it.text}${it.qty ? ` (số lượng: ${it.qty})` : ''}`).join('\n')
  return [
    'Bạn là trợ lý đi chợ gia đình Việt Nam. Hãy xác định ĐƠN VỊ TÍNH ngắn gọn (1-2 từ tiếng Việt, chữ thường) cho từng mục trong danh sách sau.',
    'Quy ước của gia đình:',
    '- Quả (bắp, bí đao, bí đỏ, su su, dưa leo, cà chua, chanh, ớt chuông, trái cây...): "trái"',
    '- Củ (cà rốt, khoai tây, khoai lang, củ cải, hành tây, tỏi, gừng...): "củ"',
    '- Rau ăn lá (cải ngọt, rau muống, mồng tơi, cải thìa, xà lách, hành lá, ngò...): "bó"',
    '- Thịt các loại (thịt bò, thịt heo, thịt gà, sườn, ba rọi, thịt bằm...): tính theo tiền -> "ngàn" (vd số lượng 50 nghĩa là 50 ngàn)',
    '- Cá (cá rô, cá lóc, cá thu, cá hồi...): "con" (nếu có ghi BHX / siêu thị / phi lê / khay thì "khay")',
    '- Tôm / mực / hải sản nhỏ: "ngàn" hoặc "khay" (nếu số lượng nhỏ <= 5 và không rõ giá thì "khay" hoặc "g")',
    '- Mì gói / đồ đóng gói dạng bịch: "bịch" (hoặc "gói"); trứng: "quả"; sữa hộp: "hộp" hoặc "lốc"; đậu hũ: "miếng"; bánh mì: "ổ"; gia vị lỏng: "chai"',
    '- Nếu mục KHÔNG PHẢI sản phẩm/thực phẩm mua sắm (vd việc nhà, đóng tiền, sửa đồ, gọi điện...) thì trả chuỗi rỗng "".',
    'Chỉ trả về ĐÚNG 1 mảng JSON gồm các chuỗi đơn vị theo đúng thứ tự danh sách, độ dài bằng đúng số mục đầu vào. Không giải thích, không kèm số lượng.',
    '',
    'Danh sách:',
    lines,
  ].join('\n')
}

function parseUnitArray(raw: string, expected: number): string[] {
  const stripped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  const start = stripped.indexOf('[')
  const end = stripped.lastIndexOf(']')
  if (start < 0 || end <= start) return []
  try {
    const parsed = JSON.parse(stripped.slice(start, end + 1))
    if (!Array.isArray(parsed)) return []
    return Array.from({ length: expected }, (_, i) => cleanUnit(parsed[i]))
  } catch {
    return []
  }
}

/**
 * Xác định đơn vị tính cho nhiều mục trong ĐÚNG 1 lần gọi Gemini API.
 * Trả về map `{ [sameKey(text)]: unit }` (chỉ gồm các mục có đơn vị hợp lệ).
 * Luôn fallback an toàn (trả `{}` khi chưa cấu hình, đang tắt, mất mạng hoặc lỗi API — không chặn thao tác lưu).
 */
export async function detectUnits(items: UnitQuery[]): Promise<Record<string, string>> {
  const unique: UnitQuery[] = []
  const seen = new Set<string>()
  for (const it of items) {
    const k = normKey(it.text)
    if (!k || seen.has(k)) continue
    seen.add(k)
    unique.push({ text: it.text.trim(), qty: it.qty?.trim() || undefined })
  }
  if (unique.length === 0) return {}

  try {
    const cfg = await loadGeminiConfig()
    if (!cfg?.enabled || !cfg.apiKey) return {}
    const { text } = await callGemini(cfg.apiKey, {
      contents: [{ role: 'user', parts: [{ text: buildPrompt(unique) }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    })
    const units = parseUnitArray(text, unique.length)
    const out: Record<string, string> = {}
    unique.forEach((it, i) => {
      const u = units[i]
      if (u) out[normKey(it.text)] = u
    })
    return out
  } catch (err) {
    console.warn('Gemini AI: không xác định được đơn vị tính', err)
    return {}
  }
}

// Kiểm tra kết nối API Key ở màn hình Cài đặt gia đình (chủ gia đình)
export async function testGeminiConnection(apiKey: string): Promise<string> {
  const { model } = await callGemini(
    apiKey,
    {
      contents: [{ role: 'user', parts: [{ text: 'Trả lời đúng 1 chữ: OK' }] }],
      generationConfig: { maxOutputTokens: 8, temperature: 0 },
    },
    10000,
  )
  return model
}
