import * as THREE from 'three'
import { createRandom, damp, hueColor, isDark, mountScene, setGlowBlending, themeColor, type SceneFactory, type SceneMount } from './threeKit'

interface ShapeSpec {
  build: () => THREE.BufferGeometry
  anchor: [number, number, number]
  scale: number
  spin: [number, number, number]
  float: number
  offset: number
  faceted: boolean
  accent: boolean
}

const BASE_DUST = 260

const SPECS: ShapeSpec[] = [
  { build: () => new THREE.TorusKnotGeometry(0.9, 0.26, 180, 28), anchor: [0.1, 0.2, 0.6], scale: 1, spin: [0.12, 0.22, 0.04], float: 0.9, offset: 0, faceted: false, accent: false },
  { build: () => faceted(new THREE.IcosahedronGeometry(1, 0)), anchor: [-0.6, 0.46, -1.6], scale: 0.82, spin: [0.1, -0.16, 0.06], float: 0.7, offset: 1.7, faceted: true, accent: true },
  { build: () => new THREE.TorusGeometry(0.9, 0.3, 28, 72), anchor: [-0.64, -0.4, -0.4], scale: 0.72, spin: [0.5, 0.12, 0], float: 0.8, offset: 3.1, faceted: false, accent: false },
  { build: () => faceted(new THREE.OctahedronGeometry(1, 0)), anchor: [0.4, 0.68, -2.2], scale: 0.52, spin: [0.08, 0.3, 0.1], float: 0.6, offset: 4.4, faceted: true, accent: false },
  { build: () => new THREE.CylinderGeometry(1.25, 1.25, 0.07, 72), anchor: [0.34, -0.62, -1.2], scale: 1, spin: [1.1, 0.2, 0.1], float: 1.1, offset: 2.3, faceted: false, accent: true },
  { build: () => faceted(new THREE.IcosahedronGeometry(1, 1)), anchor: [0.12, -0.5, 0.4], scale: 0.3, spin: [0.2, 0.26, 0.1], float: 1.3, offset: 5.2, faceted: true, accent: false },
]

const VERTEX_SHADER = `
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vView = cameraPosition - world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const FRAGMENT_SHADER = `
  uniform vec3 uEdge;
  uniform vec3 uFill;
  uniform float uPower;
  uniform float uStrength;
  uniform float uGlow;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec3 normal = normalize(vNormal);
    if (!gl_FrontFacing) normal = -normal;
    float rim = pow(1.0 - clamp(dot(normal, normalize(vView)), 0.0, 1.0), uPower);
    vec3 tint = mix(uFill, uEdge, rim);
    float alpha = mix(0.05, 1.0, rim) * uStrength * (gl_FrontFacing ? 1.0 : 0.4);
    gl_FragColor = vec4(tint + uEdge * rim * uGlow, alpha);
    #include <colorspace_fragment>
  }
`

function faceted(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source
  geometry.computeVertexNormals()
  return geometry
}

function createDotTexture(): THREE.CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context) {
    const half = size / 2
    const gradient = context.createRadialGradient(half, half, 0, half, half, half)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.3, 'rgba(255,255,255,0.9)')
    gradient.addColorStop(0.7, 'rgba(255,255,255,0.22)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function createScene(ctx: Parameters<SceneFactory>[0], density: number): ReturnType<SceneFactory> {
  const { scene, camera, canvas } = ctx
  camera.position.set(0, 0, 10)
  camera.lookAt(0, 0, 0)

  const group = new THREE.Group()
  scene.add(group)

  const shapes = SPECS.map((spec, index) => {
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uEdge: { value: new THREE.Color() },
        uFill: { value: new THREE.Color() },
        uPower: { value: spec.faceted ? 1.5 : 2.4 },
        uStrength: { value: 1 },
        uGlow: { value: 0 },
      },
    })
    const mesh = new THREE.Mesh(spec.build(), material)
    mesh.userData.index = index
    group.add(mesh)
    return { mesh, material, spec, hover: 1 }
  })
  const meshes = shapes.map((shape) => shape.mesh)

  const random = createRandom(11)
  const dustCount = Math.max(80, Math.round(BASE_DUST * density))
  const dustBase = new Float32Array(dustCount * 3)
  const dustSpeed = new Float32Array(dustCount)
  const dustPositions = new Float32Array(dustCount * 3)
  for (let i = 0; i < dustCount; i++) {
    dustBase[i * 3] = random()
    dustBase[i * 3 + 1] = random()
    dustBase[i * 3 + 2] = random() * 8 - 7
    dustSpeed[i] = 0.008 + random() * 0.02
  }
  const dustGeometry = new THREE.BufferGeometry()
  const dustAttribute = new THREE.BufferAttribute(dustPositions, 3).setUsage(THREE.DynamicDrawUsage)
  dustGeometry.setAttribute('position', dustAttribute)
  const dustMaterial = new THREE.PointsMaterial({ map: createDotTexture(), transparent: true, depthWrite: false })
  const dust = new THREE.Points(dustGeometry, dustMaterial)
  dust.frustumCulled = false
  group.add(dust)

  const extent = new THREE.Vector2(5, 4)
  const shiftX = new THREE.Vector2(1, 0)
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  let fit = 1

  const applyTheme = (dark: boolean): void => {
    shapes.forEach(({ material, spec }) => {
      material.uniforms.uEdge.value.copy(spec.accent ? hueColor(172, 1, 0.51) : themeColor(dark ? '--primary-light' : '--primary'))
      material.uniforms.uFill.value.copy(spec.accent ? hueColor(172, 0.9, 0.3) : themeColor('--primary-dark'))
      material.uniforms.uStrength.value = dark ? 0.95 : 0.8
      material.uniforms.uGlow.value = dark ? 0.5 : 0
      setGlowBlending(material, dark)
    })
    dustMaterial.color.copy(themeColor(dark ? '--primary-light' : '--primary'))
    setGlowBlending(dustMaterial, dark)
    dustMaterial.opacity = dark ? 0.6 : 0.4
  }

  const pick = (): number => {
    if (!ctx.pointer.inside) return -1
    ndc.set(ctx.pointer.x, ctx.pointer.y)
    raycaster.setFromCamera(ndc, camera)
    const hit = raycaster.intersectObjects(meshes, false)[0]
    return hit ? (hit.object.userData.index as number) : -1
  }

  const update = (time: number, delta: number): void => {
    camera.position.x = damp(camera.position.x, ctx.pointer.inside ? ctx.pointer.x * 0.7 : 0, delta, 5)
    camera.position.y = damp(camera.position.y, ctx.pointer.inside ? ctx.pointer.y * 0.45 : 0, delta, 5)
    camera.lookAt(0, 0, 0)

    const hovered = pick()
    canvas.style.cursor = hovered >= 0 ? 'pointer' : ''

    group.rotation.y = Math.sin(time * 0.15) * 0.1
    group.rotation.x = Math.sin(time * 0.11) * 0.05

    shapes.forEach((shape, index) => {
      const { spec, mesh } = shape
      mesh.rotation.set(time * spec.spin[0] + spec.offset, time * spec.spin[1] + spec.offset * 0.7, time * spec.spin[2])
      mesh.position.set(
        spec.anchor[0] * extent.x * shiftX.x + shiftX.y,
        spec.anchor[1] * extent.y + Math.sin(time * spec.float + spec.offset) * 0.24 * fit,
        spec.anchor[2] * fit,
      )
      shape.hover = damp(shape.hover, index === hovered ? 1.12 : 1, delta, 10)
      mesh.scale.setScalar(spec.scale * fit * shape.hover)
    })

    for (let i = 0; i < dustCount; i++) {
      const o = i * 3
      const drift = dustBase[o + 1] - time * dustSpeed[i]
      dustPositions[o] = ((dustBase[o] + Math.sin(time * 0.2 + i) * 0.01) * 2 - 1) * extent.x * 1.08
      dustPositions[o + 1] = ((drift - Math.floor(drift)) * 2 - 1) * extent.y * 1.08
      dustPositions[o + 2] = dustBase[o + 2]
    }
    dustAttribute.needsUpdate = true
  }

  const layout = (): void => {
    const view = ctx.viewSize()
    const unit = view.height / ctx.height
    const wide = view.width / view.height > 2.4
    fit = (Math.min(view.width, view.height) / 7.67) * (wide ? 1.25 : 1)
    extent.set((view.width / 2) * 0.94, (view.height / 2) * 0.86)
    shiftX.set(wide ? 0.4 : 1, wide ? extent.x * 0.5 : 0)
    dustMaterial.size = 4 * unit
  }

  applyTheme(isDark())

  return {
    update,
    resize: layout,
    theme: applyTheme,
  }
}

export interface ShapesSceneOptions {
  density?: number
}

export function mountShapesScene(canvas: HTMLCanvasElement, options: ShapesSceneOptions = {}): SceneMount {
  return mountScene(canvas, (ctx) => createScene(ctx, options.density ?? 1))
}
