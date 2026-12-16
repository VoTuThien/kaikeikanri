import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon3D } from '../../components/ui/Icon3D'
import { formatDate, formatMoney } from '../../lib/format'
import type { FundTransaction, TxType } from './data/types'

// Khung xem chi tiết 1 giao dịch ở màn hình Tra cứu (chạm thẻ giao dịch):
// loại, số tiền, quỹ (chuyển thì cả quỹ bên kia), ngày, ai ghi + lúc ghi, GHI CHÚ ĐẦY ĐỦ (không cắt), nguồn (lệnh chuyển / lương),
// đã tổng kết / đã xoá. Giao dịch rút theo hoá đơn có nút xem các sản phẩm.
// Vẽ ra document.body, có data-no-swipe; chạm nền mờ hoặc "Đóng" để đóng.

const LABEL: Record<TxType, string> = {
  deposit: 'Nạp tiền',
  withdraw: 'Rút tiền',
  interest: 'Tiền lãi',
  transfer_out: 'Chuyển đi',
  transfer_in: 'Nhận chuyển',
}
const ICON: Record<TxType, string> = { deposit: '💵', withdraw: '💸', interest: '📈', transfer_out: '📤', transfer_in: '📥' }
const SIGN: Record<TxType, string> = { deposit: '+', withdraw: '−', interest: '+', transfer_out: '−', transfer_in: '+' }

const time = (d: Date) => d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })

export function TxDetailPopup({
  tx,
  nameOf,
  locked,
  onShowReceipt,
  onClose,
}: {
  tx: FundTransaction
  nameOf: (fundId: string) => string
  locked: boolean
  onShowReceipt?: () => void
  onClose: () => void
}) {
  const transfer = tx.type === 'transfer_out' || tx.type === 'transfer_in'
  const source = tx.orderId
    ? 'Lệnh chuyển (Thực thi)'
    : tx.dailyOrderId
      ? 'Lệnh hằng ngày'
      : tx.runId
        ? 'Lương thực lãnh (Thực thi)'
        : tx.receipt
          ? 'Đọc hoá đơn'
          : ''
  return createPortal(
    <div data-no-swipe className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Chi tiết giao dịch"
        className="flex max-h-[80vh] w-full max-w-md flex-col gap-3 rounded-2xl border border-white/20 bg-indigo-950/90 p-4 shadow-2xl backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <Icon3D emoji={ICON[tx.type]} className="h-7 w-7 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm leading-5 font-semibold">{LABEL[tx.type]}</span>
            <span className={`block text-lg leading-6 font-bold tabular-nums ${tx.deleted ? 'text-white/60 line-through' : ''}`}>
              {SIGN[tx.type]}
              {formatMoney(tx.amount)}
            </span>
          </span>
          <button type="button" onClick={onClose} className="h-8 shrink-0 rounded-lg bg-white/15 px-3 text-sm font-semibold">
            Đóng
          </button>
        </div>

        <dl className="min-h-0 flex-1 divide-y divide-white/10 overflow-auto rounded-xl bg-black/30 px-3">
          {transfer ? (
            <>
              <Row label="Từ quỹ">{nameOf(tx.type === 'transfer_out' ? tx.fundId : (tx.peerFundId ?? ''))}</Row>
              <Row label="Sang quỹ">{nameOf(tx.type === 'transfer_out' ? (tx.peerFundId ?? '') : tx.fundId)}</Row>
            </>
          ) : (
            <Row label="Quỹ">{nameOf(tx.fundId)}</Row>
          )}
          <Row label="Ngày">{formatDate(tx.date)}</Row>
          <Row label="Người ghi">
            {tx.createdByName || (tx.type === 'interest' ? 'Tự động' : '—')}
            {tx.createdAt && <span className="text-white/60"> · lúc {time(tx.createdAt)} {formatDate(tx.createdAt)}</span>}
          </Row>
          {source && <Row label="Nguồn">{source}</Row>}
          <Row label="Ghi chú">
            {tx.note ? <span className="break-words whitespace-pre-wrap">{tx.note}</span> : <span className="text-white/50">Không có ghi chú</span>}
          </Row>
          {(locked || tx.deleted) && (
            <Row label="Trạng thái">
              {tx.deleted ? (
                <span className="text-rose-200">Đã xoá{tx.deletedByName ? ` bởi ${tx.deletedByName}` : ''}</span>
              ) : (
                'Đã tổng kết (không xoá được)'
              )}
            </Row>
          )}
        </dl>

        {onShowReceipt && (
          <button
            type="button"
            onClick={onShowReceipt}
            className="flex h-10 items-center justify-center gap-2 rounded-xl bg-fuchsia-500/40 text-sm font-semibold"
          >
            <Icon3D emoji="🧾" className="h-5 w-5" />
            Xem {tx.items.length} sản phẩm của hoá đơn
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 py-2 text-sm leading-5">
      <dt className="w-20 shrink-0 text-white/60">{label}</dt>
      <dd className="min-w-0 flex-1 font-semibold">{children}</dd>
    </div>
  )
}
