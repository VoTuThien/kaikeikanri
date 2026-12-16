import { doc, deleteField, getDocs, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch, type DocumentData } from 'firebase/firestore'
import { familyCol } from '../../../lib/family'
import { commit, requireDb, type Actor } from '../../../lib/firestore'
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

// ĐỔI thực đơn (các món) VÀ GHI CHÚ của 2 ngày trong cùng 1 tháng cho nhau (kéo thả ô Thực đơn ở /baby/foods).
// Ngày chưa có món = danh sách rỗng (kéo sang ngày trống = chuyển thực đơn sang ngày đó). 1 lần ghi merge cho cả 2 ngày.
export async function swapDayDishes(childId: string | null, month: string, a: number, b: number, days: MonthMenu, by: Actor) {
  if (a === b) return
  const dishesOf = (d: number) => days[String(d)]?.dishes ?? []
  const noteOf = (d: number) => days[String(d)]?.note ?? ''
  await commit(
    setDoc(
      doc(menusCol(), menuId(childId, month)),
      {
        childId: childId ?? 'none',
        month,
        days: {
          [String(a)]: { dishes: dishesOf(b), note: noteOf(b), menu: deleteField() },
          [String(b)]: { dishes: dishesOf(a), note: noteOf(a), menu: deleteField() },
        },
        updatedAt: serverTimestamp(),
        updatedByName: by.name,
      },
      { merge: true },
    ),
  )
}

// Các món của 1 ngày (màn hình Thực đơn): thay cả danh sách món của ngày đó, xoá chuỗi `menu` cũ.
// `added` = các món MỚI THÊM vào ngày này (không có lúc mở màn hình): món nào chưa có trong KHO MÓN ĂN thì thêm vào kho (cùng 1 batch);
// món đã có trong kho mà kho chưa có nguyên liệu thì điền nguyên liệu vừa nhập. Bỏ món khỏi 1 ngày KHÔNG xoá món khỏi kho.
export async function saveDayDishes(childId: string | null, month: string, day: number, dishes: Dish[], by: Actor, lib?: DishLib, added: Dish[] = []) {
  const batch = writeBatch(requireDb())
  batch.set(
    doc(menusCol(), menuId(childId, month)),
    {
      childId: childId ?? 'none',
      month,
      days: { [String(day)]: { dishes, menu: deleteField() } },
      updatedAt: serverTimestamp(),
      updatedByName: by.name,
    },
    { merge: true },
  )
  if (lib) {
    const next = lib.dishes.map((d) => ({ ...d }))
    const index = new Map(next.map((d, i) => [nameKey(d.name), i]))
    let changed = false
    for (const d of added) {
      const i = index.get(nameKey(d.name))
      if (i === undefined) {
        index.set(nameKey(d.name), next.length)
        next.push({ name: d.name, ingredients: d.ingredients })
        changed = true
      } else if (!next[i].ingredients.length && d.ingredients.length) {
        next[i] = { ...next[i], ingredients: d.ingredients }
        changed = true
      }
    }
    if (changed) batch.set(libDoc(), { dishes: next, updatedAt: serverTimestamp(), updatedByName: by.name }, { merge: true })
  }
  await commit(batch.commit())
}

// Xoá toàn bộ món ăn của các ngày `dates` ("YYYY-MM-DD", gộp 1 batch theo tháng); giữ nguyên cột Ghi chú của từng ngày và kho món ăn
export async function clearDaysDishes(childId: string | null, dates: string[], by: Actor) {
  const byMonth = new Map<string, number[]>()
  for (const iso of dates) {
    const month = iso.slice(0, 7)
    const day = Number(iso.slice(8))
    if (!month || !day) continue
    const list = byMonth.get(month) ?? []
    if (!list.includes(day)) list.push(day)
    byMonth.set(month, list)
  }
  if (byMonth.size === 0) return
  const batch = writeBatch(requireDb())
  for (const [month, days] of byMonth) {
    const dayPatch: Record<string, { dishes: Dish[]; menu: ReturnType<typeof deleteField> }> = {}
    for (const d of days) dayPatch[String(d)] = { dishes: [], menu: deleteField() }
    batch.set(
      doc(menusCol(), menuId(childId, month)),
      { childId: childId ?? 'none', month, days: dayPatch, updatedAt: serverTimestamp(), updatedByName: by.name },
      { merge: true },
    )
  }
  await commit(batch.commit())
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
// Đã QUẢN LÝ kho (`lib.managed`, sau lần thêm / sửa / xoá đầu tiên ở màn hình Món ăn): danh sách món = ĐÚNG các món trong kho
// (tên + nguyên liệu theo kho; số ngày / lần ăn cuối vẫn tính từ thực đơn) → món đã xoá khỏi kho không còn trong danh sách / gợi ý.
export function menuHistory(all: Record<string, MonthMenu>, lib: DishLib = { dishes: [], managed: false }) {
  const library = lib.dishes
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
  const dishList = lib.managed
    ? library.map((d) => {
        const k = nameKey(d.name)
        const h = dishes.get(k)
        return { key: k, name: d.name, ingredients: d.ingredients, lastDate: h?.lastDate ?? '', times: h?.times ?? 0 }
      })
    : [...dishes.values()]
  return {
    dishes: dishList.sort(byLast),
    ingredients: [...ings.values()]
      .map(({ dishSet, withCount, ...rest }) => ({
        ...rest,
        dishes: [...dishSet.values()].reverse(),
        withOthers: [...withCount.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'vi')).map((w) => w.name),
      }))
      .sort(byLast),
  }
}

// Gợi ý khi gõ: chứa chữ đang gõ (không phân biệt dấu / hoa thường), bỏ những mục trong `exclude`;
// giữ cả mục khớp đúng tên (để chạm chọn lấy nguyên liệu từ kho), xếp ưu tiên khớp sát (đúng tên -> bắt đầu có dấu -> bắt đầu không dấu -> chứa có dấu -> chứa không dấu),
// trong cùng mức giữ nguyên thứ tự dùng gần nhất. Chưa gõ gì thì hiện các mục gần đây nhất (cuộn được trong khung gợi ý).
export function suggestNames<T extends { name: string }>(list: T[], text: string, exclude: string[], limit = 24): T[] {
  const used = new Set(exclude.map(nameKey))
  const raw = nameKey(text)
  const q = foldKey(text)
  if (!q) return list.filter((x) => !used.has(nameKey(x.name))).slice(0, Math.min(limit, 12))

  const rank = (name: string): number => {
    const nk = nameKey(name)
    const fk = foldKey(name)
    if (nk === raw || fk === q) return 0
    if (nk.startsWith(raw)) return 1
    if (fk.startsWith(q)) return 2
    if (nk.includes(raw)) return 3
    if (fk.includes(q)) return 4
    return -1
  }

  const matched: { item: T; r: number; idx: number }[] = []
  for (let i = 0; i < list.length; i++) {
    const x = list[i]
    if (used.has(nameKey(x.name))) continue
    const r = rank(x.name)
    if (r >= 0) matched.push({ item: x, r, idx: i })
  }
  matched.sort((a, b) => a.r - b.r || a.idx - b.idx)
  return matched.slice(0, limit).map((m) => m.item)
}

// "2026-11-30" -> "30/11/2026"
export const dateLabel = (iso: string) => iso.split('-').reverse().join('/')

// ---- KHO MÓN ĂN của cả gia đình (không gắn ngày) ----
//   families/{familyId}/babyDishLib/all { dishes: [{ name, ingredients }], managed, updatedAt, updatedByName }
// Lúc đầu là danh sách món mẫu (nhập bằng script); màn hình Món ăn hiện kho = món có sẵn + món đã từng ăn (`menuHistory`).
// Lần THÊM / SỬA / XOÁ đầu tiên ở màn hình Món ăn ghi lại cả danh sách đang hiện vào kho và bật `managed`: từ đó kho là nguồn chính.
// Món mới nhập ở Thực đơn 1 ngày tự thêm vào kho (`saveDayDishes`).
export interface DishLib {
  dishes: Dish[]
  managed: boolean
}
const libDoc = () => doc(familyCol('babyDishLib'), 'all')

export function useDishLibrary(uid: string): DishLib | null {
  return useLiveQuery<DishLib>(uid ? familyKey('babyDishLib') : null, (on) =>
    onSnapshot(libDoc(), (snap) => {
      const data = snap.data()
      const list = data?.dishes
      on({ dishes: Array.isArray(list) ? list.map(toDish).filter((x): x is Dish => !!x) : [], managed: !!data?.managed }, snap.metadata.fromCache)
    }),
  )
}

// Ghi cả kho món ăn (đã thêm / sửa / xoá) + bật `managed`. Đổi TÊN 1 món (`rename`) thì đổi luôn tên món đó trong MỌI thực đơn đã lập
// của cả gia đình (mọi con, mọi tháng; trùng tên món khác trong cùng ngày thì gộp làm 1). Sửa nguyên liệu / xoá món KHÔNG đụng tới
// thực đơn đã lập (ngày đã ăn vẫn giữ đúng những gì đã nấu).
export async function saveDishLib(dishes: Dish[], by: Actor, rename?: { from: string; to: string }) {
  const batch = writeBatch(requireDb())
  batch.set(libDoc(), { dishes, managed: true, updatedAt: serverTimestamp(), updatedByName: by.name })
  if (rename && rename.from !== rename.to) {
    const from = nameKey(rename.from)
    const snap = await getDocs(menusCol())
    for (const d of snap.docs) {
      const days = toDays(d.data())
      const patch: Record<string, unknown> = {}
      for (const [day, v] of Object.entries(days)) {
        if (!v.dishes.some((x) => nameKey(x.name) === from)) continue
        const seen = new Set<string>()
        patch[`days.${day}.dishes`] = v.dishes
          .map((x) => (nameKey(x.name) === from ? { ...x, name: rename.to } : x))
          .filter((x) => {
            const k = nameKey(x.name)
            if (seen.has(k)) return false
            seen.add(k)
            return true
          })
        patch[`days.${day}.menu`] = deleteField()
      }
      if (Object.keys(patch).length) batch.update(d.ref, { ...patch, updatedAt: serverTimestamp(), updatedByName: by.name })
    }
  }
  await commit(batch.commit())
}
