import { FeedTimeout } from "./friend-feed-source"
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
  loadPaperAbstracts,
  paperID,
  hnStoryID,
  loadHNStory,
  type ReadingText,
} from "./reading-extract"
type Entry = { id: string; url: string; summary: string }
type Site = {
  url: string
  feedUrl: string | null
  papers?: boolean
  hn?: boolean
  pageRule?: RegExp
}
type Source = { site: Site; items: Entry[] }
type Group = "tech" | "feed"

// Unreviewed Hacker News destinations, account pages and third-party app
// links never become fetch targets. Only named publishers issue requests.
const techSites = new Map<
  string,
  { feedUrl: string | null; pageRule?: RegExp }
>([
  ["www.ithome.com", { feedUrl: "https://www.ithome.com/rss/" }],
  [
    "www.ifanr.com",
    { feedUrl: "https://www.ifanr.com/feed", pageRule: /^\/\d{1,12}\/?$/ },
  ],
  [
    "arstechnica.com",
    { feedUrl: "https://feeds.arstechnica.com/arstechnica/index" },
  ],
  ["sspai.com", { feedUrl: "https://sspai.com/feed" }],
  [
    "serce.me",
    {
      feedUrl: "https://serce.me/feed.xml",
      pageRule: /^\/posts\/\d{4}-\d\d-\d\d-[a-z0-9-]{1,160}\/?$/,
    },
  ],
  [
    "hkattelu.com",
    { feedUrl: null, pageRule: /^\/blog\/[a-z0-9-]{1,160}\/?$/ },
  ],
])

export function techSource(url: string): Site {
  const fallback = { url: "", feedUrl: null }
  if (hnStoryID(url))
    return { url: "https://news.ycombinator.com", feedUrl: null, hn: true }
  if (paperID(url))
    return { url: "https://arxiv.org", feedUrl: null, papers: true }
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return fallback
  }
  if (
    target.protocol !== "https:" ||
    target.username ||
    target.password ||
    target.port ||
    target.href !== url
  )
    return fallback
  const site = techSites.get(target.hostname)
  if (!site) return fallback
  // The URL on the public record can include a query. It is only an
  // in-memory lookup key for a fixed RSS source, never an outbound URL.
  if (
    target.search ||
    target.hash ||
    (site.pageRule && !site.pageRule.test(target.pathname))
  ) {
    return site.feedUrl
      ? { url: target.origin, feedUrl: site.feedUrl }
      : fallback
  }
  return { ...site, url: target.origin }
}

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
      (!site.pageRule || site.pageRule.test(page.pathname)) &&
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
    const key = site.url + (site.pageRule ? "#posts" : "")
    let group = grouped.get(key)
    if (!group) grouped.set(key, (group = { site, items: [] }))
    group.items.push(entry)
  }
  if (folder === "tech") {
    const tech = await terminalIndex("tech")
    if (!tech) return null
    for (const item of tech.slice(0, 40)) {
      add(techSource(item.url), item)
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
    handshakeTimeouts: 0,
    hnRequests: 0,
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
            (site.hn
              ? 0.5
              : prior.kind === "article"
                ? 18
                : prior.kind === "summary"
                  ? 6
                  : 2) *
              hour
        ) {
          counts[folder][prior.kind]++
          continue
        }
        pending.push({ file, item, prior })
      }
      if (!pending.length) continue
      if (Date.now() >= deadline) {
        counts.delayed += pending.length
        continue
      }
      let feed = new Map<string, ReadingText>()
      let offlineOrigin = false
      if (site.papers || site.feedUrl) {
        counts.feeds++
        try {
          const wanted = new Set(pending.map(({ item }) => item.url))
          if (site.papers) feed = await loadPaperAbstracts(wanted)
          else if (site.feedUrl)
            feed = await loadReadingFeed(
              {
                url: site.url,
                feedUrl: site.feedUrl,
                fixedFeed: folder === "tech",
                signal: AbortSignal.timeout(11000),
              },
              wanted
            )
        } catch (error) {
          counts.failedFeeds++
          if (error instanceof FeedTimeout && error.phase === "TLS")
            counts.handshakeTimeouts++
          if (
            error instanceof FeedTimeout &&
            ["DNS", "TCP", "TLS"].includes(error.phase) &&
            site.feedUrl
          ) {
            try {
              offlineOrigin =
                new URL(site.feedUrl).origin === new URL(site.url).origin
            } catch {}
          }
        }
      }
      // One page at a time; prioritize new items and never request a page on reader input.
      let consecutiveFailures = 0
      for (const { file, item, prior } of pending) {
        // Repeating the same TLS handshake for every story cannot supply a body.
        // Retain the previous result only through its original expiry window.
        if (offlineOrigin && prior && prior.kind !== "unavailable") {
          await writeCache(file, JSON.stringify({ ...prior, checked: start }))
          counts[folder][prior.kind]++
          continue
        }
        const entry = feed.get(item.url)
        let page: ReadingText | null = null
        if (site.hn) {
          if (counts.hnRequests >= 6 || Date.now() >= deadline) {
            counts.delayed++
            continue
          }
          counts.hnRequests++
          page = await loadHNStory(item.url)
        }
        if (
          !offlineOrigin &&
          entry?.kind !== "article" &&
          (folder === "feed" || site.pageRule) &&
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
              AbortSignal.timeout(6500),
              site.pageRule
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
