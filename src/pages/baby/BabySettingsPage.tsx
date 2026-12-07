import { AppHeader, AppHeaderSkeleton } from '../../components/AppHeader'
import { AiPromptSection, AiPromptSectionSkeleton } from '../../components/AiPromptSection'
import { PageShell, ScrollArea } from '../../components/PageShell'
import { GlassPanel } from '../../components/ui/GlassPanel'
import { Skeleton } from '../../components/ui/Skeleton'
import { SIZE } from '../../components/ui/sizes'
import { useBaby } from './data/BabyContext'

// Cài đặt của app Chăm con (/baby/settings):
// - Quản lý các Prompt AI của app Chăm con (chung của cả gia đình; chỉ chủ gia đình sửa / reset, thành viên khác chỉ xem).

const PANEL_CLASS = '!p-5'
const INFO_HEIGHT = 'h-18'

export function BabySettingsPage() {
  const { loading } = useBaby()
  if (loading) return <BabySettingsPageSkeleton />

  return (
    <PageShell>
      <AppHeader title="Cài đặt" backTo="/baby" />
      <ScrollArea className="space-y-4 pb-4">
        <AiPromptSection app="baby" basePath="/baby/settings/prompt" />
        <GlassPanel className={`${PANEL_CLASS} space-y-1 text-sm leading-6 text-white/70`}>
          <h2 className={`${SIZE.sectionTitle} text-base leading-6 font-semibold text-white`}>Trợ lý AI ăn dặm</h2>
          <p className={INFO_HEIGHT}>
            Các quy tắc Prompt AI được lưu riêng theo từng gia đình. Chủ gia đình có thể chỉnh sửa cho hợp thói quen nấu ăn của nhà mình hoặc đặt lại mặc định bất kỳ lúc nào.
          </p>
        </GlassPanel>
      </ScrollArea>
    </PageShell>
  )
}

export function BabySettingsPageSkeleton() {
  return (
    <PageShell>
      <AppHeaderSkeleton />
      <ScrollArea className="space-y-4 !overflow-hidden">
        <AiPromptSectionSkeleton count={3} />
        <GlassPanel className={`${PANEL_CLASS} space-y-1`}>
          <Skeleton className={`${SIZE.sectionTitle} w-44`} />
          <Skeleton className={`${INFO_HEIGHT} w-full`} />
        </GlassPanel>
      </ScrollArea>
    </PageShell>
  )
}
