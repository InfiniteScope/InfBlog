// 本地 next start 后执行 pnpm exec tsx scripts/test-theme-rendering.ts [端口]
import assert from "node:assert/strict"
import { test } from "node:test"
import { parse, type DefaultTreeAdapterMap } from "parse5"

const port = Number(process.argv[2] ?? 3000)
assert(Number.isInteger(port) && port > 0 && port < 65536)
const origin = "http://127.0.0.1:" + port

// 直接检查 HTML 元素，避免把内联的 RSC 数据误判为另一棵树。
async function inspect(path: string, cookie?: string) {
  const response = await fetch(origin + path, {
    headers: cookie ? { cookie: "infblog-ui=" + cookie } : {},
    redirect: "manual",
  })
  assert.equal(response.status, 200, path)
  const elements: Record<string, string>[] = []
  function visit(node: DefaultTreeAdapterMap["node"]) {
    if ("attrs" in node) {
      elements.push(
        Object.fromEntries(node.attrs.map((a) => [a.name, a.value]))
      )
    }
    if ("childNodes" in node) node.childNodes.forEach(visit)
  }
  visit(parse(await response.text()))
  const values = (name: string) =>
    elements.filter((e) => name in e).map((e) => e[name])
  return { values, setCookie: response.headers.get("set-cookie") }
}

for (const ui of ["classic", "explore"] as const) {
  const explore = ui === "explore"
  const other = explore ? "classic" : "explore"

  test(ui + " 首页只输出当前主题，显式选择优先于旧 Cookie", async () => {
    const { values, setCookie } = await inspect("/?ui=" + ui, other)
    assert(setCookie?.includes("infblog-ui=" + ui))
    assert.deepEqual(values("data-home"), [ui])
    assert.deepEqual(values("data-sidebar"), [ui])
    assert(values("aria-label").includes("展开侧边栏"))
    assert(!values("aria-label").includes("收起侧边栏"))
    assert(!values("aria-label").includes("放大弹幕"))
    assert(values("data-kind").includes("profile"))
    for (const href of [
      "/digest",
      "/feed.xml",
      "https://github.com/InfiniteScope",
    ]) {
      assert(values("href").includes(href), href)
    }
    assert(values("aria-label").includes("GitHub 主页"))
    assert(values("aria-label").includes("科技快报"))
    assert(values("aria-label").includes("RSS 订阅博客"))
    assert(values("data-dock-item").length >= 7)
    const classes = values("class").flatMap((v) => v.split(" "))
    assert.equal(classes.includes("ui-classic"), !explore)
    assert.equal(classes.includes("v2-starfield-canvas"), explore)
    assert.equal(values("id").includes("hero-moon-canvas"), explore)
    assert(values("href").includes("https://www.travellings.cn/go.html"))
    assert.equal(values("href").includes("/friends"), !explore)
    assert(
      !classes.includes("ui-classic-only") &&
        !classes.includes("ui-explore-only")
    )
  })

  test(ui + " 列表沿用 Cookie，只有探索版包含星空", async () => {
    const { values } = await inspect("/blog?order=asc", ui)
    assert.deepEqual(values("data-blog"), [ui])
    assert.deepEqual(values("data-sidebar"), [ui])
    assert.equal(values("class").includes("v2-starfield-canvas"), explore)
    assert(!values("id").includes("hero-moon-canvas"))
  })
}

test("默认经典，兼容旧主题链接", async () => {
  for (const [query, expected] of [
    ["", "classic"],
    ["?ui=legacy", "classic"],
    ["?ui=v2", "explore"],
  ]) {
    const { values } = await inspect("/blog" + query)
    assert.deepEqual(values("data-blog"), [expected])
  }
})

test("侧栏近况最多三站，每站一篇", async () => {
  const response = await fetch(origin + "/api/friends/recent")
  assert.equal(response.status, 200)
  const stories = (await response.json()) as {
    friend: { id: number }
    title: string
    url: string
  }[]
  assert(stories.length <= 3)
  assert.equal(new Set(stories.map((s) => s.friend.id)).size, stories.length)
  for (const story of stories) {
    assert(story.title)
    assert.match(story.url, /^https?:[/][/]/)
  }
})

test("主题参数不改变后台访客的登录跳转", async () => {
  for (const path of ["/admin/posts", "/admin/posts?ui=explore"]) {
    const response = await fetch(origin + path, { redirect: "manual" })
    assert.equal(response.status, 307)
    assert.equal(
      new URL(response.headers.get("location") ?? "", origin).pathname,
      "/login"
    )
  }
})
