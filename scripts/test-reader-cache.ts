import assert from "node:assert/strict"
import { test } from "node:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import sharp from "sharp"
import { preparePictures, imageSources } from "../lib/prepare-pictures"
import { selectReading, permittedPage } from "../lib/prepare-reading"
import {
  readStory,
  pictureInput,
  pictureFile,
  webpFile,
  bareLosslessWebp,
  readingFile,
  writeCache,
  pixels,
  sizes,
  hour,
} from "../lib/reader-cache"
import { GET } from "../app/api/terminal/image/route"

test("only published image nodes, not code or private notes", () => {
  assert.deepEqual(
    imageSources(
      "![图](/uploads/ok.png)\n\n`![](/uploads/in-code.png)`\n\n<!-- ![](/uploads/hidden.png) -->\n\n![ref][a]\n\n[a]: /uploads/diagram.png\n\n![](https://other.example/p.png)"
    ),
    ["/uploads/ok.png", "/uploads/diagram.png"]
  )
})
test("external sources are records, not arbitrary URLs", () => {
  const site = { url: "https://first.example/", feedUrl: null }
  for (const u of [
    "https://other.example/path",
    "http://first.example/path",
    "https://first.example:444/url",
    "https://first.example/slug?key=x",
    "https://name@first.example/path",
  ])
    assert.equal(permittedPage(site, u), false)
  assert.equal(permittedPage(site, "https://first.example/path"), true)
  const a = selectReading(
    { kind: "article", content: "来自订阅" },
    null,
    "摘要",
    1
  )
  assert.equal(a.kind, "article")
  assert.equal(selectReading(undefined, null, "摘要", 1).kind, "summary")
  assert.equal(selectReading(undefined, null, "", 1).kind, "unavailable")
})
test("offline preparation, exact endpoint contract, stale cache and isolation", async () => {
  const home = process.cwd()
  const d = await fs.mkdtemp(path.join(os.tmpdir(), "infblog-test-public-"))
  process.chdir(d)
  try {
    for (const dir of [
      "content/posts",
      "content/docs",
      "content/updates",
      "public/uploads",
    ])
      await fs.mkdir(dir, { recursive: true })
    const src = "/uploads/a.png",
      file = "public" + src
    const art = await sharp({
      create: { width: 2280, height: 1296, channels: 4, background: "teal" },
    })
      .png()
      .withMetadata()
      .toBuffer()
    await fs.writeFile(file, art)
    await fs.writeFile("public/uploads/b.png", art)
    await fs.writeFile(
      "content/posts/sample.mdx",
      "---\ntitle: hello\n---\n![art](" + src + ")"
    )
    function get(
      name = src,
      size = 1024,
      headers?: Record<string, string>,
      auto = false
    ) {
      return GET(
        new Request(
          "http://localhost/api/terminal/image?" +
            new URLSearchParams({
              src: name,
              size: String(size),
              ...(auto ? { format: "auto" } : {}),
            }),
          { headers }
        )
      )
    }
    assert.equal((await get()).status, 404)
    const first = await preparePictures()
    assert.equal(first.created, 3)
    assert.equal(first.webpCreated, 3)
    const second = await preparePictures()
    assert.equal(second.reused, 3)
    assert.equal(second.webpReused, 3)
    assert.equal(second.webpCreated, 0)
    const stamp = (await pictureInput(src))!.stamp
    const accept = "image/webp, image/png"
    const fetchWebp = (n: number, headers: Record<string, string> = {}) =>
      get(src, n, { accept, ...headers }, true)
    assert.equal(
      (await get(src, 1024, { accept })).headers.get("Content-Type"),
      "image/png"
    )
    for (const value of [
      "*/*",
      "image/*",
      "image/webp;q=0, */*",
      "image/webp; q=0.000, image/png",
    ]) {
      const fallback = await fetchWebp(1024, { accept: value })
      assert.equal(fallback.headers.get("Content-Type"), "image/png")
      assert.equal(fallback.headers.get("vary"), "Accept")
    }
    for (const n of sizes) {
      const r = await get(src, n)
      assert.equal(r.status, 200)
      assert.equal(r.headers.get("X-InfBlog-Resized"), "1")
      const baseline = Buffer.from(await r.arrayBuffer())
      const info = await sharp(baseline).metadata()
      const w = await fetchWebp(n, { "if-none-match": r.headers.get("etag")! })
      assert.equal(w.status, 200)
      assert.equal(w.headers.get("content-type"), "image/webp")
      assert.equal(w.headers.get("vary"), "Accept")
      assert.equal(w.headers.get("X-InfBlog-Resized"), "1")
      assert.notEqual(w.headers.get("etag"), r.headers.get("etag"))
      const webp = Buffer.from(await w.arrayBuffer())
      assert(webp.length < baseline.length)
      assert(bareLosslessWebp(webp))
      const rgba = (data: Buffer) => sharp(data).ensureAlpha().raw().toBuffer()
      assert((await rgba(baseline)).equals(await rgba(webp)))
      const cached = await fetchWebp(n, {
        "if-none-match": w.headers.get("etag")!,
      })
      assert.equal(cached.status, 304)
      assert.equal(cached.headers.get("vary"), "Accept")
      assert.equal(info.format, "png")
      assert(!info.exif)
      assert(info.width <= n && info.width * info.height <= pixels[n])
      assert.equal(
        (await get(src, n, { "if-none-match": r.headers.get("ETag")! })).status,
        304
      )
    }
    for (const target of [
      "https://example.org/hi.png",
      "/uploads/b.png",
      "/uploads/../a.png",
      "../../secret",
      "/uploads/x.png%00",
    ])
      assert.equal((await get(target)).status, 404)
    assert.equal((await get(src, 2048)).status, 404)
    // Simulate an existing previous-release PNG, including RGB below fully transparent pixels.
    const raw = Buffer.alloc(128 * 128 * 4)
    for (let i = 0; i < raw.length; i += 4) {
      raw[i] = i % 173
      raw[i + 1] = i % 191
      raw[i + 2] = i % 251
      raw[i + 3] = ((i / 4) % 4) * 85
    }
    const old = await sharp(raw, {
      raw: { width: 128, height: 128, channels: 4 },
    })
      .png()
      .toBuffer()
    await fs.writeFile(
      pictureFile(stamp, 512),
      Buffer.concat([Buffer.from([0]), old])
    )
    await fs.unlink(webpFile(stamp, 512))
    assert.equal(
      (await fetchWebp(512)).headers.get("content-type"),
      "image/png"
    )
    const upgrade = await preparePictures()
    assert.equal(upgrade.reused, 3)
    assert.equal(upgrade.webpCreated, 1)
    const migrated = await fetchWebp(512)
    assert.equal(migrated.headers.get("content-type"), "image/webp")
    assert.equal(migrated.headers.get("X-InfBlog-Resized"), "0")
    assert(
      raw.equals(
        await sharp(Buffer.from(await migrated.arrayBuffer()))
          .ensureAlpha()
          .raw()
          .toBuffer()
      )
    )
    await fs.writeFile(webpFile(stamp, 512), Buffer.alloc(50))
    assert.equal(
      (await fetchWebp(512)).headers.get("content-type"),
      "image/png"
    )
    await fs.writeFile(file, Buffer.from("bad"))
    assert.equal((await fetchWebp(512)).status, 404)
    await preparePictures()
    assert.equal(await fs.stat(webpFile(stamp, 512)).catch(() => null), null)
    assert.equal((await get()).status, 404)
    const row = { id: "21", url: "https://first.example/post", summary: "消息" }
    const story = readingFile("feed", row),
      updated = Date.now()
    await writeCache(
      story,
      JSON.stringify({
        kind: "article",
        content: "你好\x1b\u202e",
        updated,
        checked: updated,
      })
    )
    assert.deepEqual(await readStory("feed", row), {
      kind: "article",
      content: "你好",
    })
    assert.equal((await readStory("tech", row)).kind, "summary")
    assert.equal(
      (await readStory("feed", { ...row, url: "https://first.example/change" }))
        .kind,
      "summary"
    )
    await writeCache(
      story,
      JSON.stringify({
        kind: "article",
        content: "old",
        updated: updated - 80 * hour,
        checked: updated,
      })
    )
    assert.equal((await readStory("feed", row)).kind, "summary")
  } finally {
    process.chdir(home)
    await fs.rm(d, { recursive: true, force: true })
  }
})
