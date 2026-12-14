#!/usr/bin/env node
import { projectCatalog } from '../server/mcp/tools/catalogTools.js'

const [action, projectPath, query] = process.argv.slice(2)
if (!['status', 'sync', 'search'].includes(action) || !projectPath || (action === 'search' && !query)) {
  process.stderr.write('Usage: node scripts/project-catalog.mjs status|sync|search /absolute/project/path [query]\n')
  process.exitCode = 2
} else {
  try {
    process.stdout.write(JSON.stringify(projectCatalog({ action, projectPath, query }), null, 2) + '\n')
  } catch ({ code, message, details }) {
    process.stderr.write(JSON.stringify({ ok: false, code, message, details }) + '\n')
    process.exitCode = 1
  }
}
