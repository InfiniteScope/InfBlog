import { getAllPosts } from "@/lib/mdx"
import { getPostStatsMap } from "@/lib/post-stats"
import { parseSortMetric, parseSortOrder, sortPosts } from "@/lib/post-sort"

export type BlogQuery = { sort?: string; order?: string; tag?: string }

export async function getBlogData({ sort, order, tag }: BlogQuery) {
  const metric = parseSortMetric(sort)
  const sortOrder = parseSortOrder(order)

  const rawPosts = await getAllPosts()

  /* 标签统计（按出现次数降序，次数相同按名称） */
  const tagCounts = new Map<string, number>()
  for (const post of rawPosts) {
    for (const t of post.tags) {
      tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1)
    }
  }
  const allTags = Array.from(tagCounts.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN")
  )

  const taggedPosts = tag
    ? rawPosts.filter((p) => p.tags.includes(tag))
    : rawPosts
  const statsMap = await getPostStatsMap(taggedPosts.map((p) => p.slug))
  const posts = sortPosts(taggedPosts, statsMap, metric, sortOrder)

  return { metric, sortOrder, posts, statsMap, tag, allTags }
}

export type BlogData = Awaited<ReturnType<typeof getBlogData>>
