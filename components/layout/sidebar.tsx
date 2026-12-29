"use client"

import dynamic from "next/dynamic"
import { useFlow } from "@/components/flow/flow-provider"

// 保留 SSR，浏览器只加载所选侧栏和背景的客户端模块。
export const ClassicSidebar = dynamic(() =>
  import("@/components/editions/classic/sidebar").then((m) => m.ClassicSidebar)
)
export const ExploreSidebar = dynamic(() =>
  import("@/components/editions/explore/sidebar").then((m) => m.ExploreSidebar)
)
const StarfieldCanvas = dynamic(() =>
  import("@/components/theme/starfield-canvas").then((m) => m.StarfieldCanvas)
)

export function ExploreSky() {
  const { active } = useFlow()
  if (active) return null
  return (
    <>
      <div className="v2-grid" aria-hidden />
      <StarfieldCanvas />
    </>
  )
}
