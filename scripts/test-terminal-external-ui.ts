// pnpm exec tsx scripts/test-terminal-external-ui.ts
import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { fetchBody, isStory } from "../components/editions/terminal/model"
import { StoryText } from "../components/editions/terminal/story"
import { ReaderImage } from "../components/editions/terminal/reader"

const entry = {
  title: "动态",
  detail: "站点",
  date: "",
  tags: [],
  id: "abc&destination=https://outside.example/",
  url: "https://source.example/post",
  summary: "已有摘要 <img src='/pixel'>",
}

test("动态只通过本站 ID 读取，不携带 Cookie、来源或自动跟随跳转", async (t) => {
  const { signal } = new AbortController()
  const request = t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify({ kind: "article", content: "正文" }))
  )
  for (const folder of ["feed", "tech"] as const) {
    assert.ok(isStory(folder))
    assert.equal((await fetchBody(folder, entry.id, signal)).content, "正文")
    const [url, init] = request.mock.calls.at(-1)!.arguments
    assert.equal(
      url,
      "/api/terminal/" + folder + "?slug=" + encodeURIComponent(entry.id)
    )
    assert.deepEqual(init, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
      signal,
    })
  }
  assert.equal(request.mock.callCount(), 2)
  assert.ok(!isStory("friends"))
})

test("订阅正文严格以纯文本显示，摘要和缺失内容单独标记", () => {
  const content = [
    "<script>alert(1)</script>",
    "<img src='https://pixel.example'>",
    "![引用](/uploads/a.png) [链接](https://other.example/)",
    "$x^2$",
  ].join("\n")
  const text = (kind: string, copy: string, summary = entry.summary) =>
    renderToStaticMarkup(
      createElement(StoryText, {
        entry: { ...entry, summary },
        body: { kind, content: copy },
      })
    )
  for (const kind of ["article", "summary"]) {
    const html = text(kind, content)
    assert.match(html, /source\.example/)
    assert.ok(html.includes('data-terminal-story="' + kind + '"'))
    assert.match(html, /&lt;script&gt;.*&lt;\/script&gt;\n&lt;img/)
    assert.doesNotMatch(html, /<(?:img|a|script|math|iframe|link)\b|已有摘要/)
  }
  assert.match(
    text("article", ""),
    /data-terminal-story="summary".*已有摘要 &lt;img/
  )
  assert.match(text("unavailable", "", ""), /data-terminal-story="unavailable"/)
})

test("图片档位仅用于本站平铺的上传图片，保留放大所用原图地址", () => {
  const image = (src: string) =>
    renderToStaticMarkup(
      createElement(ReaderImage, { src, page: "https://blog.example/terminal" })
    )
  const html = image("/uploads/photo-1.png")
  assert.match(
    html,
    /data-original="https:\/\/blog\.example\/uploads\/photo-1\.png"/
  )
  assert.match(
    html,
    /src="\/api\/terminal\/image\?src=%2Fuploads%2Fphoto-1\.png&amp;size=1024&amp;format=auto"/
  )
  assert.match(html, /loading="lazy"/)
  assert.match(html, /512w/)
  assert.match(html, /1024w/)
  for (const path of [
    "/uploads/nested/file.png",
    "/uploads/image.jpeg?version=1",
    "/uploads/image.svg",
    "/uploads/file%2fother.png",
    "//outside.example/uploads/remote.webp",
  ])
    assert.doesNotMatch(
      image(path),
      /api\/terminal\/image|data-original|srcset/i
    )
})
