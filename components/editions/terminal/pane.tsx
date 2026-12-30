import dynamic from "next/dynamic"
import { useEffect, useRef } from "react"
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  FileText,
  FolderOpen,
  Globe,
  Hash,
  NotebookPen,
  Radio,
  Rss,
  Users,
  Zap,
} from "lucide-react"
import {
  type Pane,
  type Entry,
  type Folder,
  sections,
  folders,
  isStory,
  visible,
} from "./model"
import { Orbit } from "./orbit"
import s from "./terminal.module.css"

const Reader = dynamic(() => import("./reader"), {
  ssr: false,
  loading: () => <p role="status">正在打开阅读器…</p>,
})
const Story = dynamic(() => import("./story"), {
  ssr: false,
  loading: () => <p role="status">正在读取正文…</p>,
})
const icons = {
  posts: NotebookPen,
  updates: Radio,
  tech: Zap,
  docs: Archive,
  feed: Rss,
  friends: Users,
}
const colors = {
  posts: "#9dbbff",
  updates: "#7bdaca",
  tech: "#ebbb83",
  docs: "#b6a0fa",
  feed: "#f69a9a",
  friends: "#96d6a0",
}
export const readable = (folder: Folder) => folder !== "friends"
const count = (n: number) => String(n).padStart(2, "0")

function Meta({ entry }: { entry: Entry }) {
  return (
    <div className={s.meta}>
      {[entry.date, entry.detail].filter(Boolean).map((v, i) => (
        <span key={i}>{v}</span>
      ))}
    </div>
  )
}

export function PaneView({
  pane,
  entries,
  hidden,
  active,
  failed,
  activate,
  change,
  retry,
}: {
  pane: Pane
  entries?: Entry[]
  hidden: boolean
  active: boolean
  failed: boolean
  activate: () => void
  change: (patch: Partial<Pane>) => void
  retry: () => void
}) {
  const { folder, index, filter, focus } = pane
  const files = visible(entries ?? [], filter)
  const row = files[index]
  const isText = readable(folder)
  const list = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const reader = useRef<HTMLDivElement>(null)
  const dir = useRef<HTMLDivElement>(null)
  const browsing = focus !== "reader"
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[aria-current="true"]')
    el?.scrollIntoView({ block: "nearest", inline: "nearest" })
    preview.current?.scrollTo(0, 0)
  }, [folder, index, filter, entries, browsing])
  useEffect(() => {
    dir.current
      ?.querySelector<HTMLElement>('[aria-current="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [folder, browsing])
  useEffect(() => {
    if (active && focus === "reader")
      reader.current?.focus({ preventScroll: true })
  }, [active, focus])
  const visit = (id: Folder) =>
    change({ folder: id, index: 0, filter: "", focus: "files" })
  const open = (i: number) => {
    change({ index: i, focus: "reader" })
  }
  const back = () => change({ focus: "files" })
  return (
    <section
      className={s.pane}
      hidden={hidden}
      style={hidden ? { display: "none" } : undefined}
      data-active={active}
      data-pane={pane.id}
      onPointerDown={activate}
      onFocus={activate}
      aria-label={folders[folder] + "窗格"}
    >
      {!browsing && row ? (
        <div className={s.reading}>
          <div className={s.readTools}>
            <button onClick={back}>
              <ArrowLeft />
              返回列表
            </button>
            <span>~/{folder}</span>
            <a
              href={row.url}
              data-original-link=""
              title="在新标签页打开原文 (U)"
              target="_blank"
              rel="noopener noreferrer"
            >
              {isStory(folder) ? "原文" : "原页面"}
              <ArrowUpRight />
            </a>
          </div>
          <div
            key={folder + row.id}
            ref={reader}
            className={s.paper}
            tabIndex={0}
            data-scroll
          >
            <article>
              <Meta entry={row} />
              <h1>{row.title}</h1>
              {isStory(folder) ? (
                <Story folder={folder} entry={row} />
              ) : isText ? (
                <Reader folder={folder} entry={row} />
              ) : (
                <>
                  <p>{row.summary}</p>
                  <a
                    className={s.launch}
                    href={row.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    访问原站
                    <ArrowUpRight />
                  </a>
                </>
              )}
            </article>
          </div>
        </div>
      ) : (
        <div className={s.browser} data-focus={focus}>
          <nav className={s.folders} aria-label="内容目录" ref={dir}>
            <div className={s.sectionLabel}>
              <FolderOpen /> 目录
            </div>
            {sections.map((key) => {
              const Icon = icons[key]
              return (
                <button
                  key={key}
                  onClick={() => visit(key)}
                  aria-current={folder === key}
                  title={"~/" + key}
                >
                  <Icon color={colors[key]} />
                  {folders[key]}
                </button>
              )
            })}
          </nav>
          <div className={s.catalog}>
            <div className={s.sectionLabel}>
              <span>{filter ? "/ " + filter : folders[folder]}</span>
              <span className={s.size}>
                {entries ? count(files.length) : "—"}
              </span>
            </div>
            <div
              className={s.list}
              ref={list}
              role="group"
              aria-label={folders[folder] + "列表"}
            >
              {files.map((file, i) => (
                <button
                  key={file.id}
                  title={file.title}
                  aria-current={index === i}
                  onClick={() => change({ index: i, focus: "files" })}
                  onDoubleClick={() => open(i)}
                >
                  <span className={s.num}>{count(i + 1)}</span>
                  <span className={s.filename}>{file.title}</span>
                  {i === index ? (
                    <ChevronRight />
                  ) : file.date ? (
                    <time>{file.date.slice(5, 10)}</time>
                  ) : null}
                </button>
              ))}
              {!files.length && (
                <div className={s.empty} role="status">
                  {failed ? (
                    <>
                      {folder === "tech" ? "当前无法连接快报服务" : "读取失败"}
                      <button onClick={retry}>重新加载</button>
                    </>
                  ) : !entries ? (
                    "正在读取…"
                  ) : filter ? (
                    <>
                      没有匹配项
                      <button onClick={() => change({ filter: "", index: 0 })}>
                        清空搜索
                      </button>
                    </>
                  ) : (
                    "这里还没有内容"
                  )}
                </div>
              )}
            </div>
          </div>
          <aside className={s.preview}>
            <div className={s.sectionLabel}>
              <span>预览</span>
              {row && (
                <span className={s.kind}>
                  {isText && !isStory(folder) ? (
                    <>
                      <FileText /> Markdown
                    </>
                  ) : (
                    <>
                      <Globe /> {new URL(row.url).hostname}
                    </>
                  )}
                </span>
              )}
            </div>
            <div
              ref={preview}
              data-scroll={focus === "preview" ? "" : undefined}
              className={s.scroll}
            >
              {row ? (
                <div className={s.previewBody} key={folder + row.id}>
                  <Orbit folder={folder} />
                  <div className={s.excerpt}>
                    <Meta entry={row} />
                    <h2>{row.title}</h2>
                    {row.summary && <p>{row.summary}</p>}
                    {row.tags.length > 0 && (
                      <div className={s.tags}>
                        {row.tags.slice(0, 3).map((tag, i) => (
                          <span key={i}>
                            <Hash />
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                    {isText ? (
                      <button className={s.launch} onClick={() => open(index)}>
                        {isStory(folder) ? "站内阅读" : "阅读全文"} <kbd>↵</kbd>
                      </button>
                    ) : (
                      <a
                        className={s.launch}
                        href={row.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        访问原站 <ArrowUpRight />
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <div className={s.placeholder}>
                  <Orbit folder={folder} />
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </section>
  )
}
