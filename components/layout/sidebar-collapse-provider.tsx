"use client"

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { PanelLeftClose } from "lucide-react"

import { cn } from "@/lib/utils"
import { DRAWER_BREAKPOINT } from "@/lib/hooks/use-aspect-ratio"
import { Button } from "@/components/ui/button"

interface SidebarCollapseContextValue {
  collapsed: boolean
  toggle: () => void
  setCollapsed: (value: boolean) => void
}

const SidebarCollapseContext = createContext<SidebarCollapseContextValue>({
  collapsed: true,
  toggle: () => {},
  setCollapsed: () => {},
})

export function useSidebarCollapse() {
  return useContext(SidebarCollapseContext)
}

interface SidebarCollapseProviderProps {
  sidebar: ReactNode
  children: ReactNode
}

export function SidebarCollapseProvider({
  sidebar,
  children,
}: SidebarCollapseProviderProps) {
  const [collapsed, setCollapsed] = useState(true)
  const panel = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const toggle = () => {
    restoreFocus.current = !!document.activeElement?.matches(
      "[data-sidebar-toggle]:focus-visible"
    )
    setCollapsed((value) => !value)
  }

  // 键盘切换后把焦点交给新按钮，心流模式自动收起时不抢焦点。
  useEffect(() => {
    if (!restoreFocus.current) return
    restoreFocus.current = false
    panel.current
      ?.querySelector<HTMLButtonElement>("[data-sidebar-toggle]")
      ?.focus({ preventScroll: true })
  }, [collapsed])

  const [desktop, setDesktop] = useState(true)
  useEffect(() => {
    const query = window.matchMedia("(min-width: " + DRAWER_BREAKPOINT + "px)")
    const sync = () => setDesktop(query.matches)
    sync()
    query.addEventListener("change", sync)
    return () => query.removeEventListener("change", sync)
  }, [])

  return (
    <SidebarCollapseContext.Provider
      value={{ collapsed, toggle, setCollapsed }}
    >
      <div className="flex min-h-screen min-w-0">
        {/* Desktop Sidebar */}
        <div
          className={cn(
            "fixed inset-y-0 left-0 z-50 hidden border-r border-border/40 bg-background/95 backdrop-blur-xl transition-[width] duration-300 motion-reduce:transition-none lg:block",
            collapsed ? "w-[80px]" : "w-[280px]"
          )}
        >
          <div ref={panel} className="relative h-full">
            {desktop && sidebar}

            {!collapsed && (
              <div className="absolute top-1/2 -right-3 z-50 -translate-y-1/2">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-6 rounded-full border-border/60 bg-background/90 p-0 shadow-sm backdrop-blur"
                  data-sidebar-toggle=""
                  onClick={toggle}
                  aria-label="收起侧边栏"
                  aria-expanded
                >
                  <PanelLeftClose className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Main Content */}
        <div
          className={cn(
            "flex w-full min-w-0 flex-col transition-[padding] duration-300 motion-reduce:transition-none",
            collapsed ? "lg:pl-[80px]" : "lg:pl-[280px]"
          )}
        >
          {children}
        </div>
      </div>
    </SidebarCollapseContext.Provider>
  )
}
