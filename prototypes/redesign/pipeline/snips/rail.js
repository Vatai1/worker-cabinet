  const zone = (id) => NAV.find((n) => n.id === id)
  const ZONE_META = {
    mine: { desc: 'Отпуск, заявления и опросы', stat: { label: '1 заявление на согласовании', sub: 'Отпуск без сохранения заработной платы, 28–30 декабря', icon: 'clock', go: 'vacation', action: 'Открыть отпуск' } },
    people: { desc: 'Работники, отделы и база знаний', stat: { label: '128 работников в 14 отделах', sub: '5 человек сейчас в отпуске', icon: 'users', go: 'employees', action: 'Открыть работников' } },
    work: { desc: 'Проекты, календарь и инвентарь', stat: { label: '3 проекта в работе', sub: 'Кабинет работника 2.0, мобильное приложение, интранет-портал', icon: 'folder-kanban' } },
    admin: { desc: 'HR и администрирование организации' }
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

  const rail = $('#rail')
  $('#rail-zones').innerHTML = NAV.map((z) => (z.go
    ? `<a class="rail-btn" href="#" data-go="${z.go}" data-rail="${z.id}" aria-label="${z.label}" title="${z.label}"><span class="sr">${z.label}</span>${ic(z.icon)}</a>`
    : `<button type="button" class="rail-btn" data-rail="${z.id}" aria-haspopup="true" aria-expanded="false" aria-label="${z.label}" title="${z.label}"><span class="sr">${z.label}</span>${ic(z.icon)}${z.id === 'mine' ? '<i class="cnt">1</i>' : ''}</button>`)).join('')
  const railBtns = $$('[data-rail]', rail)
  const fly = $('#fly')
  let flyZone = ''
  let flyTrigger = null
  let flyTimer = 0
  const later = (fn, ms) => { window.clearTimeout(flyTimer); flyTimer = window.setTimeout(fn, ms) }
  const markCurrent = () => {
    const current = ZONE_OF[root.dataset.screen]
    railBtns.forEach((b) => (current === b.dataset.rail ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')))
    $$('.fly-i', fly).forEach((a) => (a.dataset.go === root.dataset.screen ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')))
  }
  const renderFly = (z) => {
    const meta = ZONE_META[z.id]
    $('#fly-ic').innerHTML = ic(z.icon)
    $('#fly-t').textContent = z.label
    $('#fly-s').textContent = meta.desc
    fly.classList.toggle('wide', !!z.catalog)
    $('#fly-b').innerHTML = z.catalog
      ? `<div class="cat">${groupTiles()}</div>`
      : `<div class="fly-list">${z.kids.map((k) => `<a class="fly-i" href="#"${k.go ? ` data-go="${k.go}"` : ''}>${ic(k.icon)}<span><b>${k.label}</b><small>${KID_DESC[k.label] || ''}</small></span></a>`).join('')}</div>${meta.stat ? `<div class="fly-stat"><b>${ic(meta.stat.icon)}${meta.stat.label}</b><p>${meta.stat.sub}</p>${meta.stat.go ? `<a class="btn btn-p btn-sm" href="#" data-go="${meta.stat.go}">${meta.stat.action}</a>` : ''}</div>` : ''}`
    markCurrent()
  }
  const setFly = (id, viaKeyboard = false) => {
    window.clearTimeout(flyTimer)
    if (!id) {
      if (fly.hidden) return
      const back = fly.contains(document.activeElement) ? flyTrigger : null
      fly.hidden = true
      flyZone = ''
      railBtns.forEach((b) => { if (b.tagName === 'BUTTON') b.setAttribute('aria-expanded', 'false') })
      if (back && back.isConnected) back.focus({ preventScroll: true })
      return
    }
    const btn = rail.querySelector(`[data-rail="${id}"]`)
    if (flyZone !== id) renderFly(zone(id))
    flyZone = id
    flyTrigger = btn
    fly.hidden = false
    closePops()
    const narrow = window.matchMedia('(max-width: 900px)').matches
    const top = Math.max(8, Math.min(btn.getBoundingClientRect().top, window.innerHeight - fly.offsetHeight - 12))
    fly.style.top = narrow ? '0px' : `${top}px`
    railBtns.forEach((b) => { if (b.tagName === 'BUTTON') b.setAttribute('aria-expanded', String(b.dataset.rail === id)) })
    if (viaKeyboard) $('#fly-x').focus({ preventScroll: true })
  }
  railBtns.forEach((b) => {
    if (!zone(b.dataset.rail) || zone(b.dataset.rail).go) return
    b.addEventListener('pointerenter', () => later(() => setFly(b.dataset.rail), 110))
    b.addEventListener('pointerleave', () => later(() => setFly(''), 220))
    b.addEventListener('focus', () => setFly(b.dataset.rail, b.matches(':focus-visible')))
    b.addEventListener('click', () => setFly(flyZone === b.dataset.rail && !fly.hidden ? '' : b.dataset.rail))
  })
  fly.addEventListener('pointerenter', () => window.clearTimeout(flyTimer))
  fly.addEventListener('pointerleave', () => later(() => setFly(''), 220))
  $('#fly-x').addEventListener('click', () => setFly(''))
  document.addEventListener('focusin', (e) => { if (flyZone && !fly.contains(e.target) && !e.target.closest('[data-rail]')) setFly('') })
  window.__protoOpenNav = (on) => setFly(on ? 'admin' : '')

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
      setFly('')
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
      setFly('')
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
  root.addEventListener('proto:change', () => { setCmdk(false); closePops(); setFly(''); markCurrent() })
  markCurrent()
