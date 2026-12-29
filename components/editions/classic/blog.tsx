import Link from "next/link"
import { Clock, Image as ImageIcon, Tag, Type, Eye } from "lucide-react"

import { PostSortControl } from "@/components/blog/post-sort-control"
import { BlogTagFilter } from "@/components/blog/blog-tag-filter"
import { PostDates } from "@/components/blog/post-dates"
import { CoverImage } from "@/components/ui/cover-image"
import { preferImageVariant } from "@/lib/image-variants"
import { MdxInline } from "@/components/ui/mdx-inline"
import type { BlogData } from "../blog-data"

export function ClassicBlog({
  metric,
  sortOrder,
  posts,
  statsMap,
  tag,
  allTags,
}: BlogData) {
  return (
    <div
      data-blog="classic"
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-4 md:gap-8 md:py-8"
    >
      <section className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          <p className="font-mono text-xs tracking-widest text-accent">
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

      <section className="grid gap-4">
        {posts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card/30 p-8 text-center">
            <p className="text-muted-foreground">
              {tag ? `「${tag}」标签下暂无文章` : "暂无文章"}
            </p>
          </div>
        ) : (
          posts.map((post) => (
            <article
              key={post.slug}
              className="group overflow-hidden rounded-xl border border-border bg-card/50 transition-colors hover:bg-card"
            >
              <Link href={`/blog/${post.slug}`} className="block">
                {post.coverImage && (
                  <CoverImage
                    src={preferImageVariant(post.coverImage)}
                    alt={post.title}
                    containerClassName="aspect-video w-full overflow-hidden"
                    imgClassName="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                )}
                <div className="min-w-0 space-y-3 p-5">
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
                  <h2 className="font-display text-xl tracking-tight transition-colors group-hover:text-primary">
                    {post.title}
                  </h2>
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
          ))
        )}
      </section>
    </div>
  )
}
