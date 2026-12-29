"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"

import { isFriendWebUrl } from "@/lib/friend-feed-source"
import { resetFeedState, syncFriendFeed } from "@/lib/friend-feed-sync"
import {
  prepareFriendAvatar,
  syncFriendProfile,
} from "@/lib/friend-profile-sync"
import { prisma } from "@/lib/prisma"
import { isFriendLinkOwner } from "./access"

/**
 * 友链管理（仅站长）。
 *
 * 为什么放在数据库而不是 lib/config.ts：后台要能在线增删改，
 * 而 config 是构建期常量，改一次就得重新 build + 部署。
 */
export type FriendActionResult =
  { ok: true; message?: string } | { ok: false; message: string }

const MAX_LINKS = 50
const friendSchema = z.object({
  name: z.string().trim().min(1, "名称不能为空").max(30, "名称最长 30 个字"),
  url: z
    .string()
    .trim()
    .max(300, "链接过长")
    .refine(isFriendWebUrl, "请填写公开的 HTTP 或 HTTPS 站点地址"),
  note: z
    .string()
    .trim()
    .max(60, "介绍最长 60 个字")
    .transform((s) => s || null),
  avatarUrl: z
    .string()
    .trim()
    .max(2048, "头像地址过长")
    .refine(
      (s) => !s || isFriendWebUrl(s),
      "头像地址需为公开的 HTTP 或 HTTPS 地址"
    )
    .transform((s) => s || null),
  topics: z
    .string()
    .trim()
    .max(40, "主题最长 40 个字")
    .transform((s) => s || null),
  feedEnabled: z.boolean(),
  feedUrl: z
    .string()
    .trim()
    .max(2048, "订阅地址过长")
    .refine(
      (s) => !s || isFriendWebUrl(s),
      "订阅地址需为公开的 HTTP 或 HTTPS 地址"
    )
    .transform((s) => s || null),
})

export type FriendInput = z.input<typeof friendSchema>

const invalidAvatar = {
  ok: false,
  message: "无法获取或识别头像，未保存修改。请检查图片地址或留空自动获取。",
} as const

function revalidateFriends() {
  // 侧边栏使用根布局，关于页与聚合页也会读取友链资料。
  revalidatePath("/", "layout")
  revalidatePath("/about")
  revalidatePath("/friends")
  revalidatePath("/friends/feed.xml")
  revalidatePath("/admin/friends")
}

export async function createFriendLink(
  input: FriendInput
): Promise<FriendActionResult> {
  if (!(await isFriendLinkOwner()))
    return { ok: false, message: "只有站长可以管理友链" }

  const checked = friendSchema.safeParse(input)
  if (!checked.success)
    return { ok: false, message: checked.error.issues[0].message }

  const count = await prisma.friendLink.count()
  if (count >= MAX_LINKS) {
    return { ok: false, message: `最多只能有 ${MAX_LINKS} 条友链` }
  }

  const last = await prisma.friendLink.findFirst({
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  })

  const avatar = checked.data.avatarUrl
    ? await prepareFriendAvatar(checked.data.avatarUrl).catch(() => null)
    : {}
  if (!avatar) return invalidAvatar
  await prisma.friendLink.create({
    data: {
      ...checked.data,
      ...avatar,
      sortOrder: (last?.sortOrder ?? -1) + 1,
    },
    select: { id: true },
  })
  revalidateFriends()
  return { ok: true }
}

export async function updateFriendLink(
  id: number,
  input: FriendInput
): Promise<FriendActionResult> {
  if (!(await isFriendLinkOwner()))
    return { ok: false, message: "只有站长可以管理友链" }
  if (!Number.isSafeInteger(id) || id <= 0) {
    return { ok: false, message: "参数不合法" }
  }

  const checked = friendSchema.safeParse(input)
  if (!checked.success)
    return { ok: false, message: checked.error.issues[0].message }

  const existing = await prisma.friendLink.findUnique({
    where: { id },
    select: { url: true, feedUrl: true, avatarUrl: true, avatarHash: true },
  })
  if (!existing) return { ok: false, message: "这条友链不存在（可能已被删除）" }

  // 订阅与站点资料各自失效。仅暂停订阅时保留已收录的文章和资料。
  const siteChanged = existing.url !== checked.data.url
  const feedChanged = siteChanged || existing.feedUrl !== checked.data.feedUrl
  const avatarChanged =
    siteChanged ||
    existing.avatarUrl !== checked.data.avatarUrl ||
    (!!checked.data.avatarUrl && !existing.avatarHash)
  const avatar =
    avatarChanged && checked.data.avatarUrl
      ? await prepareFriendAvatar(checked.data.avatarUrl).catch(() => null)
      : { avatarData: null, avatarHash: null }
  if (!avatar) return invalidAvatar
  await prisma.friendLink.update({
    // 同一条友链的另一次保存若已更换地址，不能再沿用本次的缓存判断。
    where: { id, ...existing },
    data: {
      ...checked.data,
      ...(feedChanged ? resetFeedState : {}),
      ...(avatarChanged ? { ...avatar, profileCheckedAt: null } : {}),
      ...(siteChanged ? { profileBio: null } : {}),
    },
    select: { id: true },
  })
  revalidateFriends()
  return { ok: true }
}

export async function syncFriendLink(id: number): Promise<FriendActionResult> {
  if (!(await isFriendLinkOwner()))
    return { ok: false, message: "只有站长可以管理友链" }
  if (!Number.isSafeInteger(id) || id <= 0)
    return { ok: false, message: "参数不合法" }

  const friend = await prisma.friendLink.findUnique({
    where: { id },
    select: { feedEnabled: true },
  })
  if (!friend) return { ok: false, message: "这条友链不存在（可能已被删除）" }

  const result = friend.feedEnabled
    ? await syncFriendFeed(id, { force: true })
    : await syncFriendProfile(id, { force: true })
  // 即使订阅失败，资料也可能已更新。
  revalidatePath("/admin/friends")
  revalidatePath("/friends")
  if (!result.ok) return { ok: false, message: result.message }
  if (friend.feedEnabled) revalidatePath("/friends/feed.xml")
  return { ok: true, message: result.message }
}

export async function deleteFriendLink(
  id: number
): Promise<FriendActionResult> {
  if (!(await isFriendLinkOwner()))
    return { ok: false, message: "只有站长可以管理友链" }
  if (!Number.isSafeInteger(id) || id <= 0)
    return { ok: false, message: "参数不合法" }

  const existing = await prisma.friendLink.findUnique({
    where: { id },
    select: { id: true },
  })
  if (!existing) return { ok: false, message: "这条友链不存在（可能已被删除）" }

  await prisma.friendLink.delete({ where: { id }, select: { id: true } })
  revalidateFriends()
  return { ok: true }
}

/**
 * 上移/下移：按当前顺序整体重排 sortOrder，
 * 避免历史数据里 sortOrder 重复导致“换了位置但看起来没动”。
 */
export async function moveFriendLink(
  id: number,
  direction: "up" | "down"
): Promise<FriendActionResult> {
  if (!(await isFriendLinkOwner()))
    return { ok: false, message: "只有站长可以管理友链" }
  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    (direction !== "up" && direction !== "down")
  ) {
    return { ok: false, message: "参数不合法" }
  }

  const all = await prisma.friendLink.findMany({
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { id: true },
  })
  const index = all.findIndex((item) => item.id === id)
  const target = direction === "up" ? index - 1 : index + 1
  if (index < 0 || target < 0 || target >= all.length) return { ok: true }

  const ids = all.map((item) => item.id)
  const swapped = [...ids]
  swapped[index] = ids[target]
  swapped[target] = ids[index]

  await prisma.$transaction(
    swapped.map((linkId, position) =>
      prisma.friendLink.update({
        where: { id: linkId },
        data: { sortOrder: position },
        select: { id: true },
      })
    )
  )
  revalidateFriends()
  return { ok: true }
}
