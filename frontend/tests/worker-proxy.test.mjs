import assert from 'node:assert/strict'
import test from 'node:test'
import worker from '../worker.mjs'

test('forwards an API request and returns the session cookie and redirect', async (t) => {
  const origin = 'https://clogo.example.com'
  const cookie = 'cloudpath_session=example; Path=/api/v1; Secure; HttpOnly; SameSite=Lax'
  const forwarded = t.mock.method(globalThis, 'fetch', async (request, options) => {
    assert.equal(request.url, 'https://backend.example.com/api/v1/auth/login?source=admin')
    assert.equal(request.method, 'POST')
    assert.equal(request.headers.get('origin'), origin)
    assert.equal(request.headers.get('cookie'), 'cloudpath_session=previous')
    assert.deepEqual(await request.json(), { email: 'admin@example.com' })
    assert.deepEqual(options, { redirect: 'manual', cache: 'no-store' })
    return new Response(null, { status: 303, headers: { 'Set-Cookie': cookie, Location: '/admin' } })
  })
  const request = new Request(origin + '/api/v1/auth/login?source=admin', {
    method: 'POST',
    body: JSON.stringify({ email: 'admin@example.com' }),
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: 'cloudpath_session=previous' },
  })

  const response = await worker.fetch(request, { API_ORIGIN: 'https://backend.example.com' })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/admin')
  assert.equal(response.headers.get('set-cookie'), cookie)
  assert.equal(forwarded.mock.callCount(), 1)
})

test('serves frontend routes from its static assets', async () => {
  const request = new Request('https://clogo.example.com/admin')
  const env = { ASSETS: { fetch: async (assetRequest) => {
    assert.equal(assetRequest, request)
    return new Response('frontend')
  } } }

  const response = await worker.fetch(request, env)
  assert.equal(await response.text(), 'frontend')
})
