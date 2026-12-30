import { getAllDocs } from "./docs"
import { getAllPosts } from "./mdx"
import { getUpdates } from "./updates"
import { digest, plain } from "./reader-cache"
import { getLatestDigest } from "./digest"
import { prisma } from "./prisma"
import { formatDate, formatDateTimeStrict } from "./format-date"
import { terminalMarkdown, terminalSummary } from "./terminal-markdown"
import type { Entry, Folder } from "@/components/editions/terminal/model"

function safeLink(s: string) {
  try {
    const u = new URL(s)
    return (
      ["http:", "https:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      !/[\x00-\x1f\x7f-\x9f\\]/.test(s)
    )
  } catch {
    return false
  }
}

export async function terminalIndex(folder: Folder): Promise<Entry[] | null> {
  if (folder === "posts" || folder === "docs") {
    const list = folder === "posts" ? await getAllPosts() : await getAllDocs()
    return [...list]
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
      .map((p) => ({
        id: p.slug,
        title: p.title,
        url:
          (folder === "posts" ? "/blog/" : "/docs/") +
          encodeURIComponent(p.slug),
        date: formatDate(p.date),
        summary: terminalSummary(p.description || p.content),
        tags: p.tags.slice(0, 5),
        detail: p.readingTime ?? "",
      }))
  }
  if (folder === "updates")
    return (await getUpdates()).map((p) => {
      const summary = terminalSummary(p.content)
      return {
        id: p.slug,
        title: p.title || summary.slice(0, 32) || formatDate(p.date),
        url: "/updates",
        date: formatDate(p.date),
        summary,
        tags: [],
        detail: "站点更新",
      }
    })
  if (folder === "tech") {
    const d = await getLatestDigest()
    if (!d) return null
    return d.items
      .filter((p) => safeLink(p.url))
      .map((p) => ({
        id: d.date + d.period + "-" + digest(p.url).slice(0, 16),
        title: plain(p.title),
        url: p.url,
        date: p.publishedAt ? formatDateTimeStrict(p.publishedAt) : d.date,
        summary: plain(p.summary || "").slice(0, 600),
        tags: p.tags ?? [],
        detail: plain(p.source),
      }))
  }
  if (folder === "friends") {
    const sites = await prisma.friendLink.findMany({
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        url: true,
        topics: true,
        note: true,
        profileBio: true,
      },
    })
    return sites
      .filter((p) => safeLink(p.url))
      .map((p) => ({
        id: String(p.id),
        title: p.name,
        url: p.url,
        date: "",
        summary: terminalMarkdown(p.note || p.profileBio || ""),
        tags: (p.topics ?? "")
          .split(/[·,，、]/)
          .map((s) => s.trim())
          .filter(Boolean),
        detail: new URL(p.url).hostname,
      }))
  }
  const stories = await prisma.friendFeedEntry.findMany({
    where: { friend: { feedEnabled: true } },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      id: true,
      title: true,
      url: true,
      publishedAt: true,
      friend: { select: { name: true } },
    },
  })
  return stories
    .filter((p) => safeLink(p.url))
    .map((p) => ({
      id: String(p.id),
      title: plain(p.title),
      url: p.url,
      date: p.publishedAt ? formatDate(p.publishedAt) : "",
      summary: "",
      tags: [],
      detail: plain(p.friend.name),
    }))
}

// 只在已经公开的目录里查找，外部参数不参与文件路径拼接。
export async function terminalBody(folder: Folder, slug: string) {
  const list =
    folder === "posts"
      ? await getAllPosts()
      : folder === "docs"
        ? await getAllDocs()
        : folder === "updates"
          ? await getUpdates()
          : []
  const item = list.find((entry) => entry.slug === slug)
  return item && terminalMarkdown(item.content)
}
