import { icon } from './icons'
import type { Mode, Palette } from './theme'

export type SceneId = 'network' | 'shapes' | 'tree'
export type Surface = 'login' | 'dashboard' | 'shell'

export interface ViewState {
  scene: SceneId
  surface: Surface
  palette: Palette
  mode: Mode
}

export interface SceneMeta {
  name: string
  tagline: string
  login: 'split' | 'full'
  shell: boolean
  density: number
}

export const SCENES: Record<SceneId, SceneMeta> = {
  network: { name: 'Сеть', tagline: 'Сдержанный корпоративный стиль', login: 'split', shell: true, density: 0.5 },
  shapes: { name: 'Геометрия', tagline: 'Выразительный и иммерсивный стиль', login: 'full', shell: true, density: 1 },
  tree: { name: 'Структура', tagline: '3D-визуализация данных', login: 'split', shell: false, density: 1 },
}

export const SURFACES: Array<[Surface, string]> = [['login', 'Вход'], ['dashboard', 'Дашборд'], ['shell', 'Каркас']]
export const PALETTES: Array<[Palette, string]> = [['crct', 'ЦРЦТ'], ['legacy', 'Классика']]

function chips(key: string, items: Array<[string, string]>, active: string, titles: Record<string, string> = {}, disabled: string[] = []): string {
  return items
    .map(([value, label]) => {
      const attrs = [
        `data-key="${key}"`,
        `data-value="${value}"`,
        value === active ? 'data-active="true"' : '',
        titles[value] ? `title="${titles[value]}"` : '',
        disabled.includes(value) ? 'disabled title="Для этой сцены фоновая анимация не предусмотрена"' : '',
      ].filter(Boolean).join(' ')
      return `<button type="button" class="proto-chip" ${attrs}>${label}</button>`
    })
    .join('')
}

export function barMarkup(state: ViewState): string {
  const nextMode: Mode = state.mode === 'dark' ? 'light' : 'dark'
  const sceneTitles = Object.fromEntries(Object.entries(SCENES).map(([id, meta]) => [id, meta.tagline]))
  const sceneChips = (Object.entries(SCENES) as Array<[SceneId, SceneMeta]>).map(([id, meta]): [string, string] => [id, meta.name])
  return `
    <div class="glass rounded-2xl border border-border/60 shadow-lg p-1.5 flex items-end gap-2" role="toolbar" aria-label="Настройки прототипа">
      <div class="proto-bar-group">
        <span class="proto-bar-label">Сцена</span>
        <div class="flex items-center gap-1">${chips('scene', sceneChips, state.scene, sceneTitles)}</div>
      </div>
      <span class="proto-bar-sep"></span>
      <div class="proto-bar-group">
        <span class="proto-bar-label">Экран</span>
        <div class="flex items-center gap-1">${chips('surface', SURFACES, state.surface, {}, SCENES[state.scene].shell ? [] : ['shell'])}</div>
      </div>
      <span class="proto-bar-sep"></span>
      <div class="proto-bar-group">
        <span class="proto-bar-label">Палитра</span>
        <div class="flex items-center gap-1">${chips('palette', PALETTES, state.palette)}</div>
      </div>
      <button type="button" class="proto-chip proto-chip-icon" data-key="mode" data-value="${nextMode}" title="${state.mode === 'dark' ? 'Светлая тема' : 'Тёмная тема'}">${icon(state.mode === 'dark' ? 'sun' : 'moon')}</button>
      <span class="proto-fps"><span data-fps>—</span> fps</span>
    </div>`
}

export function syncBar(bar: HTMLElement, state: ViewState): void {
  bar.querySelectorAll<HTMLButtonElement>('button[data-key]').forEach((button) => {
    if (button.dataset.key === 'mode') {
      const nextMode: Mode = state.mode === 'dark' ? 'light' : 'dark'
      button.dataset.value = nextMode
      button.title = state.mode === 'dark' ? 'Светлая тема' : 'Тёмная тема'
      button.innerHTML = icon(state.mode === 'dark' ? 'sun' : 'moon')
      return
    }
    const current = state[button.dataset.key as keyof ViewState]
    button.toggleAttribute('data-active', button.dataset.value === current)
  })
}
