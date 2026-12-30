import type { IncomingHttpHeaders } from "node:http"
import { parse, parseFragment, type DefaultTreeAdapterMap } from "parse5"
import {
  downloadReadingDocument,
  isFriendWebUrl,
  parseFriendFeed,
} from "./friend-feed-source"

export type ReadingText = { content: string; kind: "article" | "summary" }

const MAX = 32_000
const prohibited =
  /\b(?:noarchive|nosnippet|none|noindex|noai|notranslate|max-snippet\s*:\s*\d+)\b/i
const privateContent =
  /(?:未经(?:书面)?(?:授权|许可|允许)[^。\n]{0,32}(?:转载|复制)|禁止转载|不得转载|付费阅读|订阅后(?:可)?阅读|登录后(?:方可|才可|可)?(?:查看|阅读)全文|subscribe to (?:continue|keep) reading|subscribers? only|do not republish|republication prohibited)/i

// Every call has its own deadline even under a longer job-level signal.
// Node 20.3+ has AbortSignal.any; older DOM typings omit it.
function deadline(ms: number, parent?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(ms)
  if (!parent) return timeout
  return (
    AbortSignal as typeof AbortSignal & {
      any(signals: AbortSignal[]): AbortSignal
    }
  ).any([parent, timeout])
}

function allowedHeaders(headers: IncomingHttpHeaders, syndicated = false) {
  // A public RSS/Atom feed may opt out of search indexing. Our story
  // endpoint always sends noindex and never puts this text in public indexes.
  const directive = String(headers["x-robots-tag"] || "")

  return (
    !prohibited.test(
      syndicated ? directive.replace(/\bnoindex\b/gi, "") : directive
    ) &&
    !/\b(?:private|no-store)\b/i.test(String(headers["cache-control"] || "")) &&
    !/\battachment\b/i.test(String(headers["content-disposition"] || "")) &&
    (!headers["content-encoding"] || headers["content-encoding"] === "identity")
  )
}

function plain(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(
      /[\x00-\x09\x0b-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,
      ""
    )
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function excerpt(text: string) {
  return text.length <= MAX
    ? text
    : text
        .slice(0, MAX - 1)
        .replace(/[\ud800-\udbff]$/, "")
        .trimEnd() + "…"
}

type Node = DefaultTreeAdapterMap["node"]
type Element = DefaultTreeAdapterMap["element"]
const ignore = new Set(
  "script style title template iframe noscript object embed svg canvas video audio button input select textarea form nav footer aside dialog address".split(
    " "
  )
)
const paragraphs = new Set(
  "p article main section div h1 h2 h3 h4 h5 h6 blockquote pre figure dl dt dd ul ol table".split(
    " "
  )
)
const ignoredArea =
  /(?:^|[-_\s])(?:comments?|replies|navigation|navbar|share|social|read-more|related|recommend(?:ations?)?|sidebar|footer|menu|cookie|consent|newsletter|sponsor(?:ed)?|ads?|advert(?:ising|isement)?|promo|copyright|hidden|sr-only|line-numbers|toc)(?=$|[-_\s])/i
const bodyArea =
  /(?:^|\s)(?:article[-_]?body|article[-_]?content|post[-_]?body|post[-_]?content|entry[-_]?content|markdown[-_]?body|rich_media_content|news[-_]?content|content[-_]?detail|typora-export-content|content_views|js_content)(?:\s|$)/i

function props(node: Element) {
  return Object.fromEntries(node.attrs.map((a) => [a.name, a.value]))
}

function extract(html: string, page: boolean) {
  if (
    !html ||
    (html.match(/</g)?.length ?? 0) > 16_000 ||
    /["']isAccessibleForFree["']\s*:\s*["']?false\b/i.test(html)
  )
    return ""
  const root = page ? parse(html) : parseFragment(html)
  let best: Element | null = null,
    bestScore = 0,
    protectedPage = false
  // Single traversal for policy checks, boilerplate removal and article selection.
  // Do not run site JS, load CSS, fetch assets or include href/src values.
  const hidden = new WeakSet<Node>()
  function inspect(n: Node, depth: number, skip: boolean) {
    if ("value" in n && privateContent.test(n.value)) protectedPage = true
    if (depth > 128) throw new Error("内容层级过深")
    if ("tagName" in n) {
      const a = props(n)
      const label = ((a.id || "") + " " + (a.class || "")).trim()
      const tag = n.tagName
      if (tag === "script" || tag === "style") {
        hidden.add(n)
        return
      }
      if (
        tag === "meta" &&
        /^(?:robots|infblog|googlebot|bingbot)$/i.test(a.name) &&
        prohibited.test(a.content)
      )
        protectedPage = true
      if (
        /(?:^|[-_\s])(?:paywall|premium-only|paid-content|subscription-wall)(?=$|[-_\s])/i.test(
          label
        ) ||
        (a.itemprop?.toLowerCase() === "isaccessibleforfree" &&
          /^false$/i.test(a.content))
      )
        protectedPage = true
      skip ||=
        ignore.has(tag) ||
        (page && tag === "header") ||
        ignoredArea.test(label) ||
        a.hidden !== undefined ||
        a["data-nosnippet"] !== undefined ||
        a["aria-hidden"] === "true" ||
        /^(?:navigation|banner|dialog|complementary|contentinfo)$/i.test(
          a.role
        ) ||
        /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(a.style)
      if (skip) hidden.add(n)
      if (!skip && page) {
        const score =
          a.itemprop === "articleBody" || a.id === "paragraph"
            ? 5
            : bodyArea.test(label)
              ? 4
              : tag === "article"
                ? 3
                : tag === "main" || a.role === "main"
                  ? 2
                  : 0
        if (score > bestScore) {
          best = n
          bestScore = score
        }
      }
    }
    if ("childNodes" in n)
      for (const c of n.childNodes) inspect(c, depth + 1, skip)
  }
  inspect(root, 0, false)
  if (protectedPage || (page && !best)) return ""
  const chunks: string[] = []
  function render(n: Node, pre = false) {
    if (hidden.has(n)) return
    if ("value" in n) {
      chunks.push(pre ? n.value : n.value.replace(/\s+/g, " "))
      return
    }
    const tag = "tagName" in n ? n.tagName : ""
    const delimiter = paragraphs.has(tag)
      ? "\n\n"
      : tag === "li" || tag === "tr" || tag === "br"
        ? "\n"
        : tag === "td" || tag === "th"
          ? " "
          : ""
    if (delimiter) chunks.push(delimiter)
    if (tag === "li") chunks.push("• ")
    if ("childNodes" in n)
      for (const c of n.childNodes) render(c, pre || tag === "pre")
    if (paragraphs.has(tag)) chunks.push(delimiter)
  }
  render(best ?? root)
  return plain(chunks.join(""))
}

function normalize(text: string, page: boolean) {
  try {
    const result =
      page ||
      /<(?:!|[a-zA-Z][^>\n]{0,512}>)|&(?:#\d+|#x[\da-f]+|[a-z]+);/i.test(text)
        ? extract(text, page)
        : plain(text)
    return privateContent.test(result) ? "" : result
  } catch {
    return ""
  }
}

export function cleanReadingText(text: string): string {
  return excerpt(normalize(text.slice(0, 128 * 1024), false))
}

function classify(text: string, article: boolean): ReadingText {
  const shortened =
    text.length > MAX ||
    /(?:…|\.\.\.|阅读全文|查看全文|继续阅读|read more|continue reading)[\s.。»›→\])】]*$/i.test(
      text
    )
  return {
    content: excerpt(text),
    kind: article && !shortened ? "article" : "summary",
  }
}

export async function loadReadingFeed(
  source: {
    url: string
    feedUrl: string
    signal?: AbortSignal
    fixedFeed?: boolean
  },
  wanted?: ReadonlySet<string>
): Promise<Map<string, ReadingText>> {
  const data = new Map<string, ReadingText>()
  // Never republish a token-bearing or private feed as a public article.
  if (!isFriendWebUrl(source.feedUrl)) return data
  const target = new URL(source.feedUrl)
  const signal = deadline(15_000, source.signal)
  const { body, headers, url } = await downloadReadingDocument(
    source.feedUrl,
    "feed",
    signal,
    (next) =>
      (!source.fixedFeed || next.origin === target.origin) &&
      !next.port &&
      !next.search &&
      !(target.protocol === "https:" && next.protocol !== "https:")
  )
  if (!body || !allowedHeaders(headers, true)) return data
  let remaining = 1024 * 1024
  parseFriendFeed(body.toString("utf8"), url, (key, article, summary) => {
    if ((wanted && !wanted.has(key)) || data.size >= 100 || remaining < MAX)
      return
    const full = normalize(article, false)
    const value = full || normalize(summary, false)
    if (!value) return
    const host = new URL(key).hostname
    const syndicatedPreview = host === "arstechnica.com" || host === "sspai.com"
    const result = classify(value, !!full && !syndicatedPreview)
    remaining -= result.content.length
    data.set(key, result)
  })
  return data
}

export function hnStoryID(url: string) {
  return /^https:\/\/news\.ycombinator\.com\/item\?id=([1-9]\d{0,11})$/.exec(
    url
  )?.[1]
}

// One public text submission only. Author records, discussion threads and
// external story targets are not part of the reader's source set.
export async function loadHNStory(
  url: string,
  signal?: AbortSignal
): Promise<ReadingText | null> {
  const id = hnStoryID(url)
  if (!id) return null
  const endpoint = "https://hacker-news.firebaseio.com/v0/item/" + id + ".json"
  let sent = false
  try {
    const { body, headers } = await downloadReadingDocument(
      endpoint,
      "article",
      deadline(6500, signal),
      (next) => {
        if (sent || next.href !== endpoint) return false
        sent = true
        return true
      }
    )
    if (
      !body ||
      body.length > 128 * 1024 ||
      !allowedHeaders(headers) ||
      !/^application\/json(?:;|$)/i.test(headers["content-type"] ?? "")
    )
      return null
    const item = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(body)
    )
    if (
      item?.id !== Number(id) ||
      item.type !== "story" ||
      item.dead ||
      item.deleted ||
      (item.url != null && item.url !== "") ||
      typeof item.text !== "string"
    )
      return null
    const text = normalize(item.text, false)
    return text ? classify(text, true) : null
  } catch {
    return null
  }
}

// Public metadata only. Keep paper versions distinct, including in the
// returned Atom identifiers. One fixed-origin batch per scheduled refresh.
const paperPath =
  /^https:\/\/arxiv\.org\/abs\/(\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v[1-9]\d{0,3})?)$/

export function paperID(value: string) {
  return paperPath.exec(value)?.[1]
}

export async function loadPaperAbstracts(
  wanted: ReadonlySet<string>,
  signal?: AbortSignal
) {
  const results = new Map<string, ReadingText>()
  const ids = new Map<string, string>()
  for (const url of wanted) {
    const id = paperID(url)
    if (id) ids.set(id, url)
    if (ids.size >= 40) break
  }
  if (!ids.size) return results
  const request =
    "https://export.arxiv.org/api/query?id_list=" +
    [...ids.keys()].join(",") +
    "&max_results=" +
    ids.size
  const { body, headers } = await downloadReadingDocument(
    request,
    "feed",
    deadline(15_000, signal),
    (next) => next.href === request
  )
  if (
    !body ||
    body.length > 512 * 1024 ||
    !allowedHeaders(headers, true) ||
    !/^(?:application\/(?:atom\+)?xml|text\/xml)(?:;|$)/i.test(
      headers["content-type"] ?? ""
    )
  )
    return results
  parseFriendFeed(
    new TextDecoder("utf-8", { fatal: true }).decode(body),
    request,
    (key, _article, abstract) => {
      // Atom commonly uses http identifiers. These are compared, never fetched.
      const id = paperID(key.replace(/^http:\/\//, "https://"))
      if (!id || !abstract) return
      const text = cleanReadingText(abstract.replace(/\s+/g, " "))
      if (!text) return
      for (const match of new Set([id, id.replace(/v\d+$/, "")])) {
        const item = ids.get(match)
        if (item) results.set(item, { kind: "summary", content: text })
      }
    }
  )
  return results
}

// The scheduler requests a small fixed set of public articles. Cache policy per
// origin within that run only, never a visitor ID, cookie or request headers.
const policies = new Map<string, { body: string; until: number }>()
async function policyFor(origin: string, signal: AbortSignal) {
  const cached = policies.get(origin)
  if (cached && cached.until > Date.now()) return cached.body
  const { headers, body } = await downloadReadingDocument(
    origin + "/robots.txt",
    "robots",
    signal,
    (next) => next.origin === origin && !next.search
  )
  if (
    body &&
    ((headers["content-encoding"] &&
      headers["content-encoding"] !== "identity") ||
      !/^text\/plain(?:;|$)/i.test(headers["content-type"] ?? ""))
  )
    throw new Error("robots 格式无效")
  const rules = body
    ? new TextDecoder("utf-8", { fatal: true }).decode(body)
    : ""
  if (policies.size >= 8) policies.delete(policies.keys().next().value!)
  policies.set(origin, { body: rules, until: Date.now() + 10 * 60_000 })
  return rules
}

// Compare path bytes, decoding unreserved ASCII percent escapes. Wildcards
// use literal searches, never a regex built from third-party instructions.
function canonical(path: string) {
  return path
    .replace(/[^\x00-\x7f]+/g, (s) => encodeURIComponent(s))
    .replace(/%[\da-f]{2}/gi, (s) => {
      const c = String.fromCharCode(parseInt(s.slice(1), 16))
      return /[a-zA-Z0-9_.~-]/.test(c) ? c : s.toUpperCase()
    })
}
function matches(path: string, pattern: string) {
  const exact = pattern.endsWith("$")
  const pieces = (exact ? pattern.slice(0, -1) : pattern).split("*")
  if (pieces.length === 1)
    return exact ? path === pieces[0] : path.startsWith(pieces[0])
  if (!path.startsWith(pieces[0])) return false
  let offset = pieces[0].length
  for (let i = 1; i < pieces.length; i++) {
    const part = pieces[i]
    if (i === pieces.length - 1 && exact)
      return path.endsWith(part) && path.length - part.length >= offset
    const pos = path.indexOf(part, offset)
    if (pos < 0) return false
    offset = pos + part.length
  }
  return true
}

function robotsAllow(body: string, pathname: string) {
  const path = canonical(pathname)
  let applies = false,
    seenRules = false,
    specific = false
  let length = -1,
    allowed = true
  for (const raw of body.split(/[\r\n]+/)) {
    const line = raw.split("#", 1)[0]
    const divider = line.indexOf(":")
    if (divider < 0) continue
    const name = line.slice(0, divider).trim().toLowerCase()
    const value = line.slice(divider + 1).trim()
    if (name === "user-agent") {
      if (seenRules) {
        applies = false
        seenRules = false
      }
      if (value.toLowerCase() === "infblog") {
        if (!specific) {
          specific = true
          length = -1
          allowed = true
        }
        applies = true
      } else if (value === "*" && !specific) applies = true
      continue
    }
    if (name !== "allow" && name !== "disallow") continue
    seenRules = true
    if (!applies || !value) continue
    if (value.length > 4096) return false
    const rule = canonical(value)
    if (!matches(path, rule)) continue
    const size = rule.replace(/%[\da-f]{2}/gi, ".").replace(/[*$]/g, "").length
    if (size > length || (size === length && name === "allow")) {
      length = size
      allowed = name === "allow"
    }
  }
  return allowed
}

// Caller supplies an already-listed story, never a URL from a reader request.
// Decline redirects across origins and query-based URLs rather than forwarding
// third-party tracking identifiers or retrieving signed/private pages.
export async function loadReadingPage(
  url: string,
  signal?: AbortSignal,
  pathRule?: RegExp
): Promise<ReadingText | null> {
  if (!isFriendWebUrl(url)) return null
  try {
    const start = new URL(url)
    if (start.protocol !== "https:" || start.port || start.search) return null
    start.hash = ""
    const budget = deadline(10_000, signal)
    const policy = await policyFor(start.origin, budget)
    const { body, headers } = await downloadReadingDocument(
      start.href,
      "article",
      budget,
      (next) =>
        next.origin === start.origin &&
        (!pathRule || pathRule.test(next.pathname)) &&
        !next.search &&
        robotsAllow(policy, next.pathname)
    )
    if (
      !body ||
      !allowedHeaders(headers) ||
      !/^text\/html(?:;|$)/i.test(headers["content-type"] ?? "")
    )
      return null
    const text = normalize(
      new TextDecoder("utf-8", { fatal: true }).decode(body),
      true
    )
    return text.length >= 160 ? classify(text, true) : null
  } catch {
    return null
  }
}
