import fs from "node:fs/promises"
import path from "node:path"
import sharp from "sharp"
import { unified } from "unified"
import remarkParse from "remark-parse"
import { visit } from "unist-util-visit"
import { terminalMarkdown } from "./terminal-markdown"
import {
  cachePath,
  bareLosslessWebp,
  webpFile,
  digest,
  pictureInput,
  pictureFile,
  pixels,
  sizes,
  pruneCache,
  writeCache,
  validSource,
  type PictureSize,
} from "./reader-cache"

const parser = unified().use(remarkParse).freeze()
const maxFile = 2 * 1024 * 1024
const maxBytes = 128 * 1024 * 1024

export function imageSources(source: string) {
  const urls = new Set<string>()
  const refs = new Set<string>()
  const root = parser.parse(terminalMarkdown(source))
  visit(root, "imageReference", (n) => {
    refs.add(n.identifier)
  })
  visit(root, (n) => {
    if (
      n.type === "image" ||
      (n.type === "definition" && refs.has(n.identifier))
    ) {
      if (validSource.test(n.url)) urls.add(n.url)
    }
  })
  return [...urls]
}

// Re-parse only changed documents, including updates with inline images.
async function publishedImages(keep: Set<string>) {
  const sources = new Set<string>()
  for (const folder of ["posts", "updates", "docs"]) {
    const dir = path.join(process.cwd(), "content", folder)
    for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith(".mdx")) continue
      const file = path.join(dir, ent.name)
      const st = await fs.lstat(file, { bigint: true })
      if (!st.isFile() || st.size > maxFile) continue
      const key = cachePath(
        "pictures",
        digest(
          "doc",
          folder,
          ent.name,
          String(st.ctimeNs),
          String(st.mtimeNs),
          String(st.size)
        )
      )
      let paths: string[]
      try {
        paths = JSON.parse(await fs.readFile(key, "utf8"))
        if (!Array.isArray(paths)) throw Error()
      } catch {
        const text = await fs.readFile(file, "utf8")
        // Untrusted metadata must never select a frontmatter execution engine.
        const source = text.replace(
          /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,
          ""
        )
        paths = source.includes("/uploads/")
          ? imageSources(source).slice(0, 200)
          : []
        await writeCache(key, JSON.stringify(paths))
      }
      keep.add(key)
      for (const src of paths)
        if (
          typeof src === "string" &&
          validSource.test(src) &&
          sources.size < 1000
        )
          sources.add(src)
    }
  }
  return sources
}

export async function renderPicture(data: Buffer, size: PictureSize) {
  const img = sharp(data, {
    limitInputPixels: 4096 * 4096,
    failOn: "error",
    sequentialRead: true,
  })
  const meta = await img.metadata()
  if (
    !["png", "webp", "jpeg"].includes(meta.format) ||
    (meta.pages ?? 1) > 1 ||
    !meta.width ||
    !meta.height
  )
    throw Error("unsupported")
  const w = meta.width,
    h = meta.height
  const scale = Math.min(
    1,
    size / Math.max(w, h),
    Math.sqrt(pixels[size] / (w * h))
  )
  const side = Math.max(1, Math.floor(Math.max(w, h) * scale))
  const { data: png, info } = await img
    .autoOrient()
    .resize({
      width: side,
      height: side,
      fit: "inside",
      withoutEnlargement: true,
      kernel: "lanczos3",
    })
    .png({ compressionLevel: 5, adaptiveFiltering: true })
    .toBuffer({ resolveWithObject: true })
  if (png.length > maxFile || info.width * info.height > pixels[size] + size)
    throw Error("oversize")
  return Buffer.concat([Buffer.from([scale < 1 ? 1 : 0]), png])
}

// Encode from the exact PNG, never from a second resize. Preserve even RGB
// under fully transparent pixels. An empty sidecar records a deliberate skip.
async function losslessVariant(png: Buffer, size: PictureSize) {
  const input = png.subarray(1)
  const options = {
    limitInputPixels: pixels[size] + size,
    failOn: "error" as const,
  }
  const encoded = await sharp(input, options)
    .webp({ lossless: true, exact: true, effort: 2 })
    .toBuffer()
  if (encoded.length >= input.length || !bareLosslessWebp(encoded))
    return Buffer.alloc(0)
  const unpack = (data: Buffer) =>
    sharp(data, options)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
  const base = await unpack(input)
  const decoded = await unpack(encoded)
  if (
    base.info.width !== decoded.info.width ||
    base.info.height !== decoded.info.height ||
    !base.data.equals(decoded.data)
  )
    return Buffer.alloc(0)
  return Buffer.concat([png.subarray(0, 1), encoded])
}

type Rendition = { png: string; webp: string; size: PictureSize; bytes: number }

// First reserve the space needed by all legacy PNGs. Prefer 1280 when only
// some variants can fit. Work serially and never hold several decoded photos.
async function addVariants(
  renditions: Rendition[],
  keep: Set<string>,
  remaining: number
) {
  const stats = { webpCreated: 0, webpReused: 0, webpSkipped: 0, webpBytes: 0 }
  renditions.sort((a, b) => b.size - a.size)
  const pending: Rendition[] = []
  for (const item of renditions) {
    const st = await fs.lstat(item.webp).catch(() => null)
    if (
      !st?.isFile() ||
      st.size >= item.bytes ||
      (st.size > 0 && st.size < 26)
    ) {
      pending.push(item)
      continue
    }
    if (stats.webpBytes + st.size <= remaining) {
      keep.add(item.webp)
      stats.webpBytes += st.size
      if (st.size) stats.webpReused++
      else stats.webpSkipped++
    } else stats.webpSkipped++
  }
  await pruneCache("pictures", keep)
  for (const item of pending) {
    // Reserve the full PNG size before encoding to avoid repeating work when
    // the disk budget is exhausted.
    if (stats.webpBytes + item.bytes > remaining) {
      stats.webpSkipped++
      continue
    }
    try {
      const candidate = await losslessVariant(
        await fs.readFile(item.png),
        item.size
      )
      await writeCache(item.webp, candidate)
      stats.webpBytes += candidate.length
      if (candidate.length) stats.webpCreated++
      else stats.webpSkipped++
    } catch {
      stats.webpSkipped++
    }
  }
  return stats
}

export async function preparePictures() {
  sharp.concurrency(1)
  sharp.cache(false)
  const keep = new Set<string>()
  const sources = await publishedImages(keep)
  const renditions: Rendition[] = []
  let bytes = 0,
    created = 0,
    reused = 0,
    skipped = 0
  for (const src of sources) {
    try {
      const source = await pictureInput(src)
      if (!source) {
        skipped++
        continue
      }
      let input: Buffer | undefined
      for (const size of sizes) {
        const out = pictureFile(source.stamp, size)
        const webp = webpFile(source.stamp, size)
        const st = await fs.lstat(out).catch(() => null)
        if (
          st?.isFile() &&
          st.size <= maxFile + 1 &&
          st.size + bytes <= maxBytes
        ) {
          keep.add(out)
          bytes += st.size
          renditions.push({ png: out, webp, size, bytes: st.size })
          reused++
          continue
        }
        if (bytes >= maxBytes) {
          skipped++
          continue
        }
        input ??= await fs.readFile(source.file)
        if (input.length > 5 * 1024 * 1024) break
        const data = await renderPicture(input, size)
        if (bytes + data.length > maxBytes) {
          skipped++
          continue
        }
        await writeCache(out, data)
        keep.add(out)
        bytes += data.length
        renditions.push({ png: out, webp, size, bytes: data.length })
        created++
      }
    } catch {
      skipped++
    }
  }
  const variants = await addVariants(renditions, keep, maxBytes - bytes)
  return {
    pictures: sources.size,
    created,
    reused,
    skipped,
    bytes,
    ...variants,
  }
}
