import type { Metadata, Viewport } from "next"

/**
 * 字体说明（2026-10-28 性能清理）：
 * 之前这里 import 了 Inter / Noto Sans SC / JetBrains Mono / Orbitron / SmileySans
 * 共 12 份 @fontsource CSS，但 globals.css 里的 `--font-*` 变量从未被定义
 * （没有 next/font 注入），整条 font-family 声明无效 → 实测全站实际用的是系统字体，
 * `document.fonts` 加载 0 个 webfont，379 条 @font-face 全是死代码。
 * 因此这里改为只用系统字体栈（详见 globals.css 的 --font-* 定义）。
 * 若以后要接真正的自定义字体，请用 next/font/local 注入变量，并先评估 CJK 字体的体积。
 * KaTeX 的 CSS 已移到文章/文库详情页，避免全站加载。
 */
import "./globals.css"
import { Toaster } from "sonner"

import { SessionProvider } from "@/components/session-provider"
import { SiteLayout } from "@/components/layout/site-layout"
import { LoginReturnTracker } from "@/components/login-return-tracker"
import { ViewsTracker } from "@/components/views-tracker"
import { getRequestUiTheme } from "@/lib/request-ui"
import { UI_COOKIE_MAX_AGE } from "@/components/theme/ui-theme"

export const metadata: Metadata = {
  title: process.env.NEXT_PUBLIC_SITE_TITLE || "InfBlog",
  description:
    process.env.NEXT_PUBLIC_SITE_DESCRIPTION || "一个关于技术与思考的个人博客",
  alternates: {
    types: { "application/rss+xml": "/feed.xml" },
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
}

// 兼容只有 localStorage 的老访客。仅首次迁移探索偏好需要重取文档。
// 普通导航不写 localStorage，深浅色偏好由 next-themes 独立管理。
const migrateUiPreference = `try {
  var ui = new URLSearchParams(location.search).get("ui");
  if (ui === "explore" || ui === "v2") localStorage.setItem("infblog-ui", "explore");
  else if (ui === "classic" || ui === "legacy") localStorage.removeItem("infblog-ui");
  else if (!/(?:^|; )infblog-ui=/.test(document.cookie) && localStorage.getItem("infblog-ui") === "explore") {
    document.cookie = "infblog-ui=explore; Path=/; Max-Age=${UI_COOKIE_MAX_AGE}; SameSite=Lax";
    if (document.cookie.includes("infblog-ui=explore")) location.reload();
  }
} catch {}`

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const ui = await getRequestUiTheme()
  return (
    <html
      lang="zh-CN"
      className={ui === "classic" ? "ui-classic" : "dark"}
      suppressHydrationWarning
    >
      <body className="font-sans antialiased" suppressHydrationWarning>
        <script dangerouslySetInnerHTML={{ __html: migrateUiPreference }} />
        <SessionProvider>
          <Toaster theme="system" position="top-center" richColors />
          <Toaster
            id="bottom-toaster"
            theme="system"
            position="bottom-center"
            richColors
            style={{ "--width": "430px" } as React.CSSProperties}
          />
          <LoginReturnTracker />
          <ViewsTracker />
          <SiteLayout ui={ui}>{children}</SiteLayout>
        </SessionProvider>
      </body>
    </html>
  )
}
