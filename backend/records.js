import { StudentAttendance, Assessment, ProjectAllocation } from './models.js'
import bcrypt from 'bcrypt'
import { json, raw } from 'express'
import { User, College, Department, Batch, Programme, SyllabusPdf, Lesson, Report, Feedback, istDay } from './models.js'
import { batchSelection, id, schemas, trainerEdit } from './validation.js'
import { admin, trainer, fail, publicUser, canManageWorkspace, canCreateManagers } from './auth.js'

const assessmentName = 'Data Structures and Algorithms-JAVA CSE 2026-27'
const normalize = name => name.trim().replace(/\s+/g,' ').replace(/\s*-\s*/g,'-').toLowerCase()
const eligible = p => normalize(p.name) === normalize(assessmentName)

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

function selectedBatch(programme, requested) {
  const batch = requested ?? (programme.batches.length === 1 ? programme.batches[0] : undefined)
  if (!batch || !programme.batches.some(id => same(id, batch))) fail(400, 'Select a batch assigned to this programme')
  return batch
}

function selectedBatches(plan, requested) {
  const ids = Array.isArray(requested) ? requested : [requested]
  return [...new Set(ids.map(value => selectedBatch(plan,value)))]
}

async function validateLinks(resource, value, previous) {
  if (previous) {
    const parentFields = {departments: ['college'], batches: ['college','department'], programmes: ['college'], syllabus: ['programme']}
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
    const count = await Batch.countDocuments({_id:{$in:value.batches}, college:value.college})
    if (count !== value.batches.length) fail(400, 'All batches must belong to the selected college')
    if (previous) {
      const removed = {programme:previous._id, batch:{$nin:value.batches}}
      if (await Lesson.exists(removed) || await SyllabusPdf.exists(removed))
        fail(409, 'Keep batches that already have syllabus days or PDFs')
    }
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
    value.batch = selectedBatch(programme, value.batch ?? previous?.batch)
    if (previous && !same(value.batch, previous.batch)) fail(409, 'A syllabus day cannot change batches')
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
    const plan = await requireRef(Programme, programme, 'Programme')
    const batches = selectedBatches(plan, batchSelection.parse(req.query.batch))
    const save = async session => {
      for (const batch of batches) {
        await SyllabusPdf.updateOne({programme, batch}, {$set:{data}}, {upsert:true, session})
      }
    }
    if (batches.length === 1) await save()
    else await SyllabusPdf.db.transaction(save)
    res.sendStatus(204)
  })

  app.get('/api/programmes/:id/syllabus-pdf', async (req, res) => {
    const programme = id.parse(req.params.id)
    const plan = await Programme.findOne(programmeQuery({programme}, req.user))
    if (!plan) fail(404, 'Programme not found')
    const batch = selectedBatch(plan, id.optional().parse(req.query.batch))
    const pdf = await SyllabusPdf.findOne({programme, batch})
    if (!pdf) fail(404, 'No syllabus PDF has been saved for this batch')
    res.type('application/pdf').set('Content-Disposition', 'attachment; filename="syllabus.pdf"').send(pdf.data)
  })

  app.post('/api/syllabus/import', admin, json({limit: '4mb'}), async (req, res) => {
    const {programme, batch:requested, days} = schemas.syllabusImport.parse(req.body)
    await Lesson.db.transaction(async session => {
      const plan = await Programme.findById(programme).session(session)
      if (!plan) fail(400, 'Programme does not exist')
      const batches = selectedBatches(plan, requested)
      const outside = days.find(row => row.date < plan.start || row.date > plan.end)
      if (outside) fail(400, `Day ${outside.day} must fall within the programme dates`)
      const existing = await Lesson.findOne({programme, batch:{$in:batches}, day: {$in: days.map(row => row.day)}}).session(session)
      if (existing) {
        const conflict = await Batch.findById(existing.batch).session(session)
        fail(409, 'Day ' + existing.day + ' already exists for ' + conflict.name + '. No days were imported.')
      }
      for (const batch of batches) {
        await Lesson.insertMany(days.map(row => ({...row, programme, batch})), {session})
      }
    })
    res.status(201).json({count: days.length})
  })

  app.get('/api/student-attendance', async (req,res) => {
    const f = schemas.filters.parse(req.query)
    const query = {}
    if (req.user.role === 'trainer') query.trainer = req.user._id
    else if (f.trainer) query.trainer = f.trainer
    if (f.from || f.to) query.date = dateRange(f)
    res.json(await page(StudentAttendance,query,f,{date:-1,_id:-1}))
  })

  app.put('/api/student-attendance', trainer, async (req,res) => {
    const {date,count} = schemas.studentAttendance.parse(req.body)
    if (date > istDay()) fail(400,'Choose today or an earlier date (IST)')
    const key = {trainer:req.user._id,date}
    const saved = await StudentAttendance.findOneAndUpdate(key,{$set:{count}},
      {upsert:true,returnDocument:'after',runValidators:true})
    res.json(saved)
  })

  app.get('/api/assessments', async (req,res) => {
    const f = schemas.filters.parse(req.query)
    const own = req.user.role === 'trainer'
    const query = {}
    if (own) {
      const assigned = await Programme.find({trainers:req.user._id}).select('name').lean()
      const ids = assigned.filter(eligible).map(p => p._id)
      if (!ids.length) fail(403,'This assessment programme is not assigned to you')
      query.programme = {$in:ids}
      query.trainer = req.user._id
    } else if (req.user.role !== 'admin') fail(403,'Administrator access required')
    res.json(await page(Assessment,query,f,{date:-1,_id:-1}))
  })

  app.post('/api/assessments', trainer, async (req,res) => {
    const value = schemas.assessment.parse(req.body)
    const plan = await Programme.findOne({_id:value.programme,trainers:req.user._id})
    if (!plan || !eligible(plan)) fail(403,'This assessment programme is not assigned to you')
    if (value.date < plan.start || value.date > plan.end || value.date > istDay())
      fail(400,'Choose a programme date up to today (IST)')
    const ids = value.sections.map(section => selectedBatch(plan,section.batch))
    if (new Set(ids).size !== ids.length) fail(400,'Select each batch once')
    for (const section of value.sections) {
      const rolls = section.students.map(s => s.roll.toLowerCase()).filter(Boolean)
      if (new Set(rolls).size !== rolls.length) fail(400,'Roll numbers must be unique within each batch')
      if (section.students.some(s => s.marks > value.maxMarks)) fail(400,'Scores cannot exceed the maximum marks')
      section.students.sort((a,b) => b.marks - a.marks)
    }
    res.status(201).json(await Assessment.create({...value,trainer:req.user._id}))
  })

  app.get('/api/projects', async (req,res) => {
    const filter = canManageWorkspace(req.user) ? {} : {_id:req.user._id}
    res.json(await ProjectAllocation.find(filter).sort({updatedAt:-1}).populate('projects.programme','name').lean())
  })

  async function projectInput(req, projectId) {
    const {allocated,...project} = schemas.project.parse(req.body)
    if (projectId || allocated === undefined) {
      if (allocated !== undefined || project.programme !== undefined) {
        fail(400,'Programme and allocation can only be entered on the first project')
      }
      // New titles inherit the first programme. Preserve older titles' original assignments on edit.
      const record = await ProjectAllocation.findById(req.user._id).select('projects.programme projects._id').lean()
      const source = projectId ? record?.projects.find(p => same(p._id,projectId)) : record?.projects[0]
      if (!source && projectId) fail(404,'Project not found')
      if (!source) fail(409,'Enter the allocation and programme with your first project')
      project.programme = source.programme
    }
    if (!project.programme) fail(400,'Select a programme for your first project')
    if (!await Programme.exists({_id:project.programme, trainers:req.user._id})) {
      fail(403,'Select a programme assigned to you')
    }
    return {allocated, project:{...project,updated:new Date()}}
  }

  app.post('/api/projects', trainer, async (req,res) => {
    const {allocated,project} = await projectInput(req)
    const _id = req.user._id
    if (allocated !== undefined) {
      // The trainer ID makes simultaneous first submissions mutually exclusive.
      try {
        await ProjectAllocation.create({_id,allocated,projects:[project]})
      } catch (error) {
        if (error.code === 11000) fail(409,'Allocation already saved. Refresh to see your projects.')
        throw error
      }
    } else {
      const result = await ProjectAllocation.updateOne(
        {_id,$expr:{$lt:[{$size:'$projects'},'$allocated']}}, {$push:{projects:project}})
      if (!result.matchedCount) fail(409,'Enter your initial allocation or update an existing project if all slots are filled.')
    }
    res.status(201).json({saved:true})
  })

  app.put('/api/projects/:id', trainer, async (req,res) => {
    const projectId = id.parse(req.params.id)
    const {project} = await projectInput(req,projectId)
    const result = await ProjectAllocation.updateOne(
      {_id:req.user._id,'projects._id':projectId}, {$set:{'projects.$':{...project,_id:projectId}}})
    if (!result.matchedCount) fail(404,'Project not found')
    res.sendStatus(204)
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
      Batch.find(isAdmin ? {} : {_id: {$in: visible.flatMap(p => p.batches)}}).sort({name: 1}).lean(),
      isAdmin ? User.find({role: 'trainer'}).select('name active').sort({name: 1}).lean() : [],
      canCreateManagers(req.user)
    ])
    res.json({assessmentProgrammes:programmes.filter(eligible).map(p => p._id),isAdministrator:req.user.role === 'admin', programmes, history, colleges, departments, batches, trainers, canCreateManagers: mayCreateManagers})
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
          if (f.batch) query.batch = f.batch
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

  app.put('/api/trainers/:id/password', async (req,res) => {
    if (req.user.role !== 'admin') fail(403, 'Administrator access required')
    const {password} = schemas.trainerPassword.parse(req.body)
    const query = {_id:id.parse(req.params.id),role:'trainer'}
    const result = await User.updateOne(query, {
      $set:{passwordHash:await bcrypt.hash(password,12)}, $inc:{version:1}
    })
    if (!result.matchedCount) fail(404, 'Trainer not found')
    res.sendStatus(204)
  })

  app.post('/api/taught', async (req, res) => {
    const {programme, batch:requested, trainer, day, date, topics, practical} = schemas.taught.parse(req.body)
    if (req.user.role !== 'admin' && (req.user.role !== 'trainer' || trainer))
      fail(403, 'Only administrators can enter records for another trainer')
    const teacher = req.user.role === 'admin' ? trainer : req.user._id
    if (!teacher) fail(400, 'Select a trainer')
    const assigned = await Programme.findOne({_id:programme, trainers:teacher})
    if (!assigned) fail(404, 'Assigned programme not found')
    const batches = selectedBatches(assigned, requested)
    if (date < assigned.start || date > assigned.end || date > istDay())
      fail(400, 'Choose a programme date up to today (IST)')
    const save = async session => {
      const lessons = []
      for (const batch of batches) {
        const lesson = await Lesson.findOneAndUpdate({programme, batch, day}, {
          $setOnInsert:{programme, batch, day, date, topics, practical, assignment:'', addedBy:req.user._id, createdAt:new Date(), updatedAt:new Date()}
        }, {upsert:true, returnDocument:'after', session, timestamps:false})
        const conflict = async message => {
          const item = await Batch.findById(batch).session(session ?? null)
          fail(409, item.name + ' / Day ' + day + ' ' + message + '. No records were added.')
        }
        if (lesson.date !== date) await conflict('is scheduled for ' + lesson.date)
        const key = {lesson:lesson._id, trainer:teacher}
        const result = await Report.updateOne(key, {$setOnInsert:{
          ...key, programme, batch, date, topics, practical, status:'completed',
          participation:0, assignment:'', summary:'', challenges:'', createdAt:new Date(), updatedAt:new Date()
        }}, {upsert:true, session, timestamps:false})
        if (!result.upsertedCount) await conflict('already has a report')
        lessons.push(lesson._id)
      }
      return lessons
    }
    const lessons = batches.length === 1 ? await save() : await Lesson.db.transaction(save)
    res.status(201).json({lesson:lessons[0], lessons})
  })

  app.put('/api/reports/:lesson', trainer, async (req, res) => {
    const value = schemas.report.parse(req.body)
    const lesson = await Lesson.findById(id.parse(req.params.lesson))
    const programme = lesson && await Programme.findOne({_id: lesson.programme, trainers: req.user._id}).populate('batches')
    if (!programme) fail(404, 'Assigned syllabus day not found')
    if (lesson.date > istDay()) fail(400, 'Reports open on the scheduled training date')
    const batch = programme.batches.find(item => same(item._id, lesson.batch))
    if (!batch) fail(404, 'Assigned batch not found')
    if (value.participation > batch.size) fail(400, 'Participation cannot exceed batch size')
    const key = {lesson: lesson._id, trainer: req.user._id}
    const values = {...value, programme: programme._id, batch:lesson.batch, date: lesson.date}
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
