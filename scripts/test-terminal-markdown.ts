// pnpm exec tsx scripts/test-terminal-markdown.ts
import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ReaderImage } from "../components/editions/terminal/reader"
import { terminalMarkdown, terminalSummary } from "../lib/terminal-markdown"

test("只输出可见 Markdown，移除组件子树、表达式、注释和模块语句", () => {
  const source = [
    'import Panel from "./SECRET"',
    "",
    'export const value = "SECRET"',
    "",
    "甲{/* SECRET */}乙 {(() => { throw new Error('SECRET') })()}",
    "",
    "<Panel label='SECRET' data={{ key: 'SECRET' }}>",
    "",
    "隐藏 **SECRET**",
    "",
    "</Panel>",
    "",
    "<span hidden>SECRET</span>丙",
    "",
    "<!-- SECRET",
    "SECRET -->丁",
  ].join("\n")
  for (const result of [terminalMarkdown(source), terminalSummary(source)]) {
    assert.doesNotMatch(result, /SECRET|Panel|隐藏|import|export|throw|hidden/)
    assert.match(result, /甲乙[\s\S]*丙[\s\S]*丁/)
  }
})

test("代码示例、表格、数学和正常图片保留原文", () => {
  const source = [
    "# 正文",
    "",
    "| 算法 | 复杂度 |",
    "| --- | --- |",
    "| 枚举 | $2^{n}$ |",
    "",
    "![示例](/uploads/docs/image.webp)",
    "",
    "`<!-- 注释写法 -->` 与 `<br>`",
    "",
    "```tsx",
    "<Panel title={x}>{/* 代码示例 */}</Panel>",
    "<!-- 示例代码 -->",
    "```",
  ].join("\n")
  assert.equal(terminalMarkdown(source), source)
  assert.equal(terminalMarkdown(source + "\n<!-- SECRET -->"), source + "\n")
  assert.equal(
    terminalMarkdown('<img src="/uploads/docs/图.png" alt="示例" />'),
    "![](/uploads/docs/图.png)"
  )
})

test("摘要在清理后截取，跨越 700 字符的注释或属性不会露出源码", () => {
  const secret = "SECRET".repeat(250)
  for (const input of [
    "可见<!--" + secret + "-->文字",
    "可见{/*" + secret + "*/}文字",
    '可见<Secret data="' + secret + '" />文字',
  ]) {
    assert.equal(terminalSummary(input), "可见文字")
    assert.equal(terminalMarkdown(input), "可见文字")
  }
})

test("引用标签和图片替代文本里的组件与表达式不会泄露", () => {
  const input = [
    "![前 {/* SECRET */}](/images/ok.png)",
    '![前 <Card hidden="SECRET" />](/images/ok.png)',
    "[x][{SECRET}]",
    "",
    "[{SECRET}]: /article",
    "",
    "正常内容",
  ].join("\n")
  const result = terminalMarkdown(input)
  assert.doesNotMatch(result, /SECRET/)
  assert.match(result, /正常内容/)
})

test("无法解析时不回传残缺的表达式、属性或注释", () => {
  for (const source of [
    "正文 {SECRET",
    "正文 <!-- SECRET",
    '<Widget name="SECRET">',
  ]) {
    assert.equal(terminalMarkdown(source), "请在原页面查看此内容。")
    assert.doesNotMatch(terminalSummary(source), /SECRET/)
  }
})

test("支持常见 Markdown 兼容写法，更新后不复用旧内容", () => {
  const url = "https://infinitescope.site/"
  for (const version of ["甲", "乙", "甲"]) {
    assert.equal(
      terminalMarkdown(version + "<br><" + url + ">"),
      version + "  \n[" + url + "](" + url + ")"
    )
  }
})

test("删除备注、未使用和重复定义，保留可见引用及代码样例", () => {
  const source = [
    "[链接][ref] 和 ![插图][pic]",
    "",
    "[//]: # (SECRET)",
    "[ref]: /public",
    "[REF]: /SECRET",
    "[pic]: /uploads/ok.png",
    '[unused]: /link "SECRET"',
    "",
    "```markdown",
    "[//]: # (代码示例)",
    "```",
  ].join("\n")
  const body = terminalMarkdown(source)
  assert.doesNotMatch(body, /SECRET/)
  assert.doesNotMatch(terminalSummary(source), /SECRET/)
  assert.match(body, /\[ref\]: \/public/)
  assert.match(body, /\[pic\]: \/uploads\/ok\.png/)
  assert.match(body, /代码示例/)
})

test("按可见脚注递归保留引用，隐藏组件和无引用脚注不激活定义", () => {
  const source = [
    "正文[^a]",
    "<Hidden>[隐藏][hidden]</Hidden>",
    "[^a]: 见[^b]",
    "[^b]: [参考][used] 回到[^a]",
    "[^unused]: SECRET [链接][private]",
    "[hidden]: /SECRET",
    "[private]: /SECRET",
    "[used]: /public",
  ].join("\n\n")
  const body = terminalMarkdown(source)
  assert.doesNotMatch(body, /隐藏|SECRET/)
  assert.match(body, /见\[\^b\]/)
  assert.match(body, /参考/)
  assert.match(body, /\[used\]: \/public/)
})

const imageMarkup = (src: string) =>
  renderToStaticMarkup(
    createElement(ReaderImage, {
      page: "https://blog.example/terminal",
      src,
      alt: "插图",
    })
  )

test("只自动加载同源图片，外站显示手动链接", () => {
  for (const src of ["/ok.png", "./ok.png", "https://blog.example/ok.png"])
    assert.match(
      imageMarkup(src),
      /<img .*src="https:\/\/blog\.example\/ok.png"/
    )
  for (const src of [
    "https://other.example/pixel",
    "//other.example/pixel",
    "/\\other.example/pixel",
    "\\\\other.example/pixel",
    "https://blog.example:8443/pixel",
    "http://blog.example/pixel",
  ]) {
    const markup = imageMarkup(src)
    assert.doesNotMatch(markup, /<img|src=/)
    assert.match(markup, /<a href=.*rel="noopener noreferrer"/)
  }
  for (const src of ["data:image/png,1", "https://user:pass@other.example/a"])
    assert.equal(imageMarkup(src), "插图")
})
