// Command infblog browses one read-only site in a local terminal or over SSH.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"math/rand/v2"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	tea "charm.land/bubbletea/v2"
	"golang.org/x/term"

	"infblog/terminal/internal/content"
	"infblog/terminal/internal/ui"
)

var defaultBase = "https://infinitescope.site"

const usage = `InfBlog · 原生阅读器
  infblog [选项] [posts|docs|updates|tech|friends|feed] [文章标识]
  infblog search 关键词
  infblog random
  infblog serve [选项]     启动独立的只读 SSH 阅读服务，默认仅本机

方向键或 hjkl 浏览，Enter 阅读，/ 搜索，? 查看帮助，q 退出。
配合管道使用时自动输出纯文本。
`

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := run(ctx, os.Args[1:]); err != nil && !errors.Is(err, flag.ErrHelp) && !errors.Is(err, context.Canceled) {
		fmt.Fprintln(os.Stderr, "InfBlog ·", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	serving := len(args) > 0 && args[0] == "serve"
	if serving {
		args = args[1:]
	}
	opt := flag.NewFlagSet("infblog", flag.ContinueOnError)
	opt.Usage = func() { fmt.Fprint(opt.Output(), usage); opt.PrintDefaults() }
	src := os.Getenv("INFBLOG_BASE")
	if src == "" {
		src = defaultBase
	}
	base := opt.String("base", src, "博客根地址")
	dir, _ := os.UserCacheDir()
	if serving {
		// Never share an offline copy across anonymous reading sessions by default.
		dir = ""
	} else if dir != "" {
		dir = filepath.Join(dir, "infblog")
	}
	cache := opt.String("cache", dir, "公开文章缓存目录，设为空串关闭缓存")
	mono := opt.Bool("no-color", os.Getenv("NO_COLOR") != "", "纯色模式")
	var addr, hostkey, publicBase, viewKey string
	var plain, public, showHostKey bool
	if serving {
		conf, _ := os.UserConfigDir()
		if conf != "" {
			conf = filepath.Join(conf, "infblog", "ssh_host_ed25519_key")
		}
		opt.StringVar(&addr, "listen", "127.0.0.1:2333", "阅读服务监听 IP 和端口")
		opt.StringVar(&publicBase, "public-base", "", "展示站内原文链接的 HTTPS 根地址，不影响请求目标")
		opt.BoolVar(&showHostKey, "print-host-key", false, "输出阅读器主机公钥，供本地启动器核对")
		opt.BoolVar(&public, "public", false, "允许在非回环地址提供匿名阅读（入口名 read）")
		opt.StringVar(&hostkey, "host-key", conf, "独立的服务端主机密钥，首次启动自动创建")
		opt.StringVar(&viewKey, "view-key", "", "匿名阅读计数凭据文件的绝对路径，仅用于本机 127.0.0.1:3000，默认不统计")
	} else {
		opt.BoolVar(&plain, "plain", false, "输出纯文本后退出")
	}
	if err := opt.Parse(args); err != nil {
		return err
	}
	client, err := content.NewWithPublicBase(*base, *cache, publicBase)
	if err != nil {
		return err
	}
	args = opt.Args()
	if serving {
		if len(args) != 0 {
			return errors.New("serve 不接受路径参数")
		}
		return serve(ctx, client, addr, hostkey, viewKey, !*mono, public, showHostKey)
	}
	loc := location{folder: "posts"}
	switch {
	case len(args) == 0:
	case args[0] == "random" && len(args) == 1:
		entries, _, e := client.Index(ctx, "posts")
		if e != nil {
			return e
		}
		if len(entries) == 0 {
			return errors.New("暂无文章")
		}
		loc.slug = entries[rand.IntN(len(entries))].ID
	case args[0] == "search" && len(args) > 1:
		loc.filter = strings.Join(args[1:], " ")
	case len(args) == 2 && content.IsFolder(args[0]):
		loc.folder, loc.slug = args[0], args[1]
	case len(args) == 1:
		loc, err = parseLocation(args[0])
		if err != nil {
			return err
		}
	default:
		return badLocation
	}
	if plain || !term.IsTerminal(int(os.Stdout.Fd())) || !term.IsTerminal(int(os.Stdin.Fd())) {
		return textView(ctx, os.Stdout, client, loc)
	}
	model := ui.NewAt(ctx, client, loc.folder, loc.slug, loc.filter, !*mono && os.Getenv("TERM") != "dumb", loc.progress)
	_, err = tea.NewProgram(model, tea.WithContext(ctx), tea.WithFPS(36)).Run()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return err
}

func textView(ctx context.Context, w io.Writer, c *content.Client, loc location) error {
	list, offline, err := c.Index(ctx, loc.folder)
	if err != nil {
		return err
	}
	if offline {
		fmt.Fprintln(w, "[离线目录]")
	}
	for _, e := range list {
		if loc.slug != "" {
			if loc.slug != e.ID {
				continue
			}
			fmt.Fprintln(w, e.Title)
			if loc.folder == "posts" || loc.folder == "updates" || loc.folder == "docs" {
				body, cached, err := c.Body(ctx, loc.folder, loc.slug)
				if err != nil {
					return err
				}
				if cached {
					fmt.Fprintln(w, "[离线正文]")
				}
				if _, err := fmt.Fprintln(w, content.Render(body, 88, false)); err != nil {
					return err
				}
				if text := strings.TrimSpace(body); !offline && !cached && text != "" && text != "请在原页面查看此内容。" {
					reads := c.NewReadSession()
					reads.Record(ctx, loc.folder, loc.slug)
					defer reads.Wait() // Give this short-lived command a bounded chance to deliver.
				}
			} else if content.IsBulletin(loc.folder) {
				item, err := c.Bulletin(ctx, loc.folder, e)
				if err != nil {
					return err
				}
				if _, err := fmt.Fprintf(w, "[%s] %s  %s\n\n%s\n", item.Label, e.Detail, e.Date, item.Text); err != nil {
					return err
				}
			} else {
				fmt.Fprintln(w, e.Summary)
			}
			fmt.Fprintln(w, e.URL)
			return nil
		}
		if loc.filter == "" || strings.Contains(strings.ToLower(e.Title+" "+e.Detail+" "+strings.Join(e.Tags, " ")), strings.ToLower(loc.filter)) {
			fmt.Fprintf(w, "%s  %s\n    %s\n    %s\n", e.Date, e.Title, e.ID, e.URL)
		}
	}
	if loc.slug != "" {
		return errors.New("目录中未找到此条目")
	}
	return nil
}
