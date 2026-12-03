export interface TemplateContent {
  title: string
  body: string
}

export interface VariableMeta {
  key: string
  label: string
}

export interface NotificationTemplate {
  type: string
  name: string
  variables: VariableMeta[]
  defaults: TemplateContent
  template: TemplateContent | null
  sample: Record<string, string>
}

export interface EmailPreview {
  subject: string
  html: string
  text: string
  sample: Record<string, string>
}
