import { doc, onSnapshot, serverTimestamp, setDoc, type DocumentData } from 'firebase/firestore'
import { familyCol } from '../../../lib/family'
import { commit, type Actor } from '../../../lib/firestore'
import { familyKey, useLiveQuery } from '../../../lib/liveQuery'

// Thực đơn ăn dặm theo THÁNG của từng con (màn hình /baby/foods):
//   families/{familyId}/babyMenus/{childId}_{YYYY-MM}  { childId, month "YYYY-MM", days: { "1": { menu, note }, …, "31": … }, updatedAt, updatedByName }
// Mỗi ngày 1 mục riêng trong `days` (ghi bằng merge → sửa ngày này không đè ngày khác); mỗi tháng 1 tài liệu riêng nên dữ liệu các tháng giữ nguyên.
// Chưa thêm con nào thì childId = "none".

export interface MenuDay {
  menu: string
  note: string
}
export type MenuField = keyof MenuDay
export type MonthMenu = Record<string, MenuDay> // khoá = số ngày "1".."31"

export const menusCol = () => familyCol('babyMenus')
const menuId = (childId: string | null, month: string) => `${childId ?? 'none'}_${month}`

function toDays(d: DocumentData | undefined): MonthMenu {
  const out: MonthMenu = {}
  const days = (d?.days ?? {}) as Record<string, Partial<MenuDay>>
  for (const [k, v] of Object.entries(days)) out[k] = { menu: String(v?.menu ?? ''), note: String(v?.note ?? '') }
  return out
}

// Thực đơn 1 tháng của 1 con (realtime, có nhớ tạm). null = đang tải.
export function useMonthMenu(uid: string, childId: string | null, month: string): MonthMenu | null {
  const id = menuId(childId, month)
  return useLiveQuery<MonthMenu>(uid ? familyKey(`babyMenu:${id}`) : null, (on) =>
    onSnapshot(doc(menusCol(), id), (snap) => on(toDays(snap.data({ serverTimestamps: 'estimate' })), snap.metadata.fromCache)),
  )
}

// Ghi 1 ô (Thực đơn / Ghi chú) của 1 ngày; merge nên chỉ đổi đúng ô đó
export async function saveMenuCell(childId: string | null, month: string, day: number, field: MenuField, value: string, by: Actor) {
  await commit(
    setDoc(
      doc(menusCol(), menuId(childId, month)),
      { childId: childId ?? 'none', month, days: { [String(day)]: { [field]: value } }, updatedAt: serverTimestamp(), updatedByName: by.name },
      { merge: true },
    ),
  )
}
