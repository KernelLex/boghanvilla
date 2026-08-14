'use server'

import { revalidatePath } from 'next/cache'
import { updateRow, deleteRow } from '@/lib/db/turso-http'

export async function toggleContacted(formData: FormData) {
  const id = String(formData.get('id'))
  const contacted = formData.get('contacted') === 'true'
  await updateRow('enquiries', id, { contacted: !contacted })
  revalidatePath('/admin/enquiries')
}

export async function deleteEnquiry(formData: FormData) {
  const id = String(formData.get('id'))
  await deleteRow('enquiries', id)
  revalidatePath('/admin/enquiries')
}
