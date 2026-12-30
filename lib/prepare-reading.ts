import { prisma } from "./prisma"
import { terminalIndex } from "./terminal-data"
import {
  cachedStory,
  hour,
  plain,
  pruneCache,
  readingFile,
  writeCache,
  type SavedReading,
} from "./reader-cache"
import {
  loadReadingFeed,
  loadReadingPage,
  type ReadingText,
} from "./reading-extract"
type Entry = { id: string; url: string; summary: string }
type Site = { url: string; feedUrl: string | null }
type Source = { site: Site; items: Entry[] }
type Group = "tech" | "feed"
export const newsSources = new Map([
  ["www.ithome.com", "https://www.ithome.com/rss/"],
  ["www.ifanr.com", "https://www.ifanr.com/feed"],
  ["arstechnica.com", "https://feeds.arstechnica.com/arstechnica/index"],
])

// Configured publishers only. Unrecognized publishers still get the digest summary.
export function permittedPage(site: Site, url: string) {
  try {
    const page = new URL(url)
    const home = new URL(site.url)
    return (
      page.protocol === "https:" &&
      !page.port &&
      !page.username &&
      !page.password &&
      !page.search &&
      page.hostname === home.hostname &&
      page.pathname !== "/"
    )
  } catch {
    return false
  }
}

async function collect(folder: Group) {
  const grouped = new Map<string, Source>()
  const add = (site: Site, entry: Entry) => {
    const key = site.url
    let group = grouped.get(key)
    if (!group) grouped.set(key, (group = { site, items: [] }))
    group.items.push(entry)
  }
  if (folder === "tech") {
    const tech = await terminalIndex("tech")
    if (!tech) return null
    for (const item of tech.slice(0, 40)) {
      const u = new URL(item.url)
      const feedUrl = newsSources.get(u.hostname)
      add({ url: feedUrl ? u.origin : "", feedUrl: feedUrl || null }, item)
    }
  } else {
    const rows = await prisma.friendFeedEntry.findMany({
      where: { friend: { feedEnabled: true } },
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      take: 100,
      select: {
        id: true,
        url: true,
        friend: {
          select: { url: true, feedUrl: true, discoveredFeedUrl: true },
        },
      },
    })
    for (const { id, url, friend } of rows) {
      add(
        {
          url: friend.url,
          feedUrl: friend.feedUrl || friend.discoveredFeedUrl,
        },
        { id: String(id), url, summary: "" }
      )
    }
  }
  return grouped
}

export function selectReading(
  fromFeed: ReadingText | undefined,
  page: ReadingText | null,
  summary: string,
  now: number
): SavedReading {
  const best = [fromFeed, page].find((x) => x?.kind === "article" && x.content)

  const fallback = [fromFeed?.content, page?.content, summary]
    .map((v) => plain(v || ""))
    .sort((a, b) => b.length - a.length)[0]

  return {
    kind: best ? "article" : fallback ? "summary" : "unavailable",
    content: plain(best?.content || fallback),
    updated: now,
    checked: now,
  }
}

export async function prepareReading() {
  const keep = new Set<string>()
  const counts = {
    tech: { article: 0, summary: 0, unavailable: 0 },
    feed: { article: 0, summary: 0, unavailable: 0 },
    pages: 0,
    feeds: 0,
    failedFeeds: 0,
    delayed: 0,
  }
  const start = Date.now()
  let complete = true
  const deadline = start + 215000
  for (const folder of ["tech", "feed"] as const) {
    const groups = await collect(folder)
    if (!groups) {
      complete = false
      continue
    }
    for (const { site, items } of groups.values()) {
      const pending = []
      for (const item of items) {
        const file = readingFile(folder, item)
        keep.add(file)
        const prior = await cachedStory(file)
        if (
          prior &&
          start - prior.checked <
            (prior.kind === "article" ? 18 : prior.kind === "summary" ? 6 : 2) *
              hour
        ) {
          counts[folder][prior.kind]++
          continue
        }
        pending.push({ file, item })
      }
      if (!pending.length) continue
      if (Date.now() >= deadline) {
        counts.delayed += pending.length
        continue
      }
      let feed = new Map<string, ReadingText>()
      if (site.feedUrl) {
        counts.feeds++
        try {
          feed = await loadReadingFeed(
            {
              url: site.url,
              feedUrl: site.feedUrl,
              signal: AbortSignal.timeout(11000),
            },
            new Set(pending.map(({ item }) => item.url))
          )
        } catch {
          counts.failedFeeds++
        }
      }
      // One page at a time; prioritize new items and never request a page on reader input.
      let consecutiveFailures = 0
      for (const { file, item } of pending) {
        const entry = feed.get(item.url)
        let page: ReadingText | null = null
        if (
          entry?.kind !== "article" &&
          permittedPage(site, item.url) &&
          consecutiveFailures < 2
        ) {
          if (counts.pages >= 30 || Date.now() >= deadline) {
            if (!entry) {
              counts.delayed++
              continue
            }
          } else {
            counts.pages++
            if (counts.pages > 1)
              await new Promise((resolve) => setTimeout(resolve, 550))
            page = await loadReadingPage(
              item.url,
              AbortSignal.timeout(6500)
            ).catch(() => null)
            consecutiveFailures = page ? 0 : consecutiveFailures + 1
          }
        }
        const saved = selectReading(entry, page, item.summary, start)
        await writeCache(file, JSON.stringify(saved))
        counts[folder][saved.kind]++
      }
    }
  }
  if (complete) await pruneCache("reading", keep)
  return counts
}
