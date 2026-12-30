// pnpm exec tsx scripts/test-terminal-gallery.ts
import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  ImageGallery,
  moveImage,
} from "../components/editions/terminal/image-gallery"
import katex from "katex"
import { mathOptions } from "../components/editions/terminal/formula-scope"
import {
  ReaderImage,
  ReaderMarkdown,
} from "../components/editions/terminal/reader"

const fit = {
  width: 400,
  height: 400,
  imageWidth: 400,
  imageHeight: 200,
  fit: 0.25,
}
const center = { x: 0, y: 0, scale: 1 }

test("以鼠标或触点为缩放中心，图像小于窗口时居中，复原时清除偏移", () => {
  const view = moveImage(center, fit, 2, { x: 64, y: 54 })
  assert.deepEqual(view, { x: -64, y: 0, scale: 2 })
  const pan = moveImage(view, fit, 2, { x: 0, y: 0 }, { x: 9999, y: -9999 })
  assert.deepEqual(pan, { x: 600, y: -200, scale: 4 })
  assert.deepEqual(moveImage(pan, fit, 0.01), center)
  assert.equal(moveImage(center, fit, 999).scale, 8)
  assert.equal(moveImage(center, { ...fit, fit: 0.05 }, 20).scale, 20)
})

test("服务端渲染仅为同源图片提供查看按钮，外链不预取、不传来源", () => {
  const gallery = renderToStaticMarkup(
    createElement(
      ImageGallery,
      null,
      ...[
        "/one.png",
        "https://example.com/two.webp",
        "//other.example/pixel",
        "data:image/png,unsafe",
      ].map((src) =>
        createElement(ReaderImage, {
          key: src,
          page: "https://example.com/terminal",
          src,
          alt: "插图",
        })
      )
    )
  )
  assert.equal(gallery.match(/<img /g)?.length, 2)
  assert.equal(gallery.match(/data-terminal-image/g)?.length, 2)
  assert.equal(gallery.match(/referrerPolicy="no-referrer"/gi)?.length, 2)
  assert.match(
    gallery,
    /<a href="https:\/\/other.example\/pixel".*rel="noopener noreferrer"/
  )
  assert.doesNotMatch(gallery, /<dialog|<link|unsafe/)
})

function article(body: string) {
  return renderToStaticMarkup(
    createElement(ReaderMarkdown, {
      body,
      title: "运输层",
      page: "https://example.com/terminal",
    })
  )
}

test("网页终端解析 CRLF 文章，单行双美元和多行公式独立排版，分式和下标保留语义", () => {
  const expr = String.raw`T_D=\frac{1500\times 8}{10^8}\ \mathrm{s}=0.12\ \mathrm{ms}`
  const html = article(
    [
      "# 运输层",
      "",
      "> 我在写[上一篇博客](/blog/network)的时候",
      "",
      "#### 1. 停止等待",
      "",
      "发送 $M_1$，等待 $M_2$。",
      "",
      "$$" + expr + "$$",
      "",
      "$$",
      "T_A = 1",
      "$$",
    ].join("\r\n")
  )
  assert.doesNotMatch(html, /<h1>|\$|<pre>/)
  assert.match(
    html,
    /<blockquote>[\s\S]*href="\/blog\/network"[\s\S]*<\/blockquote>/
  )
  assert.match(html, /<h4>1\. 停止等待<\/h4>/)
  const items = Array.from(
    html.matchAll(/<span data-terminal-math="(\w+)">([^<]+)<\/span>/g),
    ([, mode, text]) => [mode, text]
  )
  assert.deepEqual(items, [
    ["inline", "M_1"],
    ["inline", "M_2"],
    ["display", expr],
    ["display", "T_A = 1"],
  ])
  for (const [mode, text] of items) {
    const math = katex.renderToString(text, {
      ...mathOptions,
      displayMode: mode === "display",
    })
    assert.match(math, /<math\b/)
    assert.match(math, /<msub>/)
    if (text === expr) {
      assert.match(math, /display="block"/)
      assert.match(math, /<mfrac>/)
    }
  }
})

test("公式跳过代码、转义字符、价格和链接，保留 Markdown 表格与删除线", () => {
  const html = article(
    [
      "# 另一章",
      "",
      "`$X$` 与 \\$5，$5 和 $10，[文章](/post/$slug$)",
      "",
      "~~~js",
      "const text = '$price$'",
      "~~~",
      "",
      "|状态|值|",
      "|---|---|",
      "|~~旧~~|正常|",
    ].join("\n")
  )
  assert.match(html, /<h1>另一章<\/h1>/)
  assert.match(html, /<code>\$X\$<\/code> 与 \$5，\$5 和 \$10/)
  assert.match(html, /<pre><code class="language-js">const text = .*?\$price\$/)
  assert.match(html, /<table>[\s\S]*<del>旧<\/del>/)
  assert.doesNotMatch(html, /data-terminal-math/)
})

test("原始 OSC 链接与 ANSI 颜色清除，不能通过公式注入外站资源", () => {
  const html = article(
    "\x1b]8;id=123;https://example.com\x1b\\\x1b[31m标题\x1b[0m\x1b]8;;\x07 [站点](https://example.org)"
  )
  assert.match(html, /标题 <a href="https:\/\/example.org"/)
  assert.doesNotMatch(html, /123|example\.com|\x1b|31m/)
  for (const expr of [
    String.raw`\href{https://example.org}{x}`,
    String.raw`\includegraphics{https://example.org/tracker.png}`,
  ]) {
    assert.doesNotMatch(
      katex.renderToString(expr, mathOptions),
      /<(?:a|img|mglyph)\b|\bhref=|\bsrc=/
    )
  }
})
