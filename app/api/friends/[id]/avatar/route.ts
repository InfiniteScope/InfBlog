import { prisma } from "@/lib/prisma"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)
    return new Response(null, { status: 404 })
  // 此处只读已转换过的图片，不接受外部图像地址，不在访客请求里触发同步。
  const site = await prisma.friendLink.findUnique({
    where: { id: Number(id) },
    select: { avatarData: true, avatarHash: true },
  })
  if (!site?.avatarData || !site.avatarHash)
    return new Response(null, { status: 404 })
  const versioned =
    new URL(request.url).searchParams.get("v") === site.avatarHash
  const headers = {
    "Content-Type": "image/webp",
    "Cache-Control": versioned
      ? "public, max-age=2592000, immutable"
      : "public, max-age=60",
    "X-Content-Type-Options": "nosniff",
    ETag: `"${site.avatarHash}"`,
  }
  if (request.headers.get("if-none-match") === headers.ETag) {
    return new Response(null, { status: 304, headers })
  }
  return new Response(new Uint8Array(site.avatarData), { headers })
}
