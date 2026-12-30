import type { PostStats } from "@prisma/client"
import { getAllDocs } from "@/lib/docs"
import { getAllPosts } from "@/lib/mdx"
import { currentMonthKey } from "@/lib/post-stats"
import { prisma } from "@/lib/prisma"

const labels = ["普通网页", "网页终端", "SSH", "原生客户端"]
const colors = ["bg-sky-500", "bg-teal-500", "bg-violet-500", "bg-amber-500"]
const fmt = (value: number) => value.toLocaleString("zh-CN")

function counts(row: PostStats | undefined, month: string | null) {
  if (!row || (month && row.monthKey !== month)) return [0, 0, 0, 0]
  const terminals = month
    ? [row.terminalMonthViews, row.sshMonthViews, row.nativeMonthViews]
    : [row.terminalViews, row.sshViews, row.nativeViews]
  const total = month ? row.monthViews : row.totalViews
  return [Math.max(0, total - sum(terminals)), ...terminals]
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

export async function ReadingSources() {
  const [stats, posts, docs] = await Promise.all([
    prisma.postStats.findMany(),
    getAllPosts(),
    getAllDocs(),
  ])
  const month = currentMonthKey()
  const byId = new Map(stats.map((row) => [row.type + "/" + row.slug, row]))
  const items = [
    ...posts.map(({ title, slug }) => ({
      title,
      key: "post/" + slug,
      kind: "文章",
    })),
    ...docs.map(({ title, slug }) => ({
      title,
      key: "doc/" + slug,
      kind: "文库",
    })),
  ]
    .map((item) => {
      const row = byId.get(item.key)
      return { ...item, total: counts(row, null), current: counts(row, month) }
    })
    .sort(
      (a, b) => sum(b.current) - sum(a.current) || sum(b.total) - sum(a.total)
    )
  const total = labels.map((_, i) => sum(items.map((item) => item.total[i])))
  const current = labels.map((_, i) =>
    sum(items.map((item) => item.current[i]))
  )
  return (
    <section
      id="reading-sources"
      className="rounded-xl border border-border bg-card/50 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-base font-medium">正文阅读来源</h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          本月 {fmt(sum(current))} · 累计 {fmt(sum(total))}
        </span>
      </div>
      <div
        className="my-4 flex h-1.5 overflow-hidden rounded-full bg-muted"
        aria-hidden
      >
        {labels.map((label, i) => (
          <span
            key={label}
            className={colors[i]}
            style={{
              width: (100 * current[i]) / Math.max(1, sum(current)) + "%",
            }}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {labels.map((label, i) => (
          <div key={label} className="tabular-nums">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className={"size-2 rounded-full " + colors[i]} />
              {label}
            </div>
            <div className="mt-1 font-mono text-xl">{fmt(current[i])}</div>
            <div className="text-xs text-muted-foreground">
              累计 {fmt(total[i])}
            </div>
          </div>
        ))}
      </div>
      <details className="mt-4 border-t border-border pt-3 text-xs">
        <summary className="cursor-pointer font-medium">
          按篇查看 · 本月 / 累计
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[650px] text-right tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="text-left">文章与文库</th>
                {labels.map((l) => (
                  <th key={l}>{l}</th>
                ))}
                <th>合计</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.key} className="border-b border-border/50">
                  <th
                    scope="row"
                    className="max-w-[220px] py-2 pr-3 text-left font-normal"
                  >
                    <span className="mr-2 text-muted-foreground">
                      {item.kind}
                    </span>
                    {item.title}
                  </th>
                  {labels.map((l, i) => (
                    <td key={l}>
                      {fmt(item.current[i])} / {fmt(item.total[i])}
                    </td>
                  ))}
                  <td className="font-medium">
                    {fmt(sum(item.current))} / {fmt(sum(item.total))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        按已发布的文章与文库统计，历史阅读归入普通网页。终端打开正文后计数，同一会话同一篇只计一次。这里的阅读次数与站点访问次数分开计算。
      </p>
    </section>
  )
}
