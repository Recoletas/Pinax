// A WSL process owns its local socket. Only the desktop host executes queries.
// Forward messages over wsl.exe stdio, independent of NAT and drive notifications.
import { createInterface } from 'node:readline'
import { listenForTools } from './toolSocket.mjs'

const responses = new Map()
let sequence = 0
const send = value => process.stdout.write(JSON.stringify(value) + '\n')
const stop = await listenForTools(process.argv[2], request => new Promise(resolve => {
  const id = ++sequence
  responses.set(id, resolve)
  send({ id, request })
}))
send({ ready: true })
for await (const line of createInterface({ input: process.stdin })) {
  const { id, response } = JSON.parse(line)
  responses.get(id)(response)
  responses.delete(id)
}
await stop()
