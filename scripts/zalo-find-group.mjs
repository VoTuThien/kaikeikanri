// Tìm ID nhóm Zalo cho bot báo tin ghi chú (màn hình Bot Zalo trong app cần ô "ID nhóm Zalo").
// App không tự tìm được vì API Zalo không cho trang web đọc kết quả; chạy script này trên máy tính:
//   npm run zalo-find-group
// Trình tự: chạy lệnh → dán token bot → script chờ → mở nhóm Zalo (đã thêm bot) nhắn "@tên bot" → script in ra ID nhóm → dán ID vào app.
// Token chỉ nhập lúc chạy (không lưu, không ghi vào lịch sử lệnh). Ctrl + C để dừng.
import { createInterface } from 'node:readline/promises'

const API = 'https://bot-api.zaloplatforms.com'
const rl = createInterface({ input: process.stdin, output: process.stdout })
const token = (await rl.question('Dán token bot Zalo rồi Enter: ')).trim()
rl.close()
if (!token) process.exit(1)

async function call(method, body = {}, ms = 45_000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    const res = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    return await res.json()
  } catch (err) {
    return { ok: false, timeout: err?.name === 'AbortError', description: String(err?.message ?? err) }
  } finally {
    clearTimeout(t)
  }
}

const me = await call('getMe')
if (!me.ok) {
  console.error(`Token không đúng: ${me.description ?? 'Zalo từ chối'}`)
  process.exit(1)
}
const bot = me.result?.account_name ?? 'bot'
console.log(`\nĐã kết nối bot "${bot}".`)
console.log(`Bây giờ mở nhóm Zalo của gia đình (đã thêm bot vào nhóm) và nhắn "@${bot}". Đang chờ… (Ctrl + C để dừng)\n`)

const seen = new Set()
for (;;) {
  const res = await call('getUpdates', { timeout: '30' })
  if (!res.ok) {
    if (!res.timeout && /webhook/i.test(String(res.description))) {
      console.log('Bot đang đặt webhook, tắt webhook để đọc tin…')
      await call('deleteWebhook')
    } else if (!res.timeout && res.error_code !== 408) {
      console.log(`(Zalo báo: ${res.description ?? 'lỗi'} — thử lại)`)
      await new Promise((r) => setTimeout(r, 3000))
    }
    continue
  }
  const list = Array.isArray(res.result) ? res.result : [res.result]
  for (const u of list) {
    const m = u?.message
    if (!m?.chat?.id || seen.has(m.message_id)) continue
    seen.add(m.message_id)
    const group = String(m.chat.chat_type ?? '').toUpperCase() !== 'PRIVATE'
    console.log(`${group ? 'NHÓM' : 'Tin nhắn RIÊNG (không phải nhóm)'} — ${m.from?.display_name ?? '?'}: "${m.text ?? ''}"`)
    console.log(`  ID: ${m.chat.id}\n`)
    if (group) {
      console.log('→ Dán ID ở trên vào ô "ID nhóm Zalo" ở màn hình Bot Zalo trong app rồi bấm lưu.')
      process.exit(0)
    }
  }
}
