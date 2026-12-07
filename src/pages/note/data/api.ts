import {
  deleteField,
  doc,
  getDocs,
  increment,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Transaction,
  type WriteBatch,
} from 'firebase/firestore'
import { familyCol } from '../../../lib/family'
import { commit, requireDb, type Actor } from '../../../lib/firestore'
import { formatMoney } from '../../../lib/format'
import { noteNoticeId, notificationsCol, setNoteNotice } from '../../../lib/notifications'
import { isSelfNote, sendBotEvents, type BotEvent, type BotNote } from '../../../lib/zaloBot'
import { fundsCol, txCol } from '../../fund/data/api'
import {
  cleanQty,
  cleanUnit,
  itemLabel,
  mergeQtyUnit,
  newItemId,
  noteDone,
  sameKey,
  uniqueItemIds,
  type NoteCard,
  type NoteItem,
  type NoteItemInput,
  type NoteSettings,
} from './types'

// Cấu trúc dữ liệu trên Firestore (chỉ thành viên gia đình xem / sửa được):
//   families/{familyId}/notes/{noteId}      ghi chú gửi đến 1 thành viên (toUid), các thẻ nằm trong mảng items theo thứ tự ưu tiên
//   families/{familyId}/noteCards/{cardId}  thẻ ghi chú đã từng nhập (gợi ý + nhớ đơn vị tính mặc định), không trùng nội dung, có số thứ tự
//   users/{uid}/settings/note               cài đặt riêng của từng tài khoản (quỹ mặc định khi nạp / rút)

export const notesCol = () => familyCol('notes')
export const noteCardsCol = () => familyCol('noteCards')
export const noteSettingsDoc = (uid: string) => doc(requireDb(), 'users', uid, 'settings', 'note')

// Chuẩn hoá 1 thẻ trước khi ghi Firestore (không để trường undefined vì Firestore từ chối undefined)
function serializeItem(item: NoteItem): NoteItem {
  const qty = cleanQty(item.qty)
  const unit = cleanUnit(item.unit)
  return {
    id: item.id,
    text: item.text,
    ...(qty ? { qty } : {}),
    ...(unit ? { unit } : {}),
    done: !!item.done,
    doneByName: item.doneByName ?? '',
    money: item.money ?? [],
  }
}

function makeNewItem(id: string, input: NoteItemInput): NoteItem {
  return serializeItem({
    id,
    text: input.text,
    qty: input.qty,
    unit: input.unit,
    done: false,
    doneByName: '',
    money: [],
  })
}

// Dữ liệu ghi chú cho tin báo của bot Zalo (nội dung chưa xong đứng trước, kèm số lượng & đơn vị nếu có)
function botNote(
  id: string,
  d: { name?: string; toUid?: string; toName?: string; fromUid?: string; fromName?: string },
  items: Pick<NoteItem, 'text' | 'qty' | 'unit' | 'done'>[],
): BotNote {
  return {
    id,
    name: d.name ?? '',
    toUid: d.toUid ?? '',
    toName: d.toName ?? '',
    fromUid: d.fromUid ?? '',
    fromName: d.fromName ?? '',
    items: [...items.filter((i) => !i.done), ...items.filter((i) => i.done)].map(itemLabel),
  }
}

// Đánh số thứ tự 1, 2, 3... cho các thẻ `ids` theo vị trí trong danh sách thứ tự mới `order`
function renumber(batch: WriteBatch, ids: string[], order: string[] = ids) {
  for (const id of ids) batch.update(doc(noteCardsCol(), id), { position: order.indexOf(id) + 1 })
}

// Như trên, cho các ghi chú (của cùng 1 người nhận)
function renumberNotes(batch: WriteBatch, ids: string[], order: string[] = ids) {
  for (const id of ids) batch.update(doc(notesCol(), id), { position: order.indexOf(id) + 1 })
}

// Chèn id vào vị trí position (1-based) trong danh sách
function insertAt(ids: string[], id: string, position: number) {
  const next = [...ids]
  next.splice(Math.max(0, Math.min(ids.length, position - 1)), 0, id)
  return next
}

// Lưu thẻ mới vào Thẻ ghi chú + cập nhật đơn vị tính đã học cho các thẻ đã có (cache cho gia đình)
function syncCards(writer: WriteBatch | Transaction, inputs: NoteItemInput[], cards: NoteCard[], by: Actor) {
  const byKey = new Map(cards.map((c) => [sameKey(c.text), c]))
  const seen = new Set<string>()
  let added = 0
  for (const inp of inputs) {
    const k = sameKey(inp.text)
    if (!k || seen.has(k)) continue
    seen.add(k)
    const unit = cleanUnit(inp.unit)
    const existing = byKey.get(k)
    if (!existing) {
      added += 1
      const ref = doc(noteCardsCol())
      const payload = {
        text: inp.text,
        ...(unit ? { unit } : {}),
        position: cards.length + added,
        createdAt: serverTimestamp(),
        createdBy: by.uid,
      }
      if ('commit' in writer) writer.set(ref, payload)
      else writer.set(ref, payload)
    } else if (unit && unit !== cleanUnit(existing.unit)) {
      const ref = doc(noteCardsCol(), existing.id)
      if ('commit' in writer) writer.update(ref, { unit })
      else writer.update(ref, { unit })
    }
  }
}

/**
 * Gửi ghi chú (tên + các thẻ) cho 1 thành viên, đặt ở số thứ tự `position` trong các ghi chú của người nhận đó
 * (`ids` = id các ghi chú hiện có của người nhận theo thứ tự; các ghi chú còn lại được đánh số lại).
 * Cùng lúc lưu thẻ mới và cập nhật đơn vị tính mặc định vào Thẻ ghi chú.
 */
export async function createNote(
  to: { uid: string; name: string },
  name: string,
  inputs: NoteItemInput[],
  by: Actor,
  cards: NoteCard[],
  ids: string[],
  position: number,
) {
  const events: BotEvent[] = [] // tin báo bot Zalo, gửi SAU khi ghi xong
  const batch = writeBatch(requireDb())
  const ref = doc(notesCol())
  const order = insertAt(ids, ref.id, position)
  const items: NoteItem[] = inputs.map((inp) => makeNewItem(newItemId(), inp))
  renumberNotes(batch, ids, order)
  batch.set(ref, {
    name,
    position: order.indexOf(ref.id) + 1,
    toUid: to.uid,
    toName: to.name,
    fromUid: by.uid,
    fromName: by.name,
    items,
    createdAt: serverTimestamp(),
  })
  // Gửi cho thành viên khác (không phải tự ghi cho mình): thông báo cho người nhận
  if (to.uid !== by.uid) setNoteNotice(batch, { id: ref.id, name, toUid: to.uid, fromUid: by.uid, fromName: by.name })
  const bn = botNote(ref.id, { name, toUid: to.uid, toName: to.name, fromUid: by.uid, fromName: by.name }, items)
  if (!isSelfNote(bn)) events.push({ type: 'note_created', note: bn })
  syncCards(batch, items, cards, by)
  await commit(batch.commit())
  sendBotEvents(events, by)
}

/**
 * Sửa ghi chú: tên, số thứ tự (`ids` = các ghi chú của người nhận theo thứ tự hiện tại) và các thẻ nội dung
 * (`items` theo thứ tự mới; thẻ cũ giữ trạng thái đã xong). Thẻ có nội dung / đơn vị mới cũng được lưu vào Thẻ ghi chú.
 * Ghi chú gửi cho thành viên khác (`meta`): cập nhật lại thông báo của người nhận (tên, đã hoàn thành chưa).
 */
export async function updateNote(
  id: string,
  name: string,
  rawItems: NoteItem[],
  by: Actor,
  cards: NoteCard[],
  ids: string[],
  position: number,
  // Đổi người nhận: `toUid` / `toName` mới, `ids` = các ghi chú của người nhận MỚI, `oldIds` = các ghi chú của người nhận cũ (đánh số lại sau khi ghi chú rời đi)
  meta: { toUid: string; toName: string; fromUid: string; fromName: string; oldIds?: string[] },
  // Ghi chú trước khi sửa (để bot Zalo báo đã đổi gì)
  before?: { name: string; toUid: string; toName: string; items: Pick<NoteItem, 'id' | 'text' | 'qty' | 'unit'>[] },
) {
  const events: BotEvent[] = [] // tin báo bot Zalo, gửi SAU khi ghi xong
  const batch = writeBatch(requireDb())
  const items = rawItems.map(serializeItem)
  if (before) {
    const bn = botNote(id, { name, toUid: meta.toUid, toName: meta.toName, fromUid: meta.fromUid, fromName: meta.fromName }, items)
    const was = new Map(before.items.map((i) => [i.id, itemLabel(i)]))
    const now = new Set(items.map((i) => i.id))
    const added = items.filter((i) => !was.has(i.id)).map(itemLabel)
    const removed = before.items.filter((i) => !now.has(i.id)).map(itemLabel)
    const edited = items
      .filter((i) => was.has(i.id) && sameKey(was.get(i.id) ?? '') !== sameKey(itemLabel(i)))
      .map((i) => ({ from: was.get(i.id) ?? '', to: itemLabel(i) }))
    const renamedFrom = sameKey(before.name) !== sameKey(name) ? before.name : undefined
    const recipientFrom = before.toUid !== meta.toUid ? before.toName : undefined
    const changed = added.length + removed.length + edited.length > 0 || !!renamedFrom || !!recipientFrom
    // Báo khi ghi chú (trước hoặc sau khi sửa) không phải tự ghi cho mình
    if (changed && !(isSelfNote(bn) && isSelfNote({ toUid: before.toUid, fromUid: meta.fromUid })))
      events.push({
        type: 'note_updated',
        note: bn,
        added,
        removed,
        edited,
        ...(renamedFrom ? { renamedFrom } : {}),
        ...(recipientFrom ? { recipientFrom } : {}),
      })
  }
  const moved = !!meta.oldIds
  const notice = { id, name, toUid: meta.toUid, fromUid: meta.fromUid, fromName: meta.fromName }
  if (meta.toUid !== meta.fromUid) setNoteNotice(batch, notice, noteDone({ items }))
  // Đổi sang gửi cho chính mình: ghi chú tự ghi không có thông báo -> xoá thông báo cũ của người nhận trước
  else if (moved) batch.delete(doc(notificationsCol(), noteNoticeId(id)))
  const order = insertAt(
    ids.filter((x) => x !== id),
    id,
    position,
  )
  batch.update(doc(notesCol(), id), {
    name,
    items,
    position: order.indexOf(id) + 1,
    ...(moved ? { toUid: meta.toUid, toName: meta.toName } : {}),
  })
  renumberNotes(
    batch,
    order.filter((x) => x !== id),
    order,
  )
  if (meta.oldIds) renumberNotes(batch, meta.oldIds.filter((x) => x !== id))
  syncCards(batch, items, cards, by)
  await commit(batch.commit())
  sendBotEvents(events, by)
}

/**
 * Tạo ghi chú mới từ các nội dung CHƯA XONG của ghi chú `sourceId` (1 transaction): `rows` có key = id thẻ của ghi chú cũ thì CHUYỂN thẻ đó sang
 * (giữ các lần nạp / rút, lấy nội dung / số lượng / đơn vị đã sửa), key khác là thẻ mới. Thẻ vừa được đánh dấu xong trong lúc soạn thì ở lại ghi chú cũ.
 * `ids` = các ghi chú của người nhận theo thứ tự hiện tại; thông báo của ghi chú cũ cập nhật lại "Hoàn thành" (còn lại toàn thẻ đã xong).
 */
export async function moveItemsToNewNote(
  sourceId: string,
  name: string,
  rows: { key: string; text: string; qty?: string; unit?: string }[],
  by: Actor,
  cards: NoteCard[],
  ids: string[],
  position: number,
) {
  const events: BotEvent[] = [] // tin báo bot Zalo, gửi SAU khi ghi xong
  const sourceRef = doc(notesCol(), sourceId)
  const ref = doc(notesCol())
  await commit(
    runTransaction(requireDb(), async (tx) => {
      events.length = 0
      const snap = await tx.get(sourceRef)
      if (!snap.exists()) throw new Error('Ghi chú cũ không còn.')
      const notice = await tx.get(doc(notificationsCol(), noteNoticeId(sourceId)))
      const data = snap.data()
      const old = uniqueItemIds((data.items ?? []) as NoteItem[])
      const byId = new Map(old.map((i) => [i.id, i]))
      const items: NoteItem[] = rows.flatMap((r) => {
        const prev = byId.get(r.key)
        if (prev?.done) return []
        return [
          prev
            ? serializeItem({ ...prev, text: r.text, qty: r.qty, unit: r.unit })
            : makeNewItem(r.key, { text: r.text, qty: r.qty, unit: r.unit }),
        ]
      })
      if (items.length === 0) throw new Error('Ghi chú mới không còn nội dung để chuyển.')
      const moved = new Set(items.map((i) => i.id))
      const rest = old.filter((i) => !moved.has(i.id)).map(serializeItem)
      if (rest.length === 0) throw new Error('Ghi chú cũ sẽ không còn nội dung nào.')

      const order = insertAt(ids, ref.id, position)
      for (const id of ids) tx.update(doc(notesCol(), id), { position: order.indexOf(id) + 1 })
      tx.update(sourceRef, { items: rest })
      if (notice.exists()) tx.update(notice.ref, { done: noteDone({ items: rest }) })
      tx.set(ref, {
        name,
        position: order.indexOf(ref.id) + 1,
        toUid: data.toUid,
        toName: data.toName,
        fromUid: by.uid,
        fromName: by.name,
        items,
        createdAt: serverTimestamp(),
      })
      if (data.toUid !== by.uid) setNoteNotice(tx, { id: ref.id, name, toUid: data.toUid, fromUid: by.uid, fromName: by.name })
      const bn = botNote(ref.id, { name, toUid: data.toUid, toName: data.toName, fromUid: by.uid, fromName: by.name }, items)
      if (!isSelfNote(bn)) events.push({ type: 'note_split', note: bn, sourceName: String(data.name ?? '') })
      syncCards(tx, items, cards, by)
    }),
  )
  sendBotEvents(events, by)
}

/**
 * Gộp các nội dung CHƯA XONG của các ghi chú `sourceIds` vào CUỐI ghi chú `targetId` (1 transaction, màn hình Sửa ghi chú):
 * thẻ được CHUYỂN sang (giữ id, số lượng, đơn vị, các lần nạp / rút); thẻ trùng nội dung với thẻ đã có thì gộp vào thẻ đó
 * (cộng dồn số lượng nếu cùng đơn vị, cộng các lần nạp / rút, thành chưa xong).
 * Ghi chú nguồn chỉ còn các thẻ đã xong (thông báo thành "Hoàn thành"); hết sạch nội dung thì xoá luôn ghi chú + thông báo của nó.
 * `ids` = các ghi chú của người nhận theo thứ tự hiện tại (đánh số lại khi có ghi chú nguồn bị xoá). Trả về id các thẻ của ghi chú đích đã nhận nội dung.
 */
export async function mergeIntoNote(targetId: string, sourceIds: string[], ids: string[], by: Actor): Promise<string[]> {
  const events: BotEvent[] = [] // tin báo bot Zalo, gửi SAU khi ghi xong
  const targetRef = doc(notesCol(), targetId)
  let moved: string[] = []
  await commit(
    runTransaction(requireDb(), async (tx) => {
      events.length = 0
      // Firestore: đọc hết rồi mới ghi
      const target = await tx.get(targetRef)
      if (!target.exists()) throw new Error('Ghi chú này không còn.')
      const sources = await Promise.all(sourceIds.map((id) => tx.get(doc(notesCol(), id))))
      const notices = await Promise.all([targetId, ...sourceIds].map((id) => tx.get(doc(notificationsCol(), noteNoticeId(id)))))
      const noticeOf = new Map(notices.map((n, i) => [[targetId, ...sourceIds][i], n]))

      const items = uniqueItemIds((target.data().items ?? []) as NoteItem[]).map(serializeItem)
      const usedIds = new Set(items.map((it) => it.id))
      const byKey = new Map(items.map((it, i) => [sameKey(it.text), i]))
      const removed = new Set<string>()
      const sourceNames: string[] = []
      const deletedNames: string[] = []
      moved = []
      for (const snap of sources) {
        if (!snap.exists() || snap.id === targetId) continue
        const list = uniqueItemIds((snap.data().items ?? []) as NoteItem[]).map(serializeItem)
        const pending = list.filter((it) => !it.done)
        if (pending.length === 0) continue
        sourceNames.push(String(snap.data().name ?? ''))
        for (const it of pending) {
          const k = sameKey(it.text)
          const at = byKey.get(k)
          if (at !== undefined) {
            const ex = items[at]
            const qu = mergeQtyUnit(ex, it)
            items[at] = serializeItem({
              ...ex,
              qty: qu.qty,
              unit: qu.unit,
              done: false,
              doneByName: '',
              money: [...(ex.money ?? []), ...(it.money ?? [])],
            })
            moved.push(ex.id)
          } else {
            // Id của thẻ chuyển sang trùng với thẻ đã có (ghi chú cũ đánh id "i1", "i2"…) thì cấp id mới
            const moving = usedIds.has(it.id) ? serializeItem({ ...it, id: newItemId() }) : it
            usedIds.add(moving.id)
            byKey.set(k, items.length)
            items.push(moving)
            moved.push(moving.id)
          }
        }
        const rest = list.filter((it) => it.done)
        const notice = noticeOf.get(snap.id)
        if (rest.length > 0) {
          tx.update(snap.ref, { items: rest })
          if (notice?.exists()) tx.update(notice.ref, { done: true })
        } else {
          tx.delete(snap.ref)
          if (notice?.exists()) tx.delete(notice.ref)
          removed.add(snap.id)
          deletedNames.push(String(snap.data().name ?? ''))
        }
      }
      if (moved.length === 0) throw new Error('Các ghi chú đã chọn không còn nội dung chưa xong.')
      tx.update(targetRef, { items })
      const bn = botNote(targetId, target.data(), items)
      if (!isSelfNote(bn)) events.push({ type: 'note_merged', note: bn, sources: sourceNames, deleted: deletedNames, count: moved.length })
      const targetNotice = noticeOf.get(targetId)
      if (targetNotice?.exists()) tx.update(targetNotice.ref, { done: false })
      // Ghi chú nguồn bị xoá: đánh số lại các ghi chú còn lại của người nhận (liên tục 1..n)
      if (removed.size > 0) {
        ids
          .filter((id) => !removed.has(id))
          .forEach((id, i) => tx.update(doc(notesCol(), id), { position: i + 1 }))
      }
    }),
  )
  sendBotEvents(events, by)
  return moved
}

// Đánh dấu 1 thẻ trong ghi chú là đã làm xong / chưa xong (đọc lại ghi chú trong transaction để không ghi đè thẻ khác)
export async function setItemDone(noteId: string, itemId: string, done: boolean, by: Actor) {
  const events: BotEvent[] = [] // tin báo bot Zalo, gửi SAU khi ghi xong
  const ref = doc(notesCol(), noteId)
  await commit(
    runTransaction(requireDb(), async (tx) => {
      events.length = 0
      const snap = await tx.get(ref)
      if (!snap.exists()) return
      const notice = await tx.get(doc(notificationsCol(), noteNoticeId(noteId)))
      const old = uniqueItemIds((snap.data().items ?? []) as NoteItem[]).map(serializeItem)
      const items = old.map((i) => (i.id === itemId ? { ...i, done, doneByName: done ? by.name : '' } : i))
      tx.update(ref, { items })
      // Vừa xong nội dung cuối cùng: bot Zalo báo ghi chú hoàn thành (chỉ 1 tin, không báo từng thẻ)
      const bn = botNote(noteId, snap.data(), items)
      if (!noteDone({ items: old }) && noteDone({ items }) && !isSelfNote(bn)) events.push({ type: 'note_done', note: bn })
      // Thông báo của người nhận: làm xong mọi thẻ thì thành "Hoàn thành" (bỏ đánh dấu thì lại "Chưa xong")
      if (notice.exists()) tx.update(notice.ref, { done: noteDone({ items }) })
    }),
  )
  sendBotEvents(events, by)
}

/**
 * Người nhận thêm 1 thẻ nội dung mới vào cuối ghi chú ngay ở màn hình Xem ghi chú (vd phát sinh khoản nạp / rút chưa có trong ghi chú).
 * Đọc lại ghi chú trong transaction để không ghi đè thẻ khác; trùng nội dung với thẻ đã có thì báo lỗi.
 * Ghi chú đang "Hoàn thành" thì thông báo của người nhận lại thành "Chưa xong" (thẻ mới chưa xong).
 * Thẻ mới và đơn vị tính cũng được lưu vào Thẻ ghi chú (gợi ý / cache). Trả về id của thẻ mới.
 */
export async function addNoteItem(noteId: string, input: NoteItemInput, by: Actor, cards: NoteCard[]): Promise<string> {
  const events: BotEvent[] = [] // tin báo bot Zalo, gửi SAU khi ghi xong
  const ref = doc(notesCol(), noteId)
  const id = newItemId()
  await commit(
    runTransaction(requireDb(), async (tx) => {
      events.length = 0
      const snap = await tx.get(ref)
      if (!snap.exists()) throw new Error('Ghi chú không còn.')
      const notice = await tx.get(doc(notificationsCol(), noteNoticeId(noteId)))
      const old = uniqueItemIds((snap.data().items ?? []) as NoteItem[]).map(serializeItem)
      if (old.some((i) => sameKey(i.text) === sameKey(input.text))) throw new Error('Mục này đã có trong ghi chú.')
      const addedItem = makeNewItem(id, input)
      const items: NoteItem[] = [...old, addedItem]
      tx.update(ref, { items })
      const bn = botNote(noteId, snap.data(), items)
      if (!isSelfNote(bn)) events.push({ type: 'note_item_added', note: bn, added: [itemLabel(addedItem)] })
      if (notice.exists()) tx.update(notice.ref, { done: noteDone({ items }) })
      syncCards(tx, [addedItem], cards, by)
    }),
  )
  sendBotEvents(events, by)
  return id
}

// Kéo thả / đổi số thứ tự các ghi chú: lưu thứ tự mới
export async function reorderNotes(ids: string[]) {
  const batch = writeBatch(requireDb())
  renumberNotes(batch, ids)
  await commit(batch.commit())
}

/**
 * Nạp / rút quỹ cho RIÊNG 1 thẻ nội dung (vd "Bí đao (2 trái)" rút 30.000 ₫ từ quỹ chi tiêu). Trong 1 transaction:
 * ghi giao dịch ở app Quỹ (ghi chú giao dịch = `memo`), cập nhật số dư quỹ và gắn lần nạp / rút này vào thẻ (`money`).
 * Rút quá số dư (đọc mới trong transaction) thì báo lỗi, không ghi gì.
 */
export async function addItemMoney(
  noteId: string,
  itemId: string,
  fundId: string,
  type: 'deposit' | 'withdraw',
  amount: number,
  memo: string,
  by: Actor,
) {
  const noteRef = doc(notesCol(), noteId)
  const fundRef = doc(fundsCol(), fundId)
  const txRef = doc(txCol())
  await runTransaction(requireDb(), async (tx) => {
    const [noteSnap, fundSnap] = await Promise.all([tx.get(noteRef), tx.get(fundRef)])
    if (!noteSnap.exists()) throw new Error('Ghi chú không còn.')
    if (!fundSnap.exists()) throw new Error('Quỹ không còn.')
    const fund = fundSnap.data()
    if (type === 'withdraw' && amount > (fund.balance ?? 0)) {
      throw new Error(`Số dư quỹ không đủ. ${fund.name} chỉ còn ${formatMoney(fund.balance ?? 0)}.`)
    }
    const now = Timestamp.now()
    const entry = { type, amount, fundId, fundName: fund.name ?? '', txId: txRef.id, byName: by.name, at: now }
    const items = uniqueItemIds((noteSnap.data().items ?? []) as NoteItem[])
      .map(serializeItem)
      .map((i) => (i.id === itemId ? { ...i, money: [...(i.money ?? []), entry] } : i))
    tx.set(txRef, {
      fundId,
      type,
      amount,
      note: memo,
      date: now,
      noteId,
      noteItemId: itemId,
      createdAt: serverTimestamp(),
      createdBy: by.uid,
      createdByName: by.name,
    })
    tx.update(fundRef, { balance: increment(type === 'deposit' ? amount : -amount) })
    tx.update(noteRef, { items })
  })
}

// ids: id các ghi chú của người nhận theo thứ tự hiện tại (đánh số lại sau khi xoá).
// Xoá luôn thông báo của ghi chú (nếu có), vì ghi chú không còn để mở xem.
export async function deleteNote(
  noteId: string,
  ids: string[],
  by: Actor,
  note?: { name: string; toUid: string; toName: string; fromUid: string; fromName: string; items: Pick<NoteItem, 'text' | 'qty' | 'unit' | 'done'>[] },
) {
  const events: BotEvent[] = [] // tin báo bot Zalo, gửi SAU khi ghi xong
  const batch = writeBatch(requireDb())
  if (note) {
    const bn = botNote(noteId, note, note.items)
    if (!isSelfNote(bn)) events.push({ type: 'note_deleted', note: bn })
  }
  batch.delete(doc(notesCol(), noteId))
  batch.delete(doc(notificationsCol(), noteNoticeId(noteId)))
  renumberNotes(batch, ids.filter((x) => x !== noteId))
  await commit(batch.commit())
  sendBotEvents(events, by)
}

// ---- Thẻ ghi chú ----

// ids: id các thẻ hiện có theo thứ tự hiện tại; position: số thứ tự của thẻ mới (1-based)
export async function createCard(text: string, by: Actor, ids: string[], position: number) {
  const batch = writeBatch(requireDb())
  const ref = doc(noteCardsCol())
  const rest = insertAt(ids, ref.id, position)
  batch.set(ref, { text, position: rest.indexOf(ref.id) + 1, createdAt: serverTimestamp(), createdBy: by.uid })
  renumber(
    batch,
    rest.filter((x) => x !== ref.id),
    rest,
  )
  await commit(batch.commit())
}

export async function updateCardText(id: string, text: string) {
  await commit(updateDoc(doc(noteCardsCol(), id), { text }))
}

// Kéo thả / đổi số thứ tự: lưu thứ tự mới
export async function reorderCards(ids: string[]) {
  const batch = writeBatch(requireDb())
  renumber(batch, ids)
  await commit(batch.commit())
}

export async function deleteCard(id: string, ids: string[]) {
  const batch = writeBatch(requireDb())
  batch.delete(doc(noteCardsCol(), id))
  renumber(batch, ids.filter((x) => x !== id))
  await commit(batch.commit())
}

export async function saveNoteSettings(uid: string, settings: Partial<NoteSettings>) {
  await commit(setDoc(noteSettingsDoc(uid), settings, { merge: true }))
}

// Xoá toàn bộ đơn vị tính đã nhớ (trường `unit`) trên Thẻ ghi chú của gia đình — giữ nguyên thẻ gợi ý và thứ tự.
// Dùng khi chủ gia đình đổi quy ước prompt đơn vị tính và muốn AI áp dụng quy ước mới cho cả các món cũ.
export async function clearCardUnits(): Promise<number> {
  const snap = await getDocs(noteCardsCol())
  const targets = snap.docs.filter((d) => !!d.data().unit)
  if (targets.length === 0) return 0
  const CHUNK = 400
  for (let i = 0; i < targets.length; i += CHUNK) {
    const batch = writeBatch(requireDb())
    for (const d of targets.slice(i, i + CHUNK)) {
      batch.update(d.ref, { unit: deleteField() })
    }
    await commit(batch.commit())
  }
  return targets.length
}
