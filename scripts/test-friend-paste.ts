import assert from "node:assert/strict"
import { test } from "node:test"
import { parseFriendPaste } from "../lib/friend-paste"

test("按行提取公开资料，保留链接和介绍中的冒号", () => {
  assert.deepEqual(
    parseFriendPaste(`- 博客名称：北岸
链接: https://example.com/?q=a:b
头像：https://example.com/me.jpg
一句话介绍：兴趣：写作与摄影
标签：随笔
RSS 地址: https://example.com/feed.xml`),
    {
      name: "北岸",
      url: "https://example.com/?q=a:b",
      avatarUrl: "https://example.com/me.jpg",
      note: "兴趣：写作与摄影",
      topics: "随笔",
      feedUrl: "https://example.com/feed.xml",
    }
  )
})

test("JSON 仅填非空文本，不能覆盖订阅开关、排序和其他字段", () => {
  assert.deepEqual(
    parseFriendPaste(
      '{"avatarUrl":" ","description":" 谢谢来访 ","sortOrder":1,"feedEnabled":"true","__proto__":"test"}'
    ),
    { note: "谢谢来访" }
  )
})

test("拒绝无效内容及多站混填", () => {
  assert.throws(() => parseFriendPaste("{bad"), /JSON/)
  assert.throws(() => parseFriendPaste("其他：内容"), /没有识别/)
  assert.throws(() => parseFriendPaste("名称：甲\nname: 乙"), /多个值/)
})
