import { reviewTools } from './tools/reviewTools.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError
} from '@modelcontextprotocol/sdk/types.js'
import { projectTools } from './tools/projectTools.js'
import { chapterTools } from './tools/chapterTools.js'
import { worldbookTools } from './tools/worldbookTools.js'
import { outlineTools } from './tools/outlineTools.js'
import { agentTools } from './tools/agentTools.js'
import { expertTools } from './tools/expertTools.js'
import { writeTools } from './tools/writeTools.js'
import { importTools } from './tools/importTools.js'
import { knowledgeTools } from './tools/knowledgeTools.js'
import { catalogTools } from './tools/catalogTools.js'

export const MCP_SERVER_NAME = 'pinax-local'
export const MCP_SERVER_VERSION = '0.7.0'

export const tools = [
  ...projectTools,
  ...chapterTools,
  ...worldbookTools,
  ...outlineTools,
  ...agentTools,
  ...expertTools,
  ...writeTools,
  ...reviewTools,
  ...importTools,
  ...knowledgeTools,
  ...catalogTools
]
const reviewOnlyTools = tools.filter(tool =>
  tool.name === 'pinax_chapter_review_submit' ||
  (tool.annotations.readOnlyHint && /^(pinax_project_(list|open|context)|pinax_(chapter|worldbook)_(list|read)|pinax_outline_read)$/.test(tool.name))
)

const INSTRUCTIONS = [
  '用 pinax_project_list 定位本机作品。打开作品后按稳定 ID 读取章节、设定和大纲。',
  '用 pinax_project_catalog 搜索原稿和正式设定。用 pinax_chapter_read 分页读取原句并保留 contentHash。',
  '核对报告用 pinax_chapter_review_submit 提交原句和 findings。改稿用 pinax_chapter_write 提交提案。两者都需附上原稿 contentHash，保存到作品运行库。',
  '用 pinax_project_init 创建作品。目录导入先用 pinax_project_import 预览，确认后设 dryRun=false。单项导入使用 pinax_rule_write、pinax_worldbook_write 或 pinax_chapter_import。',
  '用 pinax_knowledge_search 检索公开关联或资料卡，pinax_project_index 检查资料卡索引。pinax_agent_ask 和 pinax_expert_invoke 提供只读问答。'
].join('\n')

function publicTool(tool) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: tool.annotations
  }
}

const schemaValidator = new AjvJsonSchemaValidator()
const validators = new Map(tools.map(tool => [tool.name, schemaValidator.getValidator(tool.inputSchema)]))

function textResult(payload, isError = false) {
  const object = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null
  return {
    content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }],
    ...(object ? { structuredContent: object } : {}),
    ...(isError ? { isError: true } : {})
  }
}

export function createPinaxMcpServer({ name = MCP_SERVER_NAME, version = MCP_SERVER_VERSION, advisorBaseUrl, reviewOnly = false } = {}) {
  const available = reviewOnly ? reviewOnlyTools : tools
  const toolsByName = new Map(available.map(tool => [tool.name, tool]))
  const server = new Server(
    { name, version },
    { capabilities: { tools: {} }, instructions: reviewOnly ? '读取已指定的作品、章节和设定。提交核对报告时使用 findings，逐条引用原句，并附上读取时取得的 contentHash。' : INSTRUCTIONS }
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: available.map(publicTool) }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = toolsByName.get(request.params?.name)
    if (!tool) {
      // MCP 规范：未知工具按协议错误 -32602 返回（与官方 SDK 高层实现一致）。
      throw new McpError(ErrorCode.InvalidParams, `Tool ${request.params?.name} not found`)
    }
    const args = request.params.arguments ?? {}
    const validation = validators.get(tool.name)(args)
    if (!validation.valid) throw new McpError(ErrorCode.InvalidParams, tool.name + ': ' + validation.errorMessage)
    try {
      const result = await tool.run(args, { advisorBaseUrl })
      return textResult({ ok: true, ...(result && typeof result === 'object' ? result : { result }) })
    } catch (error) {
      return textResult({
        ok: false,
        code: error?.code || 'ERR_MCP_TOOL_FAILED',
        message: error?.message || String(error)
      }, true)
    }
  })

  return server
}
