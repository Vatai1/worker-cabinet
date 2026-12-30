import * as THREE from 'three'
import { onThemeChange } from './theme'

export interface OrbitState { yaw: number; pitch: number; zoom: number }
export interface PointerState { x: number; y: number; inside: boolean }
export interface ViewSize { width: number; height: number }

export interface SceneContext {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly canvas: HTMLCanvasElement
  readonly pointer: PointerState
  readonly orbit: OrbitState
  readonly reduceMotion: boolean
  readonly width: number
  readonly height: number
  viewSize: () => ViewSize
  setOrbit: (yaw: number, pitch: number, zoom: number) => void
  rotateBy: (yaw: number) => void
  zoomBy: (factor: number) => void
}

export interface SceneOptions {
  backdrop: 'brand' | 'surface'
  orbit?: boolean
  density?: number
}

export interface SceneHandle {
  update: (time: number, delta: number) => void
  resize?: (width: number, height: number) => void
  theme?: (dark: boolean) => void
  dispose?: () => void
}

export type SceneFactory = (ctx: SceneContext, options: SceneOptions) => SceneHandle

export interface SceneMount {
  destroy: () => void
  zoomBy: (factor: number) => void
}

export const FIELD_OF_VIEW = 42

const MAX_PIXEL_RATIO = 2
const STATIC_TIME = 4.2
const CAMERA_DISTANCE = 10
const YAW_SPEED = 0.0065
const PITCH_SPEED = 0.0045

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

export function mountScene(canvas: HTMLCanvasElement, factory: SceneFactory, options: SceneOptions): SceneMount {
  const context = createContext(canvas)
  if (!context) {
    canvas.dataset.fallback = 'true'
    return { destroy: () => {}, zoomBy: () => {} }
  }
  const renderer = new THREE.WebGLRenderer({ canvas, context })

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO))
  renderer.setClearColor(0x000000, 0)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 400)
  camera.position.set(0, 0, CAMERA_DISTANCE)

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const pointer: PointerState = { x: 0, y: 0, inside: false }
  const orbit: OrbitState = { yaw: 0, pitch: 0, zoom: 1 }
  const target: OrbitState = { yaw: 0, pitch: 0, zoom: 1 }

  let width = 1
  let height = 1
  let visible = true
  let dirty = true
  let lastTime = 0
  let frames = 0
  let statsTime = 0

  if (options.orbit) canvas.dataset.orbit = 'true'

  const zoomBy = (factor: number): void => {
    target.zoom = clamp(target.zoom * factor, 0.6, 2.2)
    dirty = true
  }

  const ctx: SceneContext = {
    scene,
    camera,
    canvas,
    pointer,
    orbit,
    reduceMotion,
    get width() { return width },
    get height() { return height },
    viewSize: () => {
      const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2)) * camera.position.length()
      return { width: viewHeight * camera.aspect, height: viewHeight }
    },
    setOrbit: (yaw, pitch, zoom) => {
      orbit.yaw = target.yaw = yaw
      orbit.pitch = target.pitch = pitch
      orbit.zoom = target.zoom = zoom
    },
    rotateBy: (yaw) => {
      target.yaw += yaw
    },
    zoomBy,
  }

  const handle = factory(ctx, options)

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

  const updatePointer = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect()
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
    pointer.inside = pointer.x >= -1 && pointer.x <= 1 && pointer.y >= -1 && pointer.y <= 1
    dirty = true
  }

  let dragging = false
  let spin = 0
  let lastX = 0
  let lastY = 0

  const onPointerDown = (event: PointerEvent): void => {
    if (!options.orbit || event.button !== 0) return
    dragging = true
    spin = 0
    lastX = event.clientX
    lastY = event.clientY
    canvas.dataset.dragging = 'true'
    try {
      canvas.setPointerCapture(event.pointerId)
    } catch {}
  }

  const onPointerMove = (event: PointerEvent): void => {
    updatePointer(event)
    if (!dragging) return
    const dx = event.clientX - lastX
    const dy = event.clientY - lastY
    lastX = event.clientX
    lastY = event.clientY
    target.yaw -= dx * YAW_SPEED
    target.pitch = clamp(target.pitch + dy * PITCH_SPEED, -0.2, 1.25)
    spin = reduceMotion ? 0 : dx
  }

  const onPointerUp = (): void => {
    if (!dragging) return
    dragging = false
    delete canvas.dataset.dragging
  }

  const onWheel = (event: WheelEvent): void => {
    if (!options.orbit || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    zoomBy(event.deltaY > 0 ? 0.9 : 1.1)
  }

  window.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })

  const offTheme = onThemeChange((dark) => {
    handle.theme?.(dark)
    dirty = true
  })

  const tick = (time: number): void => {
    const delta = lastTime ? Math.min((time - lastTime) / 1000, 0.05) : 0.016
    lastTime = time

    if (!dragging && Math.abs(spin) > 0.05) {
      target.yaw -= spin * YAW_SPEED
      spin *= 0.94
    }

    if (reduceMotion) {
      orbit.yaw = target.yaw
      orbit.pitch = target.pitch
      orbit.zoom = target.zoom
    } else {
      const ease = 1 - Math.exp(-delta * 9)
      orbit.yaw += (target.yaw - orbit.yaw) * ease
      orbit.pitch += (target.pitch - orbit.pitch) * ease
      orbit.zoom += (target.zoom - orbit.zoom) * ease
    }

    if (!visible || (reduceMotion && !dirty)) return

    handle.update(reduceMotion ? STATIC_TIME : time / 1000, reduceMotion ? 0 : delta)
    renderer.render(scene, camera)
    dirty = false
    canvas.dataset.ready = 'true'

    frames++
    if (time - statsTime >= 1000) {
      canvas.dispatchEvent(new CustomEvent<number>('proto:fps', { detail: Math.round((frames * 1000) / (time - statsTime)) }))
      frames = 0
      statsTime = time
    }
  }

  resize()
  renderer.setAnimationLoop(tick)

  return {
    zoomBy,
    destroy: () => {
      renderer.setAnimationLoop(null)
      resizeObserver.disconnect()
      visibilityObserver.disconnect()
      window.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      offTheme()
      handle.dispose?.()
      disposeTree(scene)
      renderer.dispose()
    },
  }
}
