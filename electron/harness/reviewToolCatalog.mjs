const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const tools = [
  { annotations, name: 'search_chapters', description: '按原词检索，返回次数、行号和引文。省略 terms 列目录和 ID。默认全书。以 anchorChapterId 或当前章为界，previous 查前文，previousCount 限前几章，following 查后文。',
    inputSchema: { type: 'object', properties: { terms: { type: 'array', maxItems: 6, items: { type: 'string', minLength: 1, maxLength: 80 } },
      scope: { type: 'string', enum: ['book', 'previous', 'following'] }, anchorChapterId: { type: 'string' }, previousCount: { type: 'integer', minimum: 1 }, offset: { type: 'integer', minimum: 0, description: '目录或每个检索词的命中行分页，从 0 开始，用 nextOffset 继续' } } } },
  { annotations, name: 'read_chapter', description: '默认读当前章。around 可填短词或原句；多处命中返回带行号的片段。保留 around 并传 nextOffset 可翻候选；选中片段后去掉 around，用 readOffset 读附近正文。跨章传 chapterId。',
    inputSchema: { type: 'object', properties: { around: { type: 'string' }, chapterId: { type: 'string' }, offset: { type: 'integer', minimum: 0 } } } },
  { annotations, name: 'read_reference', description: '只读本轮引用的章节、设定、资料和附件。省略 referenceId 列出引用。around 定位关键词，offset 翻页。',
    inputSchema: { type: 'object', additionalProperties: false, properties: { referenceId: { type: 'string' }, around: { type: 'string' }, offset: { type: 'integer', minimum: 0 } } } },
  { annotations, name: 'find_settings', description: '按关键词查找本书设定并返回来源和匹配片段', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }
]
const continuityTool = {
  annotations, name: 'check_continuity', description: '默认截至当前章。facts 查已确认事实。knowledge 按 actorId 和可选故事时点 storyAt 查角色见闻与态度，未登记不能推断知情。impact 查改稿影响。recheck 需复核。',
  inputSchema: { type: 'object', additionalProperties: false, properties: {
    mode: { type: 'string', enum: ['facts', 'impact', 'knowledge'] }, query: { type: 'string', maxLength: 120 }, chapterId: { type: 'string' }, offset: { type: 'integer', minimum: 0 },
    actorId: { type: 'string' }, storyAt: { type: 'integer' },
    storyClock: { type: 'object', properties: { timelineId: { type: 'string' }, eraId: { type: 'string' } }, required: ['timelineId', 'eraId'] }
  } }
}
const timeSource = { type: 'object', additionalProperties: false, required: ['quote'], properties: {
  quote: { type: 'string', minLength: 1, maxLength: 600 }, chapterId: { type: 'string' }, offset: { type: 'integer', minimum: 0 }
} }
const timeTool = {
  annotations, name: 'check_story_time', description: '核对行程。分别引用出发、截止、耗时原句，默认当前章，重复引文带 offset。时刻按同日或明确次日算。缺依据时只报告已知间隔。minimum 是最短耗时。',
  inputSchema: { type: 'object', additionalProperties: false, required: ['departure', 'deadline'],
    properties: { departure: timeSource, deadline: timeSource, duration: timeSource } }
}
const editTool = {
  name: 'submit_chapter_edits',
  description: '提交本轮章节正文修改。先读原文。before 必须逐字匹配原文；有多处相同时传 read_chapter 返回的命中 offset，after 为空表示删除。将同一轮修改合并提交。成功仅表示已交给 Pinax 处理。',
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false, required: ['changes'], properties: {
    changes: { type: 'array', minItems: 1, maxItems: 20, items: {
      type: 'object', additionalProperties: false, required: ['chapterId', 'before', 'after'], properties: {
        chapterId: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, before: { type: 'string', minLength: 1, maxLength: 8000 },
        after: { type: 'string', maxLength: 12000 }
      }
    } }
  } }
}
const string = { type: 'string' }
function proposalTool(name, description, properties, required) {
  return { name, description, annotations: editTool.annotations, inputSchema: { type: 'object', additionalProperties: false, properties, required } }
}
export const entryTypes = ['entity', 'event', 'concept', 'character', 'location', 'organization', 'item', 'lore', 'rule', 'style', 'forbidden']
export const writeTools = [editTool,
  proposalTool('create_chapter', '创建章稿，可指定紧跟哪一章', { title: string, content: string, afterChapterId: string, reason: string }, ['title', 'content']),
  proposalTool('rename_chapter', '修改已有章名', { chapterId: string, title: string, reason: string }, ['chapterId', 'title']),
  ...['worldbook', 'outline'].map(kind => proposalTool('submit_' + kind + '_edits', '提交' + (kind === 'worldbook' ? '设定' : '大纲') + '修改。先用 find_settings 查目标 ID 与原文。新建时填写 title；新建设定另填 entryType。',
    { changes: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', properties: {
      operation: { enum: ['create', 'replace'] }, field: { enum: kind === 'worldbook' ? ['content', 'name'] : ['title', 'intent'] },
      targetId: string, title: string, entryType: { enum: entryTypes },
      before: string, after: string, reason: string }, required: ['operation', 'field', 'after'] } } }, ['changes']))
]

export function readTools(kernel) {
  return kernel ? [...tools, continuityTool, timeTool] : [...tools, timeTool]
}
