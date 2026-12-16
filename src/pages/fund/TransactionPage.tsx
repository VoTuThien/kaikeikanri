import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { FIT_CLASS, PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { FAB_SPACE, Fab, FabGroup, FabImage, FabLink, FabSkeleton, LineIcon } from '../../components/ui/Fab'
import { LIST_CARD, LIST_CARDS_GAP, LIST_CARDS_SCROLL } from '../../components/ui/listStyle'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { Segmented, SegmentedSkeleton } from '../../components/ui/Segmented'
import { Select } from '../../components/ui/Select'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextField, TextFieldSkeleton } from '../../components/ui/TextField'
import { SIZE } from '../../components/ui/sizes'
import { MoneyField, MoneyFieldSkeleton } from '../../components/ui/MoneyField'
import { formatMoney, fromDateInputValue } from '../../lib/format'
import { EmptyState, prefillAmount, prefillDate } from './components'
import { DailyRunList, useDailyRun } from './DailyOrderPage'
import { addTransaction, addTransactions } from './data/api'
import { parseMomo, type MomoTx } from './data/momoParse'
import { readReceiptText, stopOcr, type OcrProgress } from './data/receipt'
import { getCachedSettings, useFund } from './data/FundContext'
import { submitForm, useUnsavedChanges } from '../../components/UnsavedGuard'

type Kind = 'deposit' | 'withdraw'

const TEXT: Record<Kind, { title: string; button: string; done: string; preposition: string }> = {
  deposit: { title: 'Nạp vào quỹ', button: 'Nạp tiền', done: 'Đã nạp', preposition: 'vào' },
  withdraw: { title: 'Rút từ quỹ', button: 'Rút tiền', done: 'Đã rút', preposition: 'từ' },
}

const FORM_ID = 'transaction-form'

// Rút quỹ: FAB [quét] đọc ẢNH CHỤP MÀN HÌNH LỊCH SỬ GIAO DỊCH (vd "Giao dịch gần đây" của MoMo) bằng Tesseract ngay trên máy (receipt.ts),
// tách các giao dịch (`parseMomo`), CHỈ GIỮ giao dịch có ngày = ngày đang chọn trên màn hình (đổi ngày thì lọc lại), rồi hiện danh sách
// [số tiền (sửa được)] [ghi chú — người dùng tự nhập, gợi ý = tên giao dịch đọc được] (X để bỏ 1 dòng).
// Lưu = tạo ĐÚNG SỐ GIAO DỊCH RÚT tương ứng (`addTransactions`, 1 batch; giờ của giao dịch lấy theo giờ trên ảnh).
interface ScanRow extends MomoTx {
  key: string
  note: string
}

const QUICK_AMOUNTS = [
  { value: 100_000, label: '100K' },
  { value: 500_000, label: '500K' },
  { value: 1_000_000, label: '1 Tr' },
  { value: 5_000_000, label: '5 Tr' },
]

export function TransactionPage({ kind }: { kind: Kind }) {
  const { loading, funds } = useFund()
  if (loading) return <TransactionPageSkeleton kind={kind} />

  if (funds.length === 0) {
    return (
      <PageShell>
        <AppHeader title={TEXT[kind].title} backTo="/fund" />
        <EmptyState
          icon="🗂️"
          text="Bạn cần tạo nhóm quỹ trước khi nạp hoặc rút tiền."
          action={{ to: '/fund/groups/new', label: '+ Tạo nhóm quỹ' }}
        />
      </PageShell>
    )
  }
  return <TransactionForm key={kind} kind={kind} />
}

function TransactionForm({ kind }: { kind: Kind }) {
  const { actor, funds, dailyOrders, settings, showMoney } = useFund()
  const [params] = useSearchParams()
  const text = TEXT[kind]

  const [fundId, setFundId] = useState(() => {
    const fromUrl = params.get('fund')
    return funds.some((f) => f.id === fromUrl) ? fromUrl! : funds[0].id
  })
  // Mở từ thẻ đã xoá ở Tra cứu: điền sẵn số tiền / ngày / ghi chú (lưu sẽ tạo giao dịch MỚI)
  const [amount, setAmount] = useState(() => prefillAmount(params))
  const [dateText, setDateText] = useState(() => prefillDate(params))
  const [note, setNote] = useState(() => params.get('note') ?? '')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)

  const fund = funds.find((f) => f.id === fundId) ?? funds[0]

  // ---- Đọc ảnh lịch sử giao dịch (chỉ ở Rút quỹ) ----
  const [scan, setScan] = useState<ScanRow[] | null>(null)
  const [reading, setReading] = useState<OcrProgress | null>(null)
  useEffect(() => () => void stopOcr(), [])
  const [y, mo, d] = dateText.split('-').map(Number)
  const visible = scan?.filter((r) => r.day === d && r.month === mo) ?? []
  const scanTotal = visible.reduce((a, r) => a + r.amount, 0)

  async function readImage(file: File) {
    setError('')
    setSuccess('')
    setReading({ status: 'Đang xử lý ảnh', progress: 0 })
    try {
      const { text: raw } = await readReceiptText(file, setReading)
      const txs = parseMomo(raw)
      if (txs.length === 0) setError('Không đọc được giao dịch nào trong ảnh. Hãy chụp màn hình danh sách giao dịch rõ hơn.')
      else setScan(txs.map((t, i) => ({ ...t, key: `${Date.now()}-${i}`, note: '' })))
    } catch (err) {
      console.error(err)
      setError('Đọc ảnh thất bại. Vui lòng thử lại.')
    } finally {
      setReading(null)
    }
  }
  const updateRow = (key: string, patch: Partial<ScanRow>) => setScan((list) => list?.map((r) => (r.key === key ? { ...r, ...patch } : r)) ?? null)

  async function saveScan() {
    setError('')
    setSuccess('')
    if (!dateText) return setError('Vui lòng chọn ngày.')
    if (visible.length === 0) return setError(`Không có giao dịch nào ngày ${d}/${mo} trong ảnh.`)
    if (visible.some((r) => r.amount <= 0)) return setError('Có giao dịch chưa có số tiền.')
    if (scanTotal > fund.balance) return setError(`Số dư quỹ không đủ. Quỹ chỉ còn ${formatMoney(fund.balance)}, cần ${formatMoney(scanTotal)}.`)
    setSaving(true)
    try {
      const list = visible.map((r) => {
        const [hh, mm] = r.time.split(':').map(Number)
        return { amount: r.amount, note: r.note.trim(), date: new Date(y, mo - 1, d, hh || 0, mm || 0) }
      })
      await addTransactions(fund.id, 'withdraw', list, actor)
      setSuccess(`Đã rút ${list.length} giao dịch, tổng ${formatMoney(scanTotal)} từ ${fund.name}.`)
      setScan(null)
    } catch (err) {
      console.error(err)
      setError('Lưu thất bại. Vui lòng thử lại.')
    } finally {
      setSaving(false)
    }
  }

  // ---- Chạy nhanh Lệnh hằng ngày (cả Nạp quỹ và Rút quỹ, lọc theo đúng loại) ----
  const [dailyMode, setDailyMode] = useState(false)
  const myDaily = useMemo(() => dailyOrders.filter((o) => o.type === kind), [dailyOrders, kind])
  const dailyRun = useDailyRun(myDaily, dateText)

  async function runDaily() {
    const msg = await dailyRun.execute()
    if (msg) {
      setSuccess(msg)
      setError('')
      setDailyMode(false)
    }
  }

  // Có thông tin chưa lưu (đã nhập số tiền / đã đọc ảnh / đã sửa tiền lệnh hằng ngày): chấm đỏ trên nút lưu, rời màn hình thì hỏi lại (UnsavedGuard)
  const dirty = scan ? visible.length > 0 : dailyMode ? dailyRun.hasEditedAmount : amount > 0
  useUnsavedChanges(dirty && !saving && !dailyRun.running, () =>
    scan ? void saveScan() : dailyMode ? void runDaily() : submitForm(FORM_ID),
  )

  if (dailyMode) {
    const dailyTotal = kind === 'withdraw' ? dailyRun.withdrawTotal : dailyRun.depositTotal
    const verb = kind === 'withdraw' ? 'Rút' : 'Nạp'
    return (
      <PageShell>
        <AppHeader title={text.title} subtitle={kind === 'withdraw' ? 'Lệnh rút hằng ngày' : 'Lệnh nạp hằng ngày'} backTo="/fund" />
        <GlassPanel className="space-y-2 !p-3">
          <TextField id="daily-quick-date" label="Ngày thực thi" type="date" value={dateText} onChange={(e) => setDateText(e.target.value)} />
          <p className="truncate text-xs leading-5 text-white/65">
            {myDaily.length === 0
              ? `Bạn chưa có lệnh ${verb.toLowerCase()} hằng ngày nào`
              : dailyRun.selectedItems.length > 0
                ? `Đã chọn ${dailyRun.selectedItems.length}/${myDaily.length} lệnh · ${verb} ${formatMoney(dailyTotal)}`
                : 'Chưa chọn lệnh nào — chạm vào lệnh để chọn chạy'}
          </p>
        </GlassPanel>
        {dailyRun.error && <Alert type="error">{dailyRun.error}</Alert>}
        {myDaily.length === 0 ? (
          <EmptyState
            icon="🔁"
            text={
              kind === 'withdraw'
                ? 'Bạn chưa có lệnh rút hằng ngày nào. Tạo sẵn các khoản rút mỗi ngày (gửi xe, tiền cơm...) để chạy nhanh tại đây.'
                : 'Bạn chưa có lệnh nạp hằng ngày nào. Tạo sẵn các khoản nạp mỗi ngày để chạy nhanh tại đây.'
            }
            action={{ to: `/fund/daily/new?type=${kind}&returnTo=/fund/${kind}`, label: '+ Tạo lệnh hằng ngày' }}
          />
        ) : (
          <DailyRunList
            orders={myDaily}
            runs={dailyRun.runs}
            isSelected={dailyRun.isSelected}
            amounts={dailyRun.amounts}
            onToggle={dailyRun.toggle}
            onAmountChange={dailyRun.setAmount}
            onAmountReset={dailyRun.resetAmount}
          />
        )}
        <FabGroup>
          <Fab icon="cancel" label="Quay lại" variant="secondary" onClick={() => setDailyMode(false)} disabled={dailyRun.running} />
          <FabLink to={`/fund/daily/new?type=${kind}&returnTo=/fund/${kind}`} icon="add" label="Tạo lệnh hằng ngày" variant="secondary" />
          {dailyRun.selectedItems.length > 0 && (
            <Fab
              icon="save"
              label={`Thực thi ${dailyRun.selectedItems.length} lệnh`}
              loading={dailyRun.running}
              dirty={dailyRun.hasEditedAmount}
              onClick={() => void runDaily()}
            />
          )}
        </FabGroup>
      </PageShell>
    )
  }

  if (scan) {
    const dates = [...new Set(scan.map((r) => `${r.day}/${r.month}`))].join(', ')
    return (
      <PageShell>
        <AppHeader title={text.title} subtitle={`Đọc ảnh: ${visible.length}/${scan.length} giao dịch ngày ${d}/${mo}`} backTo="/fund" />
        <GlassPanel className="space-y-2 !p-4">
          <div className="grid grid-cols-2 gap-3">
            <Select id="fund" label="Nhóm quỹ" value={fund.id} onChange={(e) => setFundId(e.target.value)}>
              {funds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.icon} {f.name}
                </option>
              ))}
            </Select>
            <TextField id="date" label="Ngày" type="date" value={dateText} onChange={(e) => setDateText(e.target.value)} />
          </div>
          <p className={`${SIZE.label} truncate text-xs leading-5 text-white/60`}>
            Số dư: <span className="font-semibold text-white">{showMoney(fund.balance)}</span> · Tổng rút:{' '}
            <span className={`font-semibold ${scanTotal > fund.balance ? 'text-rose-300' : 'text-white'}`}>{formatMoney(scanTotal)}</span>
          </p>
        </GlassPanel>
        {error && <Alert type="error">{error}</Alert>}
        <ScrollArea className={`${LIST_CARDS_SCROLL} ${LIST_CARDS_GAP} ${FAB_SPACE}`}>
          {visible.length === 0 && (
            <GlassPanel className="px-4 py-6 text-center text-sm text-white/70">
              Ảnh không có giao dịch ngày {d}/{mo}. Các ngày đọc được: {dates}. Đổi ô Ngày ở trên để chọn đúng ngày.
            </GlassPanel>
          )}
          {visible.map((r, i) => (
            <div key={r.key} className={`${LIST_CARD} space-y-2 p-3`}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs leading-5 text-white/70">
                  Giao dịch {i + 1} · {r.time}
                  {r.title ? ` · ${r.title}` : ''}
                </span>
                <button
                  type="button"
                  aria-label={`Bỏ giao dịch ${i + 1}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center border border-white/20 bg-white/10 transition active:scale-95"
                  onClick={() => setScan((list) => list?.filter((x) => x.key !== r.key) ?? null)}
                >
                  <LineIcon icon="cancel" className="h-4 w-4" />
                </button>
              </div>
              <MoneyField id={`scan-amount-${r.key}`} label={`Số tiền giao dịch ${i + 1}`} hideLabel value={r.amount} onChange={(v) => updateRow(r.key, { amount: v })} />
              <TextField
                id={`scan-note-${r.key}`}
                label={`Ghi chú giao dịch ${i + 1}`}
                hideLabel
                placeholder={r.title ? `Ghi chú (vd ${r.title})` : 'Ghi chú'}
                value={r.note}
                maxLength={100}
                onChange={(e) => updateRow(r.key, { note: e.target.value })}
              />
            </div>
          ))}
        </ScrollArea>
        <FabGroup>
          <Fab icon="cancel" label="Bỏ kết quả đọc ảnh" variant="secondary" onClick={() => setScan(null)} disabled={saving} />
          <FabImage icon="scan" label="Đọc ảnh khác" variant="secondary" loading={!!reading} onFile={readImage} />
          <Fab icon="save" label={`Rút ${visible.length} giao dịch`} loading={saving} dirty={dirty} onClick={() => void saveScan()} />
        </FabGroup>
      </PageShell>
    )
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setSuccess('')
    if (amount <= 0) return setError('Vui lòng nhập số tiền.')
    if (!dateText) return setError('Vui lòng chọn ngày.')
    if (kind === 'withdraw' && amount > fund.balance) {
      return setError(`Số dư quỹ không đủ. Quỹ chỉ còn ${formatMoney(fund.balance)}.`)
    }

    setSaving(true)
    try {
      await addTransaction(fund.id, kind, amount, fromDateInputValue(dateText), note.trim(), actor)
      setSuccess(`${text.done} ${formatMoney(amount)} ${text.preposition} ${fund.name}.`)
      setAmount(0)
      setNote('')
    } catch (err) {
      console.error(err)
      setError('Lưu thất bại. Vui lòng thử lại.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageShell>
      <AppHeader title={text.title} backTo="/fund" />
      <GlassPanel className={FIT_CLASS}>
        <form id={FORM_ID} onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Select id="fund" label="Nhóm quỹ" value={fund.id} onChange={(e) => setFundId(e.target.value)}>
              {funds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.icon} {f.name}
                </option>
              ))}
            </Select>
            <p className={`${SIZE.label} truncate text-xs leading-5 text-white/60`}>
              Số dư hiện tại: <span className="font-semibold text-white">{showMoney(fund.balance)}</span>
            </p>
          </div>

          <div className="space-y-2">
            <MoneyField id="amount" label="Số tiền" placeholder="0" value={amount} onChange={setAmount} />
            {settings.showQuickAmounts && (
              <Segmented
                options={QUICK_AMOUNTS}
                value={QUICK_AMOUNTS.some((q) => q.value === amount) ? amount : null}
                onChange={setAmount}
              />
            )}
          </div>

          <TextField
            id="date"
            label="Ngày"
            type="date"
            value={dateText}
            onChange={(e) => setDateText(e.target.value)}
          />

          <TextField
            id="note"
            label="Ghi chú (không bắt buộc)"
            placeholder={kind === 'deposit' ? 'Ví dụ: Lương tháng 10' : 'Ví dụ: Đóng học phí'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={100}
          />

          {reading && (
            <div className="space-y-1">
              <p className="text-xs leading-5 text-white/70">
                Đang đọc ảnh: {reading.status} ({Math.round(reading.progress * 100)}%)
              </p>
              <div className="h-1.5 overflow-hidden bg-white/15">
                <div className="h-full bg-sky-400 transition-[width]" style={{ width: `${Math.round(reading.progress * 100)}%` }} />
              </div>
            </div>
          )}
          {error && <Alert type="error">{error}</Alert>}
          {success && <Alert type="success">{success}</Alert>}
        </form>
      </GlassPanel>
      <FabGroup>
        {/* Chạy nhanh lệnh hằng ngày của riêng user (lọc theo đúng loại Nạp / Rút) */}
        <Fab
          icon="repeat"
          label={kind === 'withdraw' ? 'Chạy lệnh rút hằng ngày' : 'Chạy lệnh nạp hằng ngày'}
          variant="secondary"
          onClick={() => {
            setError('')
            setSuccess('')
            dailyRun.setError('')
            dailyRun.setSuccess('')
            setDailyMode(true)
          }}
        />
        {/* Rút quỹ: đọc ảnh lịch sử giao dịch (chỉ lấy giao dịch đúng ngày đang chọn) */}
        {kind === 'withdraw' && <FabImage icon="scan" label="Đọc ảnh lịch sử giao dịch" variant="secondary" loading={!!reading} onFile={readImage} />}
        <Fab type="submit" form={FORM_ID} icon="save" label={text.button} loading={saving} dirty={dirty} />
      </FabGroup>
    </PageShell>
  )
}

export function TransactionPageSkeleton({ kind }: { kind: Kind }) {
  const { showQuickAmounts } = getCachedSettings()
  return (
    <PageShell>
      <AppHeaderSkeleton key={kind} />
      <GlassPanel className={FIT_CLASS}>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <TextFieldSkeleton />
            <Skeleton className={`${SIZE.label} w-40 rounded-md`} />
          </div>
          <div className="space-y-2">
            <MoneyFieldSkeleton />
            {showQuickAmounts && <SegmentedSkeleton count={QUICK_AMOUNTS.length} />}
          </div>
          <TextFieldSkeleton />
          <TextFieldSkeleton />
        </div>
      </GlassPanel>
      <FabSkeleton count={kind === 'withdraw' ? 3 : 2} />
    </PageShell>
  )
}
