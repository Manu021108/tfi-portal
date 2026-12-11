import mongoose from 'mongoose'
import bcrypt from 'bcrypt'
import { z } from 'zod'
import { pathToFileURL } from 'node:url'
import { connect, requireWorkspaceDatabase } from './config.js'
import { User } from './models.js'
import { email, line, password } from './validation.js'

const bootstrapAccount = z.object({ADMIN_NAME: line, ADMIN_EMAIL: email, ADMIN_PASSWORD: password})
const bootstrapHints = {
  ADMIN_NAME: 'enter a name of 1 to 160 characters',
  ADMIN_EMAIL: 'enter a valid email address',
  ADMIN_PASSWORD: 'use at least 8 characters and no more than 72 UTF-8 bytes'
}

async function main(env = process.env) {
  if (process.argv.length > 2) throw new Error('Run npm run seed to create the first administrator')
  requireWorkspaceDatabase(env)
  const {ADMIN_NAME: name, ADMIN_EMAIL: emailAddress, ADMIN_PASSWORD: initialPassword} = bootstrapAccount.parse(env)
  await connect(env)
  if (await User.exists({role: 'admin'})) throw new Error('Administrator already exists')
  await User.create({name, email: emailAddress, role: 'admin', passwordHash: await bcrypt.hash(initialPassword, 12)})
  console.log('Administrator created. Remove the bootstrap password from your environment.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    const message = error instanceof z.ZodError
      ? [...new Set(error.issues.map(issue => issue.path[0]))].map(key => `${key} (${bootstrapHints[key]})`).join(', ')
      : error.name === 'Error' ? error.message : error.name
    console.error('Seed failed:', message)
    process.exitCode = 1
  } finally {
    await mongoose.disconnect()
  }
}
