import { Router } from 'express'
import { createKnowledgeRuntime } from '../services/knowledgeRuntime.js'
import { registeredProject, withKernelProject } from '../services/dataKernel/projectAccess.mjs'
import { isRelativePath, kernelError } from '../services/dataKernel/files.mjs'
import { KNOWLEDGE_READ_VERBS } from '../../shared/kitProtocolPlane.js'

function requestArgs(verb, body, project) {
  const args = {}
  if (project) args.project = project.manifest.projectId
  if (verb === 'kb_read') {
    const ref = String(body.ref || '').trim()
    if (ref.length > 1000 || !isRelativePath(ref)) throw kernelError('INVALID_REF', '请使用检索结果里的卡片引用。')
    args.ref = ref
    if (Number.isInteger(body.maxChars) && body.maxChars > 0) args.max_chars = Math.min(body.maxChars, 20000)
  } else {
    const q = String(body.q || '').trim()
    if (!q) throw kernelError('INVALID_QUERY', '检索词不能为空。')
    args.q = q.slice(0, 2000)
    if (Number.isInteger(body.k) && body.k > 0) args.k = Math.min(body.k, 30)
    if (verb === 'kb_search' && body.dir) args.dir = String(body.dir).trim().slice(0, 100)
    if (verb === 'worldbook_search') {
      if (!project) throw kernelError('INVALID_PROJECT_ID', '请先打开作品。')
      Object.assign(args, { cat: body.cat, worldbookId: body.worldbookId, worldbookRevision: body.worldbookRevision })
    }
  }
  return args
}

const errors = {
  INVALID_REF: 400, INVALID_QUERY: 400, INVALID_PROJECT_ID: 400, INVALID_INPUT: 400,
  PROJECT_NOT_REGISTERED: 404, NOT_FOUND: 404, CONFLICT: 409, PROJECT_CHANGED: 409, STALE_INDEX: 409
}

export function createKnowledgeRouter({ runtime = createKnowledgeRuntime() } = {}) {
  const router = Router()
  router.use((_req, res, next) => {
    if (process.env.PINAX_PUBLIC_ORIGINS?.trim() || process.env.PINAX_PROXY_SECRET) {
      return res.status(403).json({ error: { code: 'ERR_LOCAL_ONLY', message: '项目知识检索仅限本机使用。' } })
    }
    res.setHeader('cache-control', 'no-store')
    next()
  })
  for (const verb of KNOWLEDGE_READ_VERBS) {
    router.post('/' + verb.replace('_', '-'), async (req, res) => {
      const controller = new AbortController()
      const abort = () => controller.abort()
      res.once('close', abort)
      try {
        const body = req.body || {}
        const id = String(body.projectId || body.bookId || '').trim()
        if (body.bookId && id !== body.bookId) throw kernelError('INVALID_PROJECT_ID', '作品与检索范围不一致。')
        const project = id ? registeredProject(id) : null
        const args = requestArgs(verb, body, project)
        if (verb === 'worldbook_search') {
          return res.json(withKernelProject(project, query => query('object.search', args)))
        }
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])
        const result = await runtime.run(verb, args, project, { signal })
        if (body.indexRevision && body.indexRevision !== result.coverage.indexRevision) {
          throw kernelError('STALE_INDEX', '资料已变化，请重新检索。')
        }
        if (project && registeredProject(id).root !== project.root) throw kernelError('PROJECT_CHANGED', '本书绑定已变化，请重新检索。')
        res.json(result)
      } catch (error) {
        const code = error.code || 'KNOWLEDGE_UNAVAILABLE'
        res.status(error.status || errors[code] || 503).json({ error: { code, message: error.message } })
      } finally {
        res.removeListener('close', abort)
      }
    })
  }
  return router
}
