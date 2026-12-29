"use client"

import { useEffect } from "react"
import { Check, ArrowUpRight, Terminal } from "lucide-react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  type BackgroundType,
  useBackground,
} from "@/components/theme/background-provider"
import type { UiTheme } from "@/components/theme/ui-theme"
import { useUiThemeTransition } from "@/components/theme/ui-theme-transition"
import { cn } from "@/lib/utils"

const uiThemeOptions: { value: UiTheme; label: string; description: string }[] =
  [
    {
      value: "classic",
      label: "经典",
      description: "朴素温润，孕育思考",
    },
    {
      value: "explore",
      label: "探索",
      description: "抽象实验，致意未知",
    },
  ]

const backgroundOptions: {
  value: BackgroundType
  label: string
  description: string
}[] = [
  {
    value: "clean",
    label: "简洁",
    description: "无背景效果，专注阅读",
  },
  {
    value: "particles",
    label: "粒子连线",
    description: "流动粒子网络",
  },
  {
    value: "blobs",
    label: "流体光晕",
    description: "柔和变化的模糊色块",
  },
]

interface AppearanceSettingsProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AppearanceSettings({
  open,
  onOpenChange,
}: AppearanceSettingsProps) {
  const { background, setBackground } = useBackground()
  const { start, ui: uiTheme } = useUiThemeTransition()

  useEffect(() => {
    if (!open || matchMedia("(prefers-reduced-motion: reduce)").matches) return
    void import("./transition-word")
      .then(({ warmTransition }) => warmTransition())
      .catch(() => {}) // 预热失败时点击仍可重新加载。
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>外观设置</DialogTitle>
          <DialogDescription>界面主题与背景效果</DialogDescription>
        </DialogHeader>

        {/* 界面主题：经典 / 探索（专属编排转场） */}
        <div className="space-y-2 pt-2">
          <p className="font-mono text-[10px] tracking-widest text-muted-foreground uppercase">
            // 界面主题
          </p>
          <div className="grid grid-cols-2 gap-3">
            {uiThemeOptions.map((option) => (
              <button
                key={option.value}
                onClick={() => {
                  if (option.value === uiTheme) return
                  // 先收起设置面板，让转场动画完整呈现
                  onOpenChange(false)
                  start(option.value)
                }}
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3 text-left transition-colors",
                  uiTheme === option.value
                    ? "border-accent bg-accent/10"
                    : "border-border bg-card/50 hover:border-accent/50"
                )}
              >
                <div
                  className={cn(
                    "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                    uiTheme === option.value
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-muted-foreground"
                  )}
                >
                  {uiTheme === option.value && <Check className="h-3 w-3" />}
                </div>
                <div>
                  <p className="font-medium">{option.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {option.description}
                  </p>
                </div>
              </button>
            ))}
          </div>
          <a
            href="/terminal"
            className="flex items-center gap-3 rounded-xl border bg-card/50 p-3 hover:bg-accent/10"
          >
            <Terminal className="size-5 text-accent" />
            <span className="flex-1">
              <span className="block font-medium">终端</span>
              <span className="block text-xs text-muted-foreground">
                用方向键或命令浏览，退出后回到当前主题
              </span>
            </span>
            <ArrowUpRight className="size-4 text-muted-foreground" />
          </a>
        </div>

        {/* 背景效果 */}
        <div className="space-y-2 pt-2">
          <p className="font-mono text-[10px] tracking-widest text-muted-foreground uppercase">
            // 背景效果
          </p>
          <div className="grid gap-3">
            {backgroundOptions.map((option) => (
              <button
                key={option.value}
                onClick={() => setBackground(option.value)}
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-4 text-left transition-colors",
                  background === option.value
                    ? "border-accent bg-accent/10"
                    : "border-border bg-card/50 hover:border-accent/50"
                )}
              >
                <div
                  className={cn(
                    "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                    background === option.value
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-muted-foreground"
                  )}
                >
                  {background === option.value && <Check className="h-3 w-3" />}
                </div>
                <div>
                  <p className="font-medium">{option.label}</p>
                  <p className="text-sm text-muted-foreground">
                    {option.description}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
