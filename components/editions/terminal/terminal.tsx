import { useEffect, useRef, useState } from "react"
import {
  ChevronRight,
  CircleHelp,
  Columns2,
  Command,
  CornerDownLeft,
  Expand,
  LogOut,
  Minimize2,
  Plus,
  Rows2,
  TerminalSquare,
  X,
} from "lucide-react"
import { PaneView, readable } from "./pane"
import { readerCommand, type ReaderSSH } from "@/lib/reader-ssh"
import {
  type Catalog,
  type Entry,
  type Folder,
  type Pane,
  type Workspace,
  complete,
  folderFor,
  folders,
  initialPane,
  newTab,
  sections,
  visible,
} from "./model"
import s from "./terminal.module.css"

const maxTabs = 6

export function Terminal({
  initialFolder,
  ssh,
  entries,
}: {
  initialFolder: Folder
  ssh: ReaderSSH | null
  entries: Entry[] | null
}) {
  const [tabs, setTabs] = useState<Workspace[]>(() => [
    newTab(0, initialFolder),
  ])
  const [tabId, setTabId] = useState(0)
  const [catalog, setCatalog] = useState<Catalog>(() =>
    entries ? { [initialFolder]: entries } : {}
  )
  const [failures, setFailures] = useState<Partial<Record<Folder, boolean>>>(
    () => (entries ? {} : { [initialFolder]: true })
  )
  const requests = useRef(new Set<Folder>())
  const serial = useRef(0)
  const tabStrip = useRef<HTMLDivElement>(null)
  const [mac, setMac] = useState(false)
  const [mode, setMode] = useState<"normal" | "command" | "find">("normal")
  const [draft, setDraft] = useState("")
  const [copyLine, setCopyLine] = useState("")
  const [copyStatus, setCopyStatus] = useState("")
  const [hint, setHint] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const help = useRef<HTMLDialogElement>(null)
  const history = useRef<string[]>([])
  const pointer = useRef(0)
  const tab = tabs.find((t) => t.id === tabId)!
  const pane = tab.panes[tab.current]
  const files = visible(catalog[pane.folder] ?? [], pane.filter)
  const selected = files[pane.index]
  const split = tab.panes.length > 1
  const key = mac ? "⌘" : "Ctrl"
  useEffect(() => {
    tabStrip.current
      ?.querySelector('[data-current="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [tabId])
  const splitKey = mac ? "⌘ ↵" : "Ctrl ⇧ ↵"
  const closeKey = key + " ⇧ X"

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform))
  }, [])
  useEffect(() => {
    for (const { folder } of tab.panes) {
      if (catalog[folder] || requests.current.has(folder) || failures[folder])
        continue
      requests.current.add(folder)
      fetch("/api/terminal/" + folder, { credentials: "omit" })
        .then((r) => {
          if (!r.ok) throw Error()
          return r.json()
        })
        .then((rows) => setCatalog((v) => ({ ...v, [folder]: rows })))
        .catch(() => setFailures((v) => ({ ...v, [folder]: true })))
        .finally(() => requests.current.delete(folder))
    }
  }, [tab.panes, catalog, failures])
  useEffect(() => {
    if (!copyStatus) return
    const timer = setTimeout(() => setCopyStatus(""), 2400)
    return () => clearTimeout(timer)
  }, [copyStatus])
  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => setHint(""), 3200)
    return () => clearTimeout(timer)
  }, [hint])
  const patchTab = (patch: Partial<Workspace>) =>
    setTabs((all) => all.map((t) => (t.id === tabId ? { ...t, ...patch } : t)))
  const update = (patch: Partial<Pane>, idx = tab.current) =>
    patchTab({
      current: idx,
      panes: tab.panes.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
    })
  function endInput() {
    input.current?.blur()
    setDraft("")
    setMode("normal")
    setHint("")
  }
  function prompt(next: "command" | "find", value = "") {
    setMode(next)
    setDraft(value)
    setHint("")
    pointer.current = history.current.length
    input.current?.focus()
  }
  function select(id: number) {
    endInput()
    setTabId(id)
  }
  function add(folder = pane.folder) {
    if (tabs.length >= maxTabs) return setHint("最多同时打开 6 个标签")
    const id = ++serial.current
    setTabs([...tabs, newTab(id, folder)])
    select(id)
  }
  function remove(id: number) {
    if (tabs.length === 1) return setHint("输入 exit 或用右上角退出终端")
    const rest = tabs.filter((t) => t.id !== id)
    if (tabId === id)
      select(rest[Math.max(0, tabs.findIndex((t) => t.id === id) - 1)].id)
    setTabs(rest)
  }
  function close() {
    if (!split) return remove(tabId)
    patchTab({ current: 0, panes: [tab.panes[1 - tab.current]], zoom: false })
  }
  function divide(direction: Workspace["direction"]) {
    endInput()
    if (split) {
      patchTab({ direction, zoom: false, current: 1 - tab.current })
      return
    }
    patchTab({
      direction,
      panes: [pane, { ...pane, id: ++serial.current }],
      current: 1,
    })
  }
  function zoom() {
    if (!split) return setHint("先分屏，再放大当前窗格")
    patchTab({ zoom: !tab.zoom })
  }
  function cd(folder: Folder) {
    update({ ...initialPane(pane.id, folder) })
    setFailures((f) => ({ ...f, [folder]: false }))
  }
  function currentCommand() {
    if (!ssh) return ""
    const reader =
      pane.focus === "reader"
        ? document.querySelector<HTMLElement>(
            '[data-pane="' + pane.id + '"] [data-scroll]'
          )
        : null
    const fraction = reader
      ? reader.scrollTop /
        Math.max(1, reader.scrollHeight - reader.clientHeight)
      : 0
    return readerCommand(ssh, pane, selected?.id, fraction)
  }
  async function copySSH() {
    if (!ssh) return setHint("此站尚未开启 SSH 阅读")
    const line = help.current?.open ? copyLine : currentCommand()
    try {
      await navigator.clipboard.writeText(line)
      if (help.current?.open) setCopyStatus("已复制")
      else
        setHint(
          ssh.fingerprint
            ? "已复制命令 · 按 ? 核对 SSH 指纹"
            : "已复制 SSH 阅读命令"
        )
    } catch {
      if (!help.current?.open) showHelp()
      setCopyStatus("请手动复制")
    }
  }
  function showHelp() {
    endInput()
    setCopyLine(currentCommand())
    setCopyStatus("")
    help.current?.showModal()
  }
  function open(i = pane.index) {
    const entry = files[i]
    if (!entry) return setHint("没有找到这一项")
    if (!readable(pane.folder)) {
      window.open(entry.url, "_blank", "noopener,noreferrer")
      update({ index: i, focus: "files" })
    } else update({ index: i, focus: "reader" })
  }
  function execute() {
    const text = draft.trim().replace(/^:/, "")
    endInput()
    if (mode === "find") {
      update({ index: 0, filter: text, focus: "files" })
      return
    }
    if (!text) return
    history.current = [...history.current.slice(-49), text]
    const [verb, ...rest] = text.split(/\s+/)
    const arg = rest.join(" ")
    const dir = folderFor(arg)
    if (folderFor(verb)) return cd(folderFor(verb)!)
    if (/^\d+$/.test(verb)) return open(Number(verb) - 1)
    switch (verb) {
      case "cd":
      case "ls":
      case "dir":
        if (dir) return cd(dir)
        if (!arg && verb !== "cd")
          return update({ index: 0, filter: "", focus: "files" })
        if (["", "~", "..", "/"].includes(arg))
          return update({ focus: "folders" })
        return setHint("目录不存在 · help 查看命令")
      case "open":
      case "read":
      case "cat":
        if (dir) return cd(dir)
        return open(
          !arg
            ? pane.index
            : /^\d+$/.test(arg)
              ? Number(arg) - 1
              : files.findIndex((r) =>
                  r.title.toLowerCase().includes(arg.toLowerCase())
                )
        )
      case "find":
        return update({ index: 0, filter: arg, focus: "files" })
      case "split":
        return divide("rows")
      case "vsplit":
        return divide("columns")
      case "tab":
        return add(dir)
      case "zoom":
        return zoom()
      case "close":
      case "q":
        return close()
      case "ssh":
        void copySSH()
        return
      case "help":
      case "?":
        return showHelp()
      case "exit":
        window.location.assign("/")
        return
      default:
        setHint("未识别命令 · 输入 help 查看用法")
    }
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        help.current?.open ||
        document.querySelector("dialog[data-terminal-gallery][open]") ||
        e.isComposing ||
        e.defaultPrevented
      )
        return
      const k = e.key.toLowerCase(),
        primary = mac ? e.metaKey : e.ctrlKey
      const take = () => e.preventDefault()
      if (primary && e.altKey) {
        if (k === "enter") {
          take()
          add()
          return
        }
        if (/^Digit[1-6]$/.test(e.code)) {
          take()
          const target = tabs[Number(e.code.at(-1)) - 1]
          if (target) select(target.id)
          return
        }
        if (split && k.startsWith("arrow")) {
          take()
          patchTab({ current: k === "arrowleft" || k === "arrowup" ? 0 : 1 })
          return
        }
      }
      if (primary && e.shiftKey && k === "x") {
        take()
        close()
        return
      }
      if (primary && e.shiftKey && e.code === "Period") {
        take()
        zoom()
        return
      }
      if (primary && k === "enter" && (mac || e.shiftKey)) {
        take()
        divide("columns")
        return
      }
      // 浏览器保留的关闭标签快捷键在部分环境不会送达页面。另提供独立分屏键和工具栏。
      if (e.ctrlKey && k === "w" && !e.metaKey && mode === "normal") {
        take()
        divide("columns")
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (mode !== "normal") {
        if (k === "escape") {
          take()
          endInput()
          return
        }
        if (k === "enter") {
          take()
          execute()
          return
        }
        if (mode === "command" && k === "tab") {
          take()
          setDraft(complete(draft))
          return
        }
        if (mode === "command" && (k === "arrowup" || k === "arrowdown")) {
          take()
          pointer.current = Math.max(
            0,
            Math.min(
              history.current.length,
              pointer.current + (k === "arrowup" ? -1 : 1)
            )
          )
          setDraft(history.current[pointer.current] ?? "")
        }
        return
      }
      if (
        (k === "enter" || e.key === " ") &&
        e.target instanceof HTMLElement &&
        e.target.closest("a,button")
      )
        return
      if (k === "escape") {
        take()
        if (pane.focus !== "files") update({ focus: "files" })
        else if (pane.filter) update({ index: 0, filter: "" })
        else if (tab.zoom) patchTab({ zoom: false })
        return
      }
      if (k === "?") {
        take()
        showHelp()
        return
      }
      if (k === "/" || k === ":") {
        take()
        prompt(k === "/" ? "find" : "command")
        return
      }
      if (pane.focus === "reader" || pane.focus === "preview") {
        if (k === "u" && pane.focus === "reader") {
          take()
          if (!e.repeat)
            document
              .querySelector<HTMLAnchorElement>(
                '[data-pane="' + pane.id + '"] a[data-original-link]'
              )
              ?.click()
          return
        }
        if (k === "h" || k === "arrowleft" || k === "q") {
          take()
          update({ focus: "files" })
          return
        }
        const delta = (
          {
            j: 68,
            k: -68,
            arrowdown: 68,
            arrowup: -68,
            pagedown: 400,
            pageup: -400,
            " ": 380,
          } as Record<string, number>
        )[k]
        if (delta) {
          take()
          document
            .querySelector<HTMLElement>(
              '[data-pane="' + pane.id + '"] [data-scroll]'
            )
            ?.scrollBy(0, delta)
          return
        }
        if (k === "enter" && pane.focus === "preview") {
          take()
          open()
          return
        }
      } else {
        if (
          k === "j" ||
          k === "k" ||
          k === "arrowdown" ||
          k === "arrowup" ||
          k === "home" ||
          k === "end"
        ) {
          take()
          const jump = (i: number, length: number) =>
            Math.max(
              0,
              Math.min(
                length - 1,
                k === "home"
                  ? 0
                  : k === "end"
                    ? length - 1
                    : i + (k === "j" || k === "arrowdown" ? 1 : -1)
              )
            )
          if (pane.focus === "folders")
            update({
              folder:
                sections[jump(sections.indexOf(pane.folder), sections.length)],
              index: 0,
              filter: "",
            })
          else update({ index: jump(pane.index, files.length) })
          return
        }
        if (k === "h" || k === "arrowleft") {
          take()
          update({ focus: "folders" })
          return
        }
        if (k === "l" || k === "arrowright" || k === "enter") {
          take()
          if (pane.focus === "folders") update({ focus: "files" })
          else if (k === "enter") open()
          else if (selected) update({ focus: "preview" })
          return
        }
      }
      if (e.key.length === 1 && e.key !== " ") {
        take()
        prompt("command", e.key)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })
  const shortcuts = [
    ["上下选取 · 左右切换区域", "↑ ↓ ← →  /  h j k l"],
    ["站内阅读 · 原文 · 返回", "Enter  /  U  /  Esc"],
    ["筛选当前目录 · 命令行", "/  ·  :"],
    ["命令补全 · 历史记录", "Tab  ·  ↑ ↓"],
    ["左右分屏", splitKey],
    ["新建标签", key + " Alt ↵"],
    ["移动窗格焦点", key + " Alt ← → ↑ ↓"],
    ["选择标签", key + " Alt 1–6"],
    ["放大窗格", key + " ⇧ ."],
    ["关闭窗格或标签", closeKey],
  ]
  const modeName =
    mode === "find"
      ? "FIND"
      : mode === "command"
        ? "COMMAND"
        : pane.focus === "reader"
          ? "READ"
          : "NORMAL"
  return (
    <main
      lang="zh-CN"
      data-terminal=""
      className={s.terminal}
      onClick={(event) => {
        if (event.detail && event.target instanceof Element)
          event.target.closest<HTMLElement>("button,a")?.blur()
      }}
    >
      <header className={s.bar}>
        <div className={s.brand}>
          <TerminalSquare />
          <strong>InfBlog</strong>
        </div>
        <div ref={tabStrip} className={s.tabs}>
          {tabs.map((t, i) => (
            <div key={t.id} className={s.tab} data-current={t.id === tabId}>
              <button
                aria-pressed={t.id === tabId}
                onClick={() => select(t.id)}
                title={"切换标签 " + (i + 1)}
              >
                <span>{i + 1}</span>
                <b>~/{t.panes[t.current].folder}</b>
              </button>
              {tabs.length > 1 && (
                <button
                  aria-label={"关闭标签 " + (i + 1)}
                  onClick={() => remove(t.id)}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
        </div>
        <button
          aria-label="新建标签"
          title="新建标签"
          onClick={() => add()}
          disabled={tabs.length >= maxTabs}
        >
          <Plus />
        </button>
        <div className={s.tools}>
          <button
            title={"左右分屏  " + splitKey}
            aria-label="左右分屏"
            onClick={() => divide("columns")}
          >
            <Columns2 />
          </button>
          <button
            title="上下分屏"
            aria-label="上下分屏"
            onClick={() => divide("rows")}
          >
            <Rows2 />
          </button>
          {split && (
            <>
              <button
                title="放大或还原当前窗格"
                aria-label="放大或还原当前窗格"
                onClick={zoom}
              >
                {tab.zoom ? <Minimize2 /> : <Expand />}
              </button>
              <button
                title={"关闭窗格  " + closeKey}
                aria-label="关闭窗格"
                onClick={close}
              >
                <X />
              </button>
            </>
          )}
          <button
            aria-label="快捷键与命令"
            title="快捷键与命令  ?"
            onClick={showHelp}
          >
            <CircleHelp />
          </button>
          <a href="/" title="退出终端" aria-label="退出终端">
            <LogOut />
          </a>
        </div>
      </header>
      <div className={s.path}>
        <span>
          guest<span className={s.dim}>@</span>infblog
        </span>
        <ChevronRight />
        <span className={s.location}>
          ~<span> / </span>
          {pane.folder}
        </span>
        {pane.filter && (
          <button
            onClick={() => update({ filter: "", index: 0, focus: "files" })}
          >
            /{pane.filter} <X />
          </button>
        )}
        <span className={s.right}>
          <span className={s.dot} />{" "}
          {split ? "pane " + (tab.current + 1) + "/2" : "infsh"}
        </span>
      </div>
      <div
        className={s.workspace}
        data-layout={split && !tab.zoom ? tab.direction : "single"}
      >
        {/* 暂时离开的阅读窗格保留正文和滚动位置，不为隐藏的目录创建预览。 */}
        {tabs.flatMap((t) =>
          t.panes.map((p, i) => {
            const shown = t.id === tabId && (!t.zoom || i === t.current)
            if (!shown && p.focus !== "reader") return null
            return (
              <PaneView
                key={p.id}
                pane={p}
                entries={catalog[p.folder]}
                hidden={!shown}
                active={shown && i === t.current}
                failed={!!failures[p.folder]}
                retry={() => setFailures((f) => ({ ...f, [p.folder]: false }))}
                activate={() => {
                  if (tab.current !== i) patchTab({ current: i })
                }}
                change={(v) => update(v, i)}
              />
            )
          })
        )}
      </div>
      <div className={s.prompt} data-mode={mode}>
        <span>~/{pane.folder}</span>
        <ChevronRight />
        <input
          ref={input}
          maxLength={250}
          aria-label={mode === "find" ? "筛选当前目录" : "终端命令"}
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onFocus={() => setMode((m) => (m === "normal" ? "command" : m))}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setMode("normal")
            setDraft("")
          }}
          placeholder={
            hint ||
            (mode === "normal"
              ? "输入命令，或按 / 搜索"
              : mode === "find"
                ? "输入关键词，回车筛选"
                : "help")
          }
        />
        <button
          aria-label="执行命令"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            if (mode === "normal") prompt("command")
            else execute()
          }}
        >
          <CornerDownLeft />
        </button>
      </div>
      <footer className={s.status}>
        <strong data-mode={modeName}>{modeName}</strong>
        <span className={s.progress}>
          {files.length ? pane.index + 1 : 0} / {files.length}
        </span>
        <div className={s.keys}>
          {pane.focus === "reader" ? (
            <>
              <span>↑ ↓ 滚动</span>
              <button onClick={() => update({ focus: "files" })}>
                Esc 返回
              </button>
            </>
          ) : (
            <>
              <span>↑ ↓ 选择</span>
              <button onClick={() => open()}>↵ 打开</button>
              <button onClick={() => prompt("find")}>/ 筛选</button>
            </>
          )}
          <button onClick={showHelp}>? 帮助</button>
        </div>
        <span className={s.encoding}>UTF-8</span>
      </footer>
      <dialog
        ref={help}
        className={s.help}
        onClick={(e) => {
          if (e.target === help.current) help.current.close()
        }}
      >
        <section>
          <header>
            <Command /> 快捷键与命令
            <button aria-label="关闭帮助" onClick={() => help.current?.close()}>
              <X />
            </button>
          </header>
          {shortcuts.map(([a, b]) => (
            <div key={a}>
              {a}
              <kbd>{mac ? b.replace("Alt", "⌥") : b}</kbd>
            </div>
          ))}
          <p>
            输入命令后按回车。中文或英文目录名都可用，冒号可直接进入命令行。
          </p>
          <code>
            cd posts　 ls docs　 cat 2　 find 设计
            <br />
            split　 vsplit　 tab tech　 zoom　 close　 exit
          </code>
          {ssh && (
            <>
              <div className={s.sshTools}>
                <kbd>:ssh</kbd>
                <button
                  type="button"
                  onClick={() => void copySSH()}
                  aria-live="polite"
                >
                  {copyStatus ||
                    (copyLine && copyLine !== ssh.command
                      ? "复制 SSH 续读命令"
                      : "复制 SSH 连接命令")}
                </button>
              </div>
              <code className={s.copyLine} aria-label="SSH 阅读命令">
                {copyLine || ssh.command}
              </code>
              {ssh.fingerprint && (
                <>
                  <p>首次连接请核对主机指纹。阅读无需密码或个人密钥。</p>
                  <code className={s.copyLine} aria-label="SSH 主机指纹">
                    {ssh.fingerprint}
                  </code>
                </>
              )}
            </>
          )}
          <p>{sections.map((k) => k + " " + folders[k]).join("　")}</p>
        </section>
      </dialog>
    </main>
  )
}
