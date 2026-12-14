import { modelRequestContext } from './services/requestModelContext.js'
import './loadEnv.js' // 最先执行: 加载 server/.env 到 process.env
import express from 'express'
import cors from 'cors'
import { createPublicAccessGuard } from './publicAccessGuard.js'
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import { fileURLToPath } from 'url'
import { dirname, join, resolve } from 'path'
import gameRouter from './routes/game.js'
import eventsRouter from './routes/events.js'
import configRouter from './routes/config.js'
import chatRouter from './routes/chat.js'
import generateRouter from './routes/generate.js'
import preferencesRouter from './routes/preferences.js'
import advisorRouter from './routes/advisor.js'
import roomsRouter from './routes/rooms.js'
import createMediaRouter from './routes/media.js'
import createImageRouter from './routes/image.js'
import researchRouter from './routes/research.js'
import { createKnowledgeRouter } from './routes/knowledge.js'
import { createKernelRouter } from './routes/kernel.js'
import { startStoryAgentRuntime } from './services/storyAgentRuntime.js'
import { createStoryAgentRouter } from './routes/storyagent.js'
import { createCollaborationRouter } from './routes/collaboration.js'
import { setupWebSocket } from './realtime/wsHandler.js'
import { isCollaborationUpgradeOriginAllowed, setupCollaborationRelay } from './realtime/v2/relayHandler.js'
import { CollaborationRateLimiter } from './realtime/v2/security.js'
import { createCollaborationMaintenanceScheduler } from './realtime/v2/maintenanceScheduler.js'
import { SqliteCollaborationRepository } from './repositories/collaboration/SqliteCollaborationRepository.js'
import { COLLABORATION_LIMITS } from '../shared/collaboration/constants.js'
import { startCleanupInterval, stopCleanupInterval } from './realtime/RoomRegistry.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const storyAgentRuntime = await startStoryAgentRuntime()
const app = express()
const PORT = process.env.PORT || 3001
const collaborationEnabled = process.env.COLLABORATION_V2_ENABLED === 'true'
let collaborationRepository = null
let collaborationRelay = null
const collaborationAllowedOrigins = String(process.env.COLLABORATION_ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean)
if (collaborationEnabled) {
  const filename = process.env.COLLABORATION_SQLITE_PATH
  const secretPepper = process.env.COLLABORATION_SECRET_PEPPER
  if (!filename || !secretPepper) throw new Error('collaboration-v2-requires-sqlite-path-and-secret-pepper')
  collaborationRepository = new SqliteCollaborationRepository({ filename, secretPepper })
}

process.on('uncaughtException', (error) => {
  console.error('[Server] uncaughtException:', error)
})

process.on('unhandledRejection', (reason) => {
  console.error('[Server] unhandledRejection:', reason)
})

app.use('/api', createPublicAccessGuard())
const publicOrigins = String(process.env.PINAX_PUBLIC_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
const corsMiddleware = cors(publicOrigins.length ? { origin: publicOrigins } : undefined)
// MCP 是给本机 Agent 的接口，不面向浏览器：跳过全局 CORS，避免浏览器跨源探活拿到放行信号。
// 用前缀判定而不是全等：将来挂 /mcp/sse 之类子路径时也不会漏掉这层例外。
const isMcpPath = (pathname) => pathname === '/mcp' || pathname.startsWith('/mcp/')
app.use((req, res, next) => (isMcpPath(req.path) ? next() : corsMiddleware(req, res, next)))
if (collaborationRepository) app.use('/api/collaboration', createCollaborationRouter({
  repository: collaborationRepository,
  allowedOrigins: collaborationAllowedOrigins,
  onMembersInvalidated: result => collaborationRelay?.invalidateMembers(result)
}))
app.use(express.json({ limit: '16mb' }))
app.use(['/api/chat', '/api/generate', '/api/advisor', '/api/storyagent'], modelRequestContext)

const mediaRouter = createMediaRouter()
const imageRouter = createImageRouter()
app.use(roomsRouter)
app.use('/api/game', gameRouter)
app.use('/api/events', eventsRouter)
app.use('/api/config', configRouter)
app.use('/api/chat', chatRouter)
app.use('/api/generate', generateRouter)
app.use('/api/preferences', preferencesRouter)
app.use('/api/advisor', advisorRouter)
app.use('/api/research', researchRouter)
const kernelApi = createKernelRouter({
  root: process.env.PINAX_KERNEL_PROJECT_ROOT,
  trustedOrigin: process.env.PINAX_KERNEL_LOCAL_ORIGIN,
  publicDeployment: Boolean(publicOrigins.length || process.env.PINAX_PROXY_SECRET)
})
app.use('/api/kernel', kernelApi.router)
app.use('/api/knowledge', createKnowledgeRouter())
app.use('/api/storyagent', createStoryAgentRouter())
app.use(mediaRouter)
app.use(imageRouter)

// MCP 本机入口：动态加载，SDK 缺失或加载失败不影响既有服务启动。
app.all(['/mcp', '/mcp/'], async (req, res) => {
  try {
    const { handleMcpHttp } = await import('./mcp/http.js')
    await handleMcpHttp(req, res)
  } catch (error) {
    if (!res.headersSent) res.status(503).json({ ok: false, code: 'ERR_MCP_UNAVAILABLE', message: error.message })
  }
})

app.use(express.static(join(__dirname, '../dist')))

// 用户手册静态资源 — DocsViewer 通过 /docs/user-manual/manifest.json 拿章节清单,
// 通过 /docs/user-manual/<file>.md 拿章节正文。maxAge 5min + ETag 让前端可缓存。
app.use(
  '/docs/user-manual',
  express.static(join(__dirname, '../docs/user-manual'), {
    maxAge: '5m',
    etag: true,
    fallthrough: true,
    setHeaders(res) {
      // 让 manifest.json 也走缓存, 但避免被 CDN / 浏览器长期钉死
      res.setHeader('Cache-Control', 'public, max-age=300')
    }
  })
)

// SPA fallback for Vue Router history mode — must come after /api routes
// /mcp/ 排除在外：MCP 子路径不是前端路由，落进 SPA 兜底会回 index.html(200)，
// 对 Agent 客户端是极难诊断的失败模式；宁可 404。
app.use(/^\/(?!api\/|ws\/|mcp\/).*/, (req, res) => {
  res.sendFile(join(__dirname, '../dist/index.html'))
})

// 全局错误兜底（必须在所有路由之后）：body 解析失败/超限等走这里，统一 JSON 而不是
// Express 默认 HTML——前端 .json().catch() 至少能拿到结构化错误。
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  const clientError = error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large' || error?.status === 400
  res.status(clientError ? 400 : 500).json({ error: 'ERR_REQUEST', message: error?.message || '请求处理失败' })
})

const server = createServer(app)

const wss = new WebSocketServer({ noServer: true })
setupWebSocket(wss)
const collaborationWss = collaborationEnabled ? new WebSocketServer({ noServer: true, maxPayload: COLLABORATION_LIMITS.wsMaxPayloadBytes }) : null
collaborationRelay = collaborationWss ? setupCollaborationRelay(collaborationWss, { repository: collaborationRepository, rateLimiter: new CollaborationRateLimiter() }) : null
const collaborationMaintenance = collaborationRepository ? createCollaborationMaintenanceScheduler({
  repository: collaborationRepository,
  onRoomEvents: (roomId, events) => collaborationRelay?.broadcastEvents(roomId, events),
  onMembersInvalidated: result => collaborationRelay?.invalidateMembers(result),
  onRoomsInvalidated: roomIds => collaborationRelay?.invalidateRooms(roomIds),
  onSweepConnections: () => collaborationRelay?.sweepInactiveConnections()
}) : null

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname === '/ws/collaboration' && collaborationWss) {
    if (!isCollaborationUpgradeOriginAllowed(request, collaborationAllowedOrigins)) return socket.destroy()
    collaborationWss.handleUpgrade(request, socket, head, (ws) => collaborationWss.emit('connection', ws, request))
  } else if (url.pathname.startsWith('/ws/rooms')) {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request)
    })
  } else {
    socket.destroy()
  }
})

export function startServer(port = PORT) {
  if (server.listening) return server
  startCleanupInterval()
  collaborationMaintenance?.start()
  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`)
  })
  return server
}

export async function stopServer() {
  stopCleanupInterval()
  collaborationMaintenance?.stop()
  storyAgentRuntime?.closeAllConnections?.()
  storyAgentRuntime?.close?.()
  mediaRouter.mediaRuntime?.shutdown?.()
  for (const client of wss.clients) client.terminate()
  collaborationRelay?.close()
  await new Promise((resolveClose) => {
    if (!server.listening) return resolveClose()
    server.close(() => resolveClose())
  })
  collaborationRepository?.close()
  kernelApi.close()
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === resolve(__filename)
if (isDirectRun) {
  startServer()
  const shutdown = async (signal) => {
    console.warn(`[Server] received ${signal}, shutting down`)
    await stopServer()
  }
  process.once('SIGTERM', () => { void shutdown('SIGTERM') })
  process.once('SIGINT', () => { void shutdown('SIGINT') })
}

export { app, server, wss, collaborationWss, collaborationRepository, collaborationMaintenance, mediaRouter }
