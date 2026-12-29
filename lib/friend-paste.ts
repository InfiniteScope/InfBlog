const labels = {
  name: [
    "名称",
    "站名",
    "昵称",
    "网站名称",
    "博客名称",
    "站点名称",
    "name",
    "title",
  ],
  url: [
    "地址",
    "网址",
    "链接",
    "站点地址",
    "博客地址",
    "网站地址",
    "url",
    "link",
  ],
  note: [
    "简介",
    "介绍",
    "一句话介绍",
    "描述",
    "签名",
    "bio",
    "note",
    "description",
    "desc",
  ],
  avatarUrl: ["头像", "头像地址", "图标", "avatar", "avatarUrl", "logo"],
  topics: ["主题", "标签", "topics", "tags"],
  feedUrl: ["订阅", "订阅地址", "RSS 地址", "RSS", "Atom", "feed", "feedUrl"],
}

type Key = keyof typeof labels
const normalize = (label: string) => label.replace(/\s+/g, "").toLowerCase()
const keys = new Map<string, Key>()
for (const key of Object.keys(labels) as Key[]) {
  for (const label of labels[key]) keys.set(normalize(label), key)
}

// 只提取明确标注的非空值，未提供的字段和订阅开关沿用编辑中的值。
export function parseFriendPaste(text: string) {
  const patch: Partial<Record<Key, string>> = {}
  function add(label: string, value: unknown) {
    const key = keys.get(normalize(label))
    if (!key || typeof value !== "string" || !value.trim()) return
    if (patch[key] && patch[key] !== value.trim())
      throw new Error(`「${labels[key][0]}」有多个值，请每次填写一个站点`)
    patch[key] = value.trim()
  }

  if (text.trimStart().startsWith("{")) {
    let data: Record<string, unknown>
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error("请检查 JSON 格式，或改用每行一项的文本")
    }
    for (const [key, value] of Object.entries(data)) add(key, value)
  } else {
    for (const line of text.split(/\r?\n/)) {
      const match = line.trim().match(/^(?:[-*•]\s*)?([^:：]+)[:：]\s*(.+)$/u)
      if (match) add(match[1], match[2])
    }
  }
  if (!Object.keys(patch).length)
    throw new Error("没有识别出资料，请参照示例填写")
  return patch
}
