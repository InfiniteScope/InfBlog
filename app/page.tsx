import { EditionPage } from "@/components/theme/ui-theme-transition"
import { ClassicHome } from "@/components/editions/classic/home"
import { ExploreHome } from "@/components/editions/explore/home"
import { getRequestUiTheme } from "@/lib/request-ui"

export default async function HomePage() {
  const ui = await getRequestUiTheme()
  return (
    <EditionPage ui={ui}>
      {ui === "explore" ? <ExploreHome /> : <ClassicHome />}
    </EditionPage>
  )
}
