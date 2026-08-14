'use server'

import { revalidatePath } from 'next/cache'
import { insertRow, updateRow, deleteRow } from '@/lib/db/turso-http'

export async function saveFaqItem(formData: FormData) {
  const id = String(formData.get('id'))
  const values = {
    question: String(formData.get('question')).trim(),
    answer: String(formData.get('answer')).trim(),
    order: Number(formData.get('order')) || 0,
  }

  if (id === 'new') {
    await insertRow('faq_items', { id: crypto.randomUUID(), ...values })
  } else {
    await updateRow('faq_items', id, values)
  }
  revalidatePath('/admin/faq')
}

export async function deleteFaqItem(formData: FormData) {
  const id = String(formData.get('id'))
  await deleteRow('faq_items', id)
  revalidatePath('/admin/faq')
}
