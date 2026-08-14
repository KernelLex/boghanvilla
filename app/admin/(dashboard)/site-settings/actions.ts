'use server'

import { revalidatePath } from 'next/cache'
import { upsertSingleton } from '@/lib/db/turso-http'

export async function saveSiteSettings(formData: FormData) {
  const values = {
    address: String(formData.get('address')).trim(),
    mapsUrl: String(formData.get('mapsUrl')).trim(),
    phone: String(formData.get('phone')).trim(),
    email: String(formData.get('email')).trim(),
    instagramHandle: String(formData.get('instagramHandle')).trim(),
    instagramUrl: String(formData.get('instagramUrl')).trim(),
    footerTagline: String(formData.get('footerTagline')).trim(),
    bookTourEmailSubject: String(formData.get('bookTourEmailSubject')).trim(),
  }

  await upsertSingleton('site_settings', values)
  revalidatePath('/admin/site-settings')
  revalidatePath('/')
}
