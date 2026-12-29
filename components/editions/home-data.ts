import { getAllPosts } from "@/lib/mdx"
import { getAllDocs } from "@/lib/docs"
import { getLatestContentDate } from "@/lib/last-update"
import { formatDateTime } from "@/lib/format-date"
import { getPostStatsMap } from "@/lib/post-stats"
import { getUpdates } from "@/lib/updates"
import { getLatestDigest } from "@/lib/digest"

export async function getHomeData(limit: number) {
  const [posts, updates, digest, docs] = await Promise.all([
    getAllPosts(),
    getUpdates(),
    getLatestDigest(),
    getAllDocs(),
  ])

  /* 站点最后更新：动态 / 博客 / 文库 三者中最新的时间（而不是只看动态） */
  const latestContentDate = getLatestContentDate({ posts, docs, updates })
  const lastUpdateLabel = latestContentDate
    ? formatDateTime(latestContentDate)
    : "—"

  /* 首页展示顺序：按「发布时间」从新到旧
     （getAllPosts 默认按更新时间排序，此处仅首页展示用数组重排，
     widgets/标签统计等仍用原序 posts） */
  const displayPosts = [...posts].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  )

  const visiblePosts = displayPosts.slice(0, limit)
  const statsMap = await getPostStatsMap(visiblePosts.map((post) => post.slug))
  return {
    posts,
    visiblePosts,
    statsMap,
    latestUpdates: updates.slice(0, 5),
    digest,
    lastUpdateLabel,
  }
}
