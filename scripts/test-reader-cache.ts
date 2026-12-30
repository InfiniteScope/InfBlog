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
    function get(name = src, size = 1024, headers?: Record<string, string>) {
      return GET(
        new Request(
          "http://localhost/api/terminal/image?" +
            new URLSearchParams({ src: name, size: String(size) }),
          { headers }
        )
      )
    }
    assert.equal((await get()).status, 404)
    assert.equal((await preparePictures()).created, 3)
    assert.equal((await preparePictures()).reused, 3)
    for (const n of sizes) {
      const r = await get(src, n)
      assert.equal(r.status, 200)
      assert.equal(r.headers.get("X-InfBlog-Resized"), "1")
      const info = await sharp(Buffer.from(await r.arrayBuffer())).metadata()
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
    await fs.writeFile(file, Buffer.from("bad"))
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
