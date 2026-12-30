import * as THREE from 'three'
import { themes } from '@/shared/theme/themes'

export type Palette = 'crct' | 'legacy'
export type Mode = 'light' | 'dark'

const listeners = new Set<(dark: boolean) => void>()

export function applyTheme(palette: Palette, mode: Mode): void {
  const root = document.documentElement
  for (const [name, value] of Object.entries(themes[palette][mode])) root.style.setProperty(name, value)
  root.dataset.theme = palette
  root.classList.toggle('dark', mode === 'dark')
  listeners.forEach((listener) => listener(mode === 'dark'))
}

export function onThemeChange(listener: (dark: boolean) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function isDark(): boolean {
  return document.documentElement.classList.contains('dark')
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export function color(name: string): THREE.Color {
  const [hue, saturation, lightness] = cssVar(name).split(/\s+/).map((part) => parseFloat(part))
  return new THREE.Color().setHSL(hue / 360, saturation / 100, lightness / 100)
}

export function hueColor(hue: number, saturation: number, lightness: number): THREE.Color {
  return new THREE.Color().setHSL(hue / 360, saturation, lightness)
}
