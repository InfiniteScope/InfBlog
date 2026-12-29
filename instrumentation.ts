export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    process.env.FRIEND_FEED_AUTO_SYNC !== "0"
  ) {
    // next start 是常驻 Node 进程。首轮避开启动，之后只查达到刷新间隔的站点。
    const state = globalThis as typeof globalThis & {
      friendFeedTimer?: NodeJS.Timeout
    }
    if (state.friendFeedTimer) return
    const tick = async () => {
      try {
        const { syncFriendFeeds } = await import("./lib/friend-feed-sync")
        await syncFriendFeeds()
      } catch {
        console.error("[friends] 无法运行订阅同步，请检查数据库迁移状态")
      } finally {
        state.friendFeedTimer = setTimeout(tick, 5 * 60_000).unref()
      }
    }
    state.friendFeedTimer = setTimeout(tick, 15_000).unref()
  }
}
