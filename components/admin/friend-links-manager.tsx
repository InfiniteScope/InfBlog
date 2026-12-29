"use client"

import { useState, useTransition, type ChangeEvent } from "react"
import type { FriendLink } from "@prisma/client"
import {
  ArrowDown,
  ArrowUp,
  Pencil,
  Plus,
  RefreshCw,
  Rss,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"

import {
  createFriendLink,
  deleteFriendLink,
  moveFriendLink,
  syncFriendLink,
  updateFriendLink,
  type FriendActionResult,
  type FriendInput,
} from "@/app/admin/friends/actions"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatDateTimeStrict } from "@/lib/format-date"
import { parseFriendPaste } from "@/lib/friend-paste"

type ManagedFriend = Pick<
  FriendLink,
  | "id"
  | "name"
  | "url"
  | "topics"
  | "note"
  | "avatarUrl"
  | "avatarHash"
  | "profileBio"
  | "profileCheckedAt"
  | "feedEnabled"
  | "feedUrl"
  | "discoveredFeedUrl"
  | "feedCheckedAt"
  | "feedSyncedAt"
  | "feedError"
> & { _count: { entries: number } }

function useFriendAction() {
  const [pending, startTransition] = useTransition()

  function run(
    action: () => Promise<FriendActionResult>,
    success: string,
    onSuccess?: () => void
  ) {
    startTransition(async () => {
      try {
        const result = await action()
        if (!result.ok) {
          toast.error(result.message)
          return
        }
        toast.success(result.message || success)
        onSuccess?.()
      } catch {
        toast.error("操作失败，请刷新后重试")
      }
    })
  }

  return { pending, run }
}

function FriendEditor({
  item,
  close,
}: {
  item?: ManagedFriend
  close: () => void
}) {
  const { pending, run } = useFriendAction()
  const [paste, setPaste] = useState("")
  const [draft, setDraft] = useState<FriendInput>({
    name: item?.name ?? "",
    url: item?.url ?? "",
    topics: item?.topics ?? "",
    note: item?.note ?? "",
    avatarUrl: item?.avatarUrl ?? "",
    feedEnabled: item?.feedEnabled ?? true,
    feedUrl: item?.feedUrl ?? "",
  })

  function fillDraft() {
    try {
      const fields = parseFriendPaste(paste)
      setDraft((previous) => ({ ...previous, ...fields }))
      setPaste("")
      toast.success(`已填入 ${Object.keys(fields).length} 项，请核对后保存`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "无法识别资料")
    }
  }

  function field(key: Exclude<keyof FriendInput, "feedEnabled">) {
    return {
      value: draft[key],
      onChange: (event: ChangeEvent<HTMLInputElement>) =>
        setDraft({ ...draft, [key]: event.target.value }),
    }
  }

  const siteChanged = item && item.url !== draft.url.trim()
  const feedChanged = item && (item.feedUrl ?? "") !== draft.feedUrl.trim()
  const avatarChanged =
    item && (item.avatarUrl ?? "") !== draft.avatarUrl.trim()

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (pending) return
        run(
          () =>
            item ? updateFriendLink(item.id, draft) : createFriendLink(draft),
          item ? "已保存修改" : "已添加友链",
          close
        )
      }}
    >
      <fieldset disabled={pending} className="min-w-0 space-y-4">
        <legend className="mb-3 font-medium">
          {item ? "编辑友链" : "新增友链"}
        </legend>
        <details className="rounded-lg border bg-muted/20 px-3 py-2 text-sm">
          <summary className="cursor-pointer">粘贴友链资料</summary>
          <div className="mt-3 space-y-2">
            <Textarea
              aria-label="友链资料"
              rows={6}
              maxLength={8192}
              value={paste}
              onChange={(event) => setPaste(event.target.value)}
              placeholder={`名称：山海之间
网址：https://example.com
头像：https://example.com/avatar.jpg
简介：记录旅行和阅读
主题：旅行 · 阅读
RSS：https://example.com/feed.xml`}
            />
            <p className="text-xs text-muted-foreground">
              每行一项，或粘贴单个 JSON
              对象。只替换识别到的非空字段，核对后再保存。
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={fillDraft}
              disabled={!paste.trim()}
            >
              填入表单
            </Button>
          </div>
        </details>
        <div className="grid gap-3 text-sm sm:grid-cols-[1fr_1.5fr]">
          <label className="grid min-w-0 gap-1.5">
            名称
            <Input
              {...field("name")}
              required
              maxLength={30}
              placeholder="站点名称"
            />
          </label>
          <label className="grid min-w-0 gap-1.5">
            站点地址
            <Input
              {...field("url")}
              required
              type="url"
              maxLength={300}
              placeholder="https://example.com"
            />
          </label>
          <label className="grid min-w-0 gap-1.5">
            主题（可选）
            <Input
              {...field("topics")}
              maxLength={40}
              placeholder="技术 · 生活"
            />
          </label>
          <label className="grid min-w-0 gap-1.5">
            一句话介绍（公开，可选）
            <Input
              {...field("note")}
              maxLength={60}
              placeholder="留空使用博客自述"
            />
          </label>
          <label className="grid min-w-0 gap-1.5 sm:col-span-2">
            头像地址（可选）
            <Input
              {...field("avatarUrl")}
              type="url"
              maxLength={2048}
              placeholder="填写公开图片地址，留空自动获取"
            />
          </label>
          {item?.profileBio && !siteChanged && (
            <p className="text-xs break-all text-muted-foreground sm:col-span-2">
              博客自述 · {item.profileBio}
            </p>
          )}
          {(!item || avatarChanged || siteChanged) &&
            draft.avatarUrl.trim() && (
              <p className="text-xs text-muted-foreground sm:col-span-2">
                保存时会验证并缓存头像。请使用 3 MB 以内的 PNG、JPEG、WebP、GIF
                或 AVIF 图片。
              </p>
            )}
        </div>
        <div className="space-y-3 border-t pt-3 text-sm">
          <label className="flex w-fit items-center gap-2">
            <input
              type="checkbox"
              checked={draft.feedEnabled}
              onChange={(event) =>
                setDraft({ ...draft, feedEnabled: event.target.checked })
              }
            />
            启用 RSS / Atom 订阅
          </label>
          <label className="grid min-w-0 gap-1.5">
            订阅地址（公开，可选）
            <Input
              {...field("feedUrl")}
              type="url"
              maxLength={2048}
              placeholder="留空自动查找，请勿填写私人订阅地址"
            />
          </label>
          {siteChanged || feedChanged ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {siteChanged
                ? "站点地址已更改，保存时会清除旧站点的头像、博客自述和文章。"
                : "订阅地址已更改，保存时会清除旧订阅的文章和同步记录。"}
            </p>
          ) : !draft.feedEnabled ? (
            <p className="text-xs text-muted-foreground">
              停用后将隐藏已收录的文章，仍可同步头像和简介。
            </p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={pending || !draft.name.trim() || !draft.url.trim()}
          >
            {pending ? "保存中…" : item ? "保存修改" : "添加友链"}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={close}>
            取消
          </Button>
        </div>
      </fieldset>
    </form>
  )
}

function FeedStatus({ item }: { item: ManagedFriend }) {
  const source = item.feedUrl ?? item.discoveredFeedUrl

  return (
    <div className="space-y-1.5 rounded-md bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Rss className="size-3.5" />
          {!item.feedEnabled ? (
            "订阅已停用"
          ) : item.feedError ? (
            <span className="text-destructive">同步异常</span>
          ) : item.feedSyncedAt ? (
            <span className="text-emerald-700 dark:text-emerald-400">
              同步成功
            </span>
          ) : (
            "待同步"
          )}
        </span>
        <span>已收录 {item._count.entries} 篇</span>
        {item.feedCheckedAt && (
          <span>最近检查 {formatDateTimeStrict(item.feedCheckedAt)}</span>
        )}
        {item.feedSyncedAt && (
          <span>最近成功 {formatDateTimeStrict(item.feedSyncedAt)}</span>
        )}
      </div>
      {(item.feedEnabled || source) && (
        <p className="break-all">
          {source
            ? `${item.feedUrl ? "手动指定" : "自动发现"} · ${source}`
            : "同步时自动查找订阅地址"}
        </p>
      )}
      {item.feedEnabled && item.feedError && (
        <p className="break-all text-destructive">{item.feedError}</p>
      )}
    </div>
  )
}

function FriendRow({
  item,
  first,
  last,
}: {
  item: ManagedFriend
  first: boolean
  last: boolean
}) {
  const { pending, run } = useFriendAction()
  const [editing, setEditing] = useState(false)
  const [syncing, setSyncing] = useState(false)

  function sync() {
    setSyncing(true)
    run(async () => {
      try {
        return await syncFriendLink(item.id)
      } finally {
        setSyncing(false)
      }
    }, "已同步")
  }

  if (editing)
    return <FriendEditor item={item} close={() => setEditing(false)} />

  const bio = item.note || item.profileBio
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-start gap-3">
        <Avatar aria-hidden>
          {item.avatarHash && (
            <AvatarImage
              key={item.avatarHash}
              alt=""
              className="object-cover"
              src={`/api/friends/${item.id}/avatar?v=${encodeURIComponent(item.avatarHash)}`}
            />
          )}
          <AvatarFallback>{Array.from(item.name)[0]}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h4 className="font-medium break-all">{item.name}</h4>
            {item.topics && (
              <span className="text-xs break-all text-muted-foreground">
                {item.topics}
              </span>
            )}
          </div>
          <p className="text-xs break-all text-muted-foreground">{item.url}</p>
          {bio && <p className="text-sm wrap-anywhere">{bio}</p>}
          <p className="text-xs text-muted-foreground">
            {item.profileCheckedAt
              ? `资料检查于 ${formatDateTimeStrict(item.profileCheckedAt)}`
              : "资料待同步"}
            {item.note ? " · 手填介绍" : item.profileBio ? " · 博客自述" : ""}
            {item.avatarUrl && " · 手填头像"}
          </p>
        </div>
      </div>
      <FeedStatus item={item} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => setEditing(true)}
        >
          <Pencil /> 编辑
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={sync}
          title={item.feedEnabled ? "同步站点资料和文章" : "仅同步站点资料"}
        >
          <RefreshCw className={syncing ? "animate-spin" : ""} />
          {syncing ? "同步中…" : "立即同步"}
        </Button>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={pending || first}
            onClick={() => run(() => moveFriendLink(item.id, "up"), "已上移")}
            aria-label={`上移 ${item.name}`}
            title="上移"
          >
            <ArrowUp />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending || last}
            onClick={() => run(() => moveFriendLink(item.id, "down"), "已下移")}
            aria-label={`下移 ${item.name}`}
            title="下移"
          >
            <ArrowDown />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            disabled={pending}
            onClick={() => {
              if (!confirm(`确定删除「${item.name}」和已收录的文章吗？`)) return
              run(() => deleteFriendLink(item.id), "已删除")
            }}
          >
            <Trash2 /> 删除
          </Button>
        </div>
      </div>
    </div>
  )
}

export function FriendLinksManager({ initial }: { initial: ManagedFriend[] }) {
  const [adding, setAdding] = useState(false)

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-lg tracking-tight">
          当前友链（{initial.length}）
        </h3>
        {!adding && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> 新增友链
          </Button>
        )}
      </div>
      {adding && (
        <div className="rounded-xl border bg-card/50 p-4">
          <FriendEditor close={() => setAdding(false)} />
        </div>
      )}
      {!adding && !initial.length && (
        <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
          还没有友链，点击「新增友链」添加第一个站点。
        </p>
      )}
      {initial.map((item, index) => (
        <article className="rounded-xl border bg-card/50 p-4" key={item.id}>
          <FriendRow
            item={item}
            first={index === 0}
            last={index === initial.length - 1}
          />
        </article>
      ))}
    </section>
  )
}
