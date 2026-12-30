(() => {
  const grid = document.getElementById('vc-grid')
  if (!grid) return
  const $ = (selector, root = document) => root.querySelector(selector)
  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
  const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
  const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
  const WEEKDAYS_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье']
  const TODAY = { y: 2026, m: 12, d: 24 }
  const HOLIDAYS = ['2026-05-01', '2026-05-09', '2026-11-04', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-02-23', '2027-03-08']
  const MINE = [
    { from: '2026-12-28', to: '2026-12-30', status: 'pending', type: 'Отпуск без сохранения заработной платы' },
    { from: '2026-12-04', to: '2026-12-04', status: 'ok', type: 'Отгул' },
    { from: '2026-08-10', to: '2026-08-23', status: 'ok', type: 'Ежегодный оплачиваемый отпуск' },
    { from: '2026-07-28', to: '2026-08-10', status: 'ok', type: 'Ежегодный оплачиваемый отпуск' }
  ]
  const TEAM = [
    { name: 'Морозова Ольга Викторовна', from: '2026-12-14', to: '2026-12-26' },
    { name: 'Никитина Екатерина Андреевна', from: '2026-12-14', to: '2026-12-25' },
    { name: 'Сидоров Михаил Петрович', from: '2026-12-21', to: '2026-12-31' },
    { name: 'Павлов Артём Олегович', from: '2026-12-23', to: '2027-01-11' },
    { name: 'Соколов Илья Владимирович', from: '2026-12-21', to: '2027-01-09' }
  ]
  const PENDING = [
    { name: 'Кузнецов Алексей Игоревич', from: '2026-12-29', to: '2026-12-29', type: 'Отгул' },
    { name: 'Петров Пётр Петрович', from: '2026-12-25', to: '2027-01-08', type: 'Отпуск без сохранения заработной платы' },
    { name: 'Морозова Ольга Викторовна', from: '2027-01-11', to: '2027-01-24', type: 'Ежегодный оплачиваемый отпуск' },
    { name: 'Иванов Иван Иванович', from: '2027-01-18', to: '2027-01-30', type: 'Учебный отпуск' }
  ]

  const DAY = 86400000
  const dayNumber = (key) => Math.round(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / DAY)
  const keyOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
  const weekday = (key) => (new Date(dayNumber(key) * DAY).getUTCDay() + 6) % 7
  const covers = (item, number) => dayNumber(item.from) <= number && dayNumber(item.to) >= number
  const overlaps = (item, start, end) => dayNumber(item.from) <= end && dayNumber(item.to) >= start
  const long = (key) => `${+key.slice(8, 10)} ${MONTHS_GEN[+key.slice(5, 7) - 1]}`
  const short = (name) => name.split(' ').filter(Boolean).slice(0, 2).join(' ')
  const span = (item) => (item.from === item.to ? long(item.from) : `${long(item.from)} – ${long(item.to)}`)
  const avIdx = (name) => { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 997; return h % 6 }
  const initials = (name) => name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  const av = (name) => `<span class="av av-s av-${avIdx(name)}" aria-hidden="true">${initials(name)}</span>`

  let view = { y: TODAY.y, m: TODAY.m }
  const todayKey = keyOf(TODAY.y, TODAY.m, TODAY.d)

  const render = () => {
    const { y, m } = view
    $('#vc-title').textContent = `${MONTHS[m - 1]} ${y}`
    grid.setAttribute('aria-label', `Календарь отпусков, ${MONTHS[m - 1].toLowerCase()} ${y}`)
    const startKey = keyOf(y, m, 1)
    const offset = weekday(startKey)
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const before = new Date(Date.UTC(y, m - 1, 0)).getUTCDate()
    const start = dayNumber(startKey)
    const end = dayNumber(keyOf(y, m, days))
    const row = (cells) => `<div class="vc-row" role="row">${cells}</div>`
    const blank = (d) => `<div class="vc-d out" role="gridcell" aria-hidden="true"><span class="vc-n">${d}</span></div>`

    let html = row(WEEKDAYS.map((w) => `<div class="vc-w" role="columnheader">${w}</div>`).join(''))
    let cells = ''
    for (let i = offset - 1; i >= 0; i--) cells += blank(before - i)
    for (let d = 1; d <= days; d++) {
      const key = keyOf(y, m, d)
      const number = dayNumber(key)
      const wd = weekday(key)
      const mine = MINE.find((it) => covers(it, number))
      const team = TEAM.filter((it) => covers(it, number))
      const pending = PENDING.filter((it) => covers(it, number))
      const holiday = HOLIDAYS.includes(key)
      const cls = ['vc-d', wd >= 5 ? 'we' : '', holiday ? 'hol' : '', mine ? (mine.status === 'pending' ? 'mine-pend' : 'mine-ok') : '', key === todayKey ? 'today' : ''].filter(Boolean).join(' ')
      const dots = team.map((t) => `<i class="vc-dot" style="--av:var(--av-${avIdx(t.name)})"></i>`).concat(pending.map(() => '<i class="vc-dot warn"></i>'))
      const names = [mine ? (mine.status === 'pending' ? 'мой отпуск, на согласовании' : 'мой отпуск') : '']
        .concat(team.map((t) => `в отпуске ${t.name.split(' ')[0]}`))
        .concat(pending.map((p) => `ждёт согласования: ${p.name.split(' ')[0]}`))
        .concat(holiday ? ['праздник'] : []).filter(Boolean)
      const label = `${d} ${MONTHS_GEN[m - 1]}, ${WEEKDAYS_FULL[wd]}${names.length ? '. ' + names.join(', ') : ''}`
      cells += `<div class="${cls}" role="gridcell" aria-label="${label}" title="${label}"><span class="vc-n">${d}</span><span class="vc-dots">${dots.slice(0, 5).join('')}${dots.length > 5 ? `<span class="vc-more">+${dots.length - 5}</span>` : ''}</span></div>`
      if ((offset + d) % 7 === 0) { html += row(cells); cells = '' }
    }
    for (let d = 1; cells; d++) { cells += blank(d); if ((offset + days + d) % 7 === 0) { html += row(cells); cells = '' } }
    grid.innerHTML = html

    const rowFor = (item, type) => `<div class="vc-r">${av(item.name)}<div class="vc-m"><div class="vc-nm">${short(item.name)}</div><div class="vc-tp">${type ? `<span class="ov">${type}</span><span aria-hidden="true">·</span>` : ''}<span class="vc-dr">${span(item)}</span></div></div></div>`
    const teamRows = TEAM.filter((it) => overlaps(it, start, end))
    const pendingRows = PENDING.filter((it) => overlaps(it, start, end))
    $('#vc-team').innerHTML = teamRows.length ? teamRows.map((it) => rowFor(it)).join('') : '<div class="vc-empty">В этом месяце никто не в отпуске</div>'
    $('#vc-pend').innerHTML = pendingRows.length ? pendingRows.map((it) => rowFor(it, it.type)).join('') : '<div class="vc-empty">Ничего не ждёт согласования</div>'
    $('#vc-team-c').textContent = teamRows.length
    $('#vc-pend-c').textContent = pendingRows.length
  }

  const shift = (step) => {
    const month = view.m + step
    view = month < 1 ? { y: view.y - 1, m: 12 } : month > 12 ? { y: view.y + 1, m: 1 } : { y: view.y, m: month }
    render()
  }
  $('#vc-prev').addEventListener('click', () => shift(-1))
  $('#vc-next').addEventListener('click', () => shift(1))
  $('#vc-today').addEventListener('click', () => { view = { y: TODAY.y, m: TODAY.m }; render() })
  render()
})()
