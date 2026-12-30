import { useEffect, useRef, type ReactNode } from "react"
import type { KatexOptions } from "katex"

export const mathOptions: KatexOptions = {
  output: "mathml",
  trust: false,
  strict: "ignore",
  maxSize: 20,
  maxExpand: 500,
  throwOnError: true,
}

// Markdown 仅保留文本占位。靠近视口后才载入 KaTeX，用原生 MathML
// 排版，不为终端目录和无公式正文下载字体或注入全站样式。
export function FormulaScope({ children }: { children: ReactNode }) {
  const parent = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const article = parent.current!
    const formulas = article.querySelectorAll<HTMLElement>(
      "[data-terminal-math]"
    )
    if (!formulas.length) return

    let cancelled = false
    let frame = 0
    const queue = new Set<HTMLElement>()
    let math: typeof import("katex").default | undefined
    let loading = false

    function draw() {
      frame = 0
      const end = performance.now() + 5
      for (const element of queue) {
        queue.delete(element)
        const source = element.textContent || ""
        if (element.querySelector("math") || !source || source.length > 8192)
          continue
        try {
          math!.render(source, element, {
            ...mathOptions,
            displayMode: element.dataset.terminalMath === "display",
          })
        } catch {
          // 某个公式无效，不影响其他公式和正文。
          element.textContent = source
        }
        if (performance.now() >= end) break
      }
      if (queue.size) frame = requestAnimationFrame(draw)
    }

    function flush() {
      if (cancelled || !queue.size || frame) return
      if (math) {
        frame = requestAnimationFrame(draw)
      } else if (!loading) {
        loading = true
        void import("katex").then(
          ({ default: katex }) => {
            math = katex
            flush()
          },
          () => {
            // 离线或资源载入失败时保留公式文本。
            loading = false
          }
        )
      }
    }

    let observer: IntersectionObserver | undefined
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(
        (entries, self) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue
            self.unobserve(entry.target)
            queue.add(entry.target as HTMLElement)
          }
          flush()
        },
        { root: article.closest("[data-scroll]"), rootMargin: "600px 0px" }
      )
      formulas.forEach((el) => observer!.observe(el))
    } else {
      formulas.forEach((el) => queue.add(el))
      flush()
    }
    return () => {
      cancelled = true
      observer?.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [children])
  return <div ref={parent}>{children}</div>
}
