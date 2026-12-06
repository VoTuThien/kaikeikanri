import { useEffect, useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { FIT_CLASS, PageShell } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { Button } from '../../components/ui/Button'
import { CheckBox } from '../../components/ui/CheckBox'
import { Fab, FabGroup, FabSkeleton } from '../../components/ui/Fab'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { Segmented, SegmentedSkeleton } from '../../components/ui/Segmented'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextField, TextFieldSkeleton } from '../../components/ui/TextField'
import { SIZE } from '../../components/ui/sizes'
import { submitForm, useUnsavedChanges } from '../../components/UnsavedGuard'
import { useAuth } from '../../contexts/AuthContext'
import { useFamily } from '../../contexts/FamilyContext'
import { loadGeminiConfig, saveGeminiConfig, testGeminiConnection, type GeminiConfig } from '../../lib/gemini'
import { loadBotConfig, saveBotConfig, sendBotText, type BotConfig } from '../../lib/zaloBot'

// Cài đặt gia đình (/family/settings, FAB bánh răng ở Quản lý gia đình; CHỈ chủ gia đình mở được):
// Dùng Segmented để mở rộng nhiều mục cài đặt mà vẫn gọn trong 1 màn hình iPhone 11/12 (không cuộn trang):
// - Bot Zalo: token bot, ID nhóm Zalo, bật / tắt, ẩn nội dung ghi chú gửi riêng, gửi tin thử.
// - Gemini AI: API key miễn phí (Google AI Studio), bật / tắt tự động xác định đơn vị tính, kiểm tra kết nối.
// Mọi khoá bí mật đã lưu chỉ hiện "********" (KHÔNG BAO GIỜ điền lại giá trị đã lưu); nhập mới để đổi, để trống là giữ nguyên.

type Tab = 'zalo' | 'gemini'
const TABS: { value: Tab; label: string }[] = [
  { value: 'zalo', label: 'Bot Zalo' },
  { value: 'gemini', label: 'Gemini AI' },
]

const FORM_ID = 'family-settings-form'
const PANEL = 'space-y-3 !p-4'
const HINT = `${SIZE.hint} text-xs leading-5 text-white/60`
const EMPTY_ZALO: BotConfig = { token: '', groupId: '', enabled: true, hidePrivate: false }
const EMPTY_GEMINI: GeminiConfig = { apiKey: '', enabled: true }

export function FamilySettingsPage() {
  const { current } = useFamily()
  const [loaded, setLoaded] = useState<{ zalo: BotConfig; gemini: GeminiConfig } | null>(null)
  const [loadError, setLoadError] = useState('')
  const familyId = current?.familyId
  const owner = current?.role === 'owner'

  useEffect(() => {
    if (!familyId || !owner) return
    let alive = true
    Promise.all([loadBotConfig(), loadGeminiConfig()])
      .then(([zalo, gemini]) => {
        if (alive) setLoaded({ zalo: zalo ?? EMPTY_ZALO, gemini: gemini ?? EMPTY_GEMINI })
      })
      .catch((err) => {
        console.error(err)
        if (alive) setLoadError('Không tải được cài đặt gia đình. Vui lòng thử lại.')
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
        <AppHeader title="Cài đặt gia đình" backTo="/family/manage" />
        <Alert type="error">{loadError}</Alert>
      </PageShell>
    )
  if (!loaded) return <FamilySettingsPageSkeleton />
  return <FamilySettingsForm key={familyId} initialZalo={loaded.zalo} initialGemini={loaded.gemini} />
}

function FamilySettingsForm({ initialZalo, initialGemini }: { initialZalo: BotConfig; initialGemini: GeminiConfig }) {
  const { user } = useAuth()
  const [tab, setTab] = useState<Tab>('zalo')

  // ---- Bot Zalo ----
  const [savedZalo, setSavedZalo] = useState(initialZalo)
  const [token, setToken] = useState('')
  const [groupId, setGroupId] = useState('')
  const [zaloEnabled, setZaloEnabled] = useState(initialZalo.enabled)
  const [hidePrivate, setHidePrivate] = useState(initialZalo.hidePrivate)

  // ---- Gemini AI ----
  const [savedGemini, setSavedGemini] = useState(initialGemini)
  const [apiKey, setApiKey] = useState('')
  const [geminiEnabled, setGeminiEnabled] = useState(initialGemini.enabled)

  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)

  const zaloDirty = !!token.trim() || !!groupId.trim() || zaloEnabled !== savedZalo.enabled || hidePrivate !== savedZalo.hidePrivate
  const geminiDirty = !!apiKey.trim() || geminiEnabled !== savedGemini.enabled
  const dirty = zaloDirty || geminiDirty
  useUnsavedChanges(dirty && !saving, () => submitForm(FORM_ID))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    const t = token.trim()
    const g = groupId.trim()
    const k = apiKey.trim()
    if (t && !/^[\w:.-]{10,}$/.test(t)) {
      setTab('zalo')
      return setMessage({ type: 'error', text: 'Token Zalo có vẻ chưa đúng (dán nguyên chuỗi token của bot, không có khoảng trắng).' })
    }
    if (k && !/^[\w-]{20,}$/.test(k)) {
      setTab('gemini')
      return setMessage({ type: 'error', text: 'API Key Gemini có vẻ chưa đúng (dán nguyên chuỗi key, không có khoảng trắng).' })
    }
    setSaving(true)
    try {
      const byName = user?.displayName ?? ''
      const tasks: Promise<void>[] = []
      if (zaloDirty) tasks.push(saveBotConfig({ token: t, groupId: g, enabled: zaloEnabled, hidePrivate }, byName))
      if (geminiDirty) tasks.push(saveGeminiConfig({ apiKey: k, enabled: geminiEnabled }, byName))
      await Promise.all(tasks)
      if (zaloDirty) {
        setSavedZalo((s) => ({ token: t || s.token, groupId: g || s.groupId, enabled: zaloEnabled, hidePrivate }))
        setToken('')
        setGroupId('')
      }
      if (geminiDirty) {
        setSavedGemini((s) => ({ apiKey: k || s.apiKey, enabled: geminiEnabled }))
        setApiKey('')
      }
      setMessage({ type: 'success', text: 'Đã lưu cài đặt gia đình.' })
    } catch (err) {
      console.error(err)
      setMessage({ type: 'error', text: 'Lưu thất bại. Vui lòng thử lại.' })
    } finally {
      setSaving(false)
    }
  }

  async function testZalo() {
    setMessage(null)
    setTesting(true)
    try {
      await sendBotText(savedZalo, '🔔 Thử bot Zalo của gia đình: tin báo ghi chú sẽ được gửi vào nhóm này.')
      setMessage({ type: 'success', text: 'Đã gửi tin thử. Mở nhóm Zalo xem có tin không — không có thì token hoặc ID nhóm chưa đúng.' })
    } catch (err) {
      console.error(err)
      setMessage({ type: 'error', text: 'Không gửi được (mất mạng?). Vui lòng thử lại.' })
    } finally {
      setTesting(false)
    }
  }

  async function testGemini() {
    setMessage(null)
    setTesting(true)
    try {
      const model = await testGeminiConnection(savedGemini.apiKey)
      setMessage({ type: 'success', text: `Kết nối Gemini thành công (${model}).` })
    } catch (err) {
      console.error(err)
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Không kết nối được tới Gemini. Vui lòng thử lại.' })
    } finally {
      setTesting(false)
    }
  }

  const zaloReady = !!savedZalo.token && !!savedZalo.groupId
  const geminiReady = !!savedGemini.apiKey
  const subtitle =
    tab === 'zalo'
      ? `Bot Zalo: ${zaloReady ? (savedZalo.enabled ? 'Đang bật' : 'Đang tắt') : 'Chưa đủ token / ID nhóm'}`
      : `Gemini AI: ${geminiReady ? (savedGemini.enabled ? 'Đang bật' : 'Đang tắt') : 'Chưa nhập API Key'}`

  return (
    <PageShell>
      <AppHeader title="Cài đặt gia đình" subtitle={subtitle} backTo="/family/manage" />
      <Segmented
        options={TABS}
        value={tab}
        onChange={(next) => {
          setTab(next)
          setMessage(null)
        }}
      />
      <div className={`${FIT_CLASS} space-y-3`}>
        <form id={FORM_ID} onSubmit={submit} className="space-y-3" noValidate>
          {tab === 'zalo' ? (
            <GlassPanel className={PANEL}>
              <CheckBox checked={zaloEnabled} onChange={setZaloEnabled} label="Gửi tin báo ghi chú vào nhóm Zalo" hint="Tạo / sửa / hoàn thành / xoá ghi chú" />
              <TextField
                id="zalo-token"
                label="Token bot"
                type="password"
                autoComplete="off"
                placeholder={savedZalo.token ? '********' : 'Dán token bot Zalo'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <TextField
                id="zalo-group"
                label="ID nhóm Zalo"
                type="password"
                autoComplete="off"
                placeholder={savedZalo.groupId ? '********' : 'Dán ID nhóm (lấy bằng script trên máy tính)'}
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
              />
              <p className={HINT}>Đã lưu thì chỉ hiện ********. Nhập mới để đổi, để trống là giữ nguyên.</p>
              <CheckBox checked={hidePrivate} onChange={setHidePrivate} label="Ẩn nội dung ghi chú gửi riêng" hint="Ghi chú chung của cả nhà vẫn ghi rõ nội dung" />
            </GlassPanel>
          ) : (
            <GlassPanel className={PANEL}>
              <CheckBox
                checked={geminiEnabled}
                onChange={setGeminiEnabled}
                label="Tự động xác định đơn vị tính"
                hint="Gọi Gemini 1 lần cho các món chưa có đơn vị trong ghi chú"
              />
              <TextField
                id="gemini-key"
                label="API Key Gemini"
                type="password"
                autoComplete="off"
                placeholder={savedGemini.apiKey ? '********' : 'Dán API key miễn phí từ Google AI Studio'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <p className={HINT}>Đã lưu thì chỉ hiện ********. Nên dùng key miễn phí (không gắn thẻ thanh toán); nhập mới để đổi, để trống là giữ nguyên.</p>
            </GlassPanel>
          )}
        </form>

        {tab === 'zalo' ? (
          <Button variant="secondary" loading={testing} disabled={!zaloReady || zaloDirty} onClick={testZalo}>
            Gửi tin thử
          </Button>
        ) : (
          <Button variant="secondary" loading={testing} disabled={!geminiReady || geminiDirty} onClick={testGemini}>
            Kiểm tra kết nối
          </Button>
        )}
        {message && <Alert type={message.type}>{message.text}</Alert>}
      </div>

      <FabGroup>
        <Fab type="submit" form={FORM_ID} icon="save" label="Lưu cài đặt gia đình" loading={saving} dirty={dirty} />
      </FabGroup>
    </PageShell>
  )
}

export function FamilySettingsPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle />
      <SegmentedSkeleton count={TABS.length} />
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
