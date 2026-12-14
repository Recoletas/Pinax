import { projectRef, resolveProject, outlineSummary } from '../localProjects.js'
import { withKernelProject } from '../../services/dataKernel/projectAccess.mjs'

export const outlineTools = [
  {
    name: 'pinax_outline_read',
    title: '读取大纲',
    description: '读取作品大纲的节点和连线，可用 maxNodes 限制返回的节点数。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...projectRef,
        maxNodes: { type: 'integer', minimum: 1, maximum: 1000, description: '最多返回多少节点，默认 300。' }
      },
      anyOf: [{ required: ['projectPath'] }, { required: ['projectId'] }]
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args) => {
      const resolved = resolveProject(args)
      return withKernelProject(resolved, query => outlineSummary(query('narrative.read', { kind: 'outline' }).data, args))
    }
  }
]
