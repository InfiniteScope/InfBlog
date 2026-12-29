"use client"

import { useRouter } from "next/navigation"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react"

import {
  rememberUiTheme,
  getUiTheme,
  type UiTheme,
} from "@/components/theme/ui-theme"

interface UiThemeTransitionValue {
  ui: UiTheme
  start: (theme: UiTheme) => void
}

const UiThemeTransitionContext = createContext<UiThemeTransitionValue>({
  ui: "classic",
  start: () => {},
})

export function useUiThemeTransition() {
  return useContext(UiThemeTransitionContext)
}

export function ClassicOnly({ children }: { children: React.ReactNode }) {
  const { ui } = useUiThemeTransition()
  return ui === "classic" ? children : null
}

/**
 * Next 会复用上一次导航的布局。如果另一标签在此期间换了主题，新的服务端
 * 页面可能与旧布局不匹配。先刷新公共层，避免在错误的外壳里启动动画和请求。
 */
export function EditionPage({
  ui,
  children,
}: {
  ui: UiTheme
  children: React.ReactNode
}) {
  const { ui: layoutUi } = useUiThemeTransition()
  const router = useRouter()
  useEffect(() => {
    if (layoutUi !== ui) router.refresh()
  }, [layoutUi, ui, router])
  return layoutUi === ui ? (
    children
  ) : (
    <div role="status" aria-label="正在同步界面" />
  )
}

/**
 * 两个方向共享同一个词标和月心，换树时由画布接手标题。
 * 切换时刷新服务端树。原有播放器与公共布局保持挂载。
 * reduced-motion 直接切换无动画。
 */
export function UiThemeTransitionProvider({
  ui,
  children,
}: {
  ui: UiTheme
  children: React.ReactNode
}) {
  const [active, setActive] = useState<UiTheme | null>(null)

  const router = useRouter()
  const swap = useCallback(
    (theme: UiTheme) => {
      rememberUiTheme(theme)
      // 不能让旧的显式链接在刷新时把选择改回去，保留排序、标签和文章锚点。
      const url = new URL(window.location.href)
      if (url.searchParams.has("ui") || url.searchParams.has("transition")) {
        url.searchParams.delete("ui")
        url.searchParams.delete("transition")
        window.history.replaceState(null, "", url)
      }
      router.refresh()
    },
    [router]
  )

  const start = useCallback(
    (theme: UiTheme) => {
      if (getUiTheme() === theme) return
      const reduce = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches
      if (reduce) {
        swap(theme)
        return
      }
      setActive(theme)
    },
    [swap]
  )

  const handleDone = useCallback(() => setActive(null), [])

  /* 调试参数：?transition=explore|classic 自动播放转场（供截图验收/演示） */
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("transition")
    if (p === "explore" || p === "classic") {
      const timer = setTimeout(() => start(p), 400)
      return () => clearTimeout(timer)
    }
  }, [start])

  return (
    <UiThemeTransitionContext.Provider value={{ ui, start }}>
      {children}
      {active && (
        <TransitionOverlay theme={active} onSwap={swap} onDone={handleDone} />
      )}
    </UiThemeTransitionContext.Provider>
  )
}

function TransitionOverlay({
  theme,
  onSwap,
  onDone,
}: {
  theme: UiTheme
  onSwap: (theme: UiTheme) => void
  onDone: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      onDone()
      return
    }
    let disposed = false
    let cleanup: (() => void) | undefined
    const callbacks = {
      onSwap: () => onSwap(theme),
      onDone,
      ready: () => getUiTheme() === theme,
    }
    const load = import("./transition-word").then(({ playWordTransition }) => {
      if (!disposed)
        cleanup = playWordTransition(canvas, theme === "explore", callbacks)
    })
    void load.catch(() => {
      if (disposed) return
      onSwap(theme)
      onDone()
    })
    return () => {
      disposed = true
      cleanup?.()
    }
  }, [theme, onSwap, onDone])

  return (
    <canvas
      ref={canvasRef}
      data-theme-transition={theme}
      aria-hidden
      className="fixed inset-0 z-[100] h-full w-full"
    />
  )
}
