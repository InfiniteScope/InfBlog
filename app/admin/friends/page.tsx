import Link from "next/link"
import { notFound } from "next/navigation"

import { FriendLinksManager } from "@/components/admin/friend-links-manager"
import { prisma } from "@/lib/prisma"
import { isFriendLinkOwner } from "./access"

export const metadata = {
  title: "友链管理 | InfBlog",
}

export default async function AdminFriendsPage() {
  if (!(await isFriendLinkOwner())) notFound()

  // 同步诊断信息仅供站长查看，不进入前台友链查询。
  const friends = await prisma.friendLink.findMany({
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      url: true,
      note: true,
      topics: true,
      avatarUrl: true,
      avatarHash: true,
      profileBio: true,
      profileCheckedAt: true,
      feedEnabled: true,
      feedUrl: true,
      discoveredFeedUrl: true,
      feedCheckedAt: true,
      feedSyncedAt: true,
      feedError: true,
      _count: { select: { entries: true } },
    },
  })

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl tracking-tight">友链管理</h2>
        <Link href="/friends" className="text-sm underline underline-offset-4">
          查看友链页
        </Link>
        <p className="w-full text-sm text-muted-foreground">
          可直接填写资料，或粘贴后核对。手填头像和介绍优先显示，留空则自动获取。
          点击「立即同步」可刷新资料及已启用的订阅。
        </p>
      </div>

      <FriendLinksManager initial={friends} />
    </div>
  )
}
