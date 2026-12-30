package content

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
)

// Bulletins are third-party text, never trusted Markdown. The API limits a
// story to 32K UTF-16 units; allow JSON escaping but bound the wire payload.
const maxBulletinBytes = 200 << 10

type Bulletin struct {
	Text  string
	Label string
}

func IsBulletin(folder string) bool { return folder == "feed" || folder == "tech" }

func summary(entry Entry) Bulletin {
	if s := singleLine(entry.Summary); s != "" && s != entry.Title {
		return Bulletin{Text: s, Label: "摘要"}
	}
	return Bulletin{Text: "暂未收录正文或摘要。按 u 查看原文地址。", Label: "未收录"}
}

// Bulletin accepts only a public directory entry. The source URL never
// becomes a request target. External text bypasses the offline cache even
// when an older server omits Cache-Control.
func (c *Client) Bulletin(ctx context.Context, folder string, entry Entry) (Bulletin, error) {
	if !IsBulletin(folder) || !validID(entry.ID) {
		return Bulletin{}, errors.New("无效的动态标识或目录")
	}
	if strings.HasPrefix(entry.ID, "rss:") {
		return summary(entry), nil
	}
	endpoint := c.base.JoinPath("api", "terminal", folder)
	endpoint.RawQuery = url.Values{"slug": {entry.ID}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return Bulletin{}, errors.New("请求地址无效")
	}
	req.Header.Set("Accept", "application/json")
	res, err := c.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return Bulletin{}, ctx.Err()
		}
		return summary(entry), nil
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return summary(entry), nil
	}
	var item struct {
		Content string `json:"content"`
		Kind    string `json:"kind"`
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, maxBulletinBytes+1))
	if err != nil || len(body) > maxBulletinBytes || json.Unmarshal(body, &item) != nil || len(item.Content) > 96<<10 {
		return Bulletin{}, errors.New("动态正文无效或过长")
	}
	text := strings.TrimSpace(cleanText(item.Content))
	if text == "" || item.Kind == "unavailable" {
		return summary(entry), nil
	}
	switch item.Kind {
	case "article":
		return Bulletin{Text: text, Label: "正文"}, nil
	case "summary":
		return Bulletin{Text: text, Label: "摘要"}, nil
	default:
		return Bulletin{}, errors.New("未知的动态正文类型")
	}
}
