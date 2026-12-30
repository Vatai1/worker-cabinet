import * as THREE from 'three'
import { clamp, createRandom, damp, setGlowBlending, type SceneFactory } from '../lib/kit'
import { color, hueColor, isDark } from '../lib/theme'
import { createDotTexture } from '../lib/textures'

interface NetworkNode {
  base: THREE.Vector3
  amp: THREE.Vector3
  freq: THREE.Vector3
  seed: THREE.Vector3
}

interface Link { a: number; b: number }

interface Network {
  nodes: NetworkNode[]
  links: Link[]
  degree: number[]
}

const MIN_NODES = 48
const MAX_NODES = 220
const MAX_LINKS = MAX_NODES * 3
const NODE_PX = 11
const HUB_PX = 6.5
const MARGIN_PX = 70
const SPACING_PX = 88
const LINK_PX = 170
const MAX_HUBS = 14
const PULSES = 24
const TINT_ORDER = [0, 0, 0, 0, 0, 1, 1, 1, 2, 3]

function buildNetwork(count: number, linkDistance: number, half: THREE.Vector3): Network {
  const random = createRandom(20261224)
  const nodes: NetworkNode[] = []
  for (let i = 0; i < count; i++) {
    nodes.push({
      base: new THREE.Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1),
      amp: new THREE.Vector3(0.018 + random() * 0.028, 0.018 + random() * 0.028, 0.01 + random() * 0.02),
      freq: new THREE.Vector3(0.15 + random() * 0.4, 0.15 + random() * 0.4, 0.15 + random() * 0.4),
      seed: new THREE.Vector3(random() * Math.PI * 2, random() * Math.PI * 2, random() * Math.PI * 2),
    })
  }

  const links: Link[] = []
  const degree: number[] = new Array<number>(count).fill(0)
  const offset = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    const near: Array<[number, number]> = []
    for (let j = 0; j < count; j++) {
      if (i === j) continue
      offset.copy(nodes[i].base).sub(nodes[j].base).multiply(half)
      const distance = offset.length()
      if (distance < linkDistance) near.push([j, distance])
    }
    near.sort((a, b) => a[1] - b[1])
    let added = 0
    for (const [j] of near) {
      if (added >= 3) break
      const duplicate = links.some((link) => (link.a === i && link.b === j) || (link.a === j && link.b === i))
      if (duplicate) continue
      links.push({ a: i, b: j })
      degree[i]++
      degree[j]++
      added++
    }
  }
  return { nodes, links, degree }
}

export const createNetworkScene: SceneFactory = (ctx, options) => {
  const { scene, camera } = ctx
  camera.position.set(0, 0, 10)
  camera.lookAt(0, 0, 0)

  const group = new THREE.Group()
  scene.add(group)

  const half = new THREE.Vector3(5, 4, 1.5)
  const white = new THREE.Color(1, 1, 1)
  const identity = new THREE.Quaternion()
  const matrix = new THREE.Matrix4()
  const hubPosition = new THREE.Vector3()
  const hubScale = new THREE.Vector3()
  const palette = { node: [white], line: white, hub: white, pulse: white }

  let network: Network = { nodes: [], links: [], degree: [] }
  let tints: THREE.Color[] = []
  let hubs: number[] = []
  let hubSize = 0.08
  let builtAspect = 0
  let rebuildTimer: number | undefined

  const positions = new Float32Array(MAX_NODES * 3)
  const colors = new Float32Array(MAX_NODES * 3)
  const pointsGeometry = new THREE.BufferGeometry()
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage)
  const colorAttribute = new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage)
  pointsGeometry.setAttribute('position', positionAttribute)
  pointsGeometry.setAttribute('color', colorAttribute)

  const linePositions = new Float32Array(MAX_LINKS * 2 * 3)
  const lineGeometry = new THREE.BufferGeometry()
  const lineAttribute = new THREE.BufferAttribute(linePositions, 3).setUsage(THREE.DynamicDrawUsage)
  lineGeometry.setAttribute('position', lineAttribute)

  const pulsePositions = new Float32Array(PULSES * 3)
  const pulseColors = new Float32Array(PULSES * 3)
  const pulseLink = new Uint16Array(PULSES)
  const pulseProgress = new Float32Array(PULSES)
  const pulseSpeed = new Float32Array(PULSES)
  const pulseGeometry = new THREE.BufferGeometry()
  const pulsePositionAttribute = new THREE.BufferAttribute(pulsePositions, 3).setUsage(THREE.DynamicDrawUsage)
  const pulseColorAttribute = new THREE.BufferAttribute(pulseColors, 3).setUsage(THREE.DynamicDrawUsage)
  pulseGeometry.setAttribute('position', pulsePositionAttribute)
  pulseGeometry.setAttribute('color', pulseColorAttribute)

  const texture = createDotTexture()
  const pointsMaterial = new THREE.PointsMaterial({ map: texture, transparent: true, depthWrite: false, vertexColors: true })
  const lineMaterial = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false })
  const hubMaterial = new THREE.MeshBasicMaterial({ transparent: true })
  const pulseMaterial = new THREE.PointsMaterial({ map: texture, transparent: true, depthWrite: false, vertexColors: true })

  const points = new THREE.Points(pointsGeometry, pointsMaterial)
  const lines = new THREE.LineSegments(lineGeometry, lineMaterial)
  const hubMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), hubMaterial, MAX_HUBS)
  const pulses = new THREE.Points(pulseGeometry, pulseMaterial)
  points.frustumCulled = false
  lines.frustumCulled = false
  pulses.frustumCulled = false
  hubMesh.frustumCulled = false
  group.add(points, lines, hubMesh, pulses)

  const assignTints = (): void => {
    const hubTint = palette.node[2]
    tints = network.nodes.map((_, index) => (hubs.includes(index) ? hubTint : palette.node[TINT_ORDER[(index * 7) % TINT_ORDER.length]]))
  }

  const applyPalette = (): void => {
    const dark = isDark()
    const glow = options.backdrop === 'brand' || dark
    if (options.backdrop === 'brand') {
      palette.node = [white, white, color('--accent'), color('--primary-light')]
      palette.line = white
      palette.hub = color('--accent')
      palette.pulse = white
    } else {
      palette.node = [color('--primary-light'), color('--primary-light'), color('--accent'), dark ? color('--muted-foreground') : hueColor(215, 0.12, 0.64)]
      palette.line = color(dark ? '--primary-light' : '--primary')
      palette.hub = color('--accent')
      palette.pulse = color(dark ? '--primary-light' : '--primary')
    }
    setGlowBlending(pointsMaterial, glow)
    setGlowBlending(pulseMaterial, glow)
    setGlowBlending(lineMaterial, glow)
    setGlowBlending(hubMaterial, glow)
    lineMaterial.opacity = options.backdrop === 'brand' ? 0.2 : dark ? 0.36 : 0.32
    lineMaterial.color.copy(palette.line)
    hubMaterial.color.copy(palette.hub)
    pulseMaterial.color.copy(palette.pulse)
    assignTints()
  }

  const layout = (): number => {
    const view = ctx.viewSize()
    const unit = view.height / ctx.height
    half.set((ctx.width / 2 + MARGIN_PX) * unit, (ctx.height / 2 + MARGIN_PX) * unit, view.height * 0.2)
    hubSize = HUB_PX * unit
    pointsMaterial.size = NODE_PX * unit
    pulseMaterial.size = NODE_PX * 1.9 * unit
    return unit
  }

  const rebuild = (): void => {
    const unit = layout()
    const density = options.density ?? 1
    const wanted = Math.round(((ctx.width * ctx.height) / (SPACING_PX * SPACING_PX)) * density)
    network = buildNetwork(clamp(wanted, MIN_NODES, MAX_NODES), LINK_PX * unit, half)
    network.links = network.links.slice(0, MAX_LINKS)
    hubs = network.degree
      .map((value, index) => ({ value, index }))
      .filter((item) => item.value >= 5)
      .sort((a, b) => b.value - a.value)
      .slice(0, MAX_HUBS)
      .map((item) => item.index)
    assignTints()
    hubMesh.count = hubs.length
    hubMesh.instanceMatrix.needsUpdate = true
    pointsGeometry.setDrawRange(0, network.nodes.length)
    lineGeometry.setDrawRange(0, network.links.length * 2)
    pulseGeometry.setDrawRange(0, Math.min(PULSES, network.links.length))
    builtAspect = ctx.width / ctx.height
    for (let i = 0; i < PULSES; i++) {
      pulseLink[i] = network.links.length ? i % network.links.length : 0
      pulseProgress[i] = i / PULSES
      pulseSpeed[i] = 0.25 + ((i * 37) % 10) / 22
    }
  }

  const scheduleRebuild = (): void => {
    window.clearTimeout(rebuildTimer)
    rebuildTimer = window.setTimeout(rebuild, 180)
  }

  const update = (time: number, delta: number): void => {
    group.rotation.y = damp(group.rotation.y, (ctx.pointer.inside ? ctx.pointer.x * 0.16 : 0) + Math.sin(time * 0.12) * 0.03, delta, 4)
    group.rotation.x = damp(group.rotation.x, (ctx.pointer.inside ? -ctx.pointer.y * 0.1 : 0) + Math.cos(time * 0.09) * 0.02, delta, 4)
    group.position.x = half.x / half.y > 2.4 ? half.x * 0.42 : 0

    const { nodes, links } = network
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]
      const o = i * 3
      positions[o] = (node.base.x + Math.sin(time * node.freq.x + node.seed.x) * node.amp.x) * half.x
      positions[o + 1] = (node.base.y + Math.sin(time * node.freq.y + node.seed.y) * node.amp.y) * half.y
      positions[o + 2] = (node.base.z + Math.sin(time * node.freq.z + node.seed.z) * node.amp.z) * half.z
      const tint = tints[i]
      const glow = 0.7 + 0.3 * Math.sin(time * 0.8 + node.seed.x * 2 + node.base.x * 3)
      colors[o] = tint.r * glow
      colors[o + 1] = tint.g * glow
      colors[o + 2] = tint.b * glow
    }
    positionAttribute.needsUpdate = true
    colorAttribute.needsUpdate = true

    for (let i = 0; i < links.length; i++) {
      const link = links[i]
      const a = link.a * 3
      const b = link.b * 3
      const o = i * 6
      linePositions[o] = positions[a]
      linePositions[o + 1] = positions[a + 1]
      linePositions[o + 2] = positions[a + 2]
      linePositions[o + 3] = positions[b]
      linePositions[o + 4] = positions[b + 1]
      linePositions[o + 5] = positions[b + 2]
    }
    lineAttribute.needsUpdate = true

    hubs.forEach((index, h) => {
      hubPosition.set(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2])
      hubScale.setScalar(hubSize)
      matrix.compose(hubPosition, identity, hubScale)
      hubMesh.setMatrixAt(h, matrix)
    })
    hubMesh.instanceMatrix.needsUpdate = true

    const pulseCount = Math.min(PULSES, links.length)
    for (let i = 0; i < pulseCount; i++) {
      pulseProgress[i] += pulseSpeed[i] * delta
      if (pulseProgress[i] >= 1) {
        pulseProgress[i] = 0
        pulseLink[i] = Math.floor(Math.random() * links.length)
      }
      const link = links[pulseLink[i]]
      const a = link.a * 3
      const b = link.b * 3
      const o = i * 3
      const progress = pulseProgress[i]
      pulsePositions[o] = positions[a] + (positions[b] - positions[a]) * progress
      pulsePositions[o + 1] = positions[a + 1] + (positions[b + 1] - positions[a + 1]) * progress
      pulsePositions[o + 2] = positions[a + 2] + (positions[b + 2] - positions[a + 2]) * progress
      const fade = Math.sin(progress * Math.PI)
      pulseColors[o] = fade
      pulseColors[o + 1] = fade
      pulseColors[o + 2] = fade
    }
    pulsePositionAttribute.needsUpdate = true
    pulseColorAttribute.needsUpdate = true
  }

  applyPalette()

  return {
    update,
    resize: () => {
      layout()
      const aspect = ctx.width / ctx.height
      if (!network.nodes.length) rebuild()
      else if (Math.abs(aspect - builtAspect) > builtAspect * 0.1) scheduleRebuild()
    },
    theme: applyPalette,
    dispose: () => {
      window.clearTimeout(rebuildTimer)
    },
  }
}
