import {
  loadFriendFeed,
  loadFriendHomepage,
  type FriendFeedItem,
} from "./friend-feed-source"
import { PROFILE_INTERVAL, syncFriendProfile } from "./friend-profile-sync"
import { prisma } from "./prisma"

const REFRESH_MS = 60 * 60_000
const PER_SITE = 30

// 与来源修改在同一笔操作中提交，防止新站沿用旧站缓存。
export const resetFeedState = {
  entries: { deleteMany: {} },
  discoveredFeedUrl: null,
  feedCheckedAt: null,
  feedSyncedAt: null,
  feedEtag: null,
  feedLastModified: null,
  feedError: null,
}

type SyncOptions = { force?: boolean; load?: typeof loadFriendFeed }
type SyncResult = { ok: boolean; message: string }
const superseded = { ok: false, message: "来源已变更或有更新的同步任务" }

function newest(items: FriendFeedItem[]) {
  return items
    .sort(
      (a, b) =>
        (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0)
    )
    .slice(0, PER_SITE)
}

function feedError(error: unknown) {
  if (!(error instanceof Error)) return "订阅源暂时不可用"
  const code = (error as NodeJS.ErrnoException).code
  if (
    error.name === "AbortError" ||
    error.name === "TimeoutError" ||
    code === "ETIMEDOUT"
  )
    return "订阅源响应超时"
  if (code === "ECONNRESET" || code === "ERR_STREAM_PREMATURE_CLOSE")
    return "站点连接中断，请稍后重试"
  if (code && /^(?:CERT_|ERR_TLS_|UNABLE_TO_VERIFY_)/.test(code))
    return "站点证书校验失败"
  // DNS、TLS 或数据库驱动的原始异常不写入数据库，也不返回给前端。
  return /^[\u4e00-\u9fff]/.test(error.message)
    ? error.message.slice(0, 120)
    : "无法连接订阅源，请检查地址或稍后重试"
}

export async function syncFriendEntries(
  id: number,
  { force = false, load = loadFriendFeed }: SyncOptions = {}
): Promise<SyncResult> {
  const site = await prisma.friendLink.findUnique({
    where: { id },
    select: {
      url: true,
      feedUrl: true,
      feedEnabled: true,
      feedCheckedAt: true,
      feedError: true,
      feedEtag: true,
      feedLastModified: true,
      discoveredFeedUrl: true,
    },
  })
  if (!site?.feedEnabled)
    return { ok: false, message: "友链不存在或已关闭订阅" }

  const lastCheck = site.feedCheckedAt?.getTime() ?? 0
  if (!force && Date.now() - lastCheck < REFRESH_MS)
    return { ok: true, message: "刚刚检查过" }

  const source = { id, url: site.url, feedEnabled: true, feedUrl: site.feedUrl }
  const feedCheckedAt = new Date(Math.max(lastCheck + 1, Date.now()))
  const claim = await prisma.friendLink.updateMany({
    where: { ...source, feedCheckedAt: site.feedCheckedAt },
    data: { feedCheckedAt },
  })
  if (!claim.count) return superseded

  // 网络请求不持有 SQLite 写锁。检查时间兼作版本号，慢请求不得写回已变更的来源。
  const where = { ...source, feedCheckedAt }
  let result: Awaited<ReturnType<typeof loadFriendFeed>>
  try {
    const rediscover = !site.feedUrl && !!site.feedError
    result = await load({
      url: site.url,
      feedUrl: rediscover ? null : (site.feedUrl ?? site.discoveredFeedUrl),
      etag: rediscover ? null : site.feedEtag,
      lastModified: rediscover ? null : site.feedLastModified,
    })
  } catch (error) {
    const message = feedError(error)
    const failed = await prisma.friendLink.updateMany({
      where,
      data: { feedError: message },
    })
    return failed.count ? { ok: false, message } : superseded
  }

  const items = newest(result.items)
  return prisma.$transaction(async (tx) => {
    const saved = await tx.friendLink.updateMany({
      where,
      data: {
        discoveredFeedUrl: site.feedUrl ? null : result.feedUrl,
        feedSyncedAt: new Date(),
        feedEtag: result.etag,
        feedLastModified: result.lastModified,
        feedError: null,
      },
    })
    if (!saved.count) return superseded
    if (result.notModified) return { ok: true, message: "订阅源没有变化" }

    // 有些站点只提供最近几篇。保留历史记录，并合并站点变更 GUID 后出现的重复链接。
    const before = await tx.friendFeedEntry.findMany({
      where: { friendId: id },
    })
    const combined = new Map(items.map((item) => [item.key, item]))
    const urls = new Set(items.map((item) => item.url))
    for (const item of before) {
      if (!combined.has(item.key) && !urls.has(item.url))
        combined.set(item.key, item)
    }
    const keep = new Set(newest([...combined.values()]).map((item) => item.key))
    const remove = before
      .filter((item) => !keep.has(item.key))
      .map((item) => item.id)
    if (remove.length)
      await tx.friendFeedEntry.deleteMany({ where: { id: { in: remove } } })
    const existing = new Map(before.map((item) => [item.key, item]))
    const additions = []
    for (const item of items) {
      if (!keep.has(item.key)) continue
      const old = existing.get(item.key)
      if (!old) {
        additions.push({ friendId: id, ...item })
      } else if (
        old.url !== item.url ||
        old.title !== item.title ||
        old.publishedAt?.getTime() !== item.publishedAt?.getTime()
      ) {
        await tx.friendFeedEntry.update({ where: { id: old.id }, data: item })
      }
    }
    // 对未标注发布日期的条目，以源内顺序为准（查询按 id 倒序）。
    if (additions.length)
      await tx.friendFeedEntry.createMany({ data: additions.reverse() })
    return { ok: true, message: `同步完成，新增 ${additions.length} 篇` }
  })
}

export async function syncFriendFeed(
  id: number,
  { force = false } = {}
): Promise<SyncResult> {
  // 仅在同次同步中共享首页。资料与订阅各有检查频率，单项失败不影响另一项写入。
  const pages = new Map<string, ReturnType<typeof loadFriendHomepage>>()
  const homepage = (url: string) => {
    if (!pages.has(url)) pages.set(url, loadFriendHomepage(url))
    return pages.get(url)!
  }
  const [feed, profile] = await Promise.all([
    syncFriendEntries(id, {
      force,
      load: (source) => loadFriendFeed({ ...source, homepage }),
    }),
    syncFriendProfile(id, { force, homepage }),
  ])
  return {
    ok: feed.ok,
    message: [feed.message, profile.message].filter(Boolean).join(" · "),
  }
}

export async function syncFriendFeeds(force = false) {
  const due = await prisma.friendLink.findMany({
    where: force
      ? {}
      : {
          OR: [
            { profileCheckedAt: null },
            {
              profileCheckedAt: {
                lte: new Date(Date.now() - PROFILE_INTERVAL),
              },
            },
            {
              feedEnabled: true,
              OR: [
                { feedCheckedAt: null },
                { feedCheckedAt: { lte: new Date(Date.now() - REFRESH_MS) } },
              ],
            },
          ],
        },
    select: { id: true, name: true, feedEnabled: true },
    orderBy: { feedCheckedAt: "asc" },
  })
  const results = []
  for (let i = 0; i < due.length; i += 2) {
    const batch = await Promise.all(
      due.slice(i, i + 2).map(async ({ id, name, feedEnabled }) => {
        try {
          const sync = feedEnabled ? syncFriendFeed : syncFriendProfile
          return { name, ...(await sync(id, { force })) }
        } catch {
          return { name, ok: false, message: "订阅同步写入失败" }
        }
      })
    )
    results.push(...batch)
  }
  return results
}
