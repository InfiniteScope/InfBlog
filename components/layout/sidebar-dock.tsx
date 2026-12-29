"use client"

import Link from "next/link"
import * as Tooltip from "@radix-ui/react-tooltip"
import { Github, Newspaper, PanelLeftOpen, Rss, TrainFront } from "lucide-react"
import type { ReactElement, ReactNode } from "react"

import { ShatterAvatar } from "@/components/collectibles/shatter-avatar"
import { useSidebarCollapse } from "@/components/layout/sidebar-collapse-provider"
import { TRAVELLINGS_URL } from "@/components/layout/sidebar-shared"
import { siteConfig } from "@/lib/config"
import type { UiTheme } from "@/components/theme/ui-theme"
import styles from "./sidebar-dock.module.css"

// 只变换图标和底色。测量和点击都用固定的按钮，避免放大后反复触发相邻项。
function magnify(nav: HTMLElement, pointerY: number | null) {
  const items = Array.from(
    nav.querySelectorAll<HTMLElement>("[data-dock-item]")
  )
  const distances = items.map((item) => {
    if (pointerY === null) return 0
    const rect = item.getBoundingClientRect()
    return rect.top + rect.height / 2 - pointerY
  })
  items.forEach((item, index) => {
    const distance = distances[index]
    const t = Math.min(1, Math.abs(distance) / 112)
    const weight = pointerY === null ? 0 : (1 + Math.cos(t * Math.PI)) / 2
    item.style.setProperty("--lift", weight.toFixed(3))
    item.style.setProperty(
      "--spread",
      (distance * weight * 0.24).toFixed(2) + "px"
    )
  })
}

interface DockItemProps {
  label: string
  detail: string
  children: ReactElement
  variant?: "profile" | "train" | "expand"
}

export function DockItem({ label, detail, children, variant }: DockItemProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        asChild
        data-dock-item={variant === "profile" ? undefined : ""}
        data-kind={variant}
        aria-label={label}
        className={variant === "profile" ? styles.profile : styles.item}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={25}
          collisionPadding={12}
          className={styles.tip}
        >
          <span className={styles.label}>{label}</span>
          <span className={styles.detail}>{detail}</span>
          <Tooltip.Arrow className="fill-popover" width={12} height={6} />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

export function DockGitHub() {
  return (
    <DockItem
      label="GitHub 主页"
      detail={siteConfig.nickname + " · 个人开源项目"}
    >
      <a href={siteConfig.github} target="_blank" rel="noopener noreferrer">
        <Github aria-hidden />
      </a>
    </DockItem>
  )
}

export function DockDigest() {
  return (
    <DockItem label="科技快报" detail="阅读近期科技资讯">
      <Link href="/digest" prefetch={false}>
        <Newspaper aria-hidden />
      </Link>
    </DockItem>
  )
}

export function DockRss() {
  return (
    <DockItem label="RSS 订阅博客" detail="在阅读器中订阅本站文章">
      <a href="/feed.xml" target="_blank" rel="noopener noreferrer">
        <Rss aria-hidden />
      </a>
    </DockItem>
  )
}

export function DockTravelling() {
  return (
    <DockItem
      label="开往下一站 Travelling"
      detail="随机走访一个个人博客"
      variant="train"
    >
      <a href={TRAVELLINGS_URL} target="_blank" rel="noopener noreferrer">
        <TrainFront aria-hidden />
      </a>
    </DockItem>
  )
}

export function SidebarDock({
  edition,
  children,
}: {
  edition: UiTheme
  children: ReactNode
}) {
  const { toggle } = useSidebarCollapse()
  return (
    <aside data-sidebar={edition} aria-label="侧边栏" className={styles.rail}>
      <Tooltip.Provider
        delayDuration={90}
        skipDelayDuration={250}
        disableHoverableContent
      >
        <DockItem
          label={siteConfig.nickname}
          detail={
            siteConfig.realName + " · " + siteConfig.shortLocation + " · 关于我"
          }
          variant="profile"
        >
          <Link href="/about" prefetch={false}>
            <ShatterAvatar
              size={42}
              src={siteConfig.avatar}
              alt={siteConfig.nickname}
            />
          </Link>
        </DockItem>
        <nav
          aria-label="侧栏快捷入口"
          className="my-auto grid justify-items-center gap-2"
          onPointerMove={(event) => {
            if (event.pointerType === "mouse")
              magnify(event.currentTarget, event.clientY)
          }}
          onPointerLeave={(event) => magnify(event.currentTarget, null)}
          onFocus={(event) => {
            if (!event.target.matches(":focus-visible")) return
            const rect = event.target.getBoundingClientRect()
            magnify(event.currentTarget, rect.top + rect.height / 2)
          }}
          onBlur={(event) => magnify(event.currentTarget, null)}
        >
          {children}
          <div aria-hidden className="my-1 h-px w-6 bg-border" />
          <DockItem
            label="展开侧边栏"
            detail="个人资料、实用网站和弹幕"
            variant="expand"
          >
            <button
              type="button"
              data-sidebar-toggle=""
              onClick={toggle}
              aria-expanded={false}
            >
              <PanelLeftOpen aria-hidden />
            </button>
          </DockItem>
        </nav>
      </Tooltip.Provider>
    </aside>
  )
}
