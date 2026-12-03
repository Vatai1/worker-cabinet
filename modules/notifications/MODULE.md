# Модуль: Уведомления

## Основная информация

- **Код**: `notifications`
- **Категория**: `docs`
- **Маршрут**: `/notifications`
- **Иконка**: `Bell`
- **Сортировка**: 100
- **Описание**: Email-уведомления о событиях в системе

## Файловая структура

```
modules/notifications/
└── pages/
    └── Notifications.tsx
```

## API эндпоинты

**Файл**: `backend/src/routes/notifications.js` (73 строки)

| Метод | Путь | Роли | Описание |
|--------|------|------|----------|
| GET | `/api/notifications/my` | all | Мои уведомления (пагинация) |
| PATCH | `/api/notifications/my/:id/read` | all: своё | Прочитать уведомление |
| PATCH | `/api/notifications/my/read-all` | all | Прочитать все |
| GET | `/api/notifications/my/unread-count` | all | Количество непрочитанных |

## Роли и доступ

| Роль | Доступ |
|------|--------|
| employee | Свои уведомления |
| manager | Свои уведомления |
| hr | Свои уведомления |
| admin | Свои уведомления |
| onboarding | Заблокировано (BlockOnboardingRoute) |

## Особенности

- Уведомления создаются другими модулями через таблицу `notification_queue`
- Доставку (почта, push) выполняет воркер `backend/src/worker.js` — отдельный процесс на образе бэкенда; очередь — таблица `notification_queue`
- Содержание уведомлений (заголовок/текст с переменными `{{имя}}`) настраивает суперадминистратор в «Настройки системы → Уведомления» (`/admin/global?tab=notification-templates`) — студия `core/admin/components/notifications/` с редактированием прямо в живом письме, автодополнением переменных и демо-данными. API: `GET/PUT /admin/notification-templates`, `POST /admin/notification-templates/preview` (с `data-editable`-зонами и параметром `sample`)
- Календари в письмах (замещение на отпуске и другие) отмечают нерабочими выходные, праздники и переносы из таблицы `calendar_holidays` (тот же производственный календарь, что в отпусках; кэш в памяти на 10 минут — `preloadWorkingCalendar`)

## Зависимости

**Frontend**:
- `@/shared/lib/*`
- `@/shared/components/ui/*`
- `@/shared/store/modulesStore`

**Backend**:
- Таблица `notification_queue` (популируется другими сервисами)
- Таблица `modules` (settings.contentTemplates хранит кастомные шаблоны)
