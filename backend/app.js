import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import mongoose from 'mongoose'
import { ZodError } from 'zod'
import { registerAuth } from './auth.js'
import { registerRecords } from './records.js'
import { registerMonitoring } from './monitoring.js'

export function createApp({secret, origins = [], trustProxy = 0, frontendDirectory}) {
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('Set JWT_SECRET to at least 32 bytes')
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', trustProxy)
  app.use(helmet())
  app.use(cors({
    origin: (origin, callback) => callback(null, !origin || origins.includes(origin)),
    methods: ['GET','POST','PUT','PATCH'], allowedHeaders: ['Content-Type','Authorization']
  }))
  app.use('/api/assessments', express.json({limit:'2mb'}))
  const parseJson = express.json({limit: '64kb'})
  app.use((req, res, next) => req.method === 'POST' && /^\/api\/syllabus\/import\/?$/i.test(req.path)
    ? next() : parseJson(req, res, next))
  app.use('/api', (req,res,next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  app.get('/api/health', (req,res) => {
    const ok = mongoose.connection.readyState === 1
    res.status(ok ? 200 : 503).json({ok})
  })
  registerAuth(app, secret)
  registerRecords(app)
  registerMonitoring(app)
  app.use('/api', (req,res) => res.status(404).json({message: 'API route not found'}))
  if (frontendDirectory) app.use(express.static(frontendDirectory))
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    if (error instanceof ZodError) {
      const issue = error.issues[0]
      const field = issue.path.join('.')
      return res.status(400).json({message: field ? field + ': ' + issue.message : issue.message})
    }
    if (error.code === 11000) return res.status(409).json({message: 'This record already exists'})
    const status = error.status >= 400 && error.status < 500 ? error.status : 500
    if (status === 500) console.error('API error:', error.name, error.code ?? '', req.method, req.path)
    res.status(status).json({message: status === 500 ? 'Unable to complete the request' :
      error.type === 'entity.parse.failed' ? 'Invalid JSON' : error.message})
  })
  return app
}
