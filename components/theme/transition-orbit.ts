// 转场按 CSS 像素绘制。只持有一张很小的月面明暗图，光边、字孔和光束均按当前尺寸绘制。
const TAU = Math.PI * 2
const clamp = (x: number) => Math.max(0, Math.min(1, x))
let rock: HTMLCanvasElement | null = null

// 球面投影让暗面的颗粒在月缘收紧。把噪声固定在表面，转动时不会逐帧闪烁。
export function moonTexture() {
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

// 缓存颜色，几何仍逐帧计算。只在很小的离屏位图上生成渐变，避免首次
// 进入时 GPU 逐项编译全屏、径向、描边、裁剪和叠加的渐变组合。
type Stops = [number, string][]
export function makeLight(stops: Stops, radial = false, padding = 0) {
  const tile = document.createElement("canvas")
  tile.width = radial ? 256 : padding ? 2048 : 512
  tile.height = radial ? 256 : 2
  const c = tile.getContext("2d", { willReadFrequently: true })!
  const g = radial
    ? c.createRadialGradient(128, 128, 0, 128, 128, 128)
    : c.createLinearGradient(
        padding * tile.width,
        0,
        (1 - padding) * tile.width,
        0
      )
  for (const [offset, color] of stops) g.addColorStop(offset, color)
  c.fillStyle = g
  c.fillRect(0, 0, tile.width, tile.height)
  return tile
}

function lightMaps() {
  return {
    sky: makeLight(
      [
        [0, "#36497535"],
        [1, "#18203600"],
      ],
      true
    ),
    halo: makeLight(
      [
        [0, "#e5f3ffad"],
        [1 / 2.1, "#e5f3ffad"],
        [1.0495 / 2.1, "#a8ceff54"],
        [1.275 / 2.1, "#739ff11a"],
        [1, "#5175ba00"],
      ],
      true
    ),
    glare: makeLight(
      [
        [0, "#ffffff"],
        [0.08, "#d4ecffcc"],
        [0.32, "#91bfff49"],
        [1, "#759ee000"],
      ],
      true
    ),
    input: makeLight([
      [0, "#aecbf500"],
      [0.68, "#cfe2ff87"],
      [1, "#ffffff"],
    ]),
    output: makeLight([
      [0, "#ffffff"],
      [1, "#a8cfff18"],
    ]),
    rays: spectrum.map((color) =>
      makeLight([
        [0, "#f3f9ff"],
        [0.085, color + "a8"],
        [0.5, color + "55"],
        [1, color + "0d"],
      ])
    ),
  }
}
let maps: ReturnType<typeof lightMaps> | undefined
export function lights() {
  return (maps ??= lightMaps())
}

// 入射光与出射光以同一条白线为轴。色散从近白的窄缝展开，向画面外逐渐衰减。
function prism(
  ctx: CanvasRenderingContext2D,
  r: number,
  reach: number,
  spread: number
) {
  const joint = Math.min(1, r * 0.1)
  const light = lights()
  const alpha = ctx.globalAlpha
  const core = Math.min(1.15, Math.max(0.54, r * 0.009))
  for (let k = 10; k > 0; k--) {
    ctx.globalAlpha = alpha * (0.008 + 0.6 / (k * k))
    ctx.drawImage(
      light.input,
      -reach,
      -core * k,
      reach - r + joint,
      2 * core * k
    )
  }
  ctx.save()
  ctx.translate(r - joint, 0)
  // 对齐探索首页着色器的折射角。合束时光谱回到入射光的延长线上。
  ctx.rotate(-0.1225 * spread)
  ctx.globalAlpha = alpha * spread
  const near = core * 2.8
  const far = near + 0.078 * spread * reach
  for (let i = 0; i < spectrum.length; i++) {
    const a = (2 * i) / spectrum.length - 1
    const b = (2 * (i + 1)) / spectrum.length - 1
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(0, a * near)
    ctx.lineTo(reach, a * far)
    ctx.lineTo(reach, b * far + 0.45)
    ctx.lineTo(0, b * near + 0.45)
    ctx.clip()
    ctx.drawImage(light.rays[i], 0, -far, reach, far * 2 + 0.5)
    ctx.restore()
  }
  ctx.globalAlpha = alpha * (1 - spread)
  ctx.drawImage(light.output, 0, -core, reach, 2 * core)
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
  ctx.save()
  ctx.globalAlpha = alpha * (1 - open)
  ctx.beginPath()
  ctx.rect(-2.1 * r, -2.1 * r, 4.2 * r, 4.2 * r)
  ctx.moveTo(r, 0)
  ctx.arc(0, 0, r, 0, TAU)
  ctx.clip("evenodd")
  ctx.drawImage(lights().halo, -2.1 * r, -2.1 * r, 4.2 * r, 4.2 * r)
  ctx.restore()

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
  ctx.strokeStyle = "#cbd9ef80"
  ctx.lineWidth = Math.min(2, Math.max(0.6, r * 0.016))
  ctx.stroke()

  // 只有日冕最亮的一处产生细长眩光，光谱的两端不重复打光。
  ctx.globalAlpha = alpha * (1 - open)
  ctx.globalCompositeOperation = "lighter"
  ctx.translate(r, 0)
  const glare = lights().glare
  ctx.drawImage(glare, -r, -r, 2 * r, 2 * r)
  ctx.rotate(0.53 - fan * 0.31)
  ctx.scale(1.9 - fan * 0.75, Math.max(0.012, 1.3 / r))
  ctx.drawImage(glare, -r, -r, 2 * r, 2 * r)
  ctx.restore()
}
