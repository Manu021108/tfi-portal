import bcrypt from 'bcrypt'
import { json, raw } from 'express'
import { User, College, Department, Batch, Programme, SyllabusPdf, Lesson, Report, Feedback, istDay } from './models.js'
import { id, schemas, trainerEdit } from './validation.js'
import { admin, trainer, fail, publicUser, canManageWorkspace, canCreateManagers } from './auth.js'

export const resources = {
  trainers: User, colleges: College, departments: Department, batches: Batch, programmes: Programme, syllabus: Lesson
}
export const regex = text => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
export const dateRange = ({from,to}) => ({
  ...(from && {$gte: from}), ...(to && {$lte: to})
})
export const page = async (model, query, filters, sort = {createdAt: -1, _id: -1}) => {
  const [items, total] = await Promise.all([
    model.find(query).sort(sort).skip((filters.page - 1) * filters.limit).limit(filters.limit).lean(),
    model.countDocuments(query)
  ])
  return {items, total, page: filters.page, limit: filters.limit}
}
export const same = (a, b) => String(a) === String(b)
export const programmeQuery = (filters, user) => ({
  ...(filters.programme && {_id: filters.programme}),
  ...(filters.college && {college: filters.college}),
  ...(user.role === 'trainer' ? {trainers: user._id} : filters.trainer ? {trainers: filters.trainer} : {})
})
async function requireRef(model, value, label) {
  const item = await model.findById(value)
  if (!item) fail(400, `${label} does not exist`)
  return item
}

async function validateLinks(resource, value, previous) {
  if (previous) {
    const parentFields = {departments: ['college'], batches: ['college','department'], programmes: ['college','batch'], syllabus: ['programme']}
    for (const key of parentFields[resource] ?? []) {
      if (!same(previous[key], value[key])) fail(409, 'Create a new record to change its parent')
    }
  }
  if (value.college) await requireRef(College, value.college, 'College')
  if (resource === 'batches') {
    const department = await requireRef(Department, value.department, 'Department')
    if (!same(department.college, value.college)) fail(400, 'Department must belong to the selected college')
  }
  if (resource === 'programmes') {
    const batch = await requireRef(Batch, value.batch, 'Batch')
    if (!same(batch.college, value.college)) fail(400, 'Batch must belong to the selected college')
    const additions = value.trainers.filter(trainerId => !previous?.trainers.some(existing => same(existing, trainerId)))
    if (await User.countDocuments({_id: {$in: additions}, role: 'trainer', active: true}) !== additions.length) {
      fail(400, 'Select active trainer accounts')
    }
    if (previous && await Lesson.exists({programme: previous._id, $or: [{date: {$lt: value.start}}, {date: {$gt: value.end}}]})) {
      fail(409, 'Programme dates must include existing syllabus dates')
    }
  }
  if (resource === 'syllabus') {
    const programme = await requireRef(Programme, value.programme, 'Programme')
    if (value.date < programme.start || value.date > programme.end) fail(400, 'Syllabus date must fall within the programme')
    if (previous && previous.date !== value.date && await Report.exists({lesson: previous._id})) {
      fail(409, 'A reported syllabus day retains its original date')
    }
  }
}

export function registerRecords(app) {
  app.post('/api/managers', async (req, res) => {
    if (!await canCreateManagers(req.user)) fail(403, 'Only the first administrator can create managers')
    const {name, email, password} = schemas.managers.parse(req.body)
    const manager = await User.create({name, email, role: 'manager', passwordHash: await bcrypt.hash(password, 12)})
    res.status(201).json(publicUser(manager))
  })

  app.put('/api/programmes/:id/syllabus-pdf', admin, raw({type:'application/pdf', limit:'10mb', inflate:false}), async (req, res) => {
    const programme = id.parse(req.params.id)
    const data = req.body
    if (!Buffer.isBuffer(data) || !/^%PDF-\d\.\d/.test(data.subarray(0, 8).toString('ascii'))) {
      fail(400, 'Choose a valid PDF file')
    }
    await requireRef(Programme, programme, 'Programme')
    await SyllabusPdf.updateOne({_id:programme}, {$set:{data}}, {upsert:true})
    res.sendStatus(204)
  })

  app.get('/api/programmes/:id/syllabus-pdf', async (req, res) => {
    const programme = id.parse(req.params.id)
    if (!await Programme.exists(programmeQuery({programme}, req.user))) fail(404, 'Programme not found')
    const pdf = await SyllabusPdf.findById(programme)
    if (!pdf) fail(404, 'No syllabus PDF has been saved for this programme')
    res.type('application/pdf').set('Content-Disposition', 'attachment; filename="syllabus.pdf"').send(pdf.data)
  })

  app.post('/api/syllabus/import', admin, json({limit: '4mb'}), async (req, res) => {
    const {programme, days} = schemas.syllabusImport.parse(req.body)
    await Lesson.db.transaction(async session => {
      const plan = await Programme.findById(programme).session(session)
      if (!plan) fail(400, 'Programme does not exist')
      const outside = days.find(row => row.date < plan.start || row.date > plan.end)
      if (outside) fail(400, `Day ${outside.day} must fall within the programme dates`)
      const existing = await Lesson.findOne({programme, day: {$in: days.map(row => row.day)}}).session(session)
      if (existing) fail(409, `Day ${existing.day} already exists for this programme`)
      await Lesson.insertMany(days.map(row => ({...row, programme})), {session})
    })
    res.status(201).json({count: days.length})
  })

  app.get('/api/options', async (req, res) => {
    const isAdmin = canManageWorkspace(req.user)
    const programmes = await Programme.find(isAdmin ? {} : {trainers: req.user._id}).sort({name: 1}).lean()
    const historic = isAdmin ? [] : await Promise.all([
      Report.distinct('programme', {trainer: req.user._id}),
      Feedback.distinct('programme', {trainer: req.user._id})
    ])
    const history = isAdmin ? [] : await Programme.find({_id: {$in: historic.flat(), $nin: programmes.map(x => x._id)}}).lean()
    const visible = [...programmes, ...history]
    const [colleges, departments, batches, trainers, mayCreateManagers] = await Promise.all([
      College.find(isAdmin ? {} : {_id: {$in: visible.map(p => p.college)}}).sort({name: 1}).lean(),
      Department.find(isAdmin ? {} : {college: {$in: visible.map(p => p.college)}}).sort({name: 1}).lean(),
      Batch.find(isAdmin ? {} : {_id: {$in: visible.map(p => p.batch)}}).sort({name: 1}).lean(),
      isAdmin ? User.find({role: 'trainer'}).select('name active').sort({name: 1}).lean() : [],
      canCreateManagers(req.user)
    ])
    res.json({programmes, history, colleges, departments, batches, trainers, canCreateManagers: mayCreateManagers})
  })

  for (const [resource, model] of Object.entries(resources)) {
    app.get(`/api/${resource}`, resource === 'programmes' || resource === 'syllabus' ? (req,res,next) => next() : admin,
      async (req, res) => {
        const f = schemas.filters.parse(req.query)
        let query = {}
        if (resource === 'trainers') query.role = 'trainer'
        if (resource === 'programmes') {
          query = {...programmeQuery(f, req.user), ...(f.from && {end: {$gte: f.from}}), ...(f.to && {start: {$lte: f.to}})}
        }
        if (resource === 'syllabus') {
          const ids = await Programme.find(programmeQuery(f, req.user)).distinct('_id')
          query.programme = {$in: ids}
          if (f.from || f.to) query.date = dateRange(f)
        }
        if (f.college && ['departments', 'batches'].includes(resource)) query.college = f.college
        if (f.q) {
          const search = regex(f.q)
          Object.assign(query, resource === 'trainers' ? {$or: [{name: search}, {email: search}]} :
            {[resource === 'syllabus' ? 'topics' : 'name']: search})
        }
        const result = await page(model, query, f, resource === 'syllabus' ? {date: 1, day: 1, _id: 1} : undefined)
        if (resource === 'syllabus' && canManageWorkspace(req.user)) {
          const reports = await Report.find({lesson: {$in: result.items.map(x => x._id)}})
            .select('lesson trainer topics practical').lean()
          result.items = result.items.map(item => ({...item, reports: reports.filter(r => r.lesson.equals(item._id))}))
        }
        if (resource === 'syllabus' && req.user.role === 'trainer') {
          const reports = await Report.find({trainer: req.user._id, lesson: {$in: result.items.map(x => x._id)}}).lean()
          const byLesson = new Map(reports.map(x => [String(x.lesson), x]))
          result.items = result.items.map(item => ({...item, report: byLesson.get(String(item._id)) ?? null}))
        }
        res.json(result)
      })
    app.post(`/api/${resource}`, admin, async (req, res) => {
      const value = schemas[resource].parse(req.body)
      await validateLinks(resource, value)
      if (resource === 'trainers') {
        const {password, ...details} = value
        const user = await User.create({...details, role: 'trainer', passwordHash: await bcrypt.hash(password, 12)})
        return res.status(201).json(publicUser(user))
      }
      res.status(201).json(await model.create(value))
    })
    app.put(`/api/${resource}/:id`, admin, async (req, res) => {
      const recordId = id.parse(req.params.id)
      const value = (resource === 'trainers' ? trainerEdit : schemas[resource]).parse(req.body)
      const query = {_id: recordId, ...(resource === 'trainers' && {role: 'trainer'})}
      const record = await model.findOne(query)
      if (!record) fail(404, 'Record not found')
      await validateLinks(resource, value, record)
      const update = {$set: value}
      if (resource === 'trainers' && (!value.active || value.email !== record.email)) update.$inc = {version: 1}
      const saved = await model.findOneAndUpdate(query, update, {returnDocument: 'after', runValidators: true})
      res.json(resource === 'trainers' ? publicUser(saved) : saved)
    })
  }

  app.post('/api/taught', trainer, async (req, res) => {
    const {programme, day, date, topics, practical} = schemas.taught.parse(req.body)
    const assigned = await Programme.findOne({_id:programme, trainers:req.user._id})
    if (!assigned) fail(404, 'Assigned programme not found')
    if (date < assigned.start || date > assigned.end || date > istDay())
      fail(400, 'Choose a programme date up to today (IST)')
    const lesson = await Lesson.findOneAndUpdate({programme, day}, {
      $setOnInsert:{programme, day, date, topics, practical, assignment:'', addedBy:req.user._id}
    }, {upsert:true, returnDocument:'after'})
    if (lesson.date !== date) fail(409, 'Day ' + day + ' is scheduled for ' + lesson.date)
    const key = {lesson:lesson._id, trainer:req.user._id}
    const result = await Report.updateOne(key, {$setOnInsert:{
      ...key, programme, date, topics, practical, status:'completed',
      participation:0, assignment:'', summary:'', challenges:''
    }}, {upsert:true})
    if (!result.upsertedCount) fail(409, 'This day already has a report. Use Edit report in Day-wise syllabus.')
    res.status(201).json({lesson:lesson._id})
  })

  app.put('/api/reports/:lesson', trainer, async (req, res) => {
    const value = schemas.report.parse(req.body)
    const lesson = await Lesson.findById(id.parse(req.params.lesson))
    const programme = lesson && await Programme.findOne({_id: lesson.programme, trainers: req.user._id}).populate('batch')
    if (!programme) fail(404, 'Assigned syllabus day not found')
    if (lesson.date > istDay()) fail(400, 'Reports open on the scheduled training date')
    if (value.participation > programme.batch.size) fail(400, 'Participation cannot exceed batch size')
    const key = {lesson: lesson._id, trainer: req.user._id}
    const values = {...value, programme: programme._id, date: lesson.date}
    let saved
    try {
      saved = await Report.findOneAndUpdate(key, {$set: values}, {upsert: true, returnDocument: 'after', runValidators: true})
    } catch (error) {
      if (error.code !== 11000) throw error
      saved = await Report.findOneAndUpdate(key, {$set: values}, {returnDocument: 'after', runValidators: true})
    }
    res.json(saved)
  })

  app.post('/api/feedback', async (req, res) => {
    const {source, programme, trainer: trainerId, ...details} = schemas.feedback.parse(req.body)
    const isAdmin = canManageWorkspace(req.user)
    if ((source === 'trainer') === isAdmin) fail(403, 'This feedback source is unavailable for your role')
    const subject = isAdmin ? id.parse(trainerId) : req.user._id
    if (!await Programme.exists({_id: programme, trainers: subject}) &&
        !(isAdmin && await Report.exists({programme, trainer: subject}))) {
      fail(400, 'Select a trainer associated with the programme')
    }
    res.status(201).json(await Feedback.create({
      ...details, source, programme, trainer: subject, author: req.user._id, date: istDay()
    }))
  })
}
