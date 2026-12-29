import { NextResponse } from "next/server"
import { isFolder } from "@/components/editions/terminal/model"
import { terminalBody, terminalIndex } from "@/lib/terminal-data"

export async function GET(
  req: Request,
  { params }: { params: Promise<{ folder: string }> }
) {
  const { folder } = await params
  if (!isFolder(folder)) return new NextResponse(null, { status: 404 })
  const slug = new URL(req.url).searchParams.get("slug")
  if (slug !== null) {
    const content = await terminalBody(folder, slug)
    if (content === undefined) return new NextResponse(null, { status: 404 })
    // 仅启用了个人离线缓存的客户端可保存公开正文，网页和匿名 SSH 默认不留副本。
    const offline = req.headers.get("X-InfBlog-Offline") === "1"
    return NextResponse.json(
      { content },
      {
        headers: {
          "cache-control": offline ? "private, max-age=0" : "no-store",
          vary: "X-InfBlog-Offline",
        },
      }
    )
  }
  const items = await terminalIndex(folder)
  if (!items)
    return new NextResponse(null, {
      status: 503,
      headers: { "cache-control": "no-store" },
    })
  return NextResponse.json(items, {
    headers: { "cache-control": "public, max-age=30" },
  })
}
