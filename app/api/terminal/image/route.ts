import { promises as fs } from "node:fs"
import { pictureInput, pictureFile, sizes } from "@/lib/reader-cache"

export const runtime = "nodejs"

function missing() {
  return new Response(null, {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  })
}

// This public endpoint never downloads, resizes or schedules work. It can
// only return PNGs from the offline index of published first-party articles.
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
    const data = await fs.readFile(file)
    if (
      data.readUInt32BE(1) !== 0x89504e47 ||
      data.readUInt32BE(5) !== 0x0d0a1a0a
    )
      return missing()
    const headers = {
      "Content-Type": "image/png",
      "Content-Length": String(data.length - 1),
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "public, max-age=300, no-transform",
      "X-InfBlog-Resized": data[0] ? "1" : "0",
      ETag: '"' + source.stamp + "-" + size + '"',
    }
    if (req.headers.get("if-none-match") === headers.ETag)
      return new Response(null, {
        status: 304,
        headers: {
          ETag: headers.ETag,
          "Cache-Control": headers["Cache-Control"],
        },
      })
    return new Response(
      new Uint8Array(data.buffer, data.byteOffset + 1, data.byteLength - 1),
      { headers }
    )
  } catch {
    return missing()
  }
}
