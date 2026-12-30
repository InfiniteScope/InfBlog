import assert from "node:assert/strict"
import https from "node:https"
import { syncBuiltinESMExports } from "node:module"
import { Readable } from "node:stream"
import { test, type TestContext } from "node:test"
import {
  loadPaperAbstracts,
  loadHNStory,
  loadReadingFeed,
  loadReadingPage,
} from "../lib/reading-extract"
import { permittedPage, techSource } from "../lib/prepare-reading"

type Reply = {
  status?: number
  body?: string
  headers?: Record<string, string>
}
function replies(t: TestContext, fixtures: Reply[]) {
  const urls: string[] = []
  const stub = t.mock.method(
    https,
    "get",
    (
      url: string,
      options: { headers: Record<string, string> },
      cb: (r: Readable) => void
    ) => {
      urls.push(url)
      const item = fixtures.shift()
      assert.ok(item, "unexpected external request")
      assert(
        !Object.keys(options.headers).some((s) =>
          /cookie|referer|authorization/i.test(s)
        )
      )
      const response = Object.assign(
        Readable.from([Buffer.from(item.body || "")]),
        {
          statusCode: item.status ?? 200,
          headers: {
            "content-type": "application/atom+xml; charset=UTF-8",
            ...item.headers,
          },
        }
      )
      cb(response)
      return response
    }
  )
  syncBuiltinESMExports()
  t.after(() => {
    stub.mock.restore()
    syncBuiltinESMExports()
  })
  return urls
}

const first = "https://arxiv.org/abs/2612.47187v1"
const second = "https://arxiv.org/abs/2612.04444"
const paper = (id: string, abstract: string) =>
  "<entry><id>http://arxiv.org/abs/" +
  id +
  "</id><title>Research</title><summary>" +
  abstract +
  '</summary><link title="pdf" rel="related" href="https://arxiv.org/pdf/' +
  id +
  '"/></entry>'
const feed =
  '<feed xmlns="http://www.w3.org/2005/Atom">' +
  paper("2612.04444v2", "A second result.") +
  paper(
    "2612.47187v1",
    "First result.\nOnly the abstract. &lt;script&gt;secret&lt;/script&gt;"
  ) +
  paper("2612.47187v3", "Different version.") +
  paper("2612.11111", "Not requested.") +
  "</feed>"

test("batch only the selected arXiv metadata, match the requested versions and never request PDFs", async (t) => {
  const urls = replies(t, [{ body: feed }])
  const results = await loadPaperAbstracts(
    new Set([first, second, first + "?key=sensitive"])
  )
  assert.deepEqual(urls, [
    "https://export.arxiv.org/api/query?id_list=2612.47187v1,2612.04444&max_results=2",
  ])
  assert.equal(results.size, 2)
  assert.deepEqual(results.get(first), {
    kind: "summary",
    content: "First result. Only the abstract.",
  })
  assert.deepEqual(results.get(second), {
    kind: "summary",
    content: "A second result.",
  })
})

test("reject unrelated sites, untrusted paper parameters and protected metadata", async (t) => {
  const urls = replies(t, [
    {
      status: 302,
      headers: { location: "https://export.arxiv.org/api/query?unexpected=1" },
    },
    { body: feed, headers: { "cache-control": "private" } },
    { body: feed, headers: { "content-type": "text/html" } },
  ])
  const blocked = [
    "http://arxiv.org/abs/2612.47187v1",
    first + "?x=1",
    first + "/extra",
    first + "#key",
    first.replace("abs", "pdf"),
    first.replace("2612.", "2613."),
    first.replace("arxiv.org", "arxiv.org.example"),
    "https://github.com/org/code",
    "https://news.ycombinator.com/item?id=21&x=1",
    "https://380kv.eu/",
    "https://twitter.com/",
    "https://wakefield.co/",
  ]
  for (const target of blocked) assert.equal(techSource(target).url, "")
  assert.equal((await loadPaperAbstracts(new Set(blocked))).size, 0)
  assert.equal(urls.length, 0)
  await assert.rejects(loadPaperAbstracts(new Set([first])))
  assert.equal((await loadPaperAbstracts(new Set([first]))).size, 0)
  assert.equal((await loadPaperAbstracts(new Set([first]))).size, 0)
  assert.equal(urls.length, 3)
})

test("keep syndicated previews as summaries, reject cross-origin feed redirects", async (t) => {
  const urls = replies(t, [
    {
      body: "<rss><channel><item><title>test</title><link>https://sspai.com/post/123</link><content:encoded>Public teaser text</content:encoded></item></channel></rss>",
    },
    { status: 302, headers: { location: "https://unknown.example/feed" } },
  ])
  const source = techSource("https://sspai.com/post/123")
  assert.equal(source.pageRule, undefined)
  const request = { url: source.url, feedUrl: source.feedUrl!, fixedFeed: true }
  const result = await loadReadingFeed(
    request,
    new Set(["https://sspai.com/post/123"])
  )
  assert.deepEqual(result.get("https://sspai.com/post/123"), {
    kind: "summary",
    content: "Public teaser text",
  })
  await assert.rejects(loadReadingFeed(request))
  assert.deepEqual(urls, ["https://sspai.com/feed", "https://sspai.com/feed"])
})

test("match article queries locally without forwarding the query to the publisher", async (t) => {
  const item = "https://www.ifanr.com/12345?source=feed"
  const site = techSource(item)
  const urls = replies(t, [
    {
      body:
        "<rss><channel><item><title>Brief</title><link>" +
        item +
        "</link><content:encoded>Public body</content:encoded></item></channel></rss>",
    },
  ])
  assert.equal(site.pageRule, undefined)
  assert.equal(permittedPage(site, item), false)
  const feed = await loadReadingFeed(
    { url: site.url, feedUrl: site.feedUrl!, fixedFeed: true },
    new Set([item])
  )
  assert.deepEqual(feed.get(item), { kind: "article", content: "Public body" })
  assert.deepEqual(urls, ["https://www.ifanr.com/feed"])
})

test("only approved public technical post paths, same restriction on redirects", async (t) => {
  const urls = replies(t, [
    { status: 404 },
    { status: 302, headers: { location: "/private/redirect" } },
  ])
  const url = "https://hkattelu.com/blog/activity/"
  const site = techSource(url)
  assert.ok(site.pageRule && permittedPage(site, url))
  assert.ok(techSource("https://serce.me/posts/2026-12-29-example").pageRule)
  for (const other of [
    "https://hkattelu.com/",
    url + "?secret=1",
    "https://hkattelu.com/blog/a/../b/",
    "https://serce.me/anything",
    "https://www.ithome.com/0/222/111.htm",
    "https://arstechnica.com/articles/preview",
  ])
    assert.equal(techSource(other).pageRule, undefined)
  assert.equal(await loadReadingPage(url, undefined, site.pageRule), null)
  assert.deepEqual(urls, ["https://hkattelu.com/robots.txt", url])
})

const storyURL = "https://news.ycombinator.com/item?id=12345"
const hnTarget = "https://hacker-news.firebaseio.com/v0/item/12345.json"
const submission = {
  id: 12345,
  type: "story",
  by: "redacted",
  kids: [789],
  text: "Public text<p>Body<img src='https://unknown.example/p'><script>hidden()</script></p>",
}
const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-cache",
}

test("Hacker News text stories only expose public text and never download comments", async (t) => {
  const urls = replies(t, [
    { body: JSON.stringify(submission), headers: jsonHeaders },
  ])
  assert.equal(techSource(storyURL).hn, true)
  assert.deepEqual(await loadHNStory(storyURL), {
    kind: "article",
    content: "Public text\n\nBody",
  })
  assert.deepEqual(urls, [hnTarget])
})

test("HN rejects alternate addresses, redirects and non-public or linked submissions", async (t) => {
  const payloads = [
    { id: 12346 },
    { type: "comment" },
    { type: "poll" },
    { deleted: true },
    { dead: true },
    { url: "https://other.example/" },
    { text: "" },
    { text: 123 },
    { text: "a".repeat(130 * 1024) },
  ]
  const failed: Reply[] = [
    ...payloads.map((p) => ({
      body: JSON.stringify({ ...submission, ...p }),
      headers: jsonHeaders,
    })),
    { body: "null", headers: jsonHeaders },
    {
      body: JSON.stringify(submission),
      headers: { ...jsonHeaders, "cache-control": "no-store" },
    },
    {
      body: JSON.stringify(submission),
      headers: { "content-type": "text/html" },
    },
    { status: 302, headers: { location: hnTarget } },
    { status: 302, headers: { location: "https://other.example/" } },
  ]
  const count = failed.length,
    urls = replies(t, failed)
  for (const u of [
    storyURL + "#a",
    storyURL + "&x=5",
    storyURL.replace("12345", "-2"),
    storyURL.replace("12345", "0"),
    storyURL.replace("12345", "0x123"),
    storyURL.replace("https", "http"),
    storyURL.replace("news.", "mirror."),
    hnTarget,
  ]) {
    assert.equal(techSource(u).hn, undefined)
    assert.equal(await loadHNStory(u), null)
  }
  assert.equal(urls.length, 0)
  for (let i = 0; i < count; i++)
    assert.equal(await loadHNStory(storyURL), null)
  assert.deepEqual(urls, Array(count).fill(hnTarget))
})
