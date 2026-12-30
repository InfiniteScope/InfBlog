import { createContext, memo, useContext, useState, useEffect } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import { FormulaScope } from "./formula-scope"
import { trackTerminalRead } from "@/lib/terminal-view-client"
import { ImageGallery, OpenImage } from "./image-gallery"
import { fetchBody, type Entry, type Folder } from "./model"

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
  const [miss, setMiss] = useState("")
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
    const preview =
      !url.search &&
      !url.hash &&
      miss !== url.href &&
      /^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp)$/i.test(
        url.pathname
      )
    const size = (width: number) =>
      "/api/terminal/image?src=" +
      encodeURIComponent(url.pathname) +
      "&size=" +
      width +
      "&format=auto"
    const image = (
      <img
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        alt={alt ?? ""}
        data-original={preview ? url.href : undefined}
        srcSet={
          preview
            ? [512, 1024, 1280].map((w) => size(w) + " " + w + "w").join(", ")
            : undefined
        }
        sizes={
          preview ? "(max-width: 872px) calc(100vw - 48px), 824px" : undefined
        }
        src={preview ? size(1024) : url.href}
        onError={preview ? () => setMiss(url.href) : undefined}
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
    fetchBody(folder, entry.id, controller.signal)
      .then(({ content }) => {
        if (controller.signal.aborted) return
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
    <ReaderMarkdown
      body={body}
      page={window.location.href}
      title={entry.title}
    />
  )
}

// 避免粘贴到 Markdown 的 ANSI 样式、OSC 超链接和其他控制符挤进正文。
// 只剥离真实控制字符，保留代码中的字面量 \x1b 等示例。
function cleanSource(source: string, title: string) {
  const markdown = source
    .replace(/\r+\n?/g, "\n")
    .replace(/(?:\x1b\]|\x9d)[^\x07\x1b\x9c\n]*(?:\x07|\x1b\\|\x9c)/g, "")
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "")
  // Pane 已显示标题。仅在正文第一个一级标题相同时去重。
  return markdown.replace(
    /^(?:[ \t]*\n)* {0,3}#[ \t]+([^\n]+)\n?/,
    (line, heading: string) => (heading.trim() === title.trim() ? "" : line)
  )
}

export function ReaderMarkdown({
  body,
  page,
  title,
}: {
  body: string
  page: string
  title: string
}) {
  const source = cleanSource(body, title)
  return (
    <ImageGallery>
      <FormulaScope>
        <ReactMarkdown
          skipHtml
          remarkPlugins={[remarkMath, remarkGfm]}
          components={{
            a: ({ children, href }) => (
              <a href={href} target="_blank" rel="noopener noreferrer">
                <WithinLink.Provider value>{children}</WithinLink.Provider>
              </a>
            ),
            img: ({ src, alt }) => (
              <ReaderImage
                page={page}
                alt={alt}
                src={typeof src === "string" ? src : undefined}
              />
            ),
            pre: ({ node, children }) => {
              const child = node?.children[0]
              const classes =
                child?.type === "element" && child.properties.className
              return Array.isArray(classes) &&
                classes.includes("math-display") ? (
                <>{children}</>
              ) : (
                <pre>{children}</pre>
              )
            },
            code: ({ node, className, children }) => {
              const inline = className?.split(" ").includes("math-inline")
              if (!inline && !className?.split(" ").includes("math-display"))
                return <code className={className}>{children}</code>
              const start = node?.position?.start.offset ?? -1
              const end = node?.position?.end.offset ?? -1
              // remark-math 将独占一行的 $$…$$ 也标为 inlineMath。
              const display =
                !inline ||
                (source.startsWith("$$", start) &&
                  !source
                    .slice(source.lastIndexOf("\n", start) + 1, start)
                    .trim() &&
                  /^[ \t]*(?:\n|$)/.test(source.slice(end)))
              if (
                inline &&
                /^\d/.test(source[end]) &&
                /^\$\d/.test(source.slice(start))
              )
                return <>{source.slice(start, end)}</>
              return (
                <span data-terminal-math={display ? "display" : "inline"}>
                  {children}
                </span>
              )
            },
          }}
        >
          {source}
        </ReactMarkdown>
      </FormulaScope>
    </ImageGallery>
  )
}

// 键入命令或操作另一个窗格时，不重复解析长文章。
export default memo(Reader)
