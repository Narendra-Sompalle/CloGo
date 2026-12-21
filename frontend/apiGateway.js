// Cloudflare entry points use the same routing for Workers assets and Pages.
export function forwardApi(request, env) {
  const incoming = new URL(request.url)
  const path = incoming.pathname
  const usePython = path === '/api/health' || path === '/health/live' ||
    path === '/health/ready' || path === '/api/v1/public/catalog' ||
    path.startsWith('/api/v1/ai/') ||
    /^\/api\/v1\/public\/courses\/[^/]+\/preview(?:\/ask)?$/.test(path) ||
    /^\/api\/v1\/(?:assessment-history|quiz-challenges)\/.+\/questions\/[^/]+\/explain$/.test(path)

  if (usePython && env.PYTHON_API) {
    return env.PYTHON_API.fetch(request)
  }
  if (env.API_ORIGIN) {
    const target = new URL(env.API_ORIGIN)
    if (target.protocol !== 'https:' || target.username || target.password ||
        target.origin === incoming.origin) {
      return Response.json({ error: 'Invalid API origin configuration' }, { status: 503 })
    }
    target.pathname = incoming.pathname
    target.search = incoming.search
    const forwarded = new Request(target, request)
    // Let the upstream see its own host and return OAuth redirects to the browser.
    forwarded.headers.delete('host')
    return fetch(forwarded, { redirect: 'manual' })
  }
  return Response.json({ error: 'API requires a configured backend origin' }, { status: 503 })
}
