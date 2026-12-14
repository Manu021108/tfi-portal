import mongoose from 'mongoose'
import { models, Programme, Lesson, Report, SyllabusPdf } from './models.js'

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
  await migrateProgrammeBatches()
}

// Backfill children before removing the legacy parent field so retries are safe.
export async function migrateProgrammeBatches() {
  const legacy = Programme.collection.find({batch: {$type:'objectId'}, batches: {$exists:false}})
  for await (const {_id, batch} of legacy) {
    const missing = {programme:_id, batch:{$exists:false}}
    await Lesson.collection.updateMany(missing, {$set:{batch}})
    await Report.collection.updateMany(missing, {$set:{batch}})
    await SyllabusPdf.collection.updateOne({_id}, {$set:{programme:_id, batch}})
    await Programme.collection.updateOne({_id, batch}, {$set:{batches:[batch]}, $unset:{batch:1}})
  }
  const indexes = await Lesson.collection.indexes()
  const unique = keys => indexes.find(index => index.unique && Object.keys(index.key).join(',') === keys)
  const old = unique('programme,day')
  if (old && unique('programme,batch,day')) {
    try {
      await Lesson.collection.dropIndex(old.name)
    } catch (error) {
      if (error.code !== 27) throw error // Another instance already removed it.
    }
  }
}
