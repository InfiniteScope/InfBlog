# InfBlog 终端阅读器

在终端里打开 InfBlog。Windows 解压后在 PowerShell 中运行 `.\infblog.exe`，macOS 和 Linux 解压后在终端运行 `./infblog`。默认读取 [InfBlog](https://infinitescope.site) 的公开内容。建议使用支持中文等宽排版的字体。

## 试读

```sh
./infblog
./infblog search 算法
./infblog random
./infblog --plain posts
./infblog --base http://127.0.0.1:3287 docs
```

选项写在目录前。纯文本列表在标题下方列出条目标识和网址，复制标识即可直接读文章，例如 `./infblog posts 'rss:计算机网络中出现的那些算法设计-02'`。接入新版网站后请以当时目录给出的标识为准。管道或重定向会自动切换到纯文本模式。

| 按键 | 功能 |
| --- | --- |
| 1、2、3、4、5、6 | 博客文章、网站动态、科技快报、文库档案、友链动态、友链名录 |
| ↑ ↓ 或 j k | 选择条目或滚动正文 |
| ← → 或 h l | 目录、列表、预览之间移动 |
| Enter、Esc | 打开、返回 |
| /、n、N | 筛选目录或搜索正文，下一处、上一处 |
| i、u、r | 放大附近插图或回到正文、显示原文地址、刷新 |
| v 或 Ctrl+W、s | 左右分屏、上下分屏 |
| w、z、x | 切换窗格、放大或还原、关闭 |
| t、Tab、Shift+Tab | 新建标签、下一个、上一个 |
| :、? | 输入命令、查看帮助 |
| q、Ctrl+C | 返回或退出、直接退出 |

macOS 上用普通字母键操作即可。终端模拟器可能拦截组合键，分屏可直接按 `v`。命令行支持 `:cd docs`、`:random`、`:vsplit` 等阅读操作。窗口缩窄时会减少同时展示的列，保留当前选中项。站内插图按阅读位置加载，自动适配窗口和终端图形能力。支持的终端可以显示像素图，其他终端使用彩色半块或字符。SSH 标准窗口最多 108 列、36 行，连接时已使用更大窗口的前两位并发读者可用至 180 列、60 行。所有窗口都保留图形协议协商，本地客户端不使用此并发限制。复杂的互动内容可通过原文网址访问。

Windows Terminal 等使用 Sixel 的终端和 iTerm2 图像协议在正文下方固定当前插图，文字单独滚动，避免逐行重传整图。按 i 可进入大图模式。Kitty 仍在正文原位置显示插图。支持的客户端会优先协商更小的无损 WebP，旧服务和未命中缓存的情况保留 PNG 与原图回退。

终端正文会将常见的行内与块级数学式转为适合等宽字体的 Unicode 表示。例如，`$M_1$` 显示为 M₁，`$\frac{a+b}{c}$` 显示为 (a + b)/c。缺少对应下标的字母仍用 `T_D` 一类写法。代码示例和不支持的公式会保留源码。要查看二维分式或复杂排版，可以按 `u` 取得原文地址，或者打开[网页终端](https://infinitescope.site/terminal)。

放大插图后，按 ← / → 或 `[` / `]` 切图，按 `+` / `-` 或滚轮缩放至 1–4 倍，按 `hjkl` 平移，`0` 复原，`r` 重试，`Esc` 返回原阅读位置。

官网和本机回环站点在在线打开文章或文库正文时统计来源和次数。纯文本输出也会计入。每次运行或每个 SSH 会话内同篇只记一次，列表、预览、离线缓存和切图不计。统计请求不带登录 Cookie、账号、阅读进度或 SSH 客户端地址。单次请求的随机编号仅用于短期去重。SSH 服务需为 `-view-key` 和网站的 `INFBLOG_READER_VIEW_KEY_FILE` 配置同一份只读凭据，限回环博客使用。未配置凭据时 SSH 服务不报数。

## 内容和缓存

优先读取站点的 `/api/terminal` 目录与正文接口，支持 `posts`、`updates`、`tech`、`docs`、`feed` 和 `friends`。科技快报和友链动态按 Enter 直接站内阅读，页眉显示来源和「正文」「摘要」或「未收录」。按 u 查看原文地址，Esc 返回。外部内容只按目录标识向博客请求，作为纯文本展示，不执行标记、不加载外站图片、不另存离线正文，也不计入博客阅读量。友链名录仍展示地址。官网目录返回 404 时，使用博客全文、科技快报和友链动态三个 RSS 源，外部动态显示订阅摘要。自定义站点不会触发官网回退。

站内 uploads 插图优先读取博客预生成的 512、1024 或 1280 像素档位。大小指长边上限，实际尺寸还受像素预算限制。预生成图片暂不可用时，沿用站内原图解码与缩放，保持下载大小、像素和并发上限。只在本次会话内缓存解码后的像素。

`INFBLOG_BASE` 可设置默认站点。网络故障时可回读已缓存的目录和正文。默认缓存位于系统的用户缓存目录下的 `infblog`，可用 `--cache 路径` 修改或用 `--cache=` 禁用。支持 `NO_COLOR` 或 `--no-color`。

## 本机 SSH 预览

在已构建的网站仓库内，Windows 用户可双击 `terminal\preview.cmd`。它会启动本机网站和阅读器并打开 SSH。若已有预览，先核对进程状态、网站构建版本、阅读地址、指纹及实际文章接口。遇到其他程序占用端口时会停止并提示。退出负责启动服务的阅读窗口时，本次启动的两个服务也会退出。已独立启动的预览不会被关闭。

从项目根目录运行 `node terminal/preview.mjs` 可以让多个窗口同时试读。保持该进程运行，另开终端输入 `ssh -t -p 2333 read@127.0.0.1`。按 Ctrl+C 或在项目根目录运行 `node terminal/preview.mjs --stop` 停止该启动器。它只管理自己启动的进程，不会按端口结束其他程序。需要已有 Next.js 生产构建和下方的本机阅读器程序。启动器会关闭本机友链自动同步，未指定快报来源时读取官网公开快报，并将应用主机指纹传给网页帮助。

一键启动器从刚启动的进程读取主机公钥，验证 SHA256 指纹后在 `terminal/.preview/known_hosts` 中单独记录，严格核对后连接。若原有记录与公钥不一致会停止，不会覆盖原记录。手动连接使用 SSH 客户端自己的记录，首次需另行核对指纹。

本机预览使用独立的主机密钥。若需要沿用旧预览的身份，可以在本机 `terminal/.preview/host-key-path` 中只写该专用密钥的绝对路径，密钥本身留在仓库之外。路径不存在时启动器会停止，以免换掉已信任的身份。

### 手动启动

在一个终端启动服务，在另一个终端连接。把示例中的端口改成实际使用的本地网站端口。

```sh
./infblog serve -base http://127.0.0.1:3287 -listen 127.0.0.1:2333
ssh -t -p 2333 read@127.0.0.1
```

服务首次运行会在系统用户配置目录下创建独立的 `infblog/ssh_host_ed25519_key`。可用 `-host-key` 指定专用密钥的绝对路径。首次连接时将 SSH 客户端显示的主机指纹与服务启动输出核对。请勿复用个人登录密钥或系统 SSH 服务的主机密钥。

同机部署时，可让阅读器通过回环地址取数，按 `u` 时显示官网原文地址。先在服务器本机试读。

```sh
./infblog serve -listen 127.0.0.1:2333 -base http://127.0.0.1:3000 -public-base https://infinitescope.site
```

仅 `serve` 支持可选的 `-public-base`，须填写 HTTPS 站点根地址，不能含用户信息、查询参数或片段。它只补全文章、文库和站点动态的相对链接，省略时沿用 `-base`。外部链接保持原样。目录、正文和插图始终向 `-base` 请求，回环取数失败时不会访问官网 RSS。

这是任何可连接者都可阅读的应用。`read` 只是匿名阅读入口的名称，无需创建 Linux 同名账号。默认仅监听本机，非回环地址需要明确设置 `--public`，始终拒绝空地址和 22 端口。它只处理带终端的阅读请求，不提供系统命令、文件传输或端口转发。最多同时接收 20 个连接、10 个阅读会话，握手最长 45 秒，空闲 12 分钟或会话满 90 分钟后断开。按 Ctrl+C 停止服务。

非回环来源按 IPv4 单地址或 IPv6 /64 计数。每个来源最多 3 个并发连接、3 个阅读会话，每个 60 秒计数窗口至多接受 12 次新连接。来源表上限 2048 项。回环试读只受全局上限约束。若经 TCP 代理转接，须另在代理层落实来源控制。服务模式默认关闭磁盘缓存。

在网站进程环境中设置 `INFBLOG_READER_SSH=read@127.0.0.1:2333` 后，打开本机的 `/terminal`，输入 `:ssh` 或在帮助中复制命令，即可在独立终端继续当前阅读。命令只携带目录、可选的条目标识及千分比进度，不包含登录信息。两边排版不同，续读位置为近似值。未设置地址时网页隐藏此入口。外部地址还需要设置 `INFBLOG_READER_FINGERPRINT` 为阅读器启动日志中的完整 SHA256 公钥指纹。该字段仅用于人工核对。

## 将来开放公网前

下列内容为部署建议。示例域名尚未启用。

- 访客将可使用 `ssh -t -p 2333 read@ssh.infinitescope.site`，在 HTTPS 网站的终端帮助中核对指纹。若不匹配、提示主机身份变化或索要登录密码，应先断开并核实。不要关闭主机校验。参见 [OpenSSH 主机密钥校验](https://man.openbsd.org/ssh.1#VERIFYING_HOST_KEYS)。
- 独立子域名指向阅读器的 TCP 入口。保持运维 sshd、22 端口、管理员账号与密钥不变。优先在独立实例运行，使用专用非特权用户、新的持久主机密钥和只读公开内容来源。不要授予读取博客环境文件、数据库、原稿、备份或运维凭据的权限。服务端默认禁用离线磁盘缓存。
- 先用来源 IP 白名单试运行。开放时检查 [腾讯云实例防火墙](https://cloud.tencent.com/document/product/1207/44577) 与[系统防火墙](https://documentation.ubuntu.com/server/how-to/security/firewalls/)，另按来源限制并发和新连接速率。对独立进程使用 [systemd 权限限制](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)及 [CPU、内存和任务数上限](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html)。全局连接数上限不能替代来源限流。
- 上线前审核云端的公开内容。终端正文和摘要会移除注释、表达式和自定义 JSX 子树，无法解析时提示查看原文。排版组件中的文字也可能被省略，代码示例保持可见。此处理仅适用于终端接口。确认输出只含可发布内容后再开放，并验证非阅读入口、文件传输和转发均不可用。需要撤回时，关闭阅读端口、停止独立应用并取消网页入口。

## 从源码构建

进入仓库的 `terminal/` 后使用 Go 1.26 或兼容的更新版。网站构建与阅读器构建相互独立。

```sh
go mod verify
go test ./...
go vet ./...
go build -trimpath -o infblog .
```

Windows 的输出名使用 `infblog.exe`。本地网站启动后，可设置 `INFBLOG_PREVIEW_PORT` 为本机端口，再运行 `go test -count=1 -v -run TestPreview ./internal/content` 检查目录、正文、插图及离线回读。

## 本地回环验收

先在项目根目录运行 `node --test terminal/preview.test.mjs`，用 `node terminal/preview.mjs` 单独启动预览。另开 PowerShell 进入 `terminal`，确认没有其他试读窗口占用会话。下面的测试只连接本机。

```powershell
$env:INFBLOG_PREVIEW_PORT = '3287'
go test -count=1 ./...
$env:INFBLOG_LOOPBACK = 'fixture'
go test -count=1 -timeout=4m -v -run '^TestReaderLoopback$' .
$env:INFBLOG_LOOPBACK = 'preview'
go test -count=1 -timeout=4m -v -run '^TestReaderLoopback$' .
$env:INFBLOG_SERVICE_FINGERPRINT = (Get-Content .preview/ready.json -Raw | ConvertFrom-Json).fingerprint
$env:INFBLOG_LOOPBACK = 'service'
go test -count=5 -timeout=4m -v -run '^TestReaderLoopback$' .
Remove-Item Env:INFBLOG_LOOPBACK, Env:INFBLOG_SERVICE_FINGERPRINT, Env:INFBLOG_PREVIEW_PORT
```

每次测试 3 轮，每轮依次运行 1、5、10 个并发会话，分别计时到正文首帧、翻页并分屏后缩窄窗口。满载时另验第 11 个会话收到忙碌提示。前两种模式使用独立临时 SSH 进程内服务，分别读取模拟正文和本机网站，检查断线、重连、会话计数归零。最后一种连接真实 2333 进程，核对主机指纹并验证多轮满载后可再次读文。只在本机测试，数据不代表公网或小内存服务器的负载能力。
