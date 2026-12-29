import { cache } from "react"
import { cookies } from "next/headers"

import {
  parseUiTheme,
  UI_THEME_STORAGE_KEY,
  type UiTheme,
} from "@/components/theme/ui-theme"

/** 布局和页面在同一请求内共用选择结果。不能跨访客缓存。 */
export const getRequestUiTheme = cache(async (): Promise<UiTheme> => {
  const cookie = (await cookies()).get(UI_THEME_STORAGE_KEY)
  return parseUiTheme(cookie?.value) ?? "classic"
})
