"use client"

import Link from "next/link"
import {
  Github,
  MapPin,
  Mail,
  GraduationCap,
  AtSign,
  Rss,
  Newspaper,
  TrainFront,
} from "lucide-react"

import { siteConfig } from "@/lib/config"
import { cn } from "@/lib/utils"
import {
  DockGitHub,
  DockDigest,
  DockRss,
  DockItem,
  DockTravelling,
  SidebarDock,
} from "@/components/layout/sidebar-dock"
import { useSidebarCollapse } from "@/components/layout/sidebar-collapse-provider"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { SectionHeading } from "@/components/ui/section-heading"
import { ChillButton } from "@/components/layout/chill-button"
import { CollapsibleLinkList } from "@/components/layout/collapsible-link-list"
import { MaxRowsLinkList } from "@/components/layout/max-rows-link-list"
import type { FriendLinkItem } from "@/lib/friends"
import { ShatterAvatar } from "@/components/collectibles/shatter-avatar"
import { DanmakuList } from "@/components/danmaku/danmaku-list"
import { DanmakuForm } from "@/components/danmaku/danmaku-form"
import {
  BilibiliIcon,
  copyEmail,
  sidebarEmail,
  TRAVELLINGS_URL,
  type SidebarProps,
} from "@/components/layout/sidebar-shared"

function ExploreDock() {
  return (
    <SidebarDock edition="explore">
      <DockGitHub />
      {siteConfig.bilibili && (
        <DockItem label="Bilibili 主页" detail="在哔哩哔哩查看我的动态">
          <a
            href={siteConfig.bilibili}
            target="_blank"
            rel="noopener noreferrer"
          >
            <BilibiliIcon />
          </a>
        </DockItem>
      )}
      <DockItem label="复制 QQ 邮箱" detail={sidebarEmail}>
        <button type="button" onClick={copyEmail}>
          <Mail aria-hidden />
        </button>
      </DockItem>
      <DockRss />
      <DockDigest />
      <DockTravelling />
    </SidebarDock>
  )
}

export function ExploreSidebar({
  danmaku,
  friends,
  forceExpanded,
}: SidebarProps & { friends: FriendLinkItem[] }) {
  const { collapsed } = useSidebarCollapse()
  if (!forceExpanded && collapsed) return <ExploreDock />

  return (
    <aside
      data-sidebar="explore"
      className={cn(
        "flex w-full flex-col gap-6 p-6",
        !forceExpanded && "h-full overflow-y-auto"
      )}
    >
      {/* Profile */}
      <div className="flex items-start gap-4">
        <div
          className="rounded-full border border-border"
          style={{ width: 64, height: 64 }}
        >
          <ShatterAvatar size={64} src={siteConfig.avatar} />
        </div>
        <div className="flex flex-col gap-2">
          <h2 className="font-display text-xl tracking-tight">
            {siteConfig.nickname}
          </h2>
          <ChillButton />
        </div>
      </div>

      {/* Personal Info */}
      <div className="v2-panel space-y-3">
        <SectionHeading>// PERSONAL_INFO</SectionHeading>
        <ul className="space-y-3 text-sm">
          <li className="flex items-baseline gap-2 leading-relaxed text-muted-foreground">
            <AtSign className="h-3.5 w-3.5 shrink-0 self-center text-muted-foreground" />
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              NAME
            </span>
            <span className="text-foreground">{siteConfig.realName}</span>
          </li>
          <li className="flex items-start gap-2 leading-relaxed text-muted-foreground">
            <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="whitespace-pre-line text-foreground">
              {siteConfig.email}
            </span>
          </li>
          <li className="flex items-start gap-2 leading-relaxed text-muted-foreground">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="text-foreground">{siteConfig.location}</span>
          </li>
          <li className="flex items-start gap-2 leading-relaxed text-muted-foreground">
            <GraduationCap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="text-foreground">{siteConfig.education}</span>
          </li>
        </ul>
      </div>

      {/* Social buttons: GitHub (full row) / Bilibili & Email (half row) */}
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          className="col-span-2 justify-center gap-2"
          asChild
        >
          <Link
            href={siteConfig.github}
            target="_blank"
            rel="noopener noreferrer"
            title="GitHub 主页"
          >
            <Github className="h-4 w-4 shrink-0" />
            GitHub 主页
          </Link>
        </Button>

        {siteConfig.bilibili && (
          <Button variant="outline" className="justify-center gap-2" asChild>
            <Link
              href={siteConfig.bilibili}
              target="_blank"
              rel="noopener noreferrer"
              title="Bilibili 主页"
            >
              <BilibiliIcon className="shrink-0" />
              Bilibili
            </Link>
          </Button>
        )}

        <Button
          type="button"
          variant="outline"
          className="justify-center gap-2"
          onClick={copyEmail}
          title="复制邮箱"
        >
          <Mail className="h-4 w-4 shrink-0" />
          邮箱
        </Button>

        <Button variant="outline" className="justify-center gap-2" asChild>
          {/* RSS 是 XML 资源，不是页面：用原生 <a>，避免 Next 把它当页面预取
              （曾实测预取一次就拉 220KB 的 /feed.xml?_rsc=…） */}
          <a
            href="/feed.xml"
            target="_blank"
            rel="noopener noreferrer"
            title="RSS 订阅博客"
          >
            <Rss className="h-4 w-4 shrink-0" />
            RSS
          </a>
        </Button>

        {/* 快报：glance-of-tech 服务的临时入口（内部页，不新开标签） */}
        <Button variant="outline" className="justify-center gap-2" asChild>
          <Link href="/digest" title="科技资讯快报">
            <Newspaper className="h-4 w-4 shrink-0" />
            快报
          </Link>
        </Button>

        {/* 开往（友链接力）：必须放在折叠面板之外，保证「开站即可见」。
            放在这个 grid 内部（而非 aside 的 flex 子项），才能和上面的社交
            按钮共用 gap-2 的间距——否则会吃到 aside 的 gap-6，显得比别的
            按钮松一截。展开时跨两列，与「GitHub 主页」同宽。 */}
        <Button
          variant="outline"
          className="col-span-2 justify-center gap-2"
          asChild
        >
          <a
            href={TRAVELLINGS_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="本博客已加入 开往 Travelling 个人博客互助项目；点击后可随机抵达下一个个人博客"
          >
            <TrainFront className="h-4 w-4 shrink-0" />
            开往下一站 Travelling
          </a>
        </Button>
      </div>

      {/* Tools & Friends */}
      <div className="v2-panel space-y-3">
        <SectionHeading>// LINKS</SectionHeading>
        <div className="space-y-3">
          <div>
            <p className="mb-2 font-mono text-xs text-muted-foreground">
              TOOLS - 实用网站
            </p>
            <CollapsibleLinkList links={siteConfig.links.tools} />
          </div>
          <Separator />
          <div>
            <div className="mb-2 flex items-center justify-between gap-1 text-xs">
              <p className="font-mono text-muted-foreground">
                FRIENDS - 友情链接
              </p>
            </div>
            <MaxRowsLinkList
              links={friends}
              maxRows={2}
              moreHref="/about#friends"
            />
          </div>
        </div>
      </div>

      <div className="flex-1" />

      {/* Danmaku */}
      <div className="v2-panel shrink-0 space-y-3">
        <SectionHeading>// DANMAKU</SectionHeading>
        <div className="h-24 overflow-hidden rounded-md border border-border bg-background/50 px-3 py-2">
          <DanmakuList danmaku={danmaku} />
        </div>
        <DanmakuForm />
      </div>
    </aside>
  )
}
