import express from 'express'
import { createKernelProjectHost, kernelFailure } from '../services/dataKernel/projectHost.mjs'

const statusByCode = {
  INVALID_INPUT: 400, INVALID_JSON: 422, INVALID_OBJECT_SCHEMA: 422, INVALID_PROJECT_SCHEMA: 422,
  INVALID_CHAPTER_ORDER: 422, INVALID_CHAPTER_NOTES: 422, INVALID_NARRATIVE_SCHEMA: 422, NOT_FOUND: 404, PATH_ESCAPE_DENIED: 403,
  PROJECT_CLOSED: 409, PROJECT_CHANGED: 409, PROJECT_LAYOUT_UNSUPPORTED: 409, CONFLICT: 409,
  INDEX_VERSION_UNSUPPORTED: 409, FILE_TOO_LARGE: 413, WRITE_PENDING: 503
}

const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
const loopbackPeer = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function isLocalRequest(req, trustedOrigin) {
  const host = req.get('host')
  if (!host || !loopbackPeer.has(req.socket.remoteAddress) || req.get('forwarded') ||
      req.get('x-forwarded-for') || req.get('x-forwarded-host') || req.get('sec-fetch-site') === 'cross-site') return false
  try {
    const authority = new URL('http://' + host)
    if (!loopback.has(authority.hostname) || authority.host !== host.toLowerCase()) return false
    const origin = req.get('origin')
    if (origin && origin !== authority.origin && origin !== trustedOrigin) return false
    return Boolean(req.is('application/json'))
  } catch {
    return false
  }
}

export function createKernelRouter({ root, userRoot, publicDeployment = false, trustedOrigin } = {}) {
  const router = express.Router()
  const host = createKernelProjectHost({ userRoot })
  const send = (res, result) => res.status(result.ok ? 200 : statusByCode[result.error.code] || 500).json(result)
  let opened = false
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (publicDeployment || !isLocalRequest(req, trustedOrigin)) {
      return res.status(403).json(kernelFailure('LOCAL_ONLY', 'Data Kernel HTTP is restricted to the local application'))
    }
    if (!root) return res.status(503).json(kernelFailure('PROJECT_NOT_CONFIGURED', 'Set PINAX_KERNEL_PROJECT_ROOT to a Data Kernel project'))
    next()
  })
  for (const kind of ['query', 'command']) {
    router.post('/' + kind, (req, res) => {
      if (!opened) {
        const result = host.open(root)
        if (!result.ok) return send(res, result)
        opened = true
      }
      return send(res, host.dispatch(kind, req.body))
    })
  }
  return {
    router,
    close() {
      opened = false
      host.close()
    }
  }
}
