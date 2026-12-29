"use client"

import Link from "next/link"
import { useId, useState } from "react"
import {
  ArrowUpRight,
  Blocks,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Github,
  GraduationCap,
  Mail,
  MapPin,
  Newspaper,
  Rss,
  TrainFront,
  UsersRound,
} from "lucide-react"

import { siteConfig } from "@/lib/config"
import type { FriendAvatar } from "@/lib/friends"
import { cn } from "@/lib/utils"
import { ShatterAvatar } from "@/components/collectibles/shatter-avatar"
import { SectionHeading } from "@/components/ui/section-heading"
import { DanmakuForm } from "@/components/danmaku/danmaku-form"
import { DanmakuList } from "@/components/danmaku/danmaku-list"
import { ChillButton } from "@/components/layout/chill-button"
import {
  DockGitHub,
  DockDigest,
  DockRss,
  DockItem,
  DockTravelling,
  SidebarDock,
} from "@/components/layout/sidebar-dock"
import { useSidebarCollapse } from "@/components/layout/sidebar-collapse-provider"
import {
  BilibiliIcon,
  copyEmail,
  TRAVELLINGS_URL,
  type SidebarProps,
} from "@/components/layout/sidebar-shared"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FriendsPreview } from "./friends-preview"

const iconButton =
  "grid h-10 place-items-center rounded-xl transition-colors hover:bg-primary/10 hover:text-primary"
const navRow =
  "flex h-12 w-full items-center gap-2.5 rounded-xl px-3 text-sm transition-colors hover:bg-foreground/5 hover:text-primary"
const external = { target: "_blank", rel: "noopener noreferrer" }

function Travelling() {
  return (
    <a
      href={TRAVELLINGS_URL}
      {...external}
      aria-label="开往下一站 Travelling"
      title="开往下一站 Travelling"
      className={cn(
        iconButton,
        "bg-primary/[0.075] text-primary hover:bg-primary/15"
      )}
    >
      <TrainFront className="size-[18px]" />
    </a>
  )
}

function Profile() {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div>
      <div className="flex items-center gap-3">
        <ShatterAvatar
          size={54}
          src={siteConfig.avatar}
          alt={siteConfig.nickname}
        />
        <button
          type="button"
          className="group min-w-0 flex-1 text-left"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={id}
          title={open ? "收起个人资料" : "查看个人资料"}
        >
          <span className="block truncate font-display text-lg font-semibold tracking-tight group-hover:text-primary">
            {siteConfig.nickname}
          </span>
          <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            {siteConfig.realName} · {siteConfig.shortLocation}
            <ChevronDown
              className={cn(
                "size-3 transition-transform",
                open && "rotate-180"
              )}
            />
          </span>
        </button>
        <ChillButton compact />
      </div>
      <div id={id} hidden={!open}>
        <ul className="mt-4 space-y-2.5 rounded-xl bg-foreground/[0.035] p-3 text-xs leading-relaxed text-muted-foreground">
          <li className="flex gap-2">
            <Mail className="mt-0.5 size-4 shrink-0" />
            <span className="whitespace-pre-line">{siteConfig.email}</span>
          </li>
          <li className="flex gap-2">
            <MapPin className="mt-0.5 size-4 shrink-0" />
            {siteConfig.location}
          </li>
          <li className="flex gap-2">
            <GraduationCap className="mt-0.5 size-4 shrink-0" />
            {siteConfig.education}
          </li>
          <li>
            <Link href="/about" className="ml-6 text-primary hover:underline">
              关于我 →
            </Link>
          </li>
        </ul>
      </div>
    </div>
  )
}

function Contacts() {
  return (
    <div className="grid grid-cols-5 items-center gap-2">
      <a
        href={siteConfig.github}
        {...external}
        title="GitHub 主页"
        aria-label="GitHub 主页"
        className={iconButton}
      >
        <Github className="size-[18px]" />
      </a>
      <a
        href={siteConfig.bilibili}
        {...external}
        title="Bilibili 主页"
        aria-label="Bilibili 主页"
        className={iconButton}
      >
        <BilibiliIcon />
      </a>
      <button
        type="button"
        onClick={copyEmail}
        title="复制 QQ 邮箱"
        aria-label="复制 QQ 邮箱"
        className={iconButton}
      >
        <Mail className="size-[18px]" />
      </button>
      <a
        href="/feed.xml"
        {...external}
        title="RSS 订阅博客"
        aria-label="RSS 订阅博客"
        className={iconButton}
      >
        <Rss className="size-[17px]" />
      </a>
      <Travelling />
    </div>
  )
}

function Tools() {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div>
      <button
        type="button"
        className={navRow}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Blocks className="size-[17px] text-muted-foreground" />
        实用网站
        <ChevronRight
          className={cn(
            "ml-auto size-4 text-muted-foreground transition-transform",
            open && "rotate-90"
          )}
        />
      </button>
      <div id={id} hidden={!open}>
        {open &&
          siteConfig.links.tools.map(({ name, url }) => (
            <a
              key={url}
              href={url}
              {...external}
              className="flex items-center justify-between rounded-lg py-2 pr-3 pl-10 text-[13px] text-muted-foreground hover:bg-foreground/5 hover:text-primary"
            >
              {name}
              <ArrowUpRight className="size-3.5 shrink-0" />
            </a>
          ))}
      </div>
    </div>
  )
}

function CompactRail() {
  return (
    <SidebarDock edition="classic">
      <DockTravelling />
      <DockItem label="友链动态" detail="阅读友站新文章，浏览友链名录">
        <Link href="/friends" prefetch={false}>
          <UsersRound aria-hidden />
        </Link>
      </DockItem>
      <DockDigest />
      <DockGitHub />
      <DockRss />
      <DropdownMenu modal={false}>
        <DockItem label="更多侧栏功能" detail="友链名录、关于我、B 站与邮箱">
          <DropdownMenuTrigger asChild>
            <button type="button">
              <Ellipsis aria-hidden />
            </button>
          </DropdownMenuTrigger>
        </DockItem>
        <DropdownMenuContent
          side="right"
          align="start"
          sideOffset={25}
          className="w-44 rounded-xl p-1.5"
        >
          <DropdownMenuItem asChild>
            <Link href="/friends?view=sites" prefetch={false}>
              友链名录
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/about">关于我</Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <a href={siteConfig.bilibili} {...external}>
              Bilibili 主页
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={copyEmail}>复制 QQ 邮箱</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarDock>
  )
}

export function ClassicSidebar({
  danmaku,
  friends,
  forceExpanded,
}: SidebarProps & { friends: FriendAvatar[] }) {
  const { collapsed } = useSidebarCollapse()
  if (!forceExpanded && collapsed) return <CompactRail />
  return (
    <aside
      data-sidebar="classic"
      aria-label="个人名片"
      className={cn(
        "flex w-full flex-col gap-4 px-5 py-6",
        !forceExpanded && "h-full overflow-y-auto",
        forceExpanded && "flex-1"
      )}
    >
      <Profile />
      <Contacts />
      <nav aria-label="发现" className="space-y-1">
        <FriendsPreview friends={friends} />
        <Link href="/digest" className={navRow}>
          <Newspaper className="size-[17px] text-muted-foreground" />
          科技快报
          <ChevronRight className="ml-auto size-4 text-muted-foreground" />
        </Link>
        <Tools />
      </nav>
      <div className="v2-panel mt-auto shrink-0 space-y-3">
        <SectionHeading>// DANMAKU</SectionHeading>
        <div className="h-24 overflow-hidden rounded-md border border-border bg-background/50 px-3 py-2">
          <DanmakuList danmaku={danmaku} />
        </div>
        <DanmakuForm />
      </div>
    </aside>
  )
}
