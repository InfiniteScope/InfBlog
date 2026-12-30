import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { readFileSync } from "node:fs"
import { getDocSlugs } from "@/lib/docs"
import { getPostSlugs } from "@/lib/mdx"
import { trackPostView } from "@/lib/post-stats"
import { createRateLimiter } from "@/lib/rate-limit"

// 只在内存内做短时限流。随机密钥随进程轮换，数据库只存按篇汇总的数字。
const salt = randomBytes(32)
const digest = (value: string) =>
  createHmac("sha256", salt).update(value).digest("hex")
const requests = createRateLimiter({ windowMs: 60_000, max: 90 })
const recent = createRateLimiter({ windowMs: 10_000, max: 1 })
const events = new Map<string, number>()
const ttl = 10 * 60_000
const purge = setInterval(() => {
  const now = Date.now()
  for (const [key, until] of events) {
    if (until <= now) events.delete(key)
  }
}, 60_000)
purge.unref()
const reply = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } })

function validReader(request: Request) {
  const file = process.env.INFBLOG_READER_VIEW_KEY_FILE
  const key = request.headers.get("x-infblog-reader")
  if (!file || !key || !/^[a-f0-9]{64}$/.test(key)) return false
  try {
    const expected = readFileSync(file, "utf8").trim()
    return (
      /^[a-f0-9]{64}$/.test(expected) &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(key))
    )
  } catch {
    return false
  }
}

export async function POST(request: Request) {
  if (
    request.headers.get("content-type")?.split(";")[0].trim() !==
    "application/json"
  )
    return reply(415)
  const length = Number(request.headers.get("content-length"))
  if (!Number.isSafeInteger(length) || length < 1 || length > 4096)
    return reply(413)
  const peer = digest(request.headers.get("x-real-ip") || "loopback")
  if (requests.limited(peer)) return reply(429)
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== "object" || Object.keys(body).length !== 4)
    return reply(400)
  const { folder, slug, source, eventId } = body
  if (
    (folder !== "posts" && folder !== "docs") ||
    (source !== "terminal" && source !== "native" && source !== "ssh") ||
    typeof eventId !== "string" ||
    !/^[0-9a-f]{32}$/.test(eventId) ||
    typeof slug !== "string" ||
    !slug ||
    Buffer.byteLength(slug) > 512 ||
    /[\\/\x00-\x1f]/.test(slug)
  )
    return reply(400)
  if (source === "ssh" && !validReader(request)) return reply(403)
  if (source !== "ssh" && request.headers.has("x-infblog-reader"))
    return reply(400)

  const type = folder === "posts" ? "post" : "doc"
  const token = digest(JSON.stringify([source, type, slug, eventId]))
  if ((events.get(token) ?? 0) > Date.now()) return reply(202)
  // 只允许公开目录中的名称，不把请求参数拼接成文件路径。
  const slugs = await (type === "post" ? getPostSlugs() : getDocSlugs())
  if (!slugs.includes(slug)) return reply(404)
  if ((events.get(token) ?? 0) > Date.now()) return reply(202)
  const bucket = digest(JSON.stringify([peer, source, type, slug]))
  // SSH 共用本机地址，按独立阅读会话去重，不按代理地址合并不同读者。
  if (source !== "ssh" && recent.limited(bucket)) return reply(202)
  if (events.size >= 8192) events.delete(events.keys().next().value!)
  events.set(token, Date.now() + ttl)
  try {
    await trackPostView(slug, type, source)
    return reply(204)
  } catch {
    events.delete(token)
    recent.clear(bucket)
    return reply(503)
  }
}
