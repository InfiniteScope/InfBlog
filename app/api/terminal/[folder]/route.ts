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
    return NextResponse.json({ content }, {
      headers: { "cache-control": "no-store" },
    })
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
