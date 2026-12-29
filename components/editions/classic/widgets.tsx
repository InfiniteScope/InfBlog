"use client"

import dynamic from "next/dynamic"

// 客户端拆包边界。服务端只渲染当前主题，另一套交互组件不进首屏脚本。
export const SkillShowcase = dynamic(() =>
  import("@/components/home/skill-showcase").then((m) => m.SkillShowcase)
)
export const ViewsCard = dynamic(() =>
  import("@/components/home/views-card").then((m) => m.ViewsCard)
)
export const TimelineWidget = dynamic(() =>
  import("@/components/updates/timeline-widget").then((m) => m.TimelineWidget)
)
