import type { NextAuthRequest } from "next-auth"
import {
  NextResponse,
  type NextFetchEvent,
  type NextRequest,
} from "next/server"

import { auth } from "@/auth"
import {
  parseUiTheme,
  UI_COOKIE_MAX_AGE,
  UI_THEME_STORAGE_KEY,
} from "@/components/theme/ui-theme"

// 只有显式打开主题链接才保存选择，预取和站内的 RSC 刷新沿用现有 Cookie。
function withUi(req: NextRequest) {
  if (req.nextUrl.pathname === "/terminal") return NextResponse.next()
  const requested = req.nextUrl.searchParams.get("ui")
  if (
    requested === "terminal" &&
    req.nextUrl.pathname === "/" &&
    req.method === "GET" &&
    !req.headers.has("rsc")
  ) {
    return NextResponse.redirect(new URL("/terminal", req.nextUrl))
  }
  const ui = parseUiTheme(requested)
  if (
    !ui ||
    req.method !== "GET" ||
    req.headers.has("rsc") ||
    req.headers.has("next-router-prefetch") ||
    req.headers.get("purpose") === "prefetch"
  ) {
    return NextResponse.next()
  }

  req.cookies.set(UI_THEME_STORAGE_KEY, ui)
  const response = NextResponse.next({ request: { headers: req.headers } })
  response.cookies.set(UI_THEME_STORAGE_KEY, ui, {
    path: "/",
    sameSite: "lax",
    maxAge: UI_COOKIE_MAX_AGE,
  })
  return response
}

const adminProxy = auth((req: NextAuthRequest, _event: NextFetchEvent) => {
  if (!req.auth) return NextResponse.redirect(new URL("/login", req.nextUrl))
  const role = req.auth.user?.role
  if (role !== "OWNER" && role !== "ADMIN") {
    return NextResponse.redirect(new URL("/", req.nextUrl))
  }
  return withUi(req)
})

export default function proxy(req: NextRequest, event: NextFetchEvent) {
  return req.nextUrl.pathname.startsWith("/admin")
    ? adminProxy(req, event)
    : withUi(req)
}

export const config = {
  matcher: [
    "/admin/:path*",
    {
      source: "/((?!api/|_next/|.*\\.xml$).*)",
      has: [{ type: "query", key: "ui" }],
    },
  ],
}
