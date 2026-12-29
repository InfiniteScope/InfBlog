import { EditionPage } from "@/components/theme/ui-theme-transition"
import { getBlogData, type BlogQuery } from "@/components/editions/blog-data"
import { ClassicBlog } from "@/components/editions/classic/blog"
import { ExploreBlog } from "@/components/editions/explore/blog"
import { getRequestUiTheme } from "@/lib/request-ui"

export const metadata = {
  title: "博客 | InfBlog",
  description: "技术、设计与生活的文章集合",
}

export const revalidate = 60

export default async function BlogPage({
  searchParams,
}: {
  searchParams: Promise<BlogQuery>
}) {
  const [ui, data] = await Promise.all([
    getRequestUiTheme(),
    searchParams.then(getBlogData),
  ])
  return (
    <EditionPage ui={ui}>
      {ui === "explore" ? <ExploreBlog {...data} /> : <ClassicBlog {...data} />}
    </EditionPage>
  )
}
