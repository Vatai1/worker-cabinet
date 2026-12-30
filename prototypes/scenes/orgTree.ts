import * as THREE from 'three'
import { createRandom, FIELD_OF_VIEW, setGlowBlending, type SceneFactory } from '../lib/kit'
import { color, cssVar, hueColor, isDark } from '../lib/theme'
import { createGlowTexture } from '../lib/textures'

interface Department {
  name: string
  head: string
  hue: number
  roles: string[]
  size: number
}

interface TreeNode {
  level: number
  dept: number
  title: string
  subtitle: string
  people: number
  position: THREE.Vector3
  radiusPx: number
}

interface TreeEdge { from: number; to: number; dept: number; root: boolean }

interface Label {
  sprite: THREE.Sprite
  node: TreeNode
  width: number
  height: number
}

const DEPARTMENTS: Department[] = [
  { name: 'Разработка', head: 'Морозова Е. В.', hue: 206, roles: ['Инженер', 'Ведущий инженер', 'Техник'], size: 9 },
  { name: 'Аналитика', head: 'Зайцева М. И.', hue: 172, roles: ['Аналитик', 'Методист'], size: 6 },
  { name: 'Кадры и HR', head: 'Фёдорова О. С.', hue: 330, roles: ['Специалист по кадрам', 'Инспектор'], size: 5 },
  { name: 'Финансы', head: 'Орлова Т. Н.', hue: 36, roles: ['Бухгалтер', 'Экономист'], size: 4 },
  { name: 'Инфраструктура', head: 'Сидоров П. А.', hue: 262, roles: ['Системный администратор', 'Инженер связи'], size: 7 },
  { name: 'Документооборот', head: 'Белова И. К.', hue: 12, roles: ['Делопроизводитель', 'Специалист'], size: 5 },
]

const SURNAMES = ['Иванов', 'Петров', 'Кузнецова', 'Смирнов', 'Попова', 'Васильев', 'Соколова', 'Михайлов', 'Новикова', 'Фёдоров', 'Морозов', 'Волкова', 'Николаев', 'Егорова']
const INITIALS = ['А. А.', 'С. И.', 'Д. П.', 'Е. В.', 'И. С.', 'К. Д.', 'М. А.', 'О. Н.', 'П. Е.', 'Т. В.', 'Н. Г.', 'А. И.']
const ROOT_NAME = 'ЦРЦТ'
const ROOT_HEAD = 'Волков А. П.'
const LEVEL_RADIUS = [0, 3.3, 5.5]
const LEVEL_HEIGHT = [3.2, 0.35, -0.35]
const NODE_PX = [12, 8, 4.5]
const LABEL_PX = 13
const GROUND_Y = -1.05
const INITIAL_YAW = 0.6
const INITIAL_PITCH = 0.5

function plural(count: number, forms: [string, string, string]): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} ${forms[0]}`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ${forms[1]}`
  return `${count} ${forms[2]}`
}

function buildTree(): TreeNode[] {
  const random = createRandom(7)
  const total = DEPARTMENTS.reduce((sum, dept) => sum + dept.size, 0)
  const people = (count: number): string => plural(count, ['сотрудник', 'сотрудника', 'сотрудников'])
  const nodes: TreeNode[] = [{
    level: 0,
    dept: -1,
    title: ROOT_NAME,
    subtitle: `${people(total)} · ${ROOT_HEAD}`,
    people: total,
    position: new THREE.Vector3(0, LEVEL_HEIGHT[0], 0),
    radiusPx: NODE_PX[0],
  }]
  DEPARTMENTS.forEach((dept, k) => {
    const angle = (k / DEPARTMENTS.length) * Math.PI * 2
    nodes.push({
      level: 1,
      dept: k,
      title: dept.name,
      subtitle: `${people(dept.size)} · ${dept.head}`,
      people: dept.size,
      position: new THREE.Vector3(Math.cos(angle) * LEVEL_RADIUS[1], LEVEL_HEIGHT[1], Math.sin(angle) * LEVEL_RADIUS[1]),
      radiusPx: NODE_PX[1],
    })
    for (let e = 0; e < dept.size; e++) {
      const spread = (1.15 / Math.max(dept.size - 1, 1)) * (e - (dept.size - 1) / 2)
      const radius = LEVEL_RADIUS[2] + (random() - 0.5) * 0.9
      const a = angle + spread
      nodes.push({
        level: 2,
        dept: k,
        title: `${SURNAMES[Math.floor(random() * SURNAMES.length)]} ${INITIALS[Math.floor(random() * INITIALS.length)]}`,
        subtitle: `${dept.roles[e % dept.roles.length]} · ${dept.name}`,
        people: 1,
        position: new THREE.Vector3(Math.cos(a) * radius, LEVEL_HEIGHT[2] + (random() - 0.5) * 0.3, Math.sin(a) * radius),
        radiusPx: NODE_PX[2],
      })
    }
  })
  return nodes
}

function buildEdges(nodes: TreeNode[]): TreeEdge[] {
  const departmentHead = new Map<number, number>()
  nodes.forEach((node, index) => {
    if (node.level === 1) departmentHead.set(node.dept, index)
  })
  return nodes.flatMap((node, index) => {
    if (node.level === 0) return []
    const root = node.level === 1
    return [{ from: root ? 0 : (departmentHead.get(node.dept) ?? 0), to: index, dept: node.dept, root }]
  })
}

function createLabelTexture(text: string): { texture: THREE.CanvasTexture; width: number; height: number } {
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const font = `600 ${LABEL_PX}px "Azoft Sans", "Roboto", system-ui, sans-serif`
  const paddingX = 10
  const paddingY = 6
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  let textWidth = text.length * LABEL_PX * 0.6
  if (context) {
    context.font = font
    textWidth = context.measureText(text).width
  }
  const width = Math.ceil(textWidth + paddingX * 2)
  const height = LABEL_PX + paddingY * 2
  canvas.width = Math.ceil(width * ratio)
  canvas.height = Math.ceil(height * ratio)
  if (context) {
    context.scale(ratio, ratio)
    context.font = font
    context.fillStyle = `hsl(${cssVar('--card')} / 0.92)`
    context.beginPath()
    context.roundRect(0.5, 0.5, width - 1, height - 1, 9)
    context.fill()
    context.strokeStyle = `hsl(${cssVar('--border')})`
    context.lineWidth = 1
    context.stroke()
    context.fillStyle = `hsl(${cssVar('--foreground')})`
    context.textBaseline = 'middle'
    context.fillText(text, paddingX, height / 2 + 0.5)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return { texture, width, height }
}

export const createOrgTreeScene: SceneFactory = (ctx, options) => {
  const { scene, camera, canvas } = ctx
  const brand = options.backdrop === 'brand'
  const nodes = buildTree()
  const edges = buildEdges(nodes)
  ctx.setOrbit(INITIAL_YAW, INITIAL_PITCH, 1)

  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.6))
  const light = new THREE.DirectionalLight(0xffffff, 2.8)
  light.position.set(5, 9, 6)
  scene.add(light)

  const nodeMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 28, 18), new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.05 }), nodes.length)
  const hitMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial(), nodes.length)
  hitMesh.visible = false
  nodeMesh.frustumCulled = false
  scene.add(nodeMesh, hitMesh)

  const edgePositions = new Float32Array(edges.length * 6)
  edges.forEach((edge, index) => {
    nodes[edge.from].position.toArray(edgePositions, index * 6)
    nodes[edge.to].position.toArray(edgePositions, index * 6 + 3)
  })
  const edgeColors = new Float32Array(edges.length * 6)
  const edgeGeometry = new THREE.BufferGeometry()
  edgeGeometry.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3))
  const edgeColorAttribute = new THREE.BufferAttribute(edgeColors, 3).setUsage(THREE.DynamicDrawUsage)
  edgeGeometry.setAttribute('color', edgeColorAttribute)
  const edgeLines = new THREE.LineSegments(edgeGeometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false }))
  edgeLines.frustumCulled = false
  scene.add(edgeLines)

  const glowMaterial = new THREE.MeshBasicMaterial({ map: createGlowTexture(), transparent: true, depthWrite: false })
  const glow = new THREE.Mesh(new THREE.CircleGeometry(LEVEL_RADIUS[2] + 1.3, 64), glowMaterial)
  glow.rotation.x = -Math.PI / 2
  glow.position.y = GROUND_Y
  scene.add(glow)

  const grid = new THREE.PolarGridHelper(LEVEL_RADIUS[2] + 1.2, 12, 4, 72, 0xffffff, 0xffffff)
  const gridMaterial = grid.material as THREE.LineBasicMaterial
  gridMaterial.transparent = true
  grid.position.y = GROUND_Y + 0.01
  scene.add(grid)

  const tip = document.createElement('div')
  tip.className = 'proto-tip'
  const tipTitle = document.createElement('strong')
  const tipSubtitle = document.createElement('span')
  tip.append(tipTitle, tipSubtitle)
  canvas.parentElement?.appendChild(tip)

  const matrix = new THREE.Matrix4()
  const identity = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  const scratch = new THREE.Color()
  const projected = new THREE.Vector3()
  const probe = new THREE.Vector3()
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const nodeCurrent = new Float32Array(nodes.length * 3)
  const nodeTarget = new Float32Array(nodes.length * 3)
  const edgeTarget = new Float32Array(edges.length * 6)

  let labels: Label[] = []
  let unit = 0.01
  let labelUnit = 0.001
  let baseDistance = 13
  let lookY = 0
  let focus = -1
  let hovered = -1
  let renderedHover = -1
  let idle = 0
  let pressX = 0
  let pressY = 0

  const setInstance = (index: number, factor: number): void => {
    const node = nodes[index]
    matrix.compose(node.position, identity, scale.setScalar(node.radiusPx * unit * factor))
    nodeMesh.setMatrixAt(index, matrix)
    matrix.compose(node.position, identity, scale.setScalar(Math.max(node.radiusPx * 2.4, 11) * unit))
    hitMesh.setMatrixAt(index, matrix)
  }

  const refreshInstances = (): void => {
    nodes.forEach((_, index) => setInstance(index, index === renderedHover ? 1.4 : 1))
    nodeMesh.instanceMatrix.needsUpdate = true
    hitMesh.instanceMatrix.needsUpdate = true
  }

  const placeLabels = (): void => {
    labels.forEach((label) => {
      label.sprite.scale.set(label.width * labelUnit, label.height * labelUnit, 1)
      label.sprite.position.copy(label.node.position)
      label.sprite.position.y += (label.node.radiusPx + 9) * unit
    })
  }

  const clearLabels = (): void => {
    labels.forEach((label) => {
      scene.remove(label.sprite)
      label.sprite.material.map?.dispose()
      label.sprite.material.dispose()
    })
    labels = []
  }

  const buildLabels = (): void => {
    clearLabels()
    labels = nodes
      .filter((node) => node.level < 2)
      .map((node) => {
        const label = createLabelTexture(`${node.title} · ${node.people}`)
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: label.texture, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false }))
        sprite.center.set(0.5, 0)
        sprite.renderOrder = 10
        scene.add(sprite)
        return { sprite, node, width: label.width, height: label.height }
      })
    placeLabels()
  }

  const baseNodeColor = (node: TreeNode, dark: boolean): THREE.Color => {
    if (node.level === 0) return brand ? new THREE.Color(1, 1, 1) : color('--primary')
    const hue = DEPARTMENTS[node.dept].hue
    if (brand) return hueColor(hue, 0.8, node.level === 1 ? 0.74 : 0.84)
    return hueColor(hue, 0.72, dark ? (node.level === 1 ? 0.6 : 0.72) : node.level === 1 ? 0.46 : 0.56)
  }

  const dimColor = (dark: boolean): THREE.Color => (brand ? new THREE.Color(1, 1, 1).multiplyScalar(0.3) : hueColor(215, 0.14, dark ? 0.32 : 0.78))

  const baseEdgeColor = (edge: TreeEdge, dark: boolean): THREE.Color => {
    if (brand) return edge.root ? new THREE.Color(1, 1, 1) : hueColor(DEPARTMENTS[edge.dept].hue, 0.7, 0.8)
    return edge.root ? color('--primary') : hueColor(DEPARTMENTS[edge.dept].hue, 0.7, dark ? 0.55 : 0.5)
  }

  const applyTheme = (dark: boolean): void => {
    nodes.forEach((node, index) => {
      const active = focus < 0 || node.level === 0 || node.dept === focus
      scratch.copy(active ? baseNodeColor(node, dark) : dimColor(dark))
      scratch.toArray(nodeTarget, index * 3)
    })
    edges.forEach((edge, index) => {
      scratch.copy(focus < 0 || edge.dept === focus ? baseEdgeColor(edge, dark) : dimColor(dark))
      scratch.toArray(edgeTarget, index * 6)
      scratch.toArray(edgeTarget, index * 6 + 3)
    })
    glowMaterial.color.copy(brand ? new THREE.Color(1, 1, 1) : color('--primary'))
    setGlowBlending(glowMaterial, dark || brand)
    glowMaterial.opacity = brand ? 0.4 : dark ? 0.5 : 0.4
    gridMaterial.color.setScalar(brand || dark ? 0.5 : 0.62)
    gridMaterial.opacity = brand ? 0.28 : dark ? 0.3 : 0.4
    buildLabels()
  }

  const pick = (): number => {
    if (!ctx.pointer.inside) return -1
    ndc.set(ctx.pointer.x, ctx.pointer.y)
    raycaster.setFromCamera(ndc, camera)
    const hit = raycaster.intersectObject(hitMesh, false)[0]
    return hit && hit.instanceId !== undefined ? hit.instanceId : -1
  }

  const updateTip = (): void => {
    if (hovered < 0) {
      delete tip.dataset.open
      return
    }
    tipTitle.textContent = nodes[hovered].title
    tipSubtitle.textContent = nodes[hovered].subtitle
    tip.dataset.open = 'true'
  }

  const onPointerDown = (event: PointerEvent): void => {
    pressX = event.clientX
    pressY = event.clientY
    idle = 0
  }

  const onPointerUp = (event: PointerEvent): void => {
    idle = 0
    if (Math.hypot(event.clientX - pressX, event.clientY - pressY) > 5) return
    const index = pick()
    if (index < 0 || nodes[index].level !== 1) focus = -1
    else focus = focus === nodes[index].dept ? -1 : nodes[index].dept
    applyTheme(isDark())
  }

  const measureLookY = (centerFraction: number): number => {
    const cosPitch = Math.cos(INITIAL_PITCH)
    camera.position.set(
      Math.sin(INITIAL_YAW) * cosPitch * baseDistance,
      Math.sin(INITIAL_PITCH) * baseDistance,
      Math.cos(INITIAL_YAW) * cosPitch * baseDistance,
    )
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const projectY = (x: number, y: number, z: number): number => ((1 - probe.set(x, y, z).project(camera).y) / 2) * ctx.height
    const top = Math.min(projectY(0, LEVEL_HEIGHT[0] + 0.5, 0), projectY(0, LEVEL_HEIGHT[2], -LEVEL_RADIUS[2]))
    const bottom = Math.max(projectY(0, LEVEL_HEIGHT[2], LEVEL_RADIUS[2]), projectY(LEVEL_RADIUS[2], LEVEL_HEIGHT[2], 0))
    const worldPerPixel = (2 * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2)) * baseDistance) / ctx.height
    return -(((top + bottom) / 2 - centerFraction * ctx.height) * worldPerPixel) / cosPitch
  }

  const update = (_time: number, delta: number): void => {
    const distance = baseDistance / ctx.orbit.zoom
    const cosPitch = Math.cos(ctx.orbit.pitch)
    camera.position.set(
      Math.sin(ctx.orbit.yaw) * cosPitch * distance,
      Math.sin(ctx.orbit.pitch) * distance,
      Math.cos(ctx.orbit.yaw) * cosPitch * distance,
    )
    camera.lookAt(0, lookY, 0)

    idle += delta
    if (idle > 4 && !ctx.reduceMotion) ctx.rotateBy(delta * 0.16)

    hovered = pick()
    if (hovered !== renderedHover) {
      refreshInstances()
      updateTip()
      renderedHover = hovered
    }
    canvas.style.cursor = hovered >= 0 ? 'pointer' : ''

    const rate = delta > 0 ? 1 - Math.exp(-delta * 9) : 1
    for (let i = 0; i < nodeCurrent.length; i++) nodeCurrent[i] += (nodeTarget[i] - nodeCurrent[i]) * rate
    for (let i = 0; i < edgeColors.length; i++) edgeColors[i] += (edgeTarget[i] - edgeColors[i]) * rate
    nodes.forEach((_, index) => {
      scratch.fromArray(nodeCurrent, index * 3)
      nodeMesh.setColorAt(index, scratch)
    })
    if (nodeMesh.instanceColor) nodeMesh.instanceColor.needsUpdate = true
    edgeColorAttribute.needsUpdate = true

    if (hovered >= 0) {
      projected.copy(nodes[hovered].position).project(camera)
      const x = ((projected.x + 1) / 2) * ctx.width
      const y = ((1 - projected.y) / 2) * ctx.height
      tip.style.transform = `translate(${x}px, ${y}px) translate(-50%, -140%)`
    }
  }

  const layout = (): void => {
    const aspect = Math.max(ctx.width / ctx.height, 0.2)
    baseDistance = Math.max(12.8, 17.8 / aspect)
    unit = (2 * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2)) * baseDistance) / ctx.height
    labelUnit = (2 * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2))) / ctx.height
    lookY = measureLookY(brand ? 0.36 : 0.5)
    refreshInstances()
    placeLabels()
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointerup', onPointerUp)
  applyTheme(isDark())

  return {
    update,
    resize: layout,
    theme: applyTheme,
    dispose: () => {
      clearLabels()
      tip.remove()
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.style.cursor = ''
    },
  }
}
