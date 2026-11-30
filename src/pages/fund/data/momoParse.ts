// Tách các giao dịch từ ảnh chụp màn hình "Giao dịch gần đây" của ví MoMo (chữ thô do Tesseract đọc, xem receipt.ts).
// Mỗi giao dịch trên ảnh có dạng (2 cột bị đọc lẫn vào nhau theo từng dòng):
//   Thanh toán cho              -15.000đ
//   HUYNH THI THU (T..... Số dư ví: 240.257đ
//   06:43 - 30/11
// → { amount: 15000, title: "Thanh toán cho HUYNH THI THU (T…", day: 30, month: 11, time: "06:43" }.
// Cách tách: mỗi dòng "giờ - ngày/tháng" kết thúc 1 giao dịch; số tiền của giao dịch = số tiền CUỐI CÙNG không phải "Số dư ví"
// trong đoạn từ giao dịch trước tới đó (dấu trừ có bị đọc mất cũng không sao); số tiền có dấu "+" (tiền vào ví) thì bỏ giao dịch đó.
// Không dùng regex lookbehind (iOS 15.1).

export interface MomoTx {
  amount: number
  title: string // tên giao dịch đọc được (gợi ý ghi chú)
  day: number
  month: number
  time: string // "HH:MM"
}

const DATE_RE = /(\d{1,2})\s*[:.]\s*(\d{2})\s*[-–—]\s*(\d{1,2})\s*\/\s*(\d{1,2})/
const MONEY_RE = /([-–—+]?)\s*(\d{1,3}(?:[.,]\s?\d{3})+)\s*[đdĐ₫]/g

const toNumber = (s: string) => Number(s.replace(/\D/g, ''))

export function parseMomo(text: string): MomoTx[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const out: MomoTx[] = []
  let block: string[] = []
  for (const line of lines) {
    const m = DATE_RE.exec(line)
    if (!m) {
      block.push(line)
      continue
    }
    const tx = fromBlock(block, m)
    if (tx) out.push(tx)
    block = []
  }
  return out
}

function fromBlock(block: string[], m: RegExpExecArray): MomoTx | null {
  let last: { amount: number; sign: string } | null = null
  const titleParts: string[] = []
  for (const line of block) {
    let rest = line
    MONEY_RE.lastIndex = 0
    let mm: RegExpExecArray | null
    while ((mm = MONEY_RE.exec(line))) {
      const before = line.slice(Math.max(0, mm.index - 14), mm.index).toLowerCase()
      const balance = /v[ií]\s*:?\s*$|dư|du\s*v/.test(before)
      const amount = toNumber(mm[2])
      if (!balance && amount > 0) last = { amount, sign: mm[1] }
      rest = rest.replace(mm[0], ' ')
    }
    // Tên giao dịch: bỏ "Số dư ví: …", dấu "›", ký tự lạ ở đầu dòng (icon đọc nhầm)
    const name = rest
      .replace(/s[ốo]\s*d[ưu]\s*v[íi]\s*:?/gi, ' ')
      .replace(/[›>]/g, ' ')
      .replace(/^[^A-Za-zÀ-ỹ0-9]*([A-Za-zÀ-ỹ]{1,2}[^A-Za-zÀ-ỹ0-9]+)?(?=thanh|chuy|nh[ậa]n|n[ạa]p|r[úu]t|mua)/i, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (name) titleParts.push(name)
  }
  if (!last || last.sign === '+') return null // không có số tiền / tiền vào ví (không phải rút)
  const amount = last.amount
  // Chỉ giữ các dòng tên ngay trước giao dịch (bỏ phần đầu màn hình như "Tổng quan", "Giao dịch gần đây"…)
  const start = titleParts.findIndex((t) => /^(thanh to[áa]n|chuy[ểe]n|n[ạa]p|r[úu]t|mua|nh[ậa]n)/i.test(t))
  const title = (start >= 0 ? titleParts.slice(start) : titleParts.slice(-2)).join(' ').replace(/\.{2,}/g, '…')
  return { amount, title, day: Number(m[3]), month: Number(m[4]), time: `${m[1].padStart(2, '0')}:${m[2]}` }
}
