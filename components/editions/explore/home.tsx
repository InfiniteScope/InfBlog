import { Suspense } from "react"
import Link from "next/link"
import { ArrowUpRight } from "lucide-react"

import { cn } from "@/lib/utils"
import { SectionHeading } from "@/components/ui/section-heading"
import { Reveal } from "@/components/motion/reveal"
import { GithubProjects } from "@/components/home/github-projects"
import { TechMarquee } from "@/components/home/tech-marquee"
import { DataStrip, UpdatesStrip, TagsFlow, HeroMoonCanvas } from "./widgets"
import { siteConfig } from "@/lib/config"
import { getHomeData } from "../home-data"
import { Button } from "@/components/ui/button"
import { CoverImage } from "@/components/ui/cover-image"
import { preferImageVariant } from "@/lib/image-variants"
import { MdxInline } from "@/components/ui/mdx-inline"
import { PostDates } from "@/components/blog/post-dates"
import { MusicPlayerExpanded } from "@/components/music/music-player-expanded"
import { TypedHeading } from "@/components/motion/typed-heading"

const TECH_STACK = [
  "Next.js",
  "App Router",
  "React 19",
  "TypeScript",
  "Vue 3 / Vite",
  "FastAPI",
  "SpringBoot",
  "Tailwind CSS",
  "SQLite",
  "MySQL",
  "JAVA",
  "Python",
  "Three.js",
  "Motion",
  "PostgreSQL",
]

/** 文章行的不规律缩进节奏（px 单位来自 Tailwind scale），打破直线惯性 */
const ROW_INDENTS = ["lg:pl-0", "lg:pl-20", "lg:pl-8", "lg:pl-28", "lg:pl-12"]

export async function ExploreHome() {
  const {
    posts,
    visiblePosts,
    statsMap,
    latestUpdates,
    digest,
    lastUpdateLabel,
  } = await getHomeData(6)
  const [featured, ...latestPosts] = visiblePosts
  const tagCounts = new Map<string, number>()
  for (const post of posts) {
    for (const tag of post.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
    }
  }
  const tags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1])

  return (
    <div data-home="explore" className="relative pb-8">
      {/* 竖排诗行：贴内容区左缘，仅在超宽屏落笔 */}
      <p
        className="v2-only absolute top-[34vh] -left-12 hidden font-mono text-[10px] tracking-[0.5em] text-muted-foreground/50 min-[1500px]:block"
        style={{ writingMode: "vertical-rl" }}
      >
        向遥不可及致意 · TO THE FAR SIDE
      </p>

      {/* 00 // 门户：月之暗面。hero 为 WebGL「月之暗面」场景
          （日食月 + 棱镜光束 + shader 内折射标题，用户的原型改造）。
          WebGL 不可用时 .webgl-on 不会被加上，HTML 标题兜底显示。
          负 margin 抵消 main 的内边距，画布全出血铺到视口顶/侧缘，
          不再露出 .v2-grid 星野；内层 px 补偿保持原内容缩进。 */}
      <div className="v2-hero-night relative -mx-4 -mt-6 min-h-[calc(100svh-3.5rem)] px-4 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8">
        <HeroMoonCanvas text={siteConfig.name} />
        <span className="v2-only v2-cross top-2 left-0" aria-hidden>
          +
        </span>
        <span className="v2-only v2-cross right-0 bottom-2" aria-hidden>
          +
        </span>

        {/* WebGL 激活后标题/打字机 kicker 都由场景取代（.webgl-on 隐藏，
            背景 shader 已渲染 InfBlog 折射大字），副文案下移到色带下方；
            WebGL 不可用时整块兜底居中显示 */}
        <div className="v2-hero-copy relative z-10 flex min-h-[calc(100svh-3.5rem)] flex-col justify-center space-y-5 py-12 lg:absolute lg:top-1/2 lg:right-[38vw] lg:min-h-0 lg:-translate-y-1/2 lg:py-0">
          <TypedHeading className="v2-hero-typed" />
          <h1 className="v2-hero-title font-future text-[clamp(3.25rem,13vmin,12.5rem)] leading-none tracking-tight lg:whitespace-nowrap">
            {siteConfig.name}
          </h1>
          <p className="font-mono text-[11px] tracking-[0.3em] text-neutral-400 uppercase">
            Take Me To See What I Can't Reach ... - Infinitely
          </p>
          <p className="max-w-xl text-sm leading-relaxed text-neutral-400 md:text-base">
            去编织意义，去留下痕迹
          </p>
        </div>

        <div className="v2-hero-player relative z-10 pb-2 lg:absolute lg:right-8 lg:bottom-10 lg:pb-0">
          <MusicPlayerExpanded />
          <SectionHeading className="mt-3 justify-end">
            // EARTH_RADIO
          </SectionHeading>
        </div>
      </div>

      {/* 斜向 TECH marquee：全宽纹理分隔带（恒动，与全页静止对比） */}
      <Reveal
        variant="wipe"
        className="marquee-fade-x v2-marquee-band relative h-32 overflow-hidden md:h-40"
      >
        <TechMarquee items={TECH_STACK} />
      </Reveal>

      <div className="mx-auto max-w-6xl">
        {/* 01 // 信号 TRANSMISSIONS：FEATURED 编辑卡 + 幽灵序号发丝行 */}
        <section className="v2-band py-14 lg:py-20">
          <Reveal>
            <div className="flex items-end justify-between pb-8">
              <div className="space-y-2">
                <SectionHeading index="01">// TRANSMISSIONS</SectionHeading>
                <h2 className="v2-band-title font-display text-3xl tracking-tight md:text-4xl">
                  最新文章
                </h2>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link prefetch={false} href="/blog">查看全部</Link>
              </Button>
            </div>
          </Reveal>

          {posts.length === 0 ? (
            <div className="v2-card border-dashed p-8 text-center">
              <p className="text-muted-foreground">博客文章即将上线</p>
            </div>
          ) : (
            <div className="v2-list">
              {featured && (
                <Reveal>
                  <article className="group v2-row">
                    <Link prefetch={false}
                      href={`/blog/${featured.slug}`}
                      className={cn(
                        "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8 py-10",
                        featured.coverImage &&
                          "md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] md:items-center"
                      )}
                    >
                      <div className="min-w-0 space-y-3">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                          <span className="text-accent">FEATURED</span>
                          <span aria-hidden className="text-border">
                            /
                          </span>
                          <PostDates
                            date={featured.date}
                            updatedAt={featured.updatedAt}
                            iconClassName="h-3 w-3"
                          />
                          <span aria-hidden className="text-border">
                            /
                          </span>
                          <span title="总浏览量 / 本月浏览量">
                            浏览{" "}
                            {(
                              statsMap[featured.slug]?.totalViews ?? 0
                            ).toLocaleString("zh-CN")}
                            {" / "}
                            {(
                              statsMap[featured.slug]?.monthViews ?? 0
                            ).toLocaleString("zh-CN")}
                          </span>
                          {featured.tags.length > 0 && (
                            <>
                              <span aria-hidden className="text-border">
                                /
                              </span>
                              <span>{featured.tags.join(" · ")}</span>
                            </>
                          )}
                        </div>
                        <h3 className="font-display text-3xl tracking-tight transition-colors group-hover:text-accent md:text-[clamp(2rem,2.4vw+1rem,2.6rem)]">
                          {featured.title}
                        </h3>
                        <MdxInline
                          text={featured.description}
                          className="line-clamp-3 max-w-2xl text-sm leading-relaxed text-muted-foreground md:text-base"
                        />
                        <div className="font-mono text-[10px] tracking-wide text-muted-foreground/70">
                          {(featured.wordCount ?? 0).toLocaleString("zh-CN")} 字
                          {" / "}
                          {featured.imageCount ?? 0} 图{" / "}
                          {featured.readingTime ?? "1 分钟"}
                        </div>
                      </div>
                      {featured.coverImage && (
                        <CoverImage
                          src={preferImageVariant(featured.coverImage)}
                          alt={featured.title}
                          containerClassName="relative aspect-[16/10] w-full overflow-hidden rounded-md"
                          imgClassName="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                      )}
                    </Link>
                  </article>
                </Reveal>
              )}

              {latestPosts.map((post, i) => (
                <Reveal key={post.slug} delay={Math.min(i * 0.06, 0.3)}>
                  <article className="group v2-row">
                    <Link prefetch={false}
                      href={`/blog/${post.slug}`}
                      className={cn(
                        "flex items-center gap-5 py-5 sm:gap-8",
                        ROW_INDENTS[i % ROW_INDENTS.length]
                      )}
                    >
                      <span className="v2-ghost-num w-12 shrink-0 text-right sm:w-16">
                        {String(i + 2).padStart(2, "0")}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                          <PostDates
                            date={post.date}
                            updatedAt={post.updatedAt}
                            iconClassName="h-3 w-3"
                          />
                          <span aria-hidden className="text-border">
                            /
                          </span>
                          <span title="总浏览量 / 本月浏览量">
                            浏览{" "}
                            {(
                              statsMap[post.slug]?.totalViews ?? 0
                            ).toLocaleString("zh-CN")}
                            {" / "}
                            {(
                              statsMap[post.slug]?.monthViews ?? 0
                            ).toLocaleString("zh-CN")}
                          </span>
                          {post.tags.length > 0 && (
                            <>
                              <span aria-hidden className="text-border">
                                /
                              </span>
                              <span>{post.tags.join(" · ")}</span>
                            </>
                          )}
                        </div>
                        <h3 className="font-display text-xl tracking-tight break-words transition-colors group-hover:text-accent">
                          {post.title}
                        </h3>
                        <div className="font-mono text-[10px] tracking-wide text-muted-foreground/70">
                          {(post.wordCount ?? 0).toLocaleString("zh-CN")} 字
                          {" / "}
                          {post.imageCount ?? 0} 图{" / "}
                          {post.readingTime ?? "1 分钟"}
                        </div>
                      </div>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
                    </Link>
                  </article>
                </Reveal>
              ))}
            </div>
          )}
        </section>

        {/* 02 // 遥测 TELEMETRY：全宽数据仪表带 */}
        <section className="v2-band space-y-8 py-14 lg:py-20">
          <Reveal>
            <div className="space-y-2">
              <SectionHeading index="02">// TELEMETRY</SectionHeading>
              <h2 className="v2-band-title font-display text-3xl tracking-tight md:text-4xl">
                遥测
              </h2>
            </div>
          </Reveal>
          <Reveal variant="wipe">
            <DataStrip
              posts={posts.map(({ wordCount, imageCount }) => ({
                wordCount,
                imageCount,
              }))}
              lastUpdate={lastUpdateLabel}
            />
          </Reveal>
        </section>

        {/* 03 // 任务日志 MISSION_LOG：横向滚动带 */}
        <section className="v2-band space-y-8 py-14 lg:py-20">
          <Reveal>
            <div className="space-y-2">
              <SectionHeading index="03">// MISSION_LOG</SectionHeading>
              <h2 className="v2-band-title font-display text-3xl tracking-tight md:text-4xl">
                任务日志
              </h2>
            </div>
          </Reveal>
          <Reveal delay={0.08}>
            <Suspense
              fallback={
                <div
                  role="status"
                  className="text-sm text-muted-foreground"
                  style={{ minHeight: 190 }}
                >
                  正在读取动态…
                </div>
              }
            >
              <UpdatesStrip updates={latestUpdates} digestPromise={digest} />
            </Suspense>
          </Reveal>
        </section>

        {/* 04 // 探测器 PROBES：GitHub 项目紧凑行 */}
        <section className="v2-band space-y-8 py-14 lg:py-20">
          <Reveal>
            <div className="space-y-2">
              <SectionHeading index="04">// PROBES</SectionHeading>
              <h2 className="v2-band-title font-display text-3xl tracking-tight md:text-4xl">
                探测器
              </h2>
            </div>
          </Reveal>
          <Reveal delay={0.06}>
            <GithubProjects />
          </Reveal>
        </section>

        {/* 05 // 频段 FREQUENCIES：标签流，不规则延迟飘落 */}
        <section className="v2-band space-y-8 py-14 lg:py-20">
          <Reveal>
            <div className="space-y-2">
              <SectionHeading index="05">// FREQUENCIES</SectionHeading>
              <h2 className="v2-band-title font-display text-3xl tracking-tight md:text-4xl">
                频段
              </h2>
            </div>
          </Reveal>
          <TagsFlow tags={tags} />
        </section>

        {/* 收束行 */}
        <p className="v2-only pt-8 text-center font-mono text-[10px] tracking-[0.3em] text-muted-foreground/60 uppercase">
          —— END OF TRANSMISSION · 我们在月之暗面见 ——
        </p>
      </div>
    </div>
  )
}
