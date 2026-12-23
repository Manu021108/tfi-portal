import { z } from 'zod'
export const id = z.string().regex(/^[a-f\d]{24}$/i, 'Select a valid record')
export const line = z.string().trim().min(1).max(160)
const long = z.string().trim().max(6000)
export const day = z.iso.date()
const instant = z.iso.datetime({offset: true})
export const password = z.string().min(8).refine(value => Buffer.byteLength(value) <= 72, 'Password must fit within 72 UTF-8 bytes')
export const email = z.email().max(254).transform(value => value.toLowerCase())
const account = z.object({ name: line, email, active: z.boolean().default(true), password })
const syllabusDay = z.object({day: z.number().int().min(1).max(1000), date: day, topics: long.min(1), practical: long, assignment: long})
export const batchSelection = z.union([id,z.array(id).min(1)]).optional()
export const schemas = {
  studentAttendance:z.strictObject({date:day,count:z.number().int().nonnegative()}),
  assessment:z.object({
    programme:id, title:line, date:day, topics:long.min(1), questions:z.string().trim().min(1).max(16000),
    maxMarks:z.number().positive(),
    sections:z.array(z.object({
      batch:id, report:long.min(1),
      students:z.array(z.object({name:line,roll:z.string().trim().max(80).default(''),marks:z.number().nonnegative()})).min(1).max(10)
    })).min(1)
  }),
  project: z.strictObject({
    title: line, programme: id.optional(), status: z.enum(['Built','Pending','Progress']),
    allocated: z.number().int().positive().optional()
  }),
  trainers: account,
  managers: account.pick({name: true, email: true, password: true}),
  colleges: z.object({name: line, location: line}),
  departments: z.object({name: line, college: id}),
  batches: z.object({name: line, college: id, department: id, size: z.number().int().min(1).max(10000)}),
  programmes: z.object({
    name: line, college: id, batches: z.array(id).min(1).optional(), batch: id.optional(), trainers: z.array(id).max(100), start: day, end: day, description: long
  }).transform(({batch, batches, ...rest}) => ({...rest, batches:batches ?? (batch ? [batch] : [])}))
    .refine(x => x.batches.length && new Set(x.batches).size === x.batches.length, 'Select at least one batch without duplicates')
    .refine(x => x.start <= x.end && new Set(x.trainers).size === x.trainers.length, 'Check programme dates and trainer selections'),
  syllabus: syllabusDay.extend({programme: id, batch:id.optional()}),
  trainerPassword: z.object({password}),
  taught: syllabusDay.omit({assignment:true}).extend({programme:id, batch:batchSelection, trainer:id.optional()}),
  syllabusImport: z.object({programme: id, batch:batchSelection, days: z.array(syllabusDay).min(1).max(200)})
    .refine(value => new Set(value.days.map(row => row.day)).size === value.days.length, {
      path: ['days'], message: 'Each day number must appear once'
    }),
  report: z.object({
    status: z.enum(['pending','partial','completed']), topics: long, practical: long, assignment: long,
    participation: z.number().int().min(0).max(10000), summary: long, challenges: long
  }).refine(x => x.status === 'pending' || x.topics.length > 0, {path: ['topics'], message: 'Enter the topics taught for this status'}),
  feedback: z.object({
    programme: id, trainer: id.optional(), source: z.enum(['trainer','student','faculty']),
    rating: z.number().int().min(1).max(5), students: long, facilities: long, session: long.min(1)
  }),
  correction: z.object({proposedLogin: instant, proposedLogout: instant, reason: long.min(1)}),
  review: z.object({status: z.enum(['approved','rejected']), note: long}),
  login: z.object({email, password: z.string().min(1).max(256)}),
  password: z.object({current: z.string().min(1).max(256), password}),
  filters: z.object({
    q: z.string().trim().max(120).optional(), college: id.optional(), trainer: id.optional(),
    programme: id.optional(), batch:id.optional(), from: day.optional(), to: day.optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(15)
  }).refine(x => !x.from || !x.to || x.from <= x.to, 'Check date range')
}
export const trainerEdit = account.omit({password: true})
