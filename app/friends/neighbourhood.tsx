// 纯矢量页眉，使用站点的深浅色变量，不向友站请求图片。
export function Neighbourhood() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 400 156"
      preserveAspectRatio="xMaxYMax meet"
      className="pointer-events-none absolute right-0 bottom-0 h-full w-[49%] text-accent sm:w-[43%]"
    >
      <g
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        <circle
          cx="310"
          cy="58"
          r="28"
          fill="#efab67"
          stroke="none"
          opacity=".8"
        />
        <path
          d="M70 112Q125 82 175 97T270 85Q349 46 414 70V170H70Z"
          fill="currentColor"
          opacity=".08"
          stroke="none"
        />
        <path
          d="M30 156Q105 85 199 128T410 102V160"
          fill="currentColor"
          stroke="none"
          opacity=".14"
        />
        <path d="M0 156Q94 109 186 133Q260 154 403 93" opacity=".4" />
        <path
          d="M110 160Q169 124 264 116Q315 112 405 77V160"
          fill="currentColor"
          stroke="none"
          opacity=".15"
        />
        <path
          d="M90 156Q215 128 390 155M233 156Q332 116 405 129"
          opacity=".55"
        />
        <path
          d="M154 72C188 -1 246 18 232 47C221 66 192 31 235 30Q261 28 288 63"
          strokeDasharray="3 5"
        />
        <path d="m172 47 18 -8 -6 15 -3 -7Z" fill="hsl(var(--card))" />
        <path d="m181 47 9 -8M80 63q7 -2 11 4 1 -7 9 -8m-1 -11q5 -1 7 3 1 -5 7 -6M341 29q5 -2 9 3 2 -6 8 -6" />
        {[
          [82, 135, 0.72],
          [102, 131, 1],
          [197, 133, 0.77],
          [211, 132, 0.48],
          [254, 111, 0.72],
          [344, 101, 0.9],
          [362, 98, 1.35],
          [383, 98, 0.86],
        ].map(([x, y, s]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
            <path d="M0 0V-21M0 -44 -11 -11H11Z" fill="hsl(var(--card))" />
            <path d="M0 -44V-11H11Z" fill="currentColor" opacity=".6" />
          </g>
        ))}
        {[
          [118, 130, 1],
          [271, 106, 0.88],
        ].map(([x, y, s]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
            <path
              d="M3 0V-31L22 -50L41 -31V0ZM41 -31H66V0H41"
              fill="hsl(var(--card))"
            />
            <path d="M22 -50H48L70 -29H41Z" fill="currentColor" />
            <path
              d="M0 -29 22 -51 43 -29M48 -47V-58H55V-40"
              fill="currentColor"
            />
            <path d="M17 0V-18H27V0ZM49 -19H57V-10H49Z" fill="#efab67" />
            <circle cx="22" cy="-31" r="4" />
            <path d="M-7 0H72" />
          </g>
        ))}
      </g>
    </svg>
  )
}
