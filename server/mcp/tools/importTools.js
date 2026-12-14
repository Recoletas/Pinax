import { initProject, importItem } from '../imports.js'
import { projectRef } from '../localProjects.js'
import { importFolder } from '../projectImport.js'

const annotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
const overwrite = { type: 'boolean', description: '目标存在且内容不同时，确认替换才设为 true。' }
const name = { type: 'string', minLength: 1, maxLength: 120 }
const strings = { type: 'array', items: { type: 'string' }, maxItems: 50 }
const target = [{ required: ['projectPath'] }, { required: ['projectId'] }]

export const importTools = [
  {
    name: 'pinax_project_init',
    title: '新建本地作品',
    description: '在空目录创建作品并登记到本机书架。指定已有作品时按实际路径登记。',
    inputSchema: {
      type: 'object', additionalProperties: false, properties: { ...projectRef, name }, required: ['projectPath']
    },
    annotations: { ...annotations, destructiveHint: false },
    run: initProject
  },
  {
    name: 'pinax_rule_write',
    title: '导入写作约束',
    description: '在作品的 documents/rules 中保存一份作者给出的约束。每本作品最多 8 份。',
    inputSchema: {
      type: 'object', additionalProperties: false, anyOf: target, required: ['name', 'content'],
      properties: { ...projectRef, name, content: { type: 'string', minLength: 1, maxLength: 50000 }, overwrite }
    },
    annotations,
    run: args => importItem('writeRule', args)
  },
  {
    name: 'pinax_worldbook_write',
    title: '导入正式设定',
    description: '按稳定 ID 或唯一名称写入可公开的正式设定。指定实体、事件或概念，其他知识分区和已有关系保留。',
    inputSchema: {
      type: 'object', additionalProperties: false, anyOf: target, required: ['name', 'type', 'content'],
      properties: {
        ...projectRef, name, id: { type: 'string', minLength: 2, maxLength: 64 },
        type: { type: 'string', enum: ['entity', 'event', 'concept'] },
        content: { type: 'string', minLength: 1, maxLength: 200000 },
        aliases: strings, tags: strings, domains: strings, overwrite
      }
    },
    annotations,
    run: args => importItem('writeWorldbookEntry', args)
  },
  {
    name: 'pinax_chapter_import',
    title: '导入章节',
    description: '将作者已有的章节加入作品。chapterNumber 是源稿编号，重排后仍指向原章。省略编号时追加。改稿提案用 pinax_chapter_write。',
    inputSchema: {
      type: 'object', additionalProperties: false, anyOf: target, required: ['content'],
      properties: {
        ...projectRef, title: name, content: { type: 'string', minLength: 1, maxLength: 500000 },
        chapterNumber: { type: 'integer', minimum: 1, maximum: 10000 }, overwrite
      }
    },
    annotations: { ...annotations, idempotentHint: false },
    run: args => importItem('importChapter', args)
  },
  {
    name: 'pinax_project_import',
    title: '导入作品素材目录',
    description: '默认预览来源、目标与跳过原因。确认后用 dryRun=false 导入章节、设定、大纲、约束与参考资料，源目录保持只读。',
    inputSchema: {
      type: 'object', additionalProperties: false, anyOf: target, required: ['sourcePath'],
      properties: {
        ...projectRef, sourcePath: { type: 'string', description: '素材目录绝对路径。' },
        dryRun: { type: 'boolean' }, overwrite,
        maxFiles: { type: 'integer', minimum: 1, maximum: 2000 },
        include: strings, exclude: strings,
        worldbookMode: { type: 'string', enum: ['strict', 'wrap'], description: '默认按对象契约校验。wrap 可按明确的素材分类导入带 JSON 头的外部条目。' }
      }
    },
    annotations,
    run: importFolder
  }
]
