import { createHash } from "node:crypto"
import { parse, type DefaultTreeAdapterMap } from "parse5"
import sharp from "sharp"

import {
  isFriendWebUrl,
  loadFriendHomepage,
  loadFriendImage,
  nodesIn,
} from "./friend-feed-source"
import { prisma } from "./prisma"

export const PROFILE_INTERVAL = 24 * 60 * 60_000

function sentence(value: string) {
  const text = value.replace(/\s+/g, " ").trim()
  const line = text.match(/^.*?[。！？!?](?=\s|[^\x00-\x7f]|$)/u)?.[0] ?? text
  const chars = Array.from(line)
  return chars.length > 80 ? chars.slice(0, 79).join("") + "…" : line
}

function elementText(element: DefaultTreeAdapterMap["element"]) {
  let text = ""
  for (const node of nodesIn(element)) {
    if ("value" in node) text += node.value
    if (text.length >= 512) break
  }
  return text
}

// 仅识别站点或作者的资料。访客头像、友链卡片、文章配图都不作为站点头像。
export function extractFriendProfile(html: string, base: string) {
  let description = ""
  let signature = ""
  let socialImage: string | undefined
  let width = 0
  let height = 0
  const images = new Map<string, number>()
  function candidate(href: string | undefined, score: number) {
    if (!href || href.length > 2048) return
    try {
      const url = new URL(href, base)
      if (!isFriendWebUrl(url.href) || /\.(?:svg|ico)$/i.test(url.pathname))
        return
      images.set(url.href, Math.max(images.get(url.href) ?? 0, score))
    } catch {
      /* 不规则的相对地址 */
    }
  }

  // Astro 等框架会将侧栏作者资料放在 template 中，仅读取标记，不执行友站脚本。
  for (const node of nodesIn(parse(html.slice(0, 256 * 1024)), true)) {
    if (!("tagName" in node)) continue
    const attrs = Object.fromEntries(
      node.attrs.map(({ name, value }) => [name, value])
    )
    const label = [attrs.class, attrs.id].join(" ").toLowerCase()
    if (node.tagName === "base" && attrs.href) {
      try {
        base = new URL(attrs.href, base).href
      } catch {
        /* 沿用站点地址 */
      }
    } else if (node.tagName === "meta") {
      const key = (attrs.name || attrs.property || "").toLowerCase()
      const content = attrs.content?.trim()
      if (!content) continue
      if (
        key === "description" ||
        (!description && /^(og|twitter):description$/.test(key))
      )
        description = content
      if (key === "og:image" || (!socialImage && key === "twitter:image"))
        socialImage = content
      if (key === "og:image:width") width = Number(content)
      if (key === "og:image:height") height = Number(content)
    } else if (node.tagName === "link") {
      const rel = attrs.rel?.toLowerCase().split(/\s+/)
      if (rel?.includes("apple-touch-icon")) candidate(attrs.href, 75)
      else if (rel?.includes("icon")) candidate(attrs.href, 20)
    } else if (node.tagName === "img") {
      const src = attrs["data-src"] || attrs.src
      if (
        !src ||
        /friend|link[-_]|comment|visitor|gravatar-list|ncm-user/i.test(
          label + " " + src
        )
      )
        continue
      const parent = node.parentNode
      const context = [
        parent,
        parent && "parentNode" in parent ? parent.parentNode : null,
      ]
        .map((p) =>
          p && "attrs" in p
            ? p.attrs
                .filter((a) => a.name === "class" || a.name === "id")
                .map((a) => a.value)
                .join(" ")
            : ""
        )
        .join(" ")
      if (/friend|blogroll|comments?|link[-_]card/i.test(context)) continue
      if (
        /avatar|头像|頭像|portrait|profile[-_]?(photo|picture)/i.test(
          label + " " + (attrs.alt ?? "")
        )
      )
        candidate(src, 100)
      else if (/avatar|portrait/i.test(src)) candidate(src, 85)
    } else if (
      !signature &&
      ["p", "span", "div"].includes(node.tagName) &&
      /(?:^|\s)(?:(?:sidebar|author|profile|site|nav|hero)[-_]+(?:bio|signature|desc|description)|bio|signature)(?:\s|$)/.test(
        label
      )
    ) {
      const content = elementText(node).trim()
      if (content.length >= 2 && content.length <= 160) signature = content
    }
  }
  if (socialImage && (!width || !height || Math.abs(width / height - 1) < 0.2))
    candidate(socialImage, /avatar|portrait/i.test(socialImage) ? 90 : 30)
  const avatars = [...images.keys()]
    .sort((a, b) => images.get(b)! - images.get(a)!)
    .slice(0, 3)
  const portraits = new Set(avatars.filter((url) => images.get(url)! >= 80))
  return { bio: sentence(signature || description) || null, avatars, portraits }
}

async function avatarFrom(bytes: Buffer, explicit: boolean) {
  // 在交给图片解码器前排除 SVG、HTML 等，输出只保留重新编码的静态像素。
  const magic = bytes.toString("hex", 0, 12)
  if (
    !/^(?:89504e470d0a1a0a|ffd8ff|47494638|52494646.{8}57454250|.{8}6674797061766966)/.test(
      magic
    )
  )
    throw new Error("不支持的头像格式")
  const image = sharp(bytes, { limitInputPixels: 16_000_000, pages: 1 })
  const { width, height } = await image.metadata()
  // 博主标明的头像可以是横图，按网页头像同样的方式居中裁剪。
  // 仅凭分享图推断时只接受接近方形的资源，避免误用文章封面。
  const maxRatio = explicit ? 3 : 1.25
  if (
    width < 16 ||
    height < 16 ||
    width > height * maxRatio ||
    height > width * maxRatio
  )
    throw new Error("图片非头像比例")
  const data = await image
    .rotate()
    .resize(128, 128, { fit: "cover", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer()
  return {
    avatarData: new Uint8Array(data),
    avatarHash: createHash("sha256").update(data).digest("hex").slice(0, 20),
  }
}

type ProfileOptions = {
  force?: boolean
  homepage?: typeof loadFriendHomepage
  image?: typeof loadFriendImage
}

// 先验证新头像再写数据库，避免错误地址清掉原先可用的头像。
export async function prepareFriendAvatar(
  url: string,
  image = loadFriendImage
) {
  return avatarFrom(await image(url, AbortSignal.timeout(14_000)), true)
}

export async function syncFriendProfile(
  id: number,
  {
    force,
    homepage = loadFriendHomepage,
    image = loadFriendImage,
  }: ProfileOptions = {}
) {
  const site = await prisma.friendLink.findUnique({
    where: { id },
    select: { url: true, avatarUrl: true, profileCheckedAt: true, note: true },
  })
  if (!site) return { ok: false, message: "友链不存在" }
  const last = site.profileCheckedAt?.getTime() ?? 0
  if (!force && Date.now() - last < PROFILE_INTERVAL)
    return { ok: true, message: "" }
  const checked = new Date(Math.max(last + 1, Date.now()))
  const source = { id, url: site.url, avatarUrl: site.avatarUrl }
  const claim = await prisma.friendLink.updateMany({
    where: { ...source, profileCheckedAt: site.profileCheckedAt },
    data: { profileCheckedAt: checked },
  })
  const stale = { ok: false, message: "友链资料已变更" }
  if (!claim.count) return stale

  let profile: ReturnType<typeof extractFriendProfile> = {
    bio: null,
    avatars: [],
    portraits: new Set(),
  }
  if (!site.avatarUrl || !site.note) {
    try {
      const page = await homepage(site.url)
      profile = extractFriendProfile(page.html, page.url)
    } catch {
      /* 仍可刷新手填头像 */
    }
  }
  const signal = AbortSignal.timeout(14_000)
  let avatar: Awaited<ReturnType<typeof avatarFrom>> | undefined
  for (const url of site.avatarUrl ? [site.avatarUrl] : profile.avatars) {
    if (signal.aborted) break
    try {
      avatar = await avatarFrom(
        await image(url, signal),
        !!site.avatarUrl || profile.portraits.has(url)
      )
      break
    } catch {
      /* 首选头像不可用时尝试下一个本站图标 */
    }
  }
  // 单项缺失或下载失败时保留上次可用数据，不能清空手填资料。
  if (!avatar && !profile.bio)
    return { ok: false, message: "未获取到新资料，已保留原有资料" }
  const result = await prisma.friendLink.updateMany({
    where: { ...source, profileCheckedAt: checked },
    data: { ...avatar, profileBio: profile.bio ?? undefined },
  })
  if (!result.count) return stale
  if (!avatar) return { ok: true, message: "已更新简介，未获取到新头像" }
  return { ok: true, message: "已同步站点资料" }
}
