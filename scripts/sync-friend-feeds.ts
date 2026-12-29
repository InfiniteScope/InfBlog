// pnpm exec tsx scripts/sync-friend-feeds.ts [--force]
import { syncFriendFeeds } from "../lib/friend-feed-sync"
import { prisma } from "../lib/prisma"

try {
  const results = await syncFriendFeeds(process.argv.includes("--force"))
  if (!results.length) console.log("暂无到期的友链订阅")
  for (const { name, ok, message } of results)
    console.log(ok ? "✓" : "·", name, message)
} finally {
  await prisma.$disconnect()
}
