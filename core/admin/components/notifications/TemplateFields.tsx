import { useState } from 'react'
import { cn } from '@/shared/lib/utils'
import { Input } from '@/shared/components/ui/Input'
import { Label } from '@/shared/components/ui/Label'
import type { TemplateContent, VariableMeta } from './types'

interface Props {
  draft: TemplateContent
  variables: VariableMeta[]
  unknown: string[]
  invalidSyntax: boolean
  disabled: boolean
  titleRef: React.RefObject<HTMLInputElement>
  bodyRef: React.RefObject<HTMLTextAreaElement>
  onFocusField: (field: 'title' | 'body') => void
  onEdit: (field: 'title' | 'body', value: string) => void
}

interface AutocompleteState {
  field: 'title' | 'body'
  items: VariableMeta[]
  index: number
}

function AutocompleteMenu({ items, index, onPick }: { items: VariableMeta[]; index: number; onPick: (key: string) => void }) {
  return (
    <ul
      role="listbox"
      aria-label="Подсказки переменных"
      className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-border bg-card p-1 shadow-lg"
    >
      {items.map((item, itemIndex) => (
        <li key={item.key}>
          <button
            type="button"
            role="option"
            aria-selected={itemIndex === index}
            onMouseDown={(event) => {
              event.preventDefault()
              onPick(item.key)
            }}
            className={cn(
              'flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-xs',
              itemIndex === index ? 'bg-primary/10 text-primary' : 'hover:bg-muted',
            )}
          >
            <span className="font-mono">{`{{${item.key}}}`}</span>
            <span className="text-muted-foreground">{item.label}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export function TemplateFields({ draft, variables, unknown, invalidSyntax, disabled, titleRef, bodyRef, onFocusField, onEdit }: Props) {
  const [ac, setAc] = useState<AutocompleteState | null>(null)

  const detect = (field: 'title' | 'body', value: string, caret: number) => {
    const match = /\{\{(\w*)$/.exec(value.slice(0, caret))
    if (!match) { setAc(null); return }
    const typed = match[1].toLowerCase()
    const items = variables.filter(item => item.key.toLowerCase().includes(typed))
    setAc(items.length ? { field, items, index: 0 } : null)
  }

  const apply = (key: string) => {
    if (!ac) return
    const el = ac.field === 'title' ? titleRef.current : bodyRef.current
    if (!el) return
    const value = el.value
    const caret = el.selectionStart ?? value.length
    const match = /\{\{\w*$/.exec(value.slice(0, caret))
    const start = caret - (match?.[0].length ?? 0)
    const next = value.slice(0, start) + `{{${key}}}` + value.slice(caret)
    onEdit(ac.field, next)
    setAc(null)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + key.length + 4, start + key.length + 4)
    })
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!ac) return
    if (event.key === 'ArrowDown') { event.preventDefault(); setAc({ ...ac, index: (ac.index + 1) % ac.items.length }); return }
    if (event.key === 'ArrowUp') { event.preventDefault(); setAc({ ...ac, index: (ac.index - 1 + ac.items.length) % ac.items.length }); return }
    if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); apply(ac.items[ac.index].key); return }
    if (event.key === 'Escape') { event.preventDefault(); setAc(null) }
  }

  const unknownList = Array.from(new Set(unknown))

  return (
    <div className="space-y-4">
      <div className="relative space-y-1.5">
        <div className="flex items-baseline justify-between">
          <Label htmlFor="notification-template-title">Заголовок / тема письма</Label>
          <span className="text-[11px] text-muted-foreground">{draft.title.length}/200</span>
        </div>
        <Input
          id="notification-template-title"
          ref={titleRef}
          value={draft.title}
          maxLength={200}
          disabled={disabled}
          onFocus={() => onFocusField('title')}
          onChange={(event) => {
            onEdit('title', event.target.value)
            detect('title', event.target.value, event.target.selectionStart ?? event.target.value.length)
          }}
          onKeyDown={handleKeyDown}
        />
        {ac?.field === 'title' && <AutocompleteMenu items={ac.items} index={ac.index} onPick={apply} />}
      </div>
      <div className="relative space-y-1.5">
        <div className="flex items-baseline justify-between">
          <Label htmlFor="notification-template-body">Текст уведомления</Label>
          <span className="text-[11px] text-muted-foreground">{draft.body.length}/5000</span>
        </div>
        <textarea
          id="notification-template-body"
          ref={bodyRef}
          rows={5}
          maxLength={5000}
          value={draft.body}
          disabled={disabled}
          onFocus={() => onFocusField('body')}
          onChange={(event) => {
            onEdit('body', event.target.value)
            detect('body', event.target.value, event.target.selectionStart ?? event.target.value.length)
          }}
          onKeyDown={handleKeyDown}
          className="w-full resize-y rounded-xl border border-input bg-background px-4 py-2.5 text-sm transition-all duration-200 placeholder:text-muted-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/15 focus-visible:border-primary/50 hover:border-muted-foreground/25 disabled:cursor-not-allowed disabled:opacity-50"
        />
        {ac?.field === 'body' && <AutocompleteMenu items={ac.items} index={ac.index} onPick={apply} />}
      </div>
      {(!draft.title.trim() || !draft.body.trim()) && (
        <p role="alert" className="text-xs text-destructive">Заполните заголовок и текст уведомления.</p>
      )}
      {!!unknownList.length && (
        <p role="alert" className="text-xs text-destructive">Неизвестные переменные: {unknownList.map(key => `{{${key}}}`).join(', ')}</p>
      )}
      {invalidSyntax && (
        <p role="alert" className="text-xs text-destructive">Используйте переменные в формате {'{{имя}}'}.</p>
      )}
    </div>
  )
}
