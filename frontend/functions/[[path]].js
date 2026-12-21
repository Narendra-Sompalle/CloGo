import { forwardApi } from '../apiGateway.js'

export function onRequest({ request, env }) {
  return forwardApi(request, env)
}
