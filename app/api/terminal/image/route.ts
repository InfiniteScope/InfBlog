import { promises as fs } from "node:fs"
import {
  bareLosslessWebp,
  pictureInput,
  pictureFile,
  sizes,
  webpFile,
} from "@/lib/reader-cache"

export const runtime = "nodejs"

function missing() {
  return new Response(null, {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  })
}

// A wildcard alone isn't sufficient: older clients only decode the PNG variant.
function acceptsWebp(accept: string | null) {
  return (accept ?? "").split(",").some((range) => {
    const [type, ...params] = range
      .toLowerCase()
      .split(";")
      .map((x) => x.trim())
    if (type !== "image/webp") return false
    return params.every((p) => {
      if (!/^q\s*=/.test(p)) return true
      const quality = Number(p.slice(p.indexOf("=") + 1))
      return quality > 0 && quality <= 1
    })
  })
}

async function readSmallerWebp(file: string, pngBytes: number) {
  try {
    const st = await fs.lstat(file)
    if (!st.isFile() || st.size < 26 || st.size >= pngBytes) return null
    const data = await fs.readFile(file)
    return data.length === st.size && bareLosslessWebp(data.subarray(1))
      ? data
      : null
  } catch {
    return null
  }
}

// Never download, resize or schedule work in this public request.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams
  const size = sizes.find((s) => String(s) === params.get("size"))
  if (!size) return missing()
  try {
    const source = await pictureInput(params.get("src") ?? "")
    if (!source) return missing()
    const file = pictureFile(source.stamp, size)
    const st = await fs.lstat(file)
    if (!st.isFile() || st.size < 32 || st.size > 2 * 1024 * 1024 + 1)
      return missing()
    const auto = params.get("format") === "auto"
    const webp =
      auto && acceptsWebp(req.headers.get("accept"))
        ? await readSmallerWebp(webpFile(source.stamp, size), st.size)
        : null
    const data = webp ?? (await fs.readFile(file))
    if (
      !webp &&
      (data.readUInt32BE(1) !== 0x89504e47 ||
        data.readUInt32BE(5) !== 0x0d0a1a0a)
    )
      return missing()
    const cacheHeaders = {
      "Cache-Control": "public, max-age=300, no-transform",
      ...(auto ? { Vary: "Accept" } : {}),
      ETag: '"' + source.stamp + "-" + size + (webp ? "-vp8l-v1" : "") + '"',
    }
    if (req.headers.get("if-none-match") === cacheHeaders.ETag)
      return new Response(null, { status: 304, headers: cacheHeaders })
    return new Response(
      new Uint8Array(data.buffer, data.byteOffset + 1, data.byteLength - 1),
      {
        headers: {
          ...cacheHeaders,
          "Content-Type": webp ? "image/webp" : "image/png",
          "Content-Length": String(data.length - 1),
          "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-InfBlog-Resized": data[0] ? "1" : "0",
        },
      }
    )
  } catch {
    return missing()
  }
}
