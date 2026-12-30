import * as THREE from 'three'

export interface PointerState {
  x: number
  y: number
  inside: boolean
}

export interface ViewSize {
  width: number
  height: number
}

export interface SceneContext {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly canvas: HTMLCanvasElement
  readonly pointer: PointerState
  readonly reduceMotion: boolean
  readonly width: number
  readonly height: number
  viewSize: () => ViewSize
}

export interface SceneHandle {
  update: (time: number, delta: number) => void
  resize?: (width: number, height: number) => void
  theme?: (dark: boolean) => void
  dispose?: () => void
}

export type SceneFactory = (ctx: SceneContext) => SceneHandle

export interface SceneMount {
  destroy: () => void
  applyTheme: (dark: boolean) => void
}

export const FIELD_OF_VIEW = 42

const MAX_PIXEL_RATIO = 2
const STATIC_TIME = 4.2

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function createRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function damp(current: number, target: number, delta: number, speed: number): number {
  return current + (target - current) * (delta > 0 ? 1 - Math.exp(-delta * speed) : 1)
}

export function setGlowBlending(material: THREE.Material, glow: boolean): void {
  if (!glow) {
    material.blending = THREE.NormalBlending
    return
  }
  material.blending = THREE.CustomBlending
  material.blendEquation = THREE.AddEquation
  material.blendSrc = THREE.SrcAlphaFactor
  material.blendDst = THREE.OneFactor
  material.blendEquationAlpha = THREE.AddEquation
  material.blendSrcAlpha = THREE.ZeroFactor
  material.blendDstAlpha = THREE.OneFactor
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export function isDark(): boolean {
  return document.documentElement.classList.contains('dark')
}

export function themeColor(name: string): THREE.Color {
  const [hue, saturation, lightness] = cssVar(name).split(/\s+/).map((part) => parseFloat(part))
  return new THREE.Color().setHSL(hue / 360, saturation / 100, lightness / 100)
}

export function hueColor(hue: number, saturation: number, lightness: number): THREE.Color {
  return new THREE.Color().setHSL(hue / 360, saturation, lightness)
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line)) return
    object.geometry.dispose()
    const material = object.material as THREE.Material | THREE.Material[]
    const materials = Array.isArray(material) ? material : [material]
    materials.forEach((item) => {
      Object.values(item).forEach((value) => {
        if (value instanceof THREE.Texture) value.dispose()
      })
      item.dispose()
    })
  })
}

function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  const attributes: WebGLContextAttributes = { alpha: true, depth: true, stencil: false, antialias: true, powerPreference: 'high-performance' }
  try {
    return canvas.getContext('webgl2', attributes)
  } catch {
    return null
  }
}

export function mountScene(canvas: HTMLCanvasElement, factory: SceneFactory): SceneMount {
  const context = createContext(canvas)
  if (!context) {
    canvas.dataset.fallback = 'true'
    return { destroy: () => {}, applyTheme: () => {} }
  }

  const renderer = new THREE.WebGLRenderer({ canvas, context })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO))
  renderer.setClearColor(0x000000, 0)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 400)
  camera.position.set(0, 0, 10)

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const pointer: PointerState = { x: 0, y: 0, inside: false }

  let width = 1
  let height = 1
  let visible = true
  let dirty = true
  let lastTime = 0

  const ctx: SceneContext = {
    scene,
    camera,
    canvas,
    pointer,
    reduceMotion,
    get width() { return width },
    get height() { return height },
    viewSize: () => {
      const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2)) * camera.position.length()
      return { width: viewHeight * camera.aspect, height: viewHeight }
    },
  }

  const handle = factory(ctx)

  const resize = (): void => {
    width = Math.max(1, canvas.clientWidth)
    height = Math.max(1, canvas.clientHeight)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    handle.resize?.(width, height)
    dirty = true
  }

  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(canvas)

  const visibilityObserver = new IntersectionObserver((entries) => {
    visible = entries[0]?.isIntersecting ?? true
  })
  visibilityObserver.observe(canvas)

  const onPointerMove = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect()
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
    pointer.inside = pointer.x >= -1 && pointer.x <= 1 && pointer.y >= -1 && pointer.y <= 1
    dirty = true
  }

  window.addEventListener('pointermove', onPointerMove)

  const tick = (time: number): void => {
    const delta = lastTime ? Math.min((time - lastTime) / 1000, 0.05) : 0.016
    lastTime = time
    if (!visible || (reduceMotion && !dirty)) return
    handle.update(reduceMotion ? STATIC_TIME : time / 1000, reduceMotion ? 0 : delta)
    renderer.render(scene, camera)
    dirty = false
    canvas.dataset.ready = 'true'
  }

  resize()
  renderer.setAnimationLoop(tick)

  return {
    applyTheme: (dark) => {
      handle.theme?.(dark)
      dirty = true
    },
    destroy: () => {
      renderer.setAnimationLoop(null)
      resizeObserver.disconnect()
      visibilityObserver.disconnect()
      window.removeEventListener('pointermove', onPointerMove)
      handle.dispose?.()
      disposeTree(scene)
      renderer.dispose()
    },
  }
}
