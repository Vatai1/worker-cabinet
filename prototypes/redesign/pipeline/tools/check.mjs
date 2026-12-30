import { readFileSync, existsSync, readdirSync } from 'node:fs'

const REQUIRED = [
  'data-screen-id="login"', 'data-screen-id="dashboard"', 'data-screen-id="vacation"', 'data-screen-id="employees"', 'data-screen-id="profile"',
  '__protoOpenNav', 'px-bar', '<html lang="ru"',
  'Личный кабинет работника', 'Войти через Keycloak', 'Демо-доступ', '© 2026 ЦРЦТ',
  'Добрый день, Дмитрий', 'Требует согласования', 'Мои заявления', 'Сейчас в отпуске', 'Видеоинструкции', 'Сдача табеля', 'Корпоратив',
  'Морозова', 'Кузнецов', 'Иванов', 'Петров', 'Никитина', 'Павлов', 'Сидоров', 'Соколов', 'Белова', 'Зайцева',
  'Согласование', 'Пересечения', 'Отгулы', 'История', 'Перенос отпуска',
  'Показано 10 из 128', 'Экспорт',
  'Личная информация', 'Зона ответственности', 'Запланированные отпуска', 'Дата найма', 'Королёв',
  'Дашборд', 'Мои дела', 'Отпуск', 'Заявления', 'Мои опросы', 'Табель', 'Коллеги', 'Работники', 'Отделы', 'Иерархия', 'База знаний',
  'Проекты', 'Календарь', 'Инвентаризация', 'Управление', 'Рассылка', 'Онбординг', 'Отпуска', 'Отчёты', 'Шаблоны документов',
  'Сотрудники', 'Учреждение', 'Должности', 'Типы отпусков', 'Теги', 'Роли и доступ', 'Роли и доступы', 'Роли по должности',
  'Организация', 'Модули', 'Настройки системы', 'Общие', 'Учреждения', 'Безопасность', 'Диагностика', 'Сейчас на сайте', 'Аудит', 'Ошибки', 'Баг-репорты',
  'Тестовые данные', 'Темы', 'Профиль', 'Выйти',
]

const dirs = process.argv.slice(2)
let failed = false

for (const dir of dirs) {
  const file = `${dir}/index.html`
  console.log(`\n== ${dir}`)
  if (!existsSync(file)) {
    console.log('MISSING index.html')
    failed = true
    continue
  }
  const html = readFileSync(file, 'utf8')
  const problems = []
  const count = (re) => (html.match(re) || []).length

  if (/<!--/.test(html)) problems.push(`html comments: ${count(/<!--/g)}`)
  if (/\/\*/.test(html)) problems.push(`css comments: ${count(/\/\*/g)}`)
  const slashComments = html.split('\n').filter((line) => /(^|[^:"'])\/\//.test(line) && !/xmlns/.test(line))
  if (slashComments.length) problems.push(`line comments: ${slashComments.length}, first: ${slashComments[0].trim().slice(0, 90)}`)
  if (/localStorage|sessionStorage|document\.cookie/.test(html)) problems.push('browser storage used')
  const external = (html.match(/https?:\/\/[^\s"'<>)]+/g) || []).filter((url) => !url.startsWith('http://www.w3.org'))
  if (external.length) problems.push(`external urls: ${[...new Set(external)].slice(0, 5).join(', ')}`)
  if (html.includes('{{SPRITE}}')) problems.push('sprite placeholder left')
  if (/TODO|FIXME|lorem ipsum/i.test(html)) problems.push('stub markers found')

  for (const text of REQUIRED) {
    if (!html.includes(text)) problems.push(`missing text: ${text}`)
  }

  const ids = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]))
  const used = new Set([...html.matchAll(/#i-([a-z0-9-]+)/g)].map((m) => `i-${m[1]}`))
  const unknown = [...used].filter((id) => !ids.has(id))
  if (unknown.length) problems.push(`icons missing in sprite: ${unknown.join(', ')}`)

  const fonts = (html.match(/@font-face/g) || []).length
  const kb = (Buffer.byteLength(html) / 1024).toFixed(1)
  console.log(problems.length ? problems.map((p) => `- ${p}`).join('\n') : 'clean')
  console.log(`size ${kb} KB, lines ${html.split('\n').length}, icons used ${used.size}/${ids.size}`)
  if (problems.length) failed = true
}

if (dirs.length === 1) {
  const shots = `${dirs[0].replace('/prototypes/redesign/', '/prototypes/redesign/shots/')}`
  if (existsSync(shots)) console.log(`shots: ${readdirSync(shots).filter((f) => f.endsWith('.png')).sort().join(', ')}`)
}
process.exit(failed ? 1 : 0)
