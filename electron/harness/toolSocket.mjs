import { createServer, createConnection } from 'node:net'
import { once } from 'node:events'

// A newline terminates the request. Closing the write side also closes the
// read side of Windows named pipes, so the server closes after its response.
export async function listenForTools(address, answer) {
  const clients = new Set()
  const server = createServer(socket => {
    clients.add(socket)
    socket.once('close', () => clients.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.setTimeout(15000, () => socket.destroy())
    const chunks = []
    let size = 0
    socket.on('data', async chunk => {
      size += chunk.length
      if (size > 16385) return socket.destroy()
      chunks.push(chunk)
      if (!chunk.includes(10)) return
      socket.pause()
      try {
        const request = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const result = await answer(request)
        socket.end(JSON.stringify(result))
      } catch (error) {
        socket.end(JSON.stringify({ ok: false, error: error.message }))
      }
    })
  })
  server.listen(address)
  await once(server, 'listening')
  return () => {
    for (const client of clients) client.destroy()
    return new Promise(resolve => server.close(resolve))
  }
}

export async function requestTool(address, request) {
  const message = JSON.stringify(request)
  if (Buffer.byteLength(message) > 16384) throw new Error('查阅请求过长。')
  const socket = createConnection(address)
  socket.setTimeout(15000, () => socket.destroy(new Error('查阅作品超时。')))
  socket.write(message + '\n')
  let response = ''
  for await (const chunk of socket.setEncoding('utf8')) response += chunk
  if (!response) throw new Error('查阅通道已断开，未收到回复。')
  const result = JSON.parse(response)
  if (!result.ok) throw Object.assign(new Error(result.error), { code: result.code })
  return result.value
}
