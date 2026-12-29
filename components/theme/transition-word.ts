import { getMoonHome, setMoonCovered } from "./moon-home"
import { drawEclipse } from "./transition-orbit"

type Callbacks = {
  onSwap(): void
  onDone(): void
  ready(): boolean
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number, from: number, to: number) => {
  const p = Math.max(0, Math.min(1, (t - from) / (to - from)))
  return p * p * (3 - 2 * p)
}

type Moon = ReturnType<typeof getMoonHome>

// 回程开头经典树还未挂载，先按同一字体量出月亮两侧的字形。
// 只有真正拿到经典标题的基线后才开始移向标题，避免预估落点造成折返。
function measure(ctx: CanvasRenderingContext2D, enter: boolean) {
  const word = document.querySelector<HTMLElement>("[data-classic-word]")
  const o = word?.querySelector<HTMLElement>("[data-classic-o]")
  const b = o?.getBoundingClientRect()
  if (!enter && (!b || !b.width || b.top < 48 || b.bottom > innerHeight))
    return null
  const style = getComputedStyle(o ?? document.body)
  const size = o ? parseFloat(style.fontSize) : innerWidth < 768 ? 30 : 48
  ctx.font =
    (o ? style.fontWeight : "400") + " " + size + "px " + style.fontFamily
  if ("letterSpacing" in ctx)
    ctx.letterSpacing =
      o && style.letterSpacing !== "normal"
        ? style.letterSpacing
        : -size * 0.025 + "px"
  const mark = ctx.measureText("o")
  const r = (mark.actualBoundingBoxAscent + mark.actualBoundingBoxDescent) / 2
  if (!Number.isFinite(r) || r < 2) return null
  const baseline = mark.actualBoundingBoxAscent - r
  const offset = (mark.actualBoundingBoxRight - mark.actualBoundingBoxLeft) / 2
  const center = (mark.fontBoundingBoxAscent - mark.fontBoundingBoxDescent) / 2
  const text = word?.textContent ?? "InfBlog"
  const index = text.lastIndexOf("o")
  if (index < 0) return null
  const left = text.slice(0, index)
  const right = text.slice(index + 1)
  return {
    word,
    visibility: word?.style.visibility ?? "",
    x: b ? b.left + offset : 0,
    y: b ? b.top + b.height / 2 + (center || r) - baseline : 0,
    r,
    offset,
    baseline,
    left,
    right,
    color: style.color,
    night: document.documentElement.classList.contains("dark"),
    paper:
      "hsl(" +
      getComputedStyle(document.documentElement).getPropertyValue(
        "--background"
      ) +
      ")",
    leftWidth: ctx.measureText(left).width,
    after: mark.width - offset,
  }
}

type Title = NonNullable<ReturnType<typeof measure>>

// 同一条时间线，0 是纸面，1 是夜空。光线横穿字标时逐像素反相，
// 不在中间把标题抹去，也无需把字标移到另一个居中的过场画面。
function paper(
  ctx: CanvasRenderingContext2D,
  a: Title,
  w: number,
  h: number,
  t: number,
  moon: Moon
) {
  const opacity = smooth(t, 0.01, 0.265) * (1 - smooth(t, 0.828, 0.993))
  if (opacity <= 0) return
  ctx.save()
  ctx.globalAlpha = opacity
  // 按斜线在整个视口的投影计算起止位置，竖屏右下角也能完整进入夜色。
  const slope = Math.min(0.34, (w / h) * 0.42)
  const band = (w + h * slope) * 0.36
  const dx = band / (1 + slope * slope)
  const x = mix(-band, w + h * slope, smooth(t, 0.3, 0.645))
  const field = ctx.createLinearGradient(x, 0, x + dx, slope * dx)
  field.addColorStop(0, "#06070b")
  field.addColorStop(0.23, "#121b2b")
  field.addColorStop(0.48, a.night ? "#1a2835" : "#586b82")
  field.addColorStop(0.72, a.night ? "#1c2c2f" : "#e0ecf7")
  field.addColorStop(1, a.paper)
  ctx.fillStyle = field
  ctx.fillRect(0, 0, w, h)
  const night = smooth(t, 0.45, 0.67)
  if (night > 0) {
    ctx.globalAlpha = opacity * night
    const halo = ctx.createRadialGradient(
      moon.cx,
      moon.cy,
      0,
      moon.cx,
      moon.cy,
      Math.max(w, h) * 0.59
    )
    halo.addColorStop(0, "#36497535")
    halo.addColorStop(1, "#18203600")
    ctx.fillStyle = halo
    ctx.fillRect(0, 0, w, h)
    // 固定取样的微弱星尘，不随帧随机闪烁。
    const count = Math.min(420, Math.ceil((w * h) / 3100))
    ctx.fillStyle = "#d8e6ff"
    for (let i = 1; i <= count; i++) {
      const light = (i * 0.45617) % 1
      const size = 0.5 + ((i * 0.71421) % 1)
      ctx.globalAlpha = opacity * night * (0.09 + 0.47 * light * light)
      ctx.fillRect(
        ((i * 0.75487766) % 1) * w,
        ((i * 0.56984029) % 1) * h,
        size,
        size
      )
    }
  }
  ctx.restore()
}

function draw(ctx: CanvasRenderingContext2D, a: Title, moon: Moon, t: number) {
  const path = smooth(t, 0.131, 0.689)
  const settle = smooth(t, 0.64, 0.865)
  const ink = smooth(t, 0.32, 0.67)
  const phase = smooth(t, 0.477, 0.611)
  const x = mix(a.x, moon.cx, path)
  const y = mix(a.y, moon.cy, path)
  const r =
    a.r * Math.pow(moon.R / a.r, path) * (1 + 0.074 * Math.sin(Math.PI * path))
  // 色散和镜片沿着原来的入射角收束，始终与字孔同心。
  const alpha = 1 - smooth(t, 0.834, 0.985)
  const scale = r / a.r
  const leftGap = mix(a.offset * scale, r * 1.13, ink)
  const rightGap = mix(a.after * scale, r * 1.13, ink)
  const space = Math.max(leftGap + 1, mix(x - 5, moon.cx - moon.left, path))
  const width = mix(
    Math.min(a.leftWidth * scale, space - leftGap),
    space - leftGap,
    settle
  )
  ctx.save()
  ctx.translate(x, y)
  ctx.globalAlpha = alpha
  if (t >= 0.265 && t < 0.65 && !a.night) {
    ctx.globalCompositeOperation = "difference"
    ctx.fillStyle = `rgb(${mix(216, 237, ink)},${mix(205, 239, ink)},${mix(204, 245, ink)})`
  } else {
    ctx.fillStyle = t < 0.5 ? a.color : "#edeff5"
  }
  ctx.save()
  ctx.globalAlpha *= 1 - smooth(t, 0.554, 0.625)
  ctx.scale(scale, scale)
  ctx.fillText("o", -a.offset, a.baseline)
  ctx.restore()
  const weight = 0.121 * smooth(t, 0.65, 0.84) * a.r
  const side = (text: string, origin: number, scaleX: number) => {
    ctx.save()
    ctx.translate(origin, 0)
    ctx.scale(scaleX, scale * (1 - 0.15 * ink - 0.17 * settle))
    if (weight > 0) {
      ctx.lineJoin = "round"
      ctx.lineWidth = weight
      ctx.strokeStyle = ctx.fillStyle
      ctx.strokeText(text, 0, a.baseline)
    }
    ctx.fillText(text, 0, a.baseline)
    ctx.restore()
  }
  side(a.left, -leftGap - width, width / a.leftWidth)
  side(a.right, rightGap, scale * (1 - 0.15 * ink - 0.18 * settle))
  ctx.restore()

  if (phase > 0) {
    ctx.save()
    ctx.globalAlpha = phase * (1 - smooth(t, 0.85, 1))
    drawEclipse(
      ctx,
      x,
      y,
      r,
      smooth(t, 0.61, 0.877),
      smooth(t, 0.71, 0.968),
      moon.angle,
      1 - smooth(t, 0.48, 0.638)
    )
    ctx.restore()
  }
}

// 让真实播放器比正文略早显影。保留当前曲目、封面和进度，不另造一个飞行中的唱片。
function revealRadio(ctx: CanvasRenderingContext2D, t: number) {
  const alpha = 1 - smooth(t, 0.145, 0.3) + smooth(t, 0.815, 0.935)
  if (alpha <= 0) return
  const card = document.querySelector<HTMLElement>(
    "[data-home] [data-radio-card]"
  )
  const mobile = document.querySelector<HTMLElement>("[data-mini-album]")
  const rect = card?.getBoundingClientRect()
  const mini = mobile?.getBoundingClientRect()
  ctx.save()
  ctx.globalCompositeOperation = "destination-out"
  ctx.globalAlpha = alpha
  ctx.fillStyle = "#000"
  ctx.beginPath()
  if (rect && rect.width && rect.height && rect.top < innerHeight)
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 16)
  else if (mini && mini.width)
    ctx.arc(
      mini.x + mini.width / 2,
      mini.y + mini.height / 2,
      mini.width / 2,
      0,
      Math.PI * 2
    )
  ctx.fill()
  ctx.restore()
}

export function playWordTransition(
  canvas: HTMLCanvasElement,
  explore: boolean,
  cb: Callbacks
) {
  const ctx = canvas.getContext("2d")
  if (!ctx) {
    cb.onSwap()
    cb.onDone()
    return () => {}
  }
  const w = innerWidth,
    h = innerHeight
  const dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2800000 / (w * h)))
  canvas.width = Math.ceil(w * dpr)
  canvas.height = Math.ceil(h * dpr)
  ctx.scale(dpr, dpr)
  let title = measure(ctx, !explore)
  let moon = getMoonHome()
  const long = !!title && (explore || (moon.visible && moon.ready))
  const main = document.querySelector("main")?.getBoundingClientRect()
  const top = Math.max(0, main?.top ?? 0)
  const rail = Math.max(0, main?.left ?? 0)
  const duration = long ? 1430 : 300
  const gate = long ? (explore ? 0.415 : 0.313) : 0.5
  const swapAt = long ? (explore ? 0.302 : 0.19) : 0.46
  let start = performance.now(),
    previous = start,
    slack = 240,
    waiting = 0,
    raf = 0
  let swapped = false,
    released = false,
    done = false

  const clean = () => {
    done = true
    setMoonCovered(false)
    cancelAnimationFrame(raf)
    window.removeEventListener("keydown", skip)
    window.removeEventListener("resize", resize)
    if (title?.word) title.word.style.visibility = title.visibility
  }
  const finish = () => {
    if (done) return
    clean()
    if (!swapped) cb.onSwap()
    cb.onDone()
  }
  const skip = (e: KeyboardEvent) => {
    if (e.key === "Escape") finish()
  }
  const resize = () => {
    if (Math.abs(innerWidth - w) > 25 || Math.abs(innerHeight - h) > h * 0.22)
      finish()
  }
  const tick = (now: number) => {
    // 首次创建着色器、挂载新树偶有长帧。把跳过的位移摊回后面的帧，
    // 最多延长 240ms。离开标签再回来时直接收尾。
    if (long && now - previous > 40 && now - previous < 500) {
      const extra = Math.min(slack, now - previous - 40)
      start += extra
      slack -= extra
    }
    previous = now
    let p = Math.max(0, (now - start) / duration)
    if (p >= swapAt && !swapped) {
      swapped = true
      cb.onSwap()
    }
    if (p >= gate && !released) {
      const firstWait = !waiting
      if (!waiting) waiting = now
      if (cb.ready()) {
        if (!long) released = true
        else if (explore) {
          moon = getMoonHome()
          released = moon.ready || now - waiting > 640
        } else {
          const target = measure(ctx, false)
          if (target) {
            title = target
            if (target.word) target.word.style.visibility = "hidden"
            released = true
          } else if (now - waiting > 300) return finish()
        }
      }
      if (!released) {
        if (now - waiting > 3000) return finish()
        p = gate
        start = now - p * duration
        if (!firstWait) return
      }
    }
    if (p >= 1) return finish()
    ctx.clearRect(0, 0, w, h)
    if (title && long) {
      const t = explore ? p : 1 - p
      setMoonCovered(t < 0.797)
      if (explore && released && t > 0.665 && t < 0.99) moon = getMoonHome()
      paper(ctx, title, w, h, t, moon)
      // 导航和侧边栏保留到换树前一刻，再先于正文回来。
      const chrome = 1 - smooth(t, 0.17, 0.3) + smooth(t, 0.814, 0.93)
      if (chrome > 0) {
        ctx.save()
        ctx.globalCompositeOperation = "destination-out"
        ctx.globalAlpha = chrome
        ctx.fillRect(0, 0, w, top)
        ctx.fillRect(0, top, rail, h - top)
        ctx.restore()
      }
      revealRadio(ctx, t)
      draw(ctx, title, moon, t)
    } else {
      ctx.save()
      ctx.globalAlpha = smooth(p, 0, 0.45) * (1 - smooth(p, 0.5, 1))
      ctx.fillStyle = "#080a10"
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    }
  }
  const frame = (now: number) => {
    if (done) return
    try {
      tick(now)
    } catch (error) {
      console.warn("转场提前结束", error)
      finish()
    }
    if (!done) raf = requestAnimationFrame(frame)
  }
  window.addEventListener("keydown", skip)
  window.addEventListener("resize", resize)
  if (long && title?.word) title.word.style.visibility = "hidden"
  frame(start)
  return clean
}
