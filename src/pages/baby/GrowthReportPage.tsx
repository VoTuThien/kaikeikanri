import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { GLASS_CLASS, GlassPanel } from '../../components/ui/GlassPanel'
import { Icon3D } from '../../components/ui/Icon3D'
import { Skeleton } from '../../components/ui/Skeleton'
import { SIZE } from '../../components/ui/sizes'
import { formatMoney, formatMoneyCompact } from '../../lib/format'
import { ChildPicker, ChildPickerSkeleton } from './components'
import { useBaby } from './data/BabyContext'
import { formatMeasure, useChildGrowth } from './data/growth'
import { growthMonths, STALL, type GrowthMonth } from './data/growthReport'
import { GrowthChart, HEIGHT_COLOR, WEIGHT_COLOR } from './GrowthChart'

// Báo cáo phát triển (/baby/growth/report, FAB tờ giấy ở màn hình Phát triển), của CON ĐANG CHỌN:
// - Tổng tiền tiêm vắc xin + số mũi
// - Biểu đồ đường tốc độ tăng chiều cao + cân nặng mỗi tháng (chung 1 biểu đồ, 2 trục) → nhìn ra tháng lớn nhanh / chững lại
// - Bảng từng tháng (mới nhất trước): số đo + mức tăng, đánh dấu "Chững lại"

const CHART_H = 'h-52'
const STAT = `${SIZE.stat} flex flex-col justify-center rounded-2xl border border-white/20 bg-white/10 px-3 shadow-lg shadow-black/20 backdrop-blur-xl`
const ROW = 'flex h-14 items-center gap-3 px-4'

const rate = (v: number | null) => (v === null ? '' : ` (${v > 0 ? '+' : ''}${formatMeasure(Math.round(v * 100) / 100)})`)

export function GrowthReportPage() {
  const { loading, child } = useBaby()
  const records = useChildGrowth()
  if (loading || !records) return <GrowthReportPageSkeleton />

  const shots = records.reduce((s, r) => s + r.vaccines.length, 0)
  const cost = records.reduce((s, r) => s + r.vaccines.reduce((x, v) => x + v.price, 0), 0)
  const months = growthMonths(records)
  const withRate = months.filter((m) => m.heightRate !== null || m.weightRate !== null)
  const stalls = withRate.filter((m) => m.heightStall || m.weightStall).length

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
        {/* Chú thích: màu đường = màu số trên trục cùng phía */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-4 text-white/75">
          <Legend color={HEIGHT_COLOR} label="Cao · cm/tháng" />
          <Legend color={WEIGHT_COLOR} label="Nặng · kg/tháng" />
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-amber-300" />
            Chững lại
          </span>
        </div>
        {withRate.length === 0 ? (
          <div className={`${CHART_H} flex flex-col items-center justify-center gap-2 text-center`}>
            <Icon3D emoji="📏" className="h-10 w-10" />
            <span className="text-sm leading-5 text-white/70">Cần số đo của ít nhất 2 tháng khác nhau để vẽ tốc độ tăng trưởng.</span>
          </div>
        ) : (
          <GrowthChart months={withRate} height={CHART_H} />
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
      <p className="text-center text-[11px] leading-4 text-white/50">
        Chững lại = tăng ≤ {formatMeasure(STALL.height)} cm hoặc ≤ {formatMeasure(STALL.weight)} kg trong 1 tháng
      </p>
    </PageShell>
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
        <Skeleton className="h-4 w-56 rounded-md" />
        <Skeleton className={`${CHART_H} w-full`} />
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
      <Skeleton className="mx-auto h-4 w-64 rounded-md" />
    </PageShell>
  )
}
