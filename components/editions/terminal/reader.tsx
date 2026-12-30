import { createContext, memo, useContext, useState, useEffect } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { trackTerminalRead } from "@/lib/terminal-view-client"
import { ImageGallery, OpenImage } from "./image-gallery"
import type { Entry, Folder } from "./model"

const WithinLink = createContext(false)

export function ReaderImage({
  src,
  alt,
  page,
}: {
  src?: string
  alt?: string
  page: string
}) {
  const linked = useContext(WithinLink)
  const open = useContext(OpenImage)
  if (!src) return alt || null
  let url: URL
  const base = new URL(page)
  try {
    // 使用浏览器相同的 URL 规则解析 //、反斜杠和绝对地址，渲染时只用解析结果。
    url = new URL(src, base)
  } catch {
    return alt || null
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    return alt || null
  if (url.origin === base.origin) {
    const image = (
      <img
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        alt={alt ?? ""}
        src={url.href}
      />
    )
    // Markdown 中图片可能本身就是链接，保留这种链接的原始操作。
    if (linked || !open) return image
    return (
      <button
        type="button"
        data-terminal-image=""
        aria-haspopup="dialog"
        aria-label={alt ? "放大图片 " + alt : "放大图片"}
        onClick={(event) => open(event.currentTarget)}
      >
        {image}
      </button>
    )
  }
  if (linked) return alt || "外站图片"
  return (
    <a href={url.href} target="_blank" rel="noopener noreferrer">
      {alt || "查看外站图片"} ↗ {url.hostname}
    </a>
  )
}

function Reader({ folder, entry }: { folder: Folder; entry: Entry }) {
  const [body, setBody] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/terminal/" + folder + "?slug=" + encodeURIComponent(entry.id), {
      credentials: "omit",
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) throw Error()
        return r.json()
      })
      .then(({ content }) => {
        if (controller.signal.aborted) return
        if (typeof content !== "string") throw Error()
        setBody(content)
        try {
          if (content.trim() && content !== "请在原页面查看此内容。")
            trackTerminalRead(folder, entry.id)
        } catch {
          // 访客禁用统计所需的浏览器功能时，正文仍可正常显示。
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [folder, entry.id, attempt])
  if (failed)
    return (
      <p role="alert">
        正文暂时无法读取。
        <button
          onClick={() => {
            setFailed(false)
            setAttempt((n) => n + 1)
          }}
        >
          重试
        </button>
      </p>
    )
  if (body === null) return <p role="status">正在读取正文…</p>
  return (
    <ImageGallery>
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              <WithinLink.Provider value>{children}</WithinLink.Provider>
            </a>
          ),
          img: ({ src, alt }) => (
            <ReaderImage
              page={window.location.href}
              alt={alt}
              src={typeof src === "string" ? src : undefined}
            />
          ),
        }}
      >
        {body}
      </ReactMarkdown>
    </ImageGallery>
  )
}

// 键入命令或操作另一个窗格时，不重复解析长文章。
export default memo(Reader)
