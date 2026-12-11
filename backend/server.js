import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import mongoose from 'mongoose'
import { createApp } from './app.js'
import { connect, requireWorkspaceDatabase } from './config.js'

const env = process.env
const port = Number(env.PORT || 4000)
try {
  requireWorkspaceDatabase(env)
  const app = createApp({
    secret: env.JWT_SECRET,
    origins: (env.CLIENT_ORIGINS || 'http://localhost:5173').split(',').map(x => x.trim()),
    trustProxy: Number(env.TRUST_PROXY || 0),
    frontendDirectory: env.FRONTEND_DIR && resolve(env.FRONTEND_DIR)
  })
  await connect()
  const server = createServer(app)
  server.listen(port, '0.0.0.0')
  await once(server, 'listening')
  console.log('TFI Portal listening on port', server.address().port)
  for (const signal of ['SIGTERM','SIGINT']) {
    process.once(signal, () => server.close(async () => {
      await mongoose.disconnect()
      process.exit(0)
    }))
  }
} catch (error) {
  if (error.code === 'EADDRINUSE') {
    console.error(`Startup failed: port ${port} is already in use.`)
  } else {
    console.error('Startup failed:', error.name, error.name === 'Error' || error instanceof RangeError
      ? error.message : 'Check MongoDB connectivity and permissions')
  }
  await mongoose.disconnect()
  process.exitCode = 1
}
