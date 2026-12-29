import { Shell, getShellData } from "@/components/layout/shell"
import { ExploreSidebar, ExploreSky } from "@/components/layout/sidebar"
import { getFriendLinks } from "@/lib/friends"

export async function ExploreLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const [{ danmaku, posts, unreadCount }, friends] = await Promise.all([
    getShellData(),
    getFriendLinks(),
  ])
  return (
    <Shell
      backdrop={<ExploreSky />}
      posts={posts}
      unreadCount={unreadCount}
      sidebar={<ExploreSidebar danmaku={danmaku} friends={friends} />}
      mobileSidebar={
        <ExploreSidebar danmaku={danmaku} friends={friends} forceExpanded />
      }
    >
      {children}
    </Shell>
  )
}
