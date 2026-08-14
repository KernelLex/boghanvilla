'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { insertRow, updateRow, deleteRow } from '@/lib/db/turso-http'
import type { ContentBlock } from '@/lib/content/blocks'

export async function saveBlogPost(formData: FormData) {
  const id = String(formData.get('id'))
  const isNew = id === 'new'

  let blocks: ContentBlock[] = []
  try {
    blocks = JSON.parse(String(formData.get('blocks') ?? '[]'))
  } catch {
    blocks = []
  }

  const publishedAtRaw = String(formData.get('publishedAt') ?? '')

  const values = {
    slug: String(formData.get('slug')).trim(),
    title: String(formData.get('title')).trim(),
    metaDescription: String(formData.get('metaDescription')).trim(),
    targetKeyword: String(formData.get('targetKeyword') ?? '').trim() || null,
    author: String(formData.get('author')).trim(),
    authorRole: String(formData.get('authorRole')).trim(),
    publishedAt: publishedAtRaw ? new Date(publishedAtRaw) : new Date(),
    featuredImage: String(formData.get('featuredImage') ?? '') || null,
    excerpt: String(formData.get('excerpt')).trim(),
    blocks,
    status: (formData.get('status') === 'published' ? 'published' : 'draft') as 'draft' | 'published',
  }

  if (isNew) {
    await insertRow('blog_posts', { id: crypto.randomUUID(), ...values })
  } else {
    await updateRow('blog_posts', id, values)
  }

  revalidatePath('/admin/blog')
  redirect('/admin/blog/')
}

export async function deleteBlogPost(formData: FormData) {
  const id = String(formData.get('id'))
  await deleteRow('blog_posts', id)
  revalidatePath('/admin/blog')
  redirect('/admin/blog/')
}
