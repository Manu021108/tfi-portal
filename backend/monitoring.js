import mongoose from 'mongoose'
import { Batch, College, User, Programme, Lesson, Report, Feedback, Session, istDay } from './models.js'
import { admin, trainer, fail, canManageWorkspace } from './auth.js'
import { dateRange, page, regex, same } from './records.js'
import { id, schemas } from './validation.js'

const objectId = value => new mongoose.Types.ObjectId(String(value))
const effective = {
  login: {$cond: [{$eq: ['$correction.status','approved']}, '$correction.proposedLogin', '$login']},
  logout: {$cond: [{$eq: ['$correction.status','approved']}, '$correction.proposedLogout', '$logout']}
}
const attendanceFields = [
  {$set: {effectiveLogin: effective.login, effectiveLogout: effective.logout}},
  {$set: {minutes: {$cond: [{$ifNull: ['$effectiveLogout', false]},
    {$floor: {$divide: [{$subtract: ['$effectiveLogout','$effectiveLogin']}, 60000]}}, null]}}}
]
const stripToken = {$unset: ['tokenId','version','expires']}
const userName = user => String(user._id)
async function programmeScope(f) {
  return Programme.find({
    ...(f.college && {college: f.college}), ...(f.programme && {_id: f.programme})
  }).select('name college trainers start end').lean()
}
async function attendanceQuery(f, user) {
  const query = {role: 'trainer'}
  if (user.role === 'trainer') query.user = user._id
  else if (f.trainer) query.user = objectId(f.trainer)
  if (f.from || f.to) query.date = dateRange(f)
  if (f.college || f.programme) {
    const programmes = await programmeScope(f)
    const pairs = await Promise.all(programmes.map(async p => {
      const historical = await Report.distinct('trainer', {programme: p._id})
      return {user: {$in: [...p.trainers, ...historical]}, date: {$gte: p.start, $lte: p.end}}
    }))
    if (!pairs.length) return {...query, _id: {$exists: false}}
    query.$or = pairs
  }
  if (f.q) {
    const matched = await User.find({name: regex(f.q), role: 'trainer'}).distinct('_id')
    query.$and = [{user: {$in: matched}}]
  }
  return query
}

async function reportQuery(f, user, isFeedback) {
  const query = {}
  if (f.batch && !isFeedback) query.batch = objectId(f.batch)
  if (user.role === 'trainer') query.trainer = user._id
  else if (f.trainer) query.trainer = objectId(f.trainer)
  if (f.from || f.to) query.date = dateRange(f)
  if (f.college || f.programme) query.programme = {$in: (await programmeScope(f)).map(p => p._id)}
  if (f.q) {
    const text = regex(f.q)
    query.$or = (isFeedback ? ['session','students','facilities'] : ['topics','summary','challenges']).map(field => ({[field]: text}))
  }
  return query
}

async function progressStages(f, user) {
  const programmes = await programmeScope(f)
  const dates = f.from || f.to ? {date: dateRange(f)} : {}
  const trainerId = user.role === 'trainer' ? user._id : f.trainer && objectId(f.trainer)
  const pattern = f.q && regex(f.q)
  return [
    {$match: {programme: {$in: programmes.map(p => p._id)}, ...dates, ...(f.batch && {batch:objectId(f.batch)}), ...(pattern && {topics: pattern})}},
    {$lookup: {from: Programme.collection.name, localField: 'programme', foreignField: '_id', as: 'plan'}},
    {$lookup: {from: Report.collection.name, localField: '_id', foreignField: 'lesson', as: 'reports'}},
    {$set: {trainer: {$setUnion: [{$arrayElemAt: ['$plan.trainers',0]}, '$reports.trainer']}}},
    {$unwind: {path: '$trainer', preserveNullAndEmptyArrays: true}},
    ...(trainerId ? [{$match: {trainer: trainerId}}] : []),
    {$set: {report: {$first: {$filter: {input: '$reports', as: 'report', cond: {$eq: ['$$report.trainer','$trainer']}}}}}},
    {$set: {status: {$ifNull: ['$report.status','pending']}}},
    {$unset: ['plan','reports']}
  ]
}

async function aggregatePage(model, stages, f, sort) {
  const [result] = await model.aggregate([...stages, {$facet: {
    items: [{$sort: sort}, {$skip: (f.page - 1) * f.limit}, {$limit: f.limit}],
    totals: [{$count: 'total'}]
  }}])
  return {items: result.items, total: result.totals[0]?.total ?? 0, page: f.page, limit: f.limit}
}

const byDate = {date: -1, _id: -1}
function csvCell(value) {
  let raw = value instanceof Date ? new Date(value.getTime() + 19800000).toISOString().replace('Z','+05:30') : String(value ?? '')
  if (/^[\s\uFEFF]*[=+@\-]|^[\t\r\n]/.test(raw)) raw = "'" + raw
  return '"' + raw.replaceAll('"', '""') + '"'
}
async function sendCsv(res, filename, headers, rows, fields) {
  res.attachment(filename + '.csv').type('text/csv; charset=utf-8')
  const write = async (values) => {
    if (!res.write(values.map(csvCell).join(',') + '\r\n')) {
      await new Promise(resolve => {
        const resume = () => {
          res.off('drain', resume)
          res.off('close', resume)
          resolve()
        }
        res.once('drain', resume)
        res.once('close', resume)
      })
    }
  }
  try {
    await write(headers)
    for await (const row of rows) {
      if (res.destroyed) break
      await write(fields(row))
    }
    if (!res.destroyed) res.end()
  } finally {
    await rows.close()
  }
}

const shiftLength = 8 * 3600_000
const deadline = {$add:['$login',shiftLength]}

export function closeDueShifts(now = new Date()) {
  return Session.updateMany({
    role:'trainer', dailyAttendance:true, open:true, logout:null,
    login:{$lte:new Date(now.getTime() - shiftLength)}
  }, [{$set:{logout:deadline, open:false}}], {updatePipeline:true})
}

export function registerMonitoring(app) {
  // Catch up before reads, even when the service has been asleep.
  app.use(['/api/attendance','/api/dashboard','/api/export/attendance'], async (req,res,next) => {
    // Use one timestamp so a manual checkout cannot cross the deadline during the sweep.
    res.locals.attendanceTime = new Date()
    await closeDueShifts(res.locals.attendanceTime)
    next()
  })
  const ownDay = (req, date) => ({user: req.user._id, role: 'trainer', date})
  const dailyShift = query => Session.findOne(query).sort({open: -1, login: -1})
  const shiftDetails = shift => shift ? {
    _id:shift._id, login:shift.login, logout:shift.logout ?? null,
    autoCheckoutAt:shift.open && shift.dailyAttendance ? new Date(shift.login.getTime() + shiftLength) : null
  } : null

  app.get('/api/attendance/current', trainer, async (req,res) => {
    res.json(shiftDetails(await dailyShift(ownDay(req, istDay()))))
  })

  app.post('/api/attendance/check-in', trainer, async (req,res) => {
    const now = new Date()
    const query = ownDay(req, istDay(now))
    let shift = await dailyShift(query)
    if (!shift) {
      try {
        shift = await Session.findOneAndUpdate({...query, dailyAttendance: true}, {
          $setOnInsert: {open: true, login: now, createdAt: now, updatedAt: now}
        }, {upsert: true, returnDocument: 'after', timestamps: false})
      } catch (error) {
        if (error.code !== 11000) throw error
        shift = await dailyShift(query)
        if (!shift) fail(409, 'Attendance changed. Try again.')
      }
    }
    if (!shift.open) fail(409, 'Attendance is already complete for today.')
    res.json(shiftDetails(shift))
  })

  app.post('/api/attendance/:id/check-out', trainer, async (req,res) => {
    const now = res.locals.attendanceTime
    const key = {_id: id.parse(req.params.id), user: req.user._id, role: 'trainer'}
    const shift = await Session.findOneAndUpdate({...ownDay(req, istDay(now)), ...key, open: true}, {
      $set: {logout: now, open: false}
    })
    if (!shift && !await Session.exists({...key, logout: {$ne: null}})) {
      fail(409, 'This shift is no longer open today. Refresh attendance and try again.')
    }
    res.sendStatus(204)
  })

  app.get('/api/attendance', async (req,res) => {
    const f = schemas.filters.parse(req.query)
    const query = await attendanceQuery(f, req.user)
    const result = await aggregatePage(Session, [{$match: query}, ...attendanceFields, stripToken], f, {...byDate, login: -1})
    const keys = [...new Map(result.items.map(x => [String(x.user) + x.date, {user: x.user, date: x.date}])).values()]
    const totals = keys.length ? await Session.aggregate([
      {$match: {role: 'trainer', $or: keys}}, ...attendanceFields,
      {$group: {_id: {user: '$user', date: '$date'}, minutes: {$sum: '$minutes'}}}
    ]) : []
    const minutes = new Map(totals.map(x => [String(x._id.user) + x._id.date, x.minutes]))
    result.items = result.items.map(x => ({
      ...x, dailyMinutes: minutes.get(String(x.user) + x.date), needsLogout: !x.effectiveLogout && x.date < istDay()
    }))
    res.json(result)
  })

  app.post('/api/attendance/:id/correction', trainer, async (req,res) => {
    const record = await Session.findOne({_id: id.parse(req.params.id), user: req.user._id, role: 'trainer'})
    if (!record) fail(404, 'Attendance record not found')
    const input = schemas.correction.parse(req.body)
    const login = new Date(input.proposedLogin)
    const logout = new Date(input.proposedLogout)
    if (istDay(login) !== record.date || logout <= login || logout > new Date() || logout - login > 24 * 3600_000) {
      fail(400, 'Use the original IST login day and an elapsed shift of up to 24 hours')
    }
    if (!record.logout && record.open && record.date === istDay()) {
      fail(409, 'Check out of the open shift before requesting a correction')
    }
    const saved = await Session.findOneAndUpdate({
      _id: record._id, updatedAt: record.updatedAt, 'correction.status': {$nin: ['pending','approved']}
    }, {$set: {correction: {...input, status: 'pending'}}}, {returnDocument: 'after'})
    if (!saved) fail(409, 'A correction already exists or the record changed')
    res.status(201).json(saved)
  })

  app.patch('/api/attendance/:id/correction', admin, async (req,res) => {
    const record = await Session.findOne({_id: id.parse(req.params.id), role: 'trainer', 'correction.status': 'pending'})
    if (!record) fail(404, 'Pending correction not found')
    const {status, note} = schemas.review.parse(req.body)
    if (status === 'approved') {
      const overlap = await Session.aggregate([
        {$match: {user: record.user, _id: {$ne: record._id}, role: 'trainer',
          date: {$gte: istDay(new Date(record.correction.proposedLogin.getTime() - 86400_000)), $lte: istDay(record.correction.proposedLogout)}}},
        ...attendanceFields,
        {$match: {effectiveLogin: {$lt: record.correction.proposedLogout}, $or: [
          {effectiveLogout: {$gt: record.correction.proposedLogin}},
          {effectiveLogout: null, effectiveLogin: {$gte: record.correction.proposedLogin, $lt: record.correction.proposedLogout}}
        ]}},
        {$limit: 1}
      ])
      if (overlap.length) fail(409, 'Proposed hours overlap another attendance entry')
    }
    const update = {$set: {
      'correction.status': status, 'correction.note': note,
      'correction.reviewedAt': new Date(), 'correction.reviewer': req.user._id
    }}
    if (status === 'approved') {
      update.$set.open = false
      update.$unset = {tokenId: 1}
    }
    const result = await Session.updateOne({_id: record._id, updatedAt: record.updatedAt, 'correction.status': 'pending'}, update)
    if (!result.modifiedCount) fail(409, 'Correction changed. Refresh and try again.')
    res.sendStatus(204)
  })

  for (const [name, model] of [['reports', Report], ['feedback', Feedback]]) {
    app.get('/api/' + name, async (req,res) => {
      const f = schemas.filters.parse(req.query)
      res.json(await page(model, await reportQuery(f, req.user, name === 'feedback'), f, byDate))
    })
  }

  app.get('/api/progress', async (req,res) => {
    const f = schemas.filters.parse(req.query)
    res.json(await aggregatePage(Lesson, await progressStages(f, req.user), f, {date: -1, day: 1, _id: 1, trainer: 1}))
  })

  app.get('/api/dashboard', async (req,res) => {
    const f = schemas.filters.parse(req.query)
    const isAdmin = canManageWorkspace(req.user)
    const isScoped = Boolean(f.college || f.programme || f.trainer || f.from || f.to)
    const programmeFilter = {
      ...(f.college && {college: f.college}), ...(f.programme && {_id: f.programme}),
      ...(!isAdmin ? {trainers: req.user._id} : f.trainer ? {trainers: f.trainer} : {}),
      ...(f.from && {end: {$gte: f.from}}), ...(f.to && {start: {$lte: f.to}})
    }
    const attendance = {...await attendanceQuery(f, req.user), login:{$type:'date'}}
    const reportsQuery = await reportQuery(f, req.user, false)
    const [programmes, progress, reports, feedback, pendingCorrections, activeTrainers, colleges, attended, today] = await Promise.all([
      Programme.find(programmeFilter).select('name college batches start end trainers').sort({start: -1}).lean(),
      Lesson.aggregate([...(await progressStages(f, req.user)), {$group: {_id: '$status', count: {$sum: 1}}}]),
      page(Report, reportsQuery, {...f, page: 1, limit: 5}, byDate),
      Feedback.countDocuments(await reportQuery(f, req.user, true)),
      Session.countDocuments({...attendance, 'correction.status': 'pending'}),
      isAdmin && !isScoped ? User.countDocuments({role: 'trainer', active: true}) : null,
      isAdmin && !isScoped ? College.countDocuments() : null,
      Session.aggregate([
        {$match:attendance},
        {$group:{_id:{trainer:'$user',date:'$date'}}},
        {$group:{_id:'$_id.trainer',days:{$sum:1}}}
      ]),
      Session.aggregate([
        {$match: {...attendance, date: istDay(), ...(f.from && f.from > istDay() || f.to && f.to < istDay() ? {_id: {$exists: false}} : {})}},
        ...attendanceFields,
        {$group: {_id: '$user', minutes: {$sum: '$minutes'}, open: {$max: {$cond: [{$ifNull: ['$effectiveLogout', false]}, 0, 1]}}}},
        {$group: {_id: null, count: {$sum: 1}, minutes: {$sum: '$minutes'}, open: {$sum: '$open'}}}
      ])
    ])
    const scopedTrainers = isAdmin && isScoped ? await User.countDocuments({
      _id: {$in: programmes.flatMap(x => x.trainers)}, active: true, role: 'trainer'
    }) : activeTrainers
    res.json({
      programmes: programmes.slice(0, 5), programmeCount: programmes.length,
      progress: Object.fromEntries(progress.map(x => [x._id, x.count])),
      reports, feedback, pendingCorrections, activeTrainers: scopedTrainers,
      attendedDays: Object.fromEntries(attended.map(row => [String(row._id),row.days])),
      colleges: colleges ?? new Set(programmes.map(x => String(x.college))).size,
      today: today[0] ?? {count: 0, minutes: 0, open: 0}
    })
  })

  app.get('/api/summaries', admin, async (req,res) => {
    const f = schemas.filters.parse(req.query)
    const programs = (await programmeScope(f)).filter(p =>
      (!f.from || p.end >= f.from) && (!f.to || p.start <= f.to))
    const [colleges, progress, reports, feedback] = await Promise.all([
      College.find({_id: {$in: programs.map(p => p.college)}, ...(f.q && {name: regex(f.q)})}).sort({name: 1}).lean(),
      Lesson.aggregate([...(await progressStages({...f,q: undefined}, req.user)),
        {$group: {_id: {programme: '$programme', status: '$status'}, count: {$sum: 1}}}]),
      Report.aggregate([{$match: await reportQuery({...f,q: undefined}, req.user, false)},
        {$group: {_id: '$programme', count: {$sum: 1}, participation: {$sum: '$participation'}}}]),
      Feedback.aggregate([{$match: await reportQuery({...f,q: undefined}, req.user, true)},
        {$group: {_id: '$programme', count: {$sum: 1}}}])
    ])
    const rows = colleges.map(c => {
      const members = programs.filter(p => same(p.college, c._id) &&
        (!f.trainer || p.trainers.some(t => same(t,f.trainer)) ||
          progress.some(x => same(x._id.programme,p._id)) || reports.some(x => same(x._id,p._id)) ||
          feedback.some(x => same(x._id,p._id))))
      const ids = new Set(members.map(x => String(x._id)))
      const counts = progress.filter(x => ids.has(String(x._id.programme)))
      const logs = reports.filter(x => ids.has(String(x._id)))
      const sum = rows => rows.reduce((total, x) => total + x.count, 0)
      return {_id: c._id, name: c.name, location: c.location, programmes: members.length,
        planned: sum(counts), completed: sum(counts.filter(x => x._id.status === 'completed')),
        partial: sum(counts.filter(x => x._id.status === 'partial')),
        pending: sum(counts.filter(x => x._id.status === 'pending')),
        reports: sum(logs), participation: logs.reduce((total,x) => total + x.participation, 0),
        feedback: sum(feedback.filter(x => ids.has(String(x._id))))}
    }).filter(x => x.programmes > 0)
    res.json({items: rows.slice((f.page - 1) * f.limit, f.page * f.limit), total: rows.length, page: f.page, limit: f.limit})
  })

  app.get('/api/export/:kind', admin, async (req,res) => {
    const kind = req.params.kind
    if (!['attendance','reports','progress'].includes(kind)) fail(404, 'Export not found')
    const f = schemas.filters.parse(req.query)
    const [users, programmes, colleges, batches] = await Promise.all([
      User.find({role: 'trainer'}).select('name').lean(), Programme.find().select('name college').lean(), College.find().select('name').lean(), Batch.find().select('name').lean()
    ])
    const batchNames = new Map(batches.map(x => [String(x._id), x.name]))
    const names = new Map(users.map(x => [userName(x), x.name]))
    const collegeNames = new Map(colleges.map(x => [String(x._id), x.name]))
    const programmeNames = new Map(programmes.map(x => [String(x._id), [collegeNames.get(String(x.college)), x.name]]))
    const context = row => [...(programmeNames.get(String(row.programme)) ?? []), names.get(String(row.trainer)), batchNames.get(String(row.batch))]
    if (kind === 'attendance') {
      return sendCsv(res, kind, ['Trainer','Date IST','Login IST','Logout IST','Effective login IST','Effective logout IST','Working minutes','Correction'],
        Session.aggregate([{$match: await attendanceQuery(f, req.user)}, ...attendanceFields, stripToken, {$sort: byDate}]).cursor({batchSize: 500}),
        x => [names.get(String(x.user)), x.date, x.login, x.logout, x.effectiveLogin, x.effectiveLogout, x.minutes, x.correction?.status])
    }
    if (kind === 'reports') {
      return sendCsv(res, kind, ['College','Programme','Trainer','Batch','Date IST','Status','Completed topics','Practical','Assignment','Participation','Report','Challenges'],
        Report.find(await reportQuery(f, req.user, false)).sort(byDate).lean().cursor(),
        x => [...context(x), x.date, x.status, x.topics, x.practical, x.assignment, x.participation, x.summary, x.challenges])
    }
    return sendCsv(res, kind, ['College','Programme','Trainer','Batch','Day','Date IST','Planned topics','Completed topics','Status'],
      Lesson.aggregate([...(await progressStages(f, req.user)), {$sort: byDate}]).cursor({batchSize: 500}),
      x => [...context(x), x.day, x.date, x.topics, x.report?.topics, x.status])
  })
}
