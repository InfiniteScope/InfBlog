import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"

// 每站只取最近一篇，再按和 /friends 相同的顺序选三站。只读本地同步缓存。
export async function GET() {
  const sites = await prisma.friendLink.findMany({
    where: { feedEnabled: true, entries: { some: {} } },
    select: {
      id: true,
      name: true,
      avatarHash: true,
      entries: {
        select: { id: true, title: true, url: true, publishedAt: true },
        orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
        take: 1,
      },
    },
  })
  const stories = sites
    .flatMap(({ entries, ...friend }) =>
      entries.map((entry) => ({ ...entry, friend }))
    )
    .sort(
      (a, b) =>
        (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) ||
        b.id - a.id
    )
    .slice(0, 3)
    .map(({ title, url, friend }) => ({ title, url, friend }))

  return NextResponse.json(stories, {
    headers: { "Cache-Control": "private, max-age=60" },
  })
}
