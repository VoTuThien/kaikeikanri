import { useEffect, useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { FIT_CLASS, PageShell } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { Button } from '../../components/ui/Button'
import { CheckBox } from '../../components/ui/CheckBox'
import { Fab, FabGroup, FabSkeleton } from '../../components/ui/Fab'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextField, TextFieldSkeleton } from '../../components/ui/TextField'
import { SIZE } from '../../components/ui/sizes'
import { submitForm, useUnsavedChanges } from '../../components/UnsavedGuard'
import { useAuth } from '../../contexts/AuthContext'
import { useFamily } from '../../contexts/FamilyContext'
import { loadBotConfig, saveBotConfig, sendBotText, type BotConfig } from '../../lib/zaloBot'

// Bot Zalo của gia đình (/family/zalo-bot, FAB bánh răng (cài đặt) ở Quản lý gia đình; CHỈ chủ gia đình mở được):
// - Token bot + ID nhóm Zalo: ô nhập kiểu mật khẩu; đã lưu thì chỉ hiện "********" (KHÔNG BAO GIỜ điền lại giá trị đã lưu). Nhập mới để đổi.
//   ID nhóm lấy bằng script trên máy tính: `npm run zalo-find-group` (app không đọc được kết quả từ API Zalo, xem src/lib/zaloBot.ts).
// - Bật / tắt gửi tin, "Ẩn nội dung ghi chú gửi riêng", "Gửi tin thử" (chỉ biết đã gửi đi; xem trong nhóm Zalo có tin không).

const FORM_ID = 'zalo-bot-form'
const PANEL = 'space-y-3 !p-5'
const HINT = `${SIZE.hint} text-xs leading-5 text-white/60`
const EMPTY: BotConfig = { token: '', groupId: '', enabled: true, hidePrivate: false }

export function ZaloBotPage() {
  const { current } = useFamily()
  const [cfg, setCfg] = useState<BotConfig | null>(null)
  const [loadError, setLoadError] = useState('')
  const familyId = current?.familyId
  const owner = current?.role === 'owner'

  useEffect(() => {
    if (!familyId || !owner) return
    let alive = true
    loadBotConfig()
      .then((c) => alive && setCfg(c ?? EMPTY))
      .catch((err) => {
        console.error(err)
        if (alive) setLoadError('Không tải được cài đặt bot. Vui lòng thử lại.')
      })
    return () => {
      alive = false
    }
  }, [familyId, owner])

  if (!current) return <Navigate to="/" replace />
  if (!owner) return <Navigate to="/family/manage" replace />
  if (loadError)
    return (
      <PageShell>
        <AppHeader title="Bot Zalo" backTo="/family/manage" />
        <Alert type="error">{loadError}</Alert>
      </PageShell>
    )
  if (!cfg) return <ZaloBotPageSkeleton />
  return <ZaloBotForm key={familyId} initial={cfg} />
}

function ZaloBotForm({ initial }: { initial: BotConfig }) {
  const { user } = useAuth()
  const [saved, setSaved] = useState(initial)
  const [token, setToken] = useState('')
  const [groupId, setGroupId] = useState('')
  const [enabled, setEnabled] = useState(initial.enabled)
  const [hidePrivate, setHidePrivate] = useState(initial.hidePrivate)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)

  const dirty = !!token.trim() || !!groupId.trim() || enabled !== saved.enabled || hidePrivate !== saved.hidePrivate
  useUnsavedChanges(dirty && !saving, () => submitForm(FORM_ID))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    const t = token.trim()
    const g = groupId.trim()
    if (t && !/^[\w:.-]{10,}$/.test(t)) return setMessage({ type: 'error', text: 'Token có vẻ chưa đúng (dán nguyên chuỗi token của bot, không có khoảng trắng).' })
    setSaving(true)
    try {
      await saveBotConfig({ token: t, groupId: g, enabled, hidePrivate }, user?.displayName ?? '')
      setSaved((s) => ({ token: t || s.token, groupId: g || s.groupId, enabled, hidePrivate }))
      setToken('')
      setGroupId('')
      setMessage({ type: 'success', text: 'Đã lưu cài đặt bot.' })
    } catch (err) {
      console.error(err)
      setMessage({ type: 'error', text: 'Lưu thất bại. Vui lòng thử lại.' })
    } finally {
      setSaving(false)
    }
  }

  async function test() {
    setMessage(null)
    setTesting(true)
    try {
      await sendBotText(saved, '🔔 Thử bot Zalo của gia đình: tin báo ghi chú sẽ được gửi vào nhóm này.')
      setMessage({ type: 'success', text: 'Đã gửi tin thử. Mở nhóm Zalo xem có tin không — không có thì token hoặc ID nhóm chưa đúng.' })
    } catch (err) {
      console.error(err)
      setMessage({ type: 'error', text: 'Không gửi được (mất mạng?). Vui lòng thử lại.' })
    } finally {
      setTesting(false)
    }
  }

  const ready = !!saved.token && !!saved.groupId
  const status = ready ? (saved.enabled ? 'Đang bật' : 'Đang tắt') : 'Chưa đủ token / ID nhóm'
  return (
    <PageShell>
      <AppHeader title="Bot Zalo" subtitle={status} backTo="/family/manage" />
      <div className={`${FIT_CLASS} space-y-3`}>
        <GlassPanel className={PANEL}>
          <form id={FORM_ID} onSubmit={submit} className="space-y-3" noValidate>
            <CheckBox checked={enabled} onChange={setEnabled} label="Gửi tin báo ghi chú vào nhóm Zalo" hint="Tạo / sửa / hoàn thành / xoá ghi chú" />
            <TextField
              id="zalo-token"
              label="Token bot"
              type="password"
              autoComplete="off"
              placeholder={saved.token ? '********' : 'Dán token bot Zalo'}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <TextField
              id="zalo-group"
              label="ID nhóm Zalo"
              type="password"
              autoComplete="off"
              placeholder={saved.groupId ? '********' : 'Dán ID nhóm (lấy bằng script trên máy tính)'}
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
            />
            <p className={HINT}>Đã lưu thì chỉ hiện ********. Nhập mới để đổi, để trống là giữ nguyên.</p>
            <CheckBox checked={hidePrivate} onChange={setHidePrivate} label="Ẩn nội dung ghi chú gửi riêng" hint="Ghi chú chung của cả nhà vẫn ghi rõ nội dung" />
          </form>
        </GlassPanel>
        <Button variant="secondary" loading={testing} disabled={!ready || dirty} onClick={test}>
          Gửi tin thử
        </Button>
        {message && <Alert type={message.type}>{message.text}</Alert>}
      </div>

      <FabGroup>
        <Fab type="submit" form={FORM_ID} icon="save" label="Lưu cài đặt bot" loading={saving} dirty={dirty} />
      </FabGroup>
    </PageShell>
  )
}

export function ZaloBotPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle />
      <GlassPanel className={PANEL}>
        <Skeleton className={`${SIZE.control} w-full`} />
        <TextFieldSkeleton />
        <TextFieldSkeleton />
        <Skeleton className={`${SIZE.hint} w-56 rounded-md`} />
        <Skeleton className={`${SIZE.control} w-full`} />
      </GlassPanel>
      <Skeleton className={`${SIZE.control} w-full`} />
      <FabSkeleton />
    </PageShell>
  )
}
