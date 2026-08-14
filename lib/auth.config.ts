import type { NextAuthConfig } from 'next-auth'

// Edge-safe half of the Auth.js config: no providers, so nothing here pulls
// in bcryptjs or touches the database. This is the only config middleware.ts
// is allowed to import for the /admin auth check — bcryptjs uses Node-only
// APIs that don't reliably bundle for every edge-ish runtime. The full
// config (lib/auth.ts) adds the Credentials provider on top of this and is
// only ever imported from Server Actions/route handlers.
//
// No `callbacks.authorized` here on purpose: that callback only gets
// auto-invoked when `auth` itself is exported as the middleware
// (`export { auth as middleware }`). middleware.ts instead wraps a custom
// function (`auth((request) => {...})`) to also handle the www redirect and
// cache headers on every request — in that form Auth.js does NOT consult
// `authorized`, so the /admin gate is checked explicitly there via
// `request.auth` instead.
export const authConfig = {
  providers: [],
  pages: { signIn: '/admin/login' },
  session: { strategy: 'jwt' },
  trustHost: true,
} satisfies NextAuthConfig
