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
 * UI 主题转场编排：经典 ⇄ 探索各有一段全屏覆盖层动画
 * （探索 = WebGL 月升；经典 = 碎形涟漪），满幕瞬间完成换肤。
 * 覆盖层 fixed inset-0 z-100，盖住导航栏/侧边栏/全部界面——转场是全局的。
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
  const veilRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      onDone()
      return
    }
    /* 覆盖层 canvas（z-100）盖住整个视口（导航/侧栏在内）；
       veil（z-60，导航之上）是经典转场的入夜铺垫层。 */
    const veil = veilRef.current
    let disposed = false
    let cleanup: (() => void) | undefined
    const callbacks = { onSwap: () => onSwap(theme), onDone }
    // 转场含 WebGL 场景，只有实际发起切换才加载。
    const load =
      theme === "explore"
        ? import("./transition-explore").then(({ playExploreTransition }) => {
            if (!disposed) cleanup = playExploreTransition(canvas, callbacks)
          })
        : import("./transition-classic").then(({ playClassicTransition }) => {
            if (!disposed)
              cleanup = playClassicTransition(canvas, callbacks, veil)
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
    <>
      <div
        ref={veilRef}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[60] bg-[#020408] opacity-0"
      />
      <canvas
        ref={canvasRef}
        aria-hidden
        className="fixed inset-0 z-[100] h-full w-full"
      />
    </>
  )
}
