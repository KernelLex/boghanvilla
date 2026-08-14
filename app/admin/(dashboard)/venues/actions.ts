'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { insertRow, updateRow, deleteRow } from '@/lib/db/turso-http'

function lines(v: FormDataEntryValue | null): string[] {
  return String(v ?? '').split('\n').map((s) => s.trim()).filter(Boolean)
}

export async function saveVenue(formData: FormData) {
  const id = String(formData.get('id'))
  const isNew = id === 'new'

  const values = {
    slug: String(formData.get('slug')).trim(),
    name: String(formData.get('name')).trim(),
    tagline: String(formData.get('tagline')).trim(),
    subtitle: String(formData.get('subtitle') ?? '').trim() || null,
    description: lines(formData.get('description')),
    seated: Number(formData.get('seated')) || 0,
    floating: Number(formData.get('floating')) || 0,
    cover: String(formData.get('cover') ?? '') || null,
    highlights: lines(formData.get('highlights')),
    galleryWithDecor: lines(formData.get('galleryWithDecor')),
    galleryWithoutDecor: lines(formData.get('galleryWithoutDecor')),
    order: Number(formData.get('order')) || 0,
  }

  if (isNew) {
    await insertRow('venues', { id: crypto.randomUUID(), ...values })
  } else {
    await updateRow('venues', id, values)
  }

  revalidatePath('/admin/venues')
  redirect('/admin/venues/')
}

export async function deleteVenue(formData: FormData) {
  const id = String(formData.get('id'))
  await deleteRow('venues', id)
  revalidatePath('/admin/venues')
  redirect('/admin/venues/')
}
