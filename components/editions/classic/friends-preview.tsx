"use client"

import { useEffect, useId, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, ChevronRight, UsersRound } from "lucide-react"

import type { FriendAvatar } from "@/lib/friends"
import { cn } from "@/lib/utils"

type Story = { friend: FriendAvatar; url: string; title: string }

function Avatar({ friend }: { friend: FriendAvatar }) {
  const [failed, setFailed] = useState(false)
  return (
    <span
      title={friend.name}
      aria-hidden
      className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-secondary text-[11px] font-medium text-primary ring-2 ring-background"
    >
      {friend.avatarHash && !failed ? (
        <img
          alt=""
          src={"/api/friends/" + friend.id + "/avatar?v=" + friend.avatarHash}
          width={24}
          height={24}
          loading="lazy"
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        friend.name.slice(0, 1)
      )}
    </span>
  )
}

function RecentStories() {
  const [stories, setStories] = useState<Story[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/friends/recent", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("读取友链动态失败")
        return response.json()
      })
      .then(setStories)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [])

  return (
    <div className="px-2 pt-1.5 pb-2 text-xs">
      {stories?.length ? (
        stories.map(({ friend, title, url }) => (
          <a
            key={friend.id}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            title={title}
            className="group flex items-center gap-3 rounded-lg px-1 py-2 transition-colors hover:bg-primary/5"
          >
            <Avatar friend={friend} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11px] text-muted-foreground">
                {friend.name}
              </span>
              <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 break-words group-hover:text-primary">
                {title}
              </span>
            </span>
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
          </a>
        ))
      ) : (
        <p role="status" className="px-1 py-3 text-muted-foreground">
          {failed
            ? "暂时无法读取动态"
            : stories
              ? "暂时没有新文章"
              : "正在读取近况…"}
        </p>
      )}
      <div className="mt-1 flex items-center justify-between border-b px-1 text-primary">
        <Link
          href="/friends?view=sites"
          prefetch={false}
          className="py-3 hover:underline"
        >
          友链名录
        </Link>
        <Link href="/friends" prefetch={false} className="py-3 hover:underline">
          全部动态 →
        </Link>
      </div>
    </div>
  )
}

export function FriendsPreview({ friends }: { friends: FriendAvatar[] }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const label = open ? "收起友站近况" : "展开友站近况"
  return (
    <div>
      <div className="flex h-12 items-center rounded-xl bg-primary/[0.075] text-primary">
        <Link
          href="/friends"
          prefetch={false}
          className="flex h-full flex-1 items-center gap-2.5 rounded-l-xl pl-3 text-sm font-medium transition-colors hover:bg-primary/10"
        >
          <UsersRound className="size-[17px]" />
          友链动态
        </Link>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={id}
          aria-label={label}
          title={label}
          className="flex h-full min-w-10 items-center justify-end gap-2 rounded-r-xl px-2 transition-colors hover:bg-primary/10"
        >
          <span className="flex -space-x-1.5">
            {friends.map((friend) => (
              <Avatar key={friend.id} friend={friend} />
            ))}
          </span>
          <ChevronRight
            className={cn("size-4 transition-transform", open && "rotate-90")}
          />
        </button>
      </div>
      <div id={id} hidden={!open}>
        {open && <RecentStories />}
      </div>
    </div>
  )
}
