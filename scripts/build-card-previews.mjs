// Only generate derivatives from existing local post covers. Run before next build.
import { mkdir, readFile, readdir, lstat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import sharp from "sharp"

const posts = join(process.cwd(), "content", "posts")
const target = join(process.cwd(), "public", "card-previews")
const covers = new Set()
for (const file of await readdir(posts)) {
  if (!file.endsWith(".mdx")) continue
  const source = await readFile(join(posts, file), "utf8")
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(
    source
  )?.[1]
  const name = header?.match(
    /^coverImage:[ \t]*['"]?\/uploads\/([a-z0-9_-]+\.(?:png|jpe?g|webp))['"]?[ \t]*\r?$/im
  )?.[1]
  if (name) covers.add(name)
}
await mkdir(target, { recursive: true })
sharp.cache(false)
sharp.concurrency(1)
let created = 0,
  before = 0,
  after = 0
for (const name of covers) {
  const src = join(process.cwd(), "public", "uploads", name)
  try {
    const original = await lstat(src)
    if (!original.isFile()) continue
    const img = sharp(src, { limitInputPixels: 40_000_000 })
    if (((await img.metadata()).pages ?? 1) > 1) continue
    const preview = await img
      .rotate()
      .resize({
        width: 640,
        height: 640,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 78, effort: 4 })
      .toBuffer()
    const existing = join(
      process.cwd(),
      "public",
      "uploads",
      name.replace(/\.[^.]+$/, ".webp")
    )
    const variant = await lstat(existing).catch(() => null)
    const current = variant?.isFile() ? variant.size : original.size
    if (preview.length >= current) continue
    await writeFile(join(target, name + ".webp"), preview, {
      flag: "wx",
      mode: 0o644,
    })
    created++
    before += current
    after += preview.length
  } catch (error) {
    if (error.code !== "EEXIST")
      console.warn("跳过封面", name, error.code ?? "无法转换")
  }
}
console.log({ covers: covers.size, created, before, after })
