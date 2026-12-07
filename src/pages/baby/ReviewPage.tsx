import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { FAB_SPACE, Fab, FabGroup, FabSkeleton } from '../../components/ui/Fab'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { Icon3D } from '../../components/ui/Icon3D'
import { Skeleton } from '../../components/ui/Skeleton'
import { SIZE } from '../../components/ui/sizes'
import { ChildPicker, ChildPickerSkeleton } from './components'
import { useBaby } from './data/BabyContext'
import { menuHistory, nameKey, useAllMenus, useDishLibrary, type Dish } from './data/menu'
import {
  GROUPS,
  MDD,
  MIN_DAYS,
  addDays,
  addDishToLib,
  ageMonthsAt,
  classifyFoods,
  isoDate,
  lastFullWeek,
  mondayOf,
  parseIso,
  useFoodGroups,
  useReview,
  weekDates,
  weekScore,
  weekSig,
  writeReview,
  type Review,
  type WeekScore,
} from './data/review'

// Đánh giá dinh dưỡng (/baby/review, ô "Đánh giá" ở trang chính app Chăm con) của CON ĐANG CHỌN, theo TUẦN (thứ 2 → chủ nhật):
// - Thanh ‹ Tuần › (mặc định tuần trọn vẹn gần nhất = tuần trước; không sang được tuần sau tuần hiện tại), tuần nằm trên URL ?week=YYYY-MM-DD (thứ 2).
// - Bảng 7 ngày × 8 nhóm thực phẩm WHO (ô sáng = ngày đó có nhóm), hàng "Số nhóm" (xanh = đạt ≥ 5/8) và hàng "Sắt"; 3 ô: đạt đa dạng / giàu sắt / nguyên liệu mới.
//   Bảng do APP TỰ TÍNH từ bảng phân loại nguyên liệu dùng chung (`weekScore`), không gọi AI.
// - Ô "Bé còn bú mẹ" (nhớ theo con, localStorage `baby-breastfed:{childId}`) = mỗi ngày có thực đơn cộng nhóm Sữa mẹ.
// - FAB [AI]: phân loại các nguyên liệu chưa có trong bảng (nếu có) rồi viết NHẬN XÉT + GỢI Ý thực phẩm nên ăn bổ sung (kèm món mẫu), lưu theo con + tuần.
//   Mở lại thì hiện ngay đánh giá đã lưu; thực đơn tuần đổi thì báo "Thực đơn đã thay đổi" (đánh giá cũ mờ đi) để đánh giá lại.
// - Mỗi món gợi ý có nút "+ Kho" thêm vào KHO MÓN ĂN (`addDishToLib`); đã có thì "Đã có".
// - Cảnh báo: chưa có ngày sinh của con, tuần có ít hơn 4 ngày có thực đơn. Luôn có dòng "chỉ để tham khảo".

const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
const WEEK_BAR = `${SIZE.infoBar} grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-3 !px-3 !py-0`
const WEEK_BUTTON = 'h-10 w-10 rounded-xl border border-white/25 bg-white/10 text-xl transition active:scale-95 disabled:opacity-30'
const TABLE_COLS = 'grid grid-cols-[5.25rem_repeat(7,minmax(0,1fr))]'
const SECTION = '!p-4'
const ROW_H = 'h-7'

const dm = (iso: string) => `${Number(iso.slice(8))}/${Number(iso.slice(5, 7))}`
const bfKey = (childId: string | null) => `baby-breastfed:${childId ?? 'none'}`
function loadBreastfed(childId: string | null) {
  try {
    return localStorage.getItem(bfKey(childId)) === '1'
  } catch {
    return false
  }
}

function parseWeek(text: string | null) {
  const current = isoDate(mondayOf(new Date()))
  if (text && /^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const w = isoDate(mondayOf(parseIso(text)))
    return w > current ? current : w
  }
  return lastFullWeek()
}

export function ReviewPage() {
  const { loading, child, actor } = useBaby()
  const [params, setParams] = useSearchParams()
  const week = parseWeek(params.get('week'))
  const childId = child?.id ?? null
  const all = useAllMenus(actor.uid, childId)
  const classes = useFoodGroups(actor.uid)
  const lib = useDishLibrary(actor.uid)
  const review = useReview(actor.uid, childId, week)
  const [bf, setBf] = useState<{ id: string | null; on: boolean }>(() => ({ id: childId, on: loadBreastfed(childId) }))
  const breastfed = bf.id === childId ? bf.on : loadBreastfed(childId)
  const [running, setRunning] = useState<'' | 'classify' | 'review'>('')
  const [error, setError] = useState('')
  const [added, setAdded] = useState<string[]>([])

  if (loading || !all || !classes || !lib || review === null) return <ReviewPageSkeleton />

  const dates = weekDates(week)
  const score = weekScore(all, week, classes, breastfed)
  const sig = weekSig(all, week, breastfed)
  const age = ageMonthsAt(child?.birthDate, dates[6])
  const stale = !!review && review.sig !== sig
  const isCurrent = week >= isoDate(mondayOf(new Date()))
  const history = menuHistory(all, lib)
  const known = new Set([...history.dishes.map((d) => nameKey(d.name)), ...added])

  const shift = (n: number) => {
    setError('')
    setParams({ week: isoDate(addDays(parseIso(week), n * 7)) }, { replace: true })
  }
  const toggleBreastfed = () => {
    const on = !breastfed
    setBf({ id: childId, on })
    try {
      localStorage.setItem(bfKey(childId), on ? '1' : '0')
    } catch {
      /* không lưu được thì thôi */
    }
  }

  async function run() {
    setError('')
    if (score.daysWithMenu === 0) return setError('Tuần này chưa có thực đơn nào để đánh giá.')
    try {
      let cls = classes!
      if (score.unknown.length) {
        setRunning('classify')
        cls = { ...cls, ...(await classifyFoods(score.unknown)) }
      }
      setRunning('review')
      await writeReview({
        childId,
        week,
        sig: weekSig(all!, week, breastfed),
        ageMonths: age,
        breastfed,
        score: weekScore(all!, week, cls, breastfed),
        classes: cls,
        knownDishes: history.dishes.map((d) => d.name),
        by: actor,
      })
    } catch (err) {
      console.error(err)
      setError(err instanceof Error ? err.message : 'Không đánh giá được, thử lại sau.')
    } finally {
      setRunning('')
    }
  }

  async function addDish(dish: Dish) {
    setError('')
    try {
      await addDishToLib(lib!, dish, actor)
      setAdded((list) => [...list, nameKey(dish.name)])
    } catch (err) {
      console.error(err)
      setError('Không thêm được vào kho món ăn, thử lại sau.')
    }
  }

  const warnings = [
    !child?.birthDate && 'Chưa có ngày sinh của con nên AI không biết tuổi để so với khuyến nghị (thêm ở màn hình Con).',
    score.daysWithMenu > 0 && score.daysWithMenu < MIN_DAYS && `Tuần này chỉ có ${score.daysWithMenu}/7 ngày có thực đơn, đánh giá có thể chưa chính xác.`,
    score.unknown.length > 0 && `${score.unknown.length} nguyên liệu / món chưa được phân nhóm, bấm nút AI để phân loại.`,
  ].filter((x): x is string => !!x)

  return (
    <PageShell>
      <AppHeader
        title="Đánh giá dinh dưỡng"
        subtitle={running === 'classify' ? 'Đang phân loại nguyên liệu…' : running === 'review' ? 'AI đang viết nhận xét…' : `${score.daysWithMenu}/7 ngày có thực đơn${age !== null ? ` · bé ${age} tháng` : ''}`}
        backTo="/baby"
        right={child ? <ChildPicker /> : undefined}
      />

      <GlassPanel className={WEEK_BAR}>
        <button type="button" aria-label="Tuần trước" className={WEEK_BUTTON} onClick={() => shift(-1)}>
          ‹
        </button>
        <span className="truncate text-center text-sm leading-5 font-semibold">
          Tuần {dm(dates[0])} – {dm(dates[6])}
        </span>
        <button type="button" aria-label="Tuần sau" className={WEEK_BUTTON} disabled={isCurrent} onClick={() => shift(1)}>
          ›
        </button>
      </GlassPanel>

      {error && <Alert type="error">{error}</Alert>}

      <ScrollArea className={`flex flex-col gap-3 ${FAB_SPACE}`}>
        <ScoreTable score={score} />
        <div className="grid shrink-0 grid-cols-3 gap-3">
          <Stat label="Đạt đa dạng" value={`${score.daysMdd}/${score.daysWithMenu}`} hint={`ngày ≥ ${MDD}/8 nhóm`} />
          <Stat label="Giàu sắt" value={`${score.ironDays}/${score.daysWithMenu}`} hint="ngày có" />
          <Stat label="Nguyên liệu mới" value={String(score.newFoods.length)} hint="lần đầu ăn" />
        </div>
        <button
          type="button"
          aria-pressed={breastfed}
          onClick={toggleBreastfed}
          className={`${SIZE.control} flex w-full shrink-0 items-center gap-3 border border-white/20 bg-white/10 px-4 text-left text-sm leading-5 backdrop-blur-xl transition active:bg-white/15`}
        >
          <span className={`flex h-5 w-5 shrink-0 items-center justify-center border text-xs ${breastfed ? 'border-emerald-300 bg-emerald-400/70' : 'border-white/50'}`}>
            {breastfed ? '✓' : ''}
          </span>
          <span className="min-w-0 flex-1 truncate">Bé còn bú mẹ (tính thêm nhóm Sữa mẹ)</span>
        </button>
        {warnings.map((w) => (
          <p key={w} className="shrink-0 border border-amber-200/30 bg-amber-300/10 px-3 py-2 text-xs leading-4 text-amber-100">
            {w}
          </p>
        ))}
        <AiSection review={review} stale={stale} known={known} onAdd={addDish} />
        <p className="shrink-0 px-1 text-[11px] leading-4 text-white/45">
          Đánh giá theo độ đa dạng 8 nhóm thực phẩm của WHO cho trẻ 6–23 tháng; thực đơn không có số gam nên không tính calo. Chỉ để tham khảo, không thay lời khuyên của bác sĩ dinh dưỡng.
        </p>
      </ScrollArea>

      <FabGroup>
        <Fab
          icon="sparkle"
          label={review ? 'Đánh giá lại bằng AI' : 'Đánh giá bằng AI'}
          loading={!!running}
          dirty={stale}
          onClick={() => void run()}
          className={score.daysWithMenu ? '' : 'opacity-60'}
        />
      </FabGroup>
    </PageShell>
  )
}

// Bảng 7 ngày × 8 nhóm
function ScoreTable({ score }: { score: WeekScore }) {
  return (
    <GlassPanel className={`${SECTION} shrink-0`}>
      <div className={`${TABLE_COLS} items-center text-center text-[10px] leading-3 text-white/60`}>
        <span />
        {score.days.map((d) => {
          const wd = WEEKDAY[parseIso(d.date).getDay()]
          return (
            <span key={d.date} className={`${ROW_H} flex flex-col items-center justify-center ${wd === 'CN' ? 'text-rose-200' : ''}`}>
              <span className="font-semibold">{wd}</span>
              <span>{dm(d.date)}</span>
            </span>
          )
        })}
      </div>
      {GROUPS.map((g) => (
        <div key={g.id} className={`${TABLE_COLS} items-center`}>
          <span className={`${ROW_H} flex min-w-0 items-center gap-1 text-[11px] leading-3 text-white/80`}>
            <Icon3D emoji={g.icon} className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{g.short}</span>
          </span>
          {score.days.map((d) => (
            <span key={d.date} className={`${ROW_H} flex items-center justify-center`}>
              <span
                className={`h-4 w-4 ${
                  !d.hasMenu ? 'bg-white/5' : d.groups.has(g.id) ? 'bg-emerald-400/80 shadow shadow-emerald-500/30' : 'border border-white/25'
                }`}
              />
            </span>
          ))}
        </div>
      ))}
      <div className={`${TABLE_COLS} mt-1 items-center border-t border-white/20 pt-1`}>
        <span className={`${ROW_H} flex items-center text-[11px] leading-3 font-semibold`}>Số nhóm</span>
        {score.days.map((d) => (
          <span
            key={d.date}
            className={`${ROW_H} flex items-center justify-center text-xs leading-4 font-bold tabular-nums ${
              !d.hasMenu ? 'text-white/25' : d.count >= MDD ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {d.hasMenu ? d.count : '–'}
          </span>
        ))}
      </div>
      <div className={`${TABLE_COLS} items-center`}>
        <span className={`${ROW_H} flex items-center text-[11px] leading-3 font-semibold`}>Giàu sắt</span>
        {score.days.map((d) => (
          <span key={d.date} className={`${ROW_H} flex items-center justify-center text-xs leading-4 font-bold`}>
            {!d.hasMenu ? <span className="text-white/25">–</span> : d.iron ? <span className="text-rose-300">●</span> : <span className="text-white/30">○</span>}
          </span>
        ))}
      </div>
    </GlassPanel>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <GlassPanel className={`${SIZE.stat} flex shrink-0 flex-col justify-center !px-3 !py-0`}>
      <span className="truncate text-[11px] leading-4 text-white/60">{label}</span>
      <span className="truncate text-lg leading-6 font-bold tabular-nums">
        {value} <span className="text-[10px] leading-3 font-normal text-white/50">{hint}</span>
      </span>
    </GlassPanel>
  )
}

function AiSection({ review, stale, known, onAdd }: { review: Review | undefined; stale: boolean; known: Set<string>; onAdd: (dish: Dish) => Promise<void> }) {
  const [busy, setBusy] = useState('')
  if (!review)
    return (
      <GlassPanel className={`${SECTION} shrink-0 text-sm leading-5 text-white/70`}>
        Chưa có nhận xét của AI cho tuần này. Bấm nút <b>AI</b> ở góc dưới để AI đánh giá thực đơn và gợi ý thực phẩm nên ăn bổ sung.
      </GlassPanel>
    )
  const group = (id: string | null) => GROUPS.find((g) => g.id === id)
  return (
    <>
      {stale && (
        <p className="shrink-0 border border-sky-200/30 bg-sky-300/10 px-3 py-2 text-xs leading-4 text-sky-100">
          Thực đơn tuần này đã thay đổi sau lần đánh giá. Bấm nút AI để đánh giá lại.
        </p>
      )}
      <GlassPanel className={`${SECTION} flex shrink-0 flex-col gap-2 ${stale ? 'opacity-60' : ''}`}>
        <p className="text-xs leading-4 text-white/50">
          Nhận xét của AI{review.createdByName ? ` · ${review.createdByName} yêu cầu` : ''}
          {review.createdAt ? ` · ${review.createdAt.getDate()}/${review.createdAt.getMonth() + 1}` : ''}
        </p>
        {review.summary && <p className="text-sm leading-5">{review.summary}</p>}
        {review.strengths.length > 0 && <Bullets title="Điểm tốt" items={review.strengths} color="text-emerald-300" mark="✓" />}
        {review.gaps.length > 0 && <Bullets title="Còn thiếu" items={review.gaps} color="text-amber-300" mark="!" />}
      </GlassPanel>
      {review.suggestions.length > 0 && (
        <p className={`${SIZE.sectionTitle} shrink-0 px-1 text-sm leading-6 font-semibold`}>Nên ăn bổ sung</p>
      )}
      {review.suggestions.map((s, i) => (
        <GlassPanel key={i} className={`${SECTION} flex shrink-0 flex-col gap-2 ${stale ? 'opacity-60' : ''}`}>
          <div className="flex items-center gap-2">
            <Icon3D emoji={group(s.group)?.icon ?? '🥗'} className="h-6 w-6 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm leading-5 font-semibold">{s.food}</span>
              {group(s.group) && <span className="block truncate text-[11px] leading-4 text-white/50">{group(s.group)!.short}</span>}
            </span>
          </div>
          {s.reason && <p className="text-xs leading-4 text-white/75">{s.reason}</p>}
          {s.dishes.map((d) => {
            const has = known.has(nameKey(d.name))
            return (
              <div key={d.name} className="flex items-center gap-2 border-t border-white/10 pt-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-5">{d.name}</span>
                  {d.ingredients.length > 0 && <span className="block text-[11px] leading-4 text-white/50">{d.ingredients.join(', ')}</span>}
                </span>
                <button
                  type="button"
                  disabled={has || !!busy}
                  onClick={async () => {
                    setBusy(d.name)
                    await onAdd(d)
                    setBusy('')
                  }}
                  className={`h-9 w-20 shrink-0 border text-xs leading-4 font-semibold transition active:scale-95 ${
                    has ? 'border-white/15 text-white/40' : 'border-violet-200/50 bg-violet-500/40'
                  } ${busy === d.name ? 'opacity-60' : ''}`}
                >
                  {has ? 'Đã có' : busy === d.name ? '…' : '+ Kho'}
                </button>
              </div>
            )
          })}
        </GlassPanel>
      ))}
    </>
  )
}

function Bullets({ title, items, color, mark }: { title: string; items: string[]; color: string; mark: string }) {
  return (
    <div>
      <p className={`text-xs leading-4 font-semibold ${color}`}>{title}</p>
      {items.map((t, i) => (
        <p key={i} className="flex gap-2 text-sm leading-5">
          <span className={`${color} shrink-0`}>{mark}</span>
          <span className="min-w-0">{t}</span>
        </p>
      ))}
    </div>
  )
}

export function ReviewPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle right={<ChildPickerSkeleton />} />
      <GlassPanel className={WEEK_BAR}>
        <Skeleton className="h-10 w-10 rounded-xl" />
        <Skeleton className="mx-auto h-4 w-36 rounded-md" />
        <Skeleton className="h-10 w-10 rounded-xl" />
      </GlassPanel>
      <ScrollArea className="flex flex-col gap-3 !overflow-hidden">
        <GlassPanel className={`${SECTION} shrink-0`}>
          {Array.from({ length: GROUPS.length + 3 }, (_, i) => (
            <div key={i} className={`${TABLE_COLS} ${i === GROUPS.length + 1 ? 'mt-1 border-t border-white/20 pt-1' : ''} items-center`}>
              <span className={`${ROW_H} flex items-center`}>
                <Skeleton className="h-3 w-14 rounded-md" />
              </span>
              {Array.from({ length: 7 }, (_, j) => (
                <span key={j} className={`${ROW_H} flex items-center justify-center`}>
                  <Skeleton className="h-4 w-4" />
                </span>
              ))}
            </div>
          ))}
        </GlassPanel>
        <div className="grid shrink-0 grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className={`${SIZE.stat} shrink-0`} />
          ))}
        </div>
        <Skeleton className={`${SIZE.control} shrink-0`} />
      </ScrollArea>
      <FabSkeleton count={1} />
    </PageShell>
  )
}
