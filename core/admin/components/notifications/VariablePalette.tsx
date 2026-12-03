import type { VariableMeta } from './types'

interface Props {
  variables: VariableMeta[]
  unknown: string[]
  onInsert: (chip: string) => void
}

export function VariablePalette({ variables, unknown, onInsert }: Props) {
  const unknownList = Array.from(new Set(unknown))
  return (
    <div className="self-start rounded-xl border border-border bg-card p-3">
      <p className="px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Переменные</p>
      <p className="mt-1.5 px-1 text-xs text-muted-foreground">
        Клик вставляет переменную в позицию курсора — в письмо или в поля исходника. В письме начните печатать «&#123;&#123;» — подсказки появятся сами.
      </p>
      {!!unknownList.length && (
        <p role="alert" className="mt-2 rounded-lg bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
          Неизвестные переменные: {unknownList.map(key => `{{${key}}}`).join(', ')}
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {variables.map(item => (
          <button
            key={item.key}
            type="button"
            title={item.label}
            onClick={() => onInsert(`{{${item.key}}}`)}
            className="rounded-md border border-border bg-muted/40 px-2 py-1 font-mono text-xs text-foreground/90 transition-colors hover:bg-muted"
          >
            {`{{${item.key}}}`}
          </button>
        ))}
      </div>
    </div>
  )
}
