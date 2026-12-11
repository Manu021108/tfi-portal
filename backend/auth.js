import { randomUUID } from 'node:crypto'
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'
import { rateLimit } from 'express-rate-limit'
import { Session, User, istDay } from './models.js'
import { schemas } from './validation.js'

export function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}
export const canManageWorkspace = user => user.role === 'admin' || user.role === 'manager'
export const admin = (req, res, next) => canManageWorkspace(req.user) ? next() : fail(403, 'Administrator or manager access required')
export async function canCreateManagers(user) {
  if (user.role !== 'admin') return false
  const first = await User.findOne({role: 'admin'}).sort({createdAt: 1, _id: 1}).select('_id')
  return first?._id.equals(user._id) ?? false
}
export const trainer = (req, res, next) => req.user.role === 'trainer' ? next() : fail(403, 'Trainer access required')
export const publicUser = ({ _id, name, email, role, active }) => ({ _id, name, email, role, active })
const loginLimit = rateLimit({
  windowMs: 15 * 60_000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false,
  skipSuccessfulRequests: true, message: {message: 'Too many sign-in attempts. Try again later.'}
})
const dummyHash = await bcrypt.hash(randomUUID(), 12)

export function registerAuth(app, secret) {
  const jwtOptions = { issuer: 'tfi-portal', audience: 'tfi-users' }
  app.post('/api/login', loginLimit, async (req, res) => {
    const body = schemas.login.parse(req.body)
    const user = await User.findOne({email: body.email}).select('+passwordHash')
    const valid = await bcrypt.compare(body.password, user?.passwordHash ?? dummyHash)
    if (!user?.active || !valid) fail(401, 'Invalid email or password')
    const now = new Date()
    const date = istDay(now)
    const expires = new Date(now.getTime() + 16 * 3600_000)
    const tokenId = randomUUID()
    const credentials = {tokenId, expires, version: user.version}
    let session
    if (user.role === 'trainer') {
      await Session.updateMany({user: user._id, role: 'trainer', tokenId: {$exists: true}}, {
        $unset: {tokenId: 1}
      })
      const query = {user: user._id, role: 'trainer-auth'}
      const update = {$set: {...credentials, date, login: now, retireAt: expires}}
      try {
        session = await Session.findOneAndUpdate(query, update, {upsert: true, returnDocument: 'after'})
      } catch (error) {
        if (error.code !== 11000) throw error
        session = await Session.findOneAndUpdate(query, update, {returnDocument: 'after'})
        if (!session) fail(409, 'Session changed. Sign in again.')
      }
    } else {
      session = await Session.create({
        user: user._id, role: user.role, date, login: now, ...credentials,
        ...(user.role === 'manager' && {retireAt: expires})
      })
    }
    const token = jwt.sign({sid: String(session._id), jti: tokenId}, secret, {
      ...jwtOptions, algorithm: 'HS256', subject: String(user._id), expiresIn: '16h'
    })
    res.json({token, user: publicUser(user)})
  })

  app.use('/api', async (req, res, next) => {
    const token = req.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    let claims
    try {
      claims = jwt.verify(token ?? '', secret, {...jwtOptions, algorithms: ['HS256']})
    } catch {
      fail(401, 'Sign in to continue')
    }
    const [user, session] = await Promise.all([
      User.findOne({_id: claims.sub, active: true}),
      Session.findOne({_id: claims.sid, user: claims.sub, tokenId: claims.jti, expires: {$gt: new Date()}})
    ])
    if (!user || !session || user.version !== session.version) fail(401, 'Session ended. Sign in again.')
    req.user = user
    req.session = session
    req.tokenId = claims.jti
    next()
  })

  app.get('/api/me', (req, res) => res.json(publicUser(req.user)))
  app.post('/api/logout', async (req, res) => {
    await Session.updateOne({_id: req.session._id, tokenId: req.tokenId}, {
      $unset: {tokenId: 1},
      ...(canManageWorkspace(req.user) && {$set: {logout: new Date(), open: false}})
    })
    res.sendStatus(204)
  })
  app.post('/api/password', loginLimit, async (req, res) => {
    const body = schemas.password.parse(req.body)
    const user = await User.findById(req.user._id).select('+passwordHash')
    if (!(await bcrypt.compare(body.current, user.passwordHash))) fail(400, 'Current password is incorrect')
    if (body.current === body.password) fail(400, 'Choose a different password')
    const result = await User.updateOne({_id: user._id, version: req.user.version}, {
      $set: {passwordHash: await bcrypt.hash(body.password, 12)}, $inc: {version: 1}
    })
    if (!result.modifiedCount) fail(409, 'Password changed. Sign in again.')
    res.sendStatus(204)
  })
}
