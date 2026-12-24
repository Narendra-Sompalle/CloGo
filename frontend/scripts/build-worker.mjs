import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const publicApiUrl = process.env.VITE_API_BASE_URL?.trim()
const api = publicApiUrl && URL.canParse(publicApiUrl) ? new URL(publicApiUrl) : null
if (publicApiUrl && (!api || api.protocol !== 'https:' || api.username || api.password || api.pathname !== '/' || api.search || api.hash)) {
  throw new Error('Use the public HTTPS API origin for VITE_API_BASE_URL in a Worker build.')
}

const result = spawnSync('npm run build', {
  cwd: new URL('../', import.meta.url),
  env: { ...process.env, VITE_API_BASE_URL: '' },
  shell: true,
  stdio: 'inherit',
})
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)

const output = new URL('../.wrangler/', import.meta.url)
mkdirSync(output, { recursive: true })
writeFileSync(new URL('worker-entry.mjs', output), `import worker from '../worker.mjs'

export default {
  fetch(request, env) {
    return worker.fetch(request, { ...env, API_ORIGIN: env.API_ORIGIN || ${JSON.stringify(api?.origin ?? '')} })
  },
}
`)
