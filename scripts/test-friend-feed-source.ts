// 离线回归测试：pnpm exec tsx scripts/test-friend-feed-source.ts
import assert from "node:assert/strict"
import dns from "node:dns"
import https from "node:https"
import { syncBuiltinESMExports } from "node:module"
import type { LookupFunction } from "node:net"
import { Readable } from "node:stream"
import { test } from "node:test"
import {
  discoverFriendFeed,
  isFriendWebUrl,
  loadFriendFeed,
  parseFriendFeed,
} from "../lib/friend-feed-source"

const site = "https://blog.example/"
const feedUrl = site + "feed"

test("只接受公开 Web 地址，拒绝本地、内网和元数据地址", () => {
  for (const value of [
    site,
    "http://www.example.org:8080/a",
    "https://中文.example/",
    "https://[2606:4700:4700::1111]/",
  ])
    assert.equal(isFriendWebUrl(value), true, value)
  for (const value of [
    "javascript:alert(1)",
    "//blog.example/",
    "file:///tmp/post",
    "https://a:b@blog.example/",
    "http://localhost",
    "http://foo.localhost.",
    "http://test.lan",
    "http://server",
    "http://0",
    "http://127.1",
    "http://0x7f000001/",
    "http://192.168.1.1",
    "http://10.2.3.4",
    "http://172.16.8.2",
    "http://169.254.169.254/",
    "http://100.100.100.200/",
    "http://168.63.129.16/",
    "http://[::1]",
    "http://[::ffff:7f00:1]",
    "http://[fe80::1]/",
    "http://[fc00::2]/",
    "http://[64:ff9b::7f00:1]",
    "http://[2002:7f00:1::]/",
  ])
    assert.equal(isFriendWebUrl(value), false, value)
})

test("自动发现 RSS 和 Atom，忽略伪标签、评论源和内网地址", () => {
  assert.equal(
    discoverFriendFeed(
      `
    <!-- <link type="application/atom+xml" rel="alternate" href="/old"> -->
    <link href="/comments/feed/" type="application/rss+xml" rel="alternate">
    <link href="/bad" title="评论" type="application/rss+xml" rel="alternate">
    <link href="http://127.0.0.1/feed" type="application/rss+xml" rel="alternate">
    <link href="/feed/" type="application/rss+xml; charset=utf-8" rel="alternate">
  `,
      site
    ),
    feedUrl + "/"
  )
  assert.equal(
    discoverFriendFeed(
      `
    <base href="/blog/">
    <link REL="Alternate" type='application/atom+xml' href='atom.xml?a=1&amp;b=2'>
  `,
      site
    ),
    site + "blog/atom.xml?a=1&b=2"
  )
  assert.equal(discoverFriendFeed("<title>No feed</title>", site), null)
})

test("RSS 2.0 支持 CDATA、永久标识、缺失日期、去重和链接过滤", () => {
  const items = parseFriendFeed(
    `<rss version="2.0"><channel>
    <item><title><![CDATA[<b>中文标题</b> &amp; RSS]]></title>
      <link>/one?a=b&amp;c=d</link><guid>id1</guid>
      <pubDate>Thu, 01 Jan 2026 12:00:00 +0800</pubDate></item>
    <item><title>重复</title><link>/dup</link><guid>id1</guid></item>
    <item><title>非法</title><link>javascript:alert(1)</link></item>
    <item><title>缺少日期</title><guid>https://blog.example/two</guid></item>
  </channel></rss>`,
    feedUrl
  )
  assert.equal(items.length, 2)
  assert.equal(items[0].title, "中文标题 & RSS")
  assert.equal(items[0].url, site + "one?a=b&c=d")
  assert.equal(items[0].publishedAt?.toISOString(), "2026-01-01T04:00:00.000Z")
  assert.equal(items[1].publishedAt, null)
  assert.notEqual(items[0].key, items[1].key)
})

test("Atom 使用文章的 alternate 链接和发布时间，支持相对路径", () => {
  const [item] = parseFriendFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="/blog/">
    <entry><id>urn:test:1</id><title type="html">&lt;b&gt;标题&lt;/b&gt;</title>
      <link rel="self" href="/api/entry1"/>
      <link rel="alternate" href="article1" />
      <published>2026-05-20T04:00:00+08:00</published><updated>2026-05-21T06:00:00Z</updated>
    </entry></feed>`,
    feedUrl
  )
  assert.equal(item.url, site + "blog/article1")
  assert.equal(item.title, "标题")
  assert.equal(item.publishedAt?.toISOString(), "2026-05-19T20:00:00.000Z")
})

test("拒绝 DTD、损坏的 XML 和伪装成订阅源的 HTML", () => {
  for (const value of [
    '<!DOCTYPE feed [<!ENTITY external SYSTEM "file:///missing">]><feed/>',
    "<feed><entry></feed>",
    "<html><title>请求失败</title></html>",
  ])
    assert.throws(() => parseFriendFeed(value, feedUrl))
  assert.deepEqual(parseFriendFeed("<rss><channel/></rss>", feedUrl), [])
})

test("连接只使用已检查的 DNS 结果，混合内网和公网地址时整体拒绝", async (t) => {
  const addresses = [
    { address: "1.1.1.1", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
  ]
  const resolver = t.mock.method(
    dns,
    "lookup",
    (
      _: string,
      opts: dns.LookupOptions,
      done: Parameters<LookupFunction>[2]
    ) => {
      assert.equal(opts.all, true)
      done(null, addresses)
    }
  )
  const request = t.mock.method(
    https,
    "get",
    (_: string, opts: { lookup: LookupFunction }) => {
      opts.lookup("blog.example", { all: true }, (err, resolved) => {
        if (err) throw err
        assert.deepEqual(resolved, addresses)
      })
      throw new Error("已验证公开地址")
    }
  )
  syncBuiltinESMExports()
  try {
    await assert.rejects(
      loadFriendFeed({ url: site, feedUrl }),
      /已验证公开地址/
    )
    addresses.push({ address: "10.0.0.1", family: 4 })
    await assert.rejects(loadFriendFeed({ url: site, feedUrl }), /地址不可用/)
    assert.equal(resolver.mock.callCount(), 2)
  } finally {
    request.mock.restore()
    resolver.mock.restore()
    syncBuiltinESMExports()
  }
})

test("逐跳校验地址，跟随 /feed/ 的规范化跳转，支持增量请求和大小上限", async (t) => {
  const responses = [
    {
      statusCode: 200,
      body: '<link rel="alternate" type="application/rss+xml" href="/feed/">',
    },
    { statusCode: 301, headers: { location: "/feed" } },
    { statusCode: 200, body: "<feed/>", headers: { etag: '"v1"' } },
    { statusCode: 304 },
    { statusCode: 302, headers: { location: "http://[::1]/" } },
    { statusCode: 200, body: "a".repeat(7 * 1024 * 1024) },
  ]
  const urls: string[] = []
  const mock = t.mock.method(
    https,
    "get",
    (
      url: string,
      opts: { headers: Record<string, string> },
      done: (result: Readable) => void
    ) => {
      urls.push(url)
      const reply = responses.shift()!
      if (reply.statusCode === 304)
        assert.equal(opts.headers?.["If-None-Match"], '"v1"')
      const body = Readable.from([Buffer.from(reply.body ?? "")])
      done(Object.assign(body, { headers: {}, ...reply }))
      return body
    }
  )
  syncBuiltinESMExports()
  try {
    const result = await loadFriendFeed({ url: site })
    assert.deepEqual(urls, [site, feedUrl + "/", feedUrl])
    assert.equal(result.feedUrl, feedUrl)
    assert.equal(result.notModified, false)
    const cached = await loadFriendFeed({
      url: site,
      feedUrl,
      etag: result.etag,
    })
    assert.equal(cached.notModified, true)
    assert.equal(cached.etag, '"v1"')
    await assert.rejects(
      loadFriendFeed({ url: site, feedUrl }),
      /跳转地址不可用/
    )
    await assert.rejects(loadFriendFeed({ url: site, feedUrl }), /大小限制/)
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
})

test("HTTPS 握手超时区别于 DNS 和正文下载，错误不含源地址", async (t) => {
  const { EventEmitter } = await import("node:events")
  const abort = new AbortController()
  const request = t.mock.method(https, "get", () => {
    const req = new EventEmitter()
    queueMicrotask(() => {
      const sock = new EventEmitter()
      req.emit("socket", sock)
      sock.emit("lookup")
      sock.emit("connect")
      abort.abort(new DOMException("test", "TimeoutError"))
      req.emit("error", new Error("do not expose " + feedUrl))
    })
    return req
  })
  syncBuiltinESMExports()
  try {
    await assert.rejects(
      loadFriendFeed({ url: site, feedUrl, signal: abort.signal }),
      { message: "订阅源 HTTPS 握手超时", phase: "TLS" }
    )
  } finally {
    request.mock.restore()
    syncBuiltinESMExports()
  }
})
