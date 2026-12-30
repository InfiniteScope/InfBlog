import assert from "node:assert/strict"
import https from "node:https"
import { syncBuiltinESMExports } from "node:module"
import { Readable } from "node:stream"
import { test, type TestContext } from "node:test"
import {
  cleanReadingText,
  loadReadingPage,
  loadReadingFeed,
} from "../lib/reading-extract"

type Reply = {
  body?: string
  status?: number
  headers?: Record<string, string>
}
function fake(t: TestContext, replies: Reply[]) {
  const urls: string[] = []
  const stub = t.mock.method(
    https,
    "get",
    (
      url: string,
      opts: { headers: Record<string, string> },
      cb: (s: Readable) => void
    ) => {
      urls.push(url)
      assert(
        !Object.keys(opts.headers).some((k) =>
          /cookie|authorization|referer/i.test(k)
        )
      )
      const r = replies.shift()
      if (!r) throw new Error("unexpected request")
      const text = r.body ?? ""
      const s = Object.assign(Readable.from([Buffer.from(text)]), {
        statusCode: r.status ?? 200,
        headers: {
          "content-type": url.endsWith("/robots.txt")
            ? "text/plain"
            : "text/html; charset=utf-8",
          ...r.headers,
        },
      })
      cb(s)
      return s
    }
  )
  syncBuiltinESMExports()
  t.after(() => {
    stub.mock.restore()
    syncBuiltinESMExports()
  })
  return urls
}
const source = {
  url: "https://test.example/",
  feedUrl: "https://test.example/atom",
}
const body =
  "<p>第一段，正文。<a href='https://track.example'>文章链接</a></p><p>第二段 👋</p>"
const content = "第一段，正文。文章链接\n\n第二段 👋"
test("RSS 和 Atom 只保留选中条目的正文或摘要，保留段落，去除脚本和追踪图片", async (t) => {
  const urls = fake(t, [
    {
      body:
        "<rss><channel><item><title>Test</title><link>/a</link><description>概要</description><content:encoded><![CDATA[" +
        body +
        '<img src="https://tracker.example"/><script>secret()</script>]]></content:encoded></item><item><title>Ignored</title><link>/b</link></item></channel></rss>',
    },
    {
      body:
        '<feed><entry><title>标题👋</title><link href="/x"/><content type="xhtml"><div>' +
        body +
        '<script>hidden()</script></div></content></entry><entry><title>仅摘要</title><link href="/y"/><summary type="html">&lt;p&gt;摘要&lt;/p&gt;</summary></entry><entry><title>略</title><link href="/z"/><summary>略</summary></entry></feed>',
    },
  ])
  const rss = await loadReadingFeed(source)
  assert.deepEqual([...rss], [[source.url + "a", { content, kind: "article" }]])
  const atom = await loadReadingFeed(
    source,
    new Set([source.url + "x", source.url + "y"])
  )
  assert.deepEqual(
    [...atom],
    [
      [source.url + "x", { content, kind: "article" }],
      [source.url + "y", { content: "摘要", kind: "summary" }],
    ]
  )
  assert.equal(urls.length, 2)
})
test("已截断的文章标注摘要，不输出控制符、双向覆盖、脚本或隐藏内容", async (t) => {
  fake(t, [
    {
      body:
        '<feed><entry><title>标题</title><link href="/b"/><content>' +
        "a".repeat(33000) +
        "</content></entry></feed>",
    },
  ])
  const result = (await loadReadingFeed(source)).get(source.url + "b")
  assert.equal(result?.kind, "summary")
  assert.equal(result?.content.length, 32000)
  assert.equal(
    cleanReadingText(
      "<script>x</script><style>y</style><p>1\u001b\u202e2\u0090</p><p hidden>藏</p>"
    ),
    "12"
  )
  assert.equal(cleanReadingText("禁止转载"), "")
})
test("文章模式选取正文并移除导航、追踪、评论。仅一次获取 robots", async (t) => {
  const host = "https://news.example"
  const text = "消息正文。".repeat(40)
  const html =
    "<header>标题</header><article><nav>菜单</nav><div class='comment'>评论</div><div hidden>不可见</div><div class='article-content'><img src='/asset'/><p>" +
    text +
    "</p><p class='ad'>广告</p><p data-nosnippet>隐私</p><footer>页脚</footer></div></article>"
  const urls = fake(t, [{ status: 404 }, { body: html }, { body: html }])
  for (const path of ["/1", "/2"])
    assert.deepEqual(await loadReadingPage(host + path), {
      content: text,
      kind: "article",
    })
  assert.deepEqual(urls, [host + "/robots.txt", host + "/1", host + "/2"])
})
test("robots 遵守分组、通配符、中文和最具体路径，逐跳检查跳转", async (t) => {
  const host = "https://robots.example"
  const urls = fake(t, [
    {
      body: "User-agent: *\nDisallow: /\nUser-agent: InfBlog\nDisallow: /限制\nDisallow: /private/*\nAllow: /private/story$\nDisallow: /x\nUser-agent: InfBlog\nDisallow: /y",
    },
    { status: 302, headers: { location: "/private/hidden" } },
    { status: 302, headers: { location: "https://elsewhere.example/" } },
    { status: 302, headers: { location: "https://127.0.0.1/" } },
    { status: 302, headers: { location: "/read?token=secret" } },
  ])
  for (const path of [
    "/限制",
    "/private/story2",
    "/x",
    "/y",
    "/private/story",
    "/go",
    "/local",
    "/track",
  ])
    assert.equal(await loadReadingPage(host + path), null)
  assert.deepEqual(urls, [
    host + "/robots.txt",
    host + "/private/story",
    host + "/go",
    host + "/local",
    host + "/track",
  ])
})
test("受保护网页、站点限制、私有缓存与过大文件均不取正文", async (t) => {
  const host = "https://guard.example"
  const html = "<article>" + "正文".repeat(120) + "</article>"
  const cases: Reply[] = [
    { headers: { "x-robots-tag": "noarchive" }, body: html },
    { headers: { "cache-control": "private" }, body: html },
    { body: "<meta name='robots' content='nosnippet'>" + html },
    { body: html + "<div class='paywall'>付费</div>" },
    {
      body:
        '<script type="application/ld+json">{"isAccessibleForFree": false}</script>' +
        html,
    },
    { body: "x".repeat(800 * 1024) + html },
  ]
  const urls = fake(t, [{ status: 404 }, ...cases, { status: 500 }])
  for (const path of [
    "http://example.org/",
    "https://127.0.0.1/",
    "https://a:b@blog.example/",
    "https://site.example/?api_key=0",
  ])
    assert.equal(await loadReadingPage(path), null)
  assert.equal(urls.length, 0)
  for (const _ of cases)
    assert.equal(await loadReadingPage(host + "/item"), null)
  assert.equal(await loadReadingPage("https://unreachable.example/a"), null)
  assert.equal(urls.length, cases.length + 2)
})

test("订阅拒绝带密钥的链接、禁止缓存的源和 HTTPS 降级跳转", async (t) => {
  const urls = fake(t, [
    { headers: { "x-robots-tag": "noarchive" }, body: "<feed/>" },
    { status: 302, headers: { location: "http://test.example/atom" } },
  ])
  await assert.rejects(
    loadReadingFeed({ ...source, feedUrl: source.feedUrl + "?token=private" })
  )
  assert.equal((await loadReadingFeed(source)).size, 0)
  await assert.rejects(loadReadingFeed(source))
  assert.deepEqual(urls, [source.feedUrl, source.feedUrl])
})

test("按结构定位各站常见正文，排除侧栏、推荐和分享模块", async (t) => {
  const snippets = [
    '<div id="paragraph" class="content">BODY</div>',
    '<div class="entry-content clearfix">BODY</div>',
    '<div class="prose" itemprop="articleBody">BODY</div>',
    '<article><div class="post-content">BODY</div></article>',
    "<main>BODY</main>",
  ]
  const text = "独立阅读示例。".repeat(40)
  const urls = fake(t, [
    { status: 404 },
    ...snippets.map((s) => ({
      body:
        "<header><nav>主页</nav></header><aside>侧栏</aside>" +
        s.replace(
          "BODY",
          "<p>" +
            text +
            '</p><div class="related-posts">相关文章</div><div class="social-share">转发</div>'
        ) +
        "<footer>备案</footer>",
    })),
  ])
  for (const i of snippets.keys()) {
    assert.deepEqual(await loadReadingPage("https://samples.example/" + i), {
      content: text,
      kind: "article",
    })
  }
  assert.equal(urls.length, snippets.length + 1)
})
