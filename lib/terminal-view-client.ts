import type { Folder } from "@/components/editions/terminal/model"

// 与普通详情页共用标签页内的已读标记，记录本地去重状态，不发送账号、Cookie 或位置。
const viewed = new Set<string>()

export function trackTerminalRead(folder: Folder, slug: string) {
  if (folder !== "posts" && folder !== "docs") return
  const key = `viewed:${folder === "posts" ? "post" : "doc"}:${slug}`
  if (viewed.has(key)) return
  try {
    if (sessionStorage.getItem(key)) return
  } catch {
    // 禁用存储时只在当前文档内去重。
  }
  viewed.add(key)
  const eventId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0")
  ).join("")
  void fetch("/api/terminal/view", {
    method: "POST",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder, slug, source: "terminal", eventId }),
  })
    .then((res) => {
      if (!res.ok) {
        viewed.delete(key)
        return
      }
      try {
        sessionStorage.setItem(key, "1")
      } catch {
        // 内存标记仍生效。
      }
    })
    .catch(() => viewed.delete(key))
}
