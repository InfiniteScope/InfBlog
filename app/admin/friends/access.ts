import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"

// 登录会话在用户已删除或查库失败时可能仍携带旧角色，管理入口需要核实当前账户。
export async function isFriendLinkOwner() {
  const session = await auth()
  if (!session?.user?.id || session.user.role !== "OWNER") return false

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  return user?.role === "OWNER"
}
