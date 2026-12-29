"use client"

import dynamic from "next/dynamic"

// 客户端拆包边界。服务端只渲染当前主题，另一套交互组件不进首屏脚本。
export const DataStrip = dynamic(() =>
  import("@/components/home/data-strip").then((m) => m.DataStrip)
)
export const UpdatesStrip = dynamic(() =>
  import("@/components/home/updates-strip").then((m) => m.UpdatesStrip)
)
export const TagsFlow = dynamic(() =>
  import("@/components/home/tags-flow").then((m) => m.TagsFlow)
)
export const HeroMoonCanvas = dynamic(() =>
  import("@/components/home/hero-moon-canvas").then((m) => m.HeroMoonCanvas)
)
