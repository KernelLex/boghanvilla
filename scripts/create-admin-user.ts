// One-time: creates (or updates the password of) an admin login.
// Usage: npx tsx scripts/create-admin-user.ts <email> <password>
import { config } from 'dotenv'
config({ path: '.env.local' })

import { hash } from 'bcryptjs'
import { query, insertRow, updateRow } from '../lib/db/turso-http'

async function main() {
  const [email, password] = process.argv.slice(2)
  if (!email || !password) {
    console.error('Usage: npx tsx scripts/create-admin-user.ts <email> <password>')
    process.exit(1)
  }
  if (password.length < 8) {
    console.error('Password must be at least 8 characters.')
    process.exit(1)
  }

  const passwordHash = await hash(password, 12)
  const normalizedEmail = email.trim().toLowerCase()

  const existing = (await query('SELECT id FROM admin_users WHERE email = ? LIMIT 1', [normalizedEmail]))[0]
  if (existing) {
    await updateRow('admin_users', existing.id as string, { passwordHash })
    console.log(`Updated password for ${normalizedEmail}`)
  } else {
    await insertRow('admin_users', { id: crypto.randomUUID(), email: normalizedEmail, passwordHash, createdAt: new Date() })
    console.log(`Created admin user ${normalizedEmail}`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
