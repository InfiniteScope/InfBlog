// 离线回归测试：pnpm exec tsx scripts/test-friend-feed-sync.ts
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  mkdtempSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { basename, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import type { loadFriendFeed } from "../lib/friend-feed-source"

const url = "https://blog.example/"
const feed = {
  feedUrl: url + "feed",
  etag: '"v1"',
  lastModified: null,
  notModified: false,
}
const item = (n: number) => ({
  key: String(n),
  title: `第 ${n} 篇`,
  url: url + n,
  publishedAt: new Date(Date.UTC(2026, 0, n)),
})

test("在独立 SQLite 库中同步友链", async (t) => {
  const dir = mkdtempSync(
    fileURLToPath(new URL("../.test-feeds-", import.meta.url))
  )
  const db = join(dir, "test.db")
  writeFileSync(db, "", { flag: "wx" })
  const original = process.env.DATABASE_URL
  process.env.DATABASE_URL = `file:../${basename(dir)}/test.db`
  // 在加载 Prisma 单例之前指定临时库，CLI 与应用使用相同地址。
  const { prisma } = await import("../lib/prisma")
  t.after(async () => {
    await prisma.$disconnect()
    if (original === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = original
    unlinkSync(db)
    rmdirSync(dir)
  })
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8",
    }
  )
  const [main] = await prisma.$queryRaw<
    Array<{ file: string }>
  >`PRAGMA database_list`
  assert.equal(realpathSync(main.file), realpathSync(db))

  const { syncFriendEntries, resetFeedState } =
    await import("../lib/friend-feed-sync")
  const { id } = await prisma.friendLink.create({ data: { name: "友邻", url } })
  const where = { id }
  const read = () =>
    prisma.friendLink.findUniqueOrThrow({
      where,
      include: { entries: { orderBy: { publishedAt: "desc" } } },
    })
  const refresh = (load: typeof loadFriendFeed) =>
    syncFriendEntries(id, { force: true, load })

  await t.test(
    "首次发现、同一 GUID 改题、换 GUID 后按原文地址去重",
    async () => {
      await refresh(async () => ({ ...feed, items: [item(1), item(2)] }))
      const first = await read()
      assert.equal(first.discoveredFeedUrl, feed.feedUrl)
      assert.equal(first.entries.length, 2)
      await refresh(async () => ({
        ...feed,
        items: [{ ...item(2), title: "修订" }],
      }))
      assert.equal((await read()).entries[0].title, "修订")
      await refresh(async () => ({
        ...feed,
        items: [{ ...item(2), key: "new" }],
      }))
      assert.deepEqual(
        (await read()).entries.map((entry) => entry.key),
        ["new", "1"]
      )
    }
  )

  await t.test("限频、条件请求与同步失败均保留文章缓存", async () => {
    const before = await read()
    let calls = 0
    await syncFriendEntries(id, {
      load: async () => {
        calls++
        throw new Error()
      },
    })
    assert.equal(calls, 0)
    const cached = await refresh(async (source) => {
      assert.equal(source.feedUrl, feed.feedUrl)
      assert.equal(source.etag, feed.etag)
      return { ...feed, notModified: true, items: [] }
    })
    assert.equal(cached.ok, true)
    assert.deepEqual((await read()).entries, before.entries)
    const failed = await refresh(async () => {
      throw new Error("private diagnostics")
    })
    assert.equal(failed.ok, false)
    const after = await read()
    assert.ok(after.feedError)
    assert.doesNotMatch(after.feedError, /private diagnostics/)
    assert.deepEqual(after.entries, before.entries)
  })

  await t.test(
    "并发同步时只接受较新任务的回写，每站最多保留最新 30 篇",
    async () => {
      const stale = await refresh(async () => {
        await refresh(async () => ({
          ...feed,
          items: Array.from({ length: 35 }, (_, i) => item(i + 3)),
        }))
        return { ...feed, items: [item(99)] }
      })
      assert.equal(stale.ok, false)
      const current = await read()
      assert.equal(current.feedError, null)
      assert.deepEqual(
        current.entries.map((entry) => entry.key),
        Array.from({ length: 30 }, (_, i) => String(37 - i))
      )
    }
  )

  await t.test("停用保留缓存，更换来源后旧的在途请求不能恢复缓存", async () => {
    await prisma.friendLink.update({ where, data: { feedEnabled: false } })
    let called = false
    await refresh(async () => {
      called = true
      return { ...feed, items: [] }
    })
    assert.equal(called, false)
    assert.equal((await read()).entries.length, 30)
    await prisma.friendLink.update({ where, data: { feedEnabled: true } })
    const replacement = url + "atom.xml"
    await refresh(async () => {
      await prisma.friendLink.update({
        where,
        data: { ...resetFeedState, feedUrl: replacement },
      })
      return { ...feed, items: [item(1)] }
    })
    const reset = await read()
    assert.equal(reset.feedUrl, replacement)
    assert.equal(reset.feedEtag, null)
    assert.equal(reset.feedCheckedAt, null)
    assert.deepEqual(reset.entries, [])
  })

  const { extractFriendProfile, syncFriendProfile } =
    await import("../lib/friend-profile-sync")
  const meta = '<meta name="description" content="博客简介">'
  const html = `${meta}
    <link rel="icon" href="/icon.png">
    <img class="link-avatar-img" src="/neighbor.png">
    <p class="sidebar-bio">这里是博主的签名</p>
    <img class="hero-avatar" src="/author.png">`

  await t.test("优先提取博主签名和头像，跳过其他友链的图片", () => {
    const profile = extractFriendProfile(html, url)
    assert.equal(profile.bio, "这里是博主的签名")
    assert.equal(profile.avatars[0], url + "author.png")
    assert.ok(!profile.avatars.includes(url + "neighbor.png"))
    assert.equal(extractFriendProfile(meta, url).bio, "博客简介")
    const templated = extractFriendProfile(
      `<template><p class="nav__desc">第一句。第二句。</p>
        <img alt="站点头像" src="/author.png"></template>
        <meta property="og:image:width" content="1200">
        <meta property="og:image:height" content="630">
        <meta property="og:image" content="/banner.png">`,
      url
    )
    assert.equal(templated.bio, "第一句。")
    assert.deepEqual(templated.avatars, [url + "author.png"])
  })

  await t.test("停用 RSS 后仍更新资料，失败保留缓存，手填优先", async () => {
    await prisma.friendLink.update({ where, data: { feedEnabled: false } })
    const png = await sharp({
      create: { width: 96, height: 56, channels: 3, background: "#376451" },
    })
      .png()
      .toBuffer()
    const fetched: string[] = []
    const options = {
      force: true,
      homepage: async () => ({ html, url }),
      image: async (src: string) => {
        fetched.push(src)
        return png
      },
    }
    const { prepareFriendAvatar } = await import("../lib/friend-profile-sync")
    const manual = await prepareFriendAvatar(
      url + "manual.png",
      async () => png
    )
    assert.equal((await sharp(manual.avatarData).metadata()).format, "webp")
    await assert.rejects(
      prepareFriendAvatar(url + "invalid.jpg", async () =>
        Buffer.from("<html>")
      ),
      /不支持的头像格式/
    )
    const result = await syncFriendProfile(id, options)
    assert.equal(result.ok, true, result.message)
    assert.equal(fetched[0], url + "author.png")
    const saved = await read()
    assert.equal(saved.feedEnabled, false)
    assert.equal(saved.profileBio, "这里是博主的签名")
    assert.ok(saved.avatarHash)
    assert.ok(saved.avatarData)
    assert.equal((await sharp(saved.avatarData).metadata()).format, "webp")

    const offline = async () => {
      throw new Error("offline")
    }
    await syncFriendProfile(id, {
      force: true,
      homepage: offline,
      image: offline,
    })
    const after = await read()
    assert.equal(after.profileBio, saved.profileBio)
    assert.equal(after.avatarHash, saved.avatarHash)
    assert.deepEqual(after.avatarData, saved.avatarData)

    const avatarUrl = url + "manual.png"
    const note = "站长手填介绍"
    await prisma.friendLink.update({ where, data: { avatarUrl, note } })
    fetched.length = 0
    await syncFriendProfile(id, options)
    assert.equal(fetched[0], avatarUrl)
    assert.equal((await read()).note, note)
  })
})
