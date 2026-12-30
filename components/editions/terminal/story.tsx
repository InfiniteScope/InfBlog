import { memo, useEffect, useState } from "react"
import { fetchBody, type Entry } from "./model"

type StoryBody = Awaited<ReturnType<typeof fetchBody>>

// 订阅内容只作为文本节点。不要交给博客的 Markdown、公式或图片组件。
export function StoryText({
  entry,
  body,
}: {
  entry: Entry
  body: StoryBody | null
}) {
  const content = body?.content.trim()
  const article = body?.kind === "article" && !!content
  const text = article || body?.kind === "summary" ? content : ""
  const copy = text || entry.summary.trim()
  const kind = article ? "article" : copy ? "summary" : "unavailable"
  return (
    <section data-terminal-story={kind}>
      <div>
        <strong>{article ? "正文" : copy ? "摘要" : "暂无正文"}</strong>
        <bdi>{new URL(entry.url).hostname}</bdi>
      </div>
      <p dir="auto">
        {copy || "这条动态暂时没有可供站内阅读的内容，可通过右上角查看原文。"}
      </p>
    </section>
  )
}

function Story({ entry, folder }: { entry: Entry; folder: "tech" | "feed" }) {
  const [body, setBody] = useState<StoryBody | null>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    fetchBody(folder, entry.id, signal)
      .then((response) => {
        if (!signal.aborted) setBody(response)
      })
      .catch(() => {
        if (!signal.aborted) setBody(null)
      })
    return () => controller.abort()
  }, [folder, entry.id, attempt])
  if (body === undefined) return <p role="status">正在读取正文…</p>
  return (
    <>
      <StoryText entry={entry} body={body} />
      {body === null && (
        <p role="alert">
          未能载入本站保存的内容。{" "}
          <button
            onClick={() => {
              setBody(undefined)
              setAttempt((n) => n + 1)
            }}
          >
            重试
          </button>
        </p>
      )}
    </>
  )
}

export default memo(Story)
