import { once } from 'node:events'
import { access } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import mongoose from 'mongoose'
import { createApp } from './app.js'
import { closeDueShifts } from './monitoring.js'
import { connect, requireWorkspaceDatabase } from './config.js'

const env = process.env
const port = Number(env.PORT || 4000)
try {
  requireWorkspaceDatabase(env)
  const frontendDirectory = env.FRONTEND_DIR && resolve(env.FRONTEND_DIR)
  if (frontendDirectory) {
    try {
      await access(resolve(frontendDirectory, 'index.html'))
    } catch {
      throw new Error('Build the frontend and set FRONTEND_DIR to the directory containing its index.html')
    }
  }
  const app = createApp({
    secret: env.JWT_SECRET,
    origins: (env.CLIENT_ORIGINS ?? (env.NODE_ENV === 'production' ? '' : 'http://localhost:5173'))
      .split(',').map(x => x.trim()).filter(Boolean),
    trustProxy: Number(env.TRUST_PROXY || 0),
    frontendDirectory
  })
  await connect()
  await closeDueShifts()
  const server = createServer(app)
  server.listen(port, '0.0.0.0')
  await once(server, 'listening')
  const checkoutTimer = setInterval(async () => {
    try {
      await closeDueShifts()
    } catch (error) {
      console.error('Automatic checkout failed', error.name, error.code)
    }
  }, 60_000)
  checkoutTimer.unref()
  console.log('TFI Portal listening on port', server.address().port)
  for (const signal of ['SIGTERM','SIGINT']) {
    process.once(signal, () => server.close(async () => {
      clearInterval(checkoutTimer)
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
