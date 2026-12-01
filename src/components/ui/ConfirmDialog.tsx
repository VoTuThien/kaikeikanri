import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'

// Hộp thoại xác nhận (cùng kiểu hộp "Có thông tin chưa lưu"): tiêu đề, nội dung, 2 nút bằng nhau [Huỷ] [xác nhận].
// Chạm nền mờ / phím Esc = huỷ. Vẽ bằng createPortal ra document.body.
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger,
  loading,
  onCancel,
  onConfirm,
}: {
  title: string
  children: ReactNode
  confirmLabel: string
  danger?: boolean
  loading?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return createPortal(
    <div data-no-swipe className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm" onClick={() => !loading && onCancel()}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="w-full max-w-sm space-y-4 border border-white/20 bg-indigo-950/85 p-5 text-center shadow-2xl shadow-black/50 backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1">
          <h2 id="confirm-title" className="text-lg leading-7 font-semibold">
            {title}
          </h2>
          <div className="text-sm leading-5 text-white/75">{children}</div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            Huỷ
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
