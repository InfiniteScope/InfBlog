import {
  createContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SetStateAction,
} from "react"
import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minus,
  Plus,
  X,
} from "lucide-react"

export const OpenImage = createContext<
  ((button: HTMLButtonElement) => void) | null
>(null)

interface Selection {
  photos: { src: string; alt: string }[]
  index: number
  restore: () => void
}

export function ImageGallery({ children }: { children: ReactNode }) {
  const [selection, select] = useState<Selection | null>(null)
  const open = useCallback((button: HTMLButtonElement) => {
    // 只收集本篇已经通过同源校验的插图，不预取其他图片或查询相邻窗格。
    const article = button.closest("article")
    const paper = article?.closest<HTMLElement>("[data-scroll]")
    if (!article || !paper) return
    const images = Array.from(
      article.querySelectorAll<HTMLImageElement>(
        "button[data-terminal-image] > img"
      )
    )
    const index = images.findIndex((image) => image.parentNode === button)
    if (index < 0) return
    const { scrollTop, scrollLeft } = paper
    select({
      // 只有主动放大时才取该张原图，保留 1:1 查看细节的能力。
      photos: images.map(({ src, alt, dataset }) => ({
        src: dataset.original || src,
        alt,
      })),
      index,
      restore() {
        select(null)
        button.focus({ preventScroll: true })
        paper.scrollTo(scrollLeft, scrollTop)
      },
    })
  }, [])
  return (
    <OpenImage.Provider value={open}>
      {children}
      {selection && <GalleryDialog {...selection} />}
    </OpenImage.Provider>
  )
}

interface Point {
  x: number
  y: number
}
interface Frame {
  width: number
  height: number
  imageWidth: number
  imageHeight: number
  fit: number
}
const center = { x: 0, y: 0 }
const initial = { ...center, scale: 1 }
const clamp = (value: number, bound: number) =>
  bound === 0 ? 0 : Math.min(bound, Math.max(-bound, value))

// 坐标原点为可视区域中心。缩放时保持指尖下的内容不变，不允许将整张图拖出视口。
export function moveImage(
  view: typeof initial,
  frame: Frame,
  factor: number,
  anchor = center,
  delta = center
) {
  const scale = Math.max(
    1,
    Math.min(Math.max(8, 1 / frame.fit), view.scale * factor)
  )
  if (scale === 1) return initial
  const ratio = scale / view.scale
  return {
    scale,
    x: clamp(
      anchor.x + (view.x - anchor.x) * ratio + delta.x,
      Math.max(0, (frame.imageWidth * scale - frame.width) / 2)
    ),
    y: clamp(
      anchor.y + (view.y - anchor.y) * ratio + delta.y,
      Math.max(0, (frame.imageHeight * scale - frame.height) / 2)
    ),
  }
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const middle = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
})
const difference = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })

// 触控板与多点触屏可能在一次屏幕刷新内上报多次位移。
// 按顺序累积几何变换，每帧仅提交一次 React 更新。
function useFrameView() {
  const latest = useRef(initial)
  const pending = useRef<number | null>(null)
  const [view, commit] = useState(initial)
  const cancel = useCallback(() => {
    if (pending.current !== null) cancelAnimationFrame(pending.current)
    pending.current = null
  }, [])
  useEffect(() => cancel, [cancel])
  const setView = useCallback(
    (action: SetStateAction<typeof initial>) => {
      if (typeof action !== "function") {
        cancel()
        latest.current = action
        commit(action)
        return
      }
      latest.current = action(latest.current)
      if (pending.current === null) {
        pending.current = requestAnimationFrame(() => {
          pending.current = null
          commit(latest.current)
        })
      }
    },
    [cancel]
  )
  return [view, setView] as const
}

function GalleryDialog({ photos, index, restore }: Selection) {
  const dialog = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const points = useRef(new Map<number, Point>())
  const swipe = useRef<Point | null>(null)
  const [current, setCurrent] = useState(index)
  const [view, setView] = useFrameView()
  const [frame, setFrame] = useState<Frame | null>(null)
  const [failed, setFailed] = useState(false)
  const photo = photos[current]
  const multiple = photos.length > 1
  function next(direction: number) {
    if (!multiple) return
    points.current.clear()
    swipe.current = null
    setView(initial)
    setFrame(null)
    setFailed(false)
    setCurrent((i) => (i + direction + photos.length) % photos.length)
  }
  useEffect(() => {
    const el = dialog.current!
    if (!el.open) el.showModal()
  }, [])
  useEffect(() => {
    const el = stage.current!
    const img = image.current!
    const measure = () => {
      if (!img.naturalWidth || !img.offsetWidth) return
      setFrame({
        width: el.clientWidth,
        height: el.clientHeight,
        imageWidth: img.offsetWidth,
        imageHeight: img.offsetHeight,
        fit: img.offsetWidth / img.naturalWidth,
      })
      setView(initial)
    }
    const resize = new ResizeObserver(measure)
    resize.observe(el)
    img.addEventListener("load", measure)
    if (img.complete) {
      if (!img.naturalWidth) setFailed(true)
      else measure()
    }
    return () => {
      resize.disconnect()
      img.removeEventListener("load", measure)
    }
  }, [current, setView])
  function relative(e: { clientX: number; clientY: number }) {
    const box = stage.current!.getBoundingClientRect()
    return {
      x: e.clientX - box.left - box.width / 2,
      y: e.clientY - box.top - box.height / 2,
    }
  }
  function zoom(factor: number, anchor = center, delta = center) {
    if (frame) setView((v) => moveImage(v, frame, factor, anchor, delta))
  }
  useEffect(() => {
    const el = stage.current!
    function wheel(event: WheelEvent) {
      event.preventDefault()
      if (!frame) return
      const origin = relative(event)
      const pixels = event.deltaY * (event.deltaMode === 0 ? 1 : 20)
      setView((v) =>
        moveImage(v, frame, Math.exp(-clamp(pixels, 120) / 420), origin)
      )
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => el.removeEventListener("wheel", wheel)
  }, [frame, setView])
  const actual = frame ? 1 / frame.fit : 1
  const percent = frame ? Math.round(100 * view.scale * frame.fit) + "%" : "—"
  return (
    <dialog
      ref={dialog}
      data-terminal-gallery=""
      aria-label="正文图片"
      onClose={restore}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.nativeEvent.isComposing
        )
          return
        switch (event.key) {
          case "q":
            dialog.current?.close()
            break
          case "ArrowLeft":
          case "h":
            event.shiftKey ? zoom(1, center, { x: 60, y: 0 }) : next(-1)
            break
          case "ArrowRight":
          case "l":
            event.shiftKey ? zoom(1, center, { x: -60, y: 0 }) : next(1)
            break
          case "ArrowUp":
            zoom(1, center, { x: 0, y: 60 })
            break
          case "ArrowDown":
            zoom(1, center, { x: 0, y: -60 })
            break
          case "+":
          case "=":
            zoom(1.25)
            break
          case "-":
            zoom(0.8)
            break
          case "0":
            setView(initial)
            break
          case "1":
            zoom(actual / view.scale)
            break
          default:
            return
        }
        event.preventDefault()
      }}
    >
      <header>
        <span aria-live="polite">
          {current + 1} / {photos.length}
        </span>
        <strong>{photo.alt || "正文图片"}</strong>
        <button
          type="button"
          aria-label="关闭图片"
          title="关闭图片 (Esc)"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
      </header>
      <div
        ref={stage}
        data-zoomed={view.scale > 1}
        onDoubleClick={(e) =>
          view.scale > 1 ? setView(initial) : zoom(2, relative(e))
        }
        onPointerDown={(event) => {
          if (event.button !== 0 || points.current.size >= 2) return
          const pos = relative(event)
          event.currentTarget.setPointerCapture(event.pointerId)
          points.current.set(event.pointerId, pos)
          swipe.current =
            points.current.size === 1 && view.scale === 1 ? pos : null
        }}
        onPointerMove={(event) => {
          const active = points.current
          const old = active.get(event.pointerId)
          if (!old) return
          const pos = relative(event)
          active.set(event.pointerId, pos)
          const other = [...active.entries()].find(
            ([id]) => id !== event.pointerId
          )?.[1]
          if (other) {
            const before = middle(old, other)
            zoom(
              distance(pos, other) / Math.max(1, distance(old, other)),
              before,
              difference(middle(pos, other), before)
            )
          } else if (!swipe.current) zoom(1, center, difference(pos, old))
        }}
        onPointerUp={(event) => {
          if (!points.current.delete(event.pointerId) || !swipe.current) return
          const delta = difference(relative(event), swipe.current)
          swipe.current = null
          if (Math.abs(delta.x) > Math.max(46, Math.abs(delta.y) * 1.5))
            next(delta.x < 0 ? 1 : -1)
        }}
        onLostPointerCapture={(event) => {
          if (points.current.delete(event.pointerId)) swipe.current = null
        }}
      >
        <img
          key={current}
          ref={image}
          draggable={false}
          decoding="async"
          fetchPriority="high"
          referrerPolicy="no-referrer"
          alt={photo.alt}
          src={photo.src}
          onError={() => setFailed(true)}
          style={{
            visibility: frame ? "visible" : "hidden",
            transform:
              "translate3d(" +
              view.x +
              "px," +
              view.y +
              "px,0) scale(" +
              view.scale +
              ")",
          }}
        />
        {!frame && (
          <span role="status">
            {failed ? "图片暂时无法显示" : "正在载入图片…"}
          </span>
        )}
      </div>
      <footer>
        {multiple && (
          <button
            type="button"
            aria-label="上一张"
            title="上一张 (←)"
            onClick={() => next(-1)}
          >
            <ChevronLeft />
          </button>
        )}
        <button
          type="button"
          aria-label="缩小"
          title="缩小 (-)"
          disabled={view.scale === 1}
          onClick={() => zoom(0.8)}
        >
          <Minus />
        </button>
        <button
          type="button"
          aria-label="原始尺寸"
          title="原始尺寸 (1)"
          disabled={!frame}
          onClick={() => zoom(actual / view.scale)}
        >
          {percent}
        </button>
        <button
          type="button"
          aria-label="放大"
          title="放大 (+)"
          disabled={!frame || view.scale >= Math.max(8, actual)}
          onClick={() => zoom(1.25)}
        >
          <Plus />
        </button>
        <button
          type="button"
          aria-label="适应窗口"
          title="适应窗口 (0)"
          onClick={() => setView(initial)}
        >
          <Maximize />
        </button>
        {multiple && (
          <button
            type="button"
            aria-label="下一张"
            title="下一张 (→)"
            onClick={() => next(1)}
          >
            <ChevronRight />
          </button>
        )}
      </footer>
    </dialog>
  )
}
