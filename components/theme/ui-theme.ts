export type UiTheme = "classic" | "explore"

export const UI_THEME_STORAGE_KEY = "infblog-ui"
export const UI_CLASSIC_CLASS = "ui-classic"
export const UI_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

export function parseUiTheme(value?: string | null): UiTheme | null {
  if (value === "explore" || value === "v2") return "explore"
  if (value === "classic" || value === "legacy") return "classic"
  return null
}

/** 当前 UI 主题（经典 = html.ui-classic 存在；默认经典） */
export function getUiTheme(): UiTheme {
  if (typeof document === "undefined") return "classic"
  return document.documentElement.classList.contains(UI_CLASSIC_CLASS)
    ? "classic"
    : "explore"
}

/** 仅在用户主动换界面时调用，实际 DOM 随新的服务端树一起提交。 */
export function rememberUiTheme(theme: UiTheme) {
  document.cookie = `${UI_THEME_STORAGE_KEY}=${theme}; Path=/; Max-Age=${UI_COOKIE_MAX_AGE}; SameSite=Lax`
  try {
    if (theme === "explore") {
      localStorage.setItem(UI_THEME_STORAGE_KEY, "explore")
    } else {
      localStorage.removeItem(UI_THEME_STORAGE_KEY)
    }
  } catch {
    // 隐私模式等场景下忽略存储失败
  }
}
