import { doc, deleteField, onSnapshot, query, serverTimestamp, setDoc, where, type DocumentData } from 'firebase/firestore'
import { familyCol } from '../../../lib/family'
import { commit, type Actor } from '../../../lib/firestore'
import { familyKey, useLiveQuery } from '../../../lib/liveQuery'

// Thực đơn ăn dặm theo THÁNG của từng con (màn hình /baby/foods):
//   families/{familyId}/babyMenus/{childId}_{YYYY-MM}
//     { childId, month "YYYY-MM", days: { "1": { dishes: [{ name, ingredients: string[] }], note }, …, "31": … }, updatedAt, updatedByName }
// Mỗi ngày 1 mục riêng trong `days` (ghi bằng merge → sửa ngày này không đè ngày khác); mỗi tháng 1 tài liệu riêng nên dữ liệu các tháng giữ nguyên.
// Chưa thêm con nào thì childId = "none".
// Dữ liệu cũ (trước 30/11/2026) lưu thực đơn là 1 chuỗi `menu`: đọc được bằng `parseMenuText` (mỗi dòng 1 món; "A + B" = món có nguyên liệu A, B),
// lưu lại từ màn hình Thực đơn thì ghi `dishes` và xoá `menu`.
// Danh sách MÓN ĂN / NGUYÊN LIỆU không lưu riêng: tính từ mọi tháng của con (`menuHistory`), dùng cho 2 màn hình danh sách + gợi ý khi nhập.

export interface Dish {
  name: string
  ingredients: string[]
}
export interface MenuDay {
  dishes: Dish[]
  note: string
}
export type MonthMenu = Record<string, MenuDay> // khoá = số ngày "1".."31"

export const menusCol = () => familyCol('babyMenus')
const menuId = (childId: string | null, month: string) => `${childId ?? 'none'}_${month}`

// Chuẩn hoá để so trùng / tìm kiếm: bỏ khoảng trắng thừa, không phân biệt hoa thường, bỏ dấu ("ca rot" vẫn ra "Cà rốt")
export const nameKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()
export const foldKey = (text: string) =>
  nameKey(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
const capital = (s: string) => (s ? s[0].toLocaleUpperCase('vi') + s.slice(1) : s)
export const cleanName = (s: string) => s.trim().replace(/\s+/g, ' ')

// Chuỗi thực đơn cũ -> các món: mỗi dòng 1 món; dòng "Bí đao + táo" = tên giữ nguyên, nguyên liệu [Bí đao, Táo];
// dòng chỉ 1 thứ không có "+" (vd "Cháo bí đỏ") = tên món, chưa có nguyên liệu. "Nghỉ" = không ăn món nào.
export function parseMenuText(text: string): Dish[] {
  return text
    .split('\n')
    .map(cleanName)
    .filter((line) => line && nameKey(line) !== 'nghỉ')
    .map((line) => ({
      name: line,
      ingredients: line.includes('+') ? uniqueNames(line.split('+').map((s) => capital(cleanName(s)))) : [],
    }))
}

export function uniqueNames(list: string[]) {
  const seen = new Set<string>()
  return list.filter((s) => {
    const k = nameKey(s)
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function toDish(v: unknown): Dish | null {
  const d = v as Partial<Dish> | null
  const name = cleanName(String(d?.name ?? ''))
  if (!name) return null
  return { name, ingredients: uniqueNames((Array.isArray(d?.ingredients) ? d.ingredients : []).map((s) => cleanName(String(s)))) }
}

function toDays(d: DocumentData | undefined): MonthMenu {
  const out: MonthMenu = {}
  const days = (d?.days ?? {}) as Record<string, { dishes?: unknown; menu?: unknown; note?: unknown }>
  for (const [k, v] of Object.entries(days)) {
    const dishes = Array.isArray(v?.dishes) ? v.dishes.map(toDish).filter((x): x is Dish => !!x) : parseMenuText(String(v?.menu ?? ''))
    out[k] = { dishes, note: String(v?.note ?? '') }
  }
  return out
}

// Thực đơn 1 tháng của 1 con (realtime, có nhớ tạm). null = đang tải.
export function useMonthMenu(uid: string, childId: string | null, month: string): MonthMenu | null {
  const id = menuId(childId, month)
  return useLiveQuery<MonthMenu>(uid ? familyKey(`babyMenu:${id}`) : null, (on) =>
    onSnapshot(doc(menusCol(), id), (snap) => on(toDays(snap.data({ serverTimestamps: 'estimate' })), snap.metadata.fromCache)),
  )
}

// Mọi tháng của 1 con: map "YYYY-MM" -> thực đơn tháng đó (realtime). null = đang tải.
export function useAllMenus(uid: string, childId: string | null): Record<string, MonthMenu> | null {
  const cid = childId ?? 'none'
  return useLiveQuery<Record<string, MonthMenu>>(uid ? familyKey(`babyMenus:${cid}`) : null, (on) =>
    onSnapshot(query(menusCol(), where('childId', '==', cid)), (snap) => {
      const out: Record<string, MonthMenu> = {}
      for (const d of snap.docs) {
        const data = d.data({ serverTimestamps: 'estimate' })
        out[String(data.month ?? d.id.slice(-7))] = toDays(data)
      }
      on(out, snap.metadata.fromCache)
    }),
  )
}

// Ghi chú của 1 ngày; merge nên chỉ đổi đúng ô đó
export async function saveMenuNote(childId: string | null, month: string, day: number, value: string, by: Actor) {
  await commit(
    setDoc(
      doc(menusCol(), menuId(childId, month)),
      { childId: childId ?? 'none', month, days: { [String(day)]: { note: value } }, updatedAt: serverTimestamp(), updatedByName: by.name },
      { merge: true },
    ),
  )
}

// Các món của 1 ngày (màn hình Thực đơn): thay cả danh sách món của ngày đó, xoá chuỗi `menu` cũ
export async function saveDayDishes(childId: string | null, month: string, day: number, dishes: Dish[], by: Actor) {
  await commit(
    setDoc(
      doc(menusCol(), menuId(childId, month)),
      {
        childId: childId ?? 'none',
        month,
        days: { [String(day)]: { dishes, menu: deleteField() } },
        updatedAt: serverTimestamp(),
        updatedByName: by.name,
      },
      { merge: true },
    ),
  )
}

// ---- Lịch sử món ăn / nguyên liệu (tính từ mọi tháng) ----

export interface DishInfo {
  key: string
  name: string // tên theo lần ăn mới nhất
  ingredients: string[] // nguyên liệu của lần ăn MỚI NHẤT
  lastDate: string // "YYYY-MM-DD"
  times: number // số ngày đã ăn
}
export interface IngredientInfo {
  key: string
  name: string
  lastDate: string
  times: number // số lần chế biến (mỗi món mỗi ngày tính 1 lần)
  dishes: string[] // các món đã dùng nguyên liệu này (mới nhất trước)
  withOthers: string[] // các nguyên liệu đã dùng chung trong cùng món (hay dùng chung nhất trước)
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Thứ tự "mới nhất": ưu tiên các ngày đã qua (tính cả hôm nay); thực đơn lên sẵn cho ngày tương lai chỉ dùng khi chưa từng ăn
function newer(a: string, b: string, now: string) {
  const pa = a <= now
  const pb = b <= now
  if (pa !== pb) return pa
  return pa ? a > b : a < b
}

// `library` = danh sách món có sẵn (chưa gắn ngày, `useDishLibrary`): món chưa ăn ngày nào vẫn có trong danh sách / gợi ý,
// lastDate = "" (hiện "Chưa ăn lần nào"), times = 0; đã ăn thì lấy theo lần ăn mới nhất như thường.
export function menuHistory(all: Record<string, MonthMenu>, library: Dish[] = []) {
  const now = today()
  const entries: { date: string; dish: Dish }[] = []
  for (const [month, days] of Object.entries(all))
    for (const [day, v] of Object.entries(days))
      for (const dish of v.dishes) entries.push({ date: `${month}-${day.padStart(2, '0')}`, dish })
  // Cũ -> mới, để lần sau ghi đè lần trước
  entries.sort((a, b) => (a.date === b.date ? 0 : newer(a.date, b.date, now) ? 1 : -1))

  const dishes = new Map<string, DishInfo>()
  const ings = new Map<string, IngredientInfo & { dishSet: Map<string, string>; withCount: Map<string, { name: string; n: number }> }>()
  // Món có sẵn: ghi trước (coi như cũ nhất, không tính lần ăn) để món đã ăn ghi đè lên
  const eaten = new Set(entries.map((e) => nameKey(e.dish.name)))
  for (const dish of library) {
    const k = nameKey(dish.name)
    if (!k || dishes.has(k) || eaten.has(k)) continue // đã ăn thì lấy theo lần ăn thật
    dishes.set(k, { key: k, name: dish.name, ingredients: dish.ingredients, lastDate: '', times: 0 })
    for (const ing of dish.ingredients) {
      const ik = nameKey(ing)
      const cur = ings.get(ik) ?? { key: ik, name: ing, lastDate: '', times: 0, dishes: [], withOthers: [], dishSet: new Map(), withCount: new Map() }
      cur.dishSet.set(k, dish.name)
      for (const other of dish.ingredients) {
        const ok = nameKey(other)
        if (ok === ik) continue
        const w = cur.withCount.get(ok)
        cur.withCount.set(ok, { name: other, n: (w?.n ?? 0) + 1 })
      }
      ings.set(ik, cur)
    }
  }
  for (const { date, dish } of entries) {
    const k = nameKey(dish.name)
    const prev = dishes.get(k)
    dishes.set(k, { key: k, name: dish.name, ingredients: dish.ingredients, lastDate: date, times: (prev?.times ?? 0) + 1 })
    for (const ing of dish.ingredients) {
      const ik = nameKey(ing)
      const cur = ings.get(ik) ?? { key: ik, name: ing, lastDate: date, times: 0, dishes: [], withOthers: [], dishSet: new Map(), withCount: new Map() }
      cur.name = ing
      cur.lastDate = date
      cur.times += 1
      cur.dishSet.delete(k)
      cur.dishSet.set(k, dish.name) // giữ thứ tự: món mới nhất ở cuối
      for (const other of dish.ingredients) {
        const ok = nameKey(other)
        if (ok === ik) continue
        const w = cur.withCount.get(ok)
        cur.withCount.set(ok, { name: other, n: (w?.n ?? 0) + 1 })
      }
      ings.set(ik, cur)
    }
  }
  const byLast = <T extends { lastDate: string; name: string }>(a: T, b: T) =>
    a.lastDate === b.lastDate ? a.name.localeCompare(b.name, 'vi') : newer(a.lastDate, b.lastDate, now) ? -1 : 1
  return {
    dishes: [...dishes.values()].sort(byLast),
    ingredients: [...ings.values()]
      .map(({ dishSet, withCount, ...rest }) => ({
        ...rest,
        dishes: [...dishSet.values()].reverse(),
        withOthers: [...withCount.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'vi')).map((w) => w.name),
      }))
      .sort(byLast),
  }
}

// Gợi ý khi gõ: chứa chữ đang gõ (không phân biệt dấu / hoa thường), bỏ những cái đã có; chưa gõ gì thì gợi ý những cái dùng gần nhất
export function suggestNames<T extends { name: string }>(list: T[], text: string, exclude: string[], limit = 4): T[] {
  const used = new Set(exclude.map(nameKey))
  const q = foldKey(text)
  return list.filter((x) => !used.has(nameKey(x.name)) && nameKey(x.name) !== nameKey(text) && foldKey(x.name).includes(q)).slice(0, limit)
}

// "2026-11-30" -> "30/11/2026"
export const dateLabel = (iso: string) => iso.split('-').reverse().join('/')

// ---- Danh sách món có sẵn (không gắn ngày) của cả gia đình ----
//   families/{familyId}/babyDishLib/all { dishes: [{ name, ingredients }], updatedAt }
// Dùng cho danh sách Món ăn / Nguyên liệu và gợi ý khi nhập (vd danh sách món mẫu người dùng đưa, nhập bằng script).
export function useDishLibrary(uid: string): Dish[] | null {
  return useLiveQuery<Dish[]>(uid ? familyKey('babyDishLib') : null, (on) =>
    onSnapshot(doc(familyCol('babyDishLib'), 'all'), (snap) => {
      const list = snap.data()?.dishes
      on(Array.isArray(list) ? list.map(toDish).filter((x): x is Dish => !!x) : [], snap.metadata.fromCache)
    }),
  )
}
