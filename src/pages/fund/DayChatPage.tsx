import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { Avatar } from '../../components/Avatar'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { GLASS_CLASS, GlassPanel } from '../../components/ui/GlassPanel'
import { Icon3D } from '../../components/ui/Icon3D'
import { Skeleton } from '../../components/ui/Skeleton'
import { SIZE } from '../../components/ui/sizes'
import { formatMoney, formatMoneyCompact, toDateInputValue } from '../../lib/format'
import { lockedBySummary } from './data/api'
import { useFund, useFundRuns } from './data/FundContext'
import { monthId } from './data/orders'
import type { FundTransaction, TxType } from './data/types'
import { ReceiptItemsPopup } from './ReceiptItems'
import { TxDetailPopup } from './TxDetail'

// Chi tiêu theo ngày (/fund/history/day?date=YYYY-MM-DD, FAB lịch ở màn hình Tra cứu): các giao dịch của 1 ngày hiện như ĐOẠN CHAT.
// - Mỗi giao dịch = 1 tin nhắn: [avatar người thực hiện] [ghi chú]: số tiền (giờ + quỹ ở dòng nhỏ). Của mình nằm bên PHẢI, người khác bên TRÁI;
//   nhiều tin liền nhau của cùng 1 người thì chỉ hiện tên ở tin đầu, avatar ở tin cuối (như app chat). Lãi tự động = "Tự động".
// - Chuyển quỹ chỉ hiện 1 tin (chuyển đi "A → B"), bỏ giao dịch nhận về cho khỏi trùng. Giao dịch đã xoá: bong bóng xám, số tiền gạch ngang.
// - Chạm tin nhắn → khung chi tiết giao dịch (`TxDetailPopup`, như Tra cứu).
// - Đổi ngày: ‹ › hoặc chạm ngày ở giữa để mở bảng chọn ngày gốc (ô <input type="date"> trong suốt phủ lên, như `ImagePicker`); mở ngày khác thì cuộn xuống tin cuối.

const STYLE: Record<TxType, { sign: string; amount: string }> = {
  deposit: { sign: '+', amount: 'text-emerald-200' },
  withdraw: { sign: '−', amount: 'text-rose-200' },
  interest: { sign: '+', amount: 'text-amber-200' },
  transfer_out: { sign: '', amount: 'text-sky-200' },
  transfer_in: { sign: '+', amount: 'text-sky-200' },
}
const TYPE_TEXT: Record<TxType, string> = { deposit: 'Nạp', withdraw: 'Rút', interest: 'Tiền lãi', transfer_out: 'Chuyển quỹ', transfer_in: 'Nhận chuyển' }

const BAR = `${SIZE.infoBar} grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-3 !px-3 !py-0`
const BAR_BUTTON = 'h-10 w-10 rounded-xl border border-white/25 bg-white/10 text-xl transition active:scale-95 disabled:opacity-30'
const AVATAR = 'h-8 w-8 text-[11px]'

// "YYYY-MM-DD" (theo giờ máy) -> Date 0 giờ
function parseDay(v: string | null): Date {
  const [y, m, d] = (v ?? '').split('-').map(Number)
  const day = y && m && d ? new Date(y, m - 1, d) : new Date()
  day.setHours(0, 0, 0, 0)
  return day
}
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const time = (d: Date) => d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })

function dayLabel(day: Date) {
  const today = parseDay(null)
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000)
  const date = day.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
  return diff === 0 ? `Hôm nay · ${date}` : diff === -1 ? `Hôm qua · ${date}` : date
}

export function DayChatPage() {
  const { loading } = useFund()
  if (loading) return <DayChatPageSkeleton />
  return <DayChat />
}

function DayChat() {
  const { actor, funds, transactions } = useFund()
  const [params, setParams] = useSearchParams()
  const day = parseDay(params.get('date'))
  const today = parseDay(null)
  const [detailOf, setDetailOf] = useState<FundTransaction | null>(null)
  const [receiptOf, setReceiptOf] = useState<FundTransaction | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const runs = useFundRuns()
  const locked = (t: FundTransaction) => !runs || lockedBySummary(t, runs.get(monthId(t.date))?.summarizedAt ?? null)
  const fundById = new Map(funds.map((f) => [f.id, f]))
  const nameOf = (id: string) => fundById.get(id)?.name ?? 'Quỹ đã xoá'

  // Giao dịch của ngày, cũ → mới như đoạn chat; chuyển quỹ chỉ giữ chiều chuyển đi
  const msgs = transactions.filter((t) => sameDay(t.date, day) && t.type !== 'transfer_in').sort((a, b) => a.date.getTime() - b.date.getTime())
  const live = msgs.filter((t) => !t.deleted)
  const spent = live.filter((t) => t.type === 'withdraw').reduce((s, t) => s + t.amount, 0)
  const added = live.filter((t) => t.type === 'deposit' || t.type === 'interest').reduce((s, t) => s + t.amount, 0)

  // Đổi ngày: cuộn xuống tin mới nhất (như mở 1 đoạn chat)
  const dayKey = toDateInputValue(day)
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [dayKey])

  const go = (d: Date) => setParams({ date: toDateInputValue(d) }, { replace: true })
  const shift = (n: number) => go(new Date(day.getFullYear(), day.getMonth(), day.getDate() + n))

  const subtitle = msgs.length
    ? `${live.length} giao dịch · Rút ${formatMoneyCompact(spent)}${added ? ` · Nạp ${formatMoneyCompact(added)}` : ''}`
    : 'Không có giao dịch'

  return (
    <PageShell>
      <AppHeader title="Chi tiêu theo ngày" subtitle={subtitle} backTo="/fund/history" />

      <GlassPanel className={BAR}>
        <button type="button" aria-label="Ngày trước" className={BAR_BUTTON} onClick={() => shift(-1)}>
          ‹
        </button>
        {/* Chạm để mở bảng chọn ngày gốc: ô chọn ngày trong suốt phủ lên chữ */}
        <div className="relative min-w-0 text-center">
          <span className="block truncate text-sm leading-5 font-semibold">{dayLabel(day)}</span>
          <span className="block text-[11px] leading-4 text-white/50">Chạm để chọn ngày</span>
          <input
            type="date"
            aria-label="Chọn ngày"
            value={dayKey}
            max={toDateInputValue(today)}
            onChange={(e) => e.target.value && go(parseDay(e.target.value))}
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
          />
        </div>
        <button type="button" aria-label="Ngày sau" className={BAR_BUTTON} disabled={day >= today} onClick={() => shift(1)}>
          ›
        </button>
      </GlassPanel>

      <ScrollArea ref={listRef} className={`${GLASS_CLASS} !px-3 !py-3`}>
        {msgs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Icon3D emoji="💬" className="h-12 w-12" />
            <span className="text-sm leading-5 text-white/70">Ngày này chưa có giao dịch nào.</span>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {msgs.map((t, i) => {
              const who = t.createdBy || (t.type === 'interest' ? '__auto' : t.createdByName)
              const prevWho = i > 0 ? msgs[i - 1].createdBy || (msgs[i - 1].type === 'interest' ? '__auto' : msgs[i - 1].createdByName) : null
              const nextWho = i < msgs.length - 1 ? msgs[i + 1].createdBy || (msgs[i + 1].type === 'interest' ? '__auto' : msgs[i + 1].createdByName) : null
              return (
                <Bubble
                  key={t.id}
                  tx={t}
                  mine={!!actor.uid && t.createdBy === actor.uid}
                  firstOfRun={who !== prevWho}
                  lastOfRun={who !== nextWho}
                  fundText={t.type === 'transfer_out' ? `${nameOf(t.fundId)} → ${nameOf(t.peerFundId ?? '')}` : nameOf(t.fundId)}
                  onOpen={() => setDetailOf(t)}
                />
              )
            })}
          </div>
        )}
      </ScrollArea>

      {detailOf && (
        <TxDetailPopup
          tx={detailOf}
          nameOf={nameOf}
          locked={!detailOf.deleted && detailOf.type !== 'interest' && locked(detailOf)}
          onShowReceipt={
            detailOf.items.length > 0
              ? () => {
                  setReceiptOf(detailOf)
                  setDetailOf(null)
                }
              : undefined
          }
          onClose={() => setDetailOf(null)}
        />
      )}
      {receiptOf && (
        <ReceiptItemsPopup
          title={receiptOf.note || 'Hoá đơn'}
          subtitle={`${nameOf(receiptOf.fundId)}${receiptOf.createdByName ? ` · ${receiptOf.createdByName}` : ''}`}
          items={receiptOf.items}
          paid={receiptOf.amount}
          onClose={() => setReceiptOf(null)}
        />
      )}
    </PageShell>
  )
}

// 1 tin nhắn: avatar (chỉ ở tin cuối của 1 lượt, giữ chỗ ở các tin khác cho thẳng hàng) + bong bóng [ghi chú]: số tiền
function Bubble({
  tx,
  mine,
  firstOfRun,
  lastOfRun,
  fundText,
  onOpen,
}: {
  tx: FundTransaction
  mine: boolean
  firstOfRun: boolean
  lastOfRun: boolean
  fundText: string
  onOpen: () => void
}) {
  const style = STYLE[tx.type]
  const auto = !tx.createdBy && tx.type === 'interest'
  const name = auto ? 'Tự động' : tx.createdByName || 'Không rõ'
  const avatar = auto ? (
    <span data-round className={`${AVATAR} flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-300/70 to-amber-600/70`}>
      <Icon3D emoji="📈" className="h-5 w-5" />
    </span>
  ) : (
    <Avatar uid={tx.createdBy || tx.createdByName} name={name} size={AVATAR} />
  )
  // Bong bóng: của mình tím (bên phải), người khác kính trắng (bên trái), đã xoá xám
  const bubble = tx.deleted ? 'bg-slate-600/60' : mine ? 'bg-gradient-to-br from-fuchsia-500/55 to-indigo-500/55' : 'bg-white/12'
  return (
    <div className={`flex items-end gap-2 ${mine ? 'flex-row-reverse' : ''} ${firstOfRun ? 'mt-2' : ''}`}>
      <span className="w-8 shrink-0">{lastOfRun && avatar}</span>
      <div className={`flex max-w-[78%] min-w-0 flex-col ${mine ? 'items-end' : 'items-start'}`}>
        {firstOfRun && !mine && <span className="mb-0.5 px-1 text-[11px] leading-4 text-white/60">{name}</span>}
        <button
          type="button"
          onClick={onOpen}
          className={`${bubble} max-w-full border border-white/15 px-3 py-1.5 text-left shadow-md shadow-black/20 backdrop-blur-xl transition active:scale-[0.98] ${
            tx.deleted ? 'opacity-70' : ''
          }`}
        >
          <span className="block text-sm leading-5 break-words">
            {tx.note || TYPE_TEXT[tx.type]}:{' '}
            <span className={`font-bold whitespace-nowrap tabular-nums ${tx.deleted ? 'text-white/70 line-through' : style.amount}`}>
              {style.sign}
              {formatMoney(tx.amount)}
            </span>
          </span>
          <span className={`block text-[11px] leading-4 text-white/55 ${mine ? 'text-right' : ''}`}>
            {tx.deleted ? 'Đã xoá · ' : ''}
            {fundText} · {time(tx.date)}
            {tx.items.length > 0 ? ` · 🧾 ${tx.items.length} sản phẩm` : ''}
          </span>
        </button>
      </div>
    </div>
  )
}

export function DayChatPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle />
      <GlassPanel className={BAR}>
        <Skeleton className="h-10 w-10 rounded-xl" />
        <Skeleton className="mx-auto h-8 w-40 rounded-md" />
        <Skeleton className="h-10 w-10 rounded-xl" />
      </GlassPanel>
      <ScrollArea className={`${GLASS_CLASS} !overflow-hidden !px-3 !py-3`}>
        <div className="flex flex-col gap-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className={`flex items-end gap-2 ${i % 3 === 2 ? 'flex-row-reverse' : ''}`}>
              <Skeleton round className="h-8 w-8" />
              <Skeleton className="h-12 w-52 rounded-md" />
            </div>
          ))}
        </div>
      </ScrollArea>
    </PageShell>
  )
}
