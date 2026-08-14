'use server'

import { revalidatePath } from 'next/cache'
import { upsertSingleton } from '@/lib/db/turso-http'

function lines(v: FormDataEntryValue | null): string[] {
  return String(v ?? '').split('\n').map((s) => s.trim()).filter(Boolean)
}

export async function saveAboutContent(formData: FormData) {
  const values = {
    eyebrow: String(formData.get('eyebrow')).trim(),
    introParagraphs: lines(formData.get('introParagraphs')),
    heroImage: String(formData.get('heroImage') ?? '') || null,
    founderName: String(formData.get('founderName')).trim(),
    founderTitle: String(formData.get('founderTitle')).trim(),
    founderBioParagraphs: lines(formData.get('founderBioParagraphs')),
    highlights: lines(formData.get('highlights')),
  }

  await upsertSingleton('about_content', values)
  revalidatePath('/admin/about')
  revalidatePath('/about')
}
