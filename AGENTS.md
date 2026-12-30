# AGENTS.md — InfBlog 项目上下文（跨 Harness 记忆）

> 本文件是跨 AI 编码工具（Kimi Code / OpenCode / Codex / Claude Code…）的项目记忆锚点。
> 静态约定另见 `docs/PROJECT.md`；本文件包含部署 runbook、踩坑记录与当前工作状态。
> **每次完成重要功能或部署后，务必更新本文的「当前状态」小节。**

## 项目概要

- Next.js 16 (App Router) + React 19 + Tailwind 4 + Prisma/SQLite + next-auth v5 的个人博客，部署于腾讯云轻量 Ubuntu。
- 本地：`D:\Laptop\MyProjects\InfBlog`；远端：`https://github.com/InfiniteScope/InfBlog`（main 分支）。
- 运行时站点：`https://infinitescope.site`（已 ICP 备案 + 公安备案，footer 悬挂）。

## 铁律（必须遵守）

1. **不主动部署服务器**：只有用户明确说"推服务器/部署"才执行部署流程；本地人工测试先行。
2. **勿覆盖用户手改文件**：`components/admin/avatar-uploader.tsx` 等用户改过文案的文件，除非明确要求，不要覆盖。
3. **schema 变更必须走 prisma migrate**（`migrate dev --create-only` 生成 → `migrate deploy` 应用），本地与服务器都要跑；`migrate deploy` 不会生成 client，需单独 `prisma generate`。
4. **内容文章以服务器为准（单向：云端 → 本地）**：**用户主要在服务器端写文章，本地 `content/` 永远落后于线上**。因此：
   - **绝不要把本地 `content/` 往服务器推/覆盖**（会吃掉线上更新的版本，历史教训：`java面试八股` 的 `updatedAt` 差点被倒退 3 天）。
   - 需要同步时方向是**从服务器拉回本地**（注意 Windows bsdtar 解不了 Linux 的 UTF-8 中文名 tar，须用 Python tarfile 解压）。
   - 部署只需同步**代码**；`content/posts|updates|docs/*.mdx`、`data/blog.db`、`public/uploads` 一律不动。
   - 唯二例外：**服务器上不存在的全新本地文件**（例如从未上线过的档案）可以单独 scp 上去；`formula-test.mdx` 这类本地调试用的测试文章**永远不部署**。
   - **不要再为"要不要带上本地内容改动"问用户**——默认答案是"不带"。
5. **MDX 安全写法**：表格/正文中的代码含 `< >`（如 `vector<int>`）必须用反引号包成行内代码，否则 MDX 当 JSX 解析 → 编译失败页面 500（浏览器显示 `ERROR <digest>`）。**尖括号自动链接 `<https://x>` 在 MDX 中不合法**（标准 Markdown 合法但 MDX 会报 "Unexpected character before local name"）——已加 `lib/mdx-normalize.ts` 渲染前归一化（尖括号链接→Markdown 链接、裸 `<br>`→`<br />`，跳过代码围栏/行内代码）；文章页与文库页均已接入。写文时仍建议直接用 `[url](url)` 或裸 URL。
6. **pnpm 被 shim 劫持**：本机用 `C:\Users\admin\AppData\Roaming\npm\pnpm.cmd` 直连。PowerShell 引号层层坑：复杂命令写脚本文件（UTF-8 无 BOM）scp 到服务器执行；多文件部署统一 tar+scp。
7. **typecheck/build 必过**：改完代码跑 `pnpm typecheck` 与 `pnpm build`（lint 脚本坏缺 eslint.config，忽略）。

## 服务器 Runbook（124.222.169.116 / root，SSH 免密）

- 应用：`/var/www/InfBlog`，PM2 进程名 `infblog`（`next start -p 3000`，非 standalone），2GB RAM。
- **服务器 git pull GitHub 不通**（GnuTLS -110）→ 部署用 **tar 打包改动文件 + scp**（本地 push origin 正常）：
  1. 本地 `git add/commit/push`
  2. `tar -czf deploy.tar.gz <改动文件列表>` → `scp` 到 `/tmp/`
  3. 服务器 `cd /var/www/InfBlog && tar -xzf /tmp/deploy.tar.gz`
  4. 新依赖 → `pnpm install`；schema 变更 → `pnpm exec prisma migrate deploy && pnpm exec prisma generate`
  5. `NODE_OPTIONS=--max-old-space-size=1536 pnpm exec next build`
  6. `pm2 restart infblog` → curl `localhost:3000` 与公网验证（服务器侧 `curl https://infinitescope.site/...`，本机直连公网可能不通）
- **别把 SSH 断连当成命令失败**：服务器侧的长命令（尤其 `next build`）常出现 `client_loop: send disconnect: Connection reset`，此时本地 ssh 进程会以**退出码 1** 结束、输出也可能截断——**这是会话层问题，不代表远端失败**。判断真实结果必须**另开一条连接**去看状态：`cat .next/BUILD_ID`（及它的 mtime）、`pm2 list | grep infblog`、路由 curl。我因此误判过一次（以为构建没跑完，实际早就成功了）。
- nginx（`/etc/nginx/sites-available/infblog`）：80 拒 IP+域名 301；443 ssl http2 → 127.0.0.1:3000；`/uploads/ /music/ /environment/` alias 直服（30d 缓存），上传新文件无需重启。
- 监控/运维：ufw(22/80/443) + fail2ban + netdata(19999 本机) + pm2-logrotate + GoAccess(`/var/www/infblog-goaccess.html` cron 每小时) + 每日备份 `/root/backup-infblog.sh`（03:30 SQLite×14，周日 04:00 music tar×14，备份后 music 只含 mp3）。
- **nginx 压缩（2026-10-07 已开，别再退回）**：`/etc/nginx/nginx.conf` 原样只压缩 `text/html`（`gzip_types` 整行被注释），导致 **JS/CSS 完全不压缩**（全站 2.6MB JS + 491KB CSS 走明文）。现已改为：`gzip on; gzip_vary on; gzip_proxied any; gzip_comp_level 5; gzip_min_length 1024;` + `gzip_types` 覆盖 `text/plain text/css application/json application/javascript text/xml application/xml application/xml+rss image/svg+xml application/wasm font/woff2 application/manifest+json`。**`gzip_proxied any` 是关键**——Next 在 nginx 后面，不设它代理响应不会被压缩。实测 JS -71.7%、CSS -83.4%、`/docs` HTML 264KB→81KB。备份在 `/root/nginx.conf.bak-*`。
- **本机还存在的其他服务（不要误当成博客的一部分）**：bizbot 全家桶已于 2026-10-07 关停；**宝塔面板（BT Panel）的 MySQL 也已于 2026-10-07 停用**（`mysqld.service` stop + disable，3306 已释放，**数据 `/www/server/data` 216MB 原样保留**；恢复：`systemctl enable --now mysqld.service`）。宝塔面板本体（`bt.service`）与 `php-fpm-82` 本就是 inactive（但注意 `php-fpm` 可能仍有残留 master 进程，以及 `/www/server/site_total` 这类面板附属进程）。另有 netdata(19999, ~160MB)、YDService/barad_agent（腾讯云镜/监控代理）、pure-ftpd(21)、dockerd/containerd（容器已空）。
- 音乐已全部转码 320kbps mp3（原 FLAC 归档 `/var/www/music-flac-archive/`，1.9G）——勿再把大体积无损放回 `public/music/`（带宽瓶颈：播放时会吃满上行导致整站响应慢）。
- 资源图标自动本地缓存：`lib/resource-icon-cache.ts`（sharp ≤400×400 webp，ICO 原样），提交/更新/审核通过时自动执行；兜底脚本 `pnpm tsx scripts/cache-resource-icons.ts`。SSRF 防护已支持 IPv6 判定（`lib/favicon.ts`）。

## 领域要点

- **点赞**：登录用户按 `userId` 去重（PostLike.userId 可空 + `@@unique([userId, slug])`），匿名回退 IP+UA 指纹（visitorKey）；`hasLiked/likePost` 三参（slug, visitorKey, userId?）。
- **浏览量**：服务端限流每 IP+slug **10s** 一次（202 限流），客户端 sessionStorage 会话去重保留。
- **资源模块**：Tag/ResourceTag 关联（≤5 个/资源）、`?q=&tag=` 搜索筛选、评论（ResourceComment，强制登录）、`/resources/mine` 资源管理页、`POST /api/resources/meta` 抓官网图标+标题+简介、卡片名称右侧 Globe 官网按钮（span role=link 防 a 嵌套 a）。
- **推荐徽标**：`isOwnerPost` 钉选 + `author.role` 决定文案（ADMIN→管理员推荐，OWNER→站长推荐）。
- 推荐/编辑入口：评论表单等 server action 走 `useActionState`，带 resourceId 的签名需 `(resourceId, prevState, formData)` + `bind(null, resourceId)`。
- **提交入口限流**：`lib/rate-limit.ts` 的 `createWaitLimiter`（等待式限流，返回 `retryAfterMs` 供 UI 倒计时；窗口内静默超时自动清零）与 `createRateLimiter`（次数式，新增 `retryAfterMs/clear`）。弹幕 `miniFree=3 / 3s / 5min`、留言墙 `2 / 15s / 5min`（均按 IP+UA 指纹 visitorKey）；资源评论 `3 / 10s / 5min`（按 userId，已有登录门禁）；注册 `3 次/10min`、登录 `6 次/1min`（按 IP，走 `clientIpFromHeaders(await headers())`，成功后 `clear` 清零）。限流态只由客户端倒计时负责显示，倒计时结束提示必须一起消失（不能回落到 `state.error`）。
- **简介支持内联 Markdown**：`lib/mdx-inline.ts`（纯函数 `parseInline`/`stripMarkdown`/`hasInlineMarkdown`）+ `components/ui/mdx-inline.tsx`（`MdxInline`/`MdxInlineSpan`；无 `"use client"`、无 `dangerouslySetInnerHTML`）。支持 `**粗体**`、`*斜体*`、行内代码、`~~删除线~~`、`[链接](url)`、换行；块级语法不支持。接入 7 处渲染（首页 FEATURED/文章行、`/blog` 双主题、文章详情、`/docs` 列表、文库详情）；**meta description 与 `/feed.xml` 必须走 `stripMarkdown()`**（否则搜索结果/RSS 会露出 `**` 与 `()`）。编辑器「描述」框带语法提示 + 实时预览。**`MdxInline` 自身就是 `<p>`，不要再套 `<p>`**（非法嵌套）；链接协议白名单只放行 `http(s)/mailto/tel//#`，其余整段按字面显示。
- **日期时间展示**：统一走 `lib/format-date.ts`（**不要再写 `toLocaleDateString`/`toLocaleString` 显示时间**）。固定 `Asia/Shanghai` + 显式 options + 手工去逗号 → 输出恒定 `2026-08-18 18:18`，服务端与客户端一致（避免水合不匹配），且对各地访客显示同一时刻。`formatDateTime`（有真实时间才到分钟，`date: '2026-08-27'` 这类只到日）、`formatDate`（强制到日）、`formatDateTimeStrict`（时间戳类强制到分钟）、`formatMonthDay`、`shouldShowUpdatedAt`（同一分钟或**更新早于发布**时不展示更新时间）、`hasTimePart`。判据：源串含 `T` 且时分秒非全零才算"有真实时间"——因为 `new Date('2026-08-27')` 会被解析成 UTC 午夜，照样格式化就会显示没有意义的 `08:00`。
- **updatedAt 的 mtime 兜底**：`lib/mdx.ts` / `lib/docs.ts` 里 `data.updatedAt ?? 文件 mtime` 只在 mtime **比发布时间晚 1 小时以上**时采纳。否则每次 scp/复制文件（mtime 被刷新）都会让文章凭空多出"更新时间"，甚至出现"更新早于发布"。**注意：手工编辑 frontmatter 也会刷新 mtime**，所以改动内容时最好显式写上 `updatedAt`（或在后台编辑，action 会写好）。
- **阅读量统计的作用域**：`post_stats` 有 `type` 列（`post` = 博客文章、`doc` = 文库档案），唯一键是 **`@@unique([type, slug])`**——不是 slug 单列，否则文章与档案同名会共用同一份计数。`lib/post-stats.ts` 的 `trackPostView/getPostStats/getPostStatsMap` 均带 `type` 参数（默认 `"post"`，文章侧调用点无需改）。详情页接口：文章 `/api/posts/[slug]/view`、档案 `/api/docs/[slug]/view`；两者各自持有 10s/IP 限流器且限流键分别带 `post:` / `doc:` 前缀（避免同一 IP 刚看完文章再看档案被误吞）。客户端 `PostViewTracker` 的 sessionStorage 去重键是 **`viewed:${type}:${slug}`**（早期只按 slug，同名会互相抑制计数）。档案只有阅读量，用 `ViewCountBadge`（不显示 ❤/🔖）。
- **书签续读提示**：`components/blog/reading-resume.tsx` 是**必须传 props** 的组件：`<ReadingResume slug={…} type="post|doc" />`（两个详情页都要传，漏传会编译报错）。两条路径：**(1) 显式深链** `#bm-<0~1百分比>`（从「书签&收藏」弹层点进来）→ 直接跳转（0 / 0.8s / 2s 三次校正）+ 提示「已回到书签位置」，不弹询问；**(2) 直接打开页面** → 客户端查 `/api/bookmarks?type=&slug=`，若已登录且该篇有书签，**每次进入都弹**「上次读到 X%」+「跳转到书签位置」/「取消」。提示行为：**只弹一个**（模块级 `promptedKey` 守卫，key = `pathname#type:slug`）、**10 秒自动消失**（`PROMPT_DURATION_MS`，带倒计时进度条 `.bookmark-prompt-toast`，见 globals.css）、**切换页面立即 `toast.dismiss(toastId)`**（提示不跨页残留）。**守卫必须在 effect 的 cleanup 里释放**（`if (promptedKey === key) promptedKey = null`）——否则客户端路由（点列表卡片回文章）不重载模块，第二次进入同一篇就再也不弹了（这是真实踩过的 bug）。仅两种情况不弹：URL 带 `#bm-`（走路径 1）、当前位置与书签位置相差 <6%（`isPositionResumable`，且该判据在**请求解析后**执行，能识别用户已用书签按钮跳过去的情况）。**书签状态只能在客户端查**：文章/文库详情是 ISR 缓存的公开页，服务端读 session 会把它们变成动态渲染。
- **书签按钮**：`components/blog/bookmark-button.tsx` —— **没有书签 → 点击直接在当前位置创建**（保持原逻辑）；**已有书签 → 点击弹出 Radix `DropdownMenu`**（`side="top" align="end"`，贴着浮标向上展开）：「更新书签」（记录到当前位置）/「跳转到书签所在位置」/「取消」。宽度**按内容自适应**（`w-max min-w-[11rem] max-w-[min(22rem,calc(100vw-2rem))]`，不要写死 `w-52`），菜单项加 `whitespace-nowrap` + 说明文字 `truncate`。**必须 `modal={false}`**（见下）。共享逻辑抽到 `lib/bookmark-scroll.ts`（`captureBookmarkPosition` / `saveBookmark` / `scrollToBookmarkPercent` / `isPositionResumable` / `computeScrollPercent`），两处复用避免行为漂移。
- **Travellings（开往）友链接力入口（2026-10-10 加入，别误删）**：侧栏社交按钮组里那个整行「开往下一站 Travelling」按钮（`components/layout/sidebar.tsx`，图标 Lucide `TrainFront`，链接 `https://www.travellings.cn/go.html`）。
  - **加入条件里唯一的硬性位置要求**：外链必须放在「打开网站就能看到的地方」——原文只说**一个**位置（顶栏/侧栏），**从没要求放进友链列表**。所以 `lib/config.ts` 的 `friends` 保持 3 条不变（加进去反而会触发 `CollapsibleLinkList` 的 >3 折叠，多出一个「展开」，且该条默认是藏起来的）。
  - **图标自由度**：官方**推荐**火车/地铁，**其次**火箭/飞船，**唯一明确不推荐纸飞机**（易与 Telegram 混淆）。用 emoji 🚇 只是举例，不是必须。**别换成与"铁路/火箭"无关的图标**——人工审核，语义直白能省一次驳回。
  - 英文名用**单数 `Travelling`**（官方明确：英文导航用 Travelling，不是 Travellings）。
  - **间距坑**：这个按钮必须放在社交按钮组那个 `grid gap-2` **内部**（跨两列），不能作为 `aside` 的 flex 子项——`aside` 是 `gap-6`（24px），放外面会显得比相邻按钮松一截。
  - **申请入口在 GitHub Issues**（选「申请收录」模板），1 个月未审可 @ 活跃维护组成员，**15 天不跟进会被关单**，需重新申请。
  - **线上部署（2026-10-13，提交 `87712c0`，`BUILD_ID: l-5iJPDKxKIO5aQq3NgR-`）**：只改 `components/layout/sidebar.tsx` 一个文件（`lib/config.ts` 的 friends 改动已回退，配置零变更）。覆盖前 blob 核对：服务器 `83f1efcb` = `e185057`/`e58d10b` 版本 ✓ 无未知改动；落地 sha256 `946a26d5…` 与本地一致；全量重建 `BUILD_EXIT=0` → `pm2 restart`；本地 5 条 + 公网 2 条路由全 200、错误日志增量 0、产物含 `travellings.cn/go.html` 的文件数 3。**线上真机验收（桌面 1440）**：文案 `开往下一站 Travelling`、`target=_blank`、`rel=noopener noreferrer`、221×36 与 GitHub 主页同宽、无溢出、控制台 0 错误。
  - ⚠️ **移动端可达性（当时实测，未改）**：393px 下「开往」在侧栏抽屉里位于 `y≈896` 而视口高 852，**需要向下滚动才看得到**（同屏只到「邮箱」）。规则原文对移动端的要求是「仅需要让访客找得到」，所以严格说合规，但"要滚动才发现"存在被审核员挑的可能。**若要更稳，把它上移到更靠上的位置**（例如 PROFILE 区块之后的社交按钮组第一位）即可开抽屉即见。
- **HSTS 已在 nginx 配置（2026-10-10，别再退回）**：`/etc/nginx/sites-available/infblog` 里 **4 处** `add_header Strict-Transport-Security "max-age=31536000" always;`——1 处 443 server 级 + `/uploads/`、`/music/`、`/environment/` 三个 location 各 1 处。**为什么必须 4 处**：nginx 的 `add_header` 在子级一旦出现就会**覆盖**继承的 server 级头，而这三个 location 各自有 `Cache-Control`，只加 server 级会让这三个静态路径漏掉 HSTS。备份 `infblog.bak-hsts-*`。**未加 preload / includeSubDomains**（保守起见，观察后再收紧）。
- **往 `public/` 加文件后必须 `pm2 restart infblog`（2026-10-14 踩到）**：本项目的 Next 构建在**进程启动时**就确定了 `public/` 的文件清单——运行中新增的文件**不会被服务，直接 404**，即使磁盘上文件正确、权限 644、文件名合法。实测：`public/840310795b51404ab0ef6b6dcd2cd566.txt`（BlogsClub 认证文件，32B）放上去后请求 404、返回 404 页面（272KB HTML），而构建时就存在的 `icons/bilibili.png`、`images/avatar.jpg` 正常 200；放三个不同扩展名的探针（`.txt`/`.dat`/子目录）**全部 404**，`pm2 restart` 后立即 200。→ **`public/` 不是纯 nginx 静态目录，新文件不会自动生效**；以后加认证文件、robots.txt、图标等，传完必须重启进程再验证（本次没重建 `.next`，仅重启即可）。
- **本机到 GitHub 的 push 偶发 TLS 失败**（`schannel: failed to receive handshake, SSL/TLS connection failed`）：与服务器 `git pull` 不通同源，属网络抖动，**直接重试即成功**（2026-10-13 实测：一次失败、重试成功）。
- **`Server Reference ID did not match the expected format` 是扫描机器人噪声**：日志里这类无时间戳的报错来自外部用伪造 `$ACTION_ID_x` 试探 Server Action，**不是站点故障**。判断方法：静默一段时间看行数是否自行增长（2026-10-14 实测静默 25s 增量为 0，说明是历史残余而非持续问题）。
- **UI 主题与深浅色（重要，改动前必读）**：`html.ui-classic` = 经典，无该类 = 探索。
  - **`theme`（next-themes 的 localStorage 键）只表示"用户自己的深浅色偏好"，全项目唯一允许写它的地方是用户点深浅色开关**（`theme-provider.tsx` 的 `toggleWithTransition`）。**任何页面加载、导航、换主题都不许写它**。原因：next-themes 自己监听 `storage` 事件，而 localStorage 跨标签共享——一次多余写入就会广播给所有标签页，用户看到的是"在别的界面中键点个链接，当前界面主题被切换了"（真实踩过：原标签 class 在 dark/light 间抖动 25 次）。
  - **探索的"强制深色"用 next-themes 原生 `forcedTheme`**（`theme-provider.tsx` 的 `ForcedThemeSync`：以 `html.ui-classic` 作为"是否探索"的唯一来源，只在它真正翻转时更新）。forcedTheme 只在内存里覆盖解析结果、**不落盘**，所以既保证探索恒为深色，又不污染用户偏好。**不要再回到 `setTheme("dark")` 的写法**。
  - **绝不要把 `setTheme` 放进 `useEffect` 依赖数组**：next-themes 的 `setTheme` 是依赖当前 theme 的 `useCallback`，放进去会让 effect 在每次调用后重跑，形成每 ~50ms 一次的自激循环（用 ref 持有最新值即可）。
  - `app/layout.tsx` 的预绘制脚本只做两件事：**(a) 只有真带了 `?ui=` 参数才写 `infblog-ui`**（把"没有参数"当成"切经典"会让中键打开的任何导航链接删掉这个共享键）；**(b) 打上 `ui-classic` 或 `dark` 类**。它**绝不写 `theme` / `infblog-prev-theme`**。
  - 全项目只有 3 处会移除 `ui-classic`：layout 的预绘制脚本、`ui-theme.ts` 的 `applyUiTheme`、`transition-classic.ts`。
  - 旧的 `components/theme/explore-dark-sync.tsx` **已删除**（它用 MutationObserver 无差别监听 class 并反复 `setTheme`，是上述抖动的放大器）。
  - **`resolvedTheme` 不包含 `forcedTheme`**：next-themes 的 `resolvedTheme` 只按用户偏好/系统计算，探索强制深色时它仍可能是 `light`。需要判断"实际是否深色"时必须写 `(forcedTheme ?? resolvedTheme) === "dark"`（`DanmakuList` 已按此修正；`ThemeTransitionProvider` 的开关逻辑仍是旧写法，未改）。
- **`globals.css` 的 `* { border-color: hsl(var(--border)) }` 是未分层规则**：按 CSS 级联它会压过所有 Tailwind `border-*` 颜色工具类（未分层 > `@layer utilities`），表现为"写了 `border-white/90` 还是灰边"。要自定义边框颜色时用**内联 style**（如弹幕白框）。若想根治，把它移进 `@layer base` 即可，但 `border-transparent`、`border-accent/40`、`border-rose-400/70` 等会**全站一起变样**，必须做视觉回归后再改。
- **hydration 铁律**：**绝不要用 `typeof document !== "undefined"` / `typeof window !== "undefined"` 作为"是否渲染某段 DOM"的条件**——那是 SSR 与客户端结果不同的分支，必然触发 *Hydration failed because the server rendered HTML didn't match the client*，整棵树会被迫在客户端重新生成（还会连带报出一条误导性的 `<script> tag while rendering React component`，因为重渲染时又渲染了一遍 layout 里的预绘制脚本）。**正确写法是用 `useEffect` 置位的 `mounted` 状态**（首帧两边都不渲染），首屏后再渲染客户端专属内容（portal 等）。项目里 `bookmark-float` / `post-actions-float` 就是正确示范。已修的实例：`app/guestbook/guestbook-form.tsx` 的底部输入栏。
- **调试方法论（血泪）**：**行为与源码不符时，先去产物里核对"跑的到底是哪份代码"**。我这次连着几轮都在跑旧代码却不自知（改了源码但 dev 没重新编译，产物里还是旧实现），导致分析被反复误导。核对方式：`Get-ChildItem .next\static\chunks -Filter *.js | Select-String -Pattern "<特征串>"`，或直接读产物里那段函数。必要时停 dev、删 `.next` 强制全量重编译。
- **Radix `DropdownMenu` 的 modal 陷阱（重要）**：默认 `modal` 为 true 时，打开菜单会经 `react-remove-scroll` 给 `<body>` 加 `overflow: hidden` **并注入滚动条占位补偿**。实测：`bodyOverflow` `visible→hidden`、`bodyMarginRight` `0px→10px`、`documentElement.clientWidth` `1430→1440`（正是滚动条宽度）。结果就是**所有贴视口右边固定的元素（右下角浮标、侧边栏等）整体横移约 10px**，看起来像"打开菜单把其他 UI 挤动了"（`article`/`main` 在静态流里宽度不变，所以只有 fixed 元素动）。这个菜单只是个选项框，无需锁滚动 → 加 `modal={false}` 即从根上消除（同时保留 Escape / 点外部关闭）。
- **sonner 的坑（都是实测踩出来的，别再踩）**：① `Action.onClick` 是**必填**的，想做"纯取消"按钮要显式给空实现；② 用 `.click()` 在无头浏览器里**点不开 Radix 的 DropdownMenu**（它监听 `pointerdown`），E2E 必须用 CDP `Input.dispatchMouseEvent` 派发真实鼠标事件，否则得到"菜单不存在"的假阴性；③ **不要复用 `[data-sonner-toast]::after` 画自己的东西**——sonner 用它做「悬停展开时卡片之间的衔接桥」（`[data-sonner-toast][data-expanded=true]::after{content:'';position:absolute;height:calc(var(--gap)+1px);bottom:100%;width:100%}`），特异性更高，hook/悬停时会把你的元素顶到卡片上方（实测 `bottom` 0px → 89.875px、`height` 2px → 15px）；④ **sonner 悬停会暂停它自己的自动关闭计时器**，所以"到点必消失"的需求**不能依赖 `duration`**，要用显式 `setTimeout + toast.dismiss()`（纯 CSS 动画的进度条不受暂停影响，会出现"条读完了卡片还在"）；⑤ **sonner 2.0.8 不在 DOM 上渲染 `data-id`**，`[data-sonner-toast][data-id="x"]` 永远选不到卡片，而且卡片之后还会重渲染——**别用命令式 append 往卡片里塞元素**，要用 `description` 里的 React 元素；⑥ **`ToasterProps` 没有 `width`**（`TOAST_WIDTH` 硬编码 356，且以**行内样式**写 `var(--width)`，外部 CSS 覆盖不了），要改宽度只能用 `style={{ "--width": "430px" }}`（多传的 `width` prop 会被静默忽略、类型检查也不报错）。
- **书签提示的宽度与排版**：底部 `Toaster` 设了 `--width: 430px`（见 app/layout.tsx）。默认 356px 扣掉图标（16）与两个按钮后**文本区只剩 147px**，描述会折成「…要跳回上次的 / 位置吗？」；430px 下文本区 221px、描述单行。375px 窄屏仍会折成 2 行但不溢出屏幕。
- **书签提示的进度条**：`components/blog/bookmark-prompt.tsx` 的 `CountdownBar` 是 sonner `description` 里的一棵 React 元素（`<span data-bm-countdown>`），时长由 `useId` 作用域的 `<style>` 注入 `--bookmark-prompt-ms`（在 effect 里注入，确保"设好变量"发生在"动画起跑"之前，否则条会先按默认时长跑）。卡片在 hover 时被 sonner 标记为 `data-expanded=true`，所以"桥"的隐藏规则必须写 `[data-expanded="true"]` 且加 `!important`（用 `background: transparent` 而非 `display: none`，保留 `height: calc(var(--gap)+1px)` 的占位以免与相邻 toast 重叠）。

## 当前状态（2026-12-30 终端排版与高清插图）

- 网页终端按可见范围加载 KaTeX 与 MathML，Go 阅读器把常见公式转为 Unicode，保留代码和无法准确转换的原式。标题、引用和长链接在终端按语法树排版。图片能力协商提前到目录加载阶段，图形终端按窗口选用正文高清档位，黑白与半块使用较小的缓存。多图复用受单会话 4 MiB 像素预算限制。测试见 scripts/test-terminal-gallery.ts、terminal/internal/content 和 terminal/internal/ui。

## 当前状态（2026-12-30 终端插图与阅读来源）

- 网页终端和 Go 阅读器支持正文站内插图、换图、缩放、平移和返回原位。SSH 限制图形画布与缓存，保留终端图形协议协商。按 i 放大附近插图，方向键换图，+/- 缩放，0 还原，Esc 返回。
- 文章和文库按普通网页、网页终端、SSH、原生客户端区分累计和本月阅读量。仅保存汇总，网页沿用会话去重，SSH 和原生客户端按阅读会话去重。来源面板在 /admin/traffic。上线需先应用 20261230102648_add_reader_view_sources 并生成 Prisma Client。SSH 来源凭据只经本机回环传递，公网代理移除该请求头。测试见 scripts/test-reader-stats.ts、scripts/test-terminal-gallery.ts 与 terminal/README.md。

## 当前状态（2026-12-30 SSH 短命令）

- 网页终端在帮助面板直接显示命令，按钮和 :ssh 共用逻辑。目录、列表和预览复制 ssh -p 2333 read@infinitescope.site。仅打开文章、文库或站点动态正文时带 -t、编码标识和当前进度。保留独立阅读器指纹校验提示，复制不可用时可手选。未改浏览量或看图逻辑。

## 当前状态（2026-12-30 终端阅读）

- /terminal 独立按需读取公开目录和正文，保留原主题偏好。仅显示可见 Markdown，移除未引用定义和隐藏组件，不自动加载站外图片，不上报终端访问或阅读统计。加入 Pages Router 后导航参数可为空，保留兼容处理。
- 网页仅在配置独立阅读服务地址与对应指纹后展示 SSH 入口，勿指向运维 SSH。原生阅读器、测试及本机预览见 terminal/README.md。

## 当前状态（2026-12-30 播放器带宽）

- 仅歌单和封面可随首页加载，音频在点击播放或切换播放曲目时绑定，暂停与主题切换不重新载入。不要在歌单返回时给 audio 赋 src 或调用 load，浏览器在 preload=metadata 时也可能预取数 MB，影响转场脚本与 RSC 响应。

## 当前状态（2026-12-30 首页卡片）

- 首页文章卡片优先使用 `public/card-previews/` 中的 WebP 缩略图，详情页保留原显示逻辑。发布时在服务器有线上原文和上传的隔离目录执行 `node scripts/build-card-previews.mjs`，先生成再构建并启用。脚本仅新增衍生图，不改上传或文章，已存在的预览跳过，缺图或预览不更小时使用旧逻辑。后续新封面可在服务器补跑脚本并重启博客，禁止把开发机的预览或上传目录覆盖线上。

## 当前状态（2026-12-30 转场与小内存构建）

- 探索首页恢复 InfBlog 循环滚动，月球内外共享相位。转场、离屏和减弱动画时暂停。切换时异步等候新树，持续推进字标和光效，复用渐变贴图。外观面板打开后预热，首屏快报独立等待。
- 低内存服务器使用 `INFBLOG_SMALL_BUILD=1` 构建，限制静态页生成并发并关闭构建期 Turbopack 文件系统缓存。网站内存缓存上限改为 16 MiB。

## 当前状态（2026-12-30 动画单独发布）

- 首页双向转场以月入字间为主，按需载入 transition-word.ts 与 transition-orbit.ts，支持 Esc、减弱动态及窄屏。只包含转场、首页字标、播放器定位及相关样式。其他开发中的界面和独立终端另行发布。

## 当前状态（2026-11-18）

- **新文章《太空非伊甸》及克制融合型专属演出层（已推 GitHub `2ddf8b9` 并部署上线，`BUILD_ID: rpQ0SABWw6f5arZrj-d2J`）**：
  - 新增文章 `content/posts/宇宙非伊甸.mdx`（路由 `/blog/宇宙非伊甸`，标题 `太空非伊甸`，封面 `/uploads/mwm5nylp-db01f321.jpeg`）。
  - 路由严格匹配：`lib/post-stages.ts`（`resolvePostStage` + `isExactStageRoute` 双重校验，严格仅在 `/blog/宇宙非伊甸` 激活）+ `lib/music-find.ts`（递归扫描 `public/music/` 查找名称含 `everglow` 的音频，排除 `covers/`；服务器实为 `public/music/intense/Everglow.mp3`，无需移动即可自动识别）。
  - `MusicProvider` 新增 `suspendForOverride` / `releaseOverride` 与 `ARTICLE_BGM_YIELD_EVENT`：进入文章先淡出暂停原播放器并**保留原曲目与 `currentTime`**，延迟 **2 秒**后再以 **60% 音量**淡入自动播放 `everglow`；离开文章平滑淡入恢复原进度；顶栏 `MusicPlayerMini` 同步提示接管状态。
  - 左下角紧凑伴音胶囊 `components/blog/stages/space-no-eden/SpaceNoEdenBgmPill.tsx`：随侧栏收起/展开自动避让（`lg:left-[96px]` / `lg:left-[296px]`），仅保留「暂停/播放」与「切回原音乐」两个按钮。
  - 全屏背景画布 `components/blog/stages/space-no-eden/SpaceNoEdenStageCanvas.tsx`（`fixed inset-0 z-0 pointer-events-none`）：
    - **完全跟随站点当前主题色**（经典浅色 / 经典深色 / 探索深色自然透底，正文保持无边框自然融合，不改 `theme` 键）。
    - **左边缘背景**：大尺度高精度天文「视差轨道模型」（72 刻度分度环 + 倾斜开普勒椭圆 + 2 AU 基线 + 视差角三角射线 + 无框无概要的 `CH.XX // SILO_MATRIX` 等章节代号）。
    - **右上角背景**：悬挂于右上角的「极简镂空三棱镜月球」（`TableOfContents` 在本页采用 `top-[min(43vh,24.5rem)]` 避让），放大尺寸并保持高通透度（`moonAlpha=0.44`），**不画圆形外框**、仅以 11 条疏朗多形态球面纬线的两端点自然暗示圆形轮廓，离屏 `destination-out` 镂空出中心三棱镜并在更低图层以极细断续微线轻描几段棱线轮廓；保留鼠标**引力牵引**，收紧微幅振颤物理（`STIFFNESS=920, DAMPING=22`）。
  - 顺带修复后台文章/档案日期校验：`app/admin/actions.ts` 的 `postSchema`/`docSchema` 之前只放行 `Z` 结尾时间导致 `+08:00` 报错「日期格式不正确」，已统一抽出 `isoDateField` 兼容 `Z` 与 `[+-]HH:MM`。
  - **线上部署与验收**：15 文件经 Python PAX tar+scp 上传并全部 `sha256sum -c` 通过（`宇宙非伊甸.mdx` 与封面经事先核对确认为服务器不存在的新文件，其余 4 个已有代码文件经 `git hash-object` 核对全部来自 `main` 历史）；服务器运行 `pnpm tsx scripts/optimize-covers.ts --write` 生成 `mwm5nylp-db01f321.webp`（3737.6 KB → 240.2 KB，省 94%）；`next build`（`BUILD_EXIT=0`，62/62）→ `pm2 restart infblog`（online，186.9MB）；本机 4 路由与公网 4 路由（`/`、`/blog/宇宙非伊甸`、`/uploads/mwm5nylp-db01f321.webp`、`/music/intense/Everglow.mp3`）全 200，HTML 确认含标题、`.webp` 封面与 `/music/intense/Everglow.mp3`，`/feed.xml` 已收录，PM2 错误日志增量为 0（20→20）。
  - 坑记录：在 Windows PowerShell 工具调用里执行 `ssh` 务必带 `-n`（禁用 stdin 读取），否则子进程会等待标准输入挂起。

## 当前状态（2026-11-14）

- **弹幕样式微调（用户要求）**：放大按钮去掉边框/背景（透明填充）；自己发送的弹幕只保留白色 1px 边框，无背景、无阴影。
  - ⚠️ 白色边框必须用**内联样式** `style={{ borderColor: "rgba(255,255,255,0.9)" }}`：`globals.css` 里的 `* { border-color: hsl(var(--border)) }` 是**未分层（unlayered）规则**，按 CSS 级联会压过 Tailwind 的 `border-white/90`（未分层 > `@layer utilities`），写成工具类会显示成灰色边框。
  - 顺带修复探索主题下的弹幕颜色：next-themes 的 `resolvedTheme` **不包含 `forcedTheme`**，探索强制深色时它仍是用户偏好（可能是 `light`）→ `pickColor` 选到深色字、深底上几乎看不见。改为 `(forcedTheme ?? resolvedTheme) === "dark"`。
- **新增 `public/robots.txt` / `public/favicon.ico`**：robots 允许全站、禁止 `/admin` 与 `/api`；favicon 由 `app/icon.png` 生成 16/32/48 多尺寸 ICO（6.9 KB）。`public/` 新文件仍需 `pm2 restart infblog` 才生效（旧坑）。
- **文章/文库 MDX 渲染缓存**（`lib/mdx-render-cache.ts`）：
  - 根因：全站动态渲染（根布局 `Shell` → `auth()`），每次请求都重跑 remark/rehype + KaTeX + Shiki；公式多的长文服务端 TTFB 1.1–1.5s、公网 3s+。
  - 用 `compileMDX` 缓存**编译后的 React 元素树**（进程内 LRU，最多 3 篇；key = `slug:sha1(normalizeMdxSource(content))`）；正文一变哈希就变、自动失效，无需手动清理；并发首次请求共用同一个 Promise。
  - 同步给 `lib/headings.ts` 的 `extractHeadings` 加了按内容哈希的 LRU（32 条），目录解析不再每请求重跑（仍是纯函数，返回数组只读）。
  - 实测（本地生产构建）：`java面试八股` TTFB **1.52s → 0.063s**，`计算机网络期末总复习` 0.26s → 0.037s；文章页同一路径生效。缓存只在内存、重启清空，最多占几十 MB。
  - 注意：缓存的是 React 元素（复用安全，元素不可变），**不是 HTML 字符串**——不要改成 `dangerouslySetInnerHTML`，会破坏代码块复制按钮等客户端组件的水合。
- **nginx 拦截扫描器**：443 server 内新增两条 regex `location`，命中 `wp-admin|wp-login.php|wp-content|wp-includes|xmlrpc.php|phpmyadmin|pma|cgi-bin|actuator|druid|server-status` 或 `/.env|.git|.svn|.hg|.aws|.ssh|.DS_Store` 时直接 `return 444`（断开连接、不返回响应）。备份 `/root/infblog.bak-scanner-20261114-153455`；`nginx -t` + `systemctl reload nginx`；实测正常路由全 200、扫描路径 curl 退出码 92（连接被断开）。
- **线上部署（2026-11-14，`BUILD_ID: besOnli7VpildBg8NYU3r`）**：
  - 部署清单 **14 个文件**（含 `8bd79c4`/`36c369b` 的整套弹幕改动 + 本轮缓存/robots/favicon），sha256 全部核对通过；DB 备份 `/root/backup-manual-20261114-154154-danmaku-cache.db`；`prisma migrate deploy` 应用 `20261104115705_add_danmaku_user`（`danmaku.userId` 已加）→ `prisma generate` → `next build`（`BUILD_EXIT=0`，编译 2.1min）→ `pm2 restart infblog`。
  - 公网实测（带 `Accept-Encoding: gzip`，浏览器真实口径）：文章 TTFB **3.1s → 0.23s**、总耗时 **3.7s → 0.48s**（2.2MB 原始 / 334KB gzip）；服务端 localhost 热缓存 TTFB **0.08–0.21s**（部署前 1.1–1.5s）；`java面试八股` localhost 热缓存 ~0.10s。
  - 线上 E2E（临时用户，测完已删除，danmaku 20 条复原）：经典/探索两套主题下自己发的弹幕均为 `1px solid rgba(255,255,255,0.9)` + 透明背景 + 无阴影；放大按钮 `bg=transparent / border=0 / shadow=none / backdrop=none`；控制台 0 错误。
  - 其余：`/robots.txt` 200 text/plain、`/favicon.ico` 200 image/x-icon；扫描路径公网 444（curl 退出码 92）；首页/博客/文库/快报/资源/关于/RSS 全 200，今日 5xx=0；pm2 内存 ~410MB（缓存热身后较基线 +50MB 左右），服务器 free 976MB。
  - 注意：构建期间 `.next/BUILD_ID` 会被短暂删除（构建收尾才写回），判断成功以 `BUILD_EXIT=0` + 新 BUILD_ID mtime 为准。日志里 `Error: The destination stream closed early`（digest `540203352`）是测试时浏览器/curl 提前断开长文流式响应的噪声，静默 30s 不再增长，不是站点故障。

## 当前状态（2026-11-07）

- **内容修复：《计算机网络》算法 01 的 CDMA 公式渲染错误**（本地暂存文件 `个人博客部分内容暂存处/《计算机网络》中，出现的那些算法设计01.md`，服务器上的文章已被用户删除）：
  - 源文件里 `$$\begin{aligned}` 与 `\end{aligned}$$` 都写在**和内容同一行**；remark-math 的**块公式要求 `$$` 独占一行**，否则 `{aligned}` 会被 MDX 当成表达式吞掉 → KaTeX 报 `Expected 'EOF', got '&'`，整块公式变成纯文本，甚至把后续正文一起吞进数学节点。
  - 已改为标准写法（`$$` 单独成行）：
    ```md
    $$
    \begin{aligned}
    ...
    \end{aligned}
    $$
    ```
  - 临时文章实测：`.katex-display = 1`、`.katex-error = 0`，显示效果与 Typora 截图一致。
  - ⚠️ 规则：**块公式的 `$$` 必须单独成行**；`$$\begin{...}` / `\end{...}$$` 这种“围栏贴着内容”的写法在 MDX（remark-math）里不可用。单行 `$$...$$` 会被当作行内公式（display 风格但不居中）。
  - **已重新发布**：简介/tag/发布日期沿用上次，封面与 8 张插图**重新上传**（原图已被删除——后台 `removePost` 会 `extractImageUrls` + `deleteUploadFiles`，把文章引用的 `/uploads` 图片一并删掉，含封面）。新文章 `content/posts/计算机网络中出现的那些算法设计-01.mdx`，图片为 `/uploads/1a1b4dbf*.png`；公网验证：正文 45k 字、KaTeX 341 个行内 + 1 个块级、0 个 KaTeX 错误、9 张图 0 破图、feed 已收录。
  - ⚠️ **后台删除文章会连图片一起删**：以后删文再重发，图片必须重新上传，别假设 `/uploads` 里的文件还在。

## 当前状态（2026-11-06）

- **修复：含行内公式的文章整页 500（`Could not parse expression with acorn`）**（`lib/headings.ts`）：
  - 现象：新文章《计算机网络》中出现的那些算法设计 - 01 打开报错，HTTP 200 但正文为空、显示 "A server error occurred"；服务端日志 `[53:93: Could not parse expression with acorn]` / `SyntaxError: Identifier directly after number`（digest `232722421`）。
  - 根因：**目录解析器** `lib/headings.ts` 的 unified 管线只有 `remarkParse + remarkMdx + remarkGfm`，**缺 `remarkMath`**；正文内联公式 `$(s_{2i}, s_{2i+1})$` 里的 `{2i}` 被 mdx-expression 当成 JS 表达式交给 acorn → 抛错。正文的 MDXRemote 管线本身带 `remarkMath`，所以不是文章写法的问题，是 `extractHeadings(post.content)` 把整页拖崩。
  - 修复：管线改为 `remarkParse → remarkMdx → remarkMath → remarkGfm`（与 `/feed.xml` 一致）；并给 `extractHeadings` 加 `try/catch` + 正则兜底（跳过代码围栏，按行提取 h2/h3），以后解析器不认识的写法最多让目录变糙，不会让页面 500。
  - 验证：本地 dev 与生产构建均正常（h1 + 正文 44,683 字符、无 acorn 错误）；旧文章不受影响。
  - ⚠️ 以后凡是走 MDX 的解析器（目录、摘要、RSS 等），**只要内容里可能有 `s_{...}` 这类数学括号，就必须先挂 `remarkMath`**，否则花括号会被当成 JS 表达式。

## 当前状态（2026-11-04）

- **移动端优化（已部署，`BUILD_ID: o35WpyaSAbOfplUnyyKb5`）**：
  - 移动抽屉通过 `Sidebar.forceExpanded` 与桌面收起态解耦，始终显示完整资料、文字社交按钮、友链与弹幕；抽屉限宽 `min(280px, 100vw-2rem)`，侧栏自身纵向滚动，弹幕面板 `shrink-0`，320px 下也能滚动到输入框。
  - 根布局显式 `viewport: device-width / initialScale: 1`（不禁止用户缩放）；Shell、主内容、转场、卡片与项目行补齐 `min-w-0` / `minmax(0,1fr)`。经典首页外层及 Stagger 内层网格都必须限制轨道——只修外层时 320px 仍会被卡片撑到 335px。
  - 探索首页长英文标题（如 Tarjan 篇）需 `break-words`，否则 184px 内容区会被无空格标题撑出 42px 横向溢出；FEATURED 网格也改为显式 `minmax(0,1fr)`。
  - `.v2-starfield-canvas` 必须显式 `width/height:100%`：JS 会把 canvas backing width 设为 `innerWidth×DPR`，仅有 `position:fixed; inset:0` 时 backing width 会成为 CSS 布局宽度，高 DPR 真机因此稳定超宽。
  - <380px 隐藏重复的顶栏品牌文字与迷你播放器“下一首”，保留菜单、播放/暂停、搜索、主题和账户入口。
  - 验收：真实 Chrome CDP 移动模拟（DPR=3）覆盖 320/393/440px × 经典/探索 × 首页/博客，全部 `innerWidth=clientWidth=scrollWidth`、scale=1、卡片边缘 `16→width-16`；320/440px 抽屉完整内容、弹幕及输入框滚动可达；桌面展开/收起正常；运行时异常 0；`pnpm typecheck` 与 `pnpm build` 通过。
  - 测试 Next dev 时使用 `localhost`，不要用 `127.0.0.1`：Next 16 默认拦截后者对 dev chunks/HMR 的跨源请求，会造成“HTML 正常但完全未水合、按钮点击无效”的假象。
- **弹幕热更新 + 自己的弹幕白框**：
  - `submitDanmaku` **不再 `revalidatePath("/")`**（那会让 Server Action 返回后整页 RSC 重渲染、弹幕区被重置，看起来像刷新），改为返回新弹幕；`DanmakuForm` 成功后广播 `danmaku:created`（`lib/danmaku-events.ts`）并重置输入框，`DanmakuList` 监听后**立即插入并发射**。
  - `Danmaku` 新增可空 `userId`（迁移 `20261104115705_add_danmaku_user`），登录发送时记录；列表用 `useSession()` 比对，**只有自己发的**显示白框。**2026-11-14 起白框样式 = 1px 白边、透明背景、无阴影**（内联 `borderColor`，原因见 2026-11-14 状态块）。`Sidebar` / `Navbar` 的弹幕 prop 类型已补 `userId`。
  - 显示逻辑重写：96px 高弹幕区分 **4 条泳道（22px）**，普通弹幕每 **1.3s** 一条、滚动 **9–14s**，启动先补 3 条；同泳道 4s 内不再发射（避免重叠）；自己发送的弹幕强制挤入最早空闲泳道。动画改用 Web Animations API，按“容器宽度 + 文字宽度”精确计算距离（不再用 `-100vw`）。
  - 验证：匿名/登录发送后 `performance` 导航数仍为 1、`_rsc` 请求 0、输入框清空、新弹幕立即出现；登录用户自己条目 `data-mine=true` 且带白框；控制台 0 错误。部署需要 `prisma migrate deploy && prisma generate`。
- **弹幕提速 + 可拖拽放大浮窗**（同批）：
  - 滚动时长 **9–14s → 6–9.33s（1.5×）**（`MIN_DURATION = 6`、`DURATION_RANGE = 10/3`）。
  - 弹幕区右上角新增 **`Maximize2` 放大按钮**；点击后 `createPortal` 到 `document.body` 渲染 **560×280** 的长方形浮窗，初始**屏幕正中**，可拖动标题栏（Pointer Events + `setPointerCapture`，`touch-none`），右上角 `X` 单独关闭。
  - **层级与穿透**：浮窗 `z-index: 2147483000`；容器 `pointer-events: none`，**只有 9px 高的标题栏可交互**（拖动/关闭），弹幕主体点击与滚轮直接穿透到网页（实测滚轮在浮窗上仍能滚动页面 0→500）。
  - 浮窗在客户端导航后保持打开（Sidebar 属于根布局，不随页面切换卸载）；只有点 `X` 才关闭。
  - 实现细节：`ActiveItem` 改为存 `topPercent`（百分比垂直位置），侧栏与浮窗共用同一批 active 条目，各自按容器宽度用 WAAPI 计算滚动距离；浮窗主体宽度用 ResizeObserver 测量。
  - 自测：动画时长 7742–8933ms；浮窗居中偏差 0/0；`z-index=2147483000`；面板/主体 `pointer-events=none`、标题栏 `auto`；拖动位移与鼠标一致（+120/+60）；导航到 `/blog` 后浮窗仍在；关闭后节点移除；控制台 0 错误。

## 当前状态（2026-11-03）

- **修复「本月阅读量」显示成总阅读量**（`lib/post-stats.ts`）：`getPostStats` / `getPostStatsMap` 之前直接返回数据库里的 `monthViews`，而跨月清零只发生在 `trackPostView`（有**新浏览**时）——所以「上个月有浏览、本月还没人看」的文章会一直返回上个月的月计数，出现 `总阅读量 = 本月阅读量`（如 17/17）。
  - 修复：`pick()` 统一校验 `monthKey` 是否等于当前 `YYYY-MM`，不一致则 `monthViews` 返回 0（不改数据库，下一次浏览时仍由 `trackPostView` 正常清零）。
  - 验证：本地 `hello-world` 原数据 `total=6, monthKey=2026-10, monthViews=4` → 页面显示 **6 / 0**；POST 一次浏览后 → `total=7, monthKey=2026-11, monthViews=1`，页面 **7 / 1**。
  - 注意：列表页与详情页共用 `pick()`，一处修复全覆盖；`trackPostView` 的跨月逻辑未改。
  - **跨月/跨年矩阵测试**（改 DB 的 `monthKey` 后实测详情页 + 列表页 + 写路径）：
    - 本月 5 → `7 / 5`；上个月 4 → `7 / 0`；6 个月前 9 → `7 / 0`；去年 12 月 12 → `7 / 0`；下个月（脏数据）3 → `7 / 0`；空 `monthKey` → `7 / 0`（全部 PASS）
    - 列表页 `getPostStatsMap` 同样输出 `7 / 0`
    - 写路径：6 个月前 / 去年 12 月各 POST 一次 → `monthKey` 重置为当前月、`monthViews=1`、total +1
    - `currentMonthKey()` 边界：2025-12-31 23:59 → `2025-12`、2026-01-01 → `2026-01`、2026-12-31 → `2026-12`、2027-01-01 → `2027-01`
  - `currentMonthKey(now?: Date)` 现在可传入时间（仅为测试；生产调用不传，行为不变）。

- **统计口径差异：首页「浏览量」vs 后台「流量来源」（待处理，用户 2026-11-03 决定暂缓）**：
  - **首页「今日/总浏览量」= `PageView`**：`ViewsTracker` → `POST /api/views` → `trackPageView()`。**只做 60s/IP 限流，不过滤 UA**——会执行 JS 的爬虫（Googlebot、Bytespider、HeadlessChrome 等）都会被计入；历史累计（total）同样含爬虫。
  - **后台「流量来源」= `ReferralVisit`**：同一个 POST 里调用 `trackReferralVisit()`，**额外按 UA 过滤爬虫/无头浏览器**；且该表从 **2026-11-02 部署后**才开始记录。
  - 实测 2026-11-03：POST 40 次（1 次被限流 202）→ `page_views=39`；其中 Googlebot 13、Bytespider 5、HeadlessChrome 测试 1 → **真实浏览器 20**，正好等于 `referral_visits=20`（全部 direct）。**两个数字天然是 `浏览量 ≥ 流量来源`，不是 bug。**
  - 待办方案（用户之后有空再改）：
    - **A（推荐）**：给 `trackPageView` 加同一套 UA 过滤，使首页数字 = 真实访问（历史累计不清洗）。改动点：`lib/views.ts` 的 `trackPageView`，复用 `lib/referral.ts` 的 `isBotUserAgent`；注意 `/api/views` 里的 60s 限流器是两个口径共用的。
    - B：保持现状，把首页标签改成「请求数（含爬虫）」之类，明确口径。
    - C：首页同时展示「真实访问」与「总请求」两个数字。
  - 另有既有局限（两个口径都受影响）：60s/IP 限流会让同一 IP 的多设备/多人少计。

## 当前状态（2026-11-02）

- **应用内「流量来源」统计**：
  - 新增 `ReferralVisit`（表 `referral_visits`：`date/source/path/referrer/createdAt`，索引 `date+source`），迁移 `20261102142647_add_referral_visits`。
  - `ViewsTracker` 在**每个标签页首次进入**时 POST `/api/views`，带上 `path` 与 `document.referrer`（HTTP Referer 头拿到的是本站 URL，只有 `document.referrer` 才有外部来源）；`lib/referral.ts` 服务端过滤爬虫/无头 UA，按 host 归类为 `(direct)` / `(internal)` / 域名（去掉 `www.`），日期固定 `Asia/Shanghai`。
  - 后台新增 **`/admin/traffic`**（仅 OWNER，后台顶部与首页卡片都有入口）：今日 / 近 7 天 / 近 30 天 / 外部来源占比 + 最近 14 天 × 来源矩阵（右侧为 30 天合计）。
  - **口径与局限**：一次标签页首次进入 = 一次访问；`/api/views` 的 60s/IP 限流会让同一 IP 多设备少计；聚合站常用 `rel="noreferrer"` 或 App 内置浏览器，Referer 被抹掉后只能算 direct → **外链流量会被低估**。
  - 参考量级（部署前）：`page_views` 约 17–36/天，而 nginx 页面加载 500–1400/天（后者含爬虫与站内跳转），所以“真实访问”本来就应该是几十的量级。
  - 本地 E2E：6 种来源（blogsclub/bing/google/qmin/direct/internal）均正确落库、bot UA 被过滤、后台表格/卡片正常、控制台 0 错误。
  - 部署需要：`prisma migrate deploy && prisma generate` → `next build` → `pm2 restart`（无种子数据）。

## 当前状态（2026-10-30）

- **侧边栏友链改为「最多两行 + 所有友链」**：新增 `components/layout/max-rows-link-list.tsx`（客户端组件），`sidebar.tsx` 的 FRIENDS 区改用它（TOOLS 仍用 `CollapsibleLinkList`）。规则：容器 `maxHeight = 2×28 + 8 = 64px`（按钮 `h-7` + `gap-2`）+ `overflow-hidden`；用**最后一个子元素的 bottom 相对容器 top** 判断是否溢出（比 `scrollHeight` 稳），溢出时在下方渲染「所有友链 →」按钮，跳 `/about#friends`。
  - 关于页友情链接区已加 `id="friends"` + `scroll-mt-24`（避开固定顶栏）。
  - 测量同时观察容器与其父容器（容器高度被固定，宽度变化不一定触发自身 ResizeObserver），并在 `document.fonts.ready` 后复测一次。
  - 验证：4 条友链在正常侧栏宽度下正好两行、**不显示**按钮；把容器压到 96px 后按钮出现（`scrollHeight 136 > 64`），点击跳转 `/about#friends`、区块可见、4 条全在、控制台 0 错误。

## 当前状态（2026-10-30）

- **友链改为数据库驱动 + 后台「友链管理」**（`/admin/friends`，仅 OWNER）：
  - 新增 Prisma 模型 `FriendLink`（表 `friend_links`：`name/url/note/sortOrder/createdAt/updatedAt`），迁移 `20261030104116_add_friend_links`。
  - `lib/friends.ts` 的 `getFriendLinks()` 供侧边栏（`Shell` → `Sidebar`）与关于页实时读取；**不再依赖 `lib/config.ts`**（config 里的 friends 只作为首次种子，`scripts/seed-friends.ts` 在表为空时写入）。
  - 后台页支持新增/编辑/删除/上移下移；server actions 在 `app/admin/friends/actions.ts`，均做 `auth()` + `role === "OWNER"` 校验，URL 只允许 http/https，名称≤30、备注≤60、最多 50 条；改完 `revalidatePath("/", "layout")` + 客户端 `router.refresh()`，**无需重新构建**。
  - 侧边栏仍沿用「最多两行 + 所有友链 → /about#friends」逻辑（`MaxRowsLinkList`），现在数据来自数据库。
  - 本地 E2E（临时 OWNER 用户，测完已删）：4 条 → 新增 5 条 → 侧栏出现「所有友链」→ 关于页同步 → 改名 → 上移 → 删除 → 回到 4 条，控制台 0 错误。
  - ⚠️ 部署时需要：`pnpm exec prisma migrate deploy && pnpm exec prisma generate` → `pnpm tsx scripts/seed-friends.ts` → `next build` → `pm2 restart infblog`；**先跑种子再重启**，否则侧栏/关于页会短暂没有友链。

## 当前状态（2026-10-29）

- **公开只读接口：`GET /api/v1/digest/latest`**（供 macOS 小组件用，`BUILD_ID: D4qJ_EiORo7A0fP0LyUow`）：
  - 文件 `app/api/v1/digest/latest/route.ts`，直接复用 `lib/digest.ts` 的 `getLatestDigest()`（其 fetch 自带 `revalidate: 300`），**不抓取、不调 LLM、不碰管理接口、不加登录**。
  - 返回**裸 digest 对象**（不包 `{code,data}`）：`date/period/title/summary/degraded/generatedAt/items[]`，item 含 `source/title/url/imageUrl/summary/tags[]/publishedAt`；保持后端原始顺序与字段名。
  - 成功头：`Content-Type: application/json; charset=utf-8` + `Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=600`。
  - 失败（无简报/后端挂/异常）：**503 JSON** `{"error":"digest_unavailable","message":"暂时无法获取简报"}` + `Cache-Control: no-store`（绝不能缓存错误）。
  - ⚠️ **不要给这个路由加 `dynamic = "force-static"`（内容烤死）或 `force-dynamic`（会把路由内 fetch 变 no-store，打穿 Java 后端，破坏 5 分钟缓存）**；默认动态路由 + fetch 缓存即可。`NextResponse.json` 的 `Content-Type` 显式写成带 charset 的版本（中文原样输出，无 `\uXXXX`）。
  - 验收（公网）：200 / 中文正常 / items=15 / `tags` 是数组 / POST=405 / 停 `glance-of-tech` 后 503 JSON 且 `no-store` / 连续请求 ~54ms。注意 Java 是 Spring Boot，`systemctl start` 后要 **20–30s** 才 ready，期间的 503 是正常的（不是缓存问题）。

## 当前状态（2026-10-28）

- **性能优化 P0：首屏传输量降约 75%**（已本地验证；Playwright + CDP，禁用缓存冷启动）：首页 **4.45 MB → 1.06 MB**，文章页冷启动 **2.71 MB（线上）→ 0.75 MB（本地）**。改动：
  1. 头像 `public/images/avatar.jpg`（1.07 MB）→ `avatar.webp`（256×256，10.8 KB），`siteConfig.avatar` 已指向 webp；原图保留但不再被引用。
  2. `app/icon.png` 339 KB → 2 KB（64×64 调色板 PNG）；`app/apple-icon.png` 43 KB → 10.3 KB（180×180）。
  3. `components/collectibles/collectible-reveal.tsx`：3D 藏品查看器改为 `next/dynamic({ ssr: false })`——它挂在根布局，静态 import 会把 **约 1 MB 的 three.js** 塞进每个页面（实测文章页首屏 1,030 KB 就是它）。
  4. `feed.xml` / `digest/feed.xml` 的入口改原生 `<a>`（`<Link>` 会把它当页面预取，一次拉 150–220 KB）；`CollapsibleLinkList` 的站内链接（`/tools/datastruct`）也改 `<a>`（预取曾达 1.9 MB）。
  5. 封面图转 WebP：新增 **`scripts/optimize-covers.ts`**（默认只预览，`--write` 落盘；自动在“无损 / 有损 q84 + 最长边 1600”里选小且合适的一个；结果 ≥ 原图 90% 时跳过）。本地 8 张封面 **1983 KB → 355 KB**。
     - **不改 frontmatter**：新增 `lib/image-variants.ts`，在渲染层把 `/uploads/x.png|jpg` 映射到**同名** `.webp`（文件存在才替换），首页/博客/文库的封面与正文 `<img>` 都已接入。这样 `content/` 仍以服务器为准，不需要动文章。
     - 目录清单在进程内缓存 → **新增 .webp 后要重启进程**（部署本来就会重启）。
  - 注意：`/uploads` 仍有 30 天缓存，**同名覆盖**老访客看不到；本次是新文件名 `.webp`，不受影响。以后更新图片请换名。
- **性能优化 P1 + 导航时延修复（同批，已本地验证）**：
  1. **去掉 4 个冗余 API**：`PostStatBadges` / `ViewCountBadge` / `PostActionsFloat` 不再在挂载后重复拉 `view`/`like`/`favorite`（SSR 的 `initial*` 就是最新值，页面本身是动态渲染），只保留事件同步；文章页网络请求里 `/api/` 从 6 个降到 2 个（`bookmarks` + `view` POST）。
  2. **书签查询合并**：新增 `lib/bookmark-query.ts`（in-flight 去重 + 15s 短缓存），`BookmarkButton` 与 `ReadingResume` 共用一次 `/api/bookmarks?type=&slug=`；保存/删除后必须 `invalidateBookmarkState` / `invalidateAllBookmarkStates`（已接）。
  3. **字体清理**：`globals.css` 里的 `--font-inter` / `--font-noto-sans-sc` / `--font-jetbrains-mono` **从未定义**，整条 `font-family` 无效 → 全站一直在用系统字体（实测 `document.fonts` 加载 0 个）。已删除 12 份 `@fontsource`/`@chinese-fonts` CSS 与 5 个依赖，`--font-*` 改成显式系统栈。**以后要接自定义字体必须用 `next/font/local` 注入变量**，并先估算 CJK 体积。
  4. **KaTeX CSS 移到文章/文库详情页**（不再全站加载）。
  5. **`app/loading.tsx`**：全局骨架（纯 CSS，无 JS），点击后**立刻**有反馈——实测人为把 RSC 延迟 1.2s，骨架仍在 **16ms** 出现、URL 同时切换。
  6. **转场退场 0.3s → 0.12s**（`AnimatePresence mode="wait"` 会等退场结束才挂新页）。
  7. **`experimental.staleTimes = { dynamic: 30, static: 180 }`**：30 秒内来回切换不再发 RSC（实测 30s 内二次进入 `/blog`：RSC 请求 **0**、URL 17ms）。
  - 实测：文章页 CSS 从 6 个文件（约 147KB 传输）降到 **2 个 / 27KB**；全站字体请求 0。
  - 仍待办（效益低/风险高，暂不做）：首页双主题同帧渲染（HTML 196KB→~100KB）、文章页去 `auth()/headers()` 恢复 ISR、非封面正文图批量转 webp。
- **线上部署（2026-10-28，P0 + P1 一起，`BUILD_ID: NfHWL3ro2y0UcriV2K-k5`）**：37 文件 tar+scp（含 8 个 `.webp`）→ 覆盖前用 `git hash-object` 逐个核对，只有 `globals.css` / `next.config.ts` / `lib/config.ts` 不在历史里，下载后 diff 确认差异**只有本次改动**才覆盖 → 服务器 `pnpm install --frozen-lockfile`（删掉 5 个字体依赖）→ **在服务器跑 `pnpm tsx scripts/optimize-covers.ts --write`**（服务器内容更新，多出 4 张封面：`mujwuga2` 286→78KB、`muvmdhll` 417→41KB、`mv6ixujn` 414→37KB、`mvcio9h7` 44→14KB，合计 3143.8→524.9KB）→ build（0）→ `pm2 restart`。
  - **公网复测**：首页冷启动 **4.65 MB → 1.01 MB**、文章页 **2.71 MB → 0.29 MB**（同上下文二次测量）；点击导航 **1317/2387ms → 18–19ms**（两次）；16 张图 0 破图、11 张封面全 `.webp`、控制台 0 错误、无 4xx；`/images/avatar.webp` 11030B、`/icon.png` 2087B；错误日志 mtime 早于重启（无新增错误，日志里的 `Server Reference ID` 仍是扫描器噪声）。
  - ⚠️ 服务器上由脚本生成的 4 张 `.webp` **不在本地仓库**（内容以服务器为准）；下次全新部署要记得重跑 `optimize-covers.ts`，否则 `image-variants` 找不到变体会回落到原 PNG（不会 404，只是变大）。
- **字体决策（2026-10-28 追加，`BUILD_ID: GBuRwMUDVjNSIkqYIJSrC`）**：修复死字体变量后，`font-mono` 的 UI 标签从“浏览器默认比例字体”意外变成了 Consolas（用户发现“部分字体变了”）。按用户选择采用方案 A：
  - `--font-mono` 改回系统栈（= 修改前的实际观感，UI 标签不变）
  - 新增 `--font-code`（在 `@theme inline` 里，生成 `font-code` 工具类）供 `components/blog/code-block.tsx` 的 `<pre>` 和 `components/mdx-components.tsx` 的行内 `<code>` 使用 → **只有代码是真等宽**
  - 实测：`.font-mono` 计算值为系统栈、`pre`/`pre code` 为 `ui-monospace…Consolas`，控制台 0 错误
- **运维修复：nginx 日志轮转后不重开日志**（服务器侧，无代码变更）：`/etc/logrotate.d/nginx` 的 postrotate 用 `invoke-rc.d nginx rotate`，该命令在本机返回 **exit 1**（init 脚本失败）→ 每天 00:00 轮转后 nginx 仍写旧 inode，`access.log` 恒为 0 字节、GoAccess 当天报告为空（只在 `access.log.1` 里能看到流量）。
  - 修复：postrotate 改为 `systemctl reload nginx >/dev/null 2>&1 || kill -USR1 "$(cat /run/nginx.pid)" 2>/dev/null`（配置备份 `/root/nginx-logrotate.bak-20261028-222630`）。
  - 手动 `kill -USR1 $(cat /run/nginx.pid)` 后验证新请求正常写入 `access.log`；并把当天历史 `grep '28/Oct/2026' access.log.1 >> access.log`（6921 行）回填、重跑 GoAccess（报告 877KB）。
  - **不要再把 postrotate 改回 `invoke-rc.d nginx rotate`**（这台机器上不可用）；`systemctl reload nginx` 已实测可用且是 graceful reload，不中断服务。

## 当前状态（2026-10-18）

- **首页「最后更新」改为取动态/博客/文库三者最新**（提交 `24c81a5`，已部署）——原先只看 `updates[0].date`（动态），刚发的文章/档案不会推动这个时间。现新增 `lib/last-update.ts` 的 `getLatestContentDate({ posts, docs, updates })`：取动态 `date`、博客 `date/updatedAt`、文库 `date/updatedAt` 的**最大值**；`app/page.tsx` 里算好并格式化成字符串，以 `lastUpdate` 传给 `DataStrip` / `StatsWidget`（**别把 docs 数组塞进客户端组件**，会白白撑大 RSC payload）。线上实测两套主题（探索 DataStrip / 经典 StatsWidget）显示同一时间。
- **缓存/时效性审计（2026-10-18，结论重要）**：本项目**所有页面都是运行时渲染**（`next build` 表里全是 `ƒ`），根因是根布局里的 `Shell` 是 async server component，内部 `getUnreadCount()` 会 `await auth()` 读 cookies（`getDanmakuList()` 只是查库、不触发动态），**每个页面**都因此变成动态渲染。由此：
  - **页面上写 `export const revalidate = N` 实际不生效**（`/blog`、`/docs`、`/digest` 的 60/300 都是历史遗留，留着无害；首页那次补的 60 已删掉）。实测：同一个最简页面，不加配置 → `ƒ` 且不进 `prerender-manifest.json`；加 `dynamic = "force-static"` → `○` 并产出 HTML。→ **要"新鲜"就保持动态，只有 `force-static` 才会把内容烤死在构建里**，别再用 revalidate 兜底。
  - 全站唯一带静态缓存的路由是 `/digest/feed.xml`（`revalidate = 300` → ISR + `Cache-Control: max-age=300`），日报每天两更，5 分钟滞后可接受。
  - 其它缓存层：`lib/digest.ts` fetch `revalidate: 300`；`/api/github/repos` fetch 600s + `max-age=600`；`/api/views`、天气接口 `no-store`；音乐列表每请求扫盘（不缓存）。
  - **真正会让访客看到旧内容的两处**：① nginx `/uploads/ /music/ /environment/` 是 `Cache-Control: public, max-age=2592000`（**30 天**）——**同名替换图片/音频后，老访客一个月内都看不到新的**（文库图现在是固定名如 `co-hierarchy.svg`）；更新这类资源要**换新文件名**（带 hash/版本号），或调小该 location 的 max-age。② `public/` 根下新增文件必须 `pm2 restart infblog` 才生效（旧坑）。
- **修复：博客 RSS 不含后台新发的文章**（提交 `0cf9df0`，已部署）——根因 `app/feed.xml/route.ts` 用了 `dynamic = "force-static"`，feed 在**构建时固化**，而文章是运行时通过后台写入 `content/posts` 的 → 新文章在列表页/详情页立即可见（那两处本来就是动态渲染），feed 里却永远没有。改为 **`force-dynamic`**（每次请求读十几篇 mdx 重建 XML，成本可忽略）+ `Cache-Control` 3600s→**60s**。本地做了动态性实证（临时加文件→立即出现→删除→立即消失）；线上复验 items 12→**13**、新文章在 feed 中、公网 200。
- **动图格式结论（给后续 session）**：优先**动画 WebP**（`scripts/cache-external-images.ts` 的 `sharp(..., { animated: true }).webp()` 已能把 GIF 转成动画 WebP，体积约为 GIF 的 25%~50%）；大动效（演示录屏）用 **MP4/WebM + `<video autoplay loop muted playsinline>`**；GIF 仅在必须兼容老客户端时用。正文图片已有 `loading="lazy"`。

## 当前状态（2026-10-14）

- 最新改动（**其他 session 的近期批次，均已部署服务器并线上验证**；细节见「领域要点」）：
  1. **「开往」友链接力入口**（2026-10-13，提交 `87712c0`，`BUILD_ID: l-5iJPDKxKIO5aQq3NgR-`）：侧栏社交按钮组新增整行「开往下一站 Travelling」按钮 → `https://www.travellings.cn/go.html`，为申请加入 Travellings 做准备。只改 `components/layout/sidebar.tsx` 一个文件；线上验收文案/`target`/`rel` 正确、221×36、控制台 0 错误。**申请规则与移动端可达性观察见「领域要点 → Travellings」。**
  2. **BlogsClub 站点所有权认证**（2026-10-14，提交 `56e6b3b`）：`public/840310795b51404ab0ef6b6dcd2cd566.txt`。踩到的坑：**`public/` 新文件在本项目不会即时生效**，必须 `pm2 restart infblog`（Next 在进程启动时固定 public 清单）——详见「领域要点」。
  3. **HSTS 上线**（2026-10-10）：nginx 4 处 `Strict-Transport-Security`（443 server 级 + `/uploads/ /music/ /environment/` 三个 alias location），原因与"为什么必须 4 处"见「领域要点」。
- **历史遗留项已解决**：服务器日志里的 `ReferenceError: 网络号 is not defined` —— 根因是 `content/docs/计算机网络期末总复习.mdx` 正文的**裸花括号** `{网络号, 主机号}`（MDX 当 JS 表达式求值）。处理：① 该档案随后被 Kimi 会话大幅扩充（新增「资料整理自」出处段 + internet/Internet 辨析、BER、PON、代理服务器等内容），我把**服务器版（权威）**拉回本地只做修复——花括号改 **HTML 实体** `&#123; … &#125;`、修掉出处段第 4 条链接尾部多余的 `"`；② 提交 `8659a38`，本地/服务器 sha256 一致、公网 200；③ 同时新增 `lib/mdx-normalize.ts`（渲染前归一化尖括号链接与裸 `<br>`，已接入文章页与文库页，见「铁律 5」）。**注意花括号无法自动归一化**（文章里合法的 JSX `style={{…}}` 也用花括号）→ 写文规则：正文里描述性的 `{}` 要用行内代码包起来，或写成 HTML 实体。

## 当前状态（2026-10-07）

- **最新改动（已部署服务器 2026-10-10，`BUILD_ID: 8BkbZ1g60QqRtG6ySUKDr`，线上验收全绿）**：跨标签主题污染根治 + /guestbook hydration 修复。
  1. **中键点导航链接导致主题被切换（用户报告，查了两轮才找到真因）**：上一轮我只堵了 `infblog-ui` 的写入，现象仍在——真凶是**共享的 `theme` 键**。完整链条：导航 href 不带参数 → 中键在新标签打开 → 新标签的预绘制脚本为"探索强制深色"写 `theme=dark` → next-themes 监听 storage → 广播到所有标签 → **原标签 class 在 dark/light 间抖动 25 次**甚至停在深色。两个放大器：`ExploreDarkSync` 把 `setTheme` 放进了 effect 依赖（next-themes 的 setTheme 是依赖 theme 的 useCallback → 每 ~50ms 一次自激循环），以及它用 MutationObserver 无差别监听 class。→ 改用 next-themes 原生 **`forcedTheme`**（只内存覆盖、不落盘），预绘制脚本**完全不写 theme**，删除 `explore-dark-sync.tsx`。实测：中键后原标签 class 变化 **0 次**、theme 保持 light；探索显示深色、切回经典还原、偏好不被污染。
  2. **/guestbook 的 hydration 失败 + `<script>` 告警（用户截图报告）**：根因是 `guestbook-form.tsx` 用 `typeof document !== "undefined"` 决定是否渲染 portal（服务端 false / 客户端 true 的分支），实测纯 SSR HTML 里确实没有该 div。改用 `useEffect` 置位的 `mounted` 状态；`<script>` 告警是它的**连带现象**（树在客户端重新生成时又渲染了一遍 layout 的预绘制脚本），修好 1 后一并消失（实测错误数 0）。两个问题的引入提交都不是近期改动（`2da192d` / `a38e378`），是排查时才暴露的既有问题。
  - **本轮最大教训（已写进「领域要点」）**：① 共享 localStorage 键（`theme`）绝不能在导航/加载时写；② 绝不要用 `typeof document/window` 分支决定渲染 DOM，要用 mounted 状态；③ **行为与源码不符时先核对产物里跑的是哪份代码**——我连续几轮都在跑未重新编译的旧代码却不自知。
  - 验收：typecheck ✓ / build ✓；CDP 综合验证六项全过——探索显示深色、偏好不被污染、切回经典还原浅色、中键点导航链接原标签 class 变化 **0 次**且自身零写入、`/guestbook` 控制台错误 **0** 且底部输入栏与 textarea 正常渲染。
  - 注：本轮之前那一大段书签相关改动（提示生命周期、书签按钮选项框、悬停不消失/不上移、`--width: 430px`）见提交 `e185057` 与 `2581bfd`，其两次线上部署（`3e4fdec` / `Esh4zL8HIW8B77FG1tF6z`）与踩坑（部署清单漏调用方导致 `TS2739`、服务器 grep 多目录写法失效、blob 溯源脚本自身的语法 bug）都归档在「领域要点」的 sonner 小节与本文件历史里。
  - 坑（E2E 方法论）：判元素可见性要用 `offsetParent !== null`，**不能用 `getBoundingClientRect().width > 0`**（`/blog` 与首页把 `ui-classic-only` / `ui-explore-only` 两棵树同时渲染进 DOM，隐藏那棵的尺寸是 0）；`Page.navigate` 会重置模块状态，验证"客户端路由"必须用真实客户端跳转（`a.click()`）。
  - 坑：**别用模块级状态做"刚发生过某事"的抑制**（`msSinceBookmarkJump` 会跨文章泄漏）——改用纯函数位置判据。
  - 坑（选题）：测试文章要有足够高度（`hello-world` 只有 296px，`typescript-tutorial` 有 13721px）。
  - **线上部署（2026-10-10，提交 `ea967d7` + `c192c33` + `ca9abbe`）**：4 文件 tar+scp（`app/layout.tsx` + `app/guestbook/guestbook-form.tsx` + `components/theme-provider.tsx` + `components/theme/ui-theme-transition.tsx`）+ **服务器删除 `components/theme/explore-dark-sync.tsx`**（备份 `/tmp/explore-dark-sync.tsx.removed`）。覆盖前用 `git hash-object` 逐个核对：服务器上 5 个文件全部等于 main 历史版本（`layout.tsx`=`e185057` 的 `1703c3e7`、其余 3 个长期未变、待删文件 `c0c6aec4`）✓ 无未知改动。sha256 落地核对与本地逐一一致 → `rm -rf .next` 全量重建（`BUILD_ID: 8BkbZ1g60QqRtG6ySUKDr`、`BUILD_EXIT=0`）→ `pm2 restart infblog`。
    - **线上验收（CDP 真机跑公网站点，全绿）**：**中键点「留言墙」后原标签 class 变化 0 次、`theme` 保持 light、自身对共享键零写入**（这正是用户报的 bug）；探索显示深色且 `theme` 不被污染；刷新探索页仍深色；切回经典还原浅色；`/guestbook` 控制台错误 **0** 且底部输入栏正常渲染。本地 5 条 + 公网 3 条路由全 200；错误日志增量 **0**（60→60）；产物中 `setItem("theme","dark")` 命中 0、`explore-dark-sync` 命中 0、`forcedTheme` 命中 4 个文件。
    - **本机到 GitHub 的 push 也失败了**（`schannel: failed to receive handshake, SSL/TLS connection failed`）——与服务器 git pull 不通同源，属网络问题；部署走 tar+scp 不受影响，但**本地提交尚未同步到 origin，需网络恢复后补 push**。
    - 坑：核对脚本里 `grep -rl X | head -1 >/dev/null && grep -rl Y | head -3` 这种写法**会假报 BAD**（前段有输出时 `head` 返回 0，与 `&&` 组合即触发分支）。判断"产物是否残留某符号"要单独跑一次 grep 并把命中数打出来（`grep -rl Y .next | wc -l`），别把多个 grep 塞进一个条件表达式。

  - **线上部署（2026-10-07，提交 `e58d10b` + `df3d7c2` + `3e4fdec`）**：`lib/bookmark-scroll.ts`（新文件）+ `reading-resume.tsx` + `bookmark-button.tsx` + `app/globals.css` + **两个详情页** tar+scp → sha256 逐一与本地一致 → `rm -rf .next` 全量重建（`BUILD_ID` 更新）→ `pm2 restart infblog`；本地 8 条 + 公网 3 条路由全 200，中文 slug 详情页 200，重启后**无新增错误日志**（用"记录行数 → 打一轮页面 → 再比对行数"的方法证明，之前那几条 `Server Reference ID` 报错是历史残留，日志 mtime 早于构建时间）；构建产物确认含新逻辑（客户端 chunk 2 个、服务端 2 个）。
    - **线上真机 E2E**（临时用户在服务器库建、跑完删除）：登录 `→ /`、续读提示文案 `上次读到「第三章」· 读到 60% · 要跳回上次的位置吗？`、选项框三项齐全、**菜单跳转 0.25→0.6**、提示自带跳转 `→ 0.6`、**打开菜单时 `bodyOverflow`/`bodyMarginRight`/`clientWidth` 全无变化**、跳转后不再重复提示。生产库书签数测试前后都是 4（用户自己的）。
    - **本次最大的坑（务必记住）**：**部署清单只写了"我改过的组件"，漏了因接口变更而必须同步的调用方**——`ReadingResume` 新增必填 prop 后，`app/blog/[slug]/page.tsx` 与 `app/docs/[slug]/page.tsx` 也必须一起部署；漏掉导致服务器构建直接 `TS2739: Type '{}' is missing the following properties from type 'ReadingResumeProps'` 而失败（好在旧构建仍在跑，站点没断）。→ **改组件 props/签名时，先把所有调用点找出来（`grep` 组件名）并纳入部署清单**；服务器构建失败不影响线上运行（`.next` 里还是旧构建），但要立刻补齐文件重建。
    - 另：`grep -rl 'pattern' dir1 dir2` 在服务器上**多目录参数形式没生效**（先报命中 0，改用 `find ... -exec`/逐文件 grep 才正确）——产物核对要用逐文件方式，别被假 0 命中误导。
  - **线上部署（2026-10-07 第二轮，提交 `2581bfd` + `e185057`）**：`app/layout.tsx` + `app/globals.css` + `reading-resume.tsx` + 新增 `bookmark-prompt.tsx` 共 4 文件 tar+scp → sha256 逐一一致 → `rm -rf .next` 全量重建（`BUILD_ID: Esh4zL8HIW8B77FG1tF6z`）→ `pm2 restart`；本地 10 条 + 公网 3 条路由全 200，**无新增错误**（错误行数 85→85），产物逐文件 grep 命中 2 个文件。
    - **线上真机 E2E**（临时用户建在服务器库、跑完删除，生产库书签数 5→4 复原）：`liW=430` / 描述 **1 行** / 进度条 2px 动画 10s；**hover 前后条到卡片底缘恒为 1px**、卡片高度 74→74、衔接桥背景透明；**鼠标一直压着 6.2s 后消失**（= 出现满 10s）；点「跳转到书签位置」→ pct **0.6**、提示消失、注入的 `<style>` **零残留**；点「取消」→ 提示消失且滚动位置不变。
    - 核对插曲：`globals.css` 在服务器上与我部署时不一致，**查明是 `e58d10b` 的历史版本**（blob `3cbfa82`，与本地 HEAD 的差异**只有本次新增的书签提示样式**），确认无用户手改后才覆盖。→ 又一次印证：**blob 对不上时先查"它到底是哪个历史版本、差异是什么"，别急着判为未知版本**；我的 blob 溯源脚本本身也有 bug（PowerShell 里 `${($p[1])}` 是无效语法，会把所有 blob 打印成同一个值，得出"不在 main 历史"的假结论）——**溯源要用 `git rev-parse "<commit>:<path>"` 逐提交比对，并留意命令本身是否报错**。
- 运维（**服务器侧，无代码变更**）：
  1. **用户报告"点按钮很久才响应"的排查结论**：应用本身不慢——localhost 直连 `/` 101ms、`/blog` 94ms、`/docs` **44ms**，静态资源 1–3ms；经 nginx 走公网却是 1.0–1.5s。根因两条：**(a) nginx 只压缩 HTML，JS/CSS 完全不压缩**（全站 2.6MB JS + 491KB CSS 走明文，每次访问多传约 2.2MB）；**(b) 页面本身胖 + 链路 RTT 高**（首页 HTML 662KB，其中**内联 script 359KB 占 68.9%**（RSC flight 数据）、class 属性 84KB；且首页同时渲染了两套主题树 `ui-classic-only` + `ui-explore-only`）。换页 TTFB 实测 0.31–1.12s（服务器累计 TCP 重传 99 万次）。→ 体积的根因（双主题同帧渲染 + 内联 RSC 数据）属架构级改动，**尚未处理**。
  2. **已做：给 nginx 开 gzip_types**（见上「服务器 Runbook」）。实测 JS -71.7%、CSS -83.4%、`/docs` 264KB→81KB、`/` 678KB→173KB。改前备份 `/root/nginx.conf.bak-20261007-172910`，`nginx -t` 通过后才 reload。
  3. **已做：关停 bizbot 全家桶**（用户要求）。`bizbot-agent.service`（root 常驻）与 `bizbot-updater.service`（**具备按验签清单替换宿主机任意文件的能力**）已 `stop` + `disable`；4 个容器（bizbot / bizbot-nginx / bizbot-mysql / bizbot-embedding）已 `stop`（**Exited，数据与镜像均保留**）；`/mnt/bizbot/docker-compose` 已移到备份目录防止误启动。备份与恢复步骤在 `/root/bizbot-shutdown-20261007-172742/`（含 `RESTORE.md`、compose 文件、两个 unit 文件、containers-inspect.json）。**注意 `bizbot-embedding` 在独立 compose 文件里，`docker compose stop` 不会停它，需单独 `docker stop`。** 关停后 swap 占用 1.54GB → 0.87GB。
  4. **已做：停用宝塔面板遗留 MySQL**（用户要求）。先排查确认安全：`3306` **无任何已建立连接**、`bt.service` 与 `php-fpm-82` 均 `inactive`、只有 `mysqld_safe`/`mysqld` 自身在跑 → `systemctl stop + disable mysqld.service`，清理残留进程，**数据 `/www/server/data`（216MB）原样保留**。结果：`is-active: inactive`、`is-enabled: disabled`、3306 释放、rc*.d 启动软链移除（只留 K01 关机链）、**swap 769MB → 607MB**，博客各路由仍 200。恢复：`systemctl enable --now mysqld.service`。另有 netdata(~160MB)、YDService/barad_agent（腾讯云镜等代理）、pure-ftpd(21)、dockerd/containerd（容器已空）等属于系统/面板的进程仍在。
- 最新改动（**已推送 GitHub `8f4322f` 并部署服务器 2026-10-07，服务端验证通过**）：文库档案阅读量（复用文章的统计体系）——
  1. **schema 变更**：`PostStats` 加 `type String @default("post")`，唯一键 `slug @unique` → **`@@unique([type, slug])`**；迁移 `20261007070046_add_stats_type`（Prisma 生成的 RedefineTables + `INSERT...SELECT` 回填，**不动历史计数**）。本地实测：10 行历史数据全保留、浏览总量 43 不变、`type` 全为 `post`；复合唯一键探针验证同名 post/doc 可共存、重复 doc 被拒。
  2. `lib/post-stats.ts`：`trackPostView/getPostStats/getPostStatsMap` 增加 `type: StatsType = "post"` 参数（文章侧调用点零改动）；`likePost/toggleFavorite` 里的 6 处 `where: { slug }` 改为 `where: { type_slug: { type: "post", slug } }`（删掉 `slug @unique` 后必须改，否则 TS 报 `PostStatsWhereUniqueInput` 不可赋值）。
  3. 新增 `app/api/docs/[slug]/view/route.ts`（GET/POST），限流键带 `doc:` 前缀；文章侧同步加 `post:` 前缀——**两者限流预算分开**，避免同一 IP 刚看完文章再看档案被误吞。
  4. 客户端：`PostViewTracker`/`PostStatBadges` 加 `type`；**抽出新组件 `ViewCountBadge`**（只显示 👁 总/月，档案没有点赞收藏）；sessionStorage 去重键从 `post-viewed:${slug}` 改为 **`viewed:${type}:${slug}`**（原文案存在同名 slug 互相抑制计数的隐患）。
  5. 接入：`/docs/[slug]` 头部徽标 + tracker、`/docs` 列表卡片阅读量、`/admin/docs` 列表阅读量。
  - 验收：typecheck ✓ / build ✓（`/api/docs/[slug]/view` 已注册）；Chrome CDP 真机 E2E（夹具档案 `__e2e_阅读量测试__`，**中文 slug**）——首访 `0→1`、**同会话连刷 2 次仍为 1**（sessionStorage 去重生效）、清 sessionStorage 后过 10s 窗口再访 `1→2`、徽标无 ❤/🔖、`/docs` 列表数字正确；`/docs` 与中文 slug 详情页均 200。夹具与统计行已清理。
  - **线上部署（2026-10-07，提交 `ed8cc78` 功能 + `cc24171` 图标）**：11 文件 tar+scp（**零 content 文件**，遵守单向内容规则；服务器上已有的 `计算机网络期末总复习.mdx` 未被触碰）→ 覆盖前用 blob 遍历确认 8 个待覆盖文件全部来自 main 历史 ✓；**先手动备份** `data/blog.db` 到 `/root/backup-manual-20261007-162246-docstats.db`，再 `prisma migrate deploy` + `generate`；服务器 `next build` ✓、`pm2 restart` ✓（重启后无新错误日志）。
    - **迁移前后对比（线上真实数据，零损失）**：行数 12→12、浏览总量 **189→189**、点赞 **21→21**、收藏 **10→10**、`type` 列已加且历史行全为 `post`。
    - **服务端确定性验证**：`GET /api/docs/java面试八股/view` → `0`（只读不计数）；`POST` → **`1`**；10s 窗口内再 `POST` → **HTTP 202 且计数保持 1**（限流生效）；库内出现 `type=doc` 行；文章侧 `/api/posts/hello-world/view` 正常 +1、post 行总数与浏览总量不变。
    - 坑：部署时 `pnpm exec next build` 的输出没被我的后台任务捕获（进程正常结束、`BUILD_ID` 已更新），**判断构建成败要看 `.next/BUILD_ID` 时间戳而不是只看捕获到的输出**。
  - **教训（无头浏览器诊断不可信）**：本次为验证客户端 tracker，我连续写了 8 个 CDP 诊断脚本，得到"脚本 0 响应 / bodyText=0 / 未水合"等**全是假象**的结论——真相是无头环境里页面长时间停在 `readyState=loading`，**探针读得太早**；对照实验（已知正常的文章详情页）同样"没有发出任何 /api 请求"，才证明是**探针问题而非站点问题**。→ 以后验证客户端行为：**先用一个已知正常的页面做对照**，并且**以服务端数据（DB/接口）为最终判据**，不要采信无头环境的时序观测。
  - **待用户确认的遗留项**：服务器错误日志里有 `ReferenceError: 网络号 is not defined`（digest 1839713524）——来源是 `content/docs/计算机网络期末总复习.mdx:261` 的裸花括号表达式 `` `IP 地址 = {网络号, 主机号}` ``（MDX 会把它当 JS 求值）。该文件属服务器侧内容，**按单向规则我没有改动它**，已提醒用户转义。→ **已于 2026-10-14 修复**（拉回服务器权威版并改用 HTML 实体转义花括号，详见上一条「当前状态（2026-10-14）」）。

## 当前状态（2026-10-06）

- 最新改动（**已推送 GitHub `0a3eb16` 并部署服务器 2026-10-06，线上验证通过**）：日期时间展示精确到分钟 + 整站统一——
  1. 新增 `lib/format-date.ts`：固定 `Asia/Shanghai`、显式 options、输出恒定 `2026-08-18 18:18`（en-CA 的逗号手工去掉）。**替换掉全站 20+ 处 `toLocaleDateString`/`toLocaleString` 时间显示**（`PostDates`、`app/page.tsx` FEATURED、`app/blog/[slug]` 元信息条+sr-only、首页时间线与 stats/data widget、`/updates`、`/docs`、留言卡、资源卡、文库与资源管理页、`/admin/{posts,docs,updates,users,danmaku,resources}`、`/messages`、资源评论、快报、收藏弹层）。
  2. `shouldShowUpdatedAt`：**同一分钟**或**更新早于发布**（文件 mtime 回退造成的脏数据）时不显示"更新"；`hasTimePart`：`date: '2026-08-27'` 这类只有日期的内容只显示到日，不再显示无意义的 `08:00`。
  3. 根因修复：`lib/mdx.ts` / `lib/docs.ts` 的 `data.updatedAt ?? 文件 mtime` 改为**只在 mtime 比发布时间晚 1 小时以上才采纳**——否则每次部署 scp 刷新 mtime 都会让文章凭空多出更新时间（`spring-学习笔记02` 曾出现"更新早于发布 647ms"）。
  4. 内容补全（用户选定）：`formula-test.mdx`（`2026-08-29T08:52:58.000Z`）、`java面试八股.mdx`（`2026-09-23T20:39:42+08:00`）补上时间；`typescript-tutorial.mdx` 的 `date` 是原文（CSDN）发布日期 2025-04-27，时间取 **12:00（占位，需用户确认）**。这三个文件同时补写显式 `updatedAt`（取编辑前的真实 mtime），抵消"改 frontmatter 刷新 mtime"带来的假更新时间。
  - 验收：typecheck ✓ / build ✓（52/52）；真实页面（Chrome CDP）抓取验证——`/blog` 10 篇卡片、详情页元信息条（`2026-08-18 18:18 更新于 2026-08-24 20:20`）、首页、`/updates` 全部输出 `YYYY-MM-DD HH:mm`；`spring-学习笔记02`/`tarjan` 的假"更新"已消失；毫秒级差异被抑制。
  - 坑：`DateTimeFormat("en-CA")` 的官方输出是 `2026-08-18, 18:18`（**带逗号**），需 `.replace(",", "")`；`toLocaleDateString` 依赖运行环境 locale，做 UI 输出会有 SSR/CSR 不一致（水合报错）风险，故全部改用显式 options。
  - **线上部署（2026-10-06）**：代码 25 文件走 tar+scp（`deploy-datefmt.tar.gz`），3 个内容文件**单独 scp**（规避 Windows tar 处理中文文件名的隐患）→ 解压后 sha256 逐一比对与本地一致、`lib/format-date.ts` 确认落地(4723B)、20 个文件引用它；服务器 `next build` ✓、`pm2 restart` ✓（重启后无新错误日志）；本地 9 条 + 公网 5 条路由全 200；`/blog` HTML 抽查时间串全为 `YYYY-MM-DD HH:mm` 且**无逗号残留**；构建产物命中 `Asia/Shanghai` 36 处。
  - **内容对齐决策（本次）**：服务器独有的「大肥鱼之躯…DeepSeekHarness」（10-06 03:32）与「各位中秋国庆快乐」动态**未受影响**（未部署 content 目录整体，仅 scp 3 个指定文件）；`formula-test.mdx` **故意不部署**（服务器上本无此文件，它是我调试用的测试文章，不该推上线）；`java面试八股.mdx` 的 `updatedAt` 按服务器真实值改为 `2026-09-28T20:57:20+08:00`（本地原写 09-25 会把线上更新时间倒退 3 天）。→ **教训：内容文件改动部署前必须先与服务器逐个比对 frontmatter**。
  - 内容现状：服务器 `content/posts` 11 篇（含本地没有的「大肥鱼」）、`updates` 16 份（含本地没有的「中秋国庆快乐」）；本地仍有 `formula-test.mdx`（未上线）与「大肥鱼」缺失——**两个方向都还没完全对齐，待用户决定是否从服务器拉回**。
- 此前（**已推送 GitHub `c599370` 并部署服务器 2026-10-06，线上验证通过**）：博客/文库简介支持内联 Markdown——
  1. 新增 `lib/mdx-inline.ts` + `components/ui/mdx-inline.tsx`：单遍扫描解析（优先级 行内代码 > 链接/图片 > 粗体 > 斜体 > 删除线），渲染成 React 元素而非 HTML 字符串 → 坏语法按字面显示、无 XSS 面；**未用 `react-markdown`**（它会给资源页塞 110KB/305KB 客户端 chunk），本组件是纯函数、服务端与客户端通吃。
  2. 接入 7 处：`app/page.tsx`（FEATURED + 经典列表）、`app/blog/page.tsx`（探索 + 经典）、`app/blog/[slug]/page.tsx`、`app/docs/page.tsx`、`app/docs/[slug]/page.tsx`；两个详情页的 `generateMetadata` 与 `app/feed.xml/route.ts` 改用 `stripMarkdown()` 降级纯文本。
  3. `components/admin/mdx-editor.tsx` 的「描述」输入框加语法提示 + 实时预览（命中标记时标注「已识别 Markdown 标记」）。简介 zod 上限保持 500 字不变。
  4. `.gitignore` 的 `.vscode/*.local` 改为 `.vscode/`（VS Code 的 Comment Translate 扩展会自动写 `.vscode/settings.json`，属编辑器本地配置不该入库）。
  - 验收：`lib/mdx-inline.ts` **24 项断言全过**（含未闭合标记按字面、`javascript:`/`data:` 协议拦截、原始 HTML 剥除、真实语料回归）；Chrome 截图确认粗体/代码/删除线/链接/换行/坏语法/XSS 样例渲染正确；typecheck ✓ / build ✓（52/52，删 `.next` 全量重建亦过）。
  - **线上部署**：11 文件 tar+scp（本次首次把 `.gitignore` 纳入部署清单）→ 解压后逐个 sha256 与本地一致、**新文件 `lib/mdx-inline.ts` / `components/ui/mdx-inline.tsx` 确认落地非空**、`grep` 确认 `stripMarkdown` 已接入 `feed.xml`；服务器 build ✓、`pm2 restart` ✓（重启后无新错误日志）；本地 10 条 + 公网 4 条路由全 200；构建产物命中 `stripMarkdown` 12 处、`已识别 Markdown 标记` 3 处；`/feed.xml` 抽查 5 条 `<description>` 均为纯文本、无标记残渣。
  - **部署前核对发现的坑**：服务器 `.gitignore` 与 `app/feed.xml/route.ts` 的 blob **不在 main 历史中**，一度看起来像"前向未知版本"。查明真相：`feed.xml` 等于本地 `dc92f41` 版本（它本来就不在上次部署的 12 文件清单里，本次的 `stripMarkdown` 是新增改动），`.gitignore` 是首次提交之前的遗留版本（服务器不需要它）。→ **核对时不能只比对"当前提交或上一次提交"，还要检查该文件是否本来就不在部署清单内**；`AGENTS.md` 则因每次部署都会被单独改写而天然对不上提交。
  - 坑：删掉临时预览路由后 `.next/types/validator.ts` 仍引用旧路径 → typecheck 报 `TS2307 Cannot find module '../../app/preview-desc/page.js'`，删 `.next` 重建即可（与 Turbopack 缓存损坏同类）。
  - 坑：commit message 里含**反引号**（`` ` ``）时，PowerShell here-string 会做转义解析并把消息拆坏（git 会把片段当 pathspec 报 `did not match any file(s)`）→ 用单引号 here-string `@'…'@` 并 `$msg | git commit -F -`。
  - **内容不同步（待用户处理）**：服务器 `content/posts` 有 11 篇，本地 10 篇——服务器多出「大肥鱼之躯：从结构与流程解读 DeepSeekHarness」（2026-10-06 03:05 在服务器侧创建）；另有 `content/updates/20261003100253-各位中秋国庆快乐.mdx` 也只在服务器。而本地那篇 `spring-学习笔记03…mdx` 的 `updatedAt` 改动（用户 2026-10-06 凌晨在本地后台编辑）**未提交、也未部署**，服务器上该文仍是 10-02 的旧版本。→ 内容以服务器为准，若要统一需从服务器拉回（注意 Windows bsdtar 解不了 Linux UTF-8 中文名 tar，须用 Python tarfile）。

## 当前状态（2026-10-05）

- 最新改动（**已推送 GitHub `dc92f41` 并部署服务器 2026-10-05，线上验证通过**）：提交入口限流 + 鉴权加固（`updateUserRole` 等自证身份）——
  0. **鉴权加固**：`updateUserRole` 原先函数内**无任何校验**，只靠 `/admin` 的 proxy 与 `/admin/users` 的 `notFound()` 保护"页面渲染"这条路——而 Server Action 编译后是可直接 POST 的入口，一旦 actionId 经 source map/日志/后续重构外泄就是一条请求提权。现改为函数内 `auth()` + `role === "OWNER"` + 角色枚举校验 + **禁止改自己** + 禁止改 OWNER 账号；`updateNickname`/`changePassword` 同批改为**只操作 `session.user.id`**，签名去掉客户端传入的 `userId`（组件 `bind` 已同步移除）。`user-role-form.tsx` 改为展示失败原因 + 成功后 `location.reload()`。
  1. `lib/rate-limit.ts` 新增 `createWaitLimiter`（免费额度 + 最小间隔 + 静默窗口自动清零，返回 `retryAfterMs`）、`createRateLimiter.retryAfterMs/clear`、`clientIpFromHeaders`、`describeRetryAfter`。
  2. 弹幕（`app/danmaku/actions.ts` + `components/danmaku/danmaku-form.tsx`）：**保持人人可发、不做角色校验**，仅防刷屏——前 3 条不限速，第 4 条起每条 ≥3 秒，5 分钟静默后从免费额度重新起算；输入框下方行内倒计时「发送过快，请 N 秒后再试」，冷却期间输入与按钮禁用，归零自动恢复（无需刷新）。
  3. 留言墙 `2 条免费 / 15s`、资源评论 `3 条免费 / 10s`（按钮显示 `Ns` 倒计时 + 行内提示）、注册 `3 次/10min`、登录 `6 次/1min`（成功即清零，防撞库/批量注册）。
  4. 坑：冷却结束必须让提示一起消失——初版在 `cooling=false` 时回落到 `state.error`，会留下已过期的「请 N 秒后再试」（E2E 抓出来的）；限流器是**进程内存态**，改代码触发热更新或重启进程即清零（E2E 连跑两次会互相污染，需换 UA 或重启）。
  - 验收：typecheck ✓ / build ✓；Chrome CDP 真机 E2E——弹幕 1-3 放行、第 4 条限速且倒计时归零后自动恢复（连发 5 条全程通过）、留言墙第 3 条起限速 15s、登录第 7 次被限（前 6 次为密码错误）、资源评论第 4 条限速 10s 且 10.5s 后按钮恢复；393px 抽屉内提示不破版（wrap 197px / input 157px、无横向溢出）；鉴权侧——访客访问 `/admin/users` 被 proxy 挡回 `/`，站长在 `/admin/users` 点「升为管理员」成功（`currentRole` 由 VISITOR→ADMIN，落库复核同值），服务端拒绝分支因非站长无任何可达调用面而无法从 E2E 触达（**这本身即是"action 仅在 OWNER 页面注册"的额外防线**）。测试数据与夹具已从本地库清除。
  - **线上部署（2026-10-05）**：12 文件 tar+scp（`deploy.tar.gz`，本地/服务器 sha256 三处抽查一致）→ 覆盖前用 `git hash-object` 逐个比对——6 个等于服务器 HEAD `0df8370`，另 6 个经 blob 遍历证明来自 main 历史上的提交（`871a7a3`/`52459ba`/`47df2fc`），确认为历史版本而非前向未知版本后才解压；无依赖/schema 变更，服务器 `next build` ✓、`pm2 restart infblog` ✓；localhost 8 条路由 + 公网 3 条均 200，`grep .next/static/chunks` 确认「发送过快/评论过于频繁/只有站长可以调整用户权限」已进构建产物。
  - **线上实测**：公网 Chrome CDP 连发弹幕，两轮各**恰好落库 3 条**、第 4 条被服务端拒绝（`danmaku` 表 count 复核：23/24/25 为第一轮，26/27/28 为第二轮），证明新构建的 Server Action 可用且限流在线上生效；线上测试弹幕 6 条已从生产库删除（现 15 条）。**坑**：探测限流不能靠"输入框被清空"判断（React 提交后无论成败都会重置非受控 input），且公网响应回程比本机慢，探针须轮询到「冷却中」再断言，否则会把"限流成功"误读成"未限流"；排查该问题时 `curl` 在 PowerShell 里被 `Invoke-WebRequest` 别名劫持，服务器侧脚本一律写成 `.sh` 文件 scp 过去执行。
- 此前（**已推送 GitHub 并部署服务器 2026-10-03 验证 200**）：用户文案调整（`c4e0809`）——关于页「关于我」重写（平台定位 + AIGC 占比声明）、竖排诗行「向月之暗面致意→向遥不可及致意」、外观设置主题/背景描述微调；typecheck 过，3 文件 tar+scp 部署，build ✓，localhost 与 /about 均 200。
- 此前：同日全量部署（`cb17b1b` → `c02d6fe` 响应式+探索主题全链，160 文件 tar+scp）。
  - 部署方式：服务器 git HEAD=`0df8370`（为本地祖先）→ `core.quotepath=false` diff 出 160 个代码文件 tar+scp（**排除 content/data/public/uploads 三项服务器资产**；git 中文路径引号坑已踩）；删除文件 `app/favicon.ico`、`components/weather/weather-bar.tsx` 服务器侧手删。
  - 服务器侧：`pnpm install --frozen-lockfile`（新依赖）、`prisma migrate deploy`（无待迁移）、build ✓、`pm2 restart infblog` ✓；localhost:3000/公网/探索主题参数/博客页均 200，页面已含 `v2-starfield-canvas`。
  - 坑：服务器工作区常有大量未提交修改（历次 tar 部署残留），部署前用 sha256 抽查关键文件确认其为历史提交版本而非前向未知版本，再覆盖。
- 此前：`47df2fc` 星野提亮、`dba0bad` 程序化星野、`986849a` 镜花水月转场、`45f5f95` hero 融解、`674b14f` 移动端修复、`cb17b1b` 响应式四层加固（均已随本次部署上线）。
  1. **硬伤修复**：RECENT_PROJECTS 项目名 `shrink-0`（不再被描述列挤没）；封面图统一 `components/ui/cover-image.tsx`（onError 整容器隐藏，不再撑出死白盒）；从服务器 scp 补齐缺失封面 `muqn60sd-*.webp`；EARTH_RADIO 标签移到播放器下方；MISSION_LOG 的 Scroll 提示内联到标题旁；FEATURED 标题改 `clamp(2rem,2.4vw+1rem,2.6rem)`。
  2. **顶栏天气实测避让**（替代比例阈值猜测）：天气条内嵌进 navbar 绝对居中，ResizeObserver 实测左右**内容**边沿（注意左右组是 flex-1 弹性盒，必须量子元素而非组盒），空间不足淡出（窄屏走抽屉）；`weather-bar.tsx` 已删，`useAspectRatio` 仅用于右侧折叠（wideLayout）与抽屉天气。
  3. **右下角悬浮件锚点契约** `components/layout/corner.ts`（CORNER.backToTop/float/write 三档 + CORNER_RIGHT），回到顶部/文章操作/文库书签/书写入口（从右上挪回右下角第三档，原设计意图）统一取用，新增悬浮件禁止散落坐标。
  4. **短高度紧凑档**：globals.css 末尾 `@media (max-height:780px) and (min-width:1024px)` 压缩 `.v2-band` 纵向节奏（信息带 py 2.25rem、标题降档、marquee 6rem）。
  - 验收：typecheck/build 过；真机矩阵截图 1280×800（天气收起无碰撞）/ 1920×1080（天气居中）/ 1366×768（紧凑档）/ 393 手机（封面正常）均通过。
- 最新线上部署 2026-09-29：名片卡入口 `/card`（`b862b3e` + 修复 `d356f24`，**反代后重定向必须相对 Location**）。——PCB 名片二维码直达路由：`counters` 表 `card-visits` 计数（通用 key/value 计数器，失败不阻塞）→ 307 跳主页 + 120s `from_card` cookie → 根布局 `CardWelcome` 弹窗「欢迎通过名片卡访问本站！」（弹出即清 cookie，刷新不再弹）。线上实测计数自增 ✓。
  - 坑：**反代后的重定向必须用相对 Location**（`Location: /`）——next start 跑在 nginx 后，`request.url` 是内部地址（http://localhost:3000），`new URL("/", request.url)` 会把线上用户重定向到 localhost。
- 上一轮改动（**已部署服务器 2026-09-27**）：定制 404 + 阅读书签系统（commits `75a2ab9`/`532e25b`）——
  1. **404**：`app/not-found.tsx`（站点风格 + 去向引导）；nginx 三个 alias（`/uploads/ /music/ /environment/`）加 `error_page 404 @app_404`（rewrite 到 Next `/404`，命名 location 里 `proxy_pass` 不能带 URI）。
  2. **书签**：`Bookmark` 模型（userId+type+slug 唯一）+ `/api/bookmarks`（GET/POST/DELETE）；浮栏按钮（博客/文库）记录 percent+最近章节锚点；底部 toast（独立 bottom Toaster，含「查看书签」动作经 `infblog:open-library` 事件开弹层）；用户菜单「书签&收藏」弹层双区；`ReadingResume` 按 `#bm-` 恢复（原生 hashchange 监听 + 懒加载漂移两次校正 + 2s 去重守卫防 StrictMode 双跑）。
  3. **坑**：`params.slug` 是 URL 编码态，中文 slug 直接用于 schema/统计会超限/错位——博客详情页统一改用解码后 `post.slug`；书签链接须原生 `<a>`（Next Link pushState 不触发 hashchange）。
  4. 服务器部署 schema 变更：`pnpm exec prisma migrate deploy && pnpm exec prisma generate`（migrate deploy 不生成 client）。
- 上一轮改动（**已部署服务器 2026-09-23**）：**文库模块上线**（commits `5858c29`/`a83aabe`）——
  1. **文库**：`content/docs/*.mdx`（数据层 `lib/docs.ts`，比 Post 多 `source`/`sourceUrl` 出处字段）；`/docs` 卡片列表（统计条 + Reveal 动效 + hover 上浮）；`/docs/[slug]` 详情（复用文章全套管线：KaTeX+Shiki+居中布局+右侧目录+来源链接）；导航「资源分享」和「留言墙」之间；搜索命令同步；管理后台「文库管理」。
  2. **站长 CRUD**：`/admin/docs`（列表/新建/编辑/删除，仅 OWNER，复用 MdxEditor + DocForm + removeDoc action）。
  3. **图片本地化**：`scripts/cache-external-images.ts`（外链图片 → sharp WebP q80 宽≤1600 → `public/uploads/docs/<url sha1 10位>.webp` → 原地改写 MDX；幂等/去重/动图支持；nginx `/uploads/` alias 直服）；首份档案「Java面试八股」48 图 4.63MB→1.67MB（省 81%）；`mdx-components` 正文图加 `loading="lazy"`。
  4. **首份档案**：Java面试八股（语雀密码文档爬取，Lake HTML→MDX 自写转换器；4.9 万字/203 标题/13 代码块/2 表格）。
  - 坑：语雀 Lake 内容在内容 API 的 `data.content`（`body_asl` 为空）；`<card name="codeblock|image|board">` 的 value 是 URL 编码 JSON；转换器需把文本节点 `{}`→HTML 实体、`<`→`&lt;`（防 MDX 解析炸），`<code>` 内嵌 span 需 `get_text()`。
- 上一轮改动（**已部署服务器 2026-09-23**）：首页 `// RECENT_PROJECTS` 改为展示 profile 三个 pin 项目（commit `ecd6856`）——`siteConfig.githubRepos` 改 **`owner/repo` 全名格式**（`nisconder/npm-safe`、`InfiniteScope/InfBlog`、`Soren-ABT/dsh-knowledge`，按序展示、单个失败即隐藏）；API 由"拉用户仓库再过滤"改为**逐个 `GET /repos/{owner}/{repo}`**（支持跨 owner），成功后写回 `data/github-repos-cache.json` 降级缓存。改 pin 项目只动 `lib/config.ts` 一行。
- 上一轮改动（**已部署服务器 2026-09-20**）：阅读与列表体验批改（commit `858de27`）——
  1. **文章页布局**：3 列网格（中列 48rem）文章**始终居中**（侧栏收起/展开都不变）；目录用**容器查询**（`@container` + `@min-[1150px]`）贴内容区右缘，可用宽度不足时自动隐藏；TOC 宽度 w-44。
  2. **粒子/光晕图层**下调为 `-z-10`（`particle-background.tsx`/`blob-background.tsx`），不再遮挡图片与文字。
  3. **博客 tag 筛选**：`components/blog/blog-tag-filter.tsx`（胶囊：全部+各标签计数，URL `?tag=`，切排序保留筛选）；`lib/post-sort.ts` 默认排序改 `publishedAt`（正序=新→旧）；探索卡片标签改胶囊样式。
  4. **卡片双日期**：`components/blog/post-dates.tsx`（📅发布在前、🔄更新在后；按「日期字符串」去重，避免 mtime 回退导致同日双显）。
  5. **搜索门控**：搜索弹层「管理后台」仅 OWNER/ADMIN 可见（`search-command.tsx` 用 useSession）。
  6. 首页 tag 链接（`/blog?tag=`）自此真实生效闭环。
  - 坑：Turbopack 缓存损坏（`Failed to mmap SST file`）时删 `.next/cache/turbopack` 重建即可。
- 上一轮改动（**已部署 2026-09-20**）：首页「最新文章」展示顺序改为**按发布时间从新到旧**（commit `6011573`）——`app/page.tsx` 新增 `displayPosts`（`[...posts].sort(date desc)`），仅首页展示数组（featured/latestPosts/classicPosts）使用，widgets/标签统计仍用原序；`/blog` 列表默认仍是更新时间排序（有排序控件可切）。
- 上一轮改动（**已部署服务器 2026-09-20，pm2 online，公网验证通过**）：阅读体验三项（commits `c723043`/`b6ed94f`/`17b4f9d`/`cefd24f`）——
  1. **代码高亮**：rehype-pretty-code（Shiki，双主题 github-light/dark 跟随站点明暗）；`components/blog/code-block.tsx`（语言徽标 + 一键复制，复制读 DOM 不重复携带源码）；样式在 globals.css（行号 `showLineNumbers`/行高亮 `{3-5}`/标题 `title=` 备好）；**`rehypeStyleObject` 必须排在 rehypePlugins 最后**（转换 Shiki 内联 style 为 JSX 对象）；围栏不写语言 = plaintext 无配色（如 Tarjan 篇）。
  2. **文章目录**：`lib/headings.ts`（与 mdx-components 共享 slugify，保证锚点一致；收录 h2/h3）+ `components/blog/table-of-contents.tsx`（滚动高亮、可收起为竖直细条、当前项自动滚入可视区）；布局 `xl:max-w-6xl + justify-between` 右靠。
  3. **列表排序**：`lib/post-sort.ts` + `components/blog/post-sort-control.tsx`（标题右侧「排序」按钮 → 双列弹层：指标 × 正序/逆序；URL 驱动 `/blog?sort=&order=`；**正序=默认展示序（时间新→旧、数量多→少）**，逆序反之）。
  - 内容同步：从服务器拉回 4 篇文章 + 8 条动态 + uploads 图片（**Windows bsdtar 解不了 Linux 的 UTF-8 中文名 tar，须用 Python tarfile 解压**）。
- 上一轮改动（**已部署 2026-09-17**）：科技资讯快报模块上线（commit `5bbb4de`）——
  1. **glance-of-tech 服务部署**：`/var/www/glance-of-tech/glance-of-tech.jar`（Java 17，服务器已装 openjdk-17-jre-headless），systemd 单元 `glance-of-tech`（`-Xmx320m -Duser.timezone=Asia/Shanghai`），监听 `127.0.0.1:8081`；密钥在 `/var/www/glance-of-tech/.env`（chmod 600，含 `LLM_API_KEY`/`GLANCE_ADMIN_TOKEN`/`GLANCE_DB_PATH`，**勿提交 git**）；SQLite 在 `/var/www/glance-of-tech/data/glance.db`。手动补跑：`curl -X POST -H "X-Admin-Token: <token>" "http://127.0.0.1:8081/api/admin/digest/regenerate?period=morning|evening"`（异步 202）。定时 08:00/20:00 自动生成。
  2. **博客侧**：`lib/digest.ts`（fetch 服务 API，revalidate 300s、8s 超时、失败返回 null 走降级态）+ `components/digest/digest-view.tsx`（分源分组 + mono 编号条目 + v2-tag）+ `app/digest/page.tsx`（最新+归档）+ `app/digest/[date]/[period]/page.tsx`（详情）+ 侧边栏 RSS 旁「快报」按钮（Newspaper 图标）+ `/updates` 页 `?tab=` 分栏（网站动态/科技动态）+ 首页 `// LATEST_UPDATES` 双模式切换（科技快讯默认，2 分钟自动轮换，手动切换重置计时）。
  3. **日报 RSS**（commit `af3a347`）：`app/digest/feed.xml/route.ts` —— 每天 08:15（Asia/Shanghai）后出现一条「科技资讯日报」（= 前一日晚报 + 今日早报，按来源分组、CDATA content:encoded、pubDate=当日 08:15+08:00）；`lib/digest.ts` 的 `getDailyDigests()` 负责聚合；`/digest` 页加自动发现（alternates.types，含博客主 feed）与「RSS 订阅日报」入口；首期 2026-09-17 已上线（38+35 条）。
  - 坑：`lib/digest.ts` 的 AbortSignal **必须每次请求新建**（模块级共享的 `AbortSignal.timeout` 8s 后永久 aborted，会打崩流式渲染导致连接重置）。
- 上一轮改动：探索 hero 收尾两项（commit `1c1b5df`）——
  1. **HTML 侧 InfBlog 字样全部隐藏**：shader 已渲染折射 InfBlog 大字，`.v2-hero-title`（h1）与打字机 kicker（TypedHeading，加 `v2-hero-typed` 类）在 `.webgl-on` 下均 `display:none`；两行副文案（用户自改文案「Take Me To See What I Can't Reach ... - Infinitely」/「去编织意义，去留下痕迹」，勿覆盖）移出 shader 色带——窄屏沉 hero 底部（justify-end），lg 锚定 `top:68%`（色带下缘 ~64%），不再叠在大字上；WebGL 不可用时整块照旧居中兜底。
  2. **收起侧边栏防闪烁**：`moon-scene.ts` resize() 实际改尺寸后若 ready&&!paused 同帧补绘 `render(lastT)`，消除 backing store 重设的黑帧（此前已加 RO 观察画布自身解决布局拉伸）。
  - 验收：tsc/build 过；playwright 实测 kicker/h1 display:none、副文案落在色带下方（668–730px）、收侧边栏连拍 10 帧月亮区最低亮度 67（黑帧阈值 ~10）无闪烁；服务器 build=0、local3000/site 200、线上含 v2-hero-typed 标记。
- 上一轮改动：探索 hero 画布两处修复——
  1. **侧边栏收起不再压缩画布**：`moon-scene.ts` 内置 ResizeObserver 观察画布自身（侧边栏 280↔80 是 padding 过渡，不触发 window.resize，原实现 backing store 停在旧宽度导致画面拉伸）；`hero-moon-canvas.tsx` 的 window resize 监听已删（RO 覆盖）。
  2. **hero 全出血铺满**：`.v2-hero-night` 加 `-mx-4 -mt-6 md:-mx-6 lg:-mx-8`（负 margin 抵消 main 的 px/py 内边距）+ 同值 px 补偿内容缩进，min-h 由 `calc(100svh-5rem)` 改 `calc(100svh-3.5rem)`；EARTH_RADIO 块 `lg:right-0`→`lg:right-8`。画布顶缘=导航栏下缘（57px）、左右到视口边缘、底到 100svh，不再露出 `.v2-grid` 星野条。
  - 验收：typecheck/build 过；playwright 实测画布 top=57、收起侧边栏前后 backing/css 比例恒 1.000、截图无星野露头。
- 上一轮改动：经典首页/顶栏四项体验修复——
  1. **最新文章上移**：经典主题 grid 原用跨行 item（右列 row-span-2），右列高度会把左列行轨道等分撑高（行1 224→348px），顶部留 ~124px 莫名空白；改为左右两个独立纵向列（左=hero+最新文章 `flex flex-col gap-8`，右=播放器+widgets），空白回到精确 gap-8。
  2. **展开导航按钮 → 老式拉线开关**：`NavbarExpandButton` 重做为从视口上缘垂下的细线+开关拉珠（`fixed right-10 top-0 md:right-14`，即导航栏最右侧偏左）；悬浮线拉长/拉珠下沉并弹「展开导航」mono 小提示，单击拉珠下坠回弹（pulling state 450ms）同时顶栏落下；顶栏可见时整根线 -translate-y-20 收出视口。语义＝"拉一下开灯"。
  3. **顶栏下缘热区**：navbar header 内 `absolute top-full` 的全宽 h-3 热区按钮，悬浮弹出「∧ 单击收起导航栏」胶囊提示，单击 `collapse()` 手动收起（随顶栏 -translate-y-full 一起滑走）。visibility context 新增 `collapse` 方法。
  4. **首页滚动不收顶栏**：`NavbarVisibilityProvider` 滚动效果内 `pathname === "/"` 时向下滚动 exempt（accUp 仍清零），其他页面照常 HIDE_DELTA/MIN_HIDE_SCROLL_Y 收起；首页手动收起后向上滚仍会展开。
  - 验收：typecheck/build 过；playwright 实测 heroBottom→h2Top 空白=32px、首页滚 800 顶栏不收、热区单击收起、拉线开关单击展开、/blog 滚 900 照常收起；浅色/深色拉珠截图均清晰。
- 上一轮改动：旧「FAR SIDE/月之暗面」CSS hero 已删除（globals.css 819–1022 行块 + `hero-moon.tsx`/`gravity-title.tsx`），探索 hero 由 `components/home/hero-moon-canvas.tsx` + `components/theme/moon-scene.ts` WebGL 场景渲染，`explore-dark-sync.tsx` 强制深色。
- 服务器数据库已有 tag「工具」挂载在 7-zip 资源上。
- 已知小问题：`pnpm lint` 缺 eslint.config（历史遗留）；`next-env.d.ts` 会被 build 反复改动，提交前 `git checkout -- next-env.d.ts` 还原。
- 可选待办：部署服务器；备份/运维文档化；本站 MDX/KaTeX 公式速查文章。

## 常用文件地图

| 文件 | 作用 |
|---|---|
| `lib/post-stats.ts` | 浏览/点赞/收藏核心（visitorKey、userId 去重） |
| `lib/resources.ts` / `lib/resources-types.ts` | 资源查询（过滤/搜索/tags） |
| `app/resources/actions.ts` | 资源 server actions（含 tags 同步、评论） |
| `lib/resource-icon-cache.ts` / `lib/favicon.ts` | 图标缓存 + SSRF 防护抓取 |
| `lib/web-meta.ts` | 官网 meta 抓取（icon/title/description） |
| `components/resources/*` | 卡片（官网按钮/tags）、表单（tags/meta）、评论区、筛选 |
| `app/resources/mine/page.tsx` | 用户资源管理页 |
| `components/layout/{navbar,navbar-more,shell,user-menu}.tsx` | 顶栏（窄屏收起）、备案 footer、用户菜单 |
| `lib/rehype-style-object.ts` | KaTeX style→JSX 对象（公式 500 修复关键） |
| `components/motion/page-transition.tsx` | 转场（勿加 filter/blur，会破坏 fixed 定位） |

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
