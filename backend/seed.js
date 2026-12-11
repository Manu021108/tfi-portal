import mongoose from 'mongoose'
import bcrypt from 'bcrypt'
import { pathToFileURL } from 'node:url'
import { connect, requireWorkspaceDatabase } from './config.js'
import { User } from './models.js'
import { email, line, password } from './validation.js'

async function main(env = process.env) {
  if (process.argv.length > 2) throw new Error('Run npm run seed to create the first administrator')
  requireWorkspaceDatabase(env)
  const admin = {name: line.parse(env.ADMIN_NAME), email: email.parse(env.ADMIN_EMAIL), password: password.parse(env.ADMIN_PASSWORD)}
  await connect(env)
  if (await User.exists({role: 'admin'})) throw new Error('Administrator already exists')
  await User.create({name: admin.name, email: admin.email, role: 'admin', passwordHash: await bcrypt.hash(admin.password, 12)})
  console.log('Administrator created. Remove the bootstrap password from your environment.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    console.error('Seed failed:', error.name === 'ZodError' ? 'Check bootstrap environment values' : error.name === 'Error' ? error.message : error.name)
    process.exitCode = 1
  } finally {
    await mongoose.disconnect()
  }
}
