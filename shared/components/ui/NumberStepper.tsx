import * as React from 'react'
import { Minus, Plus } from 'lucide-react'
import { cn } from '@/shared/lib/utils'

export interface NumberStepperProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'min' | 'max'> {
  value: number | null
  onChange: (value: number) => void
  min: number
  max: number
  step?: number
  decreaseLabel?: string
  increaseLabel?: string
}

const BUTTON_CLASS = 'flex w-6 shrink-0 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground active:bg-muted disabled:cursor-not-allowed disabled:hover:bg-transparent motion-reduce:transition-none'
const INPUT_CLASS = 'h-full min-w-0 flex-1 border-x border-border/60 bg-background text-center text-xs font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'

export const NumberStepper = React.forwardRef<HTMLInputElement, NumberStepperProps>(
  ({ value, onChange, min, max, step = 1, decreaseLabel = 'Уменьшить', increaseLabel = 'Увеличить', disabled, className, ...props }, ref) => {
    const shift = (direction: number) => onChange(Math.min(max, Math.max(min, (value ?? min) + direction * step)))
    return (
      <div
        className={cn(
          'flex h-8 items-stretch overflow-hidden rounded-lg border border-input bg-card shadow-sm transition-all duration-150 hover:border-muted-foreground/25 focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15 motion-reduce:transition-none',
          disabled && 'opacity-60',
          className
        )}
      >
        <button type="button" tabIndex={-1} aria-label={decreaseLabel} disabled={disabled} onClick={() => shift(-1)} className={BUTTON_CLASS}>
          <Minus aria-hidden="true" className="h-3 w-3" />
        </button>
        <input
          ref={ref}
          type="number"
          min={min}
          max={max}
          step={step}
          value={value ?? ''}
          disabled={disabled}
          onChange={event => onChange(event.target.value === '' ? min : Number(event.target.value))}
          className={INPUT_CLASS}
          {...props}
        />
        <button type="button" tabIndex={-1} aria-label={increaseLabel} disabled={disabled} onClick={() => shift(1)} className={BUTTON_CLASS}>
          <Plus aria-hidden="true" className="h-3 w-3" />
        </button>
      </div>
    )
  }
)
NumberStepper.displayName = 'NumberStepper'
