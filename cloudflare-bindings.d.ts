// The Worker's own bindings (wrangler.jsonc), as seen through
// getCloudflareContext().env. `npm run cf:typegen` generates the complete,
// exact types into cloudflare-env.d.ts, but that file is git-ignored, so a
// clean checkout (the GitHub Actions deploy, the Vercel prototype) has only
// this declaration. Add each new binding here too.
interface CloudflareEnv {
  IMAGES_KV: KVNamespace
}
