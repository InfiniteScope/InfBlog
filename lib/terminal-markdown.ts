import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import remarkMdx from "remark-mdx"
import remarkParse from "remark-parse"
import { unified } from "unified"
import { SKIP, visit } from "unist-util-visit"
import { stripMarkdown } from "./mdx-inline"
import { normalizeMdxSource } from "./mdx-normalize"

const markdown = unified()
  .use(remarkParse)
  .use(remarkMath)
  .use(remarkGfm)
  .freeze()
const mdx = markdown().use(remarkMdx).freeze()
const fallback = "请在原页面查看此内容。"

// MDX 不接受 HTML 注释。仅在兼容常见 Markdown 写法时预处理，保留代码示例原文。
function normalize(source: string) {
  if (!/<!--|<(?:br|hr)\s*>|<(?:https?|mailto):/i.test(source)) return source
  const plain = (part: string) => {
    const stripped = part.replace(/<!--[\s\S]*?-->/g, "")
    if (stripped.includes("<!--")) throw new Error("Unclosed comment")
    return normalizeMdxSource(stripped)
  }
  let result = ""
  let cursor = 0
  visit(markdown.parse(source), (node) => {
    if (node.type !== "code" && node.type !== "inlineCode") return
    const start = node.position!.start.offset!
    const end = node.position!.end.offset!
    result += plain(source.slice(cursor, start)) + source.slice(start, end)
    cursor = end
  })
  return result + plain(source.slice(cursor))
}

// 只读语法树，不编译、求值或运行组件。按原始区间删除整个 JSX 子树，
// 防止隐藏的子节点、属性、表达式以及 import/export 语句进入终端 JSON。
function visibleMarkdown(source: string) {
  const text = normalize(source)
  const tree = mdx.parse(text)
  let result = ""
  let cursor = 0
  visit(tree, (node) => {
    const jsx =
      node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement"
    // mdast 把图片的替代文字折叠为字符串，里面的 JSX 不再有独立节点。
    const image = node.type === "image" || node.type === "imageReference"
    const unsafeLink =
      ("identifier" in node && /[<{]/.test(node.identifier)) ||
      ((node.type === "link" || node.type === "definition") &&
        /[<{]/.test(node.url + (node.title ?? "")))
    if (
      !image &&
      !unsafeLink &&
      !node.type.startsWith("mdx") &&
      node.type !== "html"
    )
      return
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start == null || end == null || start < cursor)
      throw new Error("Missing MDX position")
    if (image && !/[<{]/.test(text.slice(start, end))) return
    result += text.slice(cursor, start)
    if (jsx && node.name === "br") result += "  \n"
    if (jsx && node.name === "hr") result += "\n\n---\n\n"
    if (
      jsx &&
      node.name === "img" &&
      node.attributes.every(
        (a) =>
          a.type === "mdxJsxAttribute" &&
          (a.name === "src" || a.name === "alt") &&
          typeof a.value === "string"
      )
    ) {
      const src = node.attributes.find(
        (a) => a.type === "mdxJsxAttribute" && a.name === "src"
      )?.value
      if (
        typeof src === "string" &&
        /^(?:https?:\/\/|\/(?!\/))[^\s<>{}()\\]+$/i.test(src)
      ) {
        result += "![](" + src + ")"
      }
    }
    cursor = end
    return SKIP
  })
  return result + text.slice(cursor)
}

// 链接定义常被用作私密备注。只跟踪可见正文及其引用的脚注，
// 在删除 JSX 子树后执行，避免隐藏组件中的引用使备注重新可见。
function pruneDefinitions(text: string) {
  if (!text.includes("]:")) return text
  const tree = markdown.parse(text)
  const links = new Set<string>()
  const notes = new Set<string>()
  const definitions = new Map<string, typeof tree.children>()
  function collect(root: typeof tree) {
    visit(root, (node) => {
      if (node.type === "footnoteDefinition") {
        if (!definitions.has(node.identifier))
          definitions.set(node.identifier, node.children)
        return SKIP
      }
      if (node.type === "footnoteReference") notes.add(node.identifier)
      if (node.type === "linkReference" || node.type === "imageReference")
        links.add(node.identifier)
    })
  }
  collect(tree)
  // Set 迭代包含新增项，循环引用也只遍历一次。
  for (const id of notes) {
    const children = definitions.get(id)
    if (children) collect({ type: "root", children })
  }

  let result = ""
  let cursor = 0
  visit(tree, (node) => {
    if (node.type !== "definition" && node.type !== "footnoteDefinition") return
    // 同名定义只有第一条会在网页显示。
    const used = node.type === "definition" ? links : notes
    if (used.delete(node.identifier)) return
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start == null || end == null || start < cursor)
      throw new Error("Missing definition position")
    result += text.slice(cursor, start)
    cursor = end
    return SKIP
  })
  return result + text.slice(cursor)
}

// 用完整输入作键，同名文章编辑后直接失效。只缓存需要解析的输入，限制总字符数与条数。
const cache = new Map<string, string>()
const limit = 2 * 1024 * 1024
let chars = 0

export function terminalMarkdown(source: string) {
  const needsMdx = /[<{]|\b(?:import|export)\b/.test(source)
  if (!needsMdx && !source.includes("]:")) return source
  const hit = cache.get(source)
  if (hit !== undefined) return hit
  let result: string
  try {
    result = pruneDefinitions(needsMdx ? visibleMarkdown(source) : source)
  } catch {
    result = fallback
  }
  const size = source.length + result.length
  if (size <= limit) {
    while (cache.size && (chars + size > limit || cache.size >= 256)) {
      const oldest = cache.keys().next().value!
      chars -= oldest.length + cache.get(oldest)!.length
      cache.delete(oldest)
    }
    chars += size
    cache.set(source, result)
  }
  return result
}

export function terminalSummary(source: string) {
  // 先处理整份输入再取摘要，避免截断跨过摘要边界的注释和组件。
  const text = stripMarkdown(
    terminalMarkdown(source)
      .slice(0, 700)
      .replace(/!\[[^\]]*\]\([^)]*\)|^#+\s*/gm, "")
  )
  return text.length > 175 ? text.slice(0, 174) + "…" : text
}
