import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Monitor, RotateCcw, Save, Smartphone, Text, Mail, ChevronDown, FileText } from 'lucide-react'
import { cn, getErrorMessage } from '@/shared/lib/utils'
import { Button } from '@/shared/components/ui/Button'
import { apiGet, apiPost, apiPut } from '@/shared/lib/apiClient'
import { substituteTemplate } from './templateText'
import { EmailPreview, type EmailPreviewHandle } from './EmailPreview'
import { TextPreview } from './TextPreview'
import { PushPreview } from './PushPreview'
import { TemplateList } from './TemplateList'
import { VariablePalette } from './VariablePalette'
import { SamplePanel } from './SamplePanel'
import { TemplateFields } from './TemplateFields'
import type { EmailPreview as EmailPreviewData, NotificationTemplate, TemplateContent } from './types'

const PREVIEW_DEBOUNCE_MS = 400
const IFRAME_READY_TIMEOUT_MS = 1600

type InsertTarget = { kind: 'iframe'; field: 'title' | 'body' } | { kind: 'form'; field: 'title' | 'body' } | null

export function NotificationStudio() {
  const [templates, setTemplates] = useState<NotificationTemplate[]>([])
  const [drafts, setDrafts] = useState<Record<string, TemplateContent>>({})
  const [selectedType, setSelectedType] = useState('')
  const [sampleEdit, setSampleEdit] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<EmailPreviewData | null>(null)
  const [previewType, setPreviewType] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [previewTab, setPreviewTab] = useState<'email' | 'text' | 'push'>('email')
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [saving, setSaving] = useState(false)
  const [fieldsOpen, setFieldsOpen] = useState(false)
  const [iframeReady, setIframeReady] = useState(false)
  const [requestSeq, setRequestSeq] = useState(0)

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const retryRef = useRef(0)
  const emailPreviewRef = useRef<EmailPreviewHandle>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const insertTargetRef = useRef<InsertTarget>(null)
  const saveRef = useRef<() => void>(() => {})

  const selected = templates.find(item => item.type === selectedType)
  const saved = selected && (selected.template || selected.defaults)
  const draft = selected && saved ? (drafts[selected.type] || saved) : undefined
  const variables = selected?.variables ?? []
  const varKeys = variables.map(item => item.key)
  const effectiveSample = { ...(selected?.sample ?? {}), ...sampleEdit }

  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const draftRef = useRef(draft)
  draftRef.current = draft
  const sampleEditRef = useRef(sampleEdit)
  sampleEditRef.current = sampleEdit
  const iframeReadyRef = useRef(iframeReady)
  iframeReadyRef.current = iframeReady

  const schedulePreview = useCallback((immediate = false) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    if (immediate) { setRequestSeq(seq => seq + 1); return }
    timerRef.current = setTimeout(() => setRequestSeq(seq => seq + 1), PREVIEW_DEBOUNCE_MS)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiGet<NotificationTemplate[]>('/admin/notification-templates')
      setTemplates(data)
      setSelectedType(current => (data.some(item => item.type === current) ? current : data[0]?.type || ''))
      schedulePreview(true)
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [schedulePreview])

  useEffect(() => {
    void load()
    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [load])

  useEffect(() => {
    if (!selectedRef.current || !draftRef.current) return
    const type = selectedRef.current.type
    const current = draftRef.current
    const sample = sampleEditRef.current
    let active = true
    setPreviewLoading(true)
    apiPost<EmailPreviewData>('/admin/notification-templates/preview', {
      type,
      title: current.title,
      body: current.body,
      ...(Object.keys(sample).length ? { sample } : {}),
    })
      .then(data => {
        if (!active) return
        retryRef.current = 0
        setPreview(data)
        setPreviewType(type)
        setPreviewFailed(false)
      })
      .catch(() => {
        if (!active) return
        setPreviewFailed(true)
        if (retryRef.current < 3) {
          retryRef.current += 1
          timerRef.current = setTimeout(() => setRequestSeq(seq => seq + 1), 1200)
        }
      })
      .finally(() => { if (active) setPreviewLoading(false) })
    return () => { active = false }
  }, [requestSeq])

  useEffect(() => {
    if (!preview || iframeReady) return
    const timer = setTimeout(() => { if (!iframeReadyRef.current) setFieldsOpen(true) }, IFRAME_READY_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [preview, iframeReady])

  const editDraft = (field: 'title' | 'body', value: string) => {
    if (!selected || !draft) return
    setDrafts(current => ({ ...current, [selected.type]: { ...draft, [field]: value } }))
    schedulePreview()
  }

  const selectType = (type: string) => {
    if (type === selectedType || saving) return
    setSelectedType(type)
    insertTargetRef.current = null
    retryRef.current = 0
    setPreviewFailed(false)
    schedulePreview(true)
  }

  const handleIframeFocus = (field: 'title' | 'body' | null) => {
    if (field) insertTargetRef.current = { kind: 'iframe', field }
  }

  const handleFormFocus = (field: 'title' | 'body') => {
    insertTargetRef.current = { kind: 'form', field }
  }

  const insertVariable = (chip: string) => {
    const target = insertTargetRef.current
    if (target?.kind === 'iframe') { emailPreviewRef.current?.insertVar(chip); return }
    const field = target?.field ?? 'body'
    const el = field === 'title' ? titleRef.current : bodyRef.current
    if (el && draft) {
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? start
      editDraft(field, el.value.slice(0, start) + chip + el.value.slice(end))
      requestAnimationFrame(() => {
        el.focus()
        el.setSelectionRange(start + chip.length, start + chip.length)
      })
      return
    }
    setFieldsOpen(true)
    requestAnimationFrame(() => {
      const mounted = field === 'title' ? titleRef.current : bodyRef.current
      const current = draftRef.current
      if (!mounted || !current) return
      editDraft(field, `${field === 'title' ? current.title : current.body}${chip}`)
      requestAnimationFrame(() => mounted.focus())
    })
  }

  const changeSample = (key: string, value: string) => {
    setSampleEdit(current => ({ ...current, [key]: value }))
    schedulePreview()
  }

  const resetSample = () => {
    if (!selected) return
    setSampleEdit(current => {
      const next = { ...current }
      selected.variables.forEach(item => delete next[item.key])
      return next
    })
    schedulePreview(true)
  }

  const save = async (reset = false) => {
    if (!selected || !draft) return
    setSaving(true)
    try {
      const data = await apiPut<NotificationTemplate[]>(`/admin/notification-templates/${selected.type}`, { template: reset ? null : draft })
      setTemplates(data)
      setDrafts(current => {
        const next = { ...current }
        delete next[selected.type]
        return next
      })
      toast.success(reset ? 'Стандартное содержание восстановлено' : 'Содержание уведомления сохранено')
      schedulePreview(true)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }
  saveRef.current = () => { void save() }

  const cancelDraft = () => {
    if (!selected) return
    setDrafts(current => {
      const next = { ...current }
      delete next[selected.type]
      return next
    })
    schedulePreview(true)
  }

  const retryPreview = () => {
    retryRef.current = 0
    setPreviewFailed(false)
    schedulePreview(true)
  }

  const dirty = !!draft && !!saved && (draft.title !== saved.title || draft.body !== saved.body)
  const previewStale = !!preview && !!selected && previewType !== selected.type
  const unknownVariables = draft
    ? [...`${draft.title} ${draft.body}`.matchAll(/{{\s*(\w+)\s*}}/g)].map(match => match[1]).filter(key => !varKeys.includes(key))
    : []
  const invalidSyntax = !!draft && /[{}]/.test(`${draft.title} ${draft.body}`.replace(/{{\s*(\w+)\s*}}/g, ''))
  const valid = !!draft?.title.trim() && !!draft?.body.trim() && draft.title.length <= 200 && draft.body.length <= 5000 && !unknownVariables.length && !invalidSyntax
  const sampleHasEdits = !!selected && selected.variables.some(item => Object.prototype.hasOwnProperty.call(sampleEdit, item.key))

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (dirty && valid && !saving) saveRef.current()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [dirty, valid, saving])

  if (loading) {
    return (
      <div className="flex justify-center py-16" role="status" aria-label="Загрузка шаблонов">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="space-y-3 rounded-xl border border-border bg-card p-6" role="alert">
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" onClick={() => void load()}>Повторить загрузку</Button>
      </div>
    )
  }

  if (!selected || !draft) {
    return <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Нет доступных шаблонов.</p>
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[240px_minmax(0,1fr)] 2xl:grid-cols-[240px_minmax(0,1fr)_300px]">
      <TemplateList templates={templates} drafts={drafts} selected={selectedType} disabled={saving} onSelect={selectType} />

      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex overflow-hidden rounded-lg border border-border" role="group" aria-label="Вид предпросмотра">
            {([['email', 'Письмо', Mail], ['text', 'Текст', Text], ['push', 'Push', Smartphone]] as const).map(([tab, label, Icon]) => (
              <button
                key={tab}
                type="button"
                aria-pressed={previewTab === tab}
                onClick={() => setPreviewTab(tab)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors',
                  previewTab === tab ? 'bg-primary text-primary-foreground' : 'bg-background text-foreground/80 hover:bg-muted',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {previewTab === 'email' && (
              <div className="inline-flex overflow-hidden rounded-lg border border-border" role="group" aria-label="Ширина предпросмотра">
                {([['desktop', 'Десктоп', Monitor], ['mobile', 'Мобильный', Smartphone]] as const).map(([mode, label, Icon]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={device === mode}
                    onClick={() => setDevice(mode)}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors',
                      device === mode ? 'bg-primary text-primary-foreground' : 'bg-background text-foreground/80 hover:bg-muted',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>
            )}
            {previewLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" role="status" aria-label="Обновляем предпросмотр" />}
          </div>
        </div>

        {previewTab !== 'push' && preview && (
          <p className="break-words text-sm">
            <span className="text-muted-foreground">Тема письма: </span>
            <span className="font-semibold">{substituteTemplate(draft.title, effectiveSample)}</span>
          </p>
        )}

        {previewTab === 'email' && (
          preview ? (
            <EmailPreview
              ref={emailPreviewRef}
              preview={preview}
              draft={draft}
              variables={variables}
              type={selected.type}
              device={device}
              stale={previewStale}
              onIframeEdit={editDraft}
              onIframeFocus={handleIframeFocus}
              onReady={() => setIframeReady(true)}
            />
          ) : previewFailed ? (
            <div className="mx-auto w-full max-w-[600px] space-y-3 rounded-xl border border-border bg-card p-4" role="status">
              <p className="text-xs text-muted-foreground">Предпросмотр письма недоступен. Подстановка переменных:</p>
              <p className="break-words text-sm font-semibold">{substituteTemplate(draft.title, effectiveSample)}</p>
              <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{substituteTemplate(draft.body, effectiveSample)}</p>
              <Button variant="outline" onClick={retryPreview}>Повторить предпросмотр</Button>
            </div>
          ) : (
            <div className="mx-auto flex h-[640px] w-full max-w-[600px] items-center justify-center rounded-xl border border-border bg-card" role="status" aria-label="Собираем предпросмотр письма">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          )
        )}

        {previewFailed && preview && (
          <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-amber-600 dark:text-amber-400">
            Предпросмотр не обновился — показано прошлое письмо.
            <button type="button" onClick={retryPreview} className="underline underline-offset-2 hover:text-foreground">Повторить</button>
          </p>
        )}

        {previewTab === 'text' && (
          preview ? (
            <TextPreview subject={substituteTemplate(draft.title, effectiveSample)} text={substituteTemplate(preview.text, effectiveSample)} />
          ) : (
            <div className="mx-auto flex h-[320px] w-full max-w-[600px] items-center justify-center rounded-xl border border-border bg-card" role="status" aria-label="Собираем текст письма">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          )
        )}

        {previewTab === 'push' && (
          <PushPreview title={substituteTemplate(draft.title, effectiveSample)} body={substituteTemplate(draft.body, effectiveSample)} />
        )}

        {previewTab === 'email' && (
          iframeReady ? (
            <p className="text-xs text-muted-foreground">
              Заголовок и основной текст редактируются кликом прямо в письме. Факты, календарь и кнопка заполняются данными события и не редактируются.
            </p>
          ) : (
            <p className="text-xs text-amber-600 dark:text-amber-400">Редактирование прямо в письме недоступно — используйте поля исходника ниже.</p>
          )
        )}

        <div className="rounded-xl border border-border bg-card">
          <button
            type="button"
            aria-expanded={fieldsOpen}
            onClick={() => setFieldsOpen(current => !current)}
            className="flex w-full items-center justify-between px-4 py-3 text-left"
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              <FileText className="h-4 w-4" />
              Исходник шаблона
              {dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" title="Есть несохранённые изменения" aria-hidden="true" />}
            </span>
            <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', fieldsOpen && 'rotate-180')} />
          </button>
          {fieldsOpen && (
            <div className="border-t border-border p-4">
              <TemplateFields
                draft={draft}
                variables={variables}
                unknown={unknownVariables}
                invalidSyntax={invalidSyntax}
                disabled={saving}
                titleRef={titleRef}
                bodyRef={bodyRef}
                onFocusField={handleFormFocus}
                onEdit={editDraft}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={saving || !dirty || !valid} onClick={() => void save()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Сохранить содержание
            <kbd className="ml-1 rounded border border-border bg-muted px-1 text-[10px] text-muted-foreground">⌘S</kbd>
          </Button>
          <Button variant="outline" disabled={saving || !dirty} onClick={cancelDraft}>Отменить изменения</Button>
          <Button variant="outline" disabled={saving || !selected.template} onClick={() => void save(true)}>
            <RotateCcw className="h-4 w-4" />
            Сбросить к стандартному
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          Изменения применяются к новым уведомлениям: в кабинете, письмах и push. Уже созданные уведомления сохраняют прежнее содержание. Рассылки настраиваются при создании рассылки.
        </p>
      </div>

      <div className="space-y-4">
        <VariablePalette variables={variables} unknown={unknownVariables} onInsert={insertVariable} />
        <SamplePanel
          variables={variables}
          sample={effectiveSample}
          hasEdits={sampleHasEdits}
          disabled={saving}
          onChange={changeSample}
          onReset={resetSample}
        />
      </div>
    </div>
  )
}
