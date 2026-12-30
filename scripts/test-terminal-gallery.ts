// pnpm exec tsx scripts/test-terminal-gallery.ts
import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  ImageGallery,
  moveImage,
} from "../components/editions/terminal/image-gallery"
import { ReaderImage } from "../components/editions/terminal/reader"

const fit = {
  width: 400,
  height: 400,
  imageWidth: 400,
  imageHeight: 200,
  fit: 0.25,
}
const center = { x: 0, y: 0, scale: 1 }

test("以鼠标或触点为缩放中心，图像小于窗口时居中，复原时清除偏移", () => {
  const view = moveImage(center, fit, 2, { x: 64, y: 54 })
  assert.deepEqual(view, { x: -64, y: 0, scale: 2 })
  const pan = moveImage(view, fit, 2, { x: 0, y: 0 }, { x: 9999, y: -9999 })
  assert.deepEqual(pan, { x: 600, y: -200, scale: 4 })
  assert.deepEqual(moveImage(pan, fit, 0.01), center)
  assert.equal(moveImage(center, fit, 999).scale, 8)
  assert.equal(moveImage(center, { ...fit, fit: 0.05 }, 20).scale, 20)
})

test("服务端渲染仅为同源图片提供查看按钮，外链不预取、不传来源", () => {
  const gallery = renderToStaticMarkup(
    createElement(
      ImageGallery,
      null,
      ...[
        "/one.png",
        "https://example.com/two.webp",
        "//other.example/pixel",
        "data:image/png,unsafe",
      ].map((src) =>
        createElement(ReaderImage, {
          key: src,
          page: "https://example.com/terminal",
          src,
          alt: "插图",
        })
      )
    )
  )
  assert.equal(gallery.match(/<img /g)?.length, 2)
  assert.equal(gallery.match(/data-terminal-image/g)?.length, 2)
  assert.equal(gallery.match(/referrerPolicy="no-referrer"/gi)?.length, 2)
  assert.match(
    gallery,
    /<a href="https:\/\/other.example\/pixel".*rel="noopener noreferrer"/
  )
  assert.doesNotMatch(gallery, /<dialog|<link|unsafe/)
})
