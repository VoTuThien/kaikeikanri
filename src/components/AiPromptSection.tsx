import { Link } from 'react-router-dom'
import { GlassPanel } from './ui/GlassPanel'
import { Skeleton } from './ui/Skeleton'
import { SIZE } from './ui/sizes'
import { useAuth } from '../contexts/AuthContext'
import { useFamily } from '../contexts/FamilyContext'
import { promptsForApp, useFamilyAiPrompts, type AiPromptApp } from '../lib/aiPrompts'

// Mục "Prompt AI (chung cả gia đình)" dùng chung cho màn hình Cài đặt của mọi app con có gọi AI (Ghi chú, Chăm con...).
// Hỗ trợ không giới hạn số lượng prompt trong 1 app; chạm 1 dòng mở màn hình sửa / xem riêng (`AiPromptEditorPage`).

export function AiPromptSection({ app, basePath }: { app: AiPromptApp; basePath: string }) {
  const { user } = useAuth()
  const { current } = useFamily()
  const saved = useFamilyAiPrompts(user?.uid)
  const list = promptsForApp(app)
  const isOwner = current?.role === 'owner'

  if (list.length === 0) return null
  if (!saved) return <AiPromptSectionSkeleton count={list.length} />

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <h2 className={`${SIZE.sectionTitle} text-sm leading-6 font-semibold text-white/80`}>Prompt AI (chung cả nhà)</h2>
        <span className="text-xs leading-5 text-white/50">{isOwner ? 'Chủ gia đình sửa được' : 'Chỉ xem'}</span>
      </div>
      <GlassPanel className="divide-y divide-white/10 !p-0">
        {list.map((p) => {
          const custom = !!saved[p.id]
          return (
            <Link
              key={p.id}
              to={`${basePath}/${p.id}`}
              className="flex min-h-16 items-center gap-3 px-4 py-3 transition active:bg-white/10"
            >
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm leading-5 font-semibold text-white">{p.title}</span>
                  <span
                    className={`shrink-0 border px-1.5 py-0.5 text-[11px] leading-3 font-semibold ${
                      custom
                        ? 'border-amber-200/40 bg-amber-400/20 text-amber-100'
                        : 'border-white/20 bg-white/10 text-white/65'
                    }`}
                  >
                    {custom ? 'Đã tuỳ chỉnh' : 'Mặc định'}
                  </span>
                </span>
                <span className="block truncate text-xs leading-4 text-white/60">{p.description}</span>
              </span>
              <span className="shrink-0 text-xl leading-none text-white/40" aria-hidden="true">
                ›
              </span>
            </Link>
          )
        })}
      </GlassPanel>
    </div>
  )
}

export function AiPromptSectionSkeleton({ count = 1 }: { count?: number }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <Skeleton className={`${SIZE.sectionTitle} w-44`} />
        <Skeleton className="h-4 w-24" />
      </div>
      <GlassPanel className="divide-y divide-white/10 !p-0">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="flex min-h-16 items-center gap-3 px-4 py-3">
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-56" />
            </div>
            <Skeleton className="h-4 w-3" />
          </div>
        ))}
      </GlassPanel>
    </div>
  )
}
