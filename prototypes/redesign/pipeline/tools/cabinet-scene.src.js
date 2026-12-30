import * as THREE from 'three'

const MAX_PIXEL_RATIO = 2
const FIELD_OF_VIEW = 42
const STATIC_TIME = 4.2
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
const GRID_COLS = 46
const GRID_ROWS = 26
const GRID_SEG_X = 56
const GRID_SEG_Z = 26
const GRID_WIDTH = 46
const GRID_DEPTH = 30
const GRID_PULSES = 16

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const damp = (current, target, delta, speed) => current + (target - current) * (delta > 0 ? 1 - Math.exp(-delta * speed) : 1)
const smooth = (edge0, edge1, value) => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function createRandom(seed) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function setGlowBlending(material, glow) {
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

function createDotTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.3, 'rgba(255,255,255,0.9)')
    gradient.addColorStop(0.7, 'rgba(255,255,255,0.22)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function readPalette(element) {
  const style = getComputedStyle(element)
  const raw = (name, fallback) => style.getPropertyValue(name).trim() || fallback
  const node = new THREE.Color(raw('--scene-node', '#9FB3C8'))
  return {
    node: [node, node, new THREE.Color(raw('--scene-accent', '#2FD3BE')), new THREE.Color(raw('--scene-node-2', '#6E7E90'))],
    line: new THREE.Color(raw('--scene-line', '#2FD3BE')),
    accent: new THREE.Color(raw('--scene-accent', '#2FD3BE')),
    pulse: new THREE.Color(raw('--scene-pulse', '#5EE0CF')),
    glow: raw('--scene-glow', '1') !== '0',
    lineOpacity: Number(raw('--scene-line-opacity', '0.34')) || 0.34,
  }
}

function disposeTree(root) {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line)) return
    object.geometry.dispose()
    const material = object.material
    const materials = Array.isArray(material) ? material : [material]
    materials.forEach((item) => {
      Object.values(item).forEach((value) => {
        if (value instanceof THREE.Texture) value.dispose()
      })
      item.dispose()
    })
  })
}

function buildNetwork(count, linkDistance, half) {
  const random = createRandom(20261224)
  const nodes = []
  for (let i = 0; i < count; i++) {
    nodes.push({
      base: new THREE.Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1),
      amp: new THREE.Vector3(0.018 + random() * 0.028, 0.018 + random() * 0.028, 0.01 + random() * 0.02),
      freq: new THREE.Vector3(0.15 + random() * 0.4, 0.15 + random() * 0.4, 0.15 + random() * 0.4),
      seed: new THREE.Vector3(random() * Math.PI * 2, random() * Math.PI * 2, random() * Math.PI * 2),
    })
  }
  const links = []
  const degree = new Array(count).fill(0)
  const offset = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    const near = []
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
      if (links.some((link) => (link.a === i && link.b === j) || (link.a === j && link.b === i))) continue
      links.push({ a: i, b: j })
      degree[i]++
      degree[j]++
      added++
    }
  }
  return { nodes, links, degree }
}

function createNetwork(ctx) {
  const { scene, camera } = ctx
  camera.position.set(0, 0, 10)
  camera.lookAt(0, 0, 0)
  const group = new THREE.Group()
  scene.add(group)
  const half = new THREE.Vector3(5, 4, 1.5)
  const identity = new THREE.Quaternion()
  const matrix = new THREE.Matrix4()
  const hubPosition = new THREE.Vector3()
  const hubScale = new THREE.Vector3()
  let palette = readPalette(document.documentElement)
  let network = { nodes: [], links: [], degree: [] }
  let tints = []
  let hubs = []
  let hubSize = 0.08
  let builtAspect = 0
  let rebuildTimer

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

  const assignTints = () => {
    tints = network.nodes.map((_, index) => (hubs.includes(index) ? palette.node[2] : palette.node[TINT_ORDER[(index * 7) % TINT_ORDER.length]]))
  }

  const applyPalette = () => {
    palette = ctx.palette()
    setGlowBlending(pointsMaterial, palette.glow)
    setGlowBlending(pulseMaterial, palette.glow)
    setGlowBlending(lineMaterial, palette.glow)
    setGlowBlending(hubMaterial, palette.glow)
    lineMaterial.opacity = palette.lineOpacity
    lineMaterial.color.copy(palette.line)
    hubMaterial.color.copy(palette.accent)
    pulseMaterial.color.copy(palette.pulse)
    assignTints()
  }

  const layout = () => {
    const view = ctx.viewSize()
    const unit = view.height / ctx.height
    half.set((ctx.width / 2 + MARGIN_PX) * unit, (ctx.height / 2 + Math.min(MARGIN_PX, ctx.height * 0.12)) * unit, view.height * 0.2)
    hubSize = HUB_PX * unit
    pointsMaterial.size = NODE_PX * unit
    pulseMaterial.size = NODE_PX * 1.9 * unit
    return unit
  }

  const rebuild = () => {
    const unit = layout()
    const wanted = Math.round((ctx.width * ctx.height) / (SPACING_PX * SPACING_PX))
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

  const update = (time, delta) => {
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

  const handle = {
    update,
    resize: () => {
      layout()
      const aspect = ctx.width / ctx.height
      if (!network.nodes.length) rebuild()
      else if (Math.abs(aspect - builtAspect) > builtAspect * 0.1) {
        window.clearTimeout(rebuildTimer)
        rebuildTimer = window.setTimeout(rebuild, 180)
      }
    },
    palette: applyPalette,
    dispose: () => {
      window.clearTimeout(rebuildTimer)
    },
  }
  return handle
}

function createGrid(ctx) {
  const { scene, camera } = ctx
  camera.position.set(0, 5.4, 11)
  camera.lookAt(0, 0.2, -3)
  const group = new THREE.Group()
  scene.add(group)

  const alongX = GRID_ROWS * GRID_SEG_X
  const segmentCount = alongX + GRID_COLS * GRID_SEG_Z
  const positions = new Float32Array(segmentCount * 6)
  const colors = new Float32Array(segmentCount * 6)
  const geometry = new THREE.BufferGeometry()
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage)
  const colorAttribute = new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('position', positionAttribute)
  geometry.setAttribute('color', colorAttribute)
  const material = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false, vertexColors: true })
  const lines = new THREE.LineSegments(geometry, material)
  lines.frustumCulled = false
  group.add(lines)

  const stepX = GRID_WIDTH / GRID_SEG_X
  const stepZ = GRID_DEPTH / GRID_SEG_Z
  const near = 9

  const pulsePositions = new Float32Array(GRID_PULSES * 3)
  const pulseColors = new Float32Array(GRID_PULSES * 3)
  const pulseRow = new Uint8Array(GRID_PULSES)
  const pulseDir = new Int8Array(GRID_PULSES)
  const pulseProgress = new Float32Array(GRID_PULSES)
  const pulseSpeed = new Float32Array(GRID_PULSES)
  const pulseGeometry = new THREE.BufferGeometry()
  const pulsePositionAttribute = new THREE.BufferAttribute(pulsePositions, 3).setUsage(THREE.DynamicDrawUsage)
  const pulseColorAttribute = new THREE.BufferAttribute(pulseColors, 3).setUsage(THREE.DynamicDrawUsage)
  pulseGeometry.setAttribute('position', pulsePositionAttribute)
  pulseGeometry.setAttribute('color', pulseColorAttribute)
  const pulseMaterial = new THREE.PointsMaterial({ map: createDotTexture(), transparent: true, depthWrite: false, vertexColors: true })
  const pulses = new THREE.Points(pulseGeometry, pulseMaterial)
  pulses.frustumCulled = false
  group.add(pulses)
  const random = createRandom(20261225)
  for (let i = 0; i < GRID_PULSES; i++) {
    pulseRow[i] = Math.floor(random() * GRID_ROWS)
    pulseDir[i] = random() > 0.5 ? 1 : -1
    pulseProgress[i] = random()
    pulseSpeed[i] = 0.12 + random() * 0.16
  }

  let palette = readPalette(document.documentElement)
  let pointerMix = 0
  let accentPhase = 0
  const temp = new THREE.Color()

  const applyPalette = () => {
    palette = ctx.palette()
    setGlowBlending(material, palette.glow)
    setGlowBlending(pulseMaterial, palette.glow)
    pulseMaterial.color.copy(palette.pulse)
    pulseMaterial.size = 0.16
  }

  const height = (x, z, time) => {
    const wave = 0.42 * Math.sin(x * 0.42 + time * 0.5) * Math.cos(z * 0.36 + time * 0.32) + 0.12 * Math.sin((x + z) * 0.85 - time * 0.7)
    if (pointerMix < 0.01 || !ctx.pointer.inside) return wave
    const px = ctx.pointer.x * GRID_WIDTH * 0.3
    const pz = 3 - ctx.pointer.y * 6
    const distance = Math.hypot(x - px, z - pz)
    return wave + 0.7 * pointerMix * Math.exp(-distance * distance * 0.03) * Math.sin(distance * 1.5 - time * 2.4)
  }

  const fadeX = (x) => 1 - smooth(0.58, 1, Math.abs(x) / (GRID_WIDTH / 2))
  const fadeZ = (z) => smooth(near, 3.5, z) * (1 - smooth(-13, -21, z))

  const paint = (index, x, z, accent) => {
    const fade = fadeX(x) * fadeZ(z)
    const o = index * 3
    colors[o] = accent.r * fade
    colors[o + 1] = accent.g * fade
    colors[o + 2] = accent.b * fade
  }

  const update = (time, delta) => {
    pointerMix = damp(pointerMix, ctx.pointer.inside ? 1 : 0, delta, 5)
    group.rotation.z = damp(group.rotation.z, ctx.pointer.inside ? -ctx.pointer.x * 0.03 : 0, delta, 4)
    group.rotation.x = damp(group.rotation.x, ctx.pointer.inside ? ctx.pointer.y * 0.05 : 0, delta, 4)
    accentPhase = time

    for (let k = 0; k < segmentCount; k++) {
      const along = k < alongX
      const index = along ? k : k - alongX
      const seg = along ? index % GRID_SEG_X : index % GRID_SEG_Z
      const line = along ? (index - seg) / GRID_SEG_X : (index - seg) / GRID_SEG_Z
      const accent = (line % 6 === 0) ? palette.accent : palette.line
      const strength = (line % 6 === 0) ? 1 : 0.62
      temp.copy(accent).multiplyScalar(strength * (0.7 + 0.3 * Math.sin(time * 0.5 + line * 0.4)))
      const o = k * 6
      if (along) {
        const z = near - line * stepZ * ((GRID_ROWS - 1) / GRID_ROWS)
        const x0 = -GRID_WIDTH / 2 + seg * stepX
        positions[o] = x0
        positions[o + 1] = height(x0, z, time)
        positions[o + 2] = z
        positions[o + 3] = x0 + stepX
        positions[o + 4] = height(x0 + stepX, z, time)
        positions[o + 5] = z
        paint(k * 2, x0, z, temp)
        paint(k * 2 + 1, x0 + stepX, z, temp)
      } else {
        const x = -GRID_WIDTH / 2 + line * (GRID_WIDTH / (GRID_COLS - 1))
        const z0 = near - seg * stepZ
        positions[o] = x
        positions[o + 1] = height(x, z0, time)
        positions[o + 2] = z0
        positions[o + 3] = x
        positions[o + 4] = height(x, z0 - stepZ, time)
        positions[o + 5] = z0 - stepZ
        paint(k * 2, x, z0, temp)
        paint(k * 2 + 1, x, z0 - stepZ, temp)
      }
    }
    positionAttribute.needsUpdate = true
    colorAttribute.needsUpdate = true

    for (let i = 0; i < GRID_PULSES; i++) {
      pulseProgress[i] += pulseSpeed[i] * delta * pulseDir[i]
      if (pulseProgress[i] > 1 || pulseProgress[i] < 0) {
        pulseProgress[i] = pulseDir[i] > 0 ? 0 : 1
        pulseRow[i] = Math.floor(Math.random() * GRID_ROWS)
      }
      const z = near - pulseRow[i] * stepZ * ((GRID_ROWS - 1) / GRID_ROWS)
      const x = -GRID_WIDTH / 2 + pulseProgress[i] * GRID_WIDTH
      const o = i * 3
      pulsePositions[o] = x
      pulsePositions[o + 1] = height(x, z, time) + 0.04
      pulsePositions[o + 2] = z
      const fade = fadeX(x) * fadeZ(z) * Math.sin(pulseProgress[i] * Math.PI)
      pulseColors[o] = fade
      pulseColors[o + 1] = fade
      pulseColors[o + 2] = fade
    }
    pulsePositionAttribute.needsUpdate = true
    pulseColorAttribute.needsUpdate = true
  }

  return { update, palette: applyPalette, dispose: () => {} }
}

function mount(canvas, motif) {
  const context = canvas.getContext('webgl2', { alpha: true, depth: true, stencil: false, antialias: true, powerPreference: 'high-performance' })
  if (!context) {
    canvas.dataset.fallback = 'true'
    return null
  }
  canvas.style.pointerEvents = 'none'
  const renderer = new THREE.WebGLRenderer({ canvas, context })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO))
  renderer.setClearColor(0x000000, 0)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 400)
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const pointer = { x: 0, y: 0, inside: false }
  let width = 1
  let height = 1
  let visible = true
  let dirty = true
  let lastTime = 0

  const ctx = {
    scene,
    camera,
    pointer,
    reduceMotion,
    get width() { return width },
    get height() { return height },
    viewSize: () => {
      const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2)) * camera.position.length()
      return { width: viewHeight * camera.aspect, height: viewHeight }
    },
    palette: () => readPalette(canvas),
  }

  const handle = (motif === 'grid' ? createGrid : createNetwork)(ctx)

  const resize = () => {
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

  const onPointerMove = (event) => {
    const rect = canvas.getBoundingClientRect()
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
    pointer.inside = pointer.x >= -1 && pointer.x <= 1 && pointer.y >= -1 && pointer.y <= 1
    dirty = true
  }
  const onVisibility = () => {
    dirty = true
  }
  window.addEventListener('pointermove', onPointerMove)
  document.addEventListener('visibilitychange', onVisibility)

  const tick = (time) => {
    const delta = lastTime ? Math.min((time - lastTime) / 1000, 0.05) : 0.016
    lastTime = time
    if (document.hidden || !visible) return
    if (reduceMotion && !dirty) return
    handle.update(reduceMotion ? STATIC_TIME : time / 1000, reduceMotion ? 0 : delta)
    renderer.render(scene, camera)
    dirty = false
    canvas.dataset.ready = 'true'
  }

  resize()
  handle.palette()
  renderer.setAnimationLoop(tick)

  return {
    motif,
    palette: () => {
      handle.palette()
      dirty = true
    },
    destroy: () => {
      renderer.setAnimationLoop(null)
      resizeObserver.disconnect()
      visibilityObserver.disconnect()
      window.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('visibilitychange', onVisibility)
      handle.dispose?.()
      disposeTree(scene)
      renderer.dispose()
      delete canvas.dataset.ready
    },
  }
}

function sync() {
  const root = document.documentElement
  const scene = root.dataset.scene || 'off'
  const screen = root.dataset.screen || 'dashboard'
  const motif = root.dataset.motif === 'grid' ? 'grid' : 'network'
  document.querySelectorAll('canvas[data-scene-mount]').forEach((canvas) => {
    const surface = canvas.dataset.sceneMount
    const active = scene !== 'off' && (
      (surface === 'login' && screen === 'login') ||
      (surface === 'band' && screen === 'dashboard') ||
      (surface === 'bg' && scene === 'full' && screen !== 'login')
    )
    if (!active) {
      if (canvas.cabinetMount) {
        canvas.cabinetMount.destroy()
        canvas.cabinetMount = null
      }
      return
    }
    if (canvas.cabinetMount && canvas.cabinetMount.motif !== motif) {
      canvas.cabinetMount.destroy()
      canvas.cabinetMount = null
    }
    if (!canvas.cabinetMount) canvas.cabinetMount = mount(canvas, motif)
    else canvas.cabinetMount.palette()
  })
}

window.CabinetScene = { sync }
document.documentElement.addEventListener('proto:change', sync)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync)
else sync()
