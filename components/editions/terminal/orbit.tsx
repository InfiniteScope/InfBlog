import { useEffect, useRef } from "react"
import type { Folder } from "./model"
import styles from "./terminal.module.css"

// 终端字符网格。球面法线控制明暗，行星环前后两段分别在球体的两侧。
export function Orbit({ folder }: { folder: Folder }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current?.getContext("2d")
    if (!c) return
    let seed = 923
    const rnd = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const warm = folder === "updates" || folder === "feed"
    const palette = warm
      ? ["#594b78", "#a26ea4", "#ff9e9d", "#ffc29a", "#fbe3b5"]
      : ["#464583", "#7063b0", "#a29afa", "#85cafa", "#93f3e3"]
    const radius = 82
    c.setTransform(2, 0, 0, 2, 500, 226)
    c.clearRect(-250, -113, 500, 226)
    c.textAlign = "center"
    c.textBaseline = "middle"
    c.font = "bold 9px monospace"
    for (let i = 0; i < 122; i++) {
      c.fillStyle = palette[i % 5]
      c.globalAlpha = 0.24 + rnd() * 0.7
      c.fillText(
        i % 15 === 0 ? "+" : i % 9 === 0 ? "·" : ".",
        rnd() * 468 - 234,
        rnd() * 207 - 103.5
      )
    }
    if (folder === "tech" || folder === "updates" || folder === "feed") {
      // 频谱 / 山脊。只画能看见的字符，后排低于前景轮廓的点不叠画。
      const news = folder === "tech"
      for (let col = -38; col <= 38; col++) {
        let skyline = 105
        const x = col / 38
        for (let j = 0; j < 24; j++) {
          const z = j / 23
          const peak = (position: number, spread: number) =>
            Math.exp(-((x - position) ** 2) / spread)
          const ridge = news
            ? peak(-0.29 + 0.36 * z, 0.059) * 116 +
              peak(0.42 - 0.07 * z, 0.021) * 67 +
              peak(-0.66, 0.02) * 32
            : 64 + 32 * Math.cos(6 * x + z * 5) + 19 * Math.sin(11 * x + z * 3)
          const amp = 1 - x * x
          const y =
            83 -
            89 * z -
            amp * ridge * (0.28 + z * 0.68) +
            Math.sin(z * 5 + col * 0.43) * 4
          if (y >= skyline - 1) continue
          skyline = y
          c.globalAlpha = 0.62 + 0.3 * Math.cos(x * 1.5)
          c.fillStyle = palette[Math.min(4, Math.floor((0.13 + z * 0.85) * 5))]
          c.fillText(j % 5 === 0 ? "+" : j % 3 === 0 ? "·" : ":", col * 5.55, y)
        }
      }
    } else if (folder === "docs") {
      // 打开的书页
      for (const side of [-1, 1]) {
        for (let page = 0; page < 8; page++) {
          for (let column = 0; column < 27; column++) {
            const u = column / 26,
              spread = 1 - page * 0.065
            const x = side * (4 + u * 155 * spread)
            for (const edge of [-1, 1]) {
              const y =
                57 * edge +
                18 -
                u * (page * 10 + 5) -
                Math.sin(Math.PI * u) * 16
              c.globalAlpha = 0.78
              c.fillStyle = palette[Math.floor(page * 0.59)]
              c.fillText(page % 2 ? "-" : "·", x, y)
              if (column === 26 && edge > 0)
                for (let n = -6; n <= 6; n++)
                  c.fillText("|", x, y + n * 8.5 - 56)
            }
            if (page === 7 && column > 1 && column < 24 && column % 7 !== 0) {
              for (let line = 0; line < 6; line++) {
                c.globalAlpha = 0.62
                c.fillText(
                  "=",
                  x,
                  -14 + line * 13 - u * 75 - Math.sin(Math.PI * u) * 16
                )
              }
            }
          }
        }
      }
    } else {
      const ring = (front: boolean) => {
        c.save()
        c.rotate(-0.31)
        for (let j = 0; j < 4; j++) {
          const a = 131 + j * 11 + (j === 3 ? 12 : 0)
          for (let i = 0; i < 96; i++) {
            const t = (i / 96 + (front ? 0 : 1)) * Math.PI
            c.globalAlpha = (j === 3 ? 0.38 : 0.86) * (0.59 + 0.41 * rnd())
            c.fillStyle = front
              ? j === 1
                ? "#fff0c9"
                : j === 2
                  ? "#ffba9c"
                  : palette[3]
              : palette[2]
            c.fillText(
              j === 1 ? "=" : j === 2 ? "-" : "·",
              a * Math.cos(t),
              a * 0.232 * Math.sin(t)
            )
          }
        }
        c.restore()
      }
      ring(false)
      c.globalAlpha = 1
      c.beginPath()
      c.arc(0, 0, radius, 0, Math.PI * 2)
      c.fillStyle = "#151725"
      c.fill()
      for (let row = -10; row <= 10; row++) {
        for (let col = -16; col <= 16; col++) {
          const x = (col * 5.3) / radius,
            y = (row * 8) / radius
          if (x * x + y * y > 1) continue
          const z = Math.sqrt(1 - x * x - y * y)
          const band = y + 0.35 * x + z * 0.18
          const l =
            0.4 -
            0.29 * x -
            0.4 * y +
            0.1 * z +
            Math.sin(band * 14) * 0.092 +
            Math.sin(46 * band) * 0.046 +
            (rnd() - 0.5) * 0.14
          const light = Math.min(0.999, Math.max(0, l + (1 - z) ** 7 * 0.28))
          c.fillStyle = palette[Math.floor(light * 5)]
          c.globalAlpha = 0.64 + 0.36 * light
          c.fillText("·.:~+x%#@"[Math.floor(light * 9)], x * radius, y * radius)
        }
      }
      ring(true)
    }
    for (const [x, y, n] of [
      [-164, -33, 5],
      [115, -79, 4],
      [177, 19, 6],
      [-86, 88, 3],
      [-194, 60, 2],
    ]) {
      c.globalAlpha = 0.93
      c.fillStyle = n === 5 ? "#fee0ab" : "#b9caff"
      c.beginPath()
      c.moveTo(x - n, y)
      c.quadraticCurveTo(x, y, x, y - n * 1.42)
      c.quadraticCurveTo(x, y, x + n, y)
      c.quadraticCurveTo(x, y, x, y + n * 1.42)
      c.quadraticCurveTo(x, y, x - n, y)
      c.fill()
    }
  }, [folder])
  return (
    <canvas
      ref={ref}
      width={1000}
      height={452}
      aria-hidden="true"
      className={styles.orbit}
    />
  )
}
