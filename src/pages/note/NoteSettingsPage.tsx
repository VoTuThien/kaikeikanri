import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { AiPromptSection, AiPromptSectionSkeleton } from '../../components/AiPromptSection'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { Alert } from '../../components/ui/Alert'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { Select } from '../../components/ui/Select'
import { Skeleton } from '../../components/ui/Skeleton'
import { TextFieldSkeleton } from '../../components/ui/TextField'
import { SIZE } from '../../components/ui/sizes'
import { saveNoteSettings } from './data/api'
import { useNote } from './data/NoteContext'

// Cài đặt của app Ghi chú (/note/settings):
// - Cá nhân: quỹ chọn sẵn khi nạp / rút ở màn hình Xem ghi chú (chọn là lưu ngay).
// - Gia đình: Prompt AI (chung cả nhà; chỉ chủ gia đình sửa / reset, thành viên khác chỉ xem).

const PANEL_CLASS = '!p-5'
const INFO_HEIGHT = 'h-18'

export function NoteSettingsPage() {
  const { loading } = useNote()
  if (loading) return <NoteSettingsPageSkeleton />
  return <Settings />
}

function Settings() {
  const { actor, funds, settings } = useNote()
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)
  // Quỹ đã chọn bị xoá thì coi như chưa chọn
  const value = funds.some((f) => f.id === settings.defaultFundId) ? settings.defaultFundId! : ''

  function change(id: string) {
    setMessage(null)
    saveNoteSettings(actor.uid, { defaultFundId: id || null })
      .then(() => {
        const fund = funds.find((f) => f.id === id)
        setMessage({ type: 'success', text: fund ? `Đã chọn ${fund.name} làm quỹ mặc định.` : 'Đã bỏ quỹ mặc định.' })
      })
      .catch((err) => {
        console.error(err)
        setMessage({ type: 'error', text: 'Lưu thất bại. Vui lòng thử lại.' })
      })
  }

  return (
    <PageShell>
      <AppHeader title="Cài đặt" backTo="/note" />
      <ScrollArea className="space-y-4 pb-4">
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2 px-1">
            <h2 className={`${SIZE.sectionTitle} text-sm leading-6 font-semibold text-white/80`}>Cá nhân</h2>
            <span className="text-xs leading-5 text-white/50">Riêng tài khoản của bạn</span>
          </div>
          <GlassPanel className={`${PANEL_CLASS} space-y-3`}>
            {funds.length === 0 ? (
              <p className="text-sm leading-5 text-white/70">
                Chưa có nhóm quỹ nào.{' '}
                <Link to="/fund/groups/new" className="font-semibold text-fuchsia-200 underline">
                  Tạo nhóm quỹ
                </Link>{' '}
                để nạp / rút tiền khi xem ghi chú.
              </p>
            ) : (
              <Select id="note-default-fund" label="Quỹ mặc định khi nạp / rút" value={value} onChange={(e) => change(e.target.value)}>
                <option value="">Không chọn (dùng quỹ đầu tiên)</option>
                {funds.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.icon} {f.name}
                  </option>
                ))}
              </Select>
            )}
            {message && <Alert type={message.type}>{message.text}</Alert>}
          </GlassPanel>
        </div>

        <AiPromptSection app="note" basePath="/note/settings/prompt" />

        <GlassPanel className={`${PANEL_CLASS} space-y-1 text-sm leading-6 text-white/70`}>
          <h2 className={`${SIZE.sectionTitle} text-base leading-6 font-semibold text-white`}>Nạp / rút khi xem ghi chú</h2>
          <p className={INFO_HEIGHT}>
            Ở màn hình Xem ghi chú, ô chọn quỹ được chọn sẵn quỹ này. Nội dung ghi chú được dùng làm ghi chú của giao dịch, xem lại ở Tra cứu
            của app Quỹ.
          </p>
        </GlassPanel>
      </ScrollArea>
    </PageShell>
  )
}

export function NoteSettingsPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton />
      <ScrollArea className="space-y-4 !overflow-hidden">
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <Skeleton className={`${SIZE.sectionTitle} w-20`} />
            <Skeleton className="h-4 w-32" />
          </div>
          <GlassPanel className={`${PANEL_CLASS} space-y-3`}>
            <TextFieldSkeleton />
          </GlassPanel>
        </div>
        <AiPromptSectionSkeleton count={1} />
        <GlassPanel className={`${PANEL_CLASS} space-y-1`}>
          <Skeleton className={`${SIZE.sectionTitle} w-48`} />
          <Skeleton className={`${INFO_HEIGHT} w-full`} />
        </GlassPanel>
      </ScrollArea>
    </PageShell>
  )
}
