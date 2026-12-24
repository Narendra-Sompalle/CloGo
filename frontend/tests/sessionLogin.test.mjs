import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: new URL('../vite.config.ts', import.meta.url).pathname, server: { middlewareMode: true, hmr: false }, appType: 'custom' })
const { api, ApiError } = await vite.ssrLoadModule('/src/api.ts')
after(() => vite.close())

const credentials = { email: 'admin@example.com', password: 'test-password' }
const account = { id: 'admin-id', email: credentials.email, learner_id: 'learner-id', display_name: 'Admin', is_admin: true }
const loginResult = { user: account, expires_at: '2026-12-01T00:00:00Z' }
const unauthorized = message => Response.json({ error: { code: 'request_error', message } }, { status: 401 })

function mockRequests(t, responses) {
  const originalWindow = globalThis.window
  const requests = []
  const signOutEvents = []
  globalThis.window = new EventTarget()
  window.addEventListener('cloudpath:unauthorized', event => signOutEvents.push(event))
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(url)
    assert.equal(options.credentials, 'include')
    const response = responses.shift()
    assert.ok(response, `Unexpected request to ${url}`)
    return response
  })
  return { requests, signOutEvents }
}

test('invalid login rejects on the current form without a global sign-out event', async t => {
  const { requests, signOutEvents } = mockRequests(t, [unauthorized('Invalid email or password')])

  await assert.rejects(api.login(credentials), error => error instanceof ApiError && error.status === 401 && error.message === 'Invalid email or password')
  assert.deepEqual(requests, ['/api/v1/auth/login'])
  assert.deepEqual(signOutEvents, [])
})

test('login stays unsuccessful if the browser session cannot be restored', async t => {
  const { requests, signOutEvents } = mockRequests(t, [Response.json(loginResult), unauthorized('Authentication required')])

  await assert.rejects(api.login(credentials), error => error instanceof ApiError && error.status === 401 && error.code === 'session_unavailable')
  assert.deepEqual(requests, ['/api/v1/auth/login', '/api/v1/auth/me'])
  assert.deepEqual(signOutEvents, [])
})

test('login returns the account confirmed by the browser session', async t => {
  const confirmed = { ...account, display_name: 'Confirmed Admin' }
  const { requests, signOutEvents } = mockRequests(t, [Response.json(loginResult), Response.json(confirmed)])

  assert.deepEqual(await api.login(credentials), { ...loginResult, user: confirmed })
  assert.deepEqual(requests, ['/api/v1/auth/login', '/api/v1/auth/me'])
  assert.deepEqual(signOutEvents, [])
})

test('a protected API request still reports an expired session to the app', async t => {
  const { signOutEvents } = mockRequests(t, [unauthorized('Authentication required')])

  await assert.rejects(api.adminOverview(), error => error instanceof ApiError && error.status === 401)
  assert.equal(signOutEvents.length, 1)
})
