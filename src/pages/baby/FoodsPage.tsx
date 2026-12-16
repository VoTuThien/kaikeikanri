import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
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
import { LONG_PRESS_CLASS } from '../../components/useLongPress'
import { clearDaysDishes, nameKey, saveMenuNote, swapDayDishes, useAllMenus, useMonthMenu, type MenuDay, type MonthMenu } from './data/menu'

// Thực đơn ăn dặm (/baby/foods, ô "Thực đơn ăn dặm" ở trang chính app Chăm con) của CON ĐANG CHỌN (chọn con trên thanh tiêu đề):
// - Thanh ‹ Tháng m/yyyy › để chuyển tháng / năm; bảng có đúng 1 hàng cho mỗi ngày của tháng (28 / 29 / 30 / 31 hàng).
// - Bảng 3 cột: Ngày (số ngày + thứ) | Thực đơn | Ghi chú. Ô Thực đơn hiện tên các món (mỗi món 1 dòng), CHẠM ô để mở màn hình Thực đơn của ngày đó
//   (/baby/foods/day/YYYY-MM-DD, `MenuDayPage`: nhập các món + nguyên liệu). Ô Ghi chú NHẬP TRỰC TIẾP (ô tự cao theo nội dung, xuống dòng được),
//   RỜI Ô LÀ LƯU (`saveMenuNote`, merge đúng ô của ngày đó; mỗi tháng 1 tài liệu `babyMenus/{childId}_{YYYY-MM}` nên các tháng giữ nguyên dữ liệu).
// - Tháng đang xem nằm trên URL (?month=YYYY-MM) để từ màn hình Thực đơn quay lại đúng tháng.
// - FAB: [cà rốt] danh sách Nguyên liệu (/baby/foods/ingredients), [bát] danh sách Món ăn (/baby/foods/dishes), [ghi chú] tạo ghi chú từ các ngày đã chọn.
// - CHỌN NGÀY: chạm ô Ngày để chọn / bỏ chọn (chọn được nhiều ngày, cả ở các tháng khác); có ngày đã chọn thì hiện thêm FAB [X] bỏ chọn hết.
//   FAB [ghi chú] gom MỌI nguyên liệu của các món trong các ngày đã chọn (không trùng; dùng nhiều ngày nhất đứng trước, cùng số thì theo ABC)
//   rồi mở Tạo ghi chú (/note/sent/new, app Ghi chú) điền sẵn tên "Nguyên liệu ăn dặm …" + mỗi nguyên liệu 1 thẻ (`ingredientsOf`, router state `prefill`).
// - Độ rộng cột: kéo 2 tay cầm ở đường phân cách trên hàng tiêu đề. Độ rộng là TỈ LỆ của bề ngang bảng (tổng luôn 100%) nên bảng không bao giờ tràn màn hình;
//   kéo 1 đường thì 2 cột 2 bên đổi theo, mỗi cột có bề rộng tối thiểu. Lưu ở localStorage `baby-menu-cols` (giữ khi thoát / mở lại).
// - KÉO THẢ THỰC ĐƠN: nhấn giữ ô Thực đơn (~0,5 giây, ngày đó phải có món) rồi kéo lên / xuống thả vào hàng của ngày khác
//   → ĐỔI thực đơn (các món) + GHI CHÚ của 2 ngày cho nhau (`swapDayDishes`, 1 lần ghi; thả vào ngày trống = chuyển sang ngày đó).
//   Ô Thực đơn không phải thẻ <a> để Safari iOS không bắt đầu kéo link (khung trắng) thay cho thao tác này.
//   Trong lúc kéo: thẻ món đi theo ngón tay, hàng sẽ nhận được tô sáng, gần mép trên / dưới bảng thì tự cuộn; chặn cuộn gốc (touchmove không passive).
//   Chỉ đổi trong tháng đang xem. Chạm nhanh vẫn mở màn hình Thực đơn của ngày.
// - Chỉ nội dung bảng cuộn dọc, hàng tiêu đề dính trên đầu (quy ước mục 7).

const COLS_KEY = 'baby-menu-cols'
const DEFAULT_COLS = [0.17, 0.5, 0.33]
const MIN_COLS = [0.13, 0.2, 0.18] // tối thiểu: cột Ngày đủ chỗ số + thứ, 2 cột nhập vẫn gõ được
const HEADER_H = 'h-10'
// Nền đặc (không trong suốt) cùng tông tím-xanh của app để khi cuộn không lộ chữ các hàng phía dưới
const HEADER_BG = 'bg-gradient-to-r from-[#4b3f8c] via-[#4a4999] to-[#3f539e]'
const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
const CELL_TEXT = 'text-sm leading-5'
const MONTH_BAR = `${SIZE.infoBar} grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-3 !px-3 !py-0`
const MONTH_BUTTON = 'h-10 w-10 rounded-xl border border-white/25 bg-white/10 text-xl transition active:scale-95'

function loadCols(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLS_KEY) ?? 'null')
    if (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && x > 0)) {
      const sum = v[0] + v[1] + v[2]
      return v.map((x: number) => x / sum)
    }
  } catch {
    /* dùng mặc định */
  }
  return DEFAULT_COLS
}

const monthKey = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`
const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate()
function parseMonth(text: string | null) {
  const m = /^(\d{4})-(\d{2})$/.exec(text ?? '')
  if (m && +m[2] >= 1 && +m[2] <= 12) return { y: +m[1], m: +m[2] - 1 }
  const now = new Date()
  return { y: now.getFullYear(), m: now.getMonth() }
}
const EMPTY_DAY: MenuDay = { dishes: [], note: '' }
// Nhớ vị trí cuộn của bảng theo con + tháng để quay lại từ màn Thực đơn 1 ngày / Kho món ăn không bị nhảy lên đầu
const savedScroll = new Map<string, number>()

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
  const [cols, setCols] = useState(loadCols)
  // Các ngày đã chọn ("YYYY-MM-DD"), để tạo ghi chú nguyên liệu hoặc xoá thực đơn
  const [picked, setPicked] = useState<string[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const navigate = useNavigate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const daysRef = useRef(days)
  daysRef.current = days
  const ready = !loading && !!days
  const scrollKey = `${child?.id ?? 'none'}:${month}`

  // Khôi phục vị trí cuộn (chạy trong useLayoutEffect sau khi các ô ghi chú con đã đo chiều cao -> không bị giật về đầu trang)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!ready || !el) return
    const y = savedScroll.get(scrollKey) ?? 0
    el.scrollTop = y
    if (y > 0 && el.scrollTop !== y) {
      const raf = window.requestAnimationFrame(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = y
      })
      return () => window.cancelAnimationFrame(raf)
    }
  }, [ready, scrollKey])

  // Lưu vị trí cuộn của người dùng theo từng con + tháng
  useEffect(() => {
    const el = scrollRef.current
    if (!ready || !el) return
    const onScroll = () => savedScroll.set(scrollKey, el.scrollTop)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [ready, scrollKey])
  const menuDrag = useMenuDrag(scrollRef, listRef, (day) => (daysRef.current?.[String(day)]?.dishes.length ?? 0) > 0, async (from, to) => {
    const cur = daysRef.current
    if (!cur) return
    setError('')
    try {
      await swapDayDishes(child?.id ?? null, month, from, to, cur, actor)
      setNotice(`Đã đổi thực đơn ngày ${from} ↔ ngày ${to}`)
      window.setTimeout(() => setNotice(''), 2500)
    } catch (err) {
      console.error(err)
      setError('Không đổi được thực đơn, thử lại sau.')
    }
  })

  if (loading || !days) return <FoodsPageSkeleton />

  const toggle = (date: string) => {
    setError('')
    setConfirmDelete(false)
    setPicked((list) => (list.includes(date) ? list.filter((x) => x !== date) : [...list, date].sort()))
  }
  function makeNote() {
    if (picked.length === 0) return setError('Chạm vào ô Ngày để chọn các ngày cần lấy nguyên liệu.')
    const texts = ingredientsOf(all ?? { [month]: days! }, picked)
    if (texts.length === 0) return setError('Các món của những ngày đã chọn chưa có nguyên liệu nào.')
    navigate('/note/sent/new', { state: { prefill: { name: noteName(picked), texts, detectUnits: true, returnTo: `/baby/foods?month=${month}` } } })
  }

  // Các ngày đã chọn thực sự có món ăn để xoá
  const allMenus = all ?? { [month]: days! }
  const pickedWithDishes = picked.filter((iso) => (allMenus[iso.slice(0, 7)]?.[String(Number(iso.slice(8)))]?.dishes.length ?? 0) > 0)
  const dm = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`
  const deleteLabel =
    pickedWithDishes.length === 1 ? `ngày ${dm(pickedWithDishes[0])}` : `${pickedWithDishes.length} ngày đã chọn`

  async function clearPicked() {
    if (pickedWithDishes.length === 0) return
    setError('')
    setDeleting(true)
    try {
      await clearDaysDishes(child?.id ?? null, pickedWithDishes, actor)
      const msg = `Đã xoá toàn bộ thực đơn ${deleteLabel}`
      setPicked([])
      setConfirmDelete(false)
      setNotice(msg)
      window.setTimeout(() => setNotice(''), 2500)
    } catch (err) {
      console.error(err)
      setError('Xoá thực đơn thất bại, vui lòng thử lại.')
      setConfirmDelete(false)
    } finally {
      setDeleting(false)
    }
  }

  const count = daysIn(ym.y, ym.m)
  const filled = Object.entries(days).filter(([d, v]) => Number(d) <= count && (v.dishes.length > 0 || v.note.trim())).length
  const shift = (n: number) => setYm(({ y, m }) => ({ y: y + Math.floor((m + n) / 12), m: (((m + n) % 12) + 12) % 12 }))
  const template = cols.map((c) => `${(c * 100).toFixed(3)}%`).join(' ')

  return (
    <PageShell>
      <AppHeader
        title="Thực đơn ăn dặm"
        subtitle={notice || (picked.length ? `Đã chọn ${picked.length} ngày · chạm ô Ngày để bỏ chọn` : `${filled}/${count} ngày đã có thực đơn`)}
        backTo="/baby"
        right={child ? <ChildPicker /> : undefined}
      />

      <GlassPanel className={MONTH_BAR}>
        <button type="button" aria-label="Tháng trước" className={MONTH_BUTTON} onClick={() => shift(-1)}>
          ‹
        </button>
        <span className="truncate text-center text-sm leading-5 font-semibold">
          Tháng {ym.m + 1}/{ym.y}
        </span>
        <button type="button" aria-label="Tháng sau" className={MONTH_BUTTON} onClick={() => shift(1)}>
          ›
        </button>
      </GlassPanel>

      {error && <Alert type="error">{error}</Alert>}
      {confirmDelete && !error && pickedWithDishes.length > 0 && (
        <Alert type="error">{`Bấm nút xoá lần nữa để xoá toàn bộ món ăn của ${deleteLabel}.`}</Alert>
      )}

      <ScrollArea ref={scrollRef} className={`${GLASS_CLASS} !p-0`}>
        <ColumnHeader cols={cols} template={template} onChange={setCols} />
        <div ref={listRef} className={`divide-y divide-white/15 ${FAB_SPACE}`} data-no-swipe {...menuDrag.handlers}>
          {Array.from({ length: count }, (_, i) => i + 1).map((d) => (
            <DayRow
              key={`${month}-${d}`}
              day={d}
              weekday={WEEKDAY[new Date(ym.y, ym.m, d).getDay()]}
              template={template}
              value={days[String(d)] ?? EMPTY_DAY}
              href={`/baby/foods/day/${month}-${String(d).padStart(2, '0')}`}
              picked={picked.includes(`${month}-${String(d).padStart(2, '0')}`)}
              onPick={() => toggle(`${month}-${String(d).padStart(2, '0')}`)}
              onSaveNote={(text) => saveMenuNote(child?.id ?? null, month, d, text, actor)}
              dragging={menuDrag.drag?.from === d}
              dropTarget={!!menuDrag.drag && menuDrag.drag.over === d && menuDrag.drag.from !== d}
            />
          ))}
        </div>
      </ScrollArea>

      {menuDrag.drag &&
        createPortal(
          <div
            className="pointer-events-none fixed z-50 w-44 -translate-x-1/2 -translate-y-[115%] border border-white/40 bg-indigo-500/70 px-3 py-2 text-sm leading-5 text-white shadow-2xl backdrop-blur-xl"
            style={{ left: menuDrag.drag.x, top: menuDrag.drag.y }}
          >
            <span className="block text-[11px] leading-4 text-white/70">
              Ngày {menuDrag.drag.from}
              {menuDrag.drag.over && menuDrag.drag.over !== menuDrag.drag.from ? ` ↔ ngày ${menuDrag.drag.over}` : ''}
            </span>
            {(days[String(menuDrag.drag.from)]?.dishes ?? []).slice(0, 4).map((x, i) => (
              <span key={i} className="block truncate">
                {x.name}
              </span>
            ))}
            {days[String(menuDrag.drag.from)]?.note.trim() && (
              <span className="mt-1 block truncate border-t border-white/25 pt-1 text-xs leading-4 text-white/75">
                {days[String(menuDrag.drag.from)].note}
              </span>
            )}
          </div>,
          document.body,
        )}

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
        ) : picked.length > 0 ? (
          <>
            <Fab
              icon="cancel"
              label="Bỏ chọn các ngày"
              variant="secondary"
              onClick={() => {
                setPicked([])
                setConfirmDelete(false)
              }}
            />
            <Fab
              icon="delete"
              label={`Xoá thực đơn ${deleteLabel}`}
              variant="danger"
              disabled={pickedWithDishes.length === 0}
              onClick={() => {
                setError('')
                setConfirmDelete(true)
              }}
            />
            <Fab icon="note" label={`Tạo ghi chú nguyên liệu (${picked.length} ngày)`} onClick={makeNote} />
          </>
        ) : (
          <>
            <FabLink to="/baby/foods/ingredients" icon="ingredient" label="Danh sách nguyên liệu" variant="secondary" />
            <FabLink to="/baby/foods/dishes" icon="dish" label="Danh sách món ăn" variant="secondary" />
            <Fab icon="note" label="Tạo ghi chú nguyên liệu (chọn ngày trước)" onClick={makeNote} className="opacity-60" />
          </>
        )}
      </FabGroup>
    </PageShell>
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

// Hàng tiêu đề dính trên đầu bảng + 2 tay cầm kéo đổi độ rộng cột (ở 2 đường phân cách)
function ColumnHeader({ cols, template, onChange }: { cols: number[]; template: string; onChange: (cols: number[]) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ k: number; x: number; start: number[]; width: number } | null>(null)
  const [active, setActive] = useState<number | null>(null)

  function down(k: number, e: PointerEvent<HTMLDivElement>) {
    const width = ref.current?.getBoundingClientRect().width ?? 0
    if (!width) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { k, x: e.clientX, start: cols, width }
    setActive(k)
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d) return
    const delta = (e.clientX - d.x) / d.width
    // Đường phân cách k nằm giữa cột k và k+1: 1 cột rộng ra bao nhiêu thì cột kia hẹp lại bấy nhiêu (tổng giữ 100%)
    const lo = -(d.start[d.k] - MIN_COLS[d.k])
    const hi = d.start[d.k + 1] - MIN_COLS[d.k + 1]
    const t = Math.max(lo, Math.min(hi, delta))
    const next = [...d.start]
    next[d.k] = d.start[d.k] + t
    next[d.k + 1] = d.start[d.k + 1] - t
    onChange(next)
  }
  function up() {
    if (!drag.current) return
    drag.current = null
    setActive(null)
    try {
      localStorage.setItem(COLS_KEY, JSON.stringify(colsRef.current))
    } catch {
      /* không lưu được thì thôi */
    }
  }
  // Giữ giá trị mới nhất để lưu lúc thả tay
  const colsRef = useRef(cols)
  colsRef.current = cols

  const edges = [cols[0], cols[0] + cols[1]]
  return (
    <div ref={ref} className={`${HEADER_H} ${HEADER_BG} sticky top-0 z-20 border-b border-white/25`} data-no-swipe>
      <div className="grid h-full items-center text-xs leading-4 font-semibold text-white/90" style={{ gridTemplateColumns: template }}>
        <span className="truncate px-2">Ngày</span>
        <span className="truncate border-l border-white/20 px-2">Thực đơn</span>
        <span className="truncate border-l border-white/20 px-2">Ghi chú</span>
      </div>
      {/* Tay cầm: vùng chạm rộng 28px ngay trên đường phân cách, có vạch ⋮ cho dễ thấy */}
      {edges.map((at, k) => (
        <div
          key={k}
          role="separator"
          aria-orientation="vertical"
          aria-label={k === 0 ? 'Kéo để đổi độ rộng cột Ngày / Thực đơn' : 'Kéo để đổi độ rộng cột Thực đơn / Ghi chú'}
          className="absolute top-0 flex h-full w-7 -translate-x-1/2 cursor-col-resize touch-none items-center justify-center"
          style={{ left: `${at * 100}%` }}
          onPointerDown={(e) => down(k, e)}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        >
          <span className={`h-6 w-1.5 border border-white/50 transition ${active === k ? 'bg-sky-300' : 'bg-white/40'}`} />
        </div>
      ))}
    </div>
  )
}

function DayRow({
  day,
  weekday,
  template,
  value,
  href,
  picked,
  onPick,
  onSaveNote,
  dragging,
  dropTarget,
}: {
  day: number
  weekday: string
  template: string
  value: MenuDay
  href: string
  picked: boolean
  onPick: () => void
  onSaveNote: (text: string) => Promise<void>
  dragging: boolean
  dropTarget: boolean
}) {
  const navigate = useNavigate()
  return (
    <div
      data-menu-day={day}
      className={`grid min-h-11 transition ${picked ? 'bg-sky-400/20' : ''} ${dragging ? 'opacity-40' : ''} ${
        dropTarget ? 'bg-amber-300/25 shadow-[inset_0_0_0_2px_rgb(252,211,77)]' : ''
      }`}
      style={{ gridTemplateColumns: template }}
    >
      {/* Ô Ngày: chạm để chọn / bỏ chọn ngày (tạo ghi chú nguyên liệu) */}
      <button
        type="button"
        aria-pressed={picked}
        aria-label={`${picked ? 'Bỏ chọn' : 'Chọn'} ngày ${day}`}
        onClick={onPick}
        className={`relative flex min-w-0 flex-col items-center justify-center px-1 py-1 transition active:bg-white/15 ${picked ? 'shadow-[inset_3px_0_0_rgb(125,211,252)]' : ''}`}
      >
        <span className="text-sm leading-5 font-bold tabular-nums">{day}</span>
        <span className={`text-[10px] leading-3 ${weekday === 'CN' ? 'text-rose-200' : 'text-white/50'}`}>{weekday}</span>
        {picked && <span className="absolute top-0.5 right-0.5 text-[10px] leading-3 font-bold text-sky-200">✓</span>}
      </button>
      {/* Ô Thực đơn: chỉ xem, chạm để mở màn hình Thực đơn của ngày. KHÔNG dùng thẻ <a> (Link): Safari iOS cho nhấn giữ rồi kéo link
          (kéo thả gốc của trình duyệt, hiện khung trắng xem trước link) → giành mất thao tác kéo thả thực đơn. */}
      <div
        role="link"
        tabIndex={0}
        draggable={false}
        onClick={() => navigate(href)}
        onKeyDown={(e) => e.key === 'Enter' && navigate(href)}
        onDragStart={(e) => e.preventDefault()}
        data-menu-cell={day}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={`Thực đơn ngày ${day}: ${value.dishes.map((x) => x.name).join(', ') || 'chưa có'}`}
        className={`${CELL_TEXT} ${LONG_PRESS_CLASS} block min-h-11 min-w-0 cursor-pointer border-l border-white/15 px-2 py-3 break-words transition [-webkit-user-drag:none] active:bg-white/15`}
      >
        {value.dishes.length > 0 ? value.dishes.map((x, i) => <span key={i} className="block">{x.name}</span>) : <span className="text-white/30">+</span>}
      </div>
      <Cell label={`Ghi chú ngày ${day}`} value={value.note} template={template} onSave={onSaveNote} />
    </div>
  )
}

// Ô nhập trực tiếp: tự cao theo nội dung (không cắt chữ), rời ô thì lưu nếu có thay đổi
function Cell({ label, value, template, onSave }: { label: string; value: string; template: string; onSave: (text: string) => Promise<void> }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(value)
  const [focused, setFocused] = useState(false)
  const [saving, setSaving] = useState(false)

  // Dữ liệu mới từ server (người khác sửa / chuyển con) thì cập nhật, trừ lúc đang gõ
  useEffect(() => {
    if (!focused) setText(value)
  }, [value, focused])

  // Ô cao vừa nội dung; tính lại khi chữ đổi hoặc khi cột đổi độ rộng
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [text, template])

  async function blur() {
    setFocused(false)
    const next = text.replace(/\s+$/, '')
    if (next === value) return
    setSaving(true)
    try {
      await onSave(next)
    } catch (err) {
      console.error(err)
      setText(value)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative min-w-0 border-l border-white/15">
      <textarea
        ref={ref}
        rows={1}
        aria-label={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={blur}
        className={`${CELL_TEXT} block min-h-11 w-full resize-none overflow-hidden border-0 bg-transparent px-2 py-3 break-words text-white outline-none focus:bg-white/10 ${
          saving ? 'opacity-60' : ''
        }`}
      />
    </div>
  )
}

export function FoodsPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle right={<ChildPickerSkeleton />} />
      <GlassPanel className={MONTH_BAR}>
        <Skeleton className="h-10 w-10 rounded-xl" />
        <Skeleton className="mx-auto h-4 w-32 rounded-md" />
        <Skeleton className="h-10 w-10 rounded-xl" />
      </GlassPanel>
      <ScrollArea className={`${GLASS_CLASS} !overflow-hidden !p-0`}>
        <div className={`${HEADER_H} ${HEADER_BG} border-b border-white/25`} />
        <div className="divide-y divide-white/15">
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="flex h-11 items-center gap-3 px-3">
              <Skeleton className="h-4 w-6 rounded-md" />
              <Skeleton className="h-3 flex-1 rounded-md" />
            </div>
          ))}
        </div>
      </ScrollArea>
      <FabSkeleton count={3} />
    </PageShell>
  )
}

// ---- Kéo thả ô Thực đơn để đổi thực đơn 2 ngày ----
const HOLD_MS = 450 // nhấn giữ bao lâu thì bắt đầu kéo
const MOVE_TOL = 8 // dịch ngón tay quá chừng này trước khi đủ lâu = đang cuộn, huỷ nhấn giữ
const EDGE = 48 // gần mép trên / dưới bảng bao nhiêu px thì tự cuộn
const EDGE_SPEED = 8

interface MenuDrag {
  from: number
  over: number | null
  x: number
  y: number
}

function dayAt(x: number, y: number): number | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-menu-day]')
  return el ? Number(el.dataset.menuDay) : null
}

// Nhấn giữ ô Thực đơn rồi kéo; thả vào hàng của ngày khác thì gọi onDrop(từ ngày, sang ngày)
function useMenuDrag(
  scrollRef: RefObject<HTMLDivElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  canDrag: (day: number) => boolean,
  onDrop: (from: number, to: number) => void,
) {
  const [drag, setDragState] = useState<MenuDrag | null>(null)
  const g = useRef<{ day: number; x: number; y: number; mode: 'pending' | 'drag'; timer: number } | null>(null)
  const cur = useRef<MenuDrag | null>(null)
  const auto = useRef({ dir: 0, timer: 0 })
  const suppress = useRef(false)
  const dropRef = useRef(onDrop)
  dropRef.current = onDrop

  const setDrag = (v: MenuDrag | null) => {
    cur.current = v
    setDragState(v)
  }
  const lockScroll = (on: boolean) => {
    const el = scrollRef.current
    if (el) el.style.overflowY = on ? 'hidden' : ''
  }
  const stopAuto = () => {
    window.clearInterval(auto.current.timer)
    auto.current = { dir: 0, timer: 0 }
  }

  function finish(drop: boolean) {
    const st = g.current
    g.current = null
    if (!st) return
    window.clearTimeout(st.timer)
    if (st.mode !== 'drag') return
    stopAuto()
    lockScroll(false)
    const d = cur.current
    setDrag(null)
    if (drop && d && d.over !== null && d.over !== d.from) dropRef.current(d.from, d.over)
  }
  const finishRef = useRef(finish)
  finishRef.current = finish

  function moveTo(x: number, y: number) {
    const d = cur.current
    if (!d) return
    setDrag({ ...d, x, y, over: dayAt(x, y) ?? d.over })
    const r = scrollRef.current?.getBoundingClientRect()
    auto.current.dir = r ? (y < r.top + EDGE ? -1 : y > r.bottom - EDGE ? 1 : 0) : 0
    if (auto.current.dir && !auto.current.timer) {
      auto.current.timer = window.setInterval(() => {
        const el = scrollRef.current
        const c = cur.current
        if (!el || !c || !auto.current.dir) return stopAuto()
        const max = el.scrollHeight - el.clientHeight
        const next = Math.max(0, Math.min(max, el.scrollTop + auto.current.dir * EDGE_SPEED))
        if (Math.abs(next - el.scrollTop) < 0.5) return stopAuto()
        el.scrollTop = next
        setDrag({ ...c, over: dayAt(c.x, c.y) ?? c.over })
      }, 16)
    }
  }

  // Đang kéo thì chặn cuộn gốc (iOS cần touchmove không passive); luôn kết thúc được khi thả tay ở bất kỳ đâu
  useEffect(() => {
    const el = listRef.current
    const block = (e: TouchEvent) => {
      if (g.current?.mode === 'drag') e.preventDefault()
    }
    el?.addEventListener('touchmove', block, { passive: false })
    const move = (e: globalThis.PointerEvent) => {
      const st = g.current
      if (!st) return
      if (st.mode === 'pending') {
        if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > MOVE_TOL) {
          window.clearTimeout(st.timer)
          g.current = null
        }
        return
      }
      moveTo(e.clientX, e.clientY)
    }
    const up = () => finishRef.current(true)
    const cancel = () => finishRef.current(false)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('touchcancel', cancel, true)
    window.addEventListener('blur', cancel)
    return () => {
      el?.removeEventListener('touchmove', block)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('touchcancel', cancel, true)
      window.removeEventListener('blur', cancel)
      window.clearTimeout(g.current?.timer)
      stopAuto()
    }
  }, [])

  const handlers = {
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      if (g.current) finish(false)
      suppress.current = false
      const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-menu-cell]')
      const day = cell ? Number(cell.dataset.menuCell) : NaN
      if (!cell || !canDrag(day)) return
      const st = { day, x: e.clientX, y: e.clientY, mode: 'pending' as 'pending' | 'drag', timer: 0 }
      st.timer = window.setTimeout(() => {
        if (g.current !== st) return
        st.mode = 'drag'
        suppress.current = true // thả tay xong không mở link của ô
        lockScroll(true)
        navigator.vibrate?.(15)
        setDrag({ from: day, over: day, x: st.x, y: st.y })
      }, HOLD_MS)
      g.current = st
    },
    onClickCapture(e: MouseEvent<HTMLDivElement>) {
      if (suppress.current) {
        e.preventDefault()
        e.stopPropagation()
        suppress.current = false
      }
    },
  }

  return { drag, handlers }
}
