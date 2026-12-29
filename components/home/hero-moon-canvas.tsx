"use client"

import { useEffect, useRef } from "react"

import { registerMoon } from "@/components/theme/moon-home"
import { createMoonScene } from "@/components/theme/moon-scene"

interface HeroMoonCanvasProps {
  text: string
}

/**
 * 探索主题 hero 的 WebGL 场景（用户提供的 moonshot 复刻原型改造）：
 * 日食月 + 棱镜彩虹光束 + shader 内渲染的折射标题 + 扫描线颗粒，
 * 铺满整个 hero（absolute inset-0）。WebGL 不可用时保持静默——
 * HTML 标题（.v2-hero-title）继续作为兜底显示（.webgl-on 才隐藏）。
 */
export function HeroMoonCanvas({ text }: HeroMoonCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const controller = new AbortController()
    const { signal } = controller
    let release: (() => void) | undefined
    const fallback = () => {
      if (!signal.aborted) canvas.dataset.ready = "fallback"
    }
    void createMoonScene(canvas, { text, parallax: true }, signal)
      .then((scene) => {
        if (!scene) return fallback()
        if (signal.aborted) return scene.dispose()
        const unregister = registerMoon(canvas, scene)
        const night = canvas.closest(".v2-hero-night")
        night?.classList.add("webgl-on")
        release = () => {
          night?.classList.remove("webgl-on")
          unregister()
          scene.dispose()
        }
      })
      .catch(fallback)
    return () => {
      controller.abort()
      release?.()
      delete canvas.dataset.ready
    }
  }, [text])

  return (
    <canvas
      ref={ref}
      id="hero-moon-canvas"
      aria-hidden
      className="v2-hero-canvas"
    />
  )
}
