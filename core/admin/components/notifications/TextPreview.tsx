interface Props {
  subject: string
  text: string
}

export function TextPreview({ subject, text }: Props) {
  return (
    <div className="mx-auto w-full max-w-[600px] space-y-3">
      <p className="break-words text-sm">
        <span className="text-muted-foreground">Тема письма: </span>
        <span className="font-semibold">{subject}</span>
      </p>
      <pre className="max-h-[600px] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-card p-4 text-sm text-foreground">
        {text}
      </pre>
    </div>
  )
}
