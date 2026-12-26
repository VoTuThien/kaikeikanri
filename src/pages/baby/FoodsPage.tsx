import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { FAB_SPACE, Fab, FabGroup, FabLink, FabSkeleton } from '../../components/ui/Fab'
import { GLASS_CLASS, GlassPanel } from '../../components/ui/GlassPanel'
import { Skeleton } from '../../components/ui/Skeleton'
import { SIZE } from '../../components/ui/sizes'
import { ChildPicker, ChildPickerSkeleton } from './components'
import { useBaby } from './data/BabyContext'
import { clearDaysDishes, nameKey, useAllMenus, useMonthMenu, type MenuDay, type MonthMenu } from './data/menu'

// Thực đơn ăn dặm (/baby/foods, ô "Thực đơn ăn dặm" ở trang chính app Chăm con) của CON ĐANG CHỌN:
// - Giao diện LỊCH THÁNG (7 cột T2 → CN giống lịch trên máy tính) kèm thanh ‹ Tháng m/yyyy › (chạm giữa về tháng hiện tại).
// - Mỗi ô ngày hiện số ngày, số cữ ăn (chấm xanh = cữ đã có món, chấm trắng = cữ trống) và dấu ảnh nếu ngày đó có hình buổi ăn.
// - Chạm 1 ngày → mở thẳng màn hình trung gian "Các buổi ăn" của ngày đó (/baby/foods/day/YYYY-MM-DD).
// - Chế độ chọn nhiều ngày (bấm FAB [ghi chú]): chạm các ngày trên lịch (chọn được nhiều tháng) để Tạo ghi chú nguyên liệu đi chợ hoặc Xoá thực đơn.

const HEADER_BG = 'bg-gradient-to-r from-[#4b3f8c] via-[#4a4999] to-[#3f539e]'
const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const MONTH_BAR = `${SIZE.infoBar} grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-3 !px-3 !py-0`
const MONTH_BUTTON = 'h-10 w-10 border border-white/25 bg-white/10 text-xl transition active:scale-95'

const monthKey = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`
const isoOf = (y: number, m: number, d: number) => `${monthKey(y, m)}-${String(d).padStart(2, '0')}`
const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate()

function parseMonth(text: string | null) {
  const m = /^(\d{4})-(\d{2})$/.exec(text ?? '')
  if (m && +m[2] >= 1 && +m[2] <= 12) return { y: +m[1], m: +m[2] - 1 }
  const now = new Date()
  return { y: now.getFullYear(), m: now.getMonth() }
}

function todayIso() {
  const d = new Date()
  return isoOf(d.getFullYear(), d.getMonth(), d.getDate())
}

interface CalCell {
  iso: string
  day: number
  inMonth: boolean
  isSunday: boolean
  isSaturday: boolean
}

// Tạo lưới lịch tháng bắt đầu từ Thứ 2 (đủ 5 hoặc 6 hàng × 7 cột)
function buildCalendarCells(y: number, m: number): CalCell[] {
  const firstDow = (new Date(y, m, 1).getDay() + 6) % 7 // 0 = T2 .. 6 = CN
  const total = daysIn(y, m)
  const prevTotal = daysIn(y, m - 1)
  const prevDate = new Date(y, m - 1, 1)
  const nextDate = new Date(y, m + 1, 1)

  const cells: CalCell[] = []
  for (let i = firstDow - 1; i >= 0; i--) {
    const d = prevTotal - i
    const col = cells.length % 7
    cells.push({
      iso: isoOf(prevDate.getFullYear(), prevDate.getMonth(), d),
      day: d,
      inMonth: false,
      isSaturday: col === 5,
      isSunday: col === 6,
    })
  }
  for (let d = 1; d <= total; d++) {
    const col = cells.length % 7
    cells.push({
      iso: isoOf(y, m, d),
      day: d,
      inMonth: true,
      isSaturday: col === 5,
      isSunday: col === 6,
    })
  }
  let nextDay = 1
  while (cells.length % 7 !== 0) {
    const col = cells.length % 7
    cells.push({
      iso: isoOf(nextDate.getFullYear(), nextDate.getMonth(), nextDay),
      day: nextDay,
      inMonth: false,
      isSaturday: col === 5,
      isSunday: col === 6,
    })
    nextDay++
  }
  return cells
}

const EMPTY_DAY: MenuDay = { dishes: [], note: '', meals: [] }

export function FoodsPage() {
  const { loading, child, actor } = useBaby()
  const [params, setParams] = useSearchParams()
  const ym = parseMonth(params.get('month'))
  const setYm = (f: (v: { y: number; m: number }) => { y: number; m: number }) => {
    const next = f(ym)
    setParams({ month: monthKey(next.y, next.m) }, { replace: true })
  }
  const month = monthKey(ym.y, ym.m)
  const days = useMonthMenu(actor.uid, child?.id ?? null, month)
  const all = useAllMenus(actor.uid, child?.id ?? null)

  // Chế độ chọn nhiều ngày trên lịch để tạo ghi chú nguyên liệu hoặc xoá thực đơn
  const [pickMode, setPickMode] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const navigate = useNavigate()

  if (loading || !days) return <FoodsPageSkeleton />

  const today = todayIso()
  const count = daysIn(ym.y, ym.m)
  const cells = buildCalendarCells(ym.y, ym.m)
  const filled = Object.entries(days).filter(([d, v]) => Number(d) <= count && (v.meals.length > 0 || v.dishes.length > 0)).length
  const shift = (n: number) => setYm(({ y, m }) => ({ y: y + Math.floor((m + n) / 12), m: (((m + n) % 12) + 12) % 12 }))
  const jumpToday = () => {
    const now = new Date()
    setParams({ month: monthKey(now.getFullYear(), now.getMonth()) }, { replace: true })
  }

  const togglePick = (iso: string) => {
    setError('')
    setConfirmDelete(false)
    setPicked((list) => (list.includes(iso) ? list.filter((x) => x !== iso) : [...list, iso].sort()))
  }

  const allMenus = all ?? { [month]: days }
  const pickedWithData = picked.filter((iso) => {
    const v = allMenus[iso.slice(0, 7)]?.[String(Number(iso.slice(8)))]
    return !!v && (v.meals.length > 0 || v.dishes.length > 0)
  })
  const dm = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`
  const deleteLabel = pickedWithData.length === 1 ? `ngày ${dm(pickedWithData[0])}` : `${pickedWithData.length} ngày đã chọn`

  function makeNote() {
    if (picked.length === 0) return setError('Chạm các ngày trên lịch để chọn những ngày cần lấy nguyên liệu.')
    const texts = ingredientsOf(allMenus, picked)
    if (texts.length === 0) return setError('Các món của những ngày đã chọn chưa có nguyên liệu nào.')
    navigate('/note/sent/new', { state: { prefill: { name: noteName(picked), texts, detectUnits: true, returnTo: `/baby/foods?month=${month}` } } })
  }

  async function clearPicked() {
    if (pickedWithData.length === 0) return
    setError('')
    setDeleting(true)
    try {
      await clearDaysDishes(child?.id ?? null, pickedWithData, actor, allMenus)
      setPicked([])
      setPickMode(false)
      setConfirmDelete(false)
      setNotice(`Đã xoá toàn bộ thực đơn ${deleteLabel}`)
      window.setTimeout(() => setNotice(''), 2500)
    } catch (err) {
      console.error(err)
      setError('Xoá thực đơn thất bại, vui lòng thử lại.')
      setConfirmDelete(false)
    } finally {
      setDeleting(false)
    }
  }

  const subtitle = notice
    ? notice
    : pickMode
      ? picked.length > 0
        ? `Đã chọn ${picked.length} ngày · bấm ghi chú hoặc xoá`
        : 'Chạm các ngày trên lịch để chọn'
      : `${filled}/${count} ngày đã có thực đơn`

  return (
    <PageShell>
      <AppHeader title="Thực đơn ăn dặm" subtitle={subtitle} backTo="/baby" right={child ? <ChildPicker /> : undefined} />

      <GlassPanel className={MONTH_BAR}>
        <button type="button" aria-label="Tháng trước" className={MONTH_BUTTON} onClick={() => shift(-1)}>
          ‹
        </button>
        <button type="button" className="truncate text-center text-sm leading-5 font-semibold" onClick={jumpToday}>
          Tháng {ym.m + 1}/{ym.y}
        </button>
        <button type="button" aria-label="Tháng sau" className={MONTH_BUTTON} onClick={() => shift(1)}>
          ›
        </button>
      </GlassPanel>

      {error && <Alert type="error">{error}</Alert>}
      {confirmDelete && !error && pickedWithData.length > 0 && (
        <Alert type="error">{`Bấm nút xoá lần nữa để xoá toàn bộ buổi ăn và hình ảnh của ${deleteLabel}.`}</Alert>
      )}

      <ScrollArea className={`${GLASS_CLASS} !p-0`}>
        <div className={FAB_SPACE}>
          {/* Hàng thứ trong tuần (T2 → CN), nền đặc bám đỉnh */}
          <div className={`${HEADER_BG} sticky top-0 z-20 grid grid-cols-7 border-b border-white/25`}>
            {WEEKDAYS.map((w, idx) => (
              <div
                key={w}
                className={`py-2 text-center text-xs leading-4 font-semibold ${
                  idx === 6 ? 'text-rose-200' : idx === 5 ? 'text-sky-200' : 'text-white/90'
                }`}
              >
                {w}
              </div>
            ))}
          </div>

          {/* Lưới lịch tháng 7 cột */}
          <div className="grid grid-cols-7 border-b border-white/15" data-no-swipe>
            {cells.map((c) => {
              if (!c.inMonth) {
                return (
                  <div
                    key={c.iso}
                    className="flex min-h-[4.75rem] flex-col items-center border-r border-b border-white/10 bg-black/15 px-1 py-1.5 text-white/25 [&:nth-child(7n)]:border-r-0"
                  >
                    <span className="text-xs leading-4 tabular-nums">{c.day}</span>
                  </div>
                )
              }
              const v = days[String(c.day)] ?? EMPTY_DAY
              const mealCount = v.meals.length
              const photoCount = v.meals.reduce((s, m) => s + m.photoIds.length, 0)
              const isToday = c.iso === today
              const isPicked = picked.includes(c.iso)

              return (
                <button
                  key={c.iso}
                  type="button"
                  aria-pressed={pickMode ? isPicked : undefined}
                  aria-label={`Ngày ${c.day}/${ym.m + 1}${mealCount ? `, ${mealCount} buổi ăn` : ''}`}
                  onClick={() => (pickMode ? togglePick(c.iso) : navigate(`/baby/foods/day/${c.iso}`))}
                  className={`relative flex min-h-[4.75rem] flex-col items-center justify-between border-r border-b border-white/15 px-1 py-1.5 text-center transition active:bg-white/15 [&:nth-child(7n)]:border-r-0 ${
                    isPicked
                      ? 'bg-sky-400/25 shadow-[inset_0_0_0_2px_rgb(125,211,252)]'
                      : mealCount > 0
                        ? 'bg-white/[0.06] hover:bg-white/10'
                        : 'hover:bg-white/5'
                  }`}
                >
                  <div className="flex w-full items-center justify-center">
                    <span
                      className={`inline-flex h-6 min-w-6 items-center justify-center px-1 text-sm leading-5 font-bold tabular-nums ${
                        isToday
                          ? 'bg-fuchsia-500/90 text-white'
                          : c.isSunday
                            ? 'text-rose-200'
                            : c.isSaturday
                              ? 'text-sky-200'
                              : 'text-white'
                      }`}
                    >
                      {c.day}
                    </span>
                  </div>

                  {isPicked && <span className="absolute top-0.5 right-1 text-[10px] leading-3 font-bold text-sky-200">✓</span>}

                  {mealCount > 0 ? (
                    <div className="mt-1 flex w-full flex-col items-center gap-1">
                      {/* Mỗi cữ 1 chấm: xanh ngọc = đã có món, trắng mờ = mới tạo cữ chưa nhập món */}
                      <div className="flex flex-wrap items-center justify-center gap-1">
                        {v.meals.slice(0, 4).map((m) => (
                          <span
                            key={m.id}
                            className={`h-1.5 w-1.5 ${m.dishes.length > 0 ? 'bg-emerald-300' : 'bg-white/50'}`}
                          />
                        ))}
                        {mealCount > 4 && <span className="text-[9px] leading-none text-white/70">+</span>}
                      </div>
                      <span className="flex items-center justify-center gap-0.5 truncate text-[10px] leading-3 text-white/85">
                        <span>{mealCount} cữ</span>
                        {photoCount > 0 && <PhotoDot />}
                      </span>
                    </div>
                  ) : (
                    <span className="h-4" />
                  )}
                </button>
              )
            })}
          </div>

          {/* Chú thích ngắn */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[11px] leading-4 text-white/65">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 bg-emerald-300" /> Có món
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 bg-white/50" /> Chưa món
              </span>
              <span className="inline-flex items-center gap-1">
                <PhotoDot /> Có ảnh
              </span>
            </div>
            <span>{pickMode ? 'Đang chọn nhiều ngày' : 'Chạm ngày để mở các buổi ăn'}</span>
          </div>
        </div>
      </ScrollArea>

      <FabGroup>
        {confirmDelete ? (
          <>
            <Fab icon="cancel" label="Huỷ xoá" variant="secondary" disabled={deleting} onClick={() => setConfirmDelete(false)} />
            <Fab
              icon="delete"
              label={`Xoá toàn bộ thực đơn ${deleteLabel} (xác nhận)`}
              variant="danger"
              loading={deleting}
              onClick={() => void clearPicked()}
              className="ring-4 ring-rose-300/60"
            />
          </>
        ) : pickMode ? (
          <>
            <Fab
              icon="cancel"
              label="Thoát chế độ chọn ngày"
              variant="secondary"
              onClick={() => {
                setPickMode(false)
                setPicked([])
                setConfirmDelete(false)
                setError('')
              }}
            />
            <Fab
              icon="delete"
              label={`Xoá thực đơn ${deleteLabel}`}
              variant="danger"
              disabled={pickedWithData.length === 0}
              onClick={() => {
                setError('')
                setConfirmDelete(true)
              }}
            />
            <Fab
              icon="note"
              label={`Tạo ghi chú nguyên liệu (${picked.length} ngày)`}
              disabled={picked.length === 0}
              onClick={makeNote}
            />
          </>
        ) : (
          <>
            <FabLink to="/baby/foods/ingredients" icon="ingredient" label="Danh sách nguyên liệu" variant="secondary" />
            <FabLink to="/baby/foods/dishes" icon="dish" label="Danh sách món ăn" variant="secondary" />
            <Fab
              icon="note"
              label="Chọn nhiều ngày để tạo ghi chú nguyên liệu hoặc xoá thực đơn"
              onClick={() => {
                setError('')
                setNotice('')
                setPickMode(true)
              }}
            />
          </>
        )}
      </FabGroup>
    </PageShell>
  )
}

function PhotoDot() {
  return (
    <svg viewBox="0 0 16 16" className="h-3 w-3 shrink-0 text-sky-300" fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden="true">
      <rect x="2" y="3.5" width="12" height="9" />
      <circle cx="6" cy="7" r="1" fill="currentColor" stroke="none" />
      <path d="M2.5 11.5l3-3 2.5 2 2-1.8 3.5 2.8" />
    </svg>
  )
}

// Nguyên liệu của mọi món trong các ngày đã chọn: không trùng (không phân biệt hoa thường), dùng ở nhiều ngày hơn đứng trước, cùng số thì theo ABC
export function ingredientsOf(all: Record<string, MonthMenu>, dates: string[]) {
  const found = new Map<string, { name: string; days: number }>()
  for (const date of dates) {
    const day = all[date.slice(0, 7)]?.[String(Number(date.slice(8)))]
    const seen = new Set<string>()
    for (const dish of day?.dishes ?? [])
      for (const ing of dish.ingredients) {
        const k = nameKey(ing)
        if (!k || seen.has(k)) continue
        seen.add(k)
        const cur = found.get(k)
        found.set(k, { name: cur?.name ?? ing, days: (cur?.days ?? 0) + 1 })
      }
  }
  return [...found.values()].sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, 'vi')).map((x) => x.name)
}

// Tên ghi chú: "Nguyên liệu ăn dặm 27/11, 28/11" (nhiều hơn 4 ngày thì "27/11 – 30/12 (6 ngày)")
function noteName(dates: string[]) {
  const dm = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`
  const list = dates.length > 4 ? `${dm(dates[0])} – ${dm(dates[dates.length - 1])} (${dates.length} ngày)` : dates.map(dm).join(', ')
  return `Nguyên liệu ăn dặm ${list}`
}

export function FoodsPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle right={<ChildPickerSkeleton />} />
      <GlassPanel className={MONTH_BAR}>
        <Skeleton className="h-10 w-10" />
        <Skeleton className="mx-auto h-4 w-32" />
        <Skeleton className="h-10 w-10" />
      </GlassPanel>
      <ScrollArea className={`${GLASS_CLASS} !overflow-hidden !p-0`}>
        <div className={`${HEADER_BG} h-8 border-b border-white/25`} />
        <div className="grid grid-cols-7">
          {Array.from({ length: 35 }, (_, i) => (
            <div key={i} className="flex min-h-[4.75rem] flex-col items-center justify-between border-r border-b border-white/15 p-1.5 [&:nth-child(7n)]:border-r-0">
              <Skeleton className="h-5 w-5" />
              <Skeleton className="h-3 w-8" />
            </div>
          ))}
        </div>
      </ScrollArea>
      <FabSkeleton count={3} />
    </PageShell>
  )
}
