import { createHash } from "node:crypto"

import { prisma } from "@/lib/prisma"
import { formatDate } from "@/lib/format-date"

export interface PostViewStats {
  totalViews: number
  monthViews: number
  likes: number
  favorites: number
}

/**
 * 内容计数的作用域：`post` = 博客文章，`doc` = 文库档案。
 * 与 `Prisma PostStats.type` 对应；文章侧调用点全部沿用默认值，无需改动。
 */
export type StatsType = "post" | "doc"
export type ReadingSource = "web" | "terminal" | "ssh" | "native"

export function currentMonthKey(now: Date = new Date()): string {
  return formatDate(now.toISOString()).slice(0, 7)
}

/** 访客指纹：IP + UA 哈希，用于点赞幂等（无需登录） */
export function visitorKeyFromHeaders(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0].trim() || ""
  const ip = fwd || headers.get("x-real-ip") || "unknown"
  const ua = headers.get("user-agent") || ""
  return createHash("sha256").update(`${ip}|${ua}`).digest("hex").slice(0, 32)
}

export function visitorKeyFrom(request: Request): string {
  return visitorKeyFromHeaders(request.headers)
}

/** 浏览 +1（跨月自动清零月计数），返回最新统计 */
export async function trackPostView(
  slug: string,
  type: StatsType = "post",
  source: ReadingSource = "web"
): Promise<PostViewStats> {
  const monthKey = currentMonthKey()
  const terminal = Number(source === "terminal")
  const ssh = Number(source === "ssh")
  const native = Number(source === "native")
  // 单条 SQLite 语句同步更新总数、来源与月份。月初并发阅读不做读后清零。
  const [row] = await prisma.$queryRaw<PostViewStats[]>`
    INSERT INTO post_stats (
      type, slug, totalViews, monthKey, monthViews,
      terminalViews, terminalMonthViews, sshViews, sshMonthViews, nativeViews, nativeMonthViews
    ) VALUES (
      ${type}, ${slug}, 1, ${monthKey}, 1,
      ${terminal}, ${terminal}, ${ssh}, ${ssh}, ${native}, ${native}
    )
    ON CONFLICT(type, slug) DO UPDATE SET
      totalViews = totalViews + 1,
      terminalViews = terminalViews + excluded.terminalViews,
      sshViews = sshViews + excluded.sshViews,
      nativeViews = nativeViews + excluded.nativeViews,
      monthViews = (CASE WHEN monthKey = excluded.monthKey THEN monthViews ELSE 0 END) + 1,
      terminalMonthViews = (CASE WHEN monthKey = excluded.monthKey THEN terminalMonthViews ELSE 0 END) + excluded.terminalViews,
      sshMonthViews = (CASE WHEN monthKey = excluded.monthKey THEN sshMonthViews ELSE 0 END) + excluded.sshViews,
      nativeMonthViews = (CASE WHEN monthKey = excluded.monthKey THEN nativeMonthViews ELSE 0 END) + excluded.nativeViews,
      monthKey = excluded.monthKey
    RETURNING totalViews, monthViews, likes, favorites
  `
  return {
    totalViews: Number(row.totalViews),
    monthViews: Number(row.monthViews),
    likes: Number(row.likes),
    favorites: Number(row.favorites),
  }
}

/** 只读统计（不计数） */
export async function getPostStats(
  slug: string,
  type: StatsType = "post"
): Promise<PostViewStats> {
  const stats = await prisma.postStats.findUnique({
    where: { type_slug: { type, slug } },
  })
  return stats
    ? pick(stats)
    : { totalViews: 0, monthViews: 0, likes: 0, favorites: 0 }
}

/** 批量统计（列表页用），返回 slug -> stats */
export async function getPostStatsMap(
  slugs: string[],
  type: StatsType = "post"
): Promise<Record<string, PostViewStats>> {
  const empty = { totalViews: 0, monthViews: 0, likes: 0, favorites: 0 }
  if (slugs.length === 0) return {}
  const rows = await prisma.postStats.findMany({
    where: { type, slug: { in: slugs } },
  })
  const map: Record<string, PostViewStats> = {}
  for (const row of rows) map[row.slug] = pick(row)
  for (const slug of slugs) if (!map[slug]) map[slug] = empty
  return map
}

/**
 * 点赞 / 取消点赞（toggle），返回 { likes, liked }。
 * 登录用户（userId）按账号去重；匿名回退到 IP+UA 指纹。
 */
export async function likePost(
  slug: string,
  visitorKey: string,
  userId?: string | null
): Promise<{ likes: number; liked: boolean }> {
  if (userId) {
    const mine = await prisma.postLike.findUnique({
      where: { userId_slug: { userId, slug } },
    })

    if (mine) {
      // 已赞 → 取消
      await prisma.$transaction([
        prisma.postLike.delete({ where: { id: mine.id } }),
        prisma.postStats.update({
          where: { type_slug: { type: "post", slug } },
          data: { likes: { decrement: 1 } },
        }),
      ])
      const stats = await getPostStats(slug)
      return { likes: Math.max(0, stats.likes), liked: false }
    }

    // 当前设备匿名赞过（旧记录）→ 升级为账号赞（计数不变，账号唯一）
    const byVisitor = await prisma.postLike.findUnique({
      where: { slug_visitorKey: { slug, visitorKey } },
    })
    if (byVisitor) {
      await prisma.postLike.update({
        where: { id: byVisitor.id },
        data: { userId },
      })
      const stats = await getPostStats(slug)
      return { likes: stats.likes, liked: true }
    }

    await prisma.$transaction([
      prisma.postLike.create({ data: { slug, visitorKey, userId } }),
      prisma.postStats.upsert({
        where: { type_slug: { type: "post", slug } },
        create: { type: "post", slug, likes: 1 },
        update: { likes: { increment: 1 } },
      }),
    ])
    const stats = await getPostStats(slug)
    return { likes: stats.likes, liked: true }
  }

  // 匿名：按 IP+UA 指纹 toggle
  const existing = await prisma.postLike.findUnique({
    where: { slug_visitorKey: { slug, visitorKey } },
  })

  if (existing) {
    await prisma.$transaction([
      prisma.postLike.delete({ where: { id: existing.id } }),
      prisma.postStats.update({
        where: { type_slug: { type: "post", slug } },
        data: { likes: { decrement: 1 } },
      }),
    ])
    const stats = await getPostStats(slug)
    return { likes: Math.max(0, stats.likes), liked: false }
  }

  await prisma.$transaction([
    prisma.postLike.create({ data: { slug, visitorKey } }),
    prisma.postStats.upsert({
      where: { type_slug: { type: "post", slug } },
      create: { type: "post", slug, likes: 1 },
      update: { likes: { increment: 1 } },
    }),
  ])

  const stats = await getPostStats(slug)
  return { likes: stats.likes, liked: true }
}

/** 当前访客是否已点赞（登录优先查账号，回退指纹） */
export async function hasLiked(
  slug: string,
  visitorKey: string,
  userId?: string | null
): Promise<boolean> {
  if (userId) {
    const mine = await prisma.postLike.findUnique({
      where: { userId_slug: { userId, slug } },
    })
    if (mine) return true
  }
  const row = await prisma.postLike.findUnique({
    where: { slug_visitorKey: { slug, visitorKey } },
  })
  return Boolean(row)
}

/** 收藏 / 取消收藏（登录用户 toggle），同步 post_stats.favorites 计数 */
export async function toggleFavorite(
  slug: string,
  userId: string
): Promise<{ favorited: boolean }> {
  const existing = await prisma.postFavorite.findUnique({
    where: { userId_slug: { userId, slug } },
  })

  if (existing) {
    await prisma.$transaction([
      prisma.postFavorite.delete({ where: { id: existing.id } }),
      prisma.postStats.update({
        where: { type_slug: { type: "post", slug } },
        data: { favorites: { decrement: 1 } },
      }),
    ])
    return { favorited: false }
  }

  await prisma.$transaction([
    prisma.postFavorite.create({ data: { slug, userId } }),
    prisma.postStats.upsert({
      where: { type_slug: { type: "post", slug } },
      create: { type: "post", slug, favorites: 1 },
      update: { favorites: { increment: 1 } },
    }),
  ])
  return { favorited: true }
}

/** 用户是否收藏过某篇 */
export async function hasFavorited(
  slug: string,
  userId: string
): Promise<boolean> {
  const row = await prisma.postFavorite.findUnique({
    where: { userId_slug: { userId, slug } },
  })
  return Boolean(row)
}

/** 用户收藏列表（新→旧） */
export async function getUserFavorites(
  userId: string
): Promise<Array<{ slug: string; favoritedAt: Date }>> {
  const rows = await prisma.postFavorite.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { slug: true, createdAt: true },
  })
  return rows.map((r) => ({ slug: r.slug, favoritedAt: r.createdAt }))
}

function pick(row: {
  totalViews: number
  monthKey: string
  monthViews: number
  likes: number
  favorites: number
}): PostViewStats {
  // 关键：读取时也要校验 monthKey。
  // 原先只有「产生新浏览」时才会跨月清零，导致上个月有浏览、本月还没人看的文章
  // 读取时仍返回上个月的 monthViews（出现 总阅读量 = 本月阅读量）。
  const isCurrentMonth = row.monthKey === currentMonthKey()
  return {
    totalViews: row.totalViews,
    monthViews: isCurrentMonth ? row.monthViews : 0,
    likes: row.likes,
    favorites: row.favorites,
  }
}
