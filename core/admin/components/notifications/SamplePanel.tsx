import { RotateCcw } from 'lucide-react'
import { Input } from '@/shared/components/ui/Input'
import { Label } from '@/shared/components/ui/Label'
import type { VariableMeta } from './types'

const DATE_VARIABLES = new Set(['startDate', 'endDate', 'deadline', 'date'])
const DAY_MONTH_YEAR = /^(\d{2})\.(\d{2})\.(\d{4})$/
const INPUT_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function toInputDate(value: string) {
  const match = DAY_MONTH_YEAR.exec(value)
  return match ? `${match[3]}-${match[2]}-${match[1]}` : ''
}

function fromInputDate(value: string) {
  const match = INPUT_DATE.exec(value)
  return match ? `${match[3]}.${match[2]}.${match[1]}` : ''
}

interface Props {
  variables: VariableMeta[]
  sample: Record<string, string>
  hasEdits: boolean
  disabled: boolean
  onChange: (key: string, value: string) => void
  onReset: () => void
}

export function SamplePanel({ variables, sample, hasEdits, disabled, onChange, onReset }: Props) {
  return (
    <div className="self-start rounded-xl border border-border bg-card p-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Демо-данные</p>
        <button
          type="button"
          disabled={disabled || !hasEdits}
          onClick={onReset}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          как в образце
        </button>
      </div>
      <p className="mt-1.5 px-1 text-xs text-muted-foreground">Значения подставляются в письмо, чтобы увидеть его глазами получателя.</p>
      <div className="mt-2.5 space-y-2">
        {variables.map(item => (
          <div key={item.key} className="space-y-1">
            <Label htmlFor={`sample-${item.key}`}>{item.label}</Label>
            {DATE_VARIABLES.has(item.key) ? (
              <Input
                id={`sample-${item.key}`}
                type="date"
                value={toInputDate(sample[item.key] ?? '')}
                disabled={disabled}
                onChange={(event) => onChange(item.key, fromInputDate(event.target.value))}
              />
            ) : (
              <Input
                id={`sample-${item.key}`}
                value={sample[item.key] ?? ''}
                maxLength={200}
                disabled={disabled}
                onChange={(event) => onChange(item.key, event.target.value)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
