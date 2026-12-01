#!/usr/bin/env node
import process from 'node:process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const [command, tool, argumentsJson] = process.argv.slice(2)
if (!['tools', 'call'].includes(command) || (command === 'call' && !tool)) {
  console.log('pinax tools\npinax call <tool> <JSON arguments or ->')
  process.exit(command && command !== '--help' ? 1 : 0)
}
const client = new Client({ name: 'pinax-cli', version: '1' })
try {
  const entry = fileURLToPath(new URL('../server/mcp/index.js', import.meta.url))
  await client.connect(new StdioClientTransport({command: process.execPath, args:[entry], stderr:'inherit'}))
  if (command === 'tools') {
    console.log(JSON.stringify((await client.listTools()).tools, null, 2))
  } else {
    let input = argumentsJson || '{}'
    if (input === '-') {
      input = ''
      for await (const chunk of process.stdin) input += chunk
    }
    const args = JSON.parse(input)
    if (args.projectPath) args.projectPath = resolve(args.projectPath)
    const result = await client.callTool({name:tool, arguments:args})
    console.log(JSON.stringify(result.structuredContent || JSON.parse(result.content[0].text), null, 2))
    if (result.isError) process.exitCode = 1
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
} finally { await client.close() }
