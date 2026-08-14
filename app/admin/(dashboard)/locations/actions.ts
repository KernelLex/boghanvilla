'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { insertRow, updateRow, deleteRow } from '@/lib/db/turso-http'
import type { ContentBlock } from '@/lib/content/blocks'

export async function saveLocationPage(formData: FormData) {
  const id = String(formData.get('id'))
  const isNew = id === 'new'

  let blocks: ContentBlock[] = []
  try {
    blocks = JSON.parse(String(formData.get('blocks') ?? '[]'))
  } catch {
    blocks = []
  }

  const values = {
    slug: String(formData.get('slug')).trim(),
    metaTitle: String(formData.get('metaTitle')).trim(),
    metaDescription: String(formData.get('metaDescription')).trim(),
    h1: String(formData.get('h1')).trim(),
    subheading: String(formData.get('subheading') ?? '').trim() || null,
    blocks,
    isPillar: formData.get('isPillar') === 'on',
  }

  if (isNew) {
    await insertRow('location_pages', { id: crypto.randomUUID(), ...values })
  } else {
    await updateRow('location_pages', id, values)
  }

  revalidatePath('/admin/locations')
  redirect('/admin/locations/')
}

export async function deleteLocationPage(formData: FormData) {
  const id = String(formData.get('id'))
  await deleteRow('location_pages', id)
  revalidatePath('/admin/locations')
  redirect('/admin/locations/')
}
