import * as THREE from 'three'

function createRadialTexture(size: number, stops: Array<[number, number]>): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context) {
    const half = size / 2
    const gradient = context.createRadialGradient(half, half, 0, half, half, half)
    stops.forEach(([offset, alpha]) => gradient.addColorStop(offset, `rgba(255,255,255,${alpha})`))
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function createDotTexture(): THREE.CanvasTexture {
  return createRadialTexture(64, [[0, 1], [0.3, 0.9], [0.7, 0.22], [1, 0]])
}

export function createGlowTexture(): THREE.CanvasTexture {
  return createRadialTexture(256, [[0, 0.9], [0.35, 0.4], [0.7, 0.1], [1, 0]])
}
