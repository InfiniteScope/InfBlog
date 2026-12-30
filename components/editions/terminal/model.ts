export const folders = {
  posts: "博客文章",
  updates: "网站动态",
  tech: "科技快报",
  docs: "文库档案",
  feed: "友链动态",
  friends: "友链名录",
} as const

export type Folder = keyof typeof folders
export const sections = Object.keys(folders) as Folder[]
export function isStory(folder: Folder): folder is "feed" | "tech" {
  return folder === "feed" || folder === "tech"
}
export function isFolder(value: string): value is Folder {
  return Object.hasOwn(folders, value)
}

export interface Entry {
  id: string
  title: string
  url: string
  date: string
  summary: string
  tags: string[]
  detail: string
}

// 目录和正文分开加载，只把当前条目的 ID 交给本站，不跟随重定向。
export async function fetchBody(
  folder: Folder,
  id: string,
  signal: AbortSignal
) {
  const response = await fetch(
    "/api/terminal/" + folder + "?slug=" + encodeURIComponent(id),
    {
      signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
    }
  )
  if (!response.ok) throw Error()
  const { content, kind }: { content: unknown; kind?: unknown } =
    await response.json()
  if (typeof content !== "string") throw Error()
  return { content, kind }
}

export type Catalog = Partial<Record<Folder, Entry[]>>
export type Pane = {
  id: number
  folder: Folder
  index: number
  filter: string
  focus: "folders" | "files" | "preview" | "reader"
}
export type Workspace = {
  id: number
  panes: Pane[]
  current: number
  direction: "columns" | "rows"
  zoom: boolean
}

export const initialPane = (id: number, folder: Folder): Pane => ({
  id,
  folder,
  focus: "files",
  index: 0,
  filter: "",
})
export function newTab(id: number, folder: Folder): Workspace {
  return {
    id,
    panes: [initialPane(id, folder)],
    current: 0,
    direction: "columns",
    zoom: false,
  }
}
export function visible(rows: Entry[], text: string) {
  const query = text.trim().toLowerCase()
  return query
    ? rows.filter((row) =>
        [row.title, row.detail, ...row.tags]
          .join(" ")
          .toLowerCase()
          .includes(query)
      )
    : rows
}
export function folderFor(input: string) {
  const value = input.trim().replace(/^~?\//, "").replace(/\/$/, "")
  if (value === "blog") return "posts"
  if (value === "digest") return "tech"
  return sections.find((key) => key === value || folders[key] === value)
}
export const commands = [
  "ls",
  "cd",
  "open",
  "cat",
  "find",
  "split",
  "vsplit",
  "tab",
  "close",
  "zoom",
  "help",
  "ssh",
  "exit",
  ...sections,
]
export function complete(input: string) {
  const start = input.replace(/^\s+/, "")
  const cd = /^(cd|ls) +/.exec(start)
  const prefix = cd?.[0] ?? ""
  const key = start.slice(prefix.length)
  const options = cd ? sections : commands
  const match = options.filter((k) => k.startsWith(key))
  return match.length === 1 ? prefix + match[0] : input
}

// URL 安全的 UTF-8 标识，包含空格或引号的文章标题也只能产生一个命令行参数。
export function terminalLocation(folder: Folder, id?: string, progress = 0) {
  if (!id || !["posts", "updates", "docs"].includes(folder)) return folder
  const raw = new TextEncoder().encode(id)
  if (raw.length > 512) return folder
  const token = btoa(String.fromCharCode(...raw))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")
  const offset = Math.round(Math.min(1, Math.max(0, progress)) * 1000)
  return folder + "/@" + token + (offset > 0 ? "~" + offset : "")
}
