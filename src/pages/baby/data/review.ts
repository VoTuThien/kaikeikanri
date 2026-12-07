import { doc, onSnapshot, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore'
import { askGeminiJson, parseJsonLoose } from '../../../lib/gemini'
import { familyCol } from '../../../lib/family'
import { commit, requireDb, type Actor } from '../../../lib/firestore'
import { familyKey, useLiveQuery } from '../../../lib/liveQuery'
import { cleanName, nameKey, type Dish, type DishLib, type MonthMenu } from './menu'

// ---- Đánh giá dinh dưỡng theo TUẦN (màn hình /baby/review) ----
// Chấm điểm theo ĐỘ ĐA DẠNG 8 NHÓM THỰC PHẨM của WHO cho trẻ 6–23 tháng (thực đơn chỉ có tên món + nguyên liệu, KHÔNG có số gam
// nên không tính calo / vi chất): 1 ngày ăn đủ ≥ 5/8 nhóm là đạt. Nhóm "Sữa mẹ" không có trong thực đơn → ô "Bé còn bú mẹ" (nhớ theo con).
// 2 phần:
// 1. AI chỉ PHÂN LOẠI mỗi nguyên liệu vào nhóm (+ giàu sắt hay không), lưu lại dùng chung cả gia đình:
//      families/{familyId}/babyFoodGroups/all { items: { [nameKey]: { name, groups: GroupId[], iron } }, updatedAt }
//    → chấm điểm do APP TỰ TÍNH (`weekScore`), lần nào cũng ra cùng kết quả, không tốn lượt gọi.
// 2. AI viết NHẬN XÉT + GỢI Ý dựa trên bảng điểm đó, lưu theo con + tuần:
//      families/{familyId}/babyReviews/{childId}_{YYYY-MM-DD thứ 2} { childId, week, sig, ageMonths, breastfed, summary, strengths, gaps,
//        suggestions: [{ food, group, reason, dishes: [{ name, ingredients }] }], createdAt, createdByName }
//    `sig` = dấu của thực đơn tuần lúc đánh giá: thực đơn đổi thì màn hình báo "Thực đơn đã thay đổi · Đánh giá lại".

export type GroupId = 'breastmilk' | 'grain' | 'legume' | 'dairy' | 'meat' | 'egg' | 'vitA' | 'fruitveg'
export const GROUPS: { id: GroupId; name: string; short: string; icon: string }[] = [
  { id: 'breastmilk', name: 'Sữa mẹ', short: 'Sữa mẹ', icon: '🍼' },
  { id: 'grain', name: 'Ngũ cốc, củ (gạo, mì, khoai…)', short: 'Tinh bột', icon: '🌽' },
  { id: 'legume', name: 'Đậu, hạt', short: 'Đậu, hạt', icon: '🫘' },
  { id: 'dairy', name: 'Sữa, chế phẩm sữa (sữa chua, phô mai, sữa công thức)', short: 'Sữa', icon: '🥣' },
  { id: 'meat', name: 'Thịt, cá, hải sản, nội tạng', short: 'Thịt, cá', icon: '🍜' },
  { id: 'egg', name: 'Trứng', short: 'Trứng', icon: '🐣' },
  { id: 'vitA', name: 'Rau quả giàu vitamin A (cam, vàng, xanh đậm)', short: 'Rau quả A', icon: '🥕' },
  { id: 'fruitveg', name: 'Rau quả khác', short: 'Rau quả', icon: '🥬' },
]
const GROUP_IDS = new Set<string>(GROUPS.map((g) => g.id))
export const MDD = 5 // đa dạng tối thiểu: ≥ 5/8 nhóm / ngày
export const MIN_DAYS = 4 // ít hơn số ngày có thực đơn này thì cảnh báo đánh giá chưa chính xác
const REVIEW_TIMEOUT_MS = 20000

export interface FoodClass {
  name: string
  groups: GroupId[]
  iron: boolean
}
export type FoodGroups = Record<string, FoodClass> // khoá = nameKey

export interface Suggestion {
  food: string
  group: GroupId | null
  reason: string
  dishes: Dish[]
}
export interface Review {
  sig: string
  ageMonths: number | null
  breastfed: boolean
  summary: string
  strengths: string[]
  gaps: string[]
  suggestions: Suggestion[]
  createdAt: Date | null
  createdByName: string
}

const groupsDoc = () => doc(familyCol('babyFoodGroups'), 'all')
const reviewsCol = () => familyCol('babyReviews')
const reviewId = (childId: string | null, week: string) => `${childId ?? 'none'}_${week}`

// ---- Tuần ----
const pad = (n: number) => String(n).padStart(2, '0')
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export function parseIso(s: string) {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
// Thứ 2 của tuần chứa ngày d
export function mondayOf(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
// 7 ngày "YYYY-MM-DD" của tuần bắt đầu từ thứ 2 `week`
export const weekDates = (week: string) => Array.from({ length: 7 }, (_, i) => isoDate(addDays(parseIso(week), i)))
// Tuần trọn vẹn gần nhất (tuần trước)
export const lastFullWeek = () => isoDate(addDays(mondayOf(new Date()), -7))

const dayOf = (all: Record<string, MonthMenu>, date: string) => all[date.slice(0, 7)]?.[String(Number(date.slice(8)))]

// Thứ cần phân loại của 1 món: các nguyên liệu; món chưa có nguyên liệu thì dùng chính tên món (vd "Cháo trắng")
const partsOf = (dish: Dish) => (dish.ingredients.length ? dish.ingredients : [dish.name])

// ---- Chấm điểm (app tự tính) ----
export interface DayScore {
  date: string
  hasMenu: boolean
  dishes: Dish[]
  groups: Set<GroupId>
  iron: boolean
  count: number // số nhóm (tính cả sữa mẹ nếu bé còn bú)
}
export interface WeekScore {
  days: DayScore[]
  daysWithMenu: number
  daysMdd: number // số ngày đạt ≥ 5 nhóm (chỉ tính ngày có thực đơn)
  ironDays: number
  groupDays: Record<GroupId, number>
  unknown: string[] // nguyên liệu / món chưa được phân loại
  newFoods: string[] // nguyên liệu lần đầu xuất hiện trong tuần này
}

export function weekScore(all: Record<string, MonthMenu>, week: string, classes: FoodGroups, breastfed: boolean): WeekScore {
  const dates = weekDates(week)
  const unknown = new Map<string, string>()
  const groupDays = Object.fromEntries(GROUPS.map((g) => [g.id, 0])) as Record<GroupId, number>
  const days = dates.map((date): DayScore => {
    const dishes = dayOf(all, date)?.dishes ?? []
    const groups = new Set<GroupId>()
    let iron = false
    for (const dish of dishes)
      for (const part of partsOf(dish)) {
        const c = classes[nameKey(part)]
        if (!c) {
          unknown.set(nameKey(part), part)
          continue
        }
        c.groups.forEach((g) => groups.add(g))
        if (c.iron) iron = true
      }
    const hasMenu = dishes.length > 0
    if (hasMenu && breastfed) groups.add('breastmilk')
    groups.forEach((g) => groupDays[g]++)
    return { date, hasMenu, dishes, groups, iron, count: groups.size }
  })
  // Nguyên liệu mới: chưa từng có ở các ngày TRƯỚC tuần này
  const before = new Set<string>()
  for (const [month, mdays] of Object.entries(all))
    for (const [d, v] of Object.entries(mdays)) {
      if (`${month}-${pad(Number(d))}` >= dates[0]) continue
      v.dishes.forEach((dish) => dish.ingredients.forEach((i) => before.add(nameKey(i))))
    }
  const fresh = new Map<string, string>()
  days.forEach((d) => d.dishes.forEach((dish) => dish.ingredients.forEach((i) => !before.has(nameKey(i)) && fresh.set(nameKey(i), i))))
  const withMenu = days.filter((d) => d.hasMenu)
  return {
    days,
    daysWithMenu: withMenu.length,
    daysMdd: withMenu.filter((d) => d.count >= MDD).length,
    ironDays: withMenu.filter((d) => d.iron).length,
    groupDays,
    unknown: [...unknown.values()],
    newFoods: [...fresh.values()],
  }
}

// Dấu của thực đơn tuần (đổi món / nguyên liệu / ô bú mẹ thì dấu đổi)
export function weekSig(all: Record<string, MonthMenu>, week: string, breastfed: boolean) {
  const text = JSON.stringify([breastfed, weekDates(week).map((d) => (dayOf(all, d)?.dishes ?? []).map((x) => [nameKey(x.name), x.ingredients.map(nameKey)]))])
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return h.toString(36)
}

// Tháng tuổi vào ngày cuối tuần (null = chưa có ngày sinh)
export function ageMonthsAt(birthDate: string | undefined, date: string): number | null {
  if (!birthDate) return null
  const [y, m, d] = birthDate.split('-').map(Number)
  const [ty, tm, td] = date.split('-').map(Number)
  if (!y) return null
  let months = (ty - y) * 12 + (tm - m)
  if (td < d) months--
  return Math.max(0, months)
}

// ---- Đọc dữ liệu ----
export function useFoodGroups(uid: string): FoodGroups | null {
  return useLiveQuery<FoodGroups>(uid ? familyKey('babyFoodGroups') : null, (on) =>
    onSnapshot(groupsDoc(), (snap) => {
      const items = (snap.data()?.items ?? {}) as Record<string, Partial<FoodClass>>
      const out: FoodGroups = {}
      for (const [k, v] of Object.entries(items))
        out[k] = { name: String(v.name ?? k), groups: (Array.isArray(v.groups) ? v.groups : []).filter((g): g is GroupId => GROUP_IDS.has(g)), iron: !!v.iron }
      on(out, snap.metadata.fromCache)
    }),
  )
}

const strList = (v: unknown, max = 6) =>
  (Array.isArray(v) ? v : [])
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
    .slice(0, max)

function toSuggestions(v: unknown): Suggestion[] {
  return (Array.isArray(v) ? v : [])
    .map((x) => {
      const s = x as Record<string, unknown>
      const food = cleanName(String(s?.food ?? ''))
      if (!food) return null
      const group = GROUP_IDS.has(String(s?.group)) ? (String(s.group) as GroupId) : null
      const dishes = (Array.isArray(s?.dishes) ? s.dishes : [])
        .map((d) => {
          const dd = d as Record<string, unknown>
          const name = cleanName(String(dd?.name ?? ''))
          return name ? { name, ingredients: strList(dd?.ingredients, 8).map(cleanName) } : null
        })
        .filter((d): d is Dish => !!d)
        .slice(0, 3)
      return { food, group, reason: String(s?.reason ?? '').trim(), dishes }
    })
    .filter((x): x is Suggestion => !!x)
    .slice(0, 6)
}

// Đánh giá đã lưu của 1 con, 1 tuần (undefined = chưa đánh giá, null = đang tải)
export function useReview(uid: string, childId: string | null, week: string): Review | undefined | null {
  const id = reviewId(childId, week)
  const v = useLiveQuery<Review | 'none'>(uid ? familyKey(`babyReview:${id}`) : null, (on) =>
    onSnapshot(doc(reviewsCol(), id), (snap) => {
      const d = snap.data({ serverTimestamps: 'estimate' })
      if (!d) return on('none', snap.metadata.fromCache)
      on(
        {
          sig: String(d.sig ?? ''),
          ageMonths: typeof d.ageMonths === 'number' ? d.ageMonths : null,
          breastfed: !!d.breastfed,
          summary: String(d.summary ?? ''),
          strengths: strList(d.strengths),
          gaps: strList(d.gaps),
          suggestions: toSuggestions(d.suggestions),
          createdAt: d.createdAt?.toDate?.() ?? null,
          createdByName: String(d.createdByName ?? ''),
        },
        snap.metadata.fromCache,
      )
    }),
  )
  return v === null ? null : v === 'none' ? undefined : v
}

// ---- Gọi AI ----

// Phân loại các nguyên liệu / món chưa có trong bảng, 1 lần gọi; ghi thêm vào bảng dùng chung (merge, không đè cái đã có)
export async function classifyFoods(names: string[]): Promise<FoodGroups> {
  const list = [...new Map(names.map((n) => [nameKey(n), cleanName(n)])).values()].filter(Boolean).slice(0, 120)
  if (!list.length) return {}
  const prompt = [
    'Bạn là chuyên gia dinh dưỡng trẻ em. Phân loại từng thực phẩm (nguyên liệu hoặc tên món ăn dặm của bé tại Việt Nam) vào 8 NHÓM THỰC PHẨM của WHO:',
    ...GROUPS.map((g) => `- "${g.id}": ${g.name}`),
    'Quy tắc: 1 thực phẩm có thể thuộc nhiều nhóm nếu là món gồm nhiều thứ (vd "Cháo trứng" -> ["grain", "egg"]); gia vị, dầu ăn, nước, đường, muối -> []; sữa công thức -> ["dairy"];',
    'bí đỏ, cà rốt, khoai lang cam, rau ngót, cải bó xôi, xoài chín, đu đủ -> "vitA". Trường "iron" = true nếu là thực phẩm GIÀU SẮT (thịt đỏ, gan, lòng đỏ trứng, cá, tôm, đậu, rau xanh đậm, ngũ cốc bổ sung sắt).',
    'Chỉ trả về ĐÚNG 1 mảng JSON theo đúng thứ tự, độ dài bằng số thực phẩm, mỗi phần tử dạng {"groups": ["..."], "iron": true/false}. Không giải thích.',
    '',
    'Danh sách:',
    ...list.map((n, i) => `${i + 1}. ${n}`),
  ].join('\n')
  const parsed = parseJsonLoose(await askGeminiJson(prompt, { timeoutMs: REVIEW_TIMEOUT_MS, temperature: 0.1 }))
  if (!Array.isArray(parsed)) throw new Error('AI trả về dữ liệu không đọc được, thử lại sau.')
  const out: FoodGroups = {}
  list.forEach((name, i) => {
    const r = parsed[i] as { groups?: unknown; iron?: unknown } | undefined
    if (!r) return
    const groups = (Array.isArray(r.groups) ? r.groups : []).map(String).filter((g): g is GroupId => GROUP_IDS.has(g) && g !== 'breastmilk')
    out[nameKey(name)] = { name, groups: [...new Set(groups)], iron: !!r.iron }
  })
  if (Object.keys(out).length)
    await commit(setDoc(groupsDoc(), { items: out, updatedAt: serverTimestamp() }, { merge: true }))
  return out
}

const shortDate = (iso: string) => `${Number(iso.slice(8))}/${Number(iso.slice(5, 7))}`
const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']

// Viết nhận xét + gợi ý dựa trên bảng điểm đã tính, lưu lại theo con + tuần
export async function writeReview(input: {
  childId: string | null
  week: string
  sig: string
  ageMonths: number | null
  breastfed: boolean
  score: WeekScore
  classes: FoodGroups
  knownDishes: string[]
  by: Actor
}) {
  const { score, classes } = input
  const label = (g: GroupId) => GROUPS.find((x) => x.id === g)!.short
  const dayLines = score.days.map((d) => {
    const name = `${WEEKDAY[parseIso(d.date).getDay()]} ${shortDate(d.date)}`
    if (!d.hasMenu) return `- ${name}: không có thực đơn`
    const dishes = d.dishes.map((x) => (x.ingredients.length ? `${x.name} (${x.ingredients.join(', ')})` : x.name)).join('; ')
    return `- ${name}: ${dishes} → ${d.count}/8 nhóm [${[...d.groups].map(label).join(', ')}]${d.iron ? ', có thực phẩm giàu sắt' : ''}`
  })
  const groupLine = GROUPS.map((g) => `${g.short}: ${score.groupDays[g.id]}/${score.daysWithMenu} ngày`).join('; ')
  const ironFoods = Object.values(classes)
    .filter((c) => c.iron)
    .map((c) => c.name)
    .slice(0, 30)
  const prompt = [
    'Bạn là chuyên gia dinh dưỡng nhi khoa tại Việt Nam. Hãy đánh giá thực đơn ăn dặm 1 tuần của bé so với khuyến nghị (WHO / Viện Dinh dưỡng Quốc gia) cho đúng độ tuổi.',
    `Tuổi của bé: ${input.ageMonths === null ? 'không rõ' : `${input.ageMonths} tháng`}. ${input.breastfed ? 'Bé còn bú mẹ.' : 'Bé không còn bú mẹ (hoặc không ghi).'}`,
    `Tuần ${shortDate(score.days[0].date)} – ${shortDate(score.days[6].date)}: ${score.daysWithMenu}/7 ngày có thực đơn (thực đơn KHÔNG có số gam, chỉ có tên món và nguyên liệu).`,
    'Thực đơn từng ngày (app đã chấm số nhóm thực phẩm theo 8 nhóm của WHO, đạt khi ≥ 5/8 nhóm):',
    ...dayLines,
    `Số ngày có từng nhóm: ${groupLine}. Đạt đa dạng ${score.daysMdd}/${score.daysWithMenu} ngày; có thực phẩm giàu sắt ${score.ironDays}/${score.daysWithMenu} ngày.`,
    score.newFoods.length ? `Nguyên liệu mới thử trong tuần: ${score.newFoods.join(', ')}.` : '',
    ironFoods.length ? `Một số thực phẩm giàu sắt gia đình từng dùng: ${ironFoods.join(', ')}.` : '',
    input.knownDishes.length ? `Các món gia đình đã có (ưu tiên gợi ý món mới khác các món này): ${input.knownDishes.slice(0, 60).join(', ')}.` : '',
    '',
    'Yêu cầu: KHÔNG bịa số calo / số gam (không có dữ liệu). Dựa vào số nhóm, độ đa dạng, sắt, kết cấu phù hợp tuổi. Văn phong ngắn gọn, thân thiện, tiếng Việt.',
    'Trả về ĐÚNG 1 object JSON:',
    '{"summary": "2-3 câu nhận xét chung", "strengths": ["điểm tốt", ...] (tối đa 3), "gaps": ["điểm còn thiếu", ...] (tối đa 4),',
    ` "suggestions": [{"food": "tên thực phẩm nên ăn bổ sung", "group": "1 trong ${GROUPS.map((g) => g.id).join(' / ')}", "reason": "vì sao, 1 câu",`,
    '   "dishes": [{"name": "tên món ăn dặm phù hợp tuổi", "ingredients": ["Nguyên liệu", ...]}] (1-2 món)}] (3-5 gợi ý, ưu tiên bù nhóm thiếu và sắt)}',
    'Tên món và nguyên liệu viết hoa chữ cái đầu, ngắn gọn (vd "Cháo thịt bò cải bó xôi", ["Thịt bò", "Cải bó xôi", "Gạo"]). Không giải thích ngoài JSON.',
  ]
    .filter(Boolean)
    .join('\n')
  const parsed = parseJsonLoose(await askGeminiJson(prompt, { timeoutMs: REVIEW_TIMEOUT_MS, temperature: 0.4 })) as Record<string, unknown> | null
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('AI trả về dữ liệu không đọc được, thử lại sau.')
  const review = {
    childId: input.childId ?? 'none',
    week: input.week,
    sig: input.sig,
    ageMonths: input.ageMonths,
    breastfed: input.breastfed,
    summary: String(parsed.summary ?? '').trim(),
    strengths: strList(parsed.strengths, 3),
    gaps: strList(parsed.gaps, 4),
    suggestions: toSuggestions(parsed.suggestions),
    createdAt: serverTimestamp(),
    createdByName: input.by.name,
  }
  if (!review.summary && !review.suggestions.length) throw new Error('AI chưa đưa ra được đánh giá, thử lại sau.')
  await commit(setDoc(doc(reviewsCol(), reviewId(input.childId, input.week)), review))
}

// ---- Thêm món gợi ý vào KHO MÓN ĂN (không trùng tên; kho chưa `managed` vẫn giữ nguyên chế độ, giống `saveDayDishes`) ----
export async function addDishToLib(lib: DishLib, dish: Dish, by: Actor) {
  if (lib.dishes.some((d) => nameKey(d.name) === nameKey(dish.name))) return false
  const batch = writeBatch(requireDb())
  batch.set(
    doc(familyCol('babyDishLib'), 'all'),
    { dishes: [...lib.dishes, { name: dish.name, ingredients: dish.ingredients }], updatedAt: serverTimestamp(), updatedByName: by.name },
    { merge: true },
  )
  await commit(batch.commit())
  return true
}
