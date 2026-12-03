import { useMemo, useState } from 'react'
import { Bell, Bug, CalendarDays, ClipboardList, FileText, GraduationCap, Plane, Search } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Input } from '@/shared/components/ui/Input'
import type { NotificationTemplate, TemplateContent } from './types'

const GROUPS = [
  { name: 'Отпуск', icon: Plane, match: (type: string) => type.startsWith('vacation_') },
  { name: 'Обратная связь', icon: Bug, match: (type: string) => type.startsWith('bug_report_') },
  { name: 'Документы', icon: FileText, match: (type: string) => type === 'document_assigned' },
  { name: 'Опросы', icon: ClipboardList, match: (type: string) => type === 'survey_assigned' },
  { name: 'Адаптация', icon: GraduationCap, match: (type: string) => type === 'onboarding_task' },
  { name: 'Табель', icon: CalendarDays, match: (type: string) => type.startsWith('timesheet_') },
]
const OTHER_GROUP = { name: 'Прочее', icon: Bell }

interface Props {
  templates: NotificationTemplate[]
  drafts: Record<string, TemplateContent>
  selected: string
  disabled: boolean
  onSelect: (type: string) => void
}

export function TemplateList({ templates, drafts, selected, disabled, onSelect }: Props) {
  const [search, setSearch] = useState('')

  const groups = useMemo(() => {
    const query = search.trim().toLowerCase()
    const filtered = query ? templates.filter(item => item.name.toLowerCase().includes(query)) : templates
    const grouped = GROUPS.map(group => ({ ...group, items: filtered.filter(item => group.match(item.type)) })).filter(group => group.items.length > 0)
    const claimed = new Set(grouped.flatMap(group => group.items.map(item => item.type)))
    const rest = filtered.filter(item => !claimed.has(item.type))
    if (rest.length > 0) grouped.push({ ...OTHER_GROUP, match: () => true, items: rest })
    return grouped
  }, [templates, search])

  const draftsCount = templates.filter(item => drafts[item.type]).length

  return (
    <div className="space-y-3 self-start rounded-xl border border-border bg-card p-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Типы уведомлений</p>
        {draftsCount > 0 && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
            черновики: {draftsCount}
          </span>
        )}
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          placeholder="Поиск типа"
          className="pl-9"
          disabled={disabled}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Поиск типа уведомления"
        />
      </div>
      <div className="max-h-[620px] space-y-3 overflow-auto pr-1">
        {groups.map(group => {
          const Icon = group.icon
          return (
            <div key={group.name} className="space-y-0.5">
              <p className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/70">
                <Icon className="h-3.5 w-3.5" />
                {group.name}
              </p>
              {group.items.map(item => {
                const isActive = item.type === selected
                const hasDraft = !!drafts[item.type]
                const isSaved = !!item.template
                return (
                  <button
                    key={item.type}
                    type="button"
                    disabled={disabled}
                    onClick={() => onSelect(item.type)}
                    aria-current={isActive || undefined}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                      isActive ? 'bg-primary/10 font-medium text-primary' : 'text-foreground/80 hover:bg-muted',
                      disabled && 'opacity-60',
                    )}
                  >
                    <span className="truncate">{item.name}</span>
                    {hasDraft ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="Есть несохранённый черновик" aria-hidden="true" />
                    ) : isSaved ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" title="Сохранён свой шаблон" aria-hidden="true" />
                    ) : null}
                  </button>
                )
              })}
            </div>
          )
        })}
        {groups.length === 0 && <p className="px-2 py-4 text-sm text-muted-foreground">Ничего не найдено.</p>}
      </div>
    </div>
  )
}
