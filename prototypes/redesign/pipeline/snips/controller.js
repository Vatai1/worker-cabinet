(() => {
  const root = document.documentElement
  const KEYS = ['screen', 'theme', 'scene', 'motif']
  const ALLOWED = { screen: ['login', 'dashboard', 'vacation', 'employees', 'profile'], theme: ['light', 'dark'], scene: ['band', 'full', 'off'], motif: ['network', 'grid'] }
  const FIELD = { go: 'screen', mode: 'theme', 'scene-go': 'scene', 'motif-go': 'motif' }
  const params = new URLSearchParams(location.search)
  const apply = (patch) => {
    const next = {}
    KEYS.forEach((key) => {
      const value = patch[key] !== undefined ? patch[key] : root.dataset[key]
      next[key] = ALLOWED[key].includes(value) ? value : (ALLOWED[key].includes(root.dataset[key]) ? root.dataset[key] : ALLOWED[key][0])
    })
    KEYS.forEach((key) => { root.dataset[key] = next[key] })
    const url = new URL(location.href)
    url.search = new URLSearchParams(next).toString()
    try { history.replaceState(null, '', url) } catch {}
    root.dispatchEvent(new CustomEvent('proto:change', { detail: next }))
  }
  apply(Object.fromEntries(KEYS.map((key) => [key, params.get(key)])))
  document.addEventListener('click', (event) => {
    const patch = {}
    Object.keys(FIELD).forEach((name) => {
      const el = event.target.closest(`[data-${name}]`)
      if (el) patch[FIELD[name]] = el.getAttribute(`data-${name}`)
    })
    if (Object.keys(patch).length) apply(patch)
  })
})()
