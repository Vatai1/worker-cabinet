import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { cn } from '@/shared/lib/utils'
import { buildPreviewDoc } from './previewBridge'
import type { EmailPreview as EmailPreviewData, TemplateContent, VariableMeta } from './types'

interface Props {
  preview: EmailPreviewData | null
  draft: TemplateContent
  variables: VariableMeta[]
  type: string
  device: 'desktop' | 'mobile'
  stale?: boolean
  onIframeEdit: (field: 'title' | 'body', text: string) => void
  onIframeFocus: (field: 'title' | 'body' | null) => void
  onReady: () => void
}

export interface EmailPreviewHandle {
  insertVar: (value: string) => void
}

export const EmailPreview = forwardRef<EmailPreviewHandle, Props>(function EmailPreview(
  { preview, draft, variables, type, device, stale = false, onIframeEdit, onIframeFocus, onReady },
  ref,
) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [doc, setDoc] = useState('')
  const [editing, setEditing] = useState(false)
  const docTypeRef = useRef('')
  const draftRef = useRef(draft)
  draftRef.current = draft
  const variablesRef = useRef(variables)
  variablesRef.current = variables
  const editRef = useRef(onIframeEdit)
  editRef.current = onIframeEdit
  const focusRef = useRef(onIframeFocus)
  focusRef.current = onIframeFocus
  const readyRef = useRef(onReady)
  readyRef.current = onReady

  useEffect(() => {
    if (!preview) { setDoc(''); docTypeRef.current = ''; return }
    if (editing && docTypeRef.current === type) {
      iframeRef.current?.contentWindow?.postMessage({ source: 'wc-studio', command: 'sync', title: draftRef.current.title, body: draftRef.current.body }, '*')
      return
    }
    setDoc(buildPreviewDoc(preview.html, variablesRef.current))
    docTypeRef.current = type
    setEditing(false)
  }, [preview, editing, type])

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return
      const data = event.data as { source?: string; type?: string; field?: string; text?: string }
      if (!data || data.source !== 'wc-preview') return
      if (data.type === 'ready') { readyRef.current(); return }
      if (data.type === 'edit' && (data.field === 'title' || data.field === 'body')) editRef.current(data.field, data.text ?? '')
      if (data.type === 'focus' && (data.field === 'title' || data.field === 'body')) { setEditing(true); focusRef.current(data.field) }
      if (data.type === 'blur') { setEditing(false); focusRef.current(null) }
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  }, [])

  useImperativeHandle(ref, () => ({
    insertVar: (value: string) => { iframeRef.current?.contentWindow?.postMessage({ source: 'wc-studio', command: 'insert', value }, '*') },
  }), [])

  return (
    <div className={cn('relative mx-auto w-full transition-opacity', device === 'mobile' ? 'max-w-[375px]' : 'max-w-[600px]', stale && 'pointer-events-none opacity-40')}>
      {stale && (
        <div className="absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-full bg-background/95 px-3 py-1 text-xs text-muted-foreground shadow-sm" role="status">
          Собираем письмо…
        </div>
      )}
      <iframe
        ref={iframeRef}
        title="Живой предпросмотр письма"
        aria-label="Живой предпросмотр письма, заголовок и текст редактируются кликом"
        sandbox="allow-scripts"
        srcDoc={doc}
        className="h-[640px] w-full rounded-xl border border-border bg-card"
      />
    </div>
  )
})
