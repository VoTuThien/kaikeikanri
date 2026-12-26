import { doc, deleteField, getDocs, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch, type DocumentData } from 'firebase/firestore'
import { familyCol } from '../../../lib/family'
import { commit, requireDb, type Actor } from '../../../lib/firestore'
import { familyKey, useLiveQuery } from '../../../lib/liveQuery'

// Thực đơn ăn dặm theo THÁNG của từng con (màn hình /baby/foods — lịch tháng):
//   families/{familyId}/babyMenus/{childId}_{YYYY-MM}
//     { childId, month "YYYY-MM",
//       days: {
//         "1": {
//           meals: [{ id, name, note, dishes: [{ name, ingredients: string[] }], photoIds: string[] }],
//           dishes: [{ name, ingredients: string[] }]  // tổng hợp từ mọi buổi trong ngày (giữ tương thích cho Đánh giá tuần, Kho món, Ghi chú)
//         },
//         ...
//       },
//       updatedAt, updatedByName }
//   families/{familyId}/babyMenuPhotos/{photoId}   MỖI ẢNH 1 TÀI LIỆU (tối đa 2 ảnh / buổi):
//     { dayKey: "{childId}_{YYYY-MM-DD}", mealId, data (data URL JPEG ≤ 900px ~80–100KB), createdAt, createdByName }
//     Màn hình Lịch tháng KHÔNG tải collection ảnh; chỉ khi bấm vào 1 ngày mới tải các ảnh của đúng ngày đó.
// Tương thích ngược: dữ liệu cũ trước khi chia buổi chỉ có `dishes` / `menu` / `note` ở cấp ngày → tự hiển thị thành 1 buổi mặc định "Cữ 1".

export const MAX_MEAL_PHOTOS = 2

export interface Dish {
  name: string
  ingredients: string[]
}

export interface MealEntry {
  id: string
  name: string
  note: string
  dishes: Dish[]
  photoIds: string[]
}

export interface MenuDay {
  dishes: Dish[]
  note: string
  meals: MealEntry[]
}

export interface MenuPhoto {
  id: string
  mealId: string
  data: string
}

export type MonthMenu = Record<string, MenuDay> // khoá = số ngày "1".."31"

export const menusCol = () => familyCol('babyMenus')
export const menuPhotosCol = () => familyCol('babyMenuPhotos')
const menuId = (childId: string | null, month: string) => `${childId ?? 'none'}_${month}`
export const dayKeyOf = (childId: string | null, isoDate: string) => `${childId ?? 'none'}_${isoDate}`
export const createMealId = () => `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`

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

function toMeal(v: unknown, idx: number): MealEntry | null {
  const m = v as Partial<MealEntry> | null
  if (!m || typeof m !== 'object') return null
  const id = String(m.id ?? '').trim() || `c${idx + 1}`
  const name = cleanName(String(m.name ?? '')) || `Cữ ${idx + 1}`
  const note = String(m.note ?? '')
  const dishes = Array.isArray(m.dishes) ? m.dishes.map(toDish).filter((x): x is Dish => !!x) : []
  const photoIds = Array.isArray(m.photoIds)
    ? m.photoIds
        .map((x) => String(x ?? '').trim())
        .filter(Boolean)
        .slice(0, MAX_MEAL_PHOTOS)
    : []
  return { id, name, note, dishes, photoIds }
}

// Gom toàn bộ món của tất cả buổi ăn trong 1 ngày (gộp nguyên liệu nếu 2 buổi ăn cùng 1 món)
export function flattenMealsDishes(meals: MealEntry[]): Dish[] {
  const map = new Map<string, Dish>()
  for (const meal of meals) {
    for (const dish of meal.dishes) {
      const k = nameKey(dish.name)
      if (!k) continue
      const prev = map.get(k)
      if (!prev) map.set(k, { name: dish.name, ingredients: uniqueNames(dish.ingredients) })
      else map.set(k, { name: prev.name, ingredients: uniqueNames([...prev.ingredients, ...dish.ingredients]) })
    }
  }
  return [...map.values()]
}

function toDays(d: DocumentData | undefined): MonthMenu {
  const out: MonthMenu = {}
  const days = (d?.days ?? {}) as Record<string, { meals?: unknown; dishes?: unknown; menu?: unknown; note?: unknown }>
  for (const [k, v] of Object.entries(days)) {
    if (Array.isArray(v?.meals)) {
      const meals = v.meals.map((m, idx) => toMeal(m, idx)).filter((x): x is MealEntry => !!x)
      out[k] = { meals, dishes: flattenMealsDishes(meals), note: String(v?.note ?? '') }
    } else {
      const dishes = Array.isArray(v?.dishes) ? v.dishes.map(toDish).filter((x): x is Dish => !!x) : parseMenuText(String(v?.menu ?? ''))
      const note = String(v?.note ?? '')
      const meals: MealEntry[] = dishes.length > 0 || note.trim() ? [{ id: 'c1', name: 'Cữ 1', note, dishes, photoIds: [] }] : []
      out[k] = { meals, dishes, note }
    }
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

// Ảnh của TẤT CẢ buổi ăn trong 1 ngày (chỉ tải khi mở màn hình ngày đó). null = đang tải.
export function useDayPhotos(uid: string, childId: string | null, isoDate: string | null): MenuPhoto[] | null {
  const key = isoDate ? dayKeyOf(childId, isoDate) : null
  return useLiveQuery<MenuPhoto[]>(uid && key ? familyKey(`babyMenuPhotos:${key}`) : null, (on) =>
    onSnapshot(query(menuPhotosCol(), where('dayKey', '==', key!)), (snap) => {
      const list: MenuPhoto[] = snap.docs
        .map((d) => {
          const v = d.data()
          return { id: d.id, mealId: String(v.mealId ?? ''), data: String(v.data ?? '') }
        })
        .filter((p) => p.data)
      on(list, snap.metadata.fromCache)
    }),
  )
}

function dayPayload(meals: MealEntry[]) {
  return {
    meals: meals.map((m) => ({
      id: m.id,
      name: cleanName(m.name) || 'Cữ ăn',
      note: m.note,
      dishes: m.dishes,
      photoIds: m.photoIds.slice(0, MAX_MEAL_PHOTOS),
    })),
    dishes: flattenMealsDishes(meals),
    note: deleteField(),
    menu: deleteField(),
  }
}

// Ghi lại toàn bộ danh sách buổi ăn của 1 ngày (tự đồng bộ `dishes` để Đánh giá tuần / Kho món / Ghi chú đọc luôn)
export async function saveDayMeals(childId: string | null, month: string, day: number, meals: MealEntry[], by: Actor) {
  await commit(
    setDoc(
      doc(menusCol(), menuId(childId, month)),
      { childId: childId ?? 'none', month, days: { [String(day)]: dayPayload(meals) }, updatedAt: serverTimestamp(), updatedByName: by.name },
      { merge: true },
    ),
  )
}

export async function addMealToDay(childId: string | null, month: string, day: number, current: MealEntry[], name: string, by: Actor): Promise<MealEntry> {
  const meal: MealEntry = {
    id: createMealId(),
    name: cleanName(name) || `Cữ ${current.length + 1}`,
    note: '',
    dishes: [],
    photoIds: [],
  }
  await saveDayMeals(childId, month, day, [...current, meal], by)
  return meal
}

export async function renameMeal(childId: string | null, month: string, day: number, current: MealEntry[], mealId: string, name: string, by: Actor) {
  const trimmed = cleanName(name)
  if (!trimmed) return
  const next = current.map((m) => (m.id === mealId ? { ...m, name: trimmed } : m))
  await saveDayMeals(childId, month, day, next, by)
}

export async function saveMealNote(childId: string | null, month: string, day: number, current: MealEntry[], mealId: string, note: string, by: Actor) {
  const next = current.map((m) => (m.id === mealId ? { ...m, note } : m))
  await saveDayMeals(childId, month, day, next, by)
}

// Xoá 1 buổi ăn cùng toàn bộ ảnh của buổi đó trong 1 batch
export async function deleteMealFromDay(childId: string | null, month: string, day: number, current: MealEntry[], mealId: string, by: Actor) {
  const target = current.find((m) => m.id === mealId)
  const next = current.filter((m) => m.id !== mealId)
  const batch = writeBatch(requireDb())
  batch.set(
    doc(menusCol(), menuId(childId, month)),
    { childId: childId ?? 'none', month, days: { [String(day)]: dayPayload(next) }, updatedAt: serverTimestamp(), updatedByName: by.name },
    { merge: true },
  )
  for (const pid of target?.photoIds ?? []) batch.delete(doc(menuPhotosCol(), pid))
  await commit(batch.commit())
}

// Thêm 1 hoặc 2 ảnh cho 1 buổi ăn (tối đa MAX_MEAL_PHOTOS = 2) trong 1 batch
export async function addMealPhotos(
  childId: string | null,
  isoDate: string,
  current: MealEntry[],
  mealId: string,
  dataUrls: string[],
  by: Actor,
) {
  const target = current.find((m) => m.id === mealId)
  if (!target) return
  const room = Math.max(0, MAX_MEAL_PHOTOS - target.photoIds.length)
  const toAdd = dataUrls.slice(0, room)
  if (toAdd.length === 0) return

  const month = isoDate.slice(0, 7)
  const day = Number(isoDate.slice(8))
  const dayKey = dayKeyOf(childId, isoDate)
  const batch = writeBatch(requireDb())
  const newIds: string[] = []
  for (const data of toAdd) {
    const ref = doc(menuPhotosCol())
    newIds.push(ref.id)
    batch.set(ref, { dayKey, mealId, data, createdAt: serverTimestamp(), createdByName: by.name })
  }
  const next = current.map((m) => (m.id === mealId ? { ...m, photoIds: [...m.photoIds, ...newIds].slice(0, MAX_MEAL_PHOTOS) } : m))
  batch.set(
    doc(menusCol(), menuId(childId, month)),
    { childId: childId ?? 'none', month, days: { [String(day)]: dayPayload(next) }, updatedAt: serverTimestamp(), updatedByName: by.name },
    { merge: true },
  )
  await commit(batch.commit())
}

// Xoá 1 ảnh khỏi buổi ăn (xoá cả photoId trên buổi lẫn tài liệu ảnh trong `babyMenuPhotos`)
export async function deleteMealPhoto(
  childId: string | null,
  isoDate: string,
  current: MealEntry[],
  mealId: string,
  photoId: string,
  by: Actor,
) {
  const month = isoDate.slice(0, 7)
  const day = Number(isoDate.slice(8))
  const next = current.map((m) => (m.id === mealId ? { ...m, photoIds: m.photoIds.filter((id) => id !== photoId) } : m))
  const batch = writeBatch(requireDb())
  batch.set(
    doc(menusCol(), menuId(childId, month)),
    { childId: childId ?? 'none', month, days: { [String(day)]: dayPayload(next) }, updatedAt: serverTimestamp(), updatedByName: by.name },
    { merge: true },
  )
  batch.delete(doc(menuPhotosCol(), photoId))
  await commit(batch.commit())
}

// Lưu danh sách món của 1 buổi ăn (màn hình Danh sách món): cập nhật buổi đó + đồng bộ `dishes` cả ngày + thêm món mới vào kho
export async function saveMealDishes(
  childId: string | null,
  month: string,
  day: number,
  current: MealEntry[],
  mealId: string,
  dishes: Dish[],
  by: Actor,
  lib?: DishLib,
  added: Dish[] = [],
) {
  const exists = current.some((m) => m.id === mealId)
  const next = exists
    ? current.map((m) => (m.id === mealId ? { ...m, dishes } : m))
    : [...current, { id: mealId, name: `Cữ ${current.length + 1}`, note: '', dishes, photoIds: [] }]

  const batch = writeBatch(requireDb())
  batch.set(
    doc(menusCol(), menuId(childId, month)),
    { childId: childId ?? 'none', month, days: { [String(day)]: dayPayload(next) }, updatedAt: serverTimestamp(), updatedByName: by.name },
    { merge: true },
  )
  if (lib) {
    const nextLib = lib.dishes.map((d) => ({ ...d }))
    const index = new Map(nextLib.map((d, i) => [nameKey(d.name), i]))
    let changed = false
    for (const d of added) {
      const i = index.get(nameKey(d.name))
      if (i === undefined) {
        index.set(nameKey(d.name), nextLib.length)
        nextLib.push({ name: d.name, ingredients: d.ingredients })
        changed = true
      } else if (!nextLib[i].ingredients.length && d.ingredients.length) {
        nextLib[i] = { ...nextLib[i], ingredients: d.ingredients }
        changed = true
      }
    }
    if (changed) batch.set(libDoc(), { dishes: nextLib, updatedAt: serverTimestamp(), updatedByName: by.name }, { merge: true })
  }
  await commit(batch.commit())
}

// ĐỔI / CHUYỂN toàn bộ thực đơn (các buổi ăn, ghi chú và cả ảnh) giữa 2 ngày bất kỳ (cùng tháng hoặc khác tháng) trong 1 batch
export async function swapOrMoveDay(childId: string | null, fromIso: string, toIso: string, allMenus: Record<string, MonthMenu>, by: Actor) {
  if (fromIso === toIso) return
  const fromMonth = fromIso.slice(0, 7)
  const fromDay = Number(fromIso.slice(8))
  const toMonth = toIso.slice(0, 7)
  const toDay = Number(toIso.slice(8))

  const fromMeals = allMenus[fromMonth]?.[String(fromDay)]?.meals ?? []
  const toMeals = allMenus[toMonth]?.[String(toDay)]?.meals ?? []

  const batch = writeBatch(requireDb())
  if (fromMonth === toMonth) {
    batch.set(
      doc(menusCol(), menuId(childId, fromMonth)),
      {
        childId: childId ?? 'none',
        month: fromMonth,
        days: {
          [String(fromDay)]: dayPayload(toMeals),
          [String(toDay)]: dayPayload(fromMeals),
        },
        updatedAt: serverTimestamp(),
        updatedByName: by.name,
      },
      { merge: true },
    )
  } else {
    batch.set(
      doc(menusCol(), menuId(childId, fromMonth)),
      {
        childId: childId ?? 'none',
        month: fromMonth,
        days: { [String(fromDay)]: dayPayload(toMeals) },
        updatedAt: serverTimestamp(),
        updatedByName: by.name,
      },
      { merge: true },
    )
    batch.set(
      doc(menusCol(), menuId(childId, toMonth)),
      {
        childId: childId ?? 'none',
        month: toMonth,
        days: { [String(toDay)]: dayPayload(fromMeals) },
        updatedAt: serverTimestamp(),
        updatedByName: by.name,
      },
      { merge: true },
    )
  }

  // Đổi `dayKey` trên các tài liệu ảnh đi kèm các buổi ăn của 2 ngày
  const fromKey = dayKeyOf(childId, fromIso)
  const toKey = dayKeyOf(childId, toIso)
  for (const m of fromMeals) {
    for (const pid of m.photoIds) batch.update(doc(menuPhotosCol(), pid), { dayKey: toKey })
  }
  for (const m of toMeals) {
    for (const pid of m.photoIds) batch.update(doc(menuPhotosCol(), pid), { dayKey: fromKey })
  }
  await commit(batch.commit())
}

// Xoá toàn bộ thực đơn (các buổi ăn, ghi chú và ảnh) của các ngày `dates` ("YYYY-MM-DD", gộp 1 batch theo tháng); giữ nguyên kho món ăn
export async function clearDaysDishes(childId: string | null, dates: string[], by: Actor, allMenus?: Record<string, MonthMenu>) {
  const byMonth = new Map<string, number[]>()
  const photoIdsToDelete: string[] = []
  for (const iso of dates) {
    const month = iso.slice(0, 7)
    const day = Number(iso.slice(8))
    if (!month || !day) continue
    const list = byMonth.get(month) ?? []
    if (!list.includes(day)) list.push(day)
    byMonth.set(month, list)
    for (const m of allMenus?.[month]?.[String(day)]?.meals ?? []) {
      for (const pid of m.photoIds) photoIdsToDelete.push(pid)
    }
  }
  if (byMonth.size === 0) return
  const batch = writeBatch(requireDb())
  for (const [month, days] of byMonth) {
    const dayPatch: Record<string, ReturnType<typeof dayPayload>> = {}
    for (const d of days) dayPatch[String(d)] = dayPayload([])
    batch.set(
      doc(menusCol(), menuId(childId, month)),
      { childId: childId ?? 'none', month, days: dayPatch, updatedAt: serverTimestamp(), updatedByName: by.name },
      { merge: true },
    )
  }
  for (const pid of photoIdsToDelete) batch.delete(doc(menuPhotosCol(), pid))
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

function renameInDishList(list: Dish[], fromKey: string, toName: string): Dish[] {
  const seen = new Set<string>()
  return list
    .map((x) => (nameKey(x.name) === fromKey ? { ...x, name: toName } : x))
    .filter((x) => {
      const k = nameKey(x.name)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
}

// Ghi cả kho món ăn (đã thêm / sửa / xoá) + bật `managed`. Đổi TÊN 1 món (`rename`) thì đổi luôn tên món đó trong MỌI thực đơn đã lập
// của cả gia đình (cả trong từng buổi ăn `meals` lẫn tổng hợp `dishes`). Sửa nguyên liệu / xoá món KHÔNG đụng tới thực đơn đã lập.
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
        const hasInDishes = v.dishes.some((x) => nameKey(x.name) === from)
        const hasInMeals = v.meals.some((m) => m.dishes.some((x) => nameKey(x.name) === from))
        if (!hasInDishes && !hasInMeals) continue
        if (v.meals.length > 0) {
          const nextMeals = v.meals.map((m) => ({ ...m, dishes: renameInDishList(m.dishes, from, rename.to) }))
          patch[`days.${day}.meals`] = nextMeals
          patch[`days.${day}.dishes`] = flattenMealsDishes(nextMeals)
        } else {
          patch[`days.${day}.dishes`] = renameInDishList(v.dishes, from, rename.to)
        }
        patch[`days.${day}.menu`] = deleteField()
      }
      if (Object.keys(patch).length) batch.update(d.ref, { ...patch, updatedAt: serverTimestamp(), updatedByName: by.name })
    }
  }
  await commit(batch.commit())
}
