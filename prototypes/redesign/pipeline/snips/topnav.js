  const zone = (id) => NAV.find((n) => n.id === id)
  const ZONE_META = {
    mine: { desc: 'Отпуск, заявления и опросы', stat: { label: '1 заявление на согласовании', sub: 'Отпуск без сохранения заработной платы, 28–30 декабря', icon: 'clock', go: 'vacation', action: 'Открыть отпуск' } },
    people: { desc: 'Работники, отделы и база знаний', stat: { label: '128 работников в 14 отделах', sub: '5 человек сейчас в отпуске', icon: 'users', go: 'employees', action: 'Открыть работников' } },
    work: { desc: 'Проекты, календарь и инвентарь', stat: { label: '3 проекта в работе', sub: 'Кабинет работника 2.0, мобильное приложение, интранет-портал', icon: 'folder-kanban' } },
    admin: { desc: 'HR, справочники и администрирование системы' }
  }
  const KID_DESC = {
    'Отпуск': 'Заявления, баланс дней и история', 'Заявления': 'Отпуска, отгулы и переносы', 'Мои опросы': 'Опросы, ждущие вашего ответа', 'Табель': 'Учёт времени по подразделению',
    'Работники': 'Профили и контакты коллег', 'Отделы': 'Структура организации', 'Иерархия': 'Кто кому подчиняется', 'База знаний': 'Инструкции, шаблоны и видеоуроки',
    'Проекты': 'Проекты компании и ваши задачи', 'Календарь': 'События, отпуска и совещания', 'Инвентаризация': 'Каталог и моё имущество'
  }
  const groupTiles = () => ADMIN.groups.map((g) => `
    <section class="cat-col">
      <h3 class="cat-h">${ic(g.icon)}${g.label}<b>${g.items.length}</b></h3>
      ${g.items.map((it) => `<button type="button" class="tile"><span class="tile-t">${ic(it.icon)}${it.label}</span>${it.sub ? `<span class="tile-sub">${it.sub.map((s) => `<span>${s}</span>`).join('')}</span>` : ''}</button>`).join('')}
      ${g.stat ? `<a class="tile tile-stat" href="#" data-go="${g.stat.go}"><span class="tile-t">${ic(g.stat.icon)}${g.stat.label}</span><span class="tile-sub">${g.stat.sub}</span></a>` : ''}
    </section>`).join('')

  const topNav = $('#top-nav')
  topNav.innerHTML = '<a class="top-l" href="#" data-go="dashboard" data-top="home">Главная</a>' + NAV.filter((z) => !z.go).map((z) => `<button type="button" class="top-l" data-top="${z.id}" aria-haspopup="true" aria-expanded="false">${z.label}${ic('chevron-down')}</button>`).join('')
  const topBtns = $$('[data-top]', topNav)
  const mega = $('#mega')
  let megaZone = ''
  let megaTrigger = null
  let megaTimer = 0
  const later = (fn, ms) => { window.clearTimeout(megaTimer); megaTimer = window.setTimeout(fn, ms) }
  const markCurrent = () => {
    const current = ZONE_OF[root.dataset.screen]
    topBtns.forEach((b) => (current === b.dataset.top ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')))
    $$('.mega-i', mega).forEach((a) => (a.dataset.go === root.dataset.screen ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')))
  }
  const renderMega = (z) => {
    const meta = ZONE_META[z.id]
    $('#mega-in').innerHTML = `<div class="mega-hd"><b>${ic(z.icon)}${z.label}</b><small>${meta.desc}</small><button type="button" class="ib" id="mega-x" aria-label="Закрыть меню">${ic('x')}</button></div>${z.catalog
      ? `<div class="cat">${groupTiles()}</div>`
      : `<div class="mega-g"><div class="mega-list">${z.kids.map((k) => `<a class="mega-i" href="#"${k.go ? ` data-go="${k.go}"` : ''}>${ic(k.icon)}<span><b>${k.label}</b><small>${KID_DESC[k.label] || ''}</small></span></a>`).join('')}</div>${meta.stat ? `<div class="feat"><span class="chip-i">${ic(meta.stat.icon)}</span><b>${meta.stat.label}</b><p>${meta.stat.sub}</p>${meta.stat.go ? `<a class="btn btn-p btn-sm" href="#" data-go="${meta.stat.go}">${meta.stat.action}</a>` : ''}</div>` : ''}</div>`}`
    $('#mega-x').addEventListener('click', () => setMega(''))
    markCurrent()
  }
  const setMega = (id, viaKeyboard = false) => {
    window.clearTimeout(megaTimer)
    if (!id) {
      if (mega.hidden) return
      const back = mega.contains(document.activeElement) ? megaTrigger : null
      mega.hidden = true
      megaZone = ''
      topBtns.forEach((b) => { if (b.tagName === 'BUTTON') b.setAttribute('aria-expanded', 'false') })
      if (back && back.isConnected) back.focus({ preventScroll: true })
      return
    }
    const btn = topNav.querySelector(`[data-top="${id}"]`)
    if (megaZone !== id) renderMega(zone(id))
    megaZone = id
    megaTrigger = btn
    mega.hidden = false
    closePops()
    topBtns.forEach((b) => { if (b.tagName === 'BUTTON') b.setAttribute('aria-expanded', String(b.dataset.top === id)) })
    if (viaKeyboard) $('#mega-x').focus({ preventScroll: true })
  }
  topBtns.forEach((b) => {
    if (b.dataset.top === 'home') return
    b.addEventListener('pointerenter', () => later(() => setMega(b.dataset.top), 90))
    b.addEventListener('pointerleave', () => later(() => setMega(''), 220))
    b.addEventListener('focus', () => setMega(b.dataset.top, b.matches(':focus-visible')))
    b.addEventListener('click', () => setMega(megaZone === b.dataset.top && !mega.hidden ? '' : b.dataset.top))
  })
  mega.addEventListener('pointerenter', () => window.clearTimeout(megaTimer))
  mega.addEventListener('pointerleave', () => later(() => setMega(''), 220))
  document.addEventListener('focusin', (e) => { if (megaZone && !mega.contains(e.target) && !e.target.closest('[data-top]')) setMega('') })
  window.__protoOpenNav = (on) => setMega(on ? 'admin' : '')

  $('#drawer').innerHTML = `<a class="mega-i" href="#" data-go="dashboard">${ic('layout-dashboard')}<span><b>Главная</b></span></a>` + NAV.filter((z) => !z.go).map((z) => `<div class="dr-g"><b>${z.label}</b>${(z.catalog ? z.groups.flatMap((g) => g.items.map((it) => ({ ...it, desc: (it.sub || []).join(', ') }))) : z.kids).map((k) => `<a class="mega-i" href="#"${k.go ? ` data-go="${k.go}"` : ''}>${ic(k.icon)}<span><b>${k.label}</b>${k.desc ? `<small>${k.desc}</small>` : ''}</span></a>`).join('')}</div>`).join('')

  const items = []
  NAV.forEach((z) => {
    if (z.go) items.push({ label: 'Дашборд', icon: z.icon, group: z.label, go: z.go })
    else if (z.catalog) z.groups.forEach((g) => g.items.forEach((it) => items.push({ ...it, group: z.label, path: g.label })))
    else z.kids.forEach((k) => items.push({ ...k, group: z.label }))
  })
  const cmdk = $('#cmdk')
  const cmdQ = $('#cmdk-q')
  let lastFocus = null
  const setCmdk = (on) => {
    if (cmdk.hidden === !on) return
    cmdk.hidden = !on
    document.body.style.overflow = on ? 'hidden' : ''
    if (on) {
      lastFocus = document.activeElement
      closePops()
      setMega('')
      cmdQ.value = ''
      cmdQ.dispatchEvent(new Event('input'))
      setTimeout(() => cmdQ.focus(), 30)
    } else {
      if (lastFocus && lastFocus.isConnected && lastFocus.offsetParent !== null) lastFocus.focus()
      lastFocus = null
    }
  }
  $('#cmdk-list').innerHTML = NAV.map((z) => {
    const its = items.filter((i) => i.group === z.label)
    return `<div class="cmd-g-w" data-cmd-gw="${z.label}"><div class="cmd-g">${z.label}</div>${its.map((it) => `<button type="button" class="cmd-i" role="option" aria-selected="false" data-cmd data-search="${(it.label + ' ' + (it.path || '') + ' ' + z.label).toLowerCase()}"${it.go ? ` data-go="${it.go}"` : ''}>${ic(it.icon)}<span class="l">${it.label}</span>${it.path ? `<span class="p">${it.path}</span>` : ''}${kbd('↵')}</button>`).join('')}</div>`
  }).join('')
  const cmdItems = $$('[data-cmd]')
  let sel = 0
  const visible = () => cmdItems.filter((i) => !i.hidden)
  const paint = () => {
    const v = visible()
    if (sel >= v.length) sel = Math.max(0, v.length - 1)
    v.forEach((el, i) => { el.classList.toggle('sel', i === sel); el.setAttribute('aria-selected', String(i === sel)) })
    if (v[sel]) v[sel].scrollIntoView({ block: 'nearest' })
    $('#cmdk-empty').hidden = v.length > 0
  }
  const filterCmd = () => {
    const q = cmdQ.value.trim().toLowerCase()
    cmdItems.forEach((i) => { i.hidden = q !== '' && !i.dataset.search.includes(q) })
    $$('[data-cmd-gw]').forEach((g) => { g.hidden = !$$('[data-cmd]', g).some((i) => !i.hidden) })
    sel = 0
    paint()
  }
  cmdQ.addEventListener('input', filterCmd)
  cmdItems.forEach((i) => i.addEventListener('click', () => setCmdk(false)))
  filterCmd()

  const trap = (e) => {
    if (cmdk.hidden) return
    const f = $$('button,[href],input,select', cmdk).filter((el) => !el.hidden && !el.disabled && el.offsetParent !== null)
    if (!f.length) return
    const first = f[0], last = f[f.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmdk(cmdk.hidden); return }
    if (e.key === 'Escape') {
      if (!cmdk.hidden) return setCmdk(false)
      setMega('')
      closePops()
      if (root.dataset.nav === 'open') closeNav()
      return
    }
    if (!cmdk.hidden) {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, visible().length - 1); paint() }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); paint() }
      else if (e.key === 'Enter') { e.preventDefault(); const v = visible(); if (v[sel]) v[sel].click() }
    }
    if (e.key === 'Tab') trap(e)
  })
  $$('[data-cmdk]').forEach((b) => b.addEventListener('click', () => setCmdk(true)))
  cmdk.addEventListener('mousedown', (e) => { if (e.target === cmdk) setCmdk(false) })
  root.addEventListener('proto:change', () => { setCmdk(false); closePops(); setMega(''); markCurrent() })
  markCurrent()
