import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { familyCol } from './family'
import { ALL_MEMBERS } from './notifications'

// ---- Bot Zalo báo tin ghi chú vào nhóm Zalo của gia đình (gửi THẲNG TỪ ĐIỆN THOẠI, không có máy chủ) ----
// Cấu hình: families/{familyId}/botConfig/zalo { token, groupId, enabled, hidePrivate, updatedAt, updatedByName }
//   Rules: thành viên ĐỌC được (máy của người thao tác ghi chú phải có token mới gửi được tin), CHỈ CHỦ GIA ĐÌNH ghi.
//   Màn hình Bot Zalo không bao giờ hiện lại token / id nhóm (chỉ "********"), nhưng về kỹ thuật thành viên vẫn đọc được.
// API Zalo Bot (https://bot.zapps.me/docs) KHÔNG cho trang web đọc kết quả (không có header CORS), nên app gửi kiểu "gửi rồi thôi"
//   (`fetch` mode `no-cors`, body form-urlencoded): tin vẫn tới nhóm nhưng app không biết thành công hay lỗi.
//   Vì vậy không tìm được id nhóm trong app → dùng script trên máy tính `npm run zalo-find-group`.
// Mất mạng lúc thao tác thì tin bị mất (không gửi bù). Gửi tin lỗi không ảnh hưởng thao tác ghi chú.

const API = 'https://bot-api.zaloplatforms.com'
const MAX_TEXT = 2000

export interface BotNote {
  id: string
  name: string
  toUid: string
  toName: string
  fromUid: string
  fromName: string
  items: string[] // nội dung các thẻ (chưa xong trước)
}

export type BotEvent =
  | { type: 'note_created'; note: BotNote }
  | {
      type: 'note_updated'
      note: BotNote
      renamedFrom?: string
      recipientFrom?: string
      added: string[]
      removed: string[]
      edited: { from: string; to: string }[]
    }
  | { type: 'note_item_added'; note: BotNote; added: string[] }
  | { type: 'note_done'; note: BotNote }
  | { type: 'note_deleted'; note: BotNote }
  | { type: 'note_split'; note: BotNote; sourceName: string } // tạo ghi chú mới từ nội dung chưa xong của ghi chú khác
  | { type: 'note_merged'; note: BotNote; sources: string[]; deleted: string[]; count: number } // gộp nội dung chưa xong vào ghi chú này

// Ghi chú tự ghi cho mình thì không báo
export const isSelfNote = (n: Pick<BotNote, 'toUid' | 'fromUid'>) => n.toUid !== ALL_MEMBERS && n.toUid === n.fromUid

export interface BotConfig {
  token: string
  groupId: string
  enabled: boolean
  hidePrivate: boolean
}

export const botConfigDoc = () => doc(familyCol('botConfig'), 'zalo')

export async function loadBotConfig(): Promise<BotConfig | null> {
  const snap = await getDoc(botConfigDoc())
  if (!snap.exists()) return null
  const d = snap.data()
  return { token: String(d.token ?? ''), groupId: String(d.groupId ?? ''), enabled: d.enabled !== false, hidePrivate: !!d.hidePrivate }
}

// Chủ gia đình lưu cài đặt; token / id nhóm để trống = giữ nguyên cái đã lưu
export async function saveBotConfig(v: { token?: string; groupId?: string; enabled: boolean; hidePrivate: boolean }, byName: string) {
  await setDoc(
    botConfigDoc(),
    {
      enabled: v.enabled,
      hidePrivate: v.hidePrivate,
      ...(v.token ? { token: v.token } : {}),
      ...(v.groupId ? { groupId: v.groupId } : {}),
      updatedAt: serverTimestamp(),
      updatedByName: byName,
    },
    { merge: true },
  )
}

// Gửi 1 tin vào nhóm. Không đọc được kết quả (no-cors): chỉ biết đã gửi đi, lỗi mạng thì ném lỗi.
export async function sendBotText(cfg: Pick<BotConfig, 'token' | 'groupId'>, text: string) {
  const body = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text
  await fetch(`${API}/bot${cfg.token}/sendMessage`, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ chat_id: cfg.groupId, text: body }),
  })
}

// Gửi tin báo cho các thao tác ghi chú vừa ghi xong (không chờ, lỗi thì bỏ qua)
export function sendBotEvents(events: BotEvent[], by: { name: string }) {
  if (events.length === 0) return
  void (async () => {
    try {
      const cfg = await loadBotConfig()
      if (!cfg?.enabled || !cfg.token || !cfg.groupId) return
      for (const e of events) {
        const text = compose(e, by.name, cfg.hidePrivate)
        if (text) await sendBotText(cfg, text)
      }
    } catch (err) {
      console.warn('Bot Zalo: gửi tin thất bại', err)
    }
  })()
}

// ---- Soạn tin ----

const q = (s: string) => `"${s}"`
function bullets(items: string[], max = 15) {
  const list = items.slice(0, max).map((t) => `• ${t}`)
  if (items.length > max) list.push(`… và ${items.length - max} nội dung khác`)
  return list.join('\n')
}

export function compose(e: BotEvent, byName: string, hidePrivate: boolean): string {
  const n = e.note
  const by = byName || 'Ai đó'
  const to = n.toUid === ALL_MEMBERS ? 'cả gia đình' : n.toName
  const hide = hidePrivate && n.toUid !== ALL_MEMBERS // ghi chú gửi riêng: ẩn nội dung (chỉ còn số lượng)
  const list = (arr: string[]) => (hide ? `(${arr.length} nội dung)` : bullets(arr))
  switch (e.type) {
    case 'note_created':
      return `📝 ${by} gửi ghi chú ${q(n.name)} cho ${to}:\n${list(n.items)}`
    case 'note_split':
      return `📝 ${by} tạo ghi chú ${q(n.name)} cho ${to} từ nội dung chưa xong của ghi chú ${q(e.sourceName)}:\n${list(n.items)}`
    case 'note_updated': {
      const lines = [`✏️ ${by} sửa ghi chú ${q(n.name)} (gửi ${to})`]
      if (e.renamedFrom) lines.push(`• Đổi tên từ ${q(e.renamedFrom)}`)
      if (e.recipientFrom) lines.push(`• Đổi người nhận: ${e.recipientFrom} → ${to}`)
      if (hide) {
        const c = e.added.length + e.removed.length + e.edited.length
        if (c) lines.push(`• Thay đổi ${c} nội dung`)
      } else {
        for (const t of e.added) lines.push(`• Thêm: ${t}`)
        for (const t of e.removed) lines.push(`• Bỏ: ${t}`)
        for (const x of e.edited) lines.push(`• Sửa: ${x.from} → ${x.to}`)
      }
      return lines.join('\n')
    }
    case 'note_item_added':
      return `➕ ${by} thêm vào ghi chú ${q(n.name)} (gửi ${to}): ${hide ? `${e.added.length} nội dung` : e.added.join(', ')}`
    case 'note_done':
      return `✅ Ghi chú ${q(n.name)} (gửi ${to}) đã hoàn thành — ${by} đánh dấu xong nội dung cuối.`
    case 'note_deleted':
      return `🗑️ ${by} đã xoá ghi chú ${q(n.name)} (gửi ${to}).`
    case 'note_merged': {
      const lines = [`🔀 ${by} chuyển ${e.count} nội dung chưa xong từ ${e.sources.map(q).join(', ')} vào ghi chú ${q(n.name)} (gửi ${to}).`]
      if (e.deleted.length) lines.push(`Ghi chú ${e.deleted.map(q).join(', ')} đã hết nội dung nên được xoá.`)
      return lines.join('\n')
    }
  }
}
