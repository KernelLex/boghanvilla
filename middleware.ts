// Stays `middleware.ts`, despite Next 16's build warning to rename it `proxy.ts`. A
// proxy always runs on the Node.js runtime, and @opennextjs/cloudflare supports only
// edge middleware on Workers: Node.js middleware is "experimental ... not officially
// maintained" there. Next 16 still runs middleware.ts on the edge runtime; revisit
// when the adapter supports proxy.
import NextAuth from 'next-auth'
import { NextResponse } from 'next/server'
import { authConfig } from './lib/auth.config'

const { auth } = NextAuth(authConfig)

// Removed page -> where its old URL now goes. Keys use the trailing-slash
// form, since next.config.ts (trailingSlash: true) normalizes to it before
// this middleware sees the request.
const RETIRED_PAGES: Record<string, string> = {
  '/testimonials/': '/',
}

export default auth((request) => {
  // /admin/* auth gate. Checked explicitly here (via `request.auth`, which
  // the auth() wrapper attaches) rather than through callbacks.authorized —
  // see the comment in lib/auth.config.ts for why that callback is never
  // invoked in this wrapped-function middleware form.
  //
  // next.config.ts sets trailingSlash: true, so the canonical path here is
  // "/admin/login/", not "/admin/login" — comparisons and redirect targets
  // both need the trailing slash, or a redirect to the slash-less form
  // immediately bounces into another trailing-slash redirect (a loop).
  const path = request.nextUrl.pathname
  const isAdminRoute = path.startsWith('/admin')
  const isPublicAdminRoute =
    path === '/admin/login/' ||
    path.startsWith('/admin/api/auth') ||
    path.startsWith('/admin/api/images') ||
    path.startsWith('/admin/api/enquiries')

  if (isAdminRoute && !isPublicAdminRoute) {
    const isLoggedIn = !!request.auth?.user
    const isLoginPage = path === '/admin/login/'
    if (!isLoggedIn && !isLoginPage) {
      return NextResponse.redirect(new URL('/admin/login/', request.nextUrl.origin))
    }
    if (isLoggedIn && isLoginPage) {
      return NextResponse.redirect(new URL('/admin/', request.nextUrl.origin))
    }
  }

  // www.bougainvilla.co.in is provisioned (wrangler.jsonc routes) so it
  // resolves at all, but bougainvilla.co.in (no www) is the one canonical
  // URL — redirect rather than serving the same content at both, which
  // search engines treat as duplicate content.
  //
  // This used to be a next.config.ts `redirects()` entry, but OpenNext's
  // Cloudflare adapter doesn't interpolate the `:path*` parameter in that
  // config at runtime — every www visitor was redirected to the literal,
  // broken URL "https://bougainvilla.co.in/:path*" and hit a 404. Real
  // middleware logic (not a static redirect manifest) doesn't have that
  // problem, since it builds the target URL directly from the incoming
  // request instead of relying on path-token substitution.
  if (request.headers.get('host') === 'www.bougainvilla.co.in') {
    const url = request.nextUrl.clone()
    url.protocol = 'https'
    url.host = 'bougainvilla.co.in'
    return NextResponse.redirect(url, 308)
  }

  // Pages that were taken off the site. Search results and old shared links
  // still point at them, so send those visitors somewhere live instead of a
  // 404. Done here rather than in next.config.ts redirects() for the same
  // OpenNext reason as the www redirect above.
  const retiredTo = RETIRED_PAGES[path]
  if (retiredTo) {
    return NextResponse.redirect(new URL(retiredTo, request.nextUrl.origin), 308)
  }

  // Every page reads live content from the database on every request (see
  // lib/db/turso-http.ts) — there's no incremental/tag cache backend wired
  // up on this Cloudflare deployment to safely invalidate a CDN-level cache
  // when that content changes. Next still classifies some of these routes
  // as static at build time (nothing in them reads cookies/headers) and
  // attaches a year-long `s-maxage`, which Cloudflare's edge network holds
  // onto — a real incident: a stale cached page kept getting served to
  // some visitors long after the underlying bug was fixed and every
  // direct/uncached request confirmed healthy. Overriding the header here,
  // on every response, is a hard guarantee independent of how any
  // individual route happens to get classified.
  const response = NextResponse.next()
  response.headers.set('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate')

  // SITE_NOINDEX=1 marks a copy of the site that search engines must not list
  // next to the real one: the Vercel prototype shown to the client for
  // approval. A header rather than a robots.txt block, so crawlers can still
  // fetch the pages and see it. Never set on production (Cloudflare).
  if (process.env.SITE_NOINDEX === '1') {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow')
  }
  return response
})

export const config = {
  // Only page routes — not static assets under public/ (images, fonts, the
  // brochure PDF) or the app icons, which are genuinely immutable and should
  // stay cached.
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-icon\\.png|images/|fonts/|brochure\\.pdf).*)'],
}
