import { getCloudflareContext } from '@opennextjs/cloudflare'

// Replaces the old @netlify/blobs-backed storage now that admin lives in
// this Worker instead of on Netlify. KV's 25MiB per-value limit is far
// more than any real photo needs; contentType rides along as KV metadata,
// the same role Blobs' metadata option played.
async function kv() {
  const { env } = await getCloudflareContext({ async: true })
  const namespace = env.IMAGES_KV
  if (!namespace) throw new Error('IMAGES_KV binding is not configured (see wrangler.jsonc).')
  return namespace
}

export async function putImage(key: string, data: ArrayBuffer, contentType: string): Promise<void> {
  const store = await kv()
  await store.put(key, data, { metadata: { contentType } })
}

export async function getImage(key: string): Promise<{ data: ArrayBuffer; contentType: string } | null> {
  const store = await kv()
  const result = await store.getWithMetadata(key, 'arrayBuffer')
  if (!result.value) return null
  const contentType = (result.metadata as { contentType?: string } | null)?.contentType ?? 'application/octet-stream'
  return { data: result.value, contentType }
}
