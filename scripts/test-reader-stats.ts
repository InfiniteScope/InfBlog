// node --import tsx scripts/test-reader-stats.ts · 只写独立临时库。
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { createRequire } from "node:module"
import { test } from "node:test"

test("阅读来源、跨月并发、按会话重试和统计权限", async () => {
  const dir = mkdtempSync(resolve("prisma", "view-test-"))
  const file = resolve(dir, "test.db")
  // This test uses the Node 22+ built-in. The site still targets Node 20 types.
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite")
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE post_stats(
    id INTEGER PRIMARY KEY, type TEXT NOT NULL, slug TEXT NOT NULL,
    monthKey TEXT NOT NULL DEFAULT '', totalViews INTEGER NOT NULL DEFAULT 0,
    monthViews INTEGER NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0,
    favorites INTEGER NOT NULL DEFAULT 0, UNIQUE(type, slug))`)
  db.exec(
    readFileSync(
      "prisma/migrations/20261230102648_add_reader_view_sources/migration.sql",
      "utf8"
    )
  )
  const key = randomBytes(32).toString("hex")
  process.env.DATABASE_URL = "file:./" + dir.split(/[\\/]/).at(-1) + "/test.db"
  process.env.INFBLOG_READER_VIEW_KEY_FILE = resolve(dir, "key")
  writeFileSync(process.env.INFBLOG_READER_VIEW_KEY_FILE, key, { mode: 0o600 })
  const { prisma } = await import("../lib/prisma")
  try {
    const { POST } = await import("../app/api/terminal/view/route")
    const { getPostSlugs } = await import("../lib/mdx")
    const { currentMonthKey, trackPostView } = await import("../lib/post-stats")
    const slug = (await getPostSlugs())[0]
    assert.ok(slug)
    assert.equal(currentMonthKey(new Date("2026-12-31T16:00:01Z")), "2027-01")
    db.prepare(
      "INSERT INTO post_stats(type, slug, monthKey, totalViews, monthViews, sshViews, sshMonthViews, likes) VALUES ('post', ?, '1999-01', 15, 11, 2, 2, 5)"
    ).run(slug)
    const send = async (
      source: string,
      eventId = randomBytes(16).toString("hex"),
      secret = "",
      name = slug
    ) => {
      const body = JSON.stringify({
        folder: "posts",
        slug: name,
        source,
        eventId,
      })
      return (
        await POST(
          new Request("http://localhost/api/terminal/view", {
            method: "POST",
            body,
            headers: {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(body)),
              ...(secret ? { "X-InfBlog-Reader": secret } : {}),
            },
          })
        )
      ).status
    }
    assert.equal(await send("ssh"), 403)
    assert.equal(await send("ssh", undefined, "0".repeat(64)), 403)
    assert.equal(await send("web"), 400)
    assert.equal(
      await send(
        "native",
        undefined,
        "",
        "not-found-" + randomBytes(10).toString("hex")
      ),
      404
    )
    const shared = randomBytes(16).toString("hex")
    const codes = await Promise.all(
      [shared, shared, shared, undefined, undefined].map((token) =>
        send("ssh", token, key)
      )
    )
    assert.deepEqual(codes.sort(), [202, 202, 204, 204, 204])
    for (const origin of ["native", "terminal"]) {
      assert.equal(await send(origin), 204)
      assert.equal(await send(origin), 202)
    }
    await trackPostView(slug)
    await trackPostView(slug, "doc", "native")
    const post = db.prepare("SELECT * FROM post_stats WHERE type='post'").get()!
    assert.equal(post.totalViews, 21)
    assert.equal(post.monthViews, 6)
    assert.equal(post.sshViews, 5)
    assert.equal(post.sshMonthViews, 3)
    assert.equal(post.terminalMonthViews, 1)
    assert.equal(post.nativeMonthViews, 1)
    assert.equal(post.likes, 5)
    assert.equal(
      db.prepare("SELECT totalViews FROM post_stats WHERE type='doc'").get()!
        .totalViews,
      1
    )
  } finally {
    await prisma.$disconnect()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
