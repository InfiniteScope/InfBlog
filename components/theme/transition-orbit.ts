// 转场按 CSS 像素绘制。只持有一张很小的月面明暗图，光边、字孔和光束均按当前尺寸绘制。
const TAU = Math.PI * 2
const clamp = (x: number) => Math.max(0, Math.min(1, x))
let rock: HTMLCanvasElement | null = null

// 球面投影让暗面的颗粒在月缘收紧。把噪声固定在表面，转动时不会逐帧闪烁。
function moonTexture() {
  if (rock) return rock
  const tile = document.createElement("canvas")
  const size = 160
  tile.width = tile.height = size
  const ctx = tile.getContext("2d")
  if (!ctx) return null
  const image = ctx.createImageData(size, size)
  let seed = 73
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5
  const noise = Float32Array.from({ length: 4096 }, random)
  const sample = (x: number, y: number) => {
    const a = Math.floor(x),
      b = Math.floor(y)
    const u = x - a,
      v = y - b,
      i = a + b * 64
    return (
      (noise[i & 4095] * (1 - u) + noise[(i + 1) & 4095] * u) * (1 - v) +
      (noise[(i + 64) & 4095] * (1 - u) + noise[(i + 65) & 4095] * u) * v
    )
  }
  for (let j = 0; j < size; j++) {
    const v = (2 * j + 1) / size - 1
    for (let i = 0; i < size; i++) {
      const u = (2 * i + 1) / size - 1
      const z = Math.sqrt(Math.max(0, 1 - u * u - v * v))
      const x = u + 0.57 * z,
        y = v - 0.8 * z
      const edge = clamp(0.13 + 0.96 * u - 0.5 * z)
      const grit =
        sample(x * 5, y * 5) + sample(x * 22, y * 22) * 0.68 + random() * 0.46
      const value =
        5 + 18 * (1 - z) ** 2 + edge ** 3 * (81 + grit * 47) + random() * 3
      const p = 4 * (j * size + i)
      image.data[p] = value
      image.data[p + 1] = value * 1.07 + 1
      image.data[p + 2] = value * 1.15 + 6
      image.data[p + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  rock = tile
  return rock
}

const spectrum = [
  "#7967ec",
  "#668aff",
  "#77d9ff",
  "#70dfb0",
  "#ffe692",
  "#ffa870",
  "#ff7265",
]

// 入射光与出射光以同一条白线为轴。色散从近白的窄缝展开，向画面外逐渐衰减。
function prism(
  ctx: CanvasRenderingContext2D,
  r: number,
  reach: number,
  spread: number
) {
  const joint = Math.min(1, r * 0.1)
  const input = ctx.createLinearGradient(-reach, 0, -r, 0)
  input.addColorStop(0, "#aecbf500")
  input.addColorStop(0.68, "#cfe2ff87")
  input.addColorStop(1, "#ffffff")
  ctx.fillStyle = input
  const alpha = ctx.globalAlpha
  const core = Math.min(1.15, Math.max(0.54, r * 0.009))
  for (let k = 10; k > 0; k--) {
    ctx.globalAlpha = alpha * (0.008 + 0.6 / (k * k))
    ctx.fillRect(-reach, -core * k, reach - r + joint, 2 * core * k)
  }
  ctx.save()
  ctx.translate(r - joint, 0)
  // 对齐探索首页着色器的折射角。合束时光谱回到入射光的延长线上。
  ctx.rotate(-0.1225 * spread)
  ctx.globalAlpha = alpha * spread
  const near = core * 2.8
  const far = near + 0.078 * spread * reach
  for (let i = 0; i < spectrum.length; i++) {
    const color = spectrum[i]
    const a = (2 * i) / spectrum.length - 1
    const b = (2 * (i + 1)) / spectrum.length - 1
    const ray = ctx.createLinearGradient(0, 0, reach, 0)
    ray.addColorStop(0, "#f3f9ff")
    ray.addColorStop(0.085, color + "a8")
    ray.addColorStop(0.5, color + "55")
    ray.addColorStop(1, color + "0d")
    ctx.fillStyle = ray
    ctx.beginPath()
    ctx.moveTo(0, a * near)
    ctx.lineTo(reach, a * far)
    ctx.lineTo(reach, b * far + 0.45)
    ctx.lineTo(0, b * near + 0.45)
    ctx.fill()
  }
  ctx.globalAlpha = alpha * (1 - spread)
  const output = ctx.createLinearGradient(0, 0, reach, 0)
  output.addColorStop(0, "#ffffff")
  output.addColorStop(1, "#a8cfff18")
  ctx.fillStyle = output
  ctx.fillRect(0, -core, reach, 2 * core)
  ctx.restore()
}

export function drawEclipse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  light: number,
  spread: number,
  beamAngle?: number,
  aperture = 0
) {
  if (!(r > 0) || !ctx.globalAlpha) return
  const alpha = ctx.globalAlpha
  const open = clamp(aperture)
  const fan = clamp(spread)
  const w = ctx.canvas.clientWidth || ctx.canvas.width
  const h = ctx.canvas.clientHeight || ctx.canvas.height
  ctx.save()
  ctx.translate(x, y)
  if (light > 0) {
    ctx.save()
    ctx.globalAlpha = alpha * clamp(light)
    ctx.rotate(beamAngle ?? Math.atan2(0.1 * h, 0.52 * w))
    prism(ctx, r, Math.hypot(w, h) + r, fan)
    ctx.restore()
  }

  // 只裁剪接下来要画的月面。字孔中原有的字标、纸色和星空完整保留。
  if (open > 0) {
    ctx.beginPath()
    ctx.rect(-3 * r, -3 * r, 6 * r, 6 * r)
    ctx.moveTo(open * 0.76 * r, 0)
    ctx.arc(0, 0, open * 0.76 * r, 0, TAU)
    ctx.clip("evenodd")
  }
  ctx.rotate(-0.67 + fan * 0.31)
  const halo = ctx.createRadialGradient(0, 0, r, 0, 0, r * 2.1)
  halo.addColorStop(0, "#e5f3ffad")
  halo.addColorStop(0.045, "#a8ceff54")
  halo.addColorStop(0.25, "#739ff11a")
  halo.addColorStop(1, "#5175ba00")
  ctx.globalAlpha = alpha * (1 - open)
  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(0, 0, 2.1 * r, 0, TAU)
  ctx.moveTo(r, 0)
  ctx.arc(0, 0, r, 0, TAU)
  ctx.fill("evenodd")

  ctx.globalAlpha = alpha
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, TAU)
  ctx.save()
  ctx.clip()
  const texture = moonTexture()
  if (texture) ctx.drawImage(texture, -r, -r, 2 * r, 2 * r)
  if (open > 0 || !texture) {
    ctx.globalAlpha *= texture ? open * open : 1
    ctx.fillStyle = texture ? "#ebf0f6" : "#080c15"
    ctx.fillRect(-r, -r, 2 * r, 2 * r)
  }
  ctx.restore()
  const limb = ctx.createLinearGradient(-r, 0, r, 0)
  limb.addColorStop(0, "#4d74b7ab")
  limb.addColorStop(0.48, "#94a8cbcc")
  limb.addColorStop(0.85, "#d6e7ff")
  limb.addColorStop(1, "#ffffff")
  ctx.strokeStyle = limb
  ctx.lineWidth = Math.min(2, Math.max(0.6, r * 0.016))
  ctx.stroke()

  // 只有日冕最亮的一处产生细长眩光，光谱的两端不重复打光。
  ctx.globalAlpha = alpha * (1 - open)
  ctx.globalCompositeOperation = "lighter"
  ctx.translate(r, 0)
  const glare = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.86)
  glare.addColorStop(0, "#ffffff")
  glare.addColorStop(0.08, "#d4ecffcc")
  glare.addColorStop(0.32, "#91bfff49")
  glare.addColorStop(1, "#759ee000")
  ctx.fillStyle = glare
  ctx.fillRect(-r, -r, 2 * r, 2 * r)
  ctx.rotate(0.53 - fan * 0.31)
  ctx.scale(1.9 - fan * 0.75, Math.max(0.012, 1.3 / r))
  ctx.fillRect(-r, -r, 2 * r, 2 * r)
  ctx.restore()
}
