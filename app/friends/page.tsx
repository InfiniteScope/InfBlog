import { formatDateTimeStrict } from "@/lib/format-date"
import { prisma } from "@/lib/prisma"
import { FriendReader } from "./friend-reader"
import { Neighbourhood } from "./neighbourhood"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "友链动态 | InfBlog",
  description: "读朋友们的新文章，逛逛他们的博客。",
  alternates: { types: { "application/rss+xml": "/friends/feed.xml" } },
}

function siteHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

export default async function FriendsPage() {
  const [friends, entries] = await prisma.$transaction([
    prisma.friendLink.findMany({
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        url: true,
        note: true,
        profileBio: true,
        avatarHash: true,
        topics: true,
        feedEnabled: true,
        feedUrl: true,
        discoveredFeedUrl: true,
        feedSyncedAt: true,
      },
    }),
    prisma.friendFeedEntry.findMany({
      where: { friend: { feedEnabled: true } },
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        friendId: true,
        title: true,
        url: true,
        publishedAt: true,
      },
    }),
  ])
  const sites = friends.map(
    ({
      feedEnabled,
      feedUrl,
      discoveredFeedUrl,
      feedSyncedAt,
      profileBio,
      note,
      avatarHash,
      ...site
    }) => ({
      ...site,
      note: note || profileBio,
      avatar: avatarHash
        ? `/api/friends/${site.id}/avatar?v=${avatarHash}`
        : null,
      host: siteHost(site.url),
      feed: feedEnabled ? (feedUrl ?? discoveredFeedUrl) : null,
      synced: feedEnabled && !!feedSyncedAt,
    })
  )
  const syncedAt = Math.max(
    0,
    ...friends.map((f) =>
      f.feedEnabled ? (f.feedSyncedAt?.getTime() ?? 0) : 0
    )
  )
  return (
    <div className="mx-auto w-full max-w-[960px] pb-6">
      <header className="relative isolate flex items-center overflow-hidden rounded-2xl border bg-card/80 px-5 py-6 sm:px-8 sm:py-8">
        <div className="relative z-10">
          <p className="mb-2 font-mono text-[11px] font-semibold tracking-[0.22em] text-accent">
            BLOGROLL
          </p>
          <h1 className="font-display text-[2rem] leading-tight font-semibold tracking-tight sm:text-4xl">
            友链动态
          </h1>
          <p className="mt-3 text-[13px] text-muted-foreground sm:text-sm">
            {sites.length} 个站点<span className="mx-2 opacity-60">/</span>
            {sites.filter((site) => site.synced).length} 个订阅
            {syncedAt > 0 && (
              <span className="mt-1 block sm:mt-0 sm:inline">
                <span className="mx-2 hidden opacity-60 sm:inline">/</span>
                最近同步 {formatDateTimeStrict(new Date(syncedAt))}
              </span>
            )}
          </p>
        </div>
        <Neighbourhood />
      </header>
      <FriendReader
        sites={sites}
        stories={entries.map(({ publishedAt, ...story }) => ({
          ...story,
          time: publishedAt?.getTime() ?? null,
        }))}
        now={Date.now()}
      />
    </div>
  )
}
