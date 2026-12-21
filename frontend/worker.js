import { forwardApi } from './apiGateway.js'

export default {
  fetch(request, env) {
    return forwardApi(request, env)
  },
}
