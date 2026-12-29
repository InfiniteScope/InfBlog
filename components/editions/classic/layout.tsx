import { Shell, getShellData } from "@/components/layout/shell"
import { ClassicSidebar } from "@/components/layout/sidebar"
import { getSidebarAvatars } from "@/lib/friends"

export async function ClassicLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const [{ danmaku, posts, unreadCount }, friends] = await Promise.all([
    getShellData(),
    getSidebarAvatars(),
  ])
  return (
    <Shell
      posts={posts}
      unreadCount={unreadCount}
      sidebar={<ClassicSidebar danmaku={danmaku} friends={friends} />}
      mobileSidebar={
        <ClassicSidebar danmaku={danmaku} friends={friends} forceExpanded />
      }
    >
      {children}
    </Shell>
  )
}
