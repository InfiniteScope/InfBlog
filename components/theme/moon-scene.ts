/**
 * 「月之暗面」hero 场景（WebGL，源自用户的 moonshot 复刻原型）：
 * 日食月 + 棱镜彩虹光束 + 标题折射液化 + 扫描线颗粒，全在一个
 * fragment shader 里。转场通过 position 读取月面和字标的位置。
 * 坐标系为 uv（0~1，y 向上），R 以画面高度为单位。
 */

import { isMoonTransitioning, moonLayout } from "./moon-home"

export interface MoonSceneOptions {
  /** shader 内渲染的标题文字（文字纹理） */
  text: string
  /** 标题字体（canvas 2D 语法） */
  font?: string
  /** 鼠标牵引月亮 */
  parallax?: boolean
  /** 月亮基准位置（uv）。默认 (0.44, 0.5) —— hero 文本块的标题带中心 */
  base?: { x: number; y: number }
}

export interface MoonScene {
  position(): { x: number; y: number; r: number; left: number }
  /** 暂停/恢复渲染（离屏时省 GPU） */
  setPaused(paused: boolean): void
  /** 手动触发重设尺寸（内部读 offsetWidth/offsetHeight；场景已用
      ResizeObserver 自动跟随画布尺寸，一般无需调用） */
  resize(): void
  /** 释放 GL 资源、停掉渲染循环 */
  dispose(): void
}

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uScroll;
uniform vec2 uMoon;
uniform vec3 uPrint;
uniform float uR;
uniform sampler2D uText;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + 11.7;
    a *= 0.5;
  }
  return v;
}

float textAt(vec2 tp) {
  vec2 st = vec2(fract(tp.x), clamp(tp.y, 0.001, 0.999));
  return texture2D(uText, st).r;
}

vec3 spectrum(float x) {
  float r = smoothstep(0.55, 0.25, x) + 0.45 * smoothstep(0.80, 1.0, x);
  float g = smoothstep(0.10, 0.45, x) * smoothstep(0.85, 0.60, x);
  float b = smoothstep(0.45, 0.80, x);
  return vec3(r, g, b);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  float t = uTime;

  /* 按真实字宽等比缩放，首帧将 o 对齐月心，随后向左循环滚动。 */
  float density = max(0.58, max(uPrint.x / 0.745, (uPrint.x * 0.5 + uPrint.y) / (uMoon.x - 0.061)) / aspect);
  vec2 scale = vec2(aspect, 4.0) * density;
  // 转场中的 o 和首页的 o 共享月球中心。折射始终以该中心为参考。
  vec2 mTP = vec2(0.5 + uPrint.y, uPrint.z);
  vec2 tp = (uv - uMoon) * scale + mTP;

  vec2 m = uMoon;
  vec2 dvec = (uv - m) * vec2(aspect, 1.0);
  float d = length(dvec);
  float R = uR;

  float inside = 1.0 - smoothstep(R * 0.82, R, d);
  float lens = mix(1.0, 0.76, inside * 0.85);
  float textY = mTP.y + (tp.y - mTP.y) * lens;
  vec3 col = vec3(0.0);
  // 纵向扰动上限 0.016 + 0.006，色散至多 0.0043。空白带不计算三组噪声和五次纹理采样。
  if (textY > -0.03 && textY < 1.03) {
    vec2 warp = vec2(
      fbm(uv * 2.6 + vec2(t * 0.10, 0.0)),
      fbm(uv * 2.6 + vec2(3.7, -t * 0.08))
    ) - 0.5;
    tp += warp * 0.032;
    tp.y += sin(tp.x * 9.0 + t * 1.1) * 0.006;
    tp.x += sin(uv.y * 7.0 - t * 0.7) * 0.004;
    tp = mTP + (tp - mTP) * lens;
    // 折射后统一平移，镜内外同速，回绕时不改变纵向波纹。
    tp.x += uScroll;

    float smear = 0.004 + 0.008 * fbm(uv * 3.0 + t * 0.05);
    float m0 = textAt(tp);
    float mL = textAt(tp + vec2(smear, 0.0));
    float mR = textAt(tp - vec2(smear, 0.0));
    float mask = (m0 * 2.0 + mL + mR) * 0.25;
    vec2 ca = (d > 0.0001) ? (dvec / d) : vec2(0.0);
    float caStr = 0.0008 + 0.0035 * exp(-d * 3.5);
    vec3 textCol = vec3(
      textAt(tp + ca * caStr) * 0.6 + mask * 0.4,
      mask,
      textAt(tp - ca * caStr) * 0.6 + mask * 0.4
    );
    textCol *= 0.78 + 0.22 * sin(gl_FragCoord.y * 2.1);
    float glowNear = exp(-d * 2.6);
    col = textCol * vec3(0.90, 0.93, 1.0) * (0.62 + 0.7 * glowNear);
    col *= 1.0 - inside * 0.74;
  }

  float rim = smoothstep(0.006, 0.0, abs(d - R));
  col += vec3(0.65, 0.7, 0.8) * rim * 0.25;

  float lightAng = -1.27 + t * 0.2;
  vec2 L = vec2(cos(lightAng), sin(lightAng));
  float side = smoothstep(-0.15, 0.85, dot(dvec / max(d, 1e-4), L));
  float band = smoothstep(0.016, 0.0, abs(d - R + 0.008));
  col += vec3(1.0) * band * side * 0.65;
  col += vec3(0.95, 0.97, 1.0) * smoothstep(R, R - 0.14, d) * inside * side * 0.18;
  col += vec3(0.75, 0.82, 1.0) * exp(-max(d - R, 0.0) * 7.0) * (0.06 + 0.22 * side);

  vec2 S = (vec2(-0.08, 0.60) - m) * vec2(aspect, 1.0); 
  float srcDist = length(S);
  vec2 bdir = normalize(-S);                            
  float along = dot(dvec, bdir);                        
  float perp = dot(dvec, vec2(-bdir.y, bdir.x));        

  float beamCore = smoothstep(0.0045, 0.0, abs(perp));
  float beamGlow = smoothstep(0.030, 0.0, abs(perp));
  float beamSeg = smoothstep(-srcDist, -srcDist + 0.05, along)
                * (1.0 - smoothstep(-R - 0.01, -R + 0.01, along));
  col += vec3(1.0) * (beamCore * 0.55 + beamGlow * 0.18) * beamSeg;

  col += vec3(1.0) * smoothstep(0.008, 0.0, abs(perp)) * inside * 0.10;

  float dev = atan(perp, max(along, 1e-4));             
  float sp = (dev - 0.045) / (0.20 - 0.045);
  float inFan = step(0.0, sp) * step(sp, 1.0) * step(R, along);
  float fanEdge = smoothstep(0.0, 0.10, sp) * smoothstep(1.0, 0.90, sp);
  float fanFalloff = exp(-(along - R) * 2.2);
  col += spectrum(sp) * inFan * fanEdge * fanFalloff * 0.75;

  col += vec3(1.0) * exp(-length(dvec + R * bdir) * 45.0) * 0.9;
  col += vec3(1.0) * exp(-length(dvec - R * bdir) * 45.0) * 0.5;

  col += vec3(0.10, 0.12, 0.22) * fbm(uv * 3.0 + t * 0.02) * 0.35;

  col *= 0.97 + 0.03 * sin(gl_FragCoord.y * 1.35);
  col += (hash(gl_FragCoord.xy + fract(t) * 100.0) - 0.5) * 0.035;

  float vig = 1.0 - 0.35 * smoothstep(0.4, 1.1, length((uv - 0.5) * vec2(aspect, 1.0)));
  col *= vig;

  gl_FragColor = vec4(col, 1.0);
}
`

/** 月亮半径（uv，画布高度单位）：窄屏按宽度约束收缩，避免手机上月球过大 */
export function moonRadiusFor(w: number, h: number) {
  if (!w || !h) return 0.101
  return Math.min(0.101, (0.08 * w) / h)
}

export async function createMoonScene(
  canvas: HTMLCanvasElement,
  opts: MoonSceneOptions,
  signal: AbortSignal
): Promise<MoonScene | null> {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false })
  if (!gl) return null

  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)
    if (!s) return null
    gl.shaderSource(s, src)
    gl.compileShader(s)
    return s
  }

  const vs = compile(gl.VERTEX_SHADER, VERT)
  const fs = compile(gl.FRAGMENT_SHADER, FRAG)
  if (!vs || !fs) return null

  const prog = gl.createProgram()
  if (!prog) return null
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  // 一次提交编译与链接。支持异步编译时，让浏览器在等待 GPU 的同时继续画转场。
  const parallel = gl.getExtension("KHR_parallel_shader_compile")
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  const until = performance.now() + 2400
  do {
    await new Promise<void>((done) => requestAnimationFrame(() => done()))
    if (signal.aborted || gl.isContextLost() || performance.now() > until) {
      gl.deleteProgram(prog)
      return null
    }
  } while (parallel && !gl.getProgramParameter(prog, parallel.COMPLETION_STATUS_KHR))
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog)
    return null
  }
  gl.useProgram(prog)

  // 全屏三角形
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const aPos = gl.getAttribLocation(prog, "aPos")
  gl.enableVertexAttribArray(aPos)
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

  const uRes = gl.getUniformLocation(prog, "uRes")
  const uTime = gl.getUniformLocation(prog, "uTime")
  const uScroll = gl.getUniformLocation(prog, "uScroll")
  const uMoon = gl.getUniformLocation(prog, "uMoon")
  const uPrint = gl.getUniformLocation(prog, "uPrint")
  const uR = gl.getUniformLocation(prog, "uR")
  const uText = gl.getUniformLocation(prog, "uText")

  // ---- 文字纹理：把标题画到 2D canvas 再上传 ----
  const tex = gl.createTexture()
  let printWidth = 0, printCenter = 0
  const font = opts.font ?? '700 300px "Orbitron", "Microsoft YaHei", sans-serif'
  const buildTextTexture = () => {
    const tc = document.createElement("canvas")
    tc.width = 2048
    tc.height = 512
    const c2 = tc.getContext("2d")
    if (!c2) return
    c2.fillStyle = "#000"
    c2.fillRect(0, 0, tc.width, tc.height)
    c2.fillStyle = "#fff"
    c2.font = font
    c2.textBaseline = "middle"
    const index = opts.text.lastIndexOf("o")
    const mark = c2.measureText("o")
    const y = tc.height / 2 + 10
    const centerY = y + (mark.actualBoundingBoxDescent - mark.actualBoundingBoxAscent) / 2
    // 单独为月晕留出字距，避免折射把 l 和 g 的笔画卷进月面。
    const left = index < 0 ? opts.text : opts.text.slice(0, index)
    const right = index < 0 ? "" : opts.text.slice(index + 1)
    const gap = index < 0 ? 0 : mark.width * 0.28
    const before = c2.measureText(left).width + gap
    const width = before + (index < 0 ? 0 : mark.width + gap + c2.measureText(right).width)
    const x = (tc.width - width) / 2
    const center = index < 0 ? width / 2 : before + mark.width / 2
    printWidth = width / tc.width
    printCenter = center / tc.width
    gl.uniform3f(uPrint, printWidth, (center - width / 2) / tc.width, 1 - centerY / tc.height)
    c2.fillText(left, x, y)
    if (index >= 0) {
      c2.fillText("o", x + before, y)
      c2.fillText(right, x + before + mark.width + gap, y)
    }

    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, gl.LUMINANCE, gl.UNSIGNED_BYTE, tc)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  buildTextTexture()
  gl.uniform1i(uText, 0)

  // ---- 尺寸 ----
  /* 设置 canvas.width/height 会清空 drawing buffer——若只改尺寸不补绘，
     侧边栏收起等布局过渡的中间帧会闪黑。所以每次实际改尺寸后
     用上一帧参数同步重绘一次（场景未就绪/暂停/已销毁时跳过）。 */
  let ready = false
  let needsPaint = true
  let lastT = 0

  const render = () => {
    gl.uniform2f(uRes, canvas.width, canvas.height)
    gl.uniform1f(uTime, lastT)
    gl.uniform1f(uScroll, (lastT * 0.012) % 1)
    gl.uniform2f(uMoon, moonX, moonY)
    gl.uniform1f(uR, moonR)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    needsPaint = false
  }

  const radio = canvas.parentElement?.querySelector<HTMLElement>(".v2-hero-player")
  const resize = () => {
    const w = canvas.offsetWidth
    const h = canvas.offsetHeight
    if (!w || !h) return
    moonR = moonRadiusFor(w, h)
    if (!opts.base) {
      // 月球左边约占整行的 72%。展开侧栏、短屏和窄桌面都按播放器的实际左缘收字。
      const sideBySide = radio && radio.offsetTop < h * 0.7 && radio.offsetLeft > 0
      const layout = moonLayout(w, h, sideBySide ? radio.offsetLeft : undefined)
      base.x = layout.x
      moonR = layout.r
      moonX = targetX = base.x
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 1.85, Math.sqrt(3200000 / (w * h)))
    const pw = Math.round(w * dpr)
    const ph = Math.round(h * dpr)
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw
      canvas.height = ph
      gl.viewport(0, 0, pw, ph)
      needsPaint = true
      if (ready && !paused && !disposed) render()
    }
  }

  // ---- 月亮：基准点（+ 可选鼠标牵引，平滑跟随）----
  /* 声明必须在 resize() 首次调用之前（resize 会按窄屏公式回写 moonR） */
  const base = opts.base ?? { x: 0.44, y: 0.5 }
  let moonX = base.x
  let moonY = base.y
  let moonR = moonRadiusFor(canvas.offsetWidth, canvas.offsetHeight)
  let targetX = base.x
  let targetY = base.y
  const parallax = opts.parallax ?? false

  resize()

  /* 画布自身尺寸变化即重设 backing store（侧边栏收起、分栏动画等
     容器布局变化不会触发 window.resize，靠 RO 观察元素本身） */
  const ro =
    typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null
  ro?.observe(canvas)
  if (radio) ro?.observe(radio)

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)")
  const onMouseMove = (e: MouseEvent) => {
    if (reduce.matches || paused || isMoonTransitioning()) return
    const nx = e.clientX / window.innerWidth
    const ny = e.clientY / window.innerHeight
    targetX = base.x + (nx - 0.5) * 0.052
    targetY = base.y - (ny - 0.5) * 0.06
  }
  if (parallax) window.addEventListener("mousemove", onMouseMove)

  // ---- 渲染循环（离屏/零尺寸时暂停）----
  let raf = 0
  let paused = false
  let disposed = false
  let previous: number | null = null

  const frame = (now: number) => {
    raf = 0
    if (disposed) return
    if (!canvas.width || !canvas.height) {
      // 零尺寸（display:none 的树）空转等待，避免向 0 尺寸视口绘制
      raf = requestAnimationFrame(frame)
      return
    }
    // 只累计实际播放时间。离屏、转场和长帧都不会让文字突然跳到远处。
    const dt = previous === null ? 0 : Math.min(64, Math.max(0, now - previous))
    previous = now
    lastT += dt / 1000
    if (parallax) {
      const follow = 1 - Math.pow(0.955, dt * 0.06)
      moonX += (targetX - moonX) * follow
      moonY += (targetY - moonY) * follow
    }
    render()
    raf = requestAnimationFrame(frame)
  }
  const sync = () => {
    if (disposed) return
    const visible = !paused && !document.hidden
    // 被遮罩盖住时尺寸、字体可能已经变化，恢复可见时先补绘一帧再交接。
    if (visible && needsPaint) render()
    if (!visible || reduce.matches || isMoonTransitioning()) {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      previous = null
    } else if (!raf) {
      raf = requestAnimationFrame(frame)
    }
  }
  ready = true
  document.addEventListener("visibilitychange", sync)
  reduce.addEventListener("change", sync)
  sync()

  // 已就绪的标题字体只上传一次，其他字体加载完成无需重建 2048 × 512 纹理。
  if (document.fonts && !document.fonts.check(font, opts.text)) {
    document.fonts.load(font, opts.text).then((faces) => {
      if (disposed || !faces.length) return
      buildTextTexture()
      needsPaint = true
      sync()
    }).catch(() => {})
  }

  return {
    position() {
      // 交接用首帧字宽，滚动回绕时保持月心到字标左缘的间距不变。
      const aspect = canvas.width / Math.max(1, canvas.height)
      const scale = Math.max(0.58 * aspect, printWidth / 0.745, printCenter / (moonX - 0.061))
      return { x: moonX, y: moonY, r: moonR, left: moonX - printCenter / scale }
    },
    setPaused(v) {
      paused = v
      sync()
    },
    resize,
    dispose() {
      disposed = true
      ro?.disconnect()
      document.removeEventListener("visibilitychange", sync)
      reduce.removeEventListener("change", sync)
      window.removeEventListener("mousemove", onMouseMove)
      if (raf) cancelAnimationFrame(raf)
      gl.deleteBuffer(buf)
      gl.deleteTexture(tex)
      gl.deleteProgram(prog)
      /* 不调用 loseContext：React StrictMode 双挂载会复用同一 canvas 的
         同一上下文，先丢再取会拿到 lost context（编译静默失败）。
         上下文随 canvas 元素本身回收。 */
    },
  }
}
