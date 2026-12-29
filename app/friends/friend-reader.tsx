"use client"

import { useEffect, useState, type MouseEvent } from "react"
import { useSearchParams } from "next/navigation"
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  ListFilter,
  Rss,
  Shuffle,
} from "lucide-react"
import { toast } from "sonner"

import { formatDate, formatDateTimeStrict } from "@/lib/format-date"
import { cn } from "@/lib/utils"

type Site = {
  id: number
  name: string
  host: string
  url: string
  avatar: string | null
  note: string | null
  topics: string | null
  feed: string | null
  synced: boolean
}

type Story = {
  id: number
  friendId: number
  title: string
  url: string
  time: number | null
}
const FEED_PATH = "/friends/feed.xml"
const READ_KEY = "infblog:friends:read"
const PAGE = 15
const external = { target: "_blank", rel: "noopener noreferrer" }
const control =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border bg-card/70 px-3 py-2 text-[13px] transition-colors hover:bg-muted"
const colors = [
  "bg-cyan-100 text-cyan-900 dark:bg-cyan-900/50 dark:text-cyan-200",
  "bg-orange-100 text-orange-900 dark:bg-orange-900/50 dark:text-orange-200",
  "bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-200",
  "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200",
  "bg-rose-100 text-rose-900 dark:bg-rose-900/50 dark:text-rose-200",
  "bg-blue-100 text-blue-900 dark:bg-blue-900/50 dark:text-blue-200",
  "bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-teal-200",
  "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200",
]

function FriendAvatar({
  site,
  large = false,
}: {
  site: Site
  large?: boolean
}) {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full font-serif text-xl font-semibold",
        large ? "size-14" : "size-10",
        colors[(site.id - 1) % colors.length]
      )}
    >
      {site.avatar && site.avatar !== failed ? (
        <img
          src={site.avatar}
          alt=""
          className="size-full object-cover"
          width={large ? 56 : 40}
          height={large ? 56 : 40}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(site.avatar)}
        />
      ) : (
        Array.from(site.name)[0]?.toUpperCase()
      )}
    </span>
  )
}

function DateLabel({ time }: { time: number | null }) {
  if (!time) return <>日期未知</>
  const date = new Date(time)
  return (
    <time dateTime={date.toISOString()} title={formatDateTimeStrict(date)}>
      {formatDate(date)}
    </time>
  )
}

function SiteCard({
  site,
  latest,
  onRead,
  onFilter,
}: {
  site: Site
  latest?: Story
  onRead: (story: Story) => void
  onFilter: () => void
}) {
  const topics = [
    ...new Set(
      site.topics
        ?.split(/[·,，、]/)
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ]
  return (
    <article className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card/80 p-5">
      <div className="flex items-center gap-3">
        <a
          href={site.url}
          {...external}
          aria-label={`访问 ${site.name}`}
          className="shrink-0 rounded-full"
        >
          <FriendAvatar site={site} large />
        </a>
        <a
          className="group min-w-0 flex-1 hover:text-accent"
          href={site.url}
          {...external}
        >
          <h2 className="flex items-center gap-1.5 font-semibold">
            <span className="break-all">{site.name}</span>
            <ArrowUpRight className="size-4 shrink-0 opacity-50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </h2>
          <p className="truncate text-xs text-muted-foreground">{site.host}</p>
        </a>
        {site.feed && (
          <a
            href={site.feed}
            {...external}
            className="flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-xs hover:bg-muted"
            aria-label={`订阅 ${site.name}`}
          >
            <Rss className="size-3.5 text-orange-600 dark:text-orange-400" />{" "}
            RSS
          </a>
        )}
      </div>
      {site.note && (
        <p className="text-sm leading-6 break-words text-muted-foreground">
          {site.note}
        </p>
      )}
      {!!topics.length && (
        <div className="flex flex-wrap gap-1.5">
          {topics.map((topic) => (
            <span
              className="rounded bg-muted px-2 py-1 text-xs break-all"
              key={topic}
            >
              {topic}
            </span>
          ))}
        </div>
      )}
      <div className="mt-auto border-t pt-3">
        {latest ? (
          <>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
              <span>
                最新文章 · <DateLabel time={latest.time} />
              </span>
              <button
                type="button"
                onClick={onFilter}
                className="text-accent hover:underline"
              >
                更多文章 →
              </button>
            </div>
            <a
              href={latest.url}
              {...external}
              className="text-sm leading-6 break-words hover:text-accent"
              onClick={() => onRead(latest)}
              onAuxClick={(e) => e.button === 1 && onRead(latest)}
            >
              {latest.title}
            </a>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {site.synced ? "暂无文章" : site.feed ? "等待同步" : "暂无订阅源"}
            <a
              className="ml-3 text-accent hover:underline"
              href={site.url}
              {...external}
            >
              去逛逛 ↗
            </a>
          </p>
        )}
      </div>
    </article>
  )
}

function readIds(): number[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(READ_KEY) || "[]")
    if (Array.isArray(ids)) return ids.filter(Number.isSafeInteger)
  } catch {
    /* 隐私模式下只维护当前页面状态 */
  }
  return []
}

async function copySubscription() {
  const url = new URL(FEED_PATH, location.origin).href
  try {
    await navigator.clipboard.writeText(url)
    toast.success("已复制友链 RSS 订阅地址")
  } catch {
    window.prompt("复制友链 RSS 订阅地址", url)
  }
}

export function FriendReader({
  sites,
  stories,
  now,
}: {
  sites: Site[]
  stories: Story[]
  now: number
}) {
  const params = useSearchParams()
  const directory = params?.get("view") === "sites"
  const [source, setSource] = useState(0)
  const [days, setDays] = useState(0)
  const [onePerSite, setOnePerSite] = useState(false)
  const [unread, setUnread] = useState(false)
  const [read, setRead] = useState<Set<number>>(() => new Set())
  const [limit, setLimit] = useState(PAGE)

  useEffect(() => {
    const restore = () => setRead(new Set(readIds()))
    restore()
    const onStorage = (event: StorageEvent) => {
      if (event.key === READ_KEY || event.key === null) restore()
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  function markRead(story: Story) {
    const updated = new Set([...read, ...readIds(), story.id])
    const saved = stories.filter((s) => updated.has(s.id)).map((s) => s.id)
    setRead(new Set(saved))
    try {
      localStorage.setItem(READ_KEY, JSON.stringify(saved))
    } catch {
      /* 仅本页有效 */
    }
  }

  function showView(e: MouseEvent<HTMLAnchorElement>) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    if (location.href !== e.currentTarget.href)
      window.history.pushState(null, "", e.currentTarget.href)
  }

  function filterBySite(id: number) {
    setSource(id)
    setDays(0)
    setUnread(false)
    setOnePerSite(false)
    setLimit(PAGE)
    if (directory) {
      window.history.pushState(null, "", "/friends")
      window.scrollTo(0, 0)
    }
  }

  const byId = new Map(sites.map((site) => [site.id, site]))
  const latest = new Map<number, Story>()
  for (const story of stories)
    if (!latest.has(story.friendId)) latest.set(story.friendId, story)
  const filtered = stories.filter(
    (story) =>
      (!source || story.friendId === source) &&
      (!days ||
        (story.time !== null && story.time >= now - days * 86_400_000)) &&
      (!onePerSite || latest.get(story.friendId) === story) &&
      (!unread || !read.has(story.id))
  )
  const activeFilters = !!(source || days || onePerSite || unread)

  return (
    <>
      <div className="my-4 flex flex-wrap items-center justify-between gap-2 sm:my-5">
        <nav
          aria-label="友链栏目"
          className="inline-flex gap-1 rounded-xl border bg-muted/70 p-1 text-sm"
        >
          {["最新文章", "友链名录"].map((name, i) => (
            <a
              key={name}
              href={i ? "/friends?view=sites" : "/friends"}
              onClick={showView}
              aria-current={directory === !!i ? "page" : undefined}
              className="rounded-lg px-2 py-2 text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:shadow-sm sm:px-4"
            >
              {name}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          {sites.length > 0 && (
            <button
              type="button"
              onClick={() =>
                window.open(
                  sites[Math.floor(Math.random() * sites.length)].url,
                  "_blank",
                  "noopener,noreferrer"
                )
              }
              className={cn(control, "max-sm:size-9 max-sm:px-0")}
              title="随机串门"
              aria-label="随机串门"
            >
              <Shuffle className="size-4" />
              <span className="hidden sm:inline">随机串门</span>
            </button>
          )}
          <div className="inline-flex overflow-hidden rounded-lg bg-primary text-primary-foreground">
            <a
              className="inline-flex h-9 items-center gap-1.5 px-2.5 text-[13px] hover:opacity-80 sm:px-3"
              aria-label="订阅合集"
              title="订阅合集"
              href={FEED_PATH}
              {...external}
            >
              <Rss className="size-4" />
              <span className="hidden min-[360px]:inline sm:hidden">RSS</span>
              <span className="hidden sm:inline">订阅合集</span>
            </a>
            <button
              type="button"
              onClick={copySubscription}
              className="border-l px-2.5 hover:opacity-75"
              title="复制 RSS 订阅地址"
              aria-label="复制 RSS 订阅地址"
            >
              <Copy className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
      {directory ? (
        <div className="grid gap-4 md:grid-cols-2">
          {sites.length ? (
            sites.map((site) => (
              <SiteCard
                key={site.id}
                site={site}
                latest={latest.get(site.id)}
                onRead={markRead}
                onFilter={() => filterBySite(site.id)}
              />
            ))
          ) : (
            <p className="text-sm text-muted-foreground">暂无友链</p>
          )}
        </div>
      ) : (
        <section
          aria-label="友链文章"
          className="overflow-hidden rounded-xl border bg-card/80"
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b bg-muted/35 px-4 py-3 text-[13px] sm:px-5 [&_option]:bg-card [&_option]:text-foreground">
            <div className="flex max-w-full items-center gap-3">
              <label className="inline-flex min-w-0 items-center gap-1.5">
                <ListFilter
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <select
                  aria-label="选择站点"
                  className="max-w-[35vw] min-w-0 cursor-pointer truncate rounded bg-transparent py-1 sm:max-w-40"
                  value={source}
                  onChange={(e) => {
                    setSource(Number(e.target.value))
                    setLimit(PAGE)
                  }}
                >
                  <option value={0}>全部站点</option>
                  {sites
                    .filter((site) => latest.has(site.id))
                    .map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name}
                      </option>
                    ))}
                </select>
              </label>
              <select
                aria-label="发布时间"
                value={days}
                onChange={(e) => {
                  setDays(Number(e.target.value))
                  setLimit(PAGE)
                }}
                className="cursor-pointer rounded bg-transparent py-1"
              >
                <option value={0}>全部时间</option>
                <option value={7}>最近 7 天</option>
                <option value={30}>最近 30 天</option>
              </select>
            </div>
            <div className="flex items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={onePerSite}
                  className="size-3.5 accent-accent"
                  onChange={(e) => {
                    setOnePerSite(e.target.checked)
                    setLimit(PAGE)
                  }}
                />
                每站一篇
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={unread}
                  className="size-3.5 accent-accent"
                  onChange={(e) => {
                    setUnread(e.target.checked)
                    setLimit(PAGE)
                  }}
                />
                只看未读
              </label>
            </div>
            <span
              className="ml-auto text-xs text-muted-foreground"
              aria-live="polite"
            >
              {filtered.length} 篇
            </span>
          </div>
          <ul className="divide-y">
            {filtered.slice(0, limit).map((story) => {
              const site = byId.get(story.friendId)!
              const seen = read.has(story.id)
              return (
                <li
                  key={story.id}
                  className="flex items-center gap-3 px-4 py-4 transition-colors hover:bg-muted/40 sm:gap-4 sm:px-5"
                >
                  <a
                    href={site.url}
                    {...external}
                    title={site.host}
                    aria-label={`访问 ${site.name}`}
                  >
                    <FriendAvatar site={site} />
                  </a>
                  <div className="min-w-0 flex-1">
                    <a
                      href={story.url}
                      {...external}
                      onClick={() => markRead(story)}
                      onAuxClick={(e) => e.button === 1 && markRead(story)}
                      className={cn(
                        "group block text-[15px] leading-6 font-medium break-words hover:text-accent sm:text-base",
                        seen && "text-muted-foreground"
                      )}
                    >
                      {story.title}
                      <ArrowUpRight
                        aria-hidden
                        className="ml-1 hidden size-3.5 opacity-40 transition-opacity group-hover:opacity-100 sm:inline"
                      />
                    </a>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <button
                        type="button"
                        onClick={() => filterBySite(site.id)}
                        title={`只看 ${site.name}`}
                        className="max-w-full truncate hover:text-accent hover:underline"
                      >
                        {site.name}
                      </button>
                      <span className="sm:hidden">
                        <DateLabel time={story.time} />
                      </span>
                      {seen && (
                        <span className="inline-flex items-center gap-0.5">
                          <Check className="size-3" />
                          已读
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="hidden text-xs text-muted-foreground tabular-nums sm:block">
                    <DateLabel time={story.time} />
                  </span>
                </li>
              )
            })}
          </ul>
          {!filtered.length && (
            <div className="px-5 py-14 text-center text-sm text-muted-foreground">
              {activeFilters ? (
                <>
                  <p>没有符合条件的文章</p>
                  <button
                    type="button"
                    onClick={() => filterBySite(0)}
                    className="mt-3 text-accent hover:underline"
                  >
                    清除筛选
                  </button>
                </>
              ) : (
                <>
                  <p>暂时没有同步到文章</p>
                  <a
                    href="/friends?view=sites"
                    onClick={showView}
                    className="mt-3 inline-block text-accent hover:underline"
                  >
                    去逛逛友链名录 →
                  </a>
                </>
              )}
            </div>
          )}
          {filtered.length > limit && (
            <div className="flex justify-center border-t py-4">
              <button
                type="button"
                className={control}
                onClick={() => setLimit(limit + PAGE)}
              >
                更多文章 <ChevronDown className="size-4" />
              </button>
            </div>
          )}
        </section>
      )}
    </>
  )
}
