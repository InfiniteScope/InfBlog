import { Suspense } from "react"
import Link from "next/link"
import { Clock, Image as ImageIcon, Tag, Type, Eye } from "lucide-react"

import { SkillShowcase, ViewsCard, TimelineWidget } from "./widgets"
import { StatsWidget } from "@/components/home/stats-widget"
import { TagsWidget } from "@/components/home/tags-widget"
import {
  StaggerContainer,
  StaggerItem,
} from "@/components/motion/stagger-container"
import { siteConfig } from "@/lib/config"
import { getHomeData } from "../home-data"
import { Button } from "@/components/ui/button"
import { CoverImage } from "@/components/ui/cover-image"
import { preferImageVariant } from "@/lib/image-variants"
import { MdxInline } from "@/components/ui/mdx-inline"
import { PostDates } from "@/components/blog/post-dates"
import { MusicPlayerExpanded } from "@/components/music/music-player-expanded"
import { TypedHeading } from "@/components/motion/typed-heading"

export async function ClassicHome() {
  const {
    posts,
    visiblePosts: classicPosts,
    statsMap,
    latestUpdates,
    digest,
    lastUpdateLabel,
  } = await getHomeData(10)

  return (
    <div data-home="classic" className="mx-auto max-w-7xl">
      {/* 2 列栅格：左列（hero + 最新文章）纵向排列，
          右列（播放器 + widgets）独立成列。
          不再用跨行 item，避免右列高度把左列行轨道撑出空白 */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[1fr_420px]">
        {/* 左列：hero + Latest Posts */}
        <div className="flex min-w-0 flex-col gap-8 lg:col-start-1 lg:row-start-1">
          {/* Hero: title left, skill showcase right.
              上/下边缘与音乐播放器（h-56）对齐 */}
          <div className="grid items-start gap-6 md:h-[224px] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <section className="flex flex-col justify-center space-y-4">
              <TypedHeading className="font-mono text-sm tracking-widest text-accent" />
              <h1 className="font-display text-3xl tracking-tight md:text-5xl lg:text-5xl">
                <span data-classic-word>{siteConfig.name === "InfBlog" ? (
                  <>InfBl<span data-classic-o>o</span>g</>
                ) : siteConfig.name}</span>
              </h1>
              <p className="max-w-xl text-base leading-relaxed text-muted-foreground md:text-lg">
                {siteConfig.description}
              </p>
            </section>

            {/* GitHub projects + tech stack showcase */}
            <SkillShowcase />
          </div>

          {/* Latest Posts */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl tracking-tight">最新文章</h2>
              <Button variant="ghost" size="sm" asChild>
                <Link prefetch={false} href="/blog">查看全部</Link>
              </Button>
            </div>
            {classicPosts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card/30 p-8 text-center">
                <p className="text-muted-foreground">博客文章即将上线</p>
              </div>
            ) : (
              <StaggerContainer className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
                {classicPosts.map((post) => (
                  <StaggerItem key={post.slug} className="min-w-0">
                    <article className="group overflow-hidden rounded-xl border border-border bg-card/50 transition-colors hover:bg-card">
                      <Link prefetch={false}
                        href={`/blog/${post.slug}`}
                        className="flex flex-col sm:flex-row-reverse"
                      >
                        {post.coverImage && (
                          <CoverImage
                            src={preferImageVariant(post.coverImage)}
                            alt={post.title}
                            containerClassName="relative aspect-video w-full shrink-0 overflow-hidden sm:aspect-square sm:w-40"
                            imgClassName="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        )}
                        <div className="flex flex-1 flex-col justify-center space-y-3 p-5">
                          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                            <PostDates
                              date={post.date}
                              updatedAt={post.updatedAt}
                              className="font-mono text-[11px]"
                            />
                            <span
                              className="flex items-center gap-1"
                              title="总浏览量 / 本月浏览量"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              {statsMap[post.slug]?.totalViews ?? 0} /{" "}
                              {statsMap[post.slug]?.monthViews ?? 0}
                            </span>
                            {post.tags.length > 0 && (
                              <span className="flex items-center gap-1">
                                <Tag className="h-3.5 w-3.5" />
                                {post.tags.join(", ")}
                              </span>
                            )}
                          </div>
                          <h3 className="font-display text-xl tracking-tight transition-colors group-hover:text-primary">
                            {post.title}
                          </h3>
                          <MdxInline
                            text={post.description}
                            className="line-clamp-2 text-sm text-muted-foreground"
                          />
                          <div className="flex flex-wrap items-center gap-3 pt-1 text-[10px] text-muted-foreground">
                            <span className="flex items-center gap-1 rounded-md bg-muted/50 px-2 py-1">
                              <Type className="h-3 w-3" />
                              {post.wordCount?.toLocaleString("zh-CN") ?? 0} 字
                            </span>
                            <span className="flex items-center gap-1 rounded-md bg-muted/50 px-2 py-1">
                              <ImageIcon className="h-3 w-3" />
                              {post.imageCount ?? 0} 图
                            </span>
                            <span className="flex items-center gap-1 rounded-md bg-muted/50 px-2 py-1">
                              <Clock className="h-3 w-3" />
                              {post.readingTime ?? "1 分钟"}
                            </span>
                          </div>
                        </div>
                      </Link>
                    </article>
                  </StaggerItem>
                ))}
              </StaggerContainer>
            )}
          </section>
        </div>

        {/* Right column: music player + widgets packed */}
        <div className="flex min-w-0 flex-col gap-8 lg:col-start-2 lg:row-start-1">
          <MusicPlayerExpanded />
          <ViewsCard />
          <Suspense
            fallback={
              <div
                role="status"
                className="text-sm text-muted-foreground"
                style={{ minHeight: 420 }}
              >
                正在读取动态…
              </div>
            }
          >
            <TimelineWidget updates={latestUpdates} digestPromise={digest} />
          </Suspense>
          <TagsWidget posts={posts} />
          <StatsWidget posts={posts} lastUpdate={lastUpdateLabel} />
        </div>
      </div>
    </div>
  )
}
