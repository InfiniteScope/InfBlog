// 经典与探索在同一条轨迹两端。转场只读取画布几何，不会提前加载 WebGL。
type Position = { x: number; y: number; r: number; left: number }
type HeroScene = { position(): Position; setPaused(value: boolean): void }

const scenes = new WeakMap<
  HTMLCanvasElement,
  { position(): Position; sync(): void }
>()
let covered = false
let transitioning = false

function syncMoon() {
  const canvas = document.querySelector<HTMLCanvasElement>("#hero-moon-canvas")
  if (canvas) scenes.get(canvas)?.sync()
}

// 转场期间仍需提供清晰的首帧，直到遮罩离开才恢复标题滚动。
export function setMoonTransitioning(value: boolean) {
  if (transitioning === value) return
  transitioning = value
  syncMoon()
}

export function isMoonTransitioning() {
  return transitioning
}

// 过场可能先于 WebGL 画布挂载。可见性和遮挡状态必须同时满足才恢复逐帧绘制。
export function setMoonCovered(value: boolean) {
  if (covered === value) return
  covered = value
  syncMoon()
}

export function registerMoon(canvas: HTMLCanvasElement, scene: HeroScene) {
  let visible = true
  const sync = () => scene.setPaused(!visible || covered)
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    sync()
  })
  scenes.set(canvas, { position: () => scene.position(), sync })
  io.observe(canvas)
  sync()
  canvas.dataset.ready = "true"
  return () => {
    io.disconnect()
    scenes.delete(canvas)
    delete canvas.dataset.ready
  }
}

export function moonLayout(w: number, h: number, playerLeft?: number) {
  const limit = playerLeft ? ((playerLeft - 18) * 0.72) / w - 0.014 : 0.631
  const x = Math.max(
    0.28,
    Math.min(limit, Math.max(0.44, 0.749 - (0.185 * w) / h))
  )
  return { x, r: Math.min(0.101, (w * Math.min(0.08, x * 0.16)) / h) }
}

export function getMoonHome() {
  const el = document.querySelector<HTMLCanvasElement>("#hero-moon-canvas")
  const pos = el && scenes.get(el)?.position()
  const box =
    el?.getBoundingClientRect() ??
    document.querySelector("main")?.getBoundingClientRect()
  const left = box?.left ?? 0,
    top = box?.top ?? 57
  const w = box?.width || innerWidth
  const h =
    el && box
      ? box.height
      : Math.max(innerWidth < 1024 ? 1 : 420, innerHeight - top)
  const player =
    innerWidth < 1024 ? undefined : w - Math.min(380, innerWidth * 0.32) - 32
  const layout = pos || moonLayout(w, h, player)
  const cx = left + w * layout.x
  const cy = top + h * (1 - (pos?.y ?? 0.5))
  const R = layout.r * h
  return {
    cx,
    cy,
    R,
    ready: !!pos,
    left: pos ? left + pos.left * w : Math.max(left + w * 0.061, cx - R * 6),
    visible:
      R > 0 &&
      cx >= R &&
      cx <= innerWidth - R &&
      cy >= R &&
      cy <= innerHeight - R,
    angle: Math.atan2(cy - top - h * 0.4, cx - left + w * 0.08),
  }
}
