import Link from "next/link"

import { PostSortControl } from "@/components/blog/post-sort-control"
import { BlogTagFilter } from "@/components/blog/blog-tag-filter"
import { PostDates } from "@/components/blog/post-dates"
import { CoverImage } from "@/components/ui/cover-image"
import { preferImageVariant } from "@/lib/image-variants"
import { MdxInline } from "@/components/ui/mdx-inline"
import type { BlogData } from "../blog-data"

export function ExploreBlog({
  metric,
  sortOrder,
  posts,
  statsMap,
  tag,
  allTags,
}: BlogData) {
  return (
    <div
      data-blog="explore"
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-4 md:gap-8 md:py-8"
    >
      <section className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          <p className="font-mono text-[11px] tracking-[0.18em] text-muted-foreground uppercase">
            // BLOG
          </p>
          <h1 className="font-display text-3xl tracking-tight md:text-4xl">
            博客
          </h1>
          <p className="text-muted-foreground">技术、设计与生活的文章集合</p>
        </div>
        <PostSortControl metric={metric} order={sortOrder} />
      </section>

      <BlogTagFilter tags={allTags} />

      <section className="v2-list">
        {posts.length === 0 ? (
          <div className="v2-card border-dashed p-8 text-center">
            <p className="text-muted-foreground">
              {tag ? `「${tag}」标签下暂无文章` : "暂无文章"}
            </p>
          </div>
        ) : (
          posts.map((post) => (
            <article key={post.slug} className="group v2-row py-6">
              <Link
                href={`/blog/${post.slug}`}
                className="flex flex-col gap-4 sm:flex-row-reverse sm:items-center sm:gap-8"
              >
                {post.coverImage && (
                  <CoverImage
                    src={preferImageVariant(post.coverImage)}
                    alt={post.title}
                    containerClassName="relative aspect-video w-full shrink-0 overflow-hidden rounded-md sm:aspect-[4/3] sm:w-44"
                    imgClassName="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                )}
                <div className="flex min-w-0 flex-1 flex-col justify-center space-y-2.5">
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
                      {(statsMap[post.slug]?.totalViews ?? 0).toLocaleString(
                        "zh-CN"
                      )}
                      {" / "}
                      {(statsMap[post.slug]?.monthViews ?? 0).toLocaleString(
                        "zh-CN"
                      )}
                    </span>
                    {post.tags.length > 0 && (
                      <>
                        <span aria-hidden className="text-border">
                          /
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {post.tags.map((t) => (
                            <span
                              key={t}
                              className="rounded-full border border-border/60 px-2 py-px text-[10px] tracking-wide"
                            >
                              {t}
                            </span>
                          ))}
                        </span>
                      </>
                    )}
                  </div>
                  <h2 className="font-display text-xl tracking-tight transition-colors group-hover:text-accent">
                    {post.title}
                  </h2>
                  <MdxInline
                    text={post.description}
                    className="line-clamp-2 text-sm leading-relaxed text-muted-foreground"
                  />
                  <div className="font-mono text-[10px] tracking-wide text-muted-foreground/70">
                    {(post.wordCount ?? 0).toLocaleString("zh-CN")} 字{" / "}
                    {post.imageCount ?? 0} 图{" / "}
                    {post.readingTime ?? "1 分钟"}
                  </div>
                </div>
              </Link>
            </article>
          ))
        )}
      </section>
    </div>
  )
}
