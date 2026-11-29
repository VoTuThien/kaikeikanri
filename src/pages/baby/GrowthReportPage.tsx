import { useState } from 'react'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { GLASS_CLASS, GlassPanel } from '../../components/ui/GlassPanel'
import { Icon3D } from '../../components/ui/Icon3D'
import { Segmented, SegmentedSkeleton } from '../../components/ui/Segmented'
import { Skeleton } from '../../components/ui/Skeleton'
import { SIZE } from '../../components/ui/sizes'
import { formatMoney, formatMoneyCompact } from '../../lib/format'
import { ChildPicker, ChildPickerSkeleton } from './components'
import { useBaby } from './data/BabyContext'
import { ageAtDate, dateOf, formatMeasure, useChildGrowth, type GrowthRecord } from './data/growth'
import { growthMonths, STALL, type GrowthMonth } from './data/growthReport'
import type { Child } from './data/types'
import { MAX_STANDARD_MONTH, STATUS_COLOR, STATUS_TEXT, standardAt, standardOf, statusOf, type Measure, type StandardStatus } from './data/whoStandards'
import { GrowthChart, HEIGHT_COLOR, WEIGHT_COLOR } from './GrowthChart'
import { StandardChart, type StandardPoint } from './StandardChart'

// Báo cáo phát triển (/baby/growth/report, FAB tờ giấy ở màn hình Phát triển), của CON ĐANG CHỌN:
// - Tổng tiền tiêm vắc xin + số mũi
// - Biểu đồ (chọn bằng `Segmented` [Tốc độ] [Chiều cao] [Cân nặng]):
//   · Tốc độ: tốc độ tăng chiều cao + cân nặng mỗi tháng (chung 1 biểu đồ, 2 trục) → nhìn ra tháng lớn nhanh / chững lại
//   · Chiều cao / Cân nặng: số đo của con SO VỚI CHUẨN WHO theo tháng tuổi (dải đạt chuẩn −2SD … +2SD + đường trung bình)
//     → con đang vượt chuẩn / đạt / chưa đạt. Trên biểu đồ (giống mẫu người dùng gửi): số đo mới nhất (số to) + ngày đo + nhãn mức,
//     thanh 3 mức [dưới chuẩn ≤ giới hạn dưới] [Đạt chuẩn] [vượt chuẩn ≥ giới hạn trên] có mũi tên chỉ mức của con
// - Bảng từng tháng (mới nhất trước): số đo + mức tăng, đánh dấu "Chững lại"

const CHART_H = 'h-52'
const STD_CHART_H = 'h-40' // biểu đồ chuẩn thấp hơn để chừa chỗ cho khối số đo mới nhất
const STAT = `${SIZE.stat} flex flex-col justify-center rounded-2xl border border-white/20 bg-white/10 px-3 shadow-lg shadow-black/20 backdrop-blur-xl`
const ROW = 'flex h-14 items-center gap-3 px-4'

type ChartTab = 'speed' | Measure
const TABS: { value: ChartTab; label: string }[] = [
  { value: 'speed', label: 'Tốc độ' },
  { value: 'height', label: 'Chiều cao' },
  { value: 'weight', label: 'Cân nặng' },
]
const DAY_MS = 86_400_000
const MONTH_DAYS = 30.4375

// Các lần đo 1 chỉ số của con theo tháng tuổi (bỏ lần đo trước ngày sinh / sau 60 tháng tuổi — ngoài bảng chuẩn)
function standardPoints(records: GrowthRecord[], child: Child, measure: Measure): StandardPoint[] {
  const birth = dateOf(child.birthDate).getTime()
  return records
    .filter((r) => r[measure] !== null)
    .map((r) => ({
      month: (dateOf(r.date).getTime() - birth) / DAY_MS / MONTH_DAYS,
      value: r[measure] as number,
      age: ageAtDate(child.birthDate, r.date),
      date: r.date,
    }))
    .filter((p) => p.month >= 0 && p.month <= MAX_STANDARD_MONTH)
    .sort((a, b) => a.month - b.month)
}

const rate = (v: number | null) => (v === null ? '' : ` (${v > 0 ? '+' : ''}${formatMeasure(Math.round(v * 100) / 100)})`)

export function GrowthReportPage() {
  const { loading, child } = useBaby()
  const records = useChildGrowth()
  const [tab, setTab] = useState<ChartTab>('speed')
  if (loading || !records) return <GrowthReportPageSkeleton />

  const shots = records.reduce((s, r) => s + r.vaccines.length, 0)
  const cost = records.reduce((s, r) => s + r.vaccines.reduce((x, v) => x + v.price, 0), 0)
  const months = growthMonths(records)
  const withRate = months.filter((m) => m.heightRate !== null || m.weightRate !== null)
  const stalls = withRate.filter((m) => m.heightStall || m.weightStall).length

  const measure = tab === 'speed' ? null : tab
  const points = child?.birthDate && measure ? standardPoints(records, child, measure) : []
  const lastPoint = points[points.length - 1]
  const lastStd = lastPoint && measure ? standardAt(standardOf(measure, child?.gender ?? ''), lastPoint.month) : null

  return (
    <PageShell>
      <AppHeader
        title="Báo cáo"
        subtitle={child ? `${months.length} tháng có đo${stalls ? ` · ${stalls} tháng chững lại` : ''}` : 'Chưa có con nào'}
        backTo="/baby/growth"
        right={child ? <ChildPicker /> : undefined}
      />

      <div className="grid grid-cols-2 gap-3">
        <div className={STAT}>
          <span className="truncate text-xs leading-4 text-white/60">Tổng tiền vắc xin</span>
          <span className="truncate text-base leading-6 font-bold text-fuchsia-200" title={formatMoney(cost)}>
            {formatMoneyCompact(cost)}
          </span>
        </div>
        <div className={STAT}>
          <span className="truncate text-xs leading-4 text-white/60">Số mũi đã tiêm</span>
          <span className="truncate text-base leading-6 font-bold">{shots} mũi</span>
        </div>
      </div>

      <GlassPanel className="space-y-2 !p-3">
        <Segmented options={TABS} value={tab} onChange={setTab} />
        {/* Chú thích (1 dòng, cao cố định) */}
        <div className="flex h-4 items-center gap-x-3 overflow-hidden text-xs leading-4 whitespace-nowrap text-white/75">
          {!measure ? (
            <>
              <Legend color={HEIGHT_COLOR} label="Cao · cm/tháng" />
              <Legend color={WEIGHT_COLOR} label="Nặng · kg/tháng" />
              <OutsideDot label="Chững lại" />
            </>
          ) : (
            <>
              {(['normal', 'below', 'above'] as const).map((st) => (
                <StatusDot key={st} color={STATUS_COLOR[st]} label={STATUS_TEXT[measure][st]} />
              ))}
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-3 bg-cyan-300/30" />
                Chuẩn WHO
              </span>
            </>
          )}
        </div>
        {!measure ? (
          withRate.length === 0 ? (
            <ChartEmpty text="Cần số đo của ít nhất 2 tháng khác nhau để vẽ tốc độ tăng trưởng." />
          ) : (
            <GrowthChart months={withRate} height={CHART_H} />
          )
        ) : !child?.birthDate ? (
          <ChartEmpty text="Cần nhập ngày sinh của con để so với chuẩn theo tuổi." />
        ) : points.length === 0 ? (
          <ChartEmpty text={`Chưa có lần đo ${measure === 'height' ? 'chiều cao' : 'cân nặng'} nào trong 0–60 tháng tuổi.`} />
        ) : (
          <>
            {lastPoint && lastStd && <LatestSummary measure={measure} point={lastPoint} low={lastStd.low} high={lastStd.high} />}
            <StandardChart key={measure} measure={measure} gender={child.gender} points={points} unit={measure === 'height' ? 'cm' : 'kg'} height={STD_CHART_H} />
          </>
        )}
        {!measure && (
          <p className="h-4 truncate text-center text-[11px] leading-4 text-white/60">
            Chững lại = tăng ≤ {formatMeasure(STALL.height)} cm hoặc ≤ {formatMeasure(STALL.weight)} kg trong 1 tháng
          </p>
        )}
      </GlassPanel>

      <ScrollArea className={`${GLASS_CLASS} !p-0`}>
        {months.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6 text-center text-sm leading-5 text-white/70">Chưa có lần đo chiều cao / cân nặng nào.</div>
        ) : (
          <div className="divide-y divide-white/10">
            {[...months].reverse().map((m) => (
              <MonthRow key={m.key} m={m} />
            ))}
          </div>
        )}
      </ScrollArea>
    </PageShell>
  )
}

function ChartEmpty({ text }: { text: string }) {
  return (
    <div className={`${CHART_H} flex flex-col items-center justify-center gap-2 px-4 text-center`}>
      <Icon3D emoji="📏" className="h-10 w-10" />
      <span className="text-sm leading-5 text-white/70">{text}</span>
    </div>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-0.5 w-4" style={{ background: color }} />
      {label}
    </span>
  )
}

function OutsideDot({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span data-round className="h-2.5 w-2.5 rounded-full border-2 border-amber-300" />
      {label}
    </span>
  )
}

function StatusDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span data-round className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      {label}
    </span>
  )
}

const round1 = (v: number) => formatMeasure(Math.round(v * 10) / 10)
const ddmmyyyy = (d: string) => d.split('-').reverse().join('/')

// Khối số đo mới nhất (giống mẫu): [số to + đơn vị] [Đo ngày …] [nhãn mức] + thanh 3 mức có mũi tên chỉ mức của con
function LatestSummary({ measure, point, low, high }: { measure: Measure; point: StandardPoint; low: number; high: number }) {
  const status = statusOf(point.value, { low, high })
  const unit = measure === 'height' ? 'cm' : 'kg'
  const levels: { st: StandardStatus; text: string }[] = [
    { st: 'below', text: `${STATUS_TEXT[measure].below} < ${round1(low)}` },
    { st: 'normal', text: `${STATUS_TEXT[measure].normal} ${round1(low)} – ${round1(high)}` },
    { st: 'above', text: `${STATUS_TEXT[measure].above} > ${round1(high)}` },
  ]
  return (
    <div className="space-y-1.5">
      <div className="flex h-9 items-center gap-2">
        <span className="text-3xl leading-9 font-bold tabular-nums">{formatMeasure(point.value)}</span>
        <span className="self-end pb-1 text-sm text-white/70">{unit}</span>
        <span className="min-w-0 flex-1 truncate text-right text-[11px] leading-4 text-white/60">Đo ngày {ddmmyyyy(point.date)}</span>
        <span className="shrink-0 px-2 text-xs leading-6 font-semibold" style={{ background: `${STATUS_COLOR[status]}33`, color: STATUS_COLOR[status] }}>
          {status === 'normal' ? '✓' : '!'} {STATUS_TEXT[measure][status]}
        </span>
      </div>
      {/* Thanh 3 mức: mức của con tô màu + mũi tên ▼ ở trên */}
      <div className="grid grid-cols-3 gap-1.5">
        {levels.map(({ st, text }) => (
          <div key={st} className="min-w-0">
            <div className="flex h-2 justify-center text-[8px] leading-2" style={{ color: STATUS_COLOR[st] }}>
              {st === status ? '▼' : ''}
            </div>
            <div className="h-1.5" style={{ background: st === status ? STATUS_COLOR[st] : 'rgb(255 255 255 / 0.15)' }} />
            <div className={`mt-0.5 truncate text-center text-[10px] leading-4 ${st === status ? 'font-semibold text-white' : 'text-white/60'}`}>{text}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function MonthRow({ m }: { m: GrowthMonth }) {
  const stall = m.heightStall || m.weightStall
  return (
    <div className={ROW}>
      <span className="w-24 shrink-0 text-sm leading-5 font-semibold">{m.label}</span>
      <span className="min-w-0 flex-1 text-xs leading-5">
        <span className="block truncate">
          <span className="text-white/60">Cao </span>
          {m.height === null ? '—' : `${formatMeasure(m.height)} cm`}
          <span className={m.heightStall ? 'text-amber-200' : 'text-white/60'}>{rate(m.heightRate)}</span>
        </span>
        <span className="block truncate">
          <span className="text-white/60">Nặng </span>
          {m.weight === null ? '—' : `${formatMeasure(m.weight)} kg`}
          <span className={m.weightStall ? 'text-amber-200' : 'text-white/60'}>{rate(m.weightRate)}</span>
        </span>
      </span>
      {stall && <span className="shrink-0 bg-amber-300/20 px-1.5 text-[11px] leading-5 font-semibold text-amber-200">Chững lại</span>}
    </div>
  )
}

export function GrowthReportPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle right={<ChildPickerSkeleton />} />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className={`${SIZE.stat} rounded-2xl`} />
        <Skeleton className={`${SIZE.stat} rounded-2xl`} />
      </div>
      <GlassPanel className="space-y-2 !p-3">
        <SegmentedSkeleton count={TABS.length} />
        <Skeleton className="h-4 w-56 rounded-md" />
        <Skeleton className={`${CHART_H} w-full`} />
        <Skeleton className="mx-auto h-4 w-64 rounded-md" />
      </GlassPanel>
      <ScrollArea className={`${GLASS_CLASS} !overflow-hidden !p-0`}>
        <div className="divide-y divide-white/10">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className={ROW}>
              <Skeleton className="h-4 w-20 rounded-md" />
              <div className="flex-1 space-y-1">
                <Skeleton className="h-3 w-28 rounded-md" />
                <Skeleton className="h-3 w-24 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </ScrollArea>
    </PageShell>
  )
}
