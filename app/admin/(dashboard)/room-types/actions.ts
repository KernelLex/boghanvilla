'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { insertRow, updateRow, deleteRow } from '@/lib/db/turso-http'

export async function saveRoomType(formData: FormData) {
  const id = String(formData.get('id'))
  const isNew = id === 'new'

  const values = {
    name: String(formData.get('name')).trim(),
    description: String(formData.get('description')).trim(),
    photo: String(formData.get('photo') ?? '') || null,
    quantity: Number(formData.get('quantity')) || 0,
    capacity: String(formData.get('capacity')).trim(),
    order: Number(formData.get('order')) || 0,
  }

  if (isNew) {
    await insertRow('room_types', { id: crypto.randomUUID(), ...values })
  } else {
    await updateRow('room_types', id, values)
  }

  revalidatePath('/admin/room-types')
  redirect('/admin/room-types/')
}

export async function deleteRoomType(formData: FormData) {
  const id = String(formData.get('id'))
  await deleteRow('room_types', id)
  revalidatePath('/admin/room-types')
  redirect('/admin/room-types/')
}
