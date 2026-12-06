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
// Dùng Segmented để mở rộng nhiều mục cài đặt mà vẫn gọn trong 1 màn hình iPhone 11/12 (không cuộn trang).
// MỖI TAB LƯU ĐỘC LẬP HOÀN TOÀN (form riêng, kiểm tra riêng, nút Lưu chỉ lưu mục đang mở) để lỗi / thay đổi ở mục này không ảnh hưởng mục khác.
// - Bot Zalo: token bot, ID nhóm Zalo, bật / tắt, ẩn nội dung ghi chú gửi riêng, gửi tin thử.
// - Gemini AI: API key miễn phí (Google AI Studio — hỗ trợ cả key mới "AQ.…" lẫn "AIza…"), bật / tắt tự động xác định đơn vị tính, kiểm tra kết nối.
// Mọi khoá bí mật đã lưu chỉ hiện "********" kèm nhãn "(đã lưu)" (KHÔNG BAO GIỜ điền lại giá trị đã lưu); nhập mới để đổi, để trống là giữ nguyên.

type Tab = 'zalo' | 'gemini'

const ZALO_FORM_ID = 'family-zalo-form'
const GEMINI_FORM_ID = 'family-gemini-form'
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
    Promise.allSettled([loadBotConfig(), loadGeminiConfig()]).then(([zRes, gRes]) => {
      if (!alive) return
      if (zRes.status === 'rejected' && gRes.status === 'rejected') {
        console.error(zRes.reason, gRes.reason)
        setLoadError('Không tải được cài đặt gia đình. Vui lòng thử lại.')
        return
      }
      setLoaded({
        zalo: zRes.status === 'fulfilled' && zRes.value ? zRes.value : EMPTY_ZALO,
        gemini: gRes.status === 'fulfilled' && gRes.value ? gRes.value : EMPTY_GEMINI,
      })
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

  // ---- Trạng thái độc lập: Bot Zalo ----
  const [savedZalo, setSavedZalo] = useState(initialZalo)
  const [token, setToken] = useState('')
  const [groupId, setGroupId] = useState('')
  const [zaloEnabled, setZaloEnabled] = useState(initialZalo.enabled)
  const [hidePrivate, setHidePrivate] = useState(initialZalo.hidePrivate)
  const [savingZalo, setSavingZalo] = useState(false)
  const [testingZalo, setTestingZalo] = useState(false)
  const [zaloMessage, setZaloMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)

  // ---- Trạng thái độc lập: Gemini AI ----
  const [savedGemini, setSavedGemini] = useState(initialGemini)
  const [apiKey, setApiKey] = useState('')
  const [geminiEnabled, setGeminiEnabled] = useState(initialGemini.enabled)
  const [savingGemini, setSavingGemini] = useState(false)
  const [testingGemini, setTestingGemini] = useState(false)
  const [geminiMessage, setGeminiMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)

  const zaloDirty = !!token.trim() || !!groupId.trim() || zaloEnabled !== savedZalo.enabled || hidePrivate !== savedZalo.hidePrivate
  const geminiDirty = !!apiKey.trim() || geminiEnabled !== savedGemini.enabled
  const activeDirty = tab === 'zalo' ? zaloDirty : geminiDirty
  const activeSaving = tab === 'zalo' ? savingZalo : savingGemini
  const activeFormId = tab === 'zalo' ? ZALO_FORM_ID : GEMINI_FORM_ID

  // Cảnh báo khi rời trang nếu tab đang mở còn thông tin chưa lưu (bấm Lưu ở hộp thoại chỉ lưu đúng tab đó)
  useUnsavedChanges(activeDirty && !activeSaving, () => submitForm(activeFormId))

  async function submitZalo(e: FormEvent) {
    e.preventDefault()
    setZaloMessage(null)
    const t = token.trim()
    const g = groupId.trim()
    if (t && !/^\S{10,}$/.test(t)) {
      return setZaloMessage({ type: 'error', text: 'Token Zalo có vẻ chưa đúng (dán nguyên chuỗi token của bot, không có khoảng trắng).' })
    }
    setSavingZalo(true)
    try {
      await saveBotConfig({ token: t, groupId: g, enabled: zaloEnabled, hidePrivate }, user?.displayName ?? '')
      setSavedZalo((s) => ({ token: t || s.token, groupId: g || s.groupId, enabled: zaloEnabled, hidePrivate }))
      setToken('')
      setGroupId('')
      setZaloMessage({ type: 'success', text: 'Đã lưu cài đặt Bot Zalo.' })
    } catch (err) {
      console.error(err)
      setZaloMessage({ type: 'error', text: 'Lưu Bot Zalo thất bại. Vui lòng thử lại.' })
    } finally {
      setSavingZalo(false)
    }
  }

  async function submitGemini(e: FormEvent) {
    e.preventDefault()
    setGeminiMessage(null)
    const k = apiKey.trim()
    // Hỗ trợ mọi định dạng API Key của Google (cả "AQ.…" có dấu chấm lẫn "AIza…"), miễn không chứa khoảng trắng
    if (k && !/^\S{10,}$/.test(k)) {
      return setGeminiMessage({ type: 'error', text: 'API Key Gemini có vẻ chưa đúng (dán nguyên chuỗi key, không có khoảng trắng).' })
    }
    setSavingGemini(true)
    try {
      await saveGeminiConfig({ apiKey: k, enabled: geminiEnabled }, user?.displayName ?? '')
      setSavedGemini((s) => ({ apiKey: k || s.apiKey, enabled: geminiEnabled }))
      setApiKey('')
      setGeminiMessage({ type: 'success', text: 'Đã lưu cài đặt Gemini AI.' })
    } catch (err) {
      console.error(err)
      setGeminiMessage({ type: 'error', text: 'Lưu Gemini AI thất bại. Vui lòng thử lại.' })
    } finally {
      setSavingGemini(false)
    }
  }

  async function testZalo() {
    setZaloMessage(null)
    setTestingZalo(true)
    try {
      await sendBotText(savedZalo, '🔔 Thử bot Zalo của gia đình: tin báo ghi chú sẽ được gửi vào nhóm này.')
      setZaloMessage({ type: 'success', text: 'Đã gửi tin thử. Mở nhóm Zalo xem có tin không — không có thì token hoặc ID nhóm chưa đúng.' })
    } catch (err) {
      console.error(err)
      setZaloMessage({ type: 'error', text: 'Không gửi được (mất mạng?). Vui lòng thử lại.' })
    } finally {
      setTestingZalo(false)
    }
  }

  async function testGemini() {
    setGeminiMessage(null)
    setTestingGemini(true)
    try {
      const res = await testGeminiConnection(savedGemini.apiKey)
      setGeminiMessage({
        type: 'success',
        text: `Kết nối thành công! Tìm thấy ${res.total} model khả dụng. Ưu tiên dùng: ${res.recommended}${res.models.length > 1 ? ` (${res.models.join(', ')}…)` : ''}.`,
      })
    } catch (err) {
      console.error(err)
      setGeminiMessage({ type: 'error', text: err instanceof Error ? err.message : 'Không kết nối được tới Gemini. Vui lòng thử lại.' })
    } finally {
      setTestingGemini(false)
    }
  }

  const tabs: { value: Tab; label: string }[] = [
    { value: 'zalo', label: zaloDirty ? 'Bot Zalo •' : 'Bot Zalo' },
    { value: 'gemini', label: geminiDirty ? 'Gemini AI •' : 'Gemini AI' },
  ]

  const zaloReady = !!savedZalo.token && !!savedZalo.groupId
  const geminiReady = !!savedGemini.apiKey
  const subtitle =
    tab === 'zalo'
      ? `Bot Zalo: ${zaloReady ? (savedZalo.enabled ? 'Đang bật' : 'Đang tắt') : 'Chưa đủ token / ID nhóm'}`
      : `Gemini AI: ${geminiReady ? (savedGemini.enabled ? 'Đang bật' : 'Đang tắt') : 'Chưa nhập API Key'}`

  const activeMessage = tab === 'zalo' ? zaloMessage : geminiMessage

  return (
    <PageShell>
      <AppHeader title="Cài đặt gia đình" subtitle={subtitle} backTo="/family/manage" />
      <Segmented options={tabs} value={tab} onChange={setTab} />
      <div className={`${FIT_CLASS} space-y-3`}>
        {tab === 'zalo' ? (
          <>
            <form id={ZALO_FORM_ID} onSubmit={submitZalo} className="space-y-3" noValidate>
              <GlassPanel className={PANEL}>
                <CheckBox checked={zaloEnabled} onChange={setZaloEnabled} label="Gửi tin báo ghi chú vào nhóm Zalo" hint="Tạo / sửa / hoàn thành / xoá ghi chú" />
                <TextField
                  id="zalo-token"
                  label={savedZalo.token ? 'Token bot (đã lưu)' : 'Token bot'}
                  type="password"
                  autoComplete="off"
                  placeholder={savedZalo.token ? '********' : 'Dán token bot Zalo'}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
                <TextField
                  id="zalo-group"
                  label={savedZalo.groupId ? 'ID nhóm Zalo (đã lưu)' : 'ID nhóm Zalo'}
                  type="password"
                  autoComplete="off"
                  placeholder={savedZalo.groupId ? '********' : 'Dán ID nhóm (lấy bằng script trên máy tính)'}
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                />
                <p className={HINT}>Đã lưu thì chỉ hiện ********. Nhập mới để đổi, để trống là giữ nguyên.</p>
                <CheckBox checked={hidePrivate} onChange={setHidePrivate} label="Ẩn nội dung ghi chú gửi riêng" hint="Ghi chú chung của cả nhà vẫn ghi rõ nội dung" />
              </GlassPanel>
            </form>
            <Button variant="secondary" loading={testingZalo} disabled={!zaloReady || zaloDirty} onClick={testZalo}>
              Gửi tin thử
            </Button>
          </>
        ) : (
          <>
            <form id={GEMINI_FORM_ID} onSubmit={submitGemini} className="space-y-3" noValidate>
              <GlassPanel className={PANEL}>
                <CheckBox
                  checked={geminiEnabled}
                  onChange={setGeminiEnabled}
                  label="Tự động xác định đơn vị tính"
                  hint="Gọi Gemini 1 lần cho các món chưa có đơn vị trong ghi chú"
                />
                <TextField
                  id="gemini-key"
                  label={savedGemini.apiKey ? 'API Key Gemini (đã lưu)' : 'API Key Gemini'}
                  type="password"
                  autoComplete="off"
                  placeholder={savedGemini.apiKey ? '********' : 'Dán API key miễn phí từ Google AI Studio'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
                <p className={HINT}>Đã lưu thì chỉ hiện ********. Nên dùng key miễn phí (không gắn thẻ thanh toán); nhập mới để đổi, để trống là giữ nguyên.</p>
              </GlassPanel>
            </form>
            <Button variant="secondary" loading={testingGemini} disabled={!geminiReady || geminiDirty} onClick={testGemini}>
              Kiểm tra kết nối
            </Button>
          </>
        )}

        {activeMessage && <Alert type={activeMessage.type}>{activeMessage.text}</Alert>}
      </div>

      <FabGroup>
        <Fab
          type="submit"
          form={activeFormId}
          icon="save"
          label={tab === 'zalo' ? 'Lưu cài đặt Bot Zalo' : 'Lưu cài đặt Gemini AI'}
          loading={activeSaving}
          dirty={activeDirty}
        />
      </FabGroup>
    </PageShell>
  )
}

export function FamilySettingsPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton subtitle />
      <SegmentedSkeleton count={2} />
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
