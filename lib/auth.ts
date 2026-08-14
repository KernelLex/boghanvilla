import NextAuth from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import { compare } from 'bcryptjs'
import { authConfig } from './auth.config'
import { query } from './db/turso-http'

// Full config — adds the Credentials provider (and its bcryptjs dependency)
// on top of the edge-safe authConfig. Only import this from Server Actions/
// route handlers, never from middleware.ts.
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        const email = typeof credentials?.email === 'string' ? credentials.email.trim().toLowerCase() : ''
        const password = typeof credentials?.password === 'string' ? credentials.password : ''
        if (!email || !password) return null

        const rows = await query('SELECT id, email, password_hash FROM admin_users WHERE email = ? LIMIT 1', [email])
        const user = rows[0]
        if (!user) return null

        const valid = await compare(password, user.password_hash as string)
        if (!valid) return null

        return { id: user.id as string, email: user.email as string }
      },
    }),
  ],
})
