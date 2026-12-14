#!/usr/bin/env node
import { statSync } from 'node:fs'
import { readKernelProject } from '../../../server/services/dataKernel/projectHost.mjs'
import { openIndex } from '../../../server/services/dataKernel/index.mjs'
import { decodeText, kernelPath, readFileState } from '../../../server/services/dataKernel/files.mjs'
import { parseJson, validateChapterOrder } from '../../../server/services/dataKernel/contracts.mjs'
import { knowledgeInputs } from '../../../server/services/knowledgeProjectIndex.js'
import { readCachedBuilds } from '../../../server/mcp/knowledgeIndex.js'
import { writingRuleDocuments } from '../../../shared/projectWritingContext.mjs'

// An in-memory index uses the production readers without opening the project's
// SQLite files. Even an unindexed project stays unmodified after inspection.
function inspect(directory) {
  const { root, manifest } = readKernelProject(directory)
  const index = openIndex(root, ':memory:')
  try {
    index.sync({ domains: manifest.domains || [] })
    const orderPath = 'manuscript/order.json'
    const order = readFileState(kernelPath(root, orderPath))
    const { chapters } = validateChapterOrder(parseJson(decodeText(order.bytes), orderPath))
    const missing = []
    let wordCount = 0
    for (const chapter of chapters) {
      const row = index.chapterMetadata(chapter.relativePath)
      if (row) wordCount += row.wordCount
      else missing.push(chapter.relativePath)
    }
    const canon = index.directory(false)
    const other = index.directory(true)
    const documents = index.documents()
    const rules = writingRuleDocuments(documents)
    const { revision, files, bytes } = knowledgeInputs(canon, documents)
    const builds = readCachedBuilds(manifest.projectId)
    const match = builds.find(row => row.indexRevision === revision)
    const databases = ['index.db', 'runtime.db'].map(name => {
      const path = kernelPath(root, '.pinax/' + name, { privateFile: true })
      const info = statSync(path, { throwIfNoEntry: false })
      return { name, present: Boolean(info), bytes: info?.size }
    })
    return {
      project: { root, name: manifest.name, projectId: manifest.projectId },
      chapters: { count: chapters.length, wordCount, missing },
      objects: { canon: canon.length, nonCanonical: other.length, dangling: index.listDanglingRelations() },
      documents: { count: documents.length, rules: rules.map(row => row.id) },
      knowledge: { revision, files: files.length, bytes, status: match ? 'fresh' : builds.length ? 'stale' : 'never-indexed',
        cards: match?.projectCards },
      parseErrors: index.listErrors(), databases
    }
  } finally {
    index.close()
  }
}

function summary({ project, chapters, objects, documents, knowledge, databases, parseErrors }) {
  return [
    project.name + '  ' + project.projectId,
    project.root,
    '正文  ' + chapters.count + ' 章，' + chapters.wordCount + ' 字，缺失或不可读 ' + chapters.missing.length,
    '设定  正式 ' + objects.canon + '，其他 ' + objects.nonCanonical + '，悬空关系 ' + objects.dangling.length,
    '资料  ' + documents.count + ' 份，含写作约束 ' + documents.rules.length + ' 份',
    '知识索引  ' + knowledge.status + '，输入 ' + knowledge.files + ' 份',
    ...databases.map(db => db.name + '  ' + (db.present ? db.bytes + ' B' : '未创建')),
    ...chapters.missing.map(file => '无法读取  ' + file),
    ...parseErrors.map(row => row.relativePath + '  ' + row.message)
  ].join('\n')
}

const args = process.argv.slice(2)
try {
  const state = inspect(args.find(arg => arg !== '--json'))
  process.stdout.write((args.includes('--json') ? JSON.stringify(state, null, 2) : summary(state)) + '\n')
} catch (error) {
  process.stderr.write(JSON.stringify({ code: error.code, message: error.message, details: error.details }) + '\n')
  process.exitCode = 1
}
