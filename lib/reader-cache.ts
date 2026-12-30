import { createHash, randomUUID } from "node:crypto"
import { promises as fs } from "node:fs"
import path from "node:path"

export function cacheRoot() {
  return path.join(process.cwd(), ".next", "cache", "infblog-terminal-v1")
}

export function digest(...fields: string[]) {
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex")
}

// All callers supply a digest, never a path from a request or RSS item.
export function cachePath(area: "pictures" | "reading", key: string) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("invalid cache key")
  return path.join(cacheRoot(), area, key)
}

export async function writeCache(file: string, data: Buffer | string) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + "." + randomUUID()
  try {
    await fs.writeFile(tmp, data, { flag: "wx", mode: 0o600 })
    await fs.rename(tmp, file)
  } finally {
    await fs.unlink(tmp).catch(() => {})
  }
}

// Only the offline job writes files. Garbage collect deleted sources and interrupted writes.
export async function pruneCache(
  area: "pictures" | "reading",
  keep: Set<string>
) {
  const dir = path.join(cacheRoot(), area)
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!/^[a-f0-9]{64}(?:\.[a-f0-9-]{36})?$/.test(name)) continue
    const file = path.join(dir, name)
    if (!keep.has(file)) await fs.unlink(file).catch(() => {})
  }
}

export const sizes = [512, 1024, 1280] as const
export type PictureSize = (typeof sizes)[number]
export const pixels = {
  512: 128 << 10,
  1024: 512 << 10,
  1280: 768 << 10,
} as const
export const validSource =
  /^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.(?:[pP][nN][gG]|[jJ][pP][eE]?[gG]|[wW][eE][bB][pP])$/
export async function pictureInput(src: string) {
  if (!validSource.test(src)) return null
  const file = path.join(process.cwd(), "public", src)
  const stat = await fs.lstat(file, { bigint: true })
  if (!stat.isFile() || stat.size > 5 * 1024 * 1024 || stat.size < 1)
    return null
  // Uploads are immutable in normal use. A replacement or deletion must
  // invalidate the rendition even before the next scheduled refresh.
  const stamp = digest(
    src,
    String(stat.ino),
    String(stat.size),
    String(stat.ctimeNs),
    String(stat.mtimeNs)
  )
  return { file, stamp }
}

export function pictureFile(stamp: string, size: PictureSize) {
  return cachePath("pictures", digest(stamp, String(size)))
}

// Version the sidecar independently: a rollout can reuse already-rendered PNGs.
export function webpFile(stamp: string, size: PictureSize) {
  return cachePath("pictures", digest("vp8l-exact-v1", stamp, String(size)))
}

export function bareLosslessWebp(data: Buffer) {
  if (
    data.length < 25 ||
    data.toString("latin1", 0, 4) !== "RIFF" ||
    data.readUInt32LE(4) !== data.length - 8 ||
    data.toString("latin1", 8, 16) !== "WEBPVP8L" ||
    data[20] !== 0x2f
  )
    return false
  const len = data.readUInt32LE(16)
  return 20 + len + (len & 1) === data.length
}

type StoryKey = { id: string; url: string }
export function readingFile(folder: "tech" | "feed", item: StoryKey) {
  return cachePath("reading", digest(folder, item.id, item.url))
}

export type Reading = {
  kind: "article" | "summary" | "unavailable"
  content: string
}
export type SavedReading = Reading & { updated: number; checked: number }
export const hour = 3600000
export function plain(value: string) {
  return value
    .slice(0, 32000)
    .replace(
      /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
      ""
    )
    .trim()
}

export async function cachedStory(file: string): Promise<SavedReading | null> {
  try {
    const st = await fs.lstat(file)
    if (!st.isFile() || st.size > 196608) return null
    const data = JSON.parse(await fs.readFile(file, "utf8"))
    if (
      !["article", "summary", "unavailable"].includes(data.kind) ||
      typeof data.content !== "string" ||
      !Number.isSafeInteger(data.updated) ||
      !Number.isSafeInteger(data.checked) ||
      Date.now() - data.updated > 72 * hour
    )
      return null
    return { ...data, content: plain(data.content) }
  } catch {
    return null
  }
}

export async function readStory(
  folder: "tech" | "feed",
  item: StoryKey & { summary: string }
): Promise<Reading> {
  const saved = await cachedStory(readingFile(folder, item))
  if (saved?.content && saved.kind !== "unavailable")
    return { kind: saved.kind, content: saved.content }
  const summary = plain(item.summary)
  return summary
    ? { kind: "summary", content: summary }
    : { kind: "unavailable", content: "暂时未取得可阅读的正文，可查看原文。" }
}
