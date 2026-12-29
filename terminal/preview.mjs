// Local-only preview. Keep both services tied to the foreground launcher.
import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { once } from "node:events"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  watchFile,
  writeFileSync,
} from "node:fs"
import { createConnection } from "node:net"
import { resolve } from "node:path"
import { setTimeout as delay } from "node:timers/promises"

const here = import.meta.dirname
const root = resolve(here, "..")
const runtime = resolve(here, ".preview")
const reader = resolve(
  here,
  process.platform === "win32" ? "infblog.exe" : "infblog"
)
const host = "127.0.0.1"
const webPort = 3287
const readerPort = 2333
const base = `http://${host}:${webPort}`
const endpoint = `read@${host}:${readerPort}`
const buildFile = resolve(root, ".next/BUILD_ID")
const readyFile = resolve(runtime, "ready.json")
const stop = resolve(runtime, "stop")
const keyFile = resolve(runtime, "host-key-path")
const services = []
const mode = process.argv[2]
const fingerprintPattern = /^SHA256:[a-zA-Z0-9+/]{43}$/

// Only the paths needed by the reader's runtime and dedicated host key.
export function readerEnv(env) {
  const allowed =
    /^(HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|TEMP|TMP|TMPDIR|XDG_CONFIG_HOME|XDG_CACHE_HOME)$/i
  return Object.fromEntries(
    Object.entries(env).filter(([k]) => allowed.test(k))
  )
}

function listening(port) {
  return new Promise((ok) => {
    const socket = createConnection(port, host)
    socket.setTimeout(3000, () => {
      socket.destroy()
      ok(true) // Unknown state. Do not assume this port is free.
    })
    socket.once("connect", () => {
      socket.destroy()
      ok(true)
    })
    socket.once("error", (err) => ok(err.code !== "ECONNREFUSED"))
  })
}

function ports() {
  return Promise.all([listening(webPort), listening(readerPort)])
}

async function stopPreview() {
  // Older launchers watch the same marker every 500ms and have no ready file.
  const legacy = !existsSync(readyFile)
  writeFileSync(stop, String(Date.now()))
  const deadline = Date.now() + 8000
  if (legacy) await delay(600)
  do {
    if (!(await ports()).some(Boolean)) return
    await delay(120)
  } while (Date.now() < deadline)
  throw new Error("端口未释放，请检查原预览窗口或其他占用程序。")
}

function readReady() {
  try {
    return JSON.parse(readFileSync(readyFile, "utf8"))
  } catch {
    return null
  }
}

// Signal zero only checks liveness. Never terminate a process by port or PID.
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export function currentPreview(state, build, isAlive = alive) {
  return (
    state?.build === build &&
    !!build &&
    state.webPort === webPort &&
    state.readerPort === readerPort &&
    typeof state.fingerprint === "string" &&
    fingerprintPattern.test(state.fingerprint) &&
    [state.pid, state.webPid, state.readerPid].every(isAlive)
  )
}

// Match the running page to both the local build and the Go child's fingerprint.
export async function verifyPreview(state, request = fetch) {
  const options = { signal: AbortSignal.timeout(2500), redirect: "error" }
  const [page, index] = await Promise.all([
    request(base + "/terminal", options),
    request(base + "/api/terminal/posts", options),
  ])
  if (!page.ok || !index.ok) throw new Error("终端页面或文章目录不可用")
  const [html, entries] = await Promise.all([page.text(), index.json()])
  const data = html.match(
    /<script[^>]* id="__NEXT_DATA__"[^>]*>([^<]*)<\/script>/
  )
  const next = data && JSON.parse(data[1])
  const ssh = next?.props?.pageProps?.ssh
  if (
    next?.buildId !== state.build ||
    next.page !== "/terminal" ||
    ssh?.fingerprint !== state.fingerprint ||
    !ssh.command?.endsWith(` -p ${readerPort} read@${host}`)
  )
    throw new Error("预览构建、阅读器地址或指纹不匹配")
  if (
    !Array.isArray(entries) ||
    !entries.every(
      (p) =>
        typeof p?.id === "string" &&
        typeof p.title === "string" &&
        typeof p.url === "string"
    )
  )
    throw new Error("文章目录格式有误")
}

function start(file, args, env) {
  const child = spawn(file, args, {
    cwd: root,
    env,
    windowsHide: true,
    stdio: ["ignore", "inherit", "pipe"],
  })
  services.push(child)
  child.stderr.on("data", (chunk) => process.stderr.write(chunk))
  child.once("error", fail)
  child.once("exit", (code) => fail(new Error(file + " 退出，状态 " + code)))
  return child
}

function shutdown(code = 0) {
  if (services.length && readReady()?.pid === process.pid) {
    try {
      unlinkSync(readyFile)
    } catch {
      // A stale ready file alone can never authorize reuse.
    }
  }
  for (const child of services) {
    if (child.exitCode === null && !child.killed) child.kill()
  }
  process.exit(code)
}

function fail(error) {
  console.error("InfBlog · " + error.message)
  shutdown(1)
}

// Read the public key directly from the subprocess we launched. Never
// bootstrap trust from a network reply or overwrite an existing identity.
export function previewIdentity(log, fingerprint) {
  const match =
    /^InfBlog public key ([a-zA-Z0-9@.\-]+) ([A-Za-z0-9+/]+={0,2})\r?$/m.exec(
      log
    )
  if (!match) throw new Error("缺少阅读器公钥，请重新构建阅读器。")
  const [, algorithm, encoded] = match
  const digest = createHash("sha256")
    .update(Buffer.from(encoded, "base64"))
    .digest("base64")
    .replace(/=+$/, "")
  if ("SHA256:" + digest !== fingerprint)
    throw new Error("阅读器公钥和指纹不一致。")
  return "[" + host + "]:" + readerPort + " " + algorithm + " " + encoded
}

function pinLocalReader(log, fingerprint) {
  const identity = previewIdentity(log, fingerprint)
  const path = resolve(runtime, "known_hosts")
  if (!existsSync(path)) {
    writeFileSync(path, identity + "\n", { flag: "wx", mode: 0o600 })
  } else if (readFileSync(path, "utf8").trim() !== identity) {
    throw new Error("本机阅读器身份已变化，请先核对原专用密钥和主机指纹。")
  }
}

async function showPreview(fingerprint) {
  console.log(
    `${base}/terminal\nSSH 主机指纹 ${fingerprint}\n首次连接请核对指纹，若不符请取消。`
  )
  const args = [
    "-F",
    "none",
    "-t",
    "-ax",
    "-o",
    "ClearAllForwardings=yes",
    "-o",
    "PreferredAuthentications=none",
    "-o",
    "ConnectTimeout=40",
    "-p",
    String(readerPort),
    "read@" + host,
  ]
  if (mode !== "--connect") {
    console.log(`ssh ${args.join(" ")}\n按 Ctrl+C 停止预览。`)
    return
  }
  args.unshift(
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "UserKnownHostsFile=.preview/known_hosts"
  )
  const ssh = spawn("ssh", args, { cwd: here, stdio: "inherit" })
  services.push(ssh)
  const [code] = await once(ssh, "exit")
  shutdown(code ?? 1)
}

async function main() {
  mkdirSync(runtime, { recursive: true, mode: 0o700 })
  if (mode === "--stop") return stopPreview()
  if (mode && mode !== "--connect")
    throw new Error("用法：node terminal/preview.mjs [--connect | --stop]")
  if (!existsSync(buildFile))
    throw new Error("请先在项目根目录运行 pnpm build。")
  const build = readFileSync(buildFile, "utf8").trim()
  const [webUp, readerUp] = await ports()
  if (webUp || readerUp) {
    const state = readReady()
    if (
      webUp &&
      readerUp &&
      mode === "--connect" &&
      currentPreview(state, build)
    ) {
      await verifyPreview(state)
      return showPreview(state.fingerprint)
    }
    const busy = [webUp && webPort, readerUp && readerPort].filter(Boolean)
    throw new Error(
      `端口 ${busy.join("、")} 已占用。若是旧预览，请先运行 node terminal/preview.mjs --stop 再重试。`
    )
  }
  if (!existsSync(reader))
    throw new Error("缺少终端程序，请参见 terminal/README.md 的构建说明。")

  process.once("SIGINT", () => shutdown())
  process.once("SIGTERM", () => shutdown())
  // The stop marker is local to this project. Never terminate a process found by port or PID.
  if (!existsSync(stop)) writeFileSync(stop, "")
  watchFile(stop, { interval: 150 }, () => shutdown())
  const args = [
    "serve",
    "-print-host-key",
    "-no-color=false",
    "-base",
    base,
    "-listen",
    `${host}:${readerPort}`,
    "-cache=",
  ]
  // Optional per-machine reference to an existing application key. Never import a login key.
  if (existsSync(keyFile)) {
    const key = readFileSync(keyFile, "utf8").trim()
    if (!key || !existsSync(key))
      throw new Error("指定的阅读器主机密钥不存在，请先核对路径。")
    args.push("-host-key", key)
  }
  const app = start(reader, args, readerEnv(process.env))
  let log = ""
  app.stderr.setEncoding("utf8")
  app.stderr.on("data", (chunk) => {
    log = (log + chunk).slice(-4096)
  })
  for (let i = 0; i < 100 && !/SHA256:[a-zA-Z0-9+/]{43}/.test(log); i++)
    await delay(80)
  const fingerprint = log.match(/SHA256:[a-zA-Z0-9+/]{43}/)?.[0]
  if (!fingerprint) throw new Error("未能获取本机阅读器指纹。")
  pinLocalReader(log, fingerprint)
  const web = start(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      host,
      "-p",
      String(webPort),
    ],
    {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      FRIEND_FEED_AUTO_SYNC: "0",
      AUTH_TRUST_HOST: "true",
      INFBLOG_READER_SSH: endpoint,
      INFBLOG_READER_FINGERPRINT: fingerprint,
      GLANCE_API_BASE:
        process.env.GLANCE_API_BASE ||
        "https://infinitescope.site/api/v1/digest",
    }
  )
  const state = {
    pid: process.pid,
    webPid: web.pid,
    readerPid: app.pid,
    build,
    webPort,
    readerPort,
    fingerprint,
  }
  const deadline = Date.now() + 20000
  let lastError
  do {
    try {
      await verifyPreview(state)
    } catch (error) {
      lastError = error
      await delay(200)
      continue
    }
    writeFileSync(readyFile, JSON.stringify(state), { mode: 0o600 })
    return showPreview(fingerprint)
  } while (Date.now() < deadline)
  throw new Error("本机博客未就绪，请检查构建和数据库。" + lastError.message)
}

if (import.meta.main ?? resolve(process.argv[1] ?? "") === import.meta.filename)
  main().catch(fail)
