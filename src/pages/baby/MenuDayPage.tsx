import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { FAB_SPACE, Fab, FabGroup, FabSkeleton, LineIcon } from '../../components/ui/Fab'
import { LIST_CARD, LIST_CARDS_GAP, LIST_CARDS_SCROLL } from '../../components/ui/listStyle'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextField } from '../../components/ui/TextField'
import { useUnsavedChanges } from '../../components/UnsavedGuard'
import { extractDishIngredients, type RecognizedDish } from '../../lib/gemini'
import { useBaby } from './data/BabyContext'
import {
  cleanName,
  dateLabel,
  menuHistory,
  nameKey,
  saveMealDishes,
  suggestNames,
  uniqueNames,
  useAllMenus,
  useDishLibrary,
  useMonthMenu,
  type Dish,
  type DishInfo,
  type IngredientInfo,
} from './data/menu'

// Thực đơn 1 ngày (/baby/foods/day/YYYY-MM-DD, mở khi chạm ô Thực đơn ở bảng Thực đơn ăn dặm), của CON ĐANG CHỌN:
// - Danh sách MÓN ĂN, mỗi món 1 thẻ: [tên món] [X bỏ món] / các nguyên liệu (chạm × để bỏ) / [ô thêm nguyên liệu] [+].
// - Gõ xong tên 1 món rồi bấm Enter / nút xong của bàn phím (hoặc chọn 1 gợi ý) = XÁC NHẬN món đó: tự có ngay 1 thẻ món TRỐNG ngay sau
//   (đã có sẵn thẻ trống ngay sau thì dùng thẻ đó) và con trỏ nhảy xuống để gõ món tiếp theo (`confirmDish`). Tên đang trống thì Enter không làm gì
//   (không tự tạo thêm thẻ trống). FAB [+] vẫn thêm thẻ món như cũ. Focus đổi NGAY trong lúc xử lý phím / chạm (`flushSync`) để iOS giữ bàn phím.
// - Món MỚI thêm vào ngày (không có lúc mở) mà chưa có trong KHO món ăn thì được thêm vào kho khi lưu; bỏ món khỏi ngày không xoá khỏi kho.
// - Gõ tên món: gợi ý các món đã từng ăn (không phân biệt dấu / hoa thường, như gợi ý ở Tạo ghi chú); chọn gợi ý thì điền luôn
//   NGUYÊN LIỆU CỦA LẦN ĂN MỚI NHẤT (nếu món đang nhập chưa có nguyên liệu).
// - Tên món dạng "Cà rốt + bí đỏ": rời ô tên (và khi lưu) thì TỰ THÊM các nguyên liệu Cà rốt, Bí đỏ (`namedIngredients`, không trùng cái đã có).
// - Gõ nguyên liệu: gợi ý các nguyên liệu đã từng dùng; Enter / nút + để thêm. Trùng tên nguyên liệu đã có thì dùng đúng cách viết cũ.
// - FAB [+ thêm món] [lưu]. Lưu = thay cả danh sách món của ngày (`saveDayDishes`); món để trống tên mà có nguyên liệu thì tên = "A + B".
//   Chữ đang gõ dở ở ô nguyên liệu cũng được thêm khi lưu. Có thay đổi chưa lưu thì rời màn hình sẽ hỏi (quy ước mục 20).

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const SQUARE = 'flex h-12 w-12 shrink-0 items-center justify-center border border-white/20 bg-white/10 transition active:scale-95 disabled:opacity-40'
const TIP = 'flex min-h-9 w-full items-center gap-2 border border-white/15 bg-white/10 px-3 py-1.5 text-left text-sm transition active:scale-[0.98]'
// Khung danh sách gợi ý cuộn dọc (hiển thị gọn ~4-5 dòng, cuộn mượt để xem hết các gợi ý trùng khớp)
const TIPS_BOX = 'max-h-52 space-y-1 overflow-y-auto overscroll-contain pr-0.5'
const CHIP = 'flex h-8 items-center gap-1 border border-emerald-200/30 bg-emerald-400/20 pr-1 pl-2.5 text-sm'

export interface Row {
  key: string
  name: string
  ingredients: string[]
  draft: string // nguyên liệu đang gõ dở
}

let seq = 0
export const newRow = (d?: Dish): Row => ({ key: `r${++seq}`, name: d?.name ?? '', ingredients: d?.ingredients ?? [], draft: '' })

function parseDate(text: string | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '')
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  if (d.getMonth() !== +m[2] - 1) return null
  return { iso: text!, month: `${m[1]}-${m[2]}`, day: +m[3], date: d }
}

export function MenuDayPage() {
  const { date, mealId } = useParams()
  const location = useLocation()
  const parsed = parseDate(date)
  const { loading, child, actor } = useBaby()
  const childId = child?.id ?? null
  const days = useMonthMenu(actor.uid, childId, parsed?.month ?? '0000-00')
  const all = useAllMenus(actor.uid, childId)
  const library = useDishLibrary(actor.uid)
  if (!parsed) return <Navigate to="/baby/foods" replace />
  if (loading || !days || !all || !library) return <MenuDayPageSkeleton />

  const meals = days[String(parsed.day)]?.meals ?? []
  const meal = mealId ? meals.find((m) => m.id === mealId) : meals[0]
  if (!meal) return <Navigate to={`/baby/foods/day/${parsed.iso}`} replace />

  const aiDishes = ((location.state as { aiDishes?: RecognizedDish[] } | null)?.aiDishes ?? []).filter((d) => cleanName(d.name))
  const history = menuHistory(all, library)

  return (
    <MenuDayForm
      key={`${childId}-${parsed.iso}-${meal.id}`}
      {...parsed}
      mealName={meal.name}
      childName={child?.nickname || child?.name || ''}
      initial={meal.dishes}
      aiPrefill={aiDishes}
      dishes={history.dishes}
      ingredients={history.ingredients}
      onSave={(list) => {
        const before = new Set(meal.dishes.map((d) => nameKey(d.name)))
        return saveMealDishes(
          childId,
          parsed.month,
          parsed.day,
          meals,
          meal.id,
          list,
          actor,
          library,
          list.filter((d) => !before.has(nameKey(d.name))),
        )
      }}
    />
  )
}

function mergeAiDishes(initial: Dish[], aiPrefill: RecognizedDish[], canonical: (t: string) => string): { list: Dish[]; added: number } {
  if (aiPrefill.length === 0) return { list: initial, added: 0 }
  const out = initial.map((d) => ({ name: d.name, ingredients: [...d.ingredients] }))
  const index = new Map(out.map((d, i) => [nameKey(d.name), i]))
  let added = 0
  for (const d of aiPrefill) {
    const name = cleanName(d.name)
    if (!name) continue
    const ings = uniqueNames(d.ingredients.map(canonical))
    const i = index.get(nameKey(name))
    if (i === undefined) {
      index.set(nameKey(name), out.length)
      out.push({ name, ingredients: ings })
      added += 1
    } else if (ings.length > 0) {
      const merged = uniqueNames([...out[i].ingredients, ...ings])
      if (merged.length > out[i].ingredients.length) {
        out[i] = { ...out[i], ingredients: merged }
        added += 1
      }
    }
  }
  return { list: out, added }
}

function serializeDishes(rows: Array<{ name: string; ingredients: string[]; draft?: string }>) {
  return JSON.stringify(
    rows
      .map((r) => ({ name: cleanName(r.name), ingredients: r.ingredients, draft: cleanName(r.draft ?? '') }))
      .filter((r) => r.name || r.ingredients.length > 0 || r.draft),
  )
}

function MenuDayForm({
  iso,
  month,
  day,
  date,
  mealName,
  childName,
  initial,
  aiPrefill,
  dishes,
  ingredients,
  onSave,
}: {
  iso: string
  month: string
  day: number
  date: Date
  mealName: string
  childName: string
  initial: Dish[]
  aiPrefill: RecognizedDish[]
  dishes: DishInfo[]
  ingredients: IngredientInfo[]
  onSave: (list: Dish[]) => Promise<void>
}) {
  const { canonical, namedIngredients } = ingredientNamer(ingredients)
  const initialSig = serializeDishes(initial)
  const [initMerged] = useState(() => mergeAiDishes(initial, aiPrefill, canonical))
  const [rows, setRows] = useState<Row[]>(() => (initMerged.list.length ? initMerged.list.map(newRow) : [newRow()]))
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(() =>
    initMerged.added > 0 ? `AI đã gợi ý ${initMerged.added} món từ hình ảnh — kiểm tra lại rồi bấm Lưu nhé.` : '',
  )
  const backTo = `/baby/foods/day/${iso}`

  const dirty = serializeDishes(rows) !== initialSig
  const leave = useUnsavedChanges(dirty && !saving && !deleting, () => void save())

  const update = (key: string, f: (r: Row) => Row) => setRows((list) => list.map((r) => (r.key === key ? f(r) : r)))

  const dishByKey = new Map(dishes.map((d) => [d.key, d]))
  // Khi rời ô tên / bấm Enter: tách nguyên liệu theo dấu "+"; nếu món chưa có nguyên liệu và tên khớp 1 món trong kho thì tự lấy nguyên liệu từ kho
  function autoIngredients(r: Row): string[] {
    const fromPlus = namedIngredients(r.name)
    const fromLib = !r.ingredients.length ? (dishByKey.get(nameKey(r.name))?.ingredients ?? []) : []
    return uniqueNames([...r.ingredients, ...fromPlus, ...fromLib])
  }
  function fillFromName(key: string) {
    update(key, (r) => {
      const next = autoIngredients(r)
      return next.length !== r.ingredients.length ? { ...r, ingredients: next } : r
    })
  }

  function addIngredient(key: string, text: string) {
    const name = cleanName(text)
    if (!name) return
    update(key, (r) => ({ ...r, ingredients: uniqueNames([...r.ingredients, canonical(name)]), draft: '' }))
  }

  function addDish() {
    const r = newRow()
    flushSync(() => setRows((list) => [...list, r]))
    focusName(r.key)
  }

  // Xác nhận món (Enter ở ô tên / chọn gợi ý): thêm nguyên liệu theo tên "A + B", rồi chuyển xuống thẻ món TRỐNG ngay sau (chưa có thì tạo)
  function confirmDish(key: string, patch?: Partial<Row>) {
    const i = rows.findIndex((r) => r.key === key)
    if (i < 0) return
    const cur = { ...rows[i], ...patch }
    if (!cleanName(cur.name)) return // chưa nhập gì: không tạo thêm thẻ trống
    const nextIngs = autoIngredients(cur)
    const next = [...rows]
    next[i] = nextIngs.length !== cur.ingredients.length ? { ...cur, ingredients: nextIngs } : cur
    const after = next[i + 1]
    const empty = after && !cleanName(after.name) && !after.ingredients.length && !after.draft.trim()
    const target = empty ? after : newRow()
    if (!empty) next.splice(i + 1, 0, target)
    flushSync(() => setRows(next))
    focusName(target.key)
  }

  function removeDish(key: string) {
    setRows((list) => {
      const next = list.filter((r) => r.key !== key)
      return next.length ? next : [newRow()]
    })
  }

  // FAB AI: tách món có dấu "+" ngay ở máy, rồi gửi TẤT CẢ các món không có "+" trong 1 request duy nhất để AI tìm nguyên liệu chưa có
  async function fillWithAi() {
    setError('')
    setNotice('')
    const named = rows.filter((r) => cleanName(r.name))
    if (named.length === 0) return setError('Vui lòng nhập tên món ăn trước.')

    // Món có dấu "+" tự tách trên máy trước (không tốn token)
    let plusAdded = 0
    const afterPlus = rows.map((r) => {
      if (!r.name.includes('+')) return r
      const add = namedIngredients(r.name)
      const merged = uniqueNames([...r.ingredients, ...add])
      plusAdded += merged.length - r.ingredients.length
      return merged.length === r.ingredients.length ? r : { ...r, ingredients: merged }
    })
    if (plusAdded > 0) setRows(afterPlus)

    const targets = afterPlus.filter((r) => cleanName(r.name) && !r.name.includes('+'))
    if (targets.length === 0) {
      return setNotice(plusAdded > 0 ? `Đã tách thêm ${plusAdded} nguyên liệu theo dấu "+".` : 'Các món có dấu "+" đã có đủ nguyên liệu.')
    }

    setExtracting(true)
    try {
      const known = ingredients.map((i) => i.name)
      const found = await extractDishIngredients(
        targets.map((r) => ({ name: cleanName(r.name), existing: r.ingredients })),
        known,
      )
      const byKey = new Map(targets.map((r, i) => [r.key, found[i] ?? []]))
      let aiAdded = 0
      for (const r of targets) {
        const extra = byKey.get(r.key)
        if (!extra?.length) continue
        const merged = uniqueNames([...r.ingredients, ...extra.map(canonical)])
        aiAdded += merged.length - r.ingredients.length
      }
      setRows((list) =>
        list.map((r) => {
          const extra = byKey.get(r.key)
          if (!extra?.length) return r
          const merged = uniqueNames([...r.ingredients, ...extra.map(canonical)])
          return merged.length === r.ingredients.length ? r : { ...r, ingredients: merged }
        }),
      )
      const total = plusAdded + aiAdded
      setNotice(total > 0 ? `AI đã điền thêm ${total} nguyên liệu mới.` : 'Không tìm thấy nguyên liệu mới nào trong tên các món.')
    } catch (err) {
      console.error(err)
      setError(err instanceof Error ? err.message : 'Không gọi được AI, vui lòng thử lại.')
    } finally {
      setExtracting(false)
    }
  }

  async function save() {
    setError('')
    setNotice('')
    const list: Dish[] = []
    const seen = new Set<string>()
    for (const r of rows) {
      const ings = uniqueNames([...autoIngredients(r), ...(cleanName(r.draft) ? [canonical(r.draft)] : [])])
      const name = cleanName(r.name) || ings.join(' + ')
      if (!name || seen.has(nameKey(name))) continue
      seen.add(nameKey(name))
      list.push({ name, ingredients: ings })
    }
    setSaving(true)
    try {
      await onSave(list)
      leave(backTo)
    } catch (err) {
      console.error(err)
      setError('Lưu thực đơn thất bại, vui lòng thử lại.')
      setSaving(false)
    }
  }

  async function clearDay() {
    setError('')
    setNotice('')
    // Nếu ngày này chưa từng lưu món nào (chỉ đang gõ nháp) thì dọn ngay trên màn hình, không cần ghi Firestore
    if (initial.length === 0) {
      setRows([newRow()])
      setConfirmDelete(false)
      setNotice('Đã xoá các món đang nhập.')
      return
    }
    setDeleting(true)
    try {
      await onSave([])
      leave(backTo)
    } catch (err) {
      console.error(err)
      setError('Xoá thực đơn thất bại, vui lòng thử lại.')
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  const count = rows.filter((r) => cleanName(r.name) || r.ingredients.length).length
  const canDelete = initial.length > 0 || count > 0
  const dayLabel = `${String(day).padStart(2, '0')}/${month.slice(5)}/${month.slice(0, 4)}`
  return (
    <PageShell>
      <AppHeader
        title={mealName}
        subtitle={`${WEEKDAY[date.getDay()]}, ${dayLabel}${childName ? ` · ${childName}` : ''} · ${count} món`}
        backTo={backTo}
      />
      {error && <Alert type="error">{error}</Alert>}
      {confirmDelete && !error && (
        <Alert type="error">{`Bấm nút xoá lần nữa để xoá toàn bộ món ăn của ${mealName} (${dayLabel}).`}</Alert>
      )}
      {notice && !error && !confirmDelete && <Alert type="success">{notice}</Alert>}
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} ${FAB_SPACE}`}>
        <div className={LIST_CARDS_GAP} data-no-swipe>
          {rows.map((r, i) => (
            <DishCard
              key={r.key}
              index={i}
              row={r}
              dishTips={(text) =>
                suggestNames(
                  dishes,
                  text,
                  rows.filter((x) => x.key !== r.key).map((x) => x.name),
                )
              }
              ingredientTips={(text) => suggestNames(ingredients, text, r.ingredients)}
              onName={(name) => update(r.key, (x) => ({ ...x, name }))}
              onNameDone={() => fillFromName(r.key)}
              onPickDish={(d) => confirmDish(r.key, { name: d.name, ingredients: r.ingredients.length ? r.ingredients : d.ingredients })}
              onConfirm={() => confirmDish(r.key)}
              onDraft={(draft) => update(r.key, (x) => ({ ...x, draft }))}
              onAddIngredient={(text) => addIngredient(r.key, text)}
              onRemoveIngredient={(name) => update(r.key, (x) => ({ ...x, ingredients: x.ingredients.filter((n) => n !== name) }))}
              onRemove={() => removeDish(r.key)}
            />
          ))}
        </div>
      </ScrollArea>

      <FabGroup>
        {confirmDelete ? (
          <>
            <Fab icon="cancel" label="Huỷ xoá" variant="secondary" disabled={deleting} onClick={() => setConfirmDelete(false)} />
            <Fab
              icon="delete"
              label="Xoá toàn bộ thực đơn ngày này (xác nhận)"
              variant="danger"
              loading={deleting}
              onClick={() => void clearDay()}
              className="ring-4 ring-rose-300/60"
            />
          </>
        ) : (
          <>
            {canDelete && (
              <Fab
                icon="delete"
                label="Xoá toàn bộ thực đơn ngày này"
                variant="danger"
                disabled={saving || extracting}
                onClick={() => {
                  setError('')
                  setNotice('')
                  setConfirmDelete(true)
                }}
              />
            )}
            <Fab
              icon="sparkle"
              label="AI trích xuất nguyên liệu từ tên món"
              variant="secondary"
              loading={extracting}
              disabled={saving}
              onClick={() => void fillWithAi()}
            />
            <Fab icon="add" label="Thêm món" variant="secondary" onClick={addDish} disabled={saving || extracting} />
            <Fab icon="save" label="Lưu thực đơn" loading={saving} disabled={extracting} dirty={dirty} onClick={() => void save()} />
          </>
        )}
      </FabGroup>
    </PageShell>
  )
}

const focusName = (key: string) => document.getElementById(`dish-${key}`)?.focus()

// Viết nguyên liệu theo đúng cách viết đã từng dùng (vd gõ "ca rot" → "Cà rốt" nếu đã có);
// tên món "A + B" -> nguyên liệu A, B (viết hoa chữ đầu, theo cách viết đã từng dùng)
export function ingredientNamer(ingredients: IngredientInfo[]) {
  const known = new Map(ingredients.map((i) => [nameKey(i.name), i.name]))
  const canonical = (text: string) => known.get(nameKey(text)) ?? cleanName(text)
  const namedIngredients = (name: string) =>
    name.includes('+')
      ? name
          .split('+')
          .map(cleanName)
          .filter(Boolean)
          .map((x) => canonical(x[0].toLocaleUpperCase('vi') + x.slice(1)))
      : []
  return { canonical, namedIngredients }
}

// Ô tên món: bấm PHÍM CÁCH 2 LẦN liên tiếp ở cuối tên thì thành " + " (vd "Ớt chuông" → "Ớt chuông + ", gõ tiếp nguyên liệu sau).
// iPhone tự đổi 2 dấu cách thành ". " → cũng nhận ra (chữ tăng đúng 1 ký tự: "x " → "x. ") và đổi thành " + ".
// Đã có " + " ở cuối thì không thêm nữa.
export function plusOnDoubleSpace(prev: string, next: string) {
  if (next.length !== prev.length + 1 || !next.startsWith(prev.slice(0, -1))) return next
  const iosPeriod = prev.endsWith(' ') && !prev.endsWith('. ') && next.endsWith('. ')
  const twoSpaces = next.endsWith('  ')
  if (!iosPeriod && !twoSpaces) return next
  const base = next.replace(/[\s.]+$/, '')
  if (!base || base.endsWith('+')) return base ? `${base} ` : next
  return `${base} + `
}

// Thẻ 1 món: dùng ở Thực đơn 1 ngày và form Thêm / Sửa món trong kho (`DishFormPage`, không có nút X, không có `onConfirm`:
// Enter ở ô tên thì nhảy xuống ô nguyên liệu)
export function DishCard({
  index,
  row,
  dishTips,
  ingredientTips,
  onName,
  onNameDone,
  onPickDish,
  onDraft,
  onAddIngredient,
  onRemoveIngredient,
  onRemove,
  onConfirm,
  namePlaceholder,
}: {
  index: number
  row: Row
  dishTips: (text: string) => DishInfo[]
  ingredientTips: (text: string) => IngredientInfo[]
  onName: (name: string) => void
  onNameDone: () => void
  onPickDish: (d: DishInfo) => void
  onDraft: (text: string) => void
  onAddIngredient: (text: string) => void
  onRemoveIngredient: (name: string) => void
  onRemove?: () => void
  onConfirm?: () => void
  namePlaceholder?: string
}) {
  const [active, setActive] = useState<'name' | 'ing' | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const ingRef = useRef<HTMLInputElement>(null)

  // Đóng khung gợi ý khi chạm RA NGOÀI thẻ món (để người dùng cuộn thoải mái trong danh sách gợi ý trên iPhone mà không bị ẩn khi ô nhập mất focus)
  useEffect(() => {
    if (!active) return
    function onOutside(e: PointerEvent) {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) setActive(null)
    }
    document.addEventListener('pointerdown', onOutside, true)
    return () => document.removeEventListener('pointerdown', onOutside, true)
  }, [active])

  const nameTips = active === 'name' ? dishTips(row.name) : []
  const ingTips = active === 'ing' ? ingredientTips(row.draft) : []
  const n = index + 1

  return (
    <div ref={cardRef} className={`${LIST_CARD} space-y-2 p-3`}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            ref={nameRef}
            id={`dish-${row.key}`}
            label={`Tên món ${n}`}
            hideLabel
            placeholder={namePlaceholder ?? `Món ${n}: tên món ăn`}
            autoComplete="off"
            enterKeyHint="next"
            className="font-semibold"
            value={row.name}
            onChange={(e) => {
              setActive('name')
              onName(plusOnDoubleSpace(row.name, e.target.value))
            }}
            onFocus={() => setActive('name')}
            onBlur={onNameDone}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (onConfirm) {
                  setActive(null)
                  onConfirm()
                } else ingRef.current?.focus()
              }
            }}
          />
        </div>
        {onRemove && (
          <button type="button" aria-label={`Bỏ món ${n}`} className={SQUARE} onClick={onRemove}>
            <LineIcon icon="cancel" className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Gợi ý món trong kho / đã từng ăn (cuộn dọc được): chọn thì điền luôn nguyên liệu */}
      {nameTips.length > 0 && (
        <div className={TIPS_BOX} data-no-swipe>
          {nameTips.map((d) => (
            <button
              key={d.key}
              type="button"
              className={TIP}
              onClick={() => {
                setActive(null)
                onPickDish(d)
                if (!onConfirm) ingRef.current?.focus()
              }}
            >
              <span className="text-white/50">↳</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{d.name}</span>
                <span className="block truncate text-xs leading-4 text-white/55">
                  {d.ingredients.length ? d.ingredients.join(', ') : 'Chưa có nguyên liệu'} · {d.lastDate ? dateLabel(d.lastDate) : 'chưa ăn'}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {row.ingredients.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {row.ingredients.map((name) => (
            <span key={name} className={CHIP}>
              {name}
              <button type="button" aria-label={`Bỏ nguyên liệu ${name}`} className="flex h-7 w-7 items-center justify-center text-white/70" onClick={() => onRemoveIngredient(name)}>
                <LineIcon icon="cancel" className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            ref={ingRef}
            id={`ing-${row.key}`}
            label={`Thêm nguyên liệu cho món ${n}`}
            hideLabel
            placeholder="Thêm nguyên liệu"
            autoComplete="off"
            enterKeyHint="enter"
            value={row.draft}
            onChange={(e) => {
              setActive('ing')
              onDraft(e.target.value)
            }}
            onFocus={() => setActive('ing')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onAddIngredient(row.draft)
              }
            }}
          />
        </div>
        <button
          type="button"
          aria-label={`Thêm nguyên liệu cho món ${n}`}
          className={SQUARE}
          disabled={!row.draft.trim()}
          onPointerDown={(e) => e.preventDefault()} // giữ bàn phím, gõ tiếp nguyên liệu khác
          onClick={() => onAddIngredient(row.draft)}
        >
          <LineIcon icon="add" className="h-5 w-5" />
        </button>
      </div>

      {ingTips.length > 0 && (
        <div className={TIPS_BOX} data-no-swipe>
          {ingTips.map((ing) => (
            <button
              key={ing.key}
              type="button"
              className={TIP}
              onClick={() => {
                onAddIngredient(ing.name)
                ingRef.current?.focus()
              }}
            >
              <span className="text-white/50">+</span>
              <span className="min-w-0 flex-1 truncate">{ing.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function MenuDayPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle />
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} !overflow-hidden`}>
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className={`${LIST_CARD} space-y-2 p-3`}>
            <div className="flex items-center gap-2">
              <Skeleton className="h-12 min-w-0 flex-1" />
              <Skeleton className="h-12 w-12" />
            </div>
            <div className="flex gap-1.5">
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-8 w-16" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-12 min-w-0 flex-1" />
              <Skeleton className="h-12 w-12" />
            </div>
          </div>
        ))}
      </ScrollArea>
      <FabSkeleton count={3} />
    </PageShell>
  )
}
