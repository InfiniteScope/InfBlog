import Head from "next/head"
import type { GetServerSideProps } from "next"
import { terminalIndex } from "@/lib/terminal-data"
import {
  isFolder,
  type Folder,
  type Entry,
} from "@/components/editions/terminal/model"
import { Terminal } from "@/components/editions/terminal/terminal"
import { readerSSH, type ReaderSSH } from "@/lib/reader-ssh"

interface Props {
  folder: Folder
  entries: Entry[] | null
  ssh: ReaderSSH | null
}

// 用独立文档隔开站点外壳、播放器和主题 Cookie。只为当前目录准备索引，阅读时再请求正文。
export const getServerSideProps: GetServerSideProps<Props> = async ({
  query,
  res,
}) => {
  // 即使站内图片响应重定向，也不允许阅读器自动请求第三方图片。
  res.setHeader("Content-Security-Policy", "img-src 'self'")
  res.setHeader("Referrer-Policy", "no-referrer")
  const folder =
    typeof query.dir === "string" && isFolder(query.dir) ? query.dir : "posts"
  const ssh = readerSSH(
    process.env.INFBLOG_READER_SSH,
    process.env.INFBLOG_READER_FINGERPRINT
  )
  return {
    props: {
      folder,
      ssh,
      entries: await terminalIndex(folder).catch(() => null),
    },
  }
}
export default function TerminalPage({ folder, entries, ssh }: Props) {
  return (
    <>
      <Head>
        <title>Terminal · InfBlog</title>
        <meta name="theme-color" content="#11131b" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        <link rel="icon" href="/icon.png" />
      </Head>
      <Terminal initialFolder={folder} entries={entries} ssh={ssh} />
    </>
  )
}
