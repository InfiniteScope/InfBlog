import { ClassicLayout } from "@/components/editions/classic/layout"
import { ExploreLayout } from "@/components/editions/explore/layout"
import { CardWelcome } from "@/components/card-welcome"
import { CollectibleReveal } from "@/components/collectibles/collectible-reveal"
import { ThemeProvider } from "@/components/theme-provider"
import { BackgroundProvider } from "@/components/theme/background-provider"
import { Background } from "@/components/theme/background"
import { UiThemeTransitionProvider } from "@/components/theme/ui-theme-transition"
import type { UiTheme } from "@/components/theme/ui-theme"
import { TimePrecisionProvider } from "@/components/time/time-precision-provider"

/** 现有两种界面的公共能力。将来独立阅读版可从根布局直接绕过这一层。 */
export function SiteLayout({
  ui,
  children,
}: {
  ui: UiTheme
  children: React.ReactNode
}) {
  const Layout = ui === "explore" ? ExploreLayout : ClassicLayout
  return (
    <ThemeProvider forcedTheme={ui === "explore" ? "dark" : undefined}>
      <UiThemeTransitionProvider ui={ui}>
        <CollectibleReveal />
        <CardWelcome />
        <BackgroundProvider>
          <TimePrecisionProvider>
            <Background />
            <Layout>{children}</Layout>
          </TimePrecisionProvider>
        </BackgroundProvider>
      </UiThemeTransitionProvider>
    </ThemeProvider>
  )
}
