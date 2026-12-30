import { useEffect, useRef } from 'react'
import { useUIStore } from '@/shared/store/uiStore'
import { cn } from '@/shared/lib/utils'
import type { SceneMount } from './threeKit'

interface Props {
  className?: string
  density?: number
  opacity?: number
}

export function ShapesCanvas({ className, density = 1, opacity = 1 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mountRef = useRef<SceneMount | null>(null)
  const darkMode = useUIStore((state) => state.darkMode)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    void import('./shapesScene')
      .then(({ mountShapesScene }) => {
        if (cancelled || !canvas.isConnected) return
        mountRef.current = mountShapesScene(canvas, { density })
      })
      .catch(() => {})
    return () => {
      cancelled = true
      mountRef.current?.destroy()
      mountRef.current = null
    }
  }, [density])

  useEffect(() => {
    mountRef.current?.applyTheme(darkMode)
  }, [darkMode])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cn('block h-full w-full', className)}
      style={{ opacity }}
    />
  )
}
