import { useState, type FormEvent } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { FIT_CLASS, PageShell } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { FabSkeleton, SaveDeleteFabs } from '../../components/ui/Fab'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { MoneyField, MoneyFieldSkeleton } from '../../components/ui/MoneyField'
import { NumberField } from '../../components/ui/NumberField'
import { Segmented, SegmentedSkeleton } from '../../components/ui/Segmented'
import { Select } from '../../components/ui/Select'
import { TextField, TextFieldSkeleton } from '../../components/ui/TextField'
import { submitForm, useChanged, useUnsavedChanges } from '../../components/UnsavedGuard'
import { EmptyState } from './components'
import { useFund } from './data/FundContext'
import { createDailyOrder, deleteDailyOrder, updateDailyOrder } from './data/dailyOrders'
import type { DailyOrder, DailyOrderType } from './data/types'

// Tạo / sửa 1 lệnh hằng ngày (rút hoặc nạp, dữ liệu riêng của user đang đăng nhập).
// Không lưu ngày; ghi chú là bắt buộc (để phân biệt các lệnh cùng số tiền và khoá cố định lúc thực thi).

const FORM_ID = 'daily-order-form'
const FORM_CLASS = 'space-y-3'
const POS_ROW = 'grid grid-cols-[5.5rem_1fr] gap-3'

const DAILY_TYPES: { value: DailyOrderType; label: string }[] = [
  { value: 'withdraw', label: 'Rút quỹ' },
  { value: 'deposit', label: 'Nạp quỹ' },
]

export function DailyOrderFormPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const { loading, funds, dailyOrders } = useFund()
  const isNew = !id
  const backTo = params.get('from') === 'manage' ? '/fund/daily?tab=manage' : params.get('returnTo') || '/fund/daily'
  const presetType: DailyOrderType = params.get('type') === 'deposit' ? 'deposit' : 'withdraw'

  if (loading) return <DailyOrderFormPageSkeleton />

  const order = dailyOrders.find((o) => o.id === id)
  if (!isNew && !order) return <Navigate to={backTo} replace />
  if (funds.length === 0) {
    return (
      <PageShell>
        <AppHeader title="Tạo lệnh hằng ngày" backTo={backTo} />
        <EmptyState icon="🗂️" text="Bạn cần tạo nhóm quỹ trước khi soạn lệnh hằng ngày." action={{ to: '/fund/groups/new', label: '+ Tạo nhóm quỹ' }} />
      </PageShell>
    )
  }
  return <DailyOrderForm key={id ?? 'new'} order={order} presetType={presetType} backTo={backTo} />
}

function DailyOrderForm({ order, presetType, backTo }: { order?: DailyOrder; presetType: DailyOrderType; backTo: string }) {
  const { actor, funds, dailyOrders } = useFund()
  const isNew = !order
  const ids = dailyOrders.map((o) => o.id)
  const count = isNew ? dailyOrders.length + 1 : dailyOrders.length

  const [type, setType] = useState<DailyOrderType>(order?.type ?? presetType)
  const [fundId, setFundId] = useState(order?.fundId ?? funds[0].id)
  const [amount, setAmount] = useState(order?.amount ?? 0)
  const [position, setPosition] = useState(order?.position ?? count)
  const [note, setNote] = useState(order?.note ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const dirty = useChanged({ type, fundId, amount, position, note })
  const leave = useUnsavedChanges(dirty && !(saving || deleting), () => submitForm(FORM_ID))

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const trimmed = note.trim()
    if (!funds.some((f) => f.id === fundId)) return setError('Vui lòng chọn lại nhóm quỹ.')
    if (amount <= 0) return setError('Vui lòng nhập số tiền mặc định.')
    if (!trimmed) return setError('Vui lòng nhập ghi chú để phân biệt các lệnh.')

    setSaving(true)
    try {
      const input = { type, fundId, amount, note: trimmed }
      if (isNew) await createDailyOrder(actor.uid, input, ids, position)
      else await updateDailyOrder(actor.uid, order.id, input, ids, position)
      leave(backTo)
    } catch (err) {
      console.error(err)
      setError('Lưu thất bại. Vui lòng thử lại.')
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!order) return
    setDeleting(true)
    try {
      await deleteDailyOrder(actor.uid, order.id, ids)
      leave(backTo)
    } catch (err) {
      console.error(err)
      setError('Xoá thất bại. Vui lòng thử lại.')
      setDeleting(false)
    }
  }

  return (
    <PageShell>
      <AppHeader title={isNew ? 'Tạo lệnh hằng ngày' : 'Sửa lệnh hằng ngày'} backTo={backTo} />
      <GlassPanel className={FIT_CLASS}>
        <form id={FORM_ID} onSubmit={handleSubmit} className={FORM_CLASS} noValidate>
          <Segmented options={DAILY_TYPES} value={type} onChange={setType} />

          <Select id="daily-fund" label="Nhóm quỹ" value={fundId} onChange={(e) => setFundId(e.target.value)}>
            {!funds.some((f) => f.id === fundId) && <option value={fundId}>Quỹ đã xoá</option>}
            {funds.map((f) => (
              <option key={f.id} value={f.id}>
                {f.icon} {f.name}
              </option>
            ))}
          </Select>

          <div className={POS_ROW}>
            <NumberField id="daily-position" label="Số thứ tự" value={position} onChange={setPosition} max={count} />
            <MoneyField id="daily-amount" label="Số tiền mặc định" placeholder="0" value={amount} onChange={setAmount} />
          </div>

          <TextField
            id="daily-note"
            label="Ghi chú"
            placeholder={type === 'withdraw' ? 'Ví dụ: Tiền gửi xe, Tiền cơm' : 'Ví dụ: Tiền thu hằng ngày'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={100}
          />

          <p className="text-xs leading-5 text-white/60">
            Lệnh này là dữ liệu riêng của bạn. Khi thực thi có thể sửa số tiền cho lần chạy đó, còn ghi chú sẽ giữ nguyên.
          </p>

          {error && <Alert type="error">{error}</Alert>}
          {confirmDelete && <Alert type="error">Bấm thùng rác lần nữa để xoá lệnh này.</Alert>}
        </form>
      </GlassPanel>
      <SaveDeleteFabs
        dirty={dirty}
        formId={FORM_ID}
        canDelete={!isNew}
        confirming={confirmDelete}
        saving={saving}
        deleting={deleting}
        saveLabel={isNew ? 'Tạo lệnh hằng ngày' : 'Lưu thay đổi'}
        deleteLabel="Xoá lệnh hằng ngày"
        onAskDelete={() => setConfirmDelete(true)}
        onCancelDelete={() => setConfirmDelete(false)}
        onDelete={handleDelete}
      />
    </PageShell>
  )
}

export function DailyOrderFormPageSkeleton() {
  const isNew = !useParams().id
  return (
    <PageShell>
      <AppHeaderSkeleton />
      <GlassPanel className={FIT_CLASS}>
        <div className={FORM_CLASS}>
          <SegmentedSkeleton count={DAILY_TYPES.length} />
          <TextFieldSkeleton />
          <div className={POS_ROW}>
            <TextFieldSkeleton />
            <MoneyFieldSkeleton />
          </div>
          <TextFieldSkeleton />
        </div>
      </GlassPanel>
      <FabSkeleton count={isNew ? 1 : 2} />
    </PageShell>
  )
}
