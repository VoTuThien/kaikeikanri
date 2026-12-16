import { collection, doc, runTransaction, serverTimestamp, Timestamp, writeBatch, type WriteBatch } from 'firebase/firestore'
import { commit, requireDb, type Actor } from '../../../lib/firestore'
import { familyCol } from '../../../lib/family'
import { formatMoney, toDateInputValue } from '../../../lib/format'
import { fundsCol, txCol } from './api'
import { placeAt } from './orders'
import type { DailyOrder, DailyOrderInput, Fund, FundTransaction } from './types'

// Lệnh hằng ngày của app Quỹ: dữ liệu RIÊNG của từng thành viên trong gia đình (chỉ chính người đó đọc / sửa):
//   families/{familyId}/dailyOrders/{uid}/items/{orderId}
// Khác với Lệnh chuyển theo tháng:
// - Chỉ có lệnh Rút và lệnh Nạp, KHÔNG lưu ngày
// - Khi thực thi: chọn ngày (mặc định hôm nay), SỬA ĐƯỢC số tiền cho lần chạy đó, KHÔNG sửa được ghi chú
// - Mỗi lệnh có thể chạy nhiều lần trong ngày (hiển thị gợi ý số lần đã chạy trong ngày đang chọn để tránh bấm nhầm)

export const dailyOrdersCol = (uid: string) => collection(doc(familyCol('dailyOrders'), uid), 'items')

function renumber(batch: WriteBatch, uid: string, ids: string[], order: string[] = ids) {
  const col = dailyOrdersCol(uid)
  for (const id of ids) batch.update(doc(col, id), { position: order.indexOf(id) + 1 })
}

export async function createDailyOrder(uid: string, input: DailyOrderInput, ids: string[], position: number) {
  const batch = writeBatch(requireDb())
  const ref = doc(dailyOrdersCol(uid))
  const next = placeAt(ids, ref.id, position)
  batch.set(ref, { ...input, position: next.indexOf(ref.id) + 1, createdAt: serverTimestamp() })
  renumber(
    batch,
    uid,
    next.filter((x) => x !== ref.id),
    next,
  )
  await commit(batch.commit())
}

export async function updateDailyOrder(uid: string, id: string, input: DailyOrderInput, ids: string[], position: number) {
  const batch = writeBatch(requireDb())
  batch.update(doc(dailyOrdersCol(uid), id), { ...input })
  renumber(batch, uid, placeAt(ids, id, position))
  await commit(batch.commit())
}

export async function reorderDailyOrders(uid: string, ids: string[]) {
  const batch = writeBatch(requireDb())
  renumber(batch, uid, ids)
  await commit(batch.commit())
}

export async function deleteDailyOrder(uid: string, id: string, ids: string[]) {
  const batch = writeBatch(requireDb())
  batch.delete(doc(dailyOrdersCol(uid), id))
  renumber(
    batch,
    uid,
    ids.filter((x) => x !== id),
  )
  await commit(batch.commit())
}

export interface DailyRunItem {
  order: DailyOrder
  amount: number // số tiền thực thi (mặc định = order.amount, người dùng có thể sửa cho lần chạy này)
}

/**
 * Chạy 1 hoặc nhiều lệnh hằng ngày cùng lúc trong 1 Firestore transaction:
 * - Đọc số dư mới nhất của tất cả quỹ liên quan; nếu có quỹ bị xoá hoặc không đủ tiền (tính cộng dồn) thì báo lỗi, không ghi lệnh nào
 * - Tạo giao dịch rút / nạp bình thường gắn thêm `dailyOrderId` (ghi chú giữ nguyên theo lệnh) và cập nhật số dư các quỹ
 */
export async function executeDailyOrders(items: DailyRunItem[], date: Date, funds: Fund[], by: Actor) {
  if (items.length === 0) throw new Error('Chưa chọn lệnh nào để thực thi.')
  const nameOf = (id: string) => funds.find((f) => f.id === id)?.name ?? 'Quỹ đã xoá'

  // Sắp theo số thứ tự lệnh để nạp trước / rút sau nhất quán với hiển thị
  const sorted = [...items].sort((a, b) => a.order.position - b.order.position)
  for (const { order, amount } of sorted) {
    if (amount <= 0) throw new Error(`Vui lòng nhập số tiền cho lệnh "${order.note}".`)
  }

  await runTransaction(requireDb(), async (tx) => {
    const fundIds = [...new Set(sorted.map((x) => x.order.fundId))]
    const balance = new Map<string, number>()
    for (const id of fundIds) {
      const snap = await tx.get(doc(fundsCol(), id))
      if (!snap.exists()) throw new Error(`Quỹ "${nameOf(id)}" không còn tồn tại, hãy sửa lại lệnh.`)
      balance.set(id, snap.data().balance ?? 0)
    }

    const txDate = Timestamp.fromDate(date)
    const writes: (() => void)[] = []

    for (const { order, amount } of sorted) {
      const current = balance.get(order.fundId)!
      if (order.type === 'withdraw') {
        const left = current - amount
        if (left < 0) {
          throw new Error(`"${nameOf(order.fundId)}" không đủ tiền cho lệnh "${order.note}" (còn ${formatMoney(current)}).`)
        }
        balance.set(order.fundId, left)
      } else {
        balance.set(order.fundId, current + amount)
      }

      writes.push(() => {
        tx.set(doc(txCol()), {
          fundId: order.fundId,
          type: order.type,
          amount,
          note: order.note,
          date: txDate,
          dailyOrderId: order.id,
          createdAt: serverTimestamp(),
          createdBy: by.uid,
          createdByName: by.name,
        })
      })
    }

    writes.forEach((w) => w())
    for (const [id, b] of balance) tx.update(doc(fundsCol(), id), { balance: b })
  })
}

export const dailyOrderValid = (order: DailyOrder, funds: Fund[]) => funds.some((f) => f.id === order.fundId)

export function describeDailyOrder(order: Pick<DailyOrder, 'type' | 'fundId'>, nameOf: (id: string) => string) {
  return order.type === 'withdraw' ? `Rút từ ${nameOf(order.fundId)}` : `Nạp vào ${nameOf(order.fundId)}`
}

export interface DailyRunStatus {
  count: number
  lastTime: string // "HH:mm" của lần chạy gần nhất trong ngày
}

// Thống kê số lần mỗi lệnh hằng ngày đã được người dùng chạy vào ngày `dateText` ("YYYY-MM-DD")
export function dailyRunsOnDate(transactions: FundTransaction[], dateText: string, uid: string): Map<string, DailyRunStatus> {
  const map = new Map<string, { count: number; lastMs: number; lastTime: string }>()
  for (const tx of transactions) {
    if (tx.deleted || !tx.dailyOrderId || tx.createdBy !== uid) continue
    if (toDateInputValue(tx.date) !== dateText) continue
    const at = tx.createdAt ?? tx.date
    const ms = at.getTime()
    const time = at.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    const prev = map.get(tx.dailyOrderId)
    if (!prev) map.set(tx.dailyOrderId, { count: 1, lastMs: ms, lastTime: time })
    else {
      prev.count += 1
      if (ms >= prev.lastMs) {
        prev.lastMs = ms
        prev.lastTime = time
      }
    }
  }
  const out = new Map<string, DailyRunStatus>()
  for (const [id, v] of map) out.set(id, { count: v.count, lastTime: v.lastTime })
  return out
}
