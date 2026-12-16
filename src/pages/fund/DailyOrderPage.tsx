import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { useDragReorder } from '../../components/useDragReorder'
import { useUnsavedChanges } from '../../components/UnsavedGuard'
import { Alert } from '../../components/ui/Alert'
import { FAB_SPACE, Fab, FabGroup, FabLink, FabSkeleton } from '../../components/ui/Fab'
import { GLASS_CLASS, GlassPanel } from '../../components/ui/GlassPanel'
import { Icon3D } from '../../components/ui/Icon3D'
import { LIST_CARD, LIST_CARDS_GAP, LIST_CARDS_SCROLL, LIST_DRAGGING } from '../../components/ui/listStyle'
import { MoneyField } from '../../components/ui/MoneyField'
import { Segmented, SegmentedSkeleton } from '../../components/ui/Segmented'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextField, TextFieldSkeleton } from '../../components/ui/TextField'
import { SIZE } from '../../components/ui/sizes'
import { BLOCK_3D, GLOSS_3D } from '../../components/ui/style3d'
import { formatMoney, fromDateInputValue, toDateInputValue } from '../../lib/format'
import { EmptyState, OrderRowSkeleton } from './components'
import { useFund } from './data/FundContext'
import {
  dailyOrderValid,
  dailyRunsOnDate,
  describeDailyOrder,
  executeDailyOrders,
  reorderDailyOrders,
  type DailyRunItem,
  type DailyRunStatus,
} from './data/dailyOrders'
import type { DailyOrder, DailyOrderType } from './data/types'

// Lệnh hằng ngày (dữ liệu RIÊNG của từng user trong gia đình):
// - Mở ra vào thẳng tab "Thực thi" để bấm chạy ngay; tab "Soạn lệnh" để thêm / sửa / kéo đổi thứ tự / xoá.
// - Khi thực thi: chọn ngày (mặc định hôm nay), sửa được số tiền cho lần chạy đó, KHÔNG sửa được ghi chú.
// - Export `useDailyRun` và `DailyRunList` để màn hình Nạp quỹ và Rút quỹ dùng lại cùng 1 giao diện chạy nhanh.

type Tab = 'run' | 'manage'

const TABS: { value: Tab; label: string }[] = [
  { value: 'run', label: 'Thực thi' },
  { value: 'manage', label: 'Soạn lệnh' },
]

const DAILY_STYLE: Record<DailyOrderType, { icon: string; badge: string; verb: string }> = {
  withdraw: { icon: '💸', badge: 'from-rose-400/60 to-rose-700/60', verb: 'Rút' },
  deposit: { icon: '💵', badge: 'from-emerald-400/60 to-emerald-700/60', verb: 'Nạp' },
}

const LIST_CLASS = `${GLASS_CLASS} !p-0 ${FAB_SPACE}`
const HANDLE = 'flex h-full w-10 shrink-0 cursor-grab touch-none items-center justify-center text-lg text-white/50 active:cursor-grabbing'
const SKELETON_ROWS = 5

// Trạng thái dùng chung cho việc chọn, sửa số tiền và thực thi danh sách lệnh hằng ngày (cả ở Lệnh hằng ngày và Nạp / Rút quỹ)
export function useDailyRun(orders: DailyOrder[], dateText: string) {
  const { actor, funds, transactions } = useFund()
  const runs = useMemo(() => dailyRunsOnDate(transactions, dateText, actor.uid), [transactions, dateText, actor.uid])

  // Lưu lựa chọn của user theo từng ngày; khi mới mở 1 ngày thì mặc định chọn sẵn các lệnh hợp lệ CHƯA chạy ngày đó
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [amounts, setAmounts] = useState<Record<string, number>>({})
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Đổi ngày -> đặt lại lựa chọn theo trạng thái đã chạy của ngày mới
  useEffect(() => {
    setOverrides({})
    setError('')
  }, [dateText])

  const isSelected = (o: DailyOrder) => {
    if (!dailyOrderValid(o, funds)) return false
    if (o.id in overrides) return overrides[o.id]
    return !runs.has(o.id)
  }

  const selectedItems: DailyRunItem[] = orders
    .filter(isSelected)
    .map((order) => ({ order, amount: amounts[order.id] ?? order.amount }))

  const withdrawTotal = selectedItems.filter((x) => x.order.type === 'withdraw').reduce((s, x) => s + x.amount, 0)
  const depositTotal = selectedItems.filter((x) => x.order.type === 'deposit').reduce((s, x) => s + x.amount, 0)
  const hasEditedAmount = selectedItems.some((x) => x.amount !== x.order.amount)

  function toggle(o: DailyOrder) {
    if (!dailyOrderValid(o, funds)) return
    setError('')
    setSuccess('')
    const next = !isSelected(o)
    setOverrides((prev) => ({ ...prev, [o.id]: next }))
  }

  function setAmount(id: string, value: number) {
    setError('')
    setSuccess('')
    setAmounts((prev) => ({ ...prev, [id]: value }))
  }

  function resetAmount(id: string) {
    setAmounts((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  async function execute(): Promise<string | null> {
    setError('')
    setSuccess('')
    if (!dateText) {
      setError('Vui lòng chọn ngày thực thi.')
      return null
    }
    if (selectedItems.length === 0) {
      setError('Vui lòng chọn ít nhất 1 lệnh để thực thi.')
      return null
    }
    const zero = selectedItems.find((x) => x.amount <= 0)
    if (zero) {
      setError(`Vui lòng nhập số tiền cho lệnh "${zero.order.note}".`)
      return null
    }

    setRunning(true)
    try {
      await executeDailyOrders(selectedItems, fromDateInputValue(dateText), funds, actor)
      const parts: string[] = []
      if (withdrawTotal > 0) parts.push(`rút ${formatMoney(withdrawTotal)}`)
      if (depositTotal > 0) parts.push(`nạp ${formatMoney(depositTotal)}`)
      const msg = `Đã thực thi ${selectedItems.length} lệnh (${parts.join(', ')}).`
      setSuccess(msg)
      // Bỏ chọn các lệnh vừa chạy và đặt lại số tiền sửa tạm về mặc định
      setOverrides((prev) => {
        const next = { ...prev }
        for (const item of selectedItems) next[item.order.id] = false
        return next
      })
      setAmounts((prev) => {
        const next = { ...prev }
        for (const item of selectedItems) delete next[item.order.id]
        return next
      })
      return msg
    } catch (err) {
      console.error(err)
      const text = err instanceof Error && !('code' in err) ? err.message : 'Thực thi thất bại. Vui lòng thử lại.'
      setError(text)
      return null
    } finally {
      setRunning(false)
    }
  }

  return {
    runs,
    isSelected,
    amounts,
    selectedItems,
    withdrawTotal,
    depositTotal,
    hasEditedAmount,
    running,
    error,
    success,
    setError,
    setSuccess,
    toggle,
    setAmount,
    resetAmount,
    execute,
  }
}

// Danh sách thẻ lệnh hằng ngày ở chế độ Thực thi: chạm tiêu đề để chọn / bỏ chọn, sửa số tiền ngay trong thẻ (ghi chú khoá cố định)
export function DailyRunList({
  orders,
  runs,
  isSelected,
  amounts,
  onToggle,
  onAmountChange,
  onAmountReset,
}: {
  orders: DailyOrder[]
  runs: Map<string, DailyRunStatus>
  isSelected: (o: DailyOrder) => boolean
  amounts: Record<string, number>
  onToggle: (o: DailyOrder) => void
  onAmountChange: (id: string, value: number) => void
  onAmountReset: (id: string) => void
}) {
  const { funds, showMoney } = useFund()
  const fundById = useMemo(() => new Map(funds.map((f) => [f.id, f])), [funds])
  const nameOf = (id: string) => fundById.get(id)?.name ?? 'Quỹ đã xoá'

  return (
    <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} ${FAB_SPACE}`}>
      {orders.map((o) => {
        const fund = fundById.get(o.fundId)
        const valid = !!fund
        const checked = isSelected(o)
        const run = runs.get(o.id)
        const style = DAILY_STYLE[o.type]
        const amount = amounts[o.id] ?? o.amount
        const edited = amount !== o.amount
        const insufficient = checked && valid && o.type === 'withdraw' && amount > fund.balance

        return (
          <div key={o.id} className={`${LIST_CARD} space-y-2.5 p-3 ${valid ? '' : 'opacity-60'}`}>
            <button
              type="button"
              role="checkbox"
              aria-checked={checked}
              disabled={!valid}
              onClick={() => onToggle(o)}
              className="flex w-full items-center gap-3 text-left transition active:opacity-80 disabled:cursor-not-allowed"
            >
              <CheckMark checked={checked} />
              <span className={`relative flex h-10 w-10 shrink-0 items-center justify-center bg-gradient-to-br ${BLOCK_3D} ${style.badge}`}>
                <span className={GLOSS_3D} />
                <Icon3D emoji={style.icon} className="h-6 w-6" />
              </span>
              <span className="min-w-0 flex-1">
                {/* Ghi chú giữ nguyên theo lệnh, không sửa được khi thực thi */}
                <span className="block truncate text-sm leading-5 font-semibold">{o.note}</span>
                <span className="block truncate text-xs leading-5 text-white/65">
                  {!valid ? (
                    <span className="text-rose-200">Quỹ đã bị xoá, hãy sửa lại lệnh</span>
                  ) : (
                    <>
                      {describeDailyOrder(o, nameOf)}
                      {run && (
                        <span className="text-emerald-200">
                          {' '}
                          · Đã chạy {run.count} lần ({run.lastTime})
                        </span>
                      )}
                    </>
                  )}
                </span>
              </span>
              {!checked && <span className="shrink-0 text-right text-sm font-bold text-white/80">{showMoney(o.amount)}</span>}
            </button>

            {checked && valid && (
              <div className="space-y-1 border-t border-white/10 pt-2">
                <MoneyField
                  id={`daily-amt-${o.id}`}
                  label={`Số tiền cho ${o.note}`}
                  hideLabel
                  placeholder="0"
                  value={amount}
                  onChange={(v) => onAmountChange(o.id, v)}
                />
                <div className="flex items-center justify-between gap-2 text-xs leading-5">
                  <span className={`truncate ${insufficient ? 'text-rose-200' : 'text-white/60'}`}>
                    Số dư {fund.name}: <span className="font-semibold text-white">{showMoney(fund.balance)}</span>
                  </span>
                  {edited && (
                    <button
                      type="button"
                      onClick={() => onAmountReset(o.id)}
                      className="shrink-0 text-xs font-medium text-sky-200 underline underline-offset-2 active:opacity-70"
                    >
                      Về mặc định ({formatMoney(o.amount)})
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
    </ScrollArea>
  )
}

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      className={`flex h-6 w-6 shrink-0 items-center justify-center border-2 transition ${
        checked ? 'border-emerald-300 bg-emerald-400' : 'border-white/50 bg-white/5'
      }`}
    >
      {checked && (
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#ffffff" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7" />
        </svg>
      )}
    </span>
  )
}

export function DailyOrderPage() {
  const { loading, funds, dailyOrders } = useFund()
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'manage' ? 'manage' : 'run'
  const [dateText, setDateText] = useState(() => toDateInputValue(new Date()))

  const setTab = (next: Tab) => {
    setParams(next === 'manage' ? { tab: 'manage' } : {}, { replace: true })
  }

  if (loading) return <DailyOrderPageSkeleton />

  return (
    <PageShell>
      <AppHeader title="Lệnh hằng ngày" subtitle="Dữ liệu riêng của bạn" backTo="/fund" />
      {tab === 'run' ? (
        <RunTab tab={tab} onTabChange={setTab} dateText={dateText} onDateChange={setDateText} orders={dailyOrders} />
      ) : (
        <ManageTab tab={tab} onTabChange={setTab} orders={dailyOrders} hasFunds={funds.length > 0} />
      )}
    </PageShell>
  )
}

function RunTab({
  tab,
  onTabChange,
  dateText,
  onDateChange,
  orders,
}: {
  tab: Tab
  onTabChange: (t: Tab) => void
  dateText: string
  onDateChange: (d: string) => void
  orders: DailyOrder[]
}) {
  const run = useDailyRun(orders, dateText)
  // Chỉ cảnh báo rời trang nếu người dùng đã tự sửa số tiền mà chưa bấm thực thi
  useUnsavedChanges(run.hasEditedAmount && !run.running, () => void run.execute())

  const summaryParts: string[] = []
  if (run.withdrawTotal > 0) summaryParts.push(`Rút ${formatMoney(run.withdrawTotal)}`)
  if (run.depositTotal > 0) summaryParts.push(`Nạp ${formatMoney(run.depositTotal)}`)

  return (
    <>
      <GlassPanel className="space-y-3 !p-3">
        <Segmented options={TABS} value={tab} onChange={onTabChange} />
        <TextField id="daily-date" label="Ngày thực thi" type="date" value={dateText} onChange={(e) => onDateChange(e.target.value)} />
        <p className="truncate text-xs leading-5 text-white/65">
          {orders.length === 0
            ? 'Chưa có lệnh hằng ngày nào'
            : run.selectedItems.length > 0
              ? `Đã chọn ${run.selectedItems.length}/${orders.length} lệnh · ${summaryParts.join(' · ')}`
              : 'Chưa chọn lệnh nào — chạm vào lệnh để chọn chạy'}
        </p>
      </GlassPanel>

      {run.error && <Alert type="error">{run.error}</Alert>}
      {run.success && <Alert type="success">{run.success}</Alert>}

      {orders.length === 0 ? (
        <EmptyState
          icon="🔁"
          text="Chưa có lệnh hằng ngày nào. Bấm dấu cộng để soạn sẵn các khoản rút / nạp hay dùng mỗi ngày như tiền gửi xe, tiền cơm."
        />
      ) : (
        <DailyRunList
          orders={orders}
          runs={run.runs}
          isSelected={run.isSelected}
          amounts={run.amounts}
          onToggle={run.toggle}
          onAmountChange={run.setAmount}
          onAmountReset={run.resetAmount}
        />
      )}

      <FabGroup>
        <FabLink to="/fund/daily/new" icon="add" label="Tạo lệnh hằng ngày" variant={run.selectedItems.length > 0 ? 'secondary' : 'primary'} />
        {run.selectedItems.length > 0 && (
          <Fab
            icon="save"
            label={`Thực thi ${run.selectedItems.length} lệnh`}
            loading={run.running}
            dirty={run.hasEditedAmount}
            onClick={() => void run.execute()}
          />
        )}
      </FabGroup>
    </>
  )
}

function ManageTab({
  tab,
  onTabChange,
  orders,
  hasFunds,
}: {
  tab: Tab
  onTabChange: (t: Tab) => void
  orders: DailyOrder[]
  hasFunds: boolean
}) {
  const { actor, funds, showMoney } = useFund()
  const [local, setLocal] = useState<DailyOrder[] | null>(null)
  const [error, setError] = useState('')

  const key = orders.map((o) => o.id).join()
  useEffect(() => setLocal(null), [key])

  const list = local ?? orders
  const reorder = useDragReorder(list, (next) => {
    setError('')
    setLocal(next.map((o, i) => ({ ...o, position: i + 1 })))
    reorderDailyOrders(
      actor.uid,
      next.map((o) => o.id),
    ).catch((err) => {
      console.error(err)
      setLocal(null)
      setError('Lưu thứ tự thất bại. Vui lòng thử lại.')
    })
  })

  const nameOf = (id: string) => funds.find((f) => f.id === id)?.name ?? 'Quỹ đã xoá'

  return (
    <>
      <GlassPanel className="space-y-2 !p-3">
        <Segmented options={TABS} value={tab} onChange={onTabChange} />
        <p className="truncate text-xs leading-5 text-white/60">Chạm lệnh để sửa hoặc kéo ≡ bên trái để đổi thứ tự</p>
      </GlassPanel>

      {error && <Alert type="error">{error}</Alert>}

      {list.length === 0 ? (
        <EmptyState
          icon="🔁"
          text={
            hasFunds
              ? 'Chưa có lệnh hằng ngày nào. Bấm dấu cộng để tạo lệnh rút / nạp dùng mỗi ngày.'
              : 'Bạn cần tạo nhóm quỹ trước khi tạo lệnh hằng ngày.'
          }
          action={hasFunds ? undefined : { to: '/fund/groups/new', label: '+ Tạo nhóm quỹ' }}
        />
      ) : (
        <ScrollArea className={LIST_CLASS}>
          <div ref={reorder.listRef} className="divide-y divide-white/10" data-no-swipe>
            {list.map((o, i) => {
              const dragging = reorder.isDragging(i)
              const valid = dailyOrderValid(o, funds)
              const style = DAILY_STYLE[o.type]
              return (
                <div
                  key={o.id}
                  className={`${SIZE.row} relative flex items-center ${dragging ? LIST_DRAGGING : 'transition-transform duration-150'}`}
                  style={{ transform: `translateY(${reorder.offsetOf(i)}px)` }}
                >
                  <button type="button" aria-label={`Kéo để đổi thứ tự lệnh số ${i + 1}`} className={HANDLE} {...reorder.handleProps(i)}>
                    ≡
                  </button>
                  <Link to={`/fund/daily/${o.id}?from=manage`} className="flex h-full min-w-0 flex-1 items-center gap-3 pr-4 transition hover:bg-white/5">
                    <span className="w-6 shrink-0 text-center text-sm font-bold text-white/70 tabular-nums">{reorder.displayIndex(i)}</span>
                    <span className={`relative flex h-10 w-10 shrink-0 items-center justify-center bg-gradient-to-br ${BLOCK_3D} ${style.badge}`}>
                      <span className={GLOSS_3D} />
                      <Icon3D emoji={style.icon} className="h-6 w-6" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm leading-5 font-semibold">{o.note}</span>
                      <span className="block truncate text-xs leading-5 text-white/60">
                        {valid ? describeDailyOrder(o, nameOf) : <span className="text-rose-200">Quỹ đã bị xoá, hãy sửa lại lệnh</span>}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-sm font-bold">{showMoney(o.amount)}</span>
                  </Link>
                </div>
              )
            })}
          </div>
        </ScrollArea>
      )}

      {hasFunds && (
        <FabGroup>
          <FabLink to="/fund/daily/new?from=manage" icon="add" label="Tạo lệnh hằng ngày" />
        </FabGroup>
      )}
    </>
  )
}

export function DailyOrderPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton />
      <GlassPanel className="space-y-3 !p-3">
        <SegmentedSkeleton count={2} />
        <TextFieldSkeleton />
        <Skeleton className="h-4 w-48" />
      </GlassPanel>
      <ScrollArea className={`${LIST_CLASS} !overflow-hidden`}>
        <div className="divide-y divide-white/10">
          {Array.from({ length: SKELETON_ROWS }, (_, i) => (
            <OrderRowSkeleton key={i} />
          ))}
        </div>
      </ScrollArea>
      <FabSkeleton count={2} />
    </PageShell>
  )
}
