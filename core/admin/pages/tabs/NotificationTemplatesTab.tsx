import { Bell } from 'lucide-react'
import { PageBanner } from '@/shared/components/PageBanner'
import { NotificationStudio } from '@/core/admin/components/notifications/NotificationStudio'

export function NotificationTemplatesTab() {
  return (
    <div className="space-y-6">
      <PageBanner
        icon={Bell}
        eyebrow="Настройки системы"
        title="Уведомления"
        subtitle="Конструктор шаблонов сообщений и писем с живым предпросмотром"
      />
      <NotificationStudio />
    </div>
  )
}
