import { Sparkles, Plane, ClipboardList, FolderKanban, Calendar, Network, Send, UserPlus, Users, Building2, Video } from 'lucide-react'
import { useAuthStore } from '@/core/auth/store/authStore'
import { useModulesStore } from '@/shared/store/modulesStore'
import { Card } from '@/shared/components/ui/Card'
import { ShapesCanvas } from '@/shared/components/three/ShapesCanvas'
import { InstructionVideoCard, useInstructionVideos } from '@/shared/components/InstructionVideos'

interface Feature {
  module: string
  icon: React.ComponentType<{ className?: string }>
  title: string
  desc: string
}

const FEATURES: Feature[] = [
  { module: 'vacation', icon: Plane, title: 'Отпуска', desc: 'Календарь, баланс дней, заявления и согласования' },
  { module: 'core', icon: Users, title: 'Работники', desc: 'Профили, отделы и оргструктура компании' },
  { module: 'projects', icon: FolderKanban, title: 'Проекты', desc: 'Проекты компании и ваши задачи в них' },
  { module: 'surveys', icon: ClipboardList, title: 'Опросы', desc: 'Опросы от HR и аналитика ответов' },
  { module: 'timesheet', icon: Calendar, title: 'Табель', desc: 'Учёт рабочего времени по форме Т-13' },
  { module: 'hierarchy', icon: Network, title: 'Иерархия', desc: 'Организационная структура компании' },
  { module: 'onboarding', icon: UserPlus, title: 'Онбординг', desc: 'Адаптация новых работников' },
  { module: 'mailing', icon: Send, title: 'Рассылки', desc: 'Уведомления и рассылки от HR' },
]

export function Dashboard() {
  const { user } = useAuthStore()
  const enabledModules = useModulesStore((s) => s.enabledModules)
  const badges = useModulesStore((s) => s.badges)
  const loaded = useModulesStore((s) => s.loaded)
  const features = FEATURES.filter((f) => f.module === 'core' || !loaded || enabledModules.has(f.module))
  const videos = useInstructionVideos()

  return (
    <div className="space-y-6">
      <div className="banner-3d relative flex min-h-[320px] items-center overflow-hidden rounded-2xl border border-border bg-card shadow-sm animate-slide-up">
        <div aria-hidden className="absolute inset-x-0 top-0 h-[3px] gradient-primary" />
        <ShapesCanvas className="absolute inset-0" density={0.85} />
        <div aria-hidden className="banner-3d-scrim pointer-events-none absolute inset-0" />
        <div className="relative flex flex-col gap-5 p-6 lg:flex-row lg:items-center lg:justify-between lg:p-7">
          <div className="flex min-w-0 items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl gradient-primary text-white shadow-lg shadow-primary/25 lg:h-14 lg:w-14">
              <Sparkles className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-widest text-primary/80">Кабинет работника</p>
              <h1 className="text-2xl font-extrabold tracking-tight text-foreground lg:text-[28px]">
                Добро пожаловать{user?.firstName ? `, ${user.firstName}` : ''}!
              </h1>
              <p className="mt-1.5 max-w-xl text-sm text-muted-foreground">
                Это общее пространство компании для работы с отпусками, документами, проектами и опросами — всё, что раньше требовало бумаг и хождения по кабинетам, теперь в одном месте.
              </p>
            </div>
          </div>
        </div>
      </div>

      <Card className="p-6 lg:p-8 animate-slide-up stagger-1">
        <div className="flex items-center gap-2.5 mb-1">
          <Building2 className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-base font-semibold">Что здесь есть</h2>
        </div>
        <p className="text-sm text-muted-foreground mb-5">Разделы доступны в меню слева — набор зависит от вашей роли</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => {
            const Icon = f.icon
            const badge = badges[f.module]
            return (
              <div key={f.module} className="flex items-start gap-3 rounded-xl border border-border/50 p-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Icon className="h-[18px] w-[18px]" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold">{f.title}</p>
                    {badge && (
                      <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                        {badge}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">{f.desc}</p>
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      {videos.length > 0 && (
        <Card className="p-6 lg:p-8 animate-slide-up stagger-2">
          <div className="flex items-center gap-2.5 mb-1">
            <Video className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-base font-semibold">Видеоинструкции</h2>
          </div>
          <p className="text-sm text-muted-foreground mb-5">Короткие видео о том, как работать в кабинете</p>
          <div className="grid gap-4 md:grid-cols-2">
            {videos.map((video) => (
              <InstructionVideoCard key={video.id} video={video} />
            ))}
          </div>
        </Card>
      )}
    </div>
  )
}
