const backendPath = /^\/(api|health|media)\//

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!backendPath.test(url.pathname)) return env.ASSETS.fetch(request)

    const upstream = URL.canParse(env.API_ORIGIN) ? new URL(env.API_ORIGIN) : null
    if (!upstream || upstream.protocol !== 'https:' || upstream.username || upstream.password || upstream.origin === url.origin) {
      return Response.json({ error: { code: 'backend_unconfigured', message: 'The API origin is unavailable.' } }, { status: 503 })
    }

    upstream.pathname = url.pathname
    upstream.search = url.search
    upstream.hash = ''
    const upstreamRequest = new Request(upstream, request)
    upstreamRequest.headers.delete('Host')

    try {
      return await fetch(upstreamRequest, { redirect: 'manual', cache: 'no-store' })
    } catch {
      return Response.json({ error: { code: 'backend_unavailable', message: 'Could not reach the API.' } }, { status: 502 })
    }
  },
}
