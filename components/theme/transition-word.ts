import { getMoonHome, setMoonCovered, setMoonTransitioning } from "./moon-home"
import { drawEclipse, moonTexture, lights, makeLight } from "./transition-orbit"

export function warmTransition() {
  moonTexture()
  lights()
}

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

let fieldMap: { key: string; tile: HTMLCanvasElement } | undefined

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
  const opacity = smooth(t, 0.01, 0.215) * (1 - smooth(t, 0.875, 0.997))
  if (opacity <= 0) return
  ctx.save()
  ctx.globalAlpha = opacity
  // 按斜线在整个视口的投影计算起止位置，竖屏右下角也能完整进入夜色。
  const slope = Math.min(0.34, (w / h) * 0.42)
  const band = (w + h * slope) * 0.36
  const span = w + h * slope
  const normal = Math.hypot(1, slope)
  const x = mix(-band, span, smooth(t, 0.3, 0.645))
  const key = String(a.night) + a.paper
  if (fieldMap?.key !== key) {
    fieldMap = {
      key,
      tile: makeLight(
        [
          [0, "#06070b"],
          [0.23, "#121b2b"],
          [0.48, a.night ? "#1a2835" : "#586b82"],
          [0.72, a.night ? "#1c2c2f" : "#e0ecf7"],
          [1, a.paper],
        ],
        false,
        1 / 2.36
      ),
    }
  }
  ctx.save()
  ctx.translate(x, 0)
  ctx.rotate(Math.atan(slope))
  const edge = h + w * slope * 2
  ctx.drawImage(
    fieldMap.tile,
    -span / normal,
    -edge,
    (2 * span + band) / normal,
    2 * edge
  )
  ctx.restore()
  const night = smooth(t, 0.45, 0.67)
  if (night > 0) {
    ctx.globalAlpha = opacity * night
    const size = Math.max(w, h) * 0.59
    ctx.drawImage(
      lights().sky,
      moon.cx - size,
      moon.cy - size,
      2 * size,
      2 * size
    )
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
  const alpha = 1 - smooth(t, 0.78, 0.885)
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
function measureRadio() {
  const card = document.querySelector<HTMLElement>(
    "[data-home] [data-radio-card]"
  )
  const mobile = document.querySelector<HTMLElement>("[data-mini-album]")
  const rect = card?.getBoundingClientRect()
  const mini = mobile?.getBoundingClientRect()
  return { rect, mini }
}

function revealRadio(
  ctx: CanvasRenderingContext2D,
  t: number,
  radio: ReturnType<typeof measureRadio>
) {
  const alpha = 1 - smooth(t, 0.09, 0.215) + smooth(t, 0.875, 0.98)
  if (alpha <= 0) return
  const { rect, mini } = radio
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
  const dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2100000 / (w * h)))
  canvas.width = Math.ceil(w * dpr)
  canvas.height = Math.ceil(h * dpr)
  ctx.scale(dpr, dpr)
  let title = measure(ctx, !explore)
  let moon = getMoonHome()
  let radio = measureRadio()
  const long = !!title && (explore || (moon.visible && moon.ready))
  const main = document.querySelector("main")?.getBoundingClientRect()
  const top = Math.max(0, main?.top ?? 0)
  const rail = Math.max(0, main?.left ?? 0)
  const duration = long ? 1430 : 300
  // 整个视口与播放器刚好都被覆盖时请求换树。在响应到来前
  // 朝安全区的末端渐慢推进，让字标、月相和折射光始终在运动。
  const swapAt = long ? (explore ? 0.22 : 0.13) : 0.46
  const slowAt = long ? (explore ? 0.36 : 0.173) : 0.46
  const limit = long ? (explore ? 0.625 : 0.307) : 0.5
  const start = performance.now()
  let previous = start,
    requested = 0,
    progress = 0,
    speed = 1,
    raf = 0
  let align: { from: Moon; to: Moon; at: number } | undefined
  let swapped = false,
    released = false,
    done = false

  const clean = () => {
    done = true
    setMoonCovered(false)
    setMoonTransitioning(false)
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
    const elapsed = Math.max(0, now - previous)
    previous = now
    if (elapsed > 800 || now - start > 4700) return finish()
    // 长帧只走一小段，避免位置在主线程忙碌后跳变。正常刷新率按真实时间播放。
    const step = Math.min(34, elapsed)
    if (swapped && !released) {
      if (cb.ready()) {
        if (!long) released = true
        else if (explore) {
          const target = getMoonHome()
          const fallback =
            document.getElementById("hero-moon-canvas")?.dataset.ready ===
            "fallback"
          if (target.ready || fallback || now - requested > 1800) {
            align = { from: moon, to: target, at: progress }
            released = true
          }
        } else {
          const target = measure(ctx, false)
          if (target) {
            title = target
            if (target.word) target.word.style.visibility = "hidden"
            released = true
          } else if (now - requested > 1000) return finish()
        }
        if (released && long) radio = measureRadio()
      }
      if (!released && now - requested > 3000) return finish()
    }
    if (released) speed = Math.min(1, speed + step / 150)
    else if (progress > slowAt) {
      // 二次衰减的尾段仍有位移，慢网络下也不循环或重播。
      const remaining = (limit - progress) / (limit - slowAt)
      speed = Math.max(0, remaining) ** 2
    }
    progress += (step * speed) / duration
    if (!released) progress = Math.min(progress, limit)
    const p = progress
    if (p >= swapAt && !swapped) {
      swapped = true
      requested = now
      cb.onSwap()
    }
    if (p >= 1) return finish()
    if (align) {
      const { from, to, at } = align
      const f = smooth(p, at, Math.min(at + 0.132, 0.77))
      moon = {
        ...to,
        cx: mix(from.cx, to.cx, f),
        cy: mix(from.cy, to.cy, f),
        R: mix(from.R, to.R, f),
        left: mix(from.left, to.left, f),
        angle: mix(from.angle, to.angle, f),
      }
      if (f === 1) align = undefined
    }
    ctx.clearRect(0, 0, w, h)
    if (title && long) {
      const t = explore ? p : 1 - p
      setMoonCovered(t < 0.797)
      paper(ctx, title, w, h, t, moon)
      // 导航和侧边栏保留到换树前一刻，再先于正文回来。
      const chrome = 1 - smooth(t, 0.1, 0.215) + smooth(t, 0.875, 0.975)
      if (chrome > 0) {
        ctx.save()
        ctx.globalCompositeOperation = "destination-out"
        ctx.globalAlpha = chrome
        ctx.fillRect(0, 0, w, top)
        ctx.fillRect(0, top, rail, h - top)
        ctx.restore()
      }
      revealRadio(ctx, t, radio)
      draw(ctx, title, moon, t)
    } else {
      ctx.save()
      ctx.globalAlpha = smooth(p, 0, 0.45) * (1 - smooth(p, 0.5, 1))
      ctx.fillStyle = "#080a10"
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    }
  }
  // 在 120/165/240 Hz 屏幕上限制全屏透明画布的提交频率，避免 GPU 堆积旧帧。
  let nextPaint = start
  const frame = (now: number) => {
    if (done) return
    if (now < nextPaint - 1) {
      raf = requestAnimationFrame(frame)
      return
    }
    const interval = 1000 / 60
    nextPaint = Math.max(nextPaint + interval, now + interval * 0.65)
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
  setMoonTransitioning(true)
  if (long && title?.word) title.word.style.visibility = "hidden"
  frame(start)
  return clean
}
