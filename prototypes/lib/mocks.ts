import { icon, type IconName } from './icons'
import type { Palette } from './theme'

const CARD = 'rounded-2xl border border-border/50 bg-card text-card-foreground shadow-sm section-card'
const BUTTON = 'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 interactive gradient-primary text-white shadow-md shadow-primary/15 hover:shadow-lg hover:shadow-primary/25 hover:brightness-110 active:brightness-100 h-12 rounded-xl px-6'
const INPUT = 'flex h-11 w-full rounded-xl border border-input bg-background px-4 py-2 text-sm transition-all duration-200 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/15 focus-visible:border-primary/50 hover:border-muted-foreground/25 disabled:cursor-not-allowed disabled:opacity-50'
const LABEL = 'text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70'
const MEDALLION = 'flex shrink-0 items-center justify-center gradient-primary text-white shadow-lg shadow-primary/25 h-12 w-12 rounded-2xl lg:h-14 lg:w-14'
const GHOST_ICON = 'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-200 hover:bg-muted/60 hover:text-foreground interactive h-8 w-8 rounded-xl'

const FEATURES: Array<[IconName, string, string]> = [
  ['plane', 'Отпуска', 'Календарь, баланс дней, заявления и согласования'],
  ['users', 'Работники', 'Профили, отделы и оргструктура компании'],
  ['folder-kanban', 'Проекты', 'Проекты компании и ваши задачи в них'],
  ['clipboard-list', 'Опросы', 'Опросы от HR и аналитика ответов'],
  ['calendar', 'Табель', 'Учёт рабочего времени по форме Т-13'],
  ['network', 'Иерархия', 'Организационная структура компании'],
]

const NAV: Array<[string, Array<[IconName, string]>]> = [
  ['Основное', [['layout-dashboard', 'Дашборд'], ['bot', 'Ассистент'], ['user', 'Профиль'], ['network', 'Иерархия']]],
  ['Работа', [['plane', 'Отпуск'], ['users', 'Работники'], ['building-2', 'Отделы'], ['folder-kanban', 'Проекты'], ['calendar', 'Календарь']]],
]

const KPI: Array<[string, string, string]> = [
  ['Дней отпуска', '18', 'доступно в этом году'],
  ['В работе', '2', 'заявления на согласовании'],
  ['Опросов', '1', 'ждёт вашего ответа'],
  ['Проектов', '3', 'вы участник'],
]

const REQUESTS: Array<[string, string, string, string]> = [
  ['Отпуск', '12 августа – 26 августа · 14 дней', 'На согласовании', 'bg-amber-500/15 text-amber-700 dark:text-amber-400'],
  ['Отгул', '2 августа · 1 день', 'Согласовано', 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'],
  ['Отпуск', '3 июня – 16 июня · 14 дней', 'Использован', 'bg-muted text-muted-foreground'],
  ['Перенос отпуска', 'с 1 июля на 12 августа', 'Отклонено', 'bg-destructive/15 text-destructive'],
]

function loginCard(extra = ''): string {
  return `
    <div class="w-full max-w-md animate-fade-in relative backdrop-blur-sm ${CARD} ${extra}">
      <div class="flex flex-col p-6 space-y-2 text-center pb-8">
        <div class="mx-auto w-16 h-16 gradient-primary rounded-2xl flex items-center justify-center mb-4 text-white">${icon('user', 'w-8 h-8')}</div>
        <h3 class="text-3xl font-bold leading-none tracking-tight bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent">Личный кабинет</h3>
        <p class="text-sm text-muted-foreground text-base">Введите свои учетные данные для входа</p>
      </div>
      <div class="p-6 pt-0">
        <form class="space-y-5">
          <div class="space-y-2">
            <label class="${LABEL}" for="proto-email">Email</label>
            <input id="proto-email" class="${INPUT}" type="email" placeholder="ivanov@example.com" autocomplete="off">
          </div>
          <div class="space-y-2">
            <label class="${LABEL}" for="proto-password">Пароль</label>
            <input id="proto-password" class="${INPUT}" type="password" placeholder="••••••••" autocomplete="current-password">
          </div>
          <button type="submit" class="${BUTTON} w-full">Войти</button>
        </form>
        <p class="mt-6 text-xs text-center text-muted-foreground">Это прототип — форма ничего не отправляет</p>
      </div>
    </div>`
}

function welcomeBanner(): string {
  return `
    <div class="relative overflow-hidden rounded-2xl border border-border bg-card shadow-sm animate-slide-up">
      <div class="absolute inset-x-0 top-0 h-[3px] gradient-primary"></div>
      <div class="pointer-events-none absolute -top-16 -right-16 h-56 w-56 rounded-full bg-primary/10 blur-3xl"></div>
      <div class="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between p-6 lg:p-7">
        <div class="flex min-w-0 items-start gap-4">
          <div class="${MEDALLION}">${icon('sparkles', 'h-6 w-6')}</div>
          <div class="min-w-0">
            <p class="mb-1 text-[11px] font-semibold uppercase tracking-widest text-primary/80">Кабинет работника</p>
            <h1 class="font-extrabold tracking-tight text-foreground text-2xl lg:text-[28px]">Добро пожаловать, Анна!</h1>
            <p class="mt-1.5 max-w-xl text-sm text-muted-foreground">Это общее пространство компании для работы с отпусками, документами, проектами и опросами.</p>
          </div>
        </div>
      </div>
    </div>`
}

function featuresGrid(): string {
  return `
    <div class="${CARD} p-6 lg:p-8 animate-slide-up stagger-2">
      <div class="flex items-center gap-2.5 mb-1">
        ${icon('building-2', 'h-4 w-4 text-muted-foreground')}
        <h2 class="text-base font-semibold">Что здесь есть</h2>
      </div>
      <p class="text-sm text-muted-foreground mb-5">Разделы доступны в меню слева — набор зависит от вашей роли</p>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        ${FEATURES.map(([name, title, desc]) => `
          <div class="flex items-start gap-3 rounded-xl border border-border/50 p-4">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">${icon(name, 'h-[18px] w-[18px]')}</div>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-semibold">${title}</p>
              <p class="mt-0.5 text-xs text-muted-foreground leading-relaxed">${desc}</p>
            </div>
          </div>`).join('')}
      </div>
    </div>`
}

export function loginSplitMock(palette: Palette, heroAlign: 'center' | 'bottom' = 'center'): string {
  const logo = palette === 'crct' ? '<img src="/logos/crct-logo-white.png" alt="Логотип" class="h-14 w-auto shrink-0 proto-logo">' : ''
  const bottom = heroAlign === 'bottom'
  return `
    <div class="flex min-h-screen relative overflow-hidden">
      <div class="gradient-primary items-center justify-center p-12 relative hidden lg:flex lg:w-[45%] proto-stage${bottom ? ' proto-stage-bottom' : ''}">
        <canvas class="proto-canvas"></canvas>
        <div class="proto-scrim proto-scrim-brand"></div>
        ${bottom ? '<div class="proto-scrim proto-scrim-brand-bottom"></div>' : ''}
        <div class="relative z-10 text-white max-w-md proto-hero">
          ${logo}
          <h1 class="text-4xl font-extrabold mb-3 leading-tight break-words">Личный кабинет работника</h1>
          <p class="text-white/70 text-lg leading-relaxed break-words">Единая платформа для управления персоналом, отпусками и документами</p>
        </div>
      </div>
      <div class="flex-1 flex items-center justify-center px-4 py-12 gradient-bg relative overflow-hidden">
        <div class="absolute -top-40 -right-40 w-80 h-80 bg-primary/10 rounded-full blur-3xl pointer-events-none"></div>
        <div class="absolute -bottom-40 -left-40 w-80 h-80 bg-primary/10 rounded-full blur-3xl pointer-events-none"></div>
        ${loginCard()}
      </div>
    </div>`
}

export function loginFullMock(palette: Palette): string {
  const logo = palette === 'crct' ? '<img data-proto-logo src="/logos/crct-logo.svg" alt="Логотип" class="h-12 proto-logo">' : ''
  return `
    <div class="flex min-h-screen relative overflow-hidden gradient-bg">
      <div class="proto-glow proto-glow-a"></div>
      <div class="proto-glow proto-glow-b"></div>
      <canvas class="proto-canvas"></canvas>
      <div class="relative z-10 proto-login-full">
        <div class="text-foreground max-w-xl proto-hero">
          ${logo}
          <h1 class="text-4xl font-extrabold mb-4 leading-tight">Личный кабинет работника</h1>
          <p class="text-lg text-muted-foreground leading-relaxed">Единая платформа для управления персоналом, отпусками и документами</p>
        </div>
        ${loginCard('glass proto-card')}
      </div>
    </div>`
}

export function dashboardMock(variant: 'banner' | 'card'): string {
  const head = variant === 'card' ? welcomeBanner() : `
    <div class="relative overflow-hidden rounded-2xl border border-border bg-card shadow-sm animate-slide-up proto-banner">
      <div class="absolute inset-x-0 top-0 h-[3px] gradient-primary"></div>
      <canvas class="proto-canvas"></canvas>
      <div class="proto-scrim proto-scrim-surface"></div>
      <div class="proto-banner-content flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between p-6 lg:p-7">
        <div class="flex min-w-0 items-start gap-4">
          <div class="${MEDALLION}">${icon('sparkles', 'h-6 w-6')}</div>
          <div class="min-w-0">
            <p class="mb-1 text-[11px] font-semibold uppercase tracking-widest text-primary/80">Кабинет работника</p>
            <h1 class="font-extrabold tracking-tight text-foreground text-2xl lg:text-[28px]">Добро пожаловать, Анна!</h1>
            <p class="mt-1.5 max-w-xl text-sm text-muted-foreground">Это общее пространство компании для работы с отпусками, документами, проектами и опросами.</p>
          </div>
        </div>
      </div>
    </div>`
  const tree = variant === 'card' ? `
    <div class="${CARD} animate-slide-up stagger-1 overflow-hidden">
      <div class="flex items-start justify-between gap-4 p-6 pb-0">
        <div class="min-w-0">
          <h2 class="text-base font-semibold">Структура организации</h2>
          <p class="mt-1 text-sm text-muted-foreground">36 сотрудников в 6 отделах. Потяните, чтобы повернуть, наведите на сотрудника, нажмите на отдел, чтобы выделить его.</p>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <button type="button" class="proto-zoom" data-action="zoom-out" aria-label="Уменьшить" title="Уменьшить">${icon('minus')}</button>
          <button type="button" class="proto-zoom" data-action="zoom-in" aria-label="Увеличить" title="Увеличить">${icon('plus')}</button>
        </div>
      </div>
      <div class="proto-tree-stage">
        <canvas class="proto-canvas"></canvas>
      </div>
    </div>` : ''
  return `
    <div class="mx-auto max-w-7xl p-6 lg:p-12 space-y-6">
      ${head}
      ${tree}
      ${featuresGrid()}
    </div>`
}

export function shellMock(palette: Palette): string {
  const crct = palette === 'crct'
  const style = crct
    ? {
        aside: 'border-sidebar-border bg-sidebar-bg sidebar-crct',
        headerBorder: 'border-b border-white/10',
        title: 'text-white',
        subtitle: 'text-white/75',
        section: 'text-white/55',
        link: 'text-white/85 hover:bg-white/10 hover:text-white',
        active: 'bg-white text-[#003D85] shadow-md shadow-black/20',
      }
    : {
        aside: 'border-border/60 bg-card/80 backdrop-blur-xl sidebar-legacy',
        headerBorder: 'border-b border-border/60',
        title: 'text-gradient',
        subtitle: 'text-muted-foreground/60',
        section: 'text-muted-foreground/70',
        link: 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
        active: 'bg-primary/10 text-primary',
      }
  const linkBase = 'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-200 ease-out'
  const logo = crct ? '<img src="/logos/crct-logo-white.png" alt="Логотип" class="h-9 w-auto shrink-0">' : ''
  const nav = NAV.map(([section, items]) => `
      <div class="mb-3">
        <div class="flex w-full items-center justify-between px-3 pt-3 pb-1.5">
          <span class="text-[11px] font-semibold uppercase tracking-wider ${style.section}">${section}</span>
          ${icon('chevron-down', 'h-3 w-3 rotate-180')}
        </div>
        <div class="space-y-0.5">
          ${items.map(([name, label], index) => `
            <a href="#" class="${linkBase} ${section === 'Основное' && index === 0 ? style.active : style.link}">
              <span class="flex h-[18px] w-[18px] shrink-0 items-center justify-center">${icon(name, 'h-[18px] w-[18px]')}</span>
              <span class="flex-1 truncate">${label}</span>
            </a>`).join('')}
        </div>
      </div>`).join('')

  return `
    <div class="flex h-screen overflow-hidden gradient-bg">
      <div class="proto-sidebar-backdrop" data-action="sidebar-close"></div>
      <aside class="proto-sidebar fixed left-3 top-[calc(0.75rem_+_var(--impersonation-offset))] bottom-3 z-50 flex w-[272px] flex-col overflow-hidden rounded-2xl border shadow-[0_8px_30px_rgb(0,0,0,0.06)] ${style.aside}">
        <div class="relative flex h-16 shrink-0 items-center gap-3 overflow-hidden px-5 ${style.headerBorder}">
          <div class="absolute inset-0 gradient-primary opacity-[0.04]"></div>
          <div class="relative flex flex-1 items-center gap-3">
            ${logo}
            <div class="min-w-0">
              <span class="block text-[15px] font-bold leading-tight tracking-tight ${style.title}">Кабинет</span>
              <span class="text-[10px] font-medium uppercase tracking-wide ${style.subtitle}">Работника</span>
            </div>
          </div>
          <div class="relative flex items-center gap-0.5">
            <span class="${GHOST_ICON}">${icon('sun', 'h-4 w-4')}</span>
          </div>
        </div>
        <nav class="scrollbar-thin flex-1 overflow-y-auto px-3 pb-3 pt-2">${nav}</nav>
        <div class="shrink-0 p-3 ${style.headerBorder}">
          <div class="flex items-center gap-3 rounded-xl px-3 py-2.5">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-xs font-bold text-white">АМ</div>
            <div class="flex-1 overflow-hidden min-w-0">
              <p class="truncate text-sm font-semibold leading-tight ${style.title}">Морозова Анна</p>
              <div class="flex items-center gap-1.5 mt-0.5">
                ${icon('crown', `h-3 w-3 ${style.subtitle}`)}
                <p class="truncate text-[11px] ${style.subtitle}">Работник</p>
              </div>
            </div>
            <span class="${GHOST_ICON}">${icon('log-out', 'h-3.5 w-3.5')}</span>
          </div>
        </div>
      </aside>
      <div class="flex flex-1 flex-col overflow-hidden lg:ml-[288px]">
        <div class="sticky top-0 z-30">
          <header class="sticky top-0 z-30 flex h-[68px] items-center gap-4 border-b border-border/60 bg-background/70 px-6 backdrop-blur-xl">
            <button type="button" class="${GHOST_ICON.replace('h-8 w-8', 'h-9 w-9')} lg:hidden" data-action="sidebar" aria-label="Открыть меню">${icon('menu')}</button>
            <div class="hidden min-w-0 lg:block">
              <p class="text-sm leading-tight text-muted-foreground">Основное</p>
              <p class="truncate text-[15px] font-semibold leading-tight">Дашборд</p>
            </div>
            <div class="hidden lg:flex lg:flex-1 lg:min-w-0">
              <div class="flex h-11 w-full items-center gap-2 rounded-xl border border-input bg-background px-4 text-sm text-muted-foreground">
                ${icon('search', 'h-4 w-4')}
                <span>Поиск по работникам, отпускам, документам…</span>
              </div>
            </div>
            <div class="flex items-center gap-3">
              <span class="${GHOST_ICON.replace('h-8 w-8', 'h-9 w-9')}">${icon('bell', 'h-5 w-5')}</span>
              <div class="hidden md:flex items-center gap-3.5 pl-4 border-l border-border/40">
                <div class="text-right">
                  <p class="text-sm font-semibold leading-tight">Морозова Анна</p>
                  <p class="text-[11px] text-muted-foreground mt-0.5">Инженер-программист</p>
                </div>
                <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">АМ</div>
              </div>
            </div>
          </header>
        </div>
        <main class="flex-1 overflow-y-auto proto-main">
          <div class="proto-shell-bg"><canvas class="proto-canvas proto-canvas-bg"></canvas></div>
          <div class="relative mx-auto max-w-7xl p-6 lg:p-12 space-y-6">
            ${welcomeBanner()}
            <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              ${KPI.map(([label, value, note]) => `
                <div class="${CARD} p-5">
                  <p class="text-sm text-muted-foreground">${label}</p>
                  <p class="mt-1 text-3xl font-bold">${value}</p>
                  <p class="mt-1 text-xs text-muted-foreground">${note}</p>
                </div>`).join('')}
            </div>
            <div class="${CARD} p-6">
              <h2 class="text-base font-semibold mb-4">Последние заявления</h2>
              <div class="space-y-2">
                ${REQUESTS.map(([kind, period, status, tone]) => `
                  <div class="flex items-center justify-between gap-4 rounded-xl border border-border/50 p-4">
                    <div class="min-w-0">
                      <p class="text-sm font-semibold">${kind}</p>
                      <p class="mt-0.5 text-xs text-muted-foreground">${period}</p>
                    </div>
                    <span class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone}">${status}</span>
                  </div>`).join('')}
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>`
}
