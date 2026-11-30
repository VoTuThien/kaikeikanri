import { useEffect, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { FAB_SPACE, Fab, FabGroup, FabSkeleton, LineIcon } from '../../components/ui/Fab'
import { LIST_CARD, LIST_CARDS_GAP, LIST_CARDS_SCROLL } from '../../components/ui/listStyle'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextField } from '../../components/ui/TextField'
import { useChanged, useUnsavedChanges } from '../../components/UnsavedGuard'
import { useBaby } from './data/BabyContext'
import {
  cleanName,
  dateLabel,
  menuHistory,
  nameKey,
  saveDayDishes,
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
// - Gõ tên món: gợi ý các món đã từng ăn (không phân biệt dấu / hoa thường, như gợi ý ở Tạo ghi chú); chọn gợi ý thì điền luôn
//   NGUYÊN LIỆU CỦA LẦN ĂN MỚI NHẤT (nếu món đang nhập chưa có nguyên liệu).
// - Tên món dạng "Cà rốt + bí đỏ": rời ô tên (và khi lưu) thì TỰ THÊM các nguyên liệu Cà rốt, Bí đỏ (`namedIngredients`, không trùng cái đã có).
// - Gõ nguyên liệu: gợi ý các nguyên liệu đã từng dùng; Enter / nút + để thêm. Trùng tên nguyên liệu đã có thì dùng đúng cách viết cũ.
// - FAB [+ thêm món] [lưu]. Lưu = thay cả danh sách món của ngày (`saveDayDishes`); món để trống tên mà có nguyên liệu thì tên = "A + B".
//   Chữ đang gõ dở ở ô nguyên liệu cũng được thêm khi lưu. Có thay đổi chưa lưu thì rời màn hình sẽ hỏi (quy ước mục 20).

const WEEKDAY = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const BLUR_DELAY = 250 // chờ 1 chút sau khi rời ô rồi mới ẩn gợi ý, để chạm vào gợi ý vẫn kịp nhận
const SQUARE = 'flex h-12 w-12 shrink-0 items-center justify-center border border-white/20 bg-white/10 transition active:scale-95 disabled:opacity-40'
const TIP = 'flex min-h-9 w-full items-center gap-2 border border-white/15 bg-white/10 px-3 py-1.5 text-left text-sm transition active:scale-[0.98]'
const CHIP = 'flex h-8 items-center gap-1 border border-emerald-200/30 bg-emerald-400/20 pr-1 pl-2.5 text-sm'

interface Row {
  key: string
  name: string
  ingredients: string[]
  draft: string // nguyên liệu đang gõ dở
}

let seq = 0
const newRow = (d?: Dish): Row => ({ key: `r${++seq}`, name: d?.name ?? '', ingredients: d?.ingredients ?? [], draft: '' })

function parseDate(text: string | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '')
  if (!m) return null
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  if (d.getMonth() !== +m[2] - 1) return null
  return { month: `${m[1]}-${m[2]}`, day: +m[3], date: d }
}

export function MenuDayPage() {
  const { date } = useParams()
  const parsed = parseDate(date)
  const { loading, child, actor } = useBaby()
  const childId = child?.id ?? null
  const days = useMonthMenu(actor.uid, childId, parsed?.month ?? '0000-00')
  const all = useAllMenus(actor.uid, childId)
  const library = useDishLibrary(actor.uid)
  if (!parsed) return <Navigate to="/baby/foods" replace />
  if (loading || !days || !all || !library) return <MenuDayPageSkeleton />
  const history = menuHistory(all, library)
  return (
    <MenuDayForm
      key={`${childId}-${date}`}
      {...parsed}
      childName={child?.nickname || child?.name || ''}
      initial={days[String(parsed.day)]?.dishes ?? []}
      dishes={history.dishes}
      ingredients={history.ingredients}
      onSave={(list) => saveDayDishes(childId, parsed.month, parsed.day, list, actor)}
    />
  )
}

function MenuDayForm({
  month,
  day,
  date,
  childName,
  initial,
  dishes,
  ingredients,
  onSave,
}: {
  month: string
  day: number
  date: Date
  childName: string
  initial: Dish[]
  dishes: DishInfo[]
  ingredients: IngredientInfo[]
  onSave: (list: Dish[]) => Promise<void>
}) {
  const [rows, setRows] = useState<Row[]>(() => (initial.length ? initial.map(newRow) : [newRow()]))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const backTo = `/baby/foods?month=${month}`

  const dirty = useChanged(rows.map(({ name, ingredients, draft }) => ({ name, ingredients, draft })))
  const leave = useUnsavedChanges(dirty && !saving, () => void save())

  const update = (key: string, f: (r: Row) => Row) => setRows((list) => list.map((r) => (r.key === key ? f(r) : r)))

  // Viết nguyên liệu theo đúng cách viết đã từng dùng (vd gõ "ca rot" → "Cà rốt" nếu đã có)
  const known = new Map(ingredients.map((i) => [nameKey(i.name), i.name]))
  const canonical = (text: string) => known.get(nameKey(text)) ?? cleanName(text)

  // Tên món "A + B" -> nguyên liệu A, B (viết hoa chữ đầu, theo cách viết đã từng dùng)
  const namedIngredients = (name: string) =>
    name.includes('+')
      ? name
          .split('+')
          .map(cleanName)
          .filter(Boolean)
          .map((x) => canonical(x[0].toLocaleUpperCase('vi') + x.slice(1)))
      : []
  function fillFromName(key: string) {
    update(key, (r) => {
      const add = namedIngredients(r.name)
      return add.length ? { ...r, ingredients: uniqueNames([...r.ingredients, ...add]) } : r
    })
  }

  function addIngredient(key: string, text: string) {
    const name = cleanName(text)
    if (!name) return
    update(key, (r) => ({ ...r, ingredients: uniqueNames([...r.ingredients, canonical(name)]), draft: '' }))
  }

  function addDish() {
    const r = newRow()
    setRows((list) => [...list, r])
    setFocusKey(r.key)
  }

  function removeDish(key: string) {
    setRows((list) => {
      const next = list.filter((r) => r.key !== key)
      return next.length ? next : [newRow()]
    })
  }

  async function save() {
    setError('')
    const list: Dish[] = []
    const seen = new Set<string>()
    for (const r of rows) {
      const ings = uniqueNames([...r.ingredients, ...namedIngredients(r.name), ...(cleanName(r.draft) ? [canonical(r.draft)] : [])])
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

  const count = rows.filter((r) => cleanName(r.name) || r.ingredients.length).length
  return (
    <PageShell>
      <AppHeader
        title="Thực đơn"
        subtitle={`${WEEKDAY[date.getDay()]}, ${String(day).padStart(2, '0')}/${month.slice(5)}/${month.slice(0, 4)}${childName ? ` · ${childName}` : ''} · ${count} món`}
        backTo={backTo}
      />
      {error && <Alert type="error">{error}</Alert>}
      <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} ${FAB_SPACE}`}>
        <div className={LIST_CARDS_GAP} data-no-swipe>
          {rows.map((r, i) => (
            <DishCard
              key={r.key}
              index={i}
              row={r}
              autoFocus={focusKey === r.key}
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
              onPickDish={(d) => update(r.key, (x) => ({ ...x, name: d.name, ingredients: x.ingredients.length ? x.ingredients : d.ingredients }))}
              onDraft={(draft) => update(r.key, (x) => ({ ...x, draft }))}
              onAddIngredient={(text) => addIngredient(r.key, text)}
              onRemoveIngredient={(name) => update(r.key, (x) => ({ ...x, ingredients: x.ingredients.filter((n) => n !== name) }))}
              onRemove={() => removeDish(r.key)}
            />
          ))}
        </div>
      </ScrollArea>

      <FabGroup>
        <Fab icon="add" label="Thêm món" variant="secondary" onClick={addDish} disabled={saving} />
        <Fab icon="save" label="Lưu thực đơn" loading={saving} dirty={dirty} onClick={() => void save()} />
      </FabGroup>
    </PageShell>
  )
}

function DishCard({
  index,
  row,
  autoFocus,
  dishTips,
  ingredientTips,
  onName,
  onNameDone,
  onPickDish,
  onDraft,
  onAddIngredient,
  onRemoveIngredient,
  onRemove,
}: {
  index: number
  row: Row
  autoFocus: boolean
  dishTips: (text: string) => DishInfo[]
  ingredientTips: (text: string) => IngredientInfo[]
  onName: (name: string) => void
  onNameDone: () => void
  onPickDish: (d: DishInfo) => void
  onDraft: (text: string) => void
  onAddIngredient: (text: string) => void
  onRemoveIngredient: (name: string) => void
  onRemove: () => void
}) {
  const [active, setActive] = useState<'name' | 'ing' | null>(null)
  const timer = useRef(0)
  const nameRef = useRef<HTMLInputElement>(null)
  const ingRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (autoFocus) nameRef.current?.focus()
  }, [autoFocus])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const focus = (f: 'name' | 'ing') => () => {
    window.clearTimeout(timer.current)
    setActive(f)
  }
  const blur = (f: 'name' | 'ing') => () => {
    timer.current = window.setTimeout(() => setActive((a) => (a === f ? null : a)), BLUR_DELAY)
  }

  const nameTips = active === 'name' ? dishTips(row.name) : []
  const ingTips = active === 'ing' ? ingredientTips(row.draft) : []
  const n = index + 1

  return (
    <div className={`${LIST_CARD} space-y-2 p-3`}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            ref={nameRef}
            id={`dish-${row.key}`}
            label={`Tên món ${n}`}
            hideLabel
            placeholder={`Món ${n}: tên món ăn`}
            autoComplete="off"
            enterKeyHint="next"
            className="font-semibold"
            value={row.name}
            onChange={(e) => onName(e.target.value)}
            onFocus={focus('name')}
            onBlur={() => {
              blur('name')()
              onNameDone()
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                ingRef.current?.focus()
              }
            }}
          />
        </div>
        <button type="button" aria-label={`Bỏ món ${n}`} className={SQUARE} onClick={onRemove}>
          <LineIcon icon="cancel" className="h-5 w-5" />
        </button>
      </div>

      {/* Gợi ý món đã từng ăn: chọn thì điền luôn nguyên liệu của lần ăn mới nhất */}
      {nameTips.length > 0 && (
        <div className="space-y-1">
          {nameTips.map((d) => (
            <button
              key={d.key}
              type="button"
              className={TIP}
              onClick={() => {
                onPickDish(d)
                setActive(null)
                ingRef.current?.focus()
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
            onChange={(e) => onDraft(e.target.value)}
            onFocus={focus('ing')}
            onBlur={blur('ing')}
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
        <div className="space-y-1">
          {ingTips.map((ing) => (
            <button
              key={ing.key}
              type="button"
              className={TIP}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => onAddIngredient(ing.name)}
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
      <FabSkeleton count={2} />
    </PageShell>
  )
}
