import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import mongoose from 'mongoose'
import { createApp } from './app.js'
import { closeDueShifts } from './monitoring.js'
import { connect, migrateProgrammeBatches } from './config.js'
import { Session, Programme, Lesson, Report, SyllabusPdf, User, istDay } from './models.js'
import { seedTestFixtures, testPassword } from './test-fixtures.js'

const uri = process.env.TEST_MONGODB_URI

test('Portal API against MongoDB', {skip: !uri && 'Set TEST_MONGODB_URI to run the MongoDB integration tests'}, async t => {
  const database = 'tfi_test_' + randomUUID().replaceAll('-', '').slice(0, 28)
  try {
    await connect({MONGODB_URI: uri, DB_NAME: database})
  } catch (error) {
    await mongoose.disconnect()
    throw error
  }
  t.after(async () => {
    try {
      for (const collection of Object.values(mongoose.connection.collections)) {
        await collection.drop()
      }
    } finally {
      await mongoose.disconnect()
    }
  })
  await t.test('Existing single-batch data migrates once without changing lesson links', async () => {
    const batch = new mongoose.Types.ObjectId()
    const {insertedId:programme} = await Programme.collection.insertOne({batch})
    const {insertedId:lesson} = await Lesson.collection.insertOne({programme,day:1})
    await Report.collection.insertOne({programme,lesson})
    await SyllabusPdf.collection.insertOne({_id:programme,data:Buffer.from('legacy')})
    await Lesson.collection.createIndex({programme:1,day:1},{unique:true})
    await migrateProgrammeBatches()
    await migrateProgrammeBatches()
    assert.deepEqual((await Programme.findById(programme).lean()).batches,[batch])
    assert.ok((await Lesson.findById(lesson)).batch.equals(batch))
    assert.ok((await Report.findOne({lesson})).batch.equals(batch))
    assert.equal((await SyllabusPdf.findOne({programme,batch})).data.toString(),'legacy')
    await SyllabusPdf.deleteOne({programme,batch})
    await Report.deleteOne({lesson})
    await Lesson.deleteOne({_id:lesson})
    await Programme.deleteOne({_id:programme})
  })
  await seedTestFixtures()
  await seedTestFixtures()
  const app = createApp({secret: randomUUID() + randomUUID(), origins:['https://example.test']})
  const server = app.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(() => new Promise((resolve,reject) => server.close(error => error ? reject(error) : resolve())))
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  async function call(path, {token, method = 'GET', body, status = 200, headers = {}} = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {...headers, ...(token && {Authorization:'Bearer ' + token}), ...(body && {'Content-Type':'application/json'})},
      ...(body && {body:JSON.stringify(body)})
    })
    const raw = await response.text()
    assert.equal(response.status,status,method + ' ' + path + ' ' + raw.slice(0,350))
    if (response.headers.get('Content-Type')?.includes('json')) return JSON.parse(raw)
    return raw
  }
  const login = (local, status = 200, password = testPassword) => call('/login',{
    method:'POST', body:{email:local + '@tfi.example',password}, status
  })
  const put = (local, token, body, status = 200) => call(local,{method:'PUT',token,body,status})
  const post = (local, token, body, status = 201) => call(local,{method:'POST',token,body,status})
  let adminToken, trainerToken, mentorToken, options, college, department, batch, programme, lesson, mentor

  await t.test('Automatic checkout preserves early exits and catches up across midnight', async () => {
    const login = new Date('2025-01-01T17:00:00Z')
    const due = new Date('2025-01-02T01:00:00Z')
    const shift = {role:'trainer',date:istDay(login),login,open:true,dailyAttendance:true}
    const rows = await Session.create([
      {...shift,user:new mongoose.Types.ObjectId()},
      {...shift,user:new mongoose.Types.ObjectId(),open:false,logout:new Date(+login + 60000)},
      {...shift,user:new mongoose.Types.ObjectId(),login:new Date(+login + 1)}
    ])
    try {
      await closeDueShifts(new Date(+due - 1))
      assert.equal((await Session.findById(rows[0]._id)).open,true)
      await closeDueShifts(due)
      const closed = await Session.findById(rows[0]._id)
      assert.equal(closed.open,false)
      assert.deepEqual(closed.logout,due)
      assert.equal((await Session.findById(rows[2]._id)).open,true)
      await closeDueShifts(new Date(+due + 3600000))
      assert.deepEqual((await Session.findById(rows[2]._id)).logout,new Date(+due + 1))
      assert.deepEqual((await Session.findById(rows[1]._id)).logout,rows[1].logout)
    } finally {
      await Session.deleteMany({_id:{$in:rows.map(row => row._id)}})
    }
  })

  await t.test('Health, credentials, session rotation and role boundaries', async () => {
    assert.deepEqual(await call('/health'),{ok:true})
    await login('admin',401,'invalid-password')
    adminToken = (await login('admin')).token
    const first = await login('trainer')
    const attempts = await Promise.all([login('trainer'), login('trainer')])
    const checks = await Promise.all(attempts.map(x => fetch(base + '/me',{headers:{Authorization:'Bearer ' + x.token}})))
    assert.deepEqual(checks.map(x => x.status).sort(), [200,401])
    trainerToken = attempts[checks.findIndex(x => x.ok)].token
    await call('/me',{token:first.token,status:401})
    const trainer = await call('/me',{token:trainerToken})
    assert.equal(trainer.role,'trainer')
    assert.equal(trainer.passwordHash,undefined)
    await call('/trainers',{token:trainerToken,status:403})
    await call('/dashboard',{status:401})
    options = await call('/options',{token:adminToken})
    mentor = options.trainers.find(x => x.name === 'Priya Rao')
    mentorToken = (await login('mentor')).token
    assert.equal(await call('/attendance/current',{token:trainerToken}),null)
    await call('/attendance/check-in',{token:adminToken,method:'POST',status:403})
    const shifts = await Promise.all(Array.from({length: 2}, () =>
      post('/attendance/check-in',trainerToken,undefined,200)))
    assert.equal(shifts[0]._id,shifts[1]._id)
    const openDay = await call('/dashboard?from=' + istDay(),{token:trainerToken})
    assert.equal(openDay.attendedDays[trainer._id],1)
    const result = await call('/attendance?from=' + istDay(),{token:trainerToken})
    assert.equal(result.total,1)
    assert.ok(result.items[0].login)
    assert.equal(result.items[0].effectiveLogout,undefined)
    assert.equal(result.items[0].tokenId,undefined)
  })

  await t.test('Trainer lifecycle and college catalogue validation', async () => {
    const account = await post('/trainers',adminToken,{name:'New Trainer',email:'new@tfi.example',password:'Welcome-TFI!2026'})
    assert.equal(account.active,true)
    await post('/trainers',adminToken,{name:'Duplicate',email:'NEW@TFI.EXAMPLE',password:'Welcome-TFI!2026'},409)
    const session = await login('new',200,'Welcome-TFI!2026')
    await put('/trainers/' + account._id,adminToken,{name:'Updated Trainer',email:account.email,active:false})
    await call('/me',{token:session.token,status:401})
    await login('new',401,'Welcome-TFI!2026')

    college = await post('/colleges',adminToken,{name:'Test College',location:'Warangal'})
    await put('/colleges/' + college._id,adminToken,{name:'Test College',location:'Hyderabad'})
    department = await post('/departments',adminToken,{name:'Computer Science',college:college._id})
    await post('/batches',adminToken,{name:'Wrong Parent',college:options.colleges[0]._id,department:department._id,size:25},400)
    batch = await post('/batches',adminToken,{name:'CSE Test',college:college._id,department:department._id,size:25})
    const selected = options.trainers.find(x => x.name === 'Manish Kumar Sahu')
    const yesterday = istDay(new Date(Date.now() - 86400_000))
    const value = {name:'Test Programme',college:college._id,batch:batch._id,start:yesterday,end:istDay(),trainers:[selected._id],description:'API test'}
    programme = await post('/programmes',adminToken,value)
    await put('/programmes/' + programme._id,adminToken,{...value,description:'Updated API test'})
    lesson = await post('/syllabus',adminToken,{programme:programme._id,day:1,date:yesterday,topics:'API design',practical:'Write a route',assignment:'Submit HTTP examples'})
    await put('/syllabus/' + lesson._id,adminToken,{programme:programme._id,day:1,date:yesterday,topics:'API design and validation',practical:'Build a route',assignment:'Submit HTTP examples'})
    const scoped = await call('/programmes?college=' + college._id,{token:trainerToken})
    assert.equal(scoped.total,1)
    const denied = await call('/syllabus?programme=' + programme._id,{token:mentorToken})
    assert.equal(denied.total,0)
  })

  await t.test('Project allocation is entered once and scoped to the trainer', async () => {
    const project = {title:'Portal',status:'Pending'}
    const first = {...project,programme:programme._id,allocated:2}
    await post('/projects',trainerToken,{...project,allocated:2},400)
    await post('/projects',adminToken,first,403)
    await post('/projects',mentorToken,first,403)
    await post('/projects',trainerToken,project,409)
    await post('/projects',trainerToken,{...first,status:'Unknown'},400)
    await post('/projects',trainerToken,first)
    await post('/projects',trainerToken,first,409)
    await post('/projects',trainerToken,{...project,programme:programme._id},400)
    await post('/projects',trainerToken,{...project,title:'Dashboard',status:'Progress'})
    await post('/projects',trainerToken,project,409)
    assert.deepEqual(await call('/projects',{token:mentorToken}),[])
    const [record] = await call('/projects',{token:trainerToken})
    assert.equal(record.allocated,2)
    assert.equal(record.projects.length,2)
    assert.equal(record.projects[1].programme._id,programme._id)
    const path = '/projects/' + record.projects[0]._id
    await put(path,mentorToken,project,404)
    await put(path,trainerToken,{...project,programme:programme._id},400)
    await put(path,trainerToken,first,400)
    await put(path,trainerToken,{...project,status:'Built'},204)
    const [updated] = await call('/projects',{token:adminToken})
    assert.equal(updated.projects[0].status,'Built')
    assert.equal(updated.projects[0].programme._id,programme._id)
  })

  await t.test('Daily reports, syllabus progress, feedback and CSV exports', async () => {
    const body = {status:'completed',topics:'API design',practical:'Route implementation',
      assignment:'HTTP examples', participation:23, summary:'=formula test with commas, and quotes "yes"',
      challenges:'Two students needed support'}
    await put('/reports/' + lesson._id,mentorToken,body,404)
    await put('/reports/' + lesson._id,trainerToken,{...body,participation:26},400)
    await put('/reports/' + lesson._id,trainerToken,{...body,summary:'',topics:' '},400)
    const initial = await call('/progress?programme=' + programme._id,{token:adminToken})
    assert.equal(initial.items[0].status,'pending')
    await put('/reports/' + lesson._id,trainerToken,{...body,summary:''})
    await Promise.all([put('/reports/' + lesson._id,trainerToken,body),put('/reports/' + lesson._id,trainerToken,body)])
    assert.equal(await Report.countDocuments({lesson:lesson._id}),1)
    const match = await call('/reports?q=formula&limit=1&programme=' + programme._id,{token:adminToken})
    assert.equal(match.total,1)
    assert.equal(match.items[0].participation,23)
    const progress = await call('/progress?programme=' + programme._id,{token:adminToken})
    assert.equal(progress.items[0].status,'completed')
    const feedback = {programme:programme._id,rating:4,students:'Engaged',facilities:'Adequate lab',session:'Useful session'}
    await post('/feedback',trainerToken,{...feedback,source:'trainer'})
    await post('/feedback',trainerToken,{...feedback,source:'student'},403)
    await post('/feedback',adminToken,{...feedback,source:'faculty',trainer:programme.trainers[0]})
    const log = await call('/feedback?college=' + college._id,{token:adminToken})
    assert.equal(log.total,2)
    const summary = await call('/summaries?college=' + college._id,{token:adminToken})
    assert.deepEqual([summary.items[0].planned,summary.items[0].completed,summary.items[0].participation],[1,1,23])
    const dashboard = await call('/dashboard',{token:adminToken})
    assert.equal(dashboard.activeTrainers,2)
    assert.ok(dashboard.progress.completed > 0)
    assert.equal((await call('/dashboard',{token:trainerToken})).programmeCount,3)

    await call('/export/reports',{token:trainerToken,status:403})
    const csv = await call('/export/reports?programme=' + programme._id,{token:adminToken})
    assert.match(csv, /"'=formula test with commas, and quotes ""yes"""/)
    assert.match(await call('/export/progress?programme=' + programme._id,{token:adminToken}), /"API design and validation","API design","completed"/)
  })

  await t.test('Attendance check-out, correction approval and password change', async () => {
    const records = await call('/attendance',{token:trainerToken})
    const own = records.items.find(row => row.correction?.status === 'pending')
    assert.ok(own)
    await call('/attendance/' + own._id + '/correction',{method:'PATCH',token:trainerToken,status:403,body:{status:'approved',note:''}})
    await call('/attendance/' + own._id + '/correction',{method:'PATCH',token:adminToken,status:204,body:{status:'approved',note:'Validated with coordinator'}})
    const approved = (await call('/attendance',{token:trainerToken})).items.find(row => row._id === own._id)
    assert.equal(approved.minutes,420)
    assert.equal(approved.dailyMinutes,420)
    assert.notEqual(approved.logout,approved.effectiveLogout)
    const old = records.items.find(row => row.logout && !row.correction)
    await post('/attendance/' + old._id + '/correction',mentorToken,{
      proposedLogin:old.login,proposedLogout:old.logout,reason:'Unowned shift'
    },404)
    await post('/attendance/' + old._id + '/correction',trainerToken,{
      proposedLogin:old.login,proposedLogout:old.logout,reason:'Check recorded timestamps'
    })
    await call('/attendance/' + old._id + '/correction',{method:'PATCH',token:adminToken,status:204,
      body:{status:'rejected',note:'Times match original'}})
    const shift = await call('/attendance/current',{token:trainerToken})
    await post('/attendance/' + shift._id + '/check-out',mentorToken,undefined,409)
    await call('/logout',{method:'POST',token:trainerToken,status:204})
    await call('/me',{token:trainerToken,status:401})
    trainerToken = (await login('trainer')).token
    assert.equal((await call('/attendance/current',{token:trainerToken}))._id,shift._id)
    await post('/attendance/' + shift._id + '/check-out',trainerToken,undefined,204)
    await post('/attendance/' + shift._id + '/check-out',trainerToken,undefined,204)
    await call('/me',{token:trainerToken})
    const completed = await call('/attendance/current',{token:trainerToken})
    assert.equal(completed._id,shift._id)
    assert.ok(completed.logout)
    assert.ok(Date.parse(completed.logout) < Date.parse(shift.autoCheckoutAt))
    assert.equal(completed.autoCheckoutAt,null)
    await closeDueShifts(new Date(shift.autoCheckoutAt))
    assert.equal((await call('/attendance/current',{token:trainerToken})).logout,completed.logout)
    await post('/attendance/check-in',trainerToken,undefined,409)
    const today = await call('/attendance?from=' + istDay() + '&trainer=' + programme.trainers[0],{token:adminToken})
    assert.equal(today.total,1)
    assert.ok(today.items[0].logout)
    assert.ok(today.items[0].minutes >= 0)
    assert.match(await call('/export/attendance?trainer=' + programme.trainers[0],{token:adminToken}), /\+05:30/)
    await post('/password',mentorToken,{current:'wrong',password:'MyNewTFIPassword!26'},400)
    await post('/password',mentorToken,{current:testPassword,password:'MyNewTFIPassword!26'},204)
    await call('/me',{token:mentorToken,status:401})
    await login('mentor',401)
    mentorToken = (await login('mentor',200,'MyNewTFIPassword!26')).token
  })

  await t.test('Syllabus import validates and saves the whole batch', async () => {
    const day = {date: lesson.date, topics:'Team exercises', practical:'Lab', assignment:'Practice'}
    const days = [{...day, day:2}, {...day, day:3}]
    const importDays = (rows, status, token = adminToken) => post('/syllabus/import', token, {
      programme: programme._id, days: rows
    }, status)
    const list = () => call('/syllabus?programme=' + programme._id,{token:adminToken})
    await importDays(days,403,trainerToken)
    await importDays([days[0],days[0]],400)
    await importDays([days[0],{...days[1],date:'2000-01-01'}],400)
    await importDays([days[0],{...day,day:1}],409)
    assert.equal((await list()).total,1)
    assert.deepEqual(await importDays(days,201),{count:2})
    await importDays(days,409)
    const records = await list()
    assert.deepEqual(records.items.map(row => row.day),[1,2,3])
  })

  await t.test('Trainer records taught work for planned and new days', async () => {
    const entry = {programme:programme._id, day:2, date:lesson.date, topics:'Routing', practical:'Build an API'}
    await post('/taught',mentorToken,entry,404)
    await post('/taught',trainerToken,{...entry,topics:' '},400)
    await post('/taught',trainerToken,{...entry,date:istDay()},409)
    await post('/taught',trainerToken,entry)
    await post('/taught',trainerToken,{...entry,topics:'Replacement'},409)
    await post('/taught',trainerToken,{...entry,day:4})
    const path = '/syllabus?programme=' + programme._id
    const rows = (await call(path,{token:trainerToken})).items
    assert.equal(rows.find(x => x.day === 2).topics,'Team exercises')
    assert.equal(rows.find(x => x.day === 2).report.topics,entry.topics)
    assert.equal(rows.find(x => x.day === 4).report.practical,entry.practical)
    const adminRows = (await call(path,{token:adminToken})).items
    assert.equal(adminRows.find(x => x.day === 4).reports[0].topics,entry.topics)
  })

  await t.test('Same programme day is independent across batches', async () => {
    const second = await post('/batches',adminToken,{name:'Section B',college:college._id,department:department._id,size:10})
    const path = '/programmes/' + programme._id
    const updated = {...programme,batches:[batch._id,second._id]}
    await put(path,adminToken,{...updated,batches:[batch._id,batch._id]},400)
    await put(path,adminToken,updated)
    const assigned = await call('/options',{token:trainerToken})
    assert.ok(assigned.batches.some(item => item._id === second._id))
    const plan = {day:1,date:istDay(),topics:'Graphs',practical:'Traversal',assignment:''}
    await post('/syllabus/import',adminToken,{programme:programme._id,batch:second._id,days:[plan]})
    await post('/syllabus/import',adminToken,{programme:programme._id,batch:second._id,days:[plan]},409)
    const entry = {programme:programme._id,day:2,date:istDay(),topics:'Sorting',practical:'Merge sort'}
    await post('/taught',trainerToken,entry,400)
    await post('/taught',trainerToken,{...entry,batch:college._id},400)
    const saved = await post('/taught',trainerToken,{...entry,batch:second._id})
    const filter = '?programme=' + programme._id + '&batch='
    const get = async (kind,id) => (await call('/' + kind + filter + id,{token:trainerToken})).items
    assert.equal((await get('syllabus',batch._id)).find(x => x.day === 2).report.topics,'Routing')
    assert.deepEqual((await get('syllabus',second._id)).map(x => x.report?.topics ?? x.topics),['Graphs','Sorting'])
    assert.deepEqual((await get('reports',second._id)).map(x => x.practical),['Merge sort'])
    assert.equal((await call('/progress' + filter + second._id,{token:adminToken})).total,2)
    await put('/reports/' + saved.lesson,trainerToken,{...entry,status:'completed',assignment:'',participation:11,summary:'',challenges:''},400)
    await put(path,adminToken,programme,409)
  })

  await t.test('Assigned trainers can retrieve the original syllabus PDF', async () => {
    const path = '/programmes/' + programme._id + '/syllabus-pdf?batch=' + batch._id
    const original = Buffer.from('%PDF-1.4\n', 'ascii')
    const upload = (body, token) => fetch(base + path, {
      method:'PUT', headers:{'Authorization':'Bearer ' + token, 'Content-Type':'application/pdf'}, body
    })
    const download = token => fetch(base + path, {headers:{Authorization:'Bearer ' + token}})
    assert.equal((await download(trainerToken)).status,404)
    assert.equal((await upload(original,trainerToken)).status,403)
    assert.equal((await upload('Invalid PDF',adminToken)).status,400)
    assert.equal((await upload(original,adminToken)).status,204)
    assert.equal((await download(mentorToken)).status,404)
    const result = await download(trainerToken)
    assert.equal(result.status,200)
    assert.match(result.headers.get('content-type'),/^application\/pdf/)
    assert.deepEqual(Buffer.from(await result.arrayBuffer()),original)
    const other = (await Programme.findById(programme._id)).batches[1]
    const otherPdf = await fetch(base + path.replace(batch._id,other),{headers:{Authorization:'Bearer ' + trainerToken}})
    assert.equal(otherPdf.status,404)
    const selection = [batch._id,String(other)]
    const importDays = (day,status) => post('/syllabus/import',adminToken,{
      programme:programme._id, batch:selection,
      days:[{day,date:istDay(),topics:'Shared plan',practical:'Lab',assignment:''}]
    },status)
    await importDays(4,409)
    assert.equal(await Lesson.countDocuments({programme:programme._id,day:4}),1)
    await importDays(5,201)
    assert.equal(await Lesson.countDocuments({programme:programme._id,day:5}),2)
    const bulk = await fetch(base + path + '&batch=' + other, {
      method:'PUT', headers:{Authorization:'Bearer ' + adminToken,'Content-Type':'application/pdf'}, body:original
    })
    assert.equal(bulk.status,204)
    const replacement = Buffer.from('%PDF-1.5\n', 'ascii')
    assert.equal((await upload(replacement,adminToken)).status,204)
    assert.deepEqual(Buffer.from(await (await download(trainerToken)).arrayBuffer()),replacement)
    assert.deepEqual(Buffer.from((await SyllabusPdf.findOne({programme:programme._id,batch:other})).data),original)
  })

  await t.test('Multi-batch reports and historical entries preserve distinct attendance', async () => {
    const teacher = programme.trainers[0]
    const batches = (await Programme.findById(programme._id)).batches.map(String)
    const entry = {programme:programme._id,batch:batches,day:6,date:istDay(),topics:'Arrays',practical:'Search'}
    const saved = await post('/taught',trainerToken,entry)
    assert.equal(saved.lessons.length,2)
    assert.equal(await Report.countDocuments({lesson:{$in:saved.lessons},trainer:teacher}),2)
    await post('/taught',trainerToken,{...entry,day:4,date:lesson.date,batch:[...batches].reverse()},409)
    assert.equal(await Lesson.countDocuments({programme:programme._id,day:4}),1)
    const old = {...entry,day:7,date:lesson.date,trainer:teacher}
    await post('/taught',trainerToken,old,403)
    await post('/taught',adminToken,{...old,trainer:mentor._id},404)
    const history = await post('/taught',adminToken,old)
    assert.equal(await Report.countDocuments({lesson:{$in:history.lessons},trainer:teacher,date:lesson.date}),2)
    const path = '/dashboard?programme=' + programme._id + '&trainer=' + teacher
    const days = async range => (await call(path + range,{token:adminToken})).attendedDays
    assert.deepEqual(await days('&from=' + istDay()),{[teacher]:1})
    assert.deepEqual(await days(''),{[teacher]:2})
    await Session.create({user:teacher,role:'trainer',date:lesson.date,login:new Date(lesson.date + 'T07:00:00Z'),open:false})
    assert.deepEqual(await days('&to=' + lesson.date),{[teacher]:1})
  })

  await t.test('Student counts are independent per trainer and IST date', async () => {
    const path = '/student-attendance'
    const date = istDay()
    const first = await put(path,trainerToken,{date,count:34})
    const corrected = await put(path,trainerToken,{date,count:35})
    assert.equal(first._id,corrected._id)
    assert.equal(corrected.count,35)
    await put(path,mentorToken,{date,count:0})
    await put(path,trainerToken,{date:lesson.date,count:20})
    await put(path,trainerToken,{date,count:-1},400)
    await put(path,trainerToken,{date,count:1.5},400)
    await put(path,trainerToken,{date:'2999-01-01',count:1},400)
    await put(path,adminToken,{date,count:2},403)
    await put(path,trainerToken,{date,count:1,trainer:mentor._id},400)
    const today = path + '?from=' + date + '&to=' + date
    assert.equal((await call(today,{token:adminToken})).total,2)
    assert.equal((await call(today + '&trainer=' + mentor._id,{token:adminToken})).items[0].count,0)
    const own = await call(today + '&trainer=' + mentor._id,{token:trainerToken})
    assert.deepEqual(own.items.map(row => row.count),[35])
    assert.equal((await call(path,{token:trainerToken})).total,2)
  })

  await t.test('Assessments follow programme assignments and keep section rankings independent', async () => {
    const current = await Programme.findById(programme._id).lean()
    const plan = await post('/programmes',adminToken,{...current,name:'Data Structures and Algorithms-JAVA CSE 2026-27 '})
    const ids = async token => (await call('/options',{token})).assessmentProgrammes
    assert.deepEqual(await ids(trainerToken),[plan._id])
    assert.deepEqual(await ids(mentorToken),[])
    const sections = plan.batches.map((batch,i) => ({batch,report:'Section '+i,
      students:[{name:'Student A',marks:7+i},{name:'Student B',marks:9}]}))
    const exam = {programme:plan._id,title:'Exam 1',date:istDay(),topics:'Arrays',questions:'Find the maximum',maxMarks:10,sections}
    await post('/assessments',mentorToken,exam,403)
    await post('/assessments',trainerToken,{...exam,programme:programme._id},403)
    await post('/assessments',trainerToken,{...exam,sections:[sections[0],sections[0]]},400)
    await post('/assessments',trainerToken,{...exam,sections:[{...sections[0],batch:college._id}]},400)
    await post('/assessments',trainerToken,{...exam,maxMarks:8},400)
    await post('/assessments',trainerToken,{...exam,sections:[{...sections[0],students:Array(11).fill(sections[0].students[0])}]},400)
    const saved = await post('/assessments',trainerToken,exam)
    assert.deepEqual(saved.sections.map(s => s.students.map(x => x.marks)),[[9,7],[9,8]])
    assert.equal((await call('/assessments',{token:trainerToken})).total,1)
    await put('/programmes/'+plan._id,adminToken,{...plan,trainers:[mentor._id]})
    assert.deepEqual(await ids(mentorToken),[plan._id])
    assert.equal((await call('/assessments',{token:mentorToken})).total,0)
    await call('/assessments',{token:trainerToken,status:403})
    await post('/assessments',trainerToken,exam,403)
    assert.equal((await call('/assessments',{token:adminToken})).items[0]._id,saved._id)
  })

  await t.test('Only the first administrator can create manager accounts', async () => {
    const managerAccount = {name:'Training Manager', email:'manager@tfi.example', password:testPassword}
    assert.equal((await call('/options',{token:adminToken})).canCreateManagers,true)
    assert.equal((await call('/options',{token:trainerToken})).canCreateManagers,false)
    await post('/managers',trainerToken,managerAccount,403)
    const manager = await post('/managers',adminToken,{...managerAccount, role:'admin'})
    assert.equal(manager.role,'manager')
    assert.equal(manager.passwordHash,undefined)
    await post('/managers',adminToken,managerAccount,409)
    const managerToken = (await login('manager')).token
    const managerOptions = await call('/options',{token:managerToken})
    assert.equal(managerOptions.canCreateManagers,false)
    assert.ok(managerOptions.trainers.length)
    const resetPath = '/trainers/' + mentor._id + '/password'
    const reset = {password:randomUUID()}
    await put(resetPath,trainerToken,reset,403)
    await put(resetPath,managerToken,reset,403)
    await put(resetPath,adminToken,{password:'short'},400)
    await put(resetPath,adminToken,reset,204)
    await call('/me',{token:mentorToken,status:401})
    await login('mentor',200,reset.password)
    assert.ok((await call('/dashboard',{token:managerToken})).activeTrainers > 0)
    await post('/colleges',managerToken,{name:'Manager College',location:'Test Campus'})
    await post('/managers',managerToken,{...managerAccount,email:'another-manager@tfi.example'},403)
    await call('/attendance/current',{token:managerToken,status:403})

    const first = await User.findOne({email:'admin@tfi.example'}).select('+passwordHash')
    await User.create({name:'Other Administrator',email:'other-admin@tfi.example',role:'admin',passwordHash:first.passwordHash})
    const otherAdminToken = (await login('other-admin')).token
    assert.equal((await call('/options',{token:otherAdminToken})).canCreateManagers,false)
    await post('/managers',otherAdminToken,{...managerAccount,email:'another-manager@tfi.example'},403)
  })
})
