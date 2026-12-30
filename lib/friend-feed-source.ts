import { createHash } from "node:crypto"
import { lookup } from "node:dns"
import { get as httpGet, type IncomingMessage } from "node:http"
import { get as httpsGet } from "node:https"
import { BlockList, isIP, type LookupFunction } from "node:net"
import { networkInterfaces } from "node:os"
import { parse, parseFragment, type DefaultTreeAdapterMap } from "parse5"
import { SaxesParser } from "saxes"

type Source = {
  url: string
  feedUrl?: string | null
  etag?: string | null
  lastModified?: string | null
  signal?: AbortSignal
  homepage?: typeof loadFriendHomepage
}

export type FriendFeedItem = {
  key: string
  title: string
  url: string
  publishedAt: Date | null
}

const MAX_FEED = 6 * 1024 * 1024
const MAX_HTML = 256 * 1024
const blocked = new BlockList()
for (const cidr of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
  "168.63.129.16/32",
  "2001::/23",
  "2001:db8::/32",
  "2002::/16",
  "3fff::/20",
]) {
  const [address, prefix] = cidr.split("/")
  blocked.addSubnet(
    address,
    Number(prefix),
    isIP(address) === 6 ? "ipv6" : "ipv4"
  )
}
for (const entries of Object.values(networkInterfaces())) {
  for (const { address, family } of entries ?? []) {
    if (isIP(address))
      blocked.addAddress(address, family === "IPv6" ? "ipv6" : "ipv4")
  }
}

function publicAddress(address: string) {
  if (isIP(address) === 4) return !blocked.check(address, "ipv4")
  // 仅允许原生全球单播 IPv6，排除映射、隧道、本地链路等地址。
  return (
    isIP(address) === 6 &&
    /^[23][\da-f]{3}:/i.test(address) &&
    !blocked.check(address, "ipv6")
  )
}

export function isFriendWebUrl(value: string): boolean {
  if (
    !/^https?:\/\//i.test(value) ||
    value.length > 4096 ||
    /[\x00-\x1f\\]/.test(value)
  )
    return false
  try {
    const url = new URL(value)
    if (url.username || url.password) return false
    const host = url.hostname.replace(/^\[|\]$|\.$/g, "")
    if (isIP(host)) return publicAddress(host)
    return (
      host.length <= 253 &&
      host.includes(".") &&
      !/\.(localhost|local|internal|localdomain|home|lan)$/.test(host) &&
      host
        .split(".")
        .every(
          (part) =>
            /^[a-z0-9][a-z0-9-]{0,62}$/.test(part) && !part.endsWith("-")
        )
    )
  } catch {
    return false
  }
}

function resolveUrl(value: string | undefined, base: string) {
  if (!value?.trim() || value.length > 4096) return null
  try {
    const url = new URL(value, base).href
    return isFriendWebUrl(url) ? url : null
  } catch {
    return null
  }
}

// 直接把已检查的地址交给 socket，保留 Host / TLS 主机名，避免二次 DNS 查询。
const publicLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { all: true, verbatim: false }, (error, addresses) => {
    if (
      error ||
      !addresses.length ||
      !addresses.every(({ address }) => publicAddress(address))
    ) {
      return done(new Error("站点地址不可用"), "")
    }
    if (options.all) done(null, addresses)
    else done(null, addresses[0].address, addresses[0].family)
  })
}

type DocumentKind = "feed" | "homepage" | "avatar" | "robots" | "article"

async function readBody(response: IncomingMessage, kind: DocumentKind) {
  const discover = kind === "homepage"
  const limit =
    kind === "avatar"
      ? 3 * 1024 * 1024
      : kind === "article"
        ? 768 * 1024
        : kind === "robots"
          ? 512 * 1024
          : MAX_FEED
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > limit) throw new Error("文件超过大小限制")
    chunks.push(chunk)
    if (discover && size >= MAX_HTML) break
  }
  return Buffer.concat(chunks, discover ? Math.min(size, MAX_HTML) : size)
}

// Classify failures without retaining a host, raw URL or request details.
export class FeedTimeout extends Error {
  constructor(readonly phase: "DNS" | "TCP" | "TLS" | "headers" | "body") {
    super(
      {
        DNS: "订阅源域名解析超时",
        TCP: "订阅源连接超时",
        TLS: "订阅源 HTTPS 握手超时",
        headers: "订阅源等待响应超时",
        body: "订阅源下载超时",
      }[phase]
    )
  }
}

async function download(
  start: string,
  source: Source,
  signal: AbortSignal,
  kind: DocumentKind = "feed",
  allow?: (url: URL) => boolean
) {
  let url = start
  for (let hop = 0; hop <= 4; hop++) {
    if (!isFriendWebUrl(url) || (allow && !allow(new URL(url))))
      throw new Error("站点地址不可用")
    const headers: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (compatible; InfBlog/1.0; +https://infinitescope.site/)",
      "Accept-Encoding": "identity",
      Accept:
        kind === "avatar"
          ? "image/webp,image/png,image/jpeg,image/avif,image/gif"
          : kind === "robots"
            ? "text/plain"
            : kind === "homepage" || kind === "article"
              ? "text/html,*/*;q=0.8"
              : "application/atom+xml,application/rss+xml,application/xml,text/xml,*/*;q=0.8",
    }
    // 验证器只发给缓存对应的原始地址，不随跳转传给第三方。
    if (kind === "feed" && url === source.feedUrl) {
      if (source.etag) headers["If-None-Match"] = source.etag
      if (source.lastModified)
        headers["If-Modified-Since"] = source.lastModified
    }
    const get = new URL(url).protocol === "https:" ? httpsGet : httpGet
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const https = get === httpsGet
      let phase: FeedTimeout["phase"] = "DNS"
      const request = get(
        url,
        { agent: false, headers, signal, lookup: publicLookup },
        resolve
      )
      request.on("socket", (socket) => {
        socket.once("lookup", () => {
          phase = "TCP"
        })
        socket.once("connect", () => {
          phase = https ? "TLS" : "headers"
        })
        if (https)
          socket.once("secureConnect", () => {
            phase = "headers"
          })
      })
      request.on("error", (error) => {
        const timeout =
          signal.reason?.name === "TimeoutError" ||
          (error as NodeJS.ErrnoException).code === "ETIMEDOUT"
        reject(timeout ? new FeedTimeout(phase) : error)
      })
    })
    try {
      const { statusCode: status = 0, headers: result } = response
      if ([301, 302, 303, 307, 308].includes(status)) {
        const next = resolveUrl(result.location, url)
        if (!next) throw new Error("站点跳转地址不可用")
        url = next
        continue
      }
      if (
        status === 304 &&
        (headers["If-None-Match"] || headers["If-Modified-Since"])
      ) {
        return { url, headers: result, body: null }
      }
      if (kind === "robots" && (status === 404 || status === 410))
        return { url, headers: result, body: null }
      if (status !== 200) throw new Error(`站点返回 HTTP ${status}`)
      try {
        return { url, headers: result, body: await readBody(response, kind) }
      } catch (err) {
        if (signal.reason?.name === "TimeoutError")
          throw new FeedTimeout("body")
        throw err
      }
    } finally {
      response.destroy()
    }
  }
  throw new Error("站点跳转过多")
}

// Only used by the scheduled reader cache. Recheck its URL policy on every hop,
// in addition to the shared address checks and pinned DNS lookup.
export function downloadReadingDocument(
  url: string,
  kind: "feed" | "robots" | "article",
  signal: AbortSignal,
  allow: (next: URL) => boolean
) {
  return download(url, { url }, signal, kind, allow)
}

export async function loadFriendHomepage(
  url: string,
  signal = AbortSignal.timeout(14_000)
) {
  const page = await download(url, { url }, signal, "homepage")
  const html = page.body?.toString("utf8") ?? ""
  return { url: page.url, html }
}

export async function loadFriendImage(url: string, signal: AbortSignal) {
  const image = await download(url, { url }, signal, "avatar")
  if (!image.body?.length) throw new Error("头像为空")
  return image.body
}

type HtmlNode = DefaultTreeAdapterMap["node"]
export function* nodesIn(root: HtmlNode, includeTemplates = false) {
  const nodes = [root]
  while (nodes.length) {
    const node = nodes.pop()!
    if ("tagName" in node && ["style", "script"].includes(node.tagName))
      continue
    yield node
    if (includeTemplates && "content" in node) nodes.push(node.content)
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--)
        nodes.push(node.childNodes[i])
    }
  }
}

export function discoverFriendFeed(html: string, base: string): string | null {
  for (const node of nodesIn(parse(html.slice(0, MAX_HTML)))) {
    if (
      !("tagName" in node) ||
      (node.tagName !== "link" && node.tagName !== "base")
    )
      continue
    const attrs = Object.fromEntries(
      node.attrs.map(({ name, value }) => [name, value])
    )
    if (node.tagName === "base") {
      base = resolveUrl(attrs.href, base) ?? base
      continue
    }
    if (!attrs.rel?.toLowerCase().split(/\s+/).includes("alternate")) continue
    if (
      !/^application\/(rss|atom|rdf)\+xml(?:\s*;|$)/i.test(attrs.type?.trim())
    )
      continue
    if (/\bcomments?\b|评论|評論/i.test(`${attrs.title} ${attrs.href}`))
      continue
    const url = resolveUrl(attrs.href, base)
    if (url) return url
  }
  return null
}

function titleText(value: string, html: boolean) {
  let text = value
  if (html && /[<&]/.test(value)) {
    text = ""
    for (const node of nodesIn(parseFragment(value))) {
      if ("value" in node) text += node.value
    }
  }
  return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, 300).join("")
}

export function parseFriendFeed(
  xml: string,
  base: string,
  onBody?: (url: string, article: string, summary: string) => void
): FriendFeedItem[] {
  // Only keep the current entry's text during the dedicated reader sync.
  const bodyLimit = 128 * 1024
  let bodyStart = 0
  let nestedMarkup = false
  const parser = new SaxesParser()
  const items: FriendFeedItem[] = []
  const seen = new Set<string>()
  const path: string[] = []
  const bases = [base]
  let fields: Record<string, string> = {}
  let entryDepth = 0
  let field = ""
  let htmlTitle = false
  let entries = 0
  let hasChannel = false
  parser.on("doctype", () => {
    throw new Error("订阅源包含不支持的文档类型")
  })
  parser.on("opentag", ({ name, attributes: attrs }) => {
    if (path.length >= 64 || name.length > 256)
      throw new Error("订阅源结构过于复杂")
    const parent = bases[bases.length - 1]
    const current = resolveUrl(attrs["xml:base"], parent) ?? parent
    bases.push(current)
    const tag = name.toLowerCase().replace(/^(?:atom|rdf):/, "")
    path.push(tag)
    const location = path.length <= 3 ? path.join("/") : ""
    if (
      location === "rss/channel" ||
      location === "rdf/channel" ||
      location === "feed"
    )
      hasChannel = true
    if (["feed/entry", "rss/channel/item", "rdf/item"].includes(location)) {
      if (++entries > 5000) throw new Error("订阅条目过多")
      entryDepth = path.length
      fields = {}
    } else if (entryDepth && path.length === entryDepth + 1) {
      if (
        onBody &&
        ["content:encoded", "content", "description", "summary"].includes(
          tag
        ) &&
        !attrs.src &&
        (!attrs.type ||
          /^(?:(?:text\/)?(?:html|plain)|text|xhtml|application\/xhtml\+xml)$/i.test(
            attrs.type
          ))
      ) {
        field =
          tag === "content:encoded" || tag === "content" ? "article" : "summary"
        fields[field] = ""
        bodyStart = parser.position
        nestedMarkup = false
      } else if (tag === "link" && attrs.href) {
        if (!attrs.rel || attrs.rel === "alternate")
          fields.url ||= resolveUrl(attrs.href, current) ?? ""
      } else if (
        [
          "title",
          "link",
          "guid",
          "id",
          "published",
          "pubdate",
          "updated",
          "dc:date",
        ].includes(tag)
      ) {
        if (tag === "title")
          htmlTitle = path[0] !== "feed" || attrs.type === "html"
        field = tag
        fields[field] = ""
      }
    } else if (bodyStart) nestedMarkup = true
  })
  function collect(text: string) {
    const limit = bodyStart ? bodyLimit : 4096
    if (field && !nestedMarkup && fields[field].length < limit)
      fields[field] += text.slice(0, limit - fields[field].length)
  }
  parser.on("text", collect)
  parser.on("cdata", collect)
  parser.on("closetag", () => {
    if (entryDepth && path.length === entryDepth + 1 && field) {
      // Atom type=xhtml embeds child nodes. Keep their markup so the reader
      // can remove scripts and hidden elements as it does with CDATA HTML.
      if (nestedMarkup) {
        const end = xml.lastIndexOf("</", parser.position - 1)
        fields[field] = xml.slice(
          bodyStart,
          Math.min(end, bodyStart + bodyLimit)
        )
      }
      if (bodyStart && fields[field].length >= bodyLimit) fields[field] += "…"
      fields[field] = fields[field].trim()
      bodyStart = 0
      nestedMarkup = false
      if (field === "link")
        fields.url ||= resolveUrl(fields.link, bases[bases.length - 1]) ?? ""
      field = ""
    }
    if (entryDepth === path.length) {
      entryDepth = 0
      const id = fields.id || fields.guid
      const url = fields.url || (id && isFriendWebUrl(id) ? id : null)
      const title = titleText(fields.title ?? "", htmlTitle)
      if (url && title && !seen.has(url) && !seen.has(id)) {
        onBody?.(url, fields.article || "", fields.summary || "")
        seen.add(url)
        if (id) seen.add(id)
        const key = createHash("sha256")
          .update(id || url)
          .digest("hex")
        const time = Date.parse(
          fields.published ||
            fields.pubdate ||
            fields["dc:date"] ||
            fields.updated
        )
        items.push({
          key,
          url,
          title,
          publishedAt: Number.isFinite(time) ? new Date(time) : null,
        })
      }
    }
    bases.pop()
    path.pop()
  })
  try {
    parser.write(xml).close()
  } catch {
    throw new Error("无法解析 RSS 或 Atom 文档")
  }
  if (!hasChannel || (entries && !items.length))
    throw new Error("无有效的 RSS 或 Atom 内容")
  return items
}

export async function loadFriendFeed(source: Source) {
  // 首次发现还要下载首页，整个流程共用一个超时预算，跳转不重新计时。
  const signal =
    source.signal ?? AbortSignal.timeout(source.feedUrl ? 15_000 : 25_000)
  let target = source.feedUrl
  if (!target) {
    const page = await (source.homepage ?? loadFriendHomepage)(
      source.url,
      signal
    )
    target = discoverFriendFeed(page.html, page.url)
    if (!target) throw new Error("未发现订阅源，请手动填写订阅地址")
  }
  const { url: feedUrl, headers, body } = await download(target, source, signal)
  const notModified = body === null
  return {
    feedUrl,
    etag: headers.etag ?? (notModified ? (source.etag ?? null) : null),
    lastModified:
      headers["last-modified"] ??
      (notModified ? (source.lastModified ?? null) : null),
    notModified,
    items: notModified ? [] : parseFriendFeed(body.toString("utf8"), feedUrl),
  }
}
