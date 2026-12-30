// pnpm exec tsx scripts/test-terminal.ts 3287
import assert from "node:assert/strict"
import { test } from "node:test"
import { readerCommand, readerSSH } from "../lib/reader-ssh"
import {
  complete,
  folderFor,
  newTab,
  terminalLocation,
  visible,
  type Entry,
} from "../components/editions/terminal/model"

const port = Number(process.argv[2] ?? 3000)
assert(Number.isSafeInteger(port) && port > 0 && port < 65536)
const base = "http://127.0.0.1:" + port

test("SSH 入口隔开运维端口，公网地址必须带有效指纹", () => {
  const fingerprint = "SHA256:" + "A".repeat(43)
  const endpoint = "read@ssh.example.org:2333"
  assert.equal(readerSSH(endpoint, undefined), null)
  assert.equal(readerSSH(endpoint, "SHA256:invalid"), null)
  for (const value of [
    "root@host:2333",
    "read@host:22",
    "read@host:65536",
    "read@host -v:2333",
    "read@host:23\n",
  ]) {
    assert.equal(readerSSH(value, fingerprint), null)
  }
  const ssh = readerSSH(endpoint, fingerprint)
  assert.equal(ssh?.fingerprint, fingerprint)
  assert.equal(ssh?.command, "ssh -p 2333 read@ssh.example.org")
  assert.ok(readerSSH("read@127.0.0.1:2333", undefined))
})

test("列表和预览均复制短命令，仅正在阅读的正文携带 PTY 与进度", () => {
  const ssh = readerSSH(
    "read@infinitescope.site:2333",
    "SHA256:" + "A".repeat(43)
  )!
  const short = "ssh -p 2333 read@infinitescope.site"
  const resume = "ssh -t -p 2333 read@infinitescope.site"
  for (const focus of ["folders", "files", "preview"] as const) {
    assert.equal(
      readerCommand(ssh, { focus, folder: "posts" }, "one", 0.45),
      short
    )
  }
  for (const folder of ["posts", "docs", "updates"] as const) {
    const pane = { focus: "reader", folder } as const
    assert.equal(
      readerCommand(ssh, pane, "one", 0.45),
      `${resume} ${folder}/@b25l~450`
    )
    assert.equal(readerCommand(ssh, pane, "one"), `${resume} ${folder}/@b25l`)
    assert.equal(readerCommand(ssh, pane, "a".repeat(513)), short)
    assert.equal(readerCommand(ssh, pane), short)
  }
  for (const folder of ["feed", "tech", "friends"] as const) {
    assert.equal(readerCommand(ssh, { focus: "reader", folder }, "one"), short)
  }
})

test("目录和命令只在终端内解析", () => {
  assert.equal(folderFor("~/posts/"), "posts")
  assert.equal(folderFor("网站动态"), "updates")
  assert.equal(folderFor("digest"), "tech")
  assert.equal(folderFor("missing"), undefined)
  assert.equal(complete("cd po"), "cd posts")
  assert.equal(complete("vspl"), "vsplit")
  assert.equal(complete("c"), "c")
  const a = newTab(1, "posts"),
    b = newTab(2, "tech")
  a.panes[0].filter = "js"
  assert.equal(b.panes[0].filter, "")
})

test("SSH 跳转只带目录、文章标识和千分比进度", () => {
  const slug = "读书 笔记' · 02"
  const path = terminalLocation("posts", slug, 0.3471)
  assert.match(path, /^posts\/@[a-zA-Z0-9_-]+~347$/)
  assert.equal(
    Buffer.from(path.split("@")[1].split("~")[0], "base64url").toString(),
    slug
  )
  assert.equal(terminalLocation("feed", slug), "feed")
  assert.equal(terminalLocation("docs"), "docs")
})

test("独立终端不加载经典或探索布局，不替换站点偏好", async () => {
  const r = await fetch(base + "/terminal", {
    headers: { Cookie: "infblog-ui=explore" },
  })
  assert.equal(r.status, 200)
  assert.equal(r.headers.get("referrer-policy"), "no-referrer")
  assert.match(r.headers.get("content-security-policy") ?? "", /img-src 'self'/)
  const html = await r.text()
  assert.match(html, /data-terminal=/)
  assert.doesNotMatch(
    html,
    /hero-moon-canvas|data-sidebar=|v2-starfield-canvas|data-home=/
  )
  assert.doesNotMatch(r.headers.get("set-cookie") ?? "", /infblog-ui=/)
  const shortcut = await fetch(base + "/?ui=terminal", { redirect: "manual" })
  assert.equal(shortcut.status, 307)
  assert.equal(
    new URL(shortcut.headers.get("location")!, base).pathname,
    "/terminal"
  )
})

test("目录不含全文，阅读时按目录与条目标识取正文", async () => {
  for (const folder of ["posts", "updates", "docs", "friends", "feed"]) {
    const url = base + "/api/terminal/" + folder
    const r = await fetch(url)
    assert.equal(r.status, 200, folder)
    const list: Entry[] = await r.json()
    for (const row of list) {
      assert.ok(row.id && row.title && row.url)
      assert.ok(!("content" in row))
      assert.ok(Array.isArray(row.tags))
      assert.match(row.url, /^(https?:\/\/|\/)/)
    }
    if (list.length) {
      const row = list[0]
      assert.equal(visible(list, row.title)[0].id, row.id)
      const res = await fetch(url + "?slug=" + encodeURIComponent(row.id))
      if (folder === "friends")
        assert.equal(res.status, 404)
      else {
        assert.equal(res.status, 200)
        assert.equal(res.headers.get("cache-control"), "no-store")
        assert.equal(typeof (await res.json()).content, "string")
        if (folder === "feed") continue
        const personal = await fetch(
          url + "?slug=" + encodeURIComponent(row.id),
          {
            headers: { "X-InfBlog-Offline": "1" },
          }
        )
        assert.equal(
          personal.headers.get("cache-control"),
          "private, max-age=0"
        )
        assert.match(personal.headers.get("vary") ?? "", /X-InfBlog-Offline/i)
      }
    }
  }
  const result = await fetch(base + "/api/terminal/tech")
  if (result.status === 503)
    assert.equal(result.headers.get("cache-control"), "no-store")
  else {
    assert.equal(result.status, 200)
    assert.ok(Array.isArray(await result.json()))
  }
})
