import mongoose from 'mongoose'
import { models } from './models.js'

export function requireWorkspaceDatabase(env) {
  if (env.DEMO_MODE === 'true' || /_demo$/i.test(env.DB_NAME ?? '')) {
    throw new Error('Configure a separate workspace database and remove DEMO_MODE from the environment')
  }
}

export async function connect(env = process.env) {
  if (!env.MONGODB_URI || !env.DB_NAME || !/^[a-zA-Z0-9_-]+$/.test(env.DB_NAME)) {
    throw new Error('Set MONGODB_URI and a valid DB_NAME')
  }
  await mongoose.connect(env.MONGODB_URI, {dbName: env.DB_NAME, serverSelectionTimeoutMS: 8000})
  await Promise.all(models.map(model => model.init()))
}
