import assert from "node:assert/strict"
import test from "node:test"
import { createHash } from "node:crypto"
import {
  previewIdentity,
  currentPreview,
  readerEnv,
  verifyPreview,
} from "./preview.mjs"

const state = {
  pid: 10,
  webPid: 11,
  readerPid: 12,
  webPort: 3287,
  readerPort: 2333,
  build: "current",
  fingerprint: "SHA256:" + "A".repeat(43),
}

test("复用需要同一构建、两个端口、完整指纹和三个存活的进程", () => {
  const ready = (patch) =>
    currentPreview({ ...state, ...patch }, state.build, (pid) =>
      [10, 11, 12].includes(pid)
    )
  assert.ok(ready({}))
  for (const patch of [
    { build: "old" },
    { readerPort: 22 },
    { webPort: 3000 },
    { pid: 0 },
    { webPid: 13 },
    { readerPid: null },
    { fingerprint: "SHA256:short" },
  ])
    assert.equal(ready(patch), false)
  assert.equal(currentPreview(null, state.build), false)
})

test("阅读器仅继承系统与用户目录环境变量", () => {
  const dirs = { SystemRoot: "windows", APPDATA: "config", HOME: "home" }
  assert.deepEqual(
    readerEnv({
      ...dirs,
      AUTH_SECRET: "unused",
      DATABASE_URL: "unused",
      HTTPS_PROXY: "unused",
      SSH_AUTH_SOCK: "unused",
    }),
    dirs
  )
})

test("网页和实际 API 同时通过校验才允许连接", async () => {
  const command = "ssh -t -p 2333 read@127.0.0.1"
  const article = { title: "测试", id: "test", url: "/blog/test" }
  const check = (patch = {}) => {
    const data = {
      buildId: patch.build ?? state.build,
      page: "/terminal",
      props: {
        pageProps: {
          ssh: {
            fingerprint: patch.fingerprint ?? state.fingerprint,
            command: patch.command ?? command,
          },
        },
      },
    }
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`
    return verifyPreview(state, async (url, options) => {
      assert.equal(options.redirect, "error")
      assert.ok(options.signal instanceof AbortSignal)
      if (url === "http://127.0.0.1:3287/terminal") return new Response(html)
      assert.equal(url, "http://127.0.0.1:3287/api/terminal/posts")
      return Response.json(patch.entries ?? [article], {
        status: patch.status ?? 200,
      })
    })
  }
  await check()
  await check({ entries: [] })
  await assert.rejects(check({ build: "old" }), /不匹配/)
  await assert.rejects(
    check({ fingerprint: "SHA256:" + "B".repeat(43) }),
    /不匹配/
  )
  await assert.rejects(check({ command: "ssh -p 22 read@127.0.0.1" }), /不匹配/)
  await assert.rejects(check({ entries: [{}] }), /目录格式/)
  await assert.rejects(check({ status: 503 }), /不可用/)
})

test("预览仅采纳启动进程给出的匹配公钥，不能注入其他主机记录", () => {
  const blob = Buffer.from("sample-key")
  const pin =
    "SHA256:" +
    createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")
  const key = "ssh-ed25519 " + blob.toString("base64")
  const log = "InfBlog public key " + key + "\nInfBlog · SSH"
  assert.equal(previewIdentity(log, pin), "[127.0.0.1]:2333 " + key)
  assert.throws(() => previewIdentity(log, state.fingerprint))
  assert.throws(() =>
    previewIdentity(log.replace("ssh-ed25519", "* ssh-ed25519"), pin)
  )
  assert.throws(() => previewIdentity("", pin))
})
