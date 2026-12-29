export interface ReaderSSH {
  command: string
  fingerprint: string | null
}

// 只允许阅读器入口。配置值会进入可复制的终端命令，不接受自由格式参数。
export function readerSSH(
  endpoint: string | undefined,
  fingerprint: string | undefined
): ReaderSSH | null {
  const match =
    /^read@([a-zA-Z0-9][a-zA-Z0-9.-]{0,251}):([1-9][0-9]{0,4})$/.exec(
      endpoint ?? ""
    )
  if (!match) return null
  const [, host, port] = match
  if (+port > 65535 || +port === 22) return null
  if (fingerprint && !/^SHA256:[a-zA-Z0-9+/]{43}$/.test(fingerprint))
    return null
  // 公网入口必须同时发布独立的主机指纹，供访客首次连接核对。
  if (!fingerprint && host !== "127.0.0.1" && host !== "localhost") return null
  return {
    command:
      "ssh -F none -t -ax -o ConnectTimeout=40 -o ClearAllForwardings=yes -o PreferredAuthentications=none -p " +
      port +
      " read@" +
      host,
    fingerprint: fingerprint || null,
  }
}
