import mongoose from 'mongoose'
const { Schema } = mongoose
const ref = (name, required = true) => ({ type: Schema.Types.ObjectId, ref: name, required })
const model = (name, fields, indexes = []) => {
  const schema = new Schema(fields, { timestamps: true })
  for (const [keys, options] of indexes) schema.index(keys, options)
  return mongoose.model(name, schema)
}
export const User = model('User', {
  name: String, email: {type: String, unique: true}, passwordHash: {type: String, select: false},
  role: {type: String, enum: ['admin', 'manager', 'trainer']}, active: {type: Boolean, default: true},
  version: {type: Number, default: 0}
})
export const ProjectAllocation = model('ProjectAllocation', {
  _id: ref('User'),
  allocated: Number,
  projects: [{title:String, programme:ref('Programme'), status:String, updated:Date}]
})
export const College = model('College', {name: String, location: String})
export const Department = model('Department', {name: String, college: ref('College')})
export const Batch = model('Batch', {name: String, college: ref('College'), department: ref('Department'), size: Number})
export const Programme = model('Programme', {
  name: String, college: ref('College'), batches: [ref('Batch')], start: String, end: String,
  trainers: [ref('User')], description: String
}, [[{trainers: 1}], [{college: 1}]])
export const StudentAttendance = model('StudentAttendance', {
  trainer:ref('User'), date:{type:String,required:true}, count:{type:Number,required:true,min:0}
}, [[{trainer:1,date:-1},{unique:true}]])
export const Assessment = model('Assessment', {
  programme:ref('Programme'), trainer:ref('User'), title:String, date:String, topics:String,
  questions:String, maxMarks:Number,
  sections:[{_id:false, batch:ref('Batch'), report:String,
    students:[{_id:false, name:String, roll:String, marks:Number}]}]
}, [[{programme:1,trainer:1,date:-1}]])
export const SyllabusPdf = model('SyllabusPdf', {
  programme: ref('Programme'), batch: ref('Batch'), data: {type: Buffer, required: true}
}, [[{programme:1, batch:1}, {unique:true, partialFilterExpression:{batch:{$exists:true}}}]])
export const Lesson = model('Lesson', {
  programme: ref('Programme'), batch: ref('Batch'), addedBy: ref('User', false), day: Number, date: String, topics: String, practical: String, assignment: String
}, [[{programme: 1, batch: 1, day: 1}, {unique: true}]])
export const Report = model('Report', {
  programme: ref('Programme'), batch: ref('Batch'), lesson: ref('Lesson'), trainer: ref('User'), date: String,
  status: {type: String, enum: ['pending', 'partial', 'completed']}, topics: String, practical: String,
  assignment: String, participation: Number, summary: String, challenges: String
}, [[{lesson: 1, trainer: 1}, {unique: true}], [{programme: 1, date: 1}], [{trainer: 1, date: 1}]])
export const Feedback = model('Feedback', {
  programme: ref('Programme'), trainer: ref('User'), author: ref('User'),
  source: {type: String, enum: ['trainer', 'student', 'faculty']}, date: String,
  rating: Number, students: String, facilities: String, session: String
}, [[{programme: 1, date: 1}], [{trainer: 1, date: 1}]])
export const Session = model('Session', {
  user: ref('User'), role: String, date: String, login: Date, logout: Date, open: Boolean,
  dailyAttendance: Boolean,
  tokenId: {type: String, select: false}, expires: Date, retireAt: Date, version: Number,
  correction: {
    proposedLogin: Date, proposedLogout: Date, reason: String, status: String,
    reviewer: ref('User', false), reviewedAt: Date, note: String
  }
}, [[{user: 1, date: 1}, {unique: true, partialFilterExpression: {open: true, role: 'trainer'}}],
    [{login:1}, {partialFilterExpression:{role:'trainer',dailyAttendance:true,open:true}}],
    [{role: 1, date: -1}], [{expires: 1}, {expireAfterSeconds: 0, partialFilterExpression: {role: 'admin'}}],
    [{user: 1, role: 1}, {unique: true, partialFilterExpression: {role: 'trainer-auth'}}],
    [{user: 1, date: 1, dailyAttendance: 1}, {unique: true, partialFilterExpression: {dailyAttendance: true}}],
    [{retireAt: 1}, {expireAfterSeconds: 0}]])
export const models = [StudentAttendance, Assessment, User, College, Department, Batch, Programme, SyllabusPdf, Lesson, Report, Feedback, Session]
export const istDay = (date = new Date()) => new Date(date.getTime() + 19800000).toISOString().slice(0, 10)
