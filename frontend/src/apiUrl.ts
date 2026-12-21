const configured = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')
const apiBase = configured.endsWith('/api') ? configured : `${configured}/api`
const serviceBase = apiBase.slice(0, -'/api'.length)

export function apiUrl(path: string): string {
  const rooted = path.startsWith('/') ? path : `/${path}`
  if (/^\/api(?:\/|\?|$)/.test(rooted)) {
    return `${apiBase}${rooted.slice('/api'.length)}`
  }
  return `${serviceBase}${rooted}`
}
