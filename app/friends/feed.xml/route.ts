import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"

const base = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://infinitescope.site"
).replace(/\/$/, "")

function xml(str: string) {
  return str
    .replace(
      /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,
      ""
    )
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

export async function GET() {
  const entries = await prisma.friendFeedEntry.findMany({
    where: { friend: { feedEnabled: true } },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    take: 50,
    include: {
      friend: {
        select: { name: true, feedUrl: true, discoveredFeedUrl: true },
      },
    },
  })
  const items = entries.map(
    ({ title, url, friend, friendId, publishedAt, key }) => {
      const feed = friend.feedUrl ?? friend.discoveredFeedUrl
      return `    <item>
      <title>${xml(friend.name)} · ${xml(title)}</title>
      <link>${xml(url)}</link>
      <guid isPermaLink="false">infblog:friend:${friendId}:${xml(key)}</guid>
      ${publishedAt ? `<pubDate>${publishedAt.toUTCString()}</pubDate>` : ""}
      ${feed ? `<source url="${xml(feed)}">${xml(friend.name)}</source>` : ""}
    </item>`
    }
  )
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>友链动态 · InfBlog</title>
    <link>${xml(base)}/friends</link>
    <description>InfBlog 的朋友们最近发布的文章，点击标题前往原站阅读。</description>
    <language>zh-CN</language>
    <atom:link href="${xml(base)}/friends/feed.xml" rel="self" type="application/rss+xml"/>
${items.join("\n")}
  </channel>
</rss>`,
    {
      headers: {
        "Content-Type": "application/rss+xml; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    }
  )
}
