// One-time (re-runnable) seed: reads the real current content straight from
// lib/content/*.ts and inserts it into the database, so a fresh Turso
// database starts populated with real data instead of empty.
//
// Usage: npx tsx scripts/seed.ts   (needs TURSO_DATABASE_URL/TURSO_AUTH_TOKEN in .env.local)
import { config } from 'dotenv'
config({ path: '.env.local' })

import { insertRow, upsertSingleton } from '../lib/db/turso-http'

import { getVenues } from '../lib/content/venues'
import { getRoomTypes } from '../lib/content/roomTypes'
import { getFaqItems } from '../lib/content/faq'
import { getLocations } from '../lib/content/locations'
import { getBlogPosts } from '../lib/content/blog'
import { getHomeContent } from '../lib/content/home'
import { getAboutContent } from '../lib/content/about'
import { getSiteSettings } from '../lib/content/siteSettings'

async function seedVenues() {
  const rows = await getVenues()
  for (const [i, v] of rows.entries()) {
    await insertRow('venues', {
      id: crypto.randomUUID(),
      slug: v.slug, name: v.name, tagline: v.tagline, subtitle: v.subtitle,
      description: v.description, seated: v.seated, floating: v.floating, cover: v.cover,
      highlights: v.highlights, galleryWithDecor: v.galleryWithDecor, galleryWithoutDecor: v.galleryWithoutDecor,
      order: i,
    })
  }
  console.log(`  seeded ${rows.length} venues`)
}

async function seedRoomTypes() {
  const rows = await getRoomTypes()
  for (const [i, r] of rows.entries()) {
    await insertRow('room_types', {
      id: crypto.randomUUID(),
      name: r.name, description: r.description, photo: r.photo, quantity: r.quantity, capacity: r.capacity,
      order: i,
    })
  }
  console.log(`  seeded ${rows.length} room types`)
}

async function seedFaq() {
  const rows = await getFaqItems()
  for (const [i, item] of rows.entries()) {
    await insertRow('faq_items', { id: crypto.randomUUID(), question: item.question, answer: item.answer, order: i })
  }
  console.log(`  seeded ${rows.length} FAQ items`)
}

async function seedLocations() {
  const rows = await getLocations()
  for (const l of rows) {
    await insertRow('location_pages', {
      id: crypto.randomUUID(),
      slug: l.slug, metaTitle: l.metaTitle, metaDescription: l.metaDescription, h1: l.h1,
      subheading: l.subheading ?? null, blocks: l.blocks, isPillar: !!l.isPillar,
    })
  }
  console.log(`  seeded ${rows.length} location pages`)
}

async function seedBlog() {
  const rows = await getBlogPosts()
  for (const p of rows) {
    await insertRow('blog_posts', {
      id: crypto.randomUUID(),
      slug: p.slug, title: p.title, metaDescription: p.metaDescription, targetKeyword: p.targetKeyword ?? null,
      author: p.author, authorRole: p.authorRole, publishedAt: new Date(p.publishedAt),
      featuredImage: p.featuredImage, excerpt: p.excerpt, blocks: p.blocks, status: 'published',
    })
  }
  console.log(`  seeded ${rows.length} blog posts`)
}

async function seedHome() {
  const h = await getHomeContent()
  await upsertSingleton('home_content', { ...h })
  console.log('  seeded home content')
}

async function seedAbout() {
  const a = await getAboutContent()
  await upsertSingleton('about_content', { ...a })
  console.log('  seeded about content')
}

async function seedSiteSettings() {
  const s = await getSiteSettings()
  await upsertSingleton('site_settings', { ...s })
  console.log('  seeded site settings')
}

async function main() {
  console.log('Seeding from lib/content/*.ts ...')
  await seedVenues()
  await seedRoomTypes()
  await seedFaq()
  await seedLocations()
  await seedBlog()
  await seedHome()
  await seedAbout()
  await seedSiteSettings()
  console.log('Done. Note: this appends — re-running will duplicate rows for id-per-row tables (venues, room types, FAQ, locations, blog). Clear those tables first if re-seeding from scratch.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
