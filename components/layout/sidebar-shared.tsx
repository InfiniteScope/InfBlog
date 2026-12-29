import { toast } from "sonner"

import { siteConfig } from "@/lib/config"
import type { Danmaku } from "@prisma/client"

export interface SidebarProps {
  danmaku: Pick<Danmaku, "id" | "content" | "color" | "createdAt" | "userId">[]
  forceExpanded?: boolean
}

/** 用本地图标的透明度作为蒙版，深浅色均随前景色改变。 */
export function BilibiliIcon({ className }: { className?: string }) {
  const mask = "url(/icons/bilibili.png) center / contain no-repeat"
  return (
    <span
      aria-hidden
      className={className}
      style={{
        width: 20,
        height: 20,
        background: "currentColor",
        mask,
        WebkitMask: mask,
      }}
    />
  )
}

// 开往在展开、收起和手机抽屉中均直接可见。
export const TRAVELLINGS_URL = "https://www.travellings.cn/go.html"

// 提示和复制操作使用同一个地址，优先取配置第二行的 QQ 邮箱。
const emails = siteConfig.email.split("\n")
export const sidebarEmail = (emails[1] ?? emails[0]).trim()

export const copyEmail = async () => {
  try {
    await navigator.clipboard.writeText(sidebarEmail)
    toast.success("QQ 邮箱已复制到剪贴板")
  } catch {
    toast.error("复制失败，请手动复制")
  }
}
