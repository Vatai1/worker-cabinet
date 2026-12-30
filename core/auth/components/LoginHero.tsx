import { Logo } from '@/shared/components/brand/Logo'
import { cn } from '@/shared/lib/utils'

export const DEFAULT_LOGIN_TITLE = 'Личный кабинет работника'
export const DEFAULT_LOGIN_SUBTITLE = 'Единая платформа для управления персоналом, отпусками и документами'

export function LoginHero({ title, subtitle, className }: { title: string; subtitle: string; className?: string }) {
  return (
    <div className={cn('max-w-xl', className)}>
      <Logo size="lg" showText={false} className="mb-6" />
      <h1 className="mb-4 text-4xl font-extrabold leading-tight">{title || DEFAULT_LOGIN_TITLE}</h1>
      <p className="text-lg leading-relaxed text-muted-foreground">{subtitle || DEFAULT_LOGIN_SUBTITLE}</p>
    </div>
  )
}
