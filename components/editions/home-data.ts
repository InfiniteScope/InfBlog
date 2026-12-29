import { createElement, type ReactNode } from "react"
import ReactMarkdown from "react-markdown"
import { getAllPosts } from "@/lib/mdx"
import { getAllDocs } from "@/lib/docs"
import { getLatestContentDate } from "@/lib/last-update"
import { formatDateTime } from "@/lib/format-date"
import { getPostStatsMap } from "@/lib/post-stats"
import { getUpdates } from "@/lib/updates"
import { getLatestDigest } from "@/lib/digest"

export type HomeUpdate = {
  slug: string
  title: string
  date: string
  content: ReactNode
}
export type HomeDigest = {
  date: string
  period: "morning" | "evening"
  title: string
  summary: string | null
  items: { source: string; title: string; url: string }[]
}

async function getHomeDigest(): Promise<HomeDigest | null> {
  const digest = await getLatestDigest()
  return (
    digest && {
      date: digest.date,
      period: digest.period,
      title: digest.title,
      summary: digest.summary,
      items: digest.items
        .slice(0, 5)
        .map(({ title, url, source }) => ({ title, url, source })),
    }
  )
}

export async function getHomeData(limit: number) {
  // 与文章并行请求。只有快报面板等待它，避免慢接口拖住整页正文。
  const digest = getHomeDigest()
  const [posts, updates, docs] = await Promise.all([
    getAllPosts(),
    getUpdates(),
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
    // 把排好版的内容交给切换面板，浏览器不需要 Markdown 解析器。
    latestUpdates: updates
      .slice(0, 5)
      .map(({ slug, date, title, content }) => ({
        slug,
        date,
        title,
        content: createElement(ReactMarkdown, { children: content }),
      })),
    digest,
    lastUpdateLabel,
  }
}
