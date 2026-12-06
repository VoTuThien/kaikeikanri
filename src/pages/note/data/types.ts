// 1 thẻ (dòng) trong ghi chú, vd "Bí đao" (qty: "2", unit: "trái"). Thứ tự trong mảng = thứ tự ưu tiên (số 1 = đầu mảng).
export interface NoteItem {
  id: string
  text: string
  qty?: string // số lượng cần mua (vd "2", "50", "0.5"); bỏ trống = không có số lượng
  unit?: string // đơn vị tính (vd "trái", "bó", "ngàn", "con", "bịch")
  done: boolean // đã làm xong
  doneByName: string // ai đánh dấu xong ("" = chưa xong)
  money: NoteMoney[] // các lần nạp / rút quỹ cho riêng thẻ này (vd "Mua cà chua" rút 30.000 ₫)
}

export interface NoteItemInput {
  text: string
  qty?: string
  unit?: string
}

// Id thẻ: PHẢI DUY NHẤT trong 1 ghi chú (dùng làm key khi vẽ danh sách, khi xoá / đánh dấu xong / nạp rút theo id).
// Thẻ mới luôn dùng id ngẫu nhiên. Ghi chú tạo trước đây đánh id theo thứ tự ("i1", "i2"…) nên gộp nội dung từ nhiều ghi chú có thể bị TRÙNG id.
export const newItemId = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

// Sửa id trùng trong 1 ghi chú (dữ liệu cũ): thẻ sau mang id đã gặp thì đổi thành "<id>_<vị trí>".
// Đổi theo vị trí nên đọc ở đâu cũng ra cùng 1 kết quả (giao diện và các transaction khớp nhau); ghi lại là dữ liệu được sửa luôn.
export function uniqueItemIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.map((it, i) => {
    let id = it.id || `i${i + 1}`
    if (seen.has(id)) {
      id = `${id}_${i}`
      while (seen.has(id)) id += 'x'
    }
    seen.add(id)
    return id === it.id ? it : { ...it, id }
  })
}

// 1 lần nạp / rút quỹ gắn với 1 thẻ nội dung; giao dịch thật nằm ở app Quỹ (txId)
export interface NoteMoney {
  type: 'deposit' | 'withdraw'
  amount: number
  fundId: string
  fundName: string
  txId: string
  byName: string
  at: Date
}

// Tổng tiền của 1 thẻ: rút là âm, nạp là dương
export const moneyTotal = (item: Pick<NoteItem, 'money'>) => item.money.reduce((s, m) => s + (m.type === 'deposit' ? m.amount : -m.amount), 0)

// Ghi chú gửi đến 1 thành viên trong gia đình (hoặc cho chính mình), vd "Đi chợ" gồm các thẻ "Bí đao", "Thịt bò".
// Số thứ tự (position 1..n) = thứ tự ưu tiên giữa các ghi chú của cùng 1 người nhận.
export interface Note {
  id: string
  name: string // tên ghi chú; dữ liệu cũ chưa có tên = ""
  position: number
  toUid: string
  toName: string
  fromUid: string
  fromName: string
  items: NoteItem[]
  createdAt: Date | null
}

// Thẻ ghi chú đã từng nhập (màn hình Thẻ ghi chú): dùng để gợi ý khi tạo ghi chú và nhớ đơn vị tính mặc định.
// Không trùng nội dung; số thứ tự (position 1..n) = thứ tự ưu tiên trong danh sách gợi ý.
export interface NoteCard {
  id: string
  text: string
  unit?: string // đơn vị tính đã nhớ (AI xác định hoặc người dùng sửa) -> dùng lại khỏi gọi AI
  position: number
  createdAt: Date | null
}

// Cài đặt của app Ghi chú, RIÊNG từng tài khoản
export interface NoteSettings {
  defaultFundId: string | null // quỹ chọn sẵn khi nạp / rút ở màn hình Xem ghi chú
}

export const DEFAULT_NOTE_SETTINGS: NoteSettings = { defaultFundId: null }

// Độ dài tối đa
export const MAX_TEXT = 100
export const MAX_QTY = 8
export const MAX_UNIT = 16

// Chuẩn hoá nội dung để so trùng: bỏ khoảng trắng thừa, không phân biệt hoa thường
export const sameKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

// Bỏ dấu tiếng Việt để gợi ý khi gõ không dấu, vd "ca chua" vẫn ra "Mua cà chua"
export const foldKey = (text: string) =>
  sameKey(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')

// Giữ ký tự số hợp lệ trong lúc đang gõ (số và tối đa 1 dấu chấm / phẩy)
export function filterQtyInput(raw: string): string {
  const s = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '')
  const dot = s.indexOf('.')
  if (dot < 0) return s.slice(0, MAX_QTY)
  return `${s.slice(0, dot + 1)}${s.slice(dot + 1).replace(/\./g, '')}`.slice(0, MAX_QTY)
}

// Chuẩn hoá số lượng khi lưu / hiển thị: số dương -> chuỗi gọn (vd "2", "0.5", "50"); trống hoặc <= 0 -> ""
export function cleanQty(raw?: string): string {
  if (!raw) return ''
  const s = filterQtyInput(raw).trim()
  if (!s || s === '.') return ''
  const n = Number(s)
  if (!Number.isFinite(n) || n <= 0) return ''
  return String(Math.round(n * 1000) / 1000)
}

export const hasQty = (qty?: string) => cleanQty(qty) !== ''

// Chuẩn hoá đơn vị tính: gọn, chữ thường, tối đa MAX_UNIT ký tự
export function cleanUnit(raw?: string): string {
  if (!raw) return ''
  return raw.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, MAX_UNIT)
}

// Phần hiển thị số lượng + đơn vị (vd "2 trái", "50 ngàn", "2"). Không có số lượng -> ""
export function itemQtyLabel(item: Pick<NoteItem, 'qty' | 'unit'>): string {
  const q = cleanQty(item.qty)
  if (!q) return ''
  const u = cleanUnit(item.unit)
  return u ? `${q} ${u}` : q
}

// Tên đầy đủ của 1 thẻ khi hiển thị dạng chữ (vd "Bí đao (2 trái)", "Thịt bò (50 ngàn)", "Đóng tiền điện")
export function itemLabel(item: Pick<NoteItem, 'text' | 'qty' | 'unit'>): string {
  const q = itemQtyLabel(item)
  return q ? `${item.text} (${q})` : item.text
}

// Cộng dồn số lượng khi gộp 2 thẻ trùng tên cùng đơn vị
export function mergeQtyUnit(
  a: Pick<NoteItem, 'qty' | 'unit'>,
  b: Pick<NoteItem, 'qty' | 'unit'>,
): { qty?: string; unit?: string } {
  const qa = cleanQty(a.qty)
  const qb = cleanQty(b.qty)
  const ua = cleanUnit(a.unit)
  const ub = cleanUnit(b.unit)
  const unit = ua || ub || undefined
  if (qa && qb && (!ua || !ub || ua === ub)) {
    const sum = Math.round((Number(qa) + Number(qb)) * 1000) / 1000
    return { qty: String(sum), ...(unit ? { unit } : {}) }
  }
  const qty = qa || qb || undefined
  return { ...(qty ? { qty } : {}), ...(unit ? { unit } : {}) }
}

// Bản đồ đơn vị đã nhớ từ Thẻ ghi chú (sameKey(text) -> unit)
export function cardUnitMap(cards: Pick<NoteCard, 'text' | 'unit'>[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const c of cards) {
    const u = cleanUnit(c.unit)
    if (u) map.set(sameKey(c.text), u)
  }
  return map
}

// Nội dung các thẻ, vd "Bí đao (2 trái), Thịt bò (50 ngàn)"
export const noteText = (items: Pick<NoteItem, 'text' | 'qty' | 'unit'>[]) => items.map(itemLabel).join(', ')

// Tên hiển thị của ghi chú (ghi chú cũ chưa có tên thì lấy nội dung các thẻ)
export const noteTitle = (note: Pick<Note, 'name' | 'items'>) => note.name || noteText(note.items) || 'Ghi chú'

// Ghi chú hoàn thành khi mọi thẻ trong đó đã làm xong
export const noteDone = (note: Pick<Note, 'items'>) => note.items.length > 0 && note.items.every((i) => i.done)

// Ghi chú của giao dịch khi nạp / rút quỹ cho 1 thẻ: "Tên ghi chú: nội dung thẻ", vd "Đi chợ: Bí đao (2 trái)"
export const itemMemo = (note: Pick<Note, 'name'>, item: Pick<NoteItem, 'text' | 'qty' | 'unit'>) => {
  const label = itemLabel(item)
  return note.name ? `${note.name}: ${label}` : label
}
