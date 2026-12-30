import '@/index.css'
import { themes } from '@/shared/theme/themes'
import './lib/styles.css'
import { barMarkup, SCENES, syncBar, type SceneId, type Surface, type ViewState } from './lib/bar'
import { mountScene, type SceneFactory, type SceneOptions } from './lib/kit'
import { dashboardMock, loginFullMock, loginSplitMock, shellMock } from './lib/mocks'
import { applyTheme, type Palette } from './lib/theme'
import { createNetworkScene } from './scenes/network'
import { createShapesScene } from './scenes/shapes'
import { createOrgTreeScene } from './scenes/orgTree'

const FACTORIES: Record<SceneId, SceneFactory> = {
  network: createNetworkScene,
  shapes: createShapesScene,
  tree: createOrgTreeScene,
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

function readState(): ViewState {
  const params = new URLSearchParams(window.location.search)
  const scene = pick(params.get('scene'), ['network', 'shapes', 'tree'], 'network')
  const surfaces: Surface[] = SCENES[scene].shell ? ['login', 'dashboard', 'shell'] : ['login', 'dashboard']
  return {
    scene,
    surface: pick(params.get('surface'), surfaces, 'login'),
    palette: pick(params.get('palette'), ['crct', 'legacy'], 'crct'),
    mode: pick(params.get('theme'), ['light', 'dark'], 'light'),
  }
}

function buildUrl(next: ViewState): string {
  const params = new URLSearchParams({ scene: next.scene, surface: next.surface, palette: next.palette, theme: next.mode })
  return `${window.location.pathname}?${params.toString()}`
}

function renderMock(state: ViewState): string {
  if (state.surface === 'login') {
    return SCENES[state.scene].login === 'full'
      ? loginFullMock(state.palette)
      : loginSplitMock(state.palette, state.scene === 'tree' ? 'bottom' : 'center')
  }
  if (state.surface === 'dashboard') return dashboardMock(state.scene === 'tree' ? 'card' : 'banner')
  return shellMock(state.palette)
}

function sceneOptions(state: ViewState): SceneOptions {
  const scene = SCENES[state.scene]
  if (state.surface === 'login') return { backdrop: scene.login === 'full' ? 'surface' : 'brand', orbit: state.scene === 'tree' }
  if (state.surface === 'dashboard') return { backdrop: 'surface', orbit: state.scene === 'tree' }
  return { backdrop: 'surface', density: scene.density }
}

const state = readState()
applyTheme(state.palette, state.mode)

const view = document.getElementById('view')
const bar = document.getElementById('bar')
if (!view || !bar) throw new Error('Не найдены контейнеры прототипа')

view.innerHTML = renderMock(state)
const canvas = view.querySelector('canvas')
const mount = canvas ? mountScene(canvas, FACTORIES[state.scene], sceneOptions(state)) : null

const syncLogo = (): void => {
  const logo = view.querySelector<HTMLImageElement>('img[data-proto-logo]')
  const sources = themes[state.palette].logo
  if (!logo || !sources) return
  const source = state.mode === 'dark' ? (sources.dark || sources.light) : (sources.light || sources.dark)
  if (source) logo.src = source
}
syncLogo()

const navigate = (patch: Partial<ViewState>): void => {
  window.location.assign(buildUrl({ ...state, ...patch }))
}

view.addEventListener('submit', (event) => event.preventDefault())
view.addEventListener('click', (event) => {
  const target = event.target as HTMLElement
  if (target.closest('a[href="#"]')) event.preventDefault()
  const action = target.closest<HTMLElement>('[data-action]')?.dataset.action
  if (action === 'zoom-in') mount?.zoomBy(1.2)
  if (action === 'zoom-out') mount?.zoomBy(1 / 1.2)
  if (action === 'sidebar') view.classList.add('proto-sidebar-open')
  if (action === 'sidebar-close') view.classList.remove('proto-sidebar-open')
})

bar.innerHTML = barMarkup(state)
bar.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-key]')
  const key = button?.dataset.key
  const value = button?.dataset.value
  if (!button || button.disabled || !value) return
  if (key === 'mode') {
    state.mode = value as ViewState['mode']
    applyTheme(state.palette, state.mode)
    window.history.replaceState(null, '', buildUrl(state))
    syncBar(bar, state)
    syncLogo()
  } else if (key === 'scene') navigate({ scene: value as SceneId })
  else if (key === 'surface') navigate({ surface: value as Surface })
  else if (key === 'palette') navigate({ palette: value as Palette })
})

const fps = bar.querySelector<HTMLElement>('[data-fps]')
canvas?.addEventListener('proto:fps', (event) => {
  if (fps) fps.textContent = String((event as CustomEvent<number>).detail)
})
