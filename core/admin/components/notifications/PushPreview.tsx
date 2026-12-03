import { Bell } from 'lucide-react'

interface Props {
  title: string
  body: string
}

export function PushPreview({ title, body }: Props) {
  return (
    <div className="mx-auto w-full max-w-[420px] space-y-3">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-lg">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Bell className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <p className="truncate text-sm font-semibold">{title}</p>
              <span className="shrink-0 text-xs text-muted-foreground">сейчас</span>
            </div>
            <p className="mt-0.5 line-clamp-4 whitespace-pre-wrap break-words text-sm text-muted-foreground">{body}</p>
            <p className="mt-1.5 text-[11px] uppercase tracking-wide text-muted-foreground/70">Личный кабинет работника</p>
          </div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Так уведомление выглядит в push и в списке кабинета: тот же заголовок и текст, что в письме.</p>
    </div>
  )
}
