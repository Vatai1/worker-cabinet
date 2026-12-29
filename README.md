# Worker Cabinet

HR-система для сотрудников, руководителей и кадровой службы: отпуска, учёт рабочего времени, онбординг, документы и уведомления.

[Репозиторий в Gitea](https://git.ithlps.ru/t.agapitov/worker-cabinet) · [История изменений](CHANGELOG.md) · [Развёртывание](deploy/README.md)

## Возможности

| Раздел | Возможности |
| --- | --- |
| Сотрудники и организация | Профили, отделы, должности, навыки, справочники и визуальная иерархия |
| Отпуска | Заявки, согласование, замещение, остатки по годам, ограничения и производственный календарь |
| Табели | Месячный табель отдела, ежедневная отправка руководителем, принятие или возврат HR с причиной, импорт XLSX 0504421, экспорт XLSX и PDF |
| Уведомления | Уведомления в приложении, почта и Web Push, отдельный воркер доставки, журнал писем |
| Шаблоны уведомлений | Конструктор с редактированием в предпросмотре письма, переменными и демонстрационными данными |
| Онбординг | Назначение документов и шаблонов, контроль прохождения новым сотрудником |
| Документы | Хранение в MinIO, просмотр и интеграция с OnlyOffice |
| Другие модули | Проекты, опросы, база знаний, инвентарь, календарь и AI-ассистент |
| Чат | Государственный ИИ-чат (chat.sakhalin.gov.ru) внутри кабинета: тихий SSO по realm-сессии, вход во всплывающем окне с самозакрытием |

На отдел и месяц существует один табель. Отправленные и принятые дни закрыты для редактирования; возвращённый день руководитель может исправить и отправить повторно. Повторный импорт актуализирует существующий табель, импортированные дни считаются принятыми.

Шаблоны уведомлений настраивает суперадминистратор в разделе «Настройки системы → Уведомления». Настройки модулей хранятся в PostgreSQL.

## Технологии

- Интерфейс: React 18, TypeScript, Vite, Tailwind CSS, Zustand, React Router, React Flow.
- API: Node.js 26, Express, PostgreSQL, JWT, Swagger/OpenAPI 3.0.
- Файлы и документы: S3/MinIO, OnlyOffice, docxtemplater, ExcelJS и PDFKit.
- Уведомления: очередь в PostgreSQL, отдельный процесс доставки, SMTP и Web Push.
- Проверки: ESLint, TypeScript, Vitest, Playwright и встроенный тестовый раннер Node.js.

## Локальный запуск

Нужны Node.js **26.x**, npm и Docker с Compose v2. Команды ниже выполняются из корня проекта в Bash или совместимой оболочке; в Windows можно использовать WSL.

### 1. Получить код и установить зависимости

```bash
git clone https://git.ithlps.ru/t.agapitov/worker-cabinet.git
cd worker-cabinet
npm ci
npm --prefix backend ci
cp backend/.env.example backend/.env
```

Репозиторий закрытый: для клонирования требуется учётная запись Gitea с доступом к проекту.

### 2. Настроить окружение

Отредактируйте `backend/.env`:

| Переменные | Назначение |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Подключение к PostgreSQL; для локальной БД в Docker — `DB_HOST=localhost` |
| `JWT_SECRET` | Секрет подписи JWT; замените значение из примера |
| `FRONTEND_URL` | Установите `http://localhost:3000` вместо порта 5173 из примера |
| `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` | Подключение к MinIO; локальный адрес — `http://localhost:9000` |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_SECURE`, `MAIL_FROM` | Отправка почты; при необходимости задайте `MAIL_USER` и `MAIL_PASSWORD` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push |
| `ONLYOFFICE_URL`, `ONLYOFFICE_JWT_SECRET` | Подключение редактора документов |
| `KEYCLOAK_*` | Необязательная интеграция с Keycloak |

Полный пример переменных находится в [backend/.env.example](backend/.env.example). Без `MAIL_HOST` доставка писем отключена; без ключей VAPID отключён Web Push. Для базового запуска Keycloak, OnlyOffice и AI-сервисы не требуются.

Интерфейс использует `/api` и проксирует запросы через Vite на `http://localhost:5000`. Для другого адреса API задайте `VITE_API_BASE_URL` в корневом `.env.local` до запуска или сборки интерфейса.

### 3. Поднять PostgreSQL и MinIO

```bash
docker compose --env-file backend/.env -f deploy/docker-compose.dev-no-kc.yml up -d postgres minio
docker compose --env-file backend/.env -f deploy/docker-compose.dev-no-kc.yml ps
```

Дождитесь готовности сервисов. Значения из `backend/.env` используются и для создания контейнеров, и для подключения API.

### 4. Подготовить базу

```bash
npm run backend:migrate
npm run backend:seed
```

`seed` заполняет базу демонстрационными данными. Используйте отдельную локальную базу. При запуске API миграции также выполняются автоматически; S3-бакет создаётся при доступном MinIO.

### 5. Запустить приложение

Откройте три терминала в корне проекта:

```bash
npm run dev:frontend
```

```bash
npm run dev:backend
```

```bash
npm run dev:worker
```

Воркер нужен для доставки почты и push-уведомлений.

| Сервис | Адрес |
| --- | --- |
| Приложение | [localhost:3000](http://localhost:3000) |
| Проверка API | [localhost:5000/api/health](http://localhost:5000/api/health) |
| Swagger UI | [localhost:5000/api-docs](http://localhost:5000/api-docs) |
| OpenAPI JSON | [localhost:5000/api-docs.json](http://localhost:5000/api-docs.json) |
| Консоль MinIO | [localhost:9001](http://localhost:9001) |

Swagger UI и JSON-спецификация доступны только вне режима `production`.

Команда `npm run dev` запускает расширенное окружение: Docker-сервисы, интерфейс, API, воркер и mini-agent. Скрипт mini-agent сейчас ожидает отдельный проект в `/Users/vatai/mini-agent`, поэтому для нового рабочего места используйте запуск по отдельности, описанный выше.

## Роли и демонстрационные учётные записи

После `seed` пароль следующих пользователей — `password123`:

| Роль | Учётная запись | Назначение |
| --- | --- | --- |
| `employee` | `ivanov@example.com` | Личный кабинет сотрудника |
| `manager` | `petrov@example.com` | Управление отделом, согласования и табель |
| `hr` | `elena@example.com` | Кадровые процессы, справочники и проверка табелей |
| `admin` | `admin@example.com` | Администрирование |
| `superadmin` | `superadmin@example.com` | Глобальные настройки и шаблоны уведомлений |
| `onboarding` | — | Ограниченный доступ для прохождения онбординга |

## Проверки и тестирование

### Статические проверки и сборка

```bash
npm run lint
npm run typecheck
npm run build
```

После изменений интерфейса обязательны `lint` и `typecheck`. Сборка интерфейса сохраняется в `dist/`.

### Компонентные тесты

```bash
npm run test:components
```

### Тесты API

Для HTTP-интеграционных тестов нужны запущенный API и отдельная PostgreSQL с демонстрационными данными. При проверке файлов также нужен MinIO.

```bash
npm --prefix backend run test:all
```

Отдельный файл:

```bash
cd backend
node --test src/tests/timesheet.test.js
```

Адрес API можно изменить через `TEST_API_BASE_URL`; по умолчанию тесты используют `http://localhost:5000/api`. При ответах `429` учитывайте ограничения частоты запросов авторизации.

### Браузерные и визуальные тесты

```bash
npx playwright install chromium
npm run test:ci
npm run test:visual
```

Для браузерных сценариев с реальным API подготовьте сервер и тестовую базу; Playwright запускает Vite автоматически. Визуальные тесты табеля используют фиксированные данные и отдельный сервер на порту 4175. Интерактивный запуск тестов — `npm test`.

### CI (GitHub Actions)

Воркфлоу [`.github/workflows/ci.yml`](.github/workflows/ci.yml) запускается на каждый push в `main` и на каждый pull request и повторяет тестовый гейт `docker-build-push.sh`:

| Задание | Что делает |
| --- | --- |
| Фронтенд | `npm ci`, `lint`, `typecheck`, `test:components`, `build` |
| Бэкенд | `node --check` всех файлов `backend/src`, миграции и сид во временных PostgreSQL и MinIO, запуск API, `npm --prefix backend run test:all` |
| E2E | Тот же стек, `npx playwright install --with-deps chromium`, `npm run test:ci` |
| Визуальные тесты | `npm run test:visual` в образе `mcr.microsoft.com/playwright:v1.62.1-noble` с фиксированными шрифтами |
| Docker | Сборка `Dockerfile.frontend` и `Dockerfile.backend` без публикации |

Версия образа Playwright в `ci.yml` должна совпадать с версией `@playwright/test` в `package-lock.json`. Эталонные скриншоты `*-linux.png` перезаписываются ручным запуском воркфлоу с флагом «Визуальные тесты: перезаписать эталонные скриншоты»: обновлённые файлы приходят артефактом `visual-snapshots`, их нужно закоммитить. При падении бэкенда и E2E лог API, трасы и скриншоты прикрепляются артефактами.

## Развёртывание

Для разделённого окружения используются:

- [deploy/docker-compose.frontend.yml](deploy/docker-compose.frontend.yml) — интерфейс и nginx.
- [deploy/docker-compose.backend.yml](deploy/docker-compose.backend.yml) — API, воркер уведомлений и серверные сервисы.
- [deploy/.env.app.example](deploy/.env.app.example) и [deploy/.env.backend.example](deploy/.env.backend.example) — примеры конфигурации.

Общая документация размещена в [deploy/README.md](deploy/README.md). При подготовке окружения сверяйте команды с Compose-файлами в текущем репозитории.

Публикация образов — воркфлоу [`.github/workflows/docker.yml`](.github/workflows/docker.yml), запуск вручную во вкладке Actions. Он прогоняет тестовый гейт из `ci.yml`, затем собирает `Dockerfile.frontend` и `Dockerfile.backend` и публикует их в Docker Hub как `<пользователь>/worker-cabinet-<frontend|backend>:<версия из package.json>` и `:latest`, аналогично `docker-build-push.sh`. Нужны секреты репозитория `DOCKERHUB_USERNAME` и `DOCKERHUB_TOKEN`; пользователь Docker Hub задаётся переменной репозитория `DOCKERHUB_USER` (по умолчанию `vatai12`). Уже опубликованная версия не перезаписывается, если не включить `force_version`; `skip_tests` пропускает тестовый гейт.

Релиз — воркфлоу [`.github/workflows/release.yml`](.github/workflows/release.yml), запуск вручную на `main` с выбором `patch` / `minor` / `major`. Он поднимает версию в корневом и backend `package.json` и lockfile, добавляет в `CHANGELOG.md` заголовок `## X.Y.Z — дата` (пункты из секции `## Unreleased` плюс черновик по коммитам с прошлой версии: «Новое», «Исправления», «Прочее»), коммитит `chore: bump version to X.Y.Z, changelog`, пушит в `main`, прогоняет тестовый гейт на этом коммите и публикует образы. Секреты Docker Hub нужны заранее — без них релиз не начнётся. Черновик в `CHANGELOG.md` можно поправить следующим коммитом.

## Структура проекта

```text
worker-cabinet/
├── backend/
│   ├── public/          Swagger UI
│   └── src/
│       ├── config/      База, S3, Swagger и шаблоны уведомлений
│       ├── db/          Миграции и демонстрационные данные
│       ├── routes/      Маршруты API
│       ├── lib/         Общая серверная логика и доставка уведомлений
│       ├── templates/   HTML-шаблоны писем
│       ├── tests/       Серверные тесты
│       ├── server.js    API-сервер
│       └── worker.js    Воркер доставки уведомлений
├── core/                Авторизация, сотрудники, настройки и администрирование
├── modules/             Бизнес-модули
├── shared/              Общие компоненты, API-клиент, утилиты и типы
├── e2e/                 Браузерные и визуальные тесты
├── deploy/              Compose-файлы и nginx
├── docker/              Конфигурация инфраструктуры и агентов
└── scripts/             Вспомогательные скрипты
```

Подробности отдельных модулей: [уведомления](modules/notifications/MODULE.md), [табели](modules/timesheet/MODULE.md). Правила работы с кодом — в [AGENTS.md](AGENTS.md).
