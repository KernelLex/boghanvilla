'use server'

import { revalidatePath } from 'next/cache'
import { updateRow } from '@/lib/db/turso-http'

type FieldType = 'text' | 'list' | 'number' | 'image'

// Allow-list per table — the field name arrives from a postMessage sent by
// the public site's EditBridge script, so it's treated as untrusted input
// even though only this admin UI can trigger it. Field id format on the
// wire: "<table>:<id>.<column>", e.g. "venue:9e1f...ab.name" or
// "home:singleton.heroHeadline" for the singleton tables.
const TABLES: Record<string, { table: string; revalidate: string; fields: Record<string, FieldType> }> = {
  home: {
    table: 'home_content', revalidate: '/',
    fields: {
      heroSubtitleLeft: 'text', heroSubtitleRight: 'text', heroEyebrow: 'text', heroHeadline: 'text', heroParagraph: 'text', heroFeatureLine: 'text',
      introHeadline: 'text', introParagraph: 'text',
      founderEyebrow: 'text', founderParagraphs: 'list', founderQuote: 'text', founderImage: 'image',
      highlights: 'list',
      whyHeadline: 'text', whyParagraphs: 'list', whyCouplesChooseHeadline: 'text', whyCouplesChoose: 'list',
      eventsWeHostHeadline: 'text', eventsWeHost: 'list',
      signatureExperiencesHeadline: 'text',
      locationBlurbHeadline: 'text', locationBlurbQuote: 'text',
    },
  },
  about: {
    table: 'about_content', revalidate: '/about',
    fields: {
      eyebrow: 'text', introParagraphs: 'list', heroImage: 'image',
      founderName: 'text', founderTitle: 'text', founderBioParagraphs: 'list', highlights: 'list',
    },
  },
  siteSettings: {
    table: 'site_settings', revalidate: '/',
    fields: { address: 'text', phone: 'text', email: 'text', instagramHandle: 'text' },
  },
  venue: {
    table: 'venues', revalidate: '/venues',
    fields: { name: 'text', tagline: 'text', subtitle: 'text', description: 'list', cover: 'image', seated: 'number', floating: 'number' },
  },
  roomType: {
    table: 'room_types', revalidate: '/luxury-stays',
    fields: { name: 'text', description: 'text', photo: 'image', capacity: 'text', quantity: 'number' },
  },
  faq: {
    table: 'faq_items', revalidate: '/faq',
    fields: { question: 'text', answer: 'text' },
  },
}

function parseValue(type: FieldType, raw: string): unknown {
  switch (type) {
    case 'list':
      return raw.split('\n').map((s) => s.trim()).filter(Boolean)
    case 'number':
      return Number(raw) || 0
    default:
      return raw
  }
}

export async function updateField(formData: FormData) {
  const field = String(formData.get('field') ?? '')
  const value = String(formData.get('value') ?? '')

  const m = field.match(/^([a-zA-Z]+):([^.]+)\.([a-zA-Z]+)$/)
  if (!m) throw new Error('Malformed field id: ' + field)
  const [, tableKey, id, column] = m

  const spec = TABLES[tableKey]
  if (!spec) throw new Error('Unknown table: ' + tableKey)
  const fieldType = spec.fields[column]
  if (!fieldType) throw new Error('Field is not editable here: ' + field)

  await updateRow(spec.table, id, { [column]: parseValue(fieldType, value) })

  revalidatePath(spec.revalidate)
}
