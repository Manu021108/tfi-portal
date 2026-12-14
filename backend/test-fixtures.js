import { randomUUID } from 'node:crypto'
import bcrypt from 'bcrypt'
import { User, College, Department, Batch, Programme, Lesson, Report, Feedback, Session, istDay } from './models.js'

export const testPassword = randomUUID()

export async function seedTestFixtures() {
  const hash = await bcrypt.hash(testPassword, 12)
  const upsert = (model, key, details) => model.findOneAndUpdate(key, {$setOnInsert: details}, {upsert: true, returnDocument: 'after'})
  const admin = await upsert(User, {email: 'admin@tfi.example'}, {name: 'TFI Admin', role: 'admin', passwordHash: hash})
  const trainer = await upsert(User, {email: 'trainer@tfi.example'}, {name: 'Manish Kumar Sahu', role: 'trainer', passwordHash: hash})
  const second = await upsert(User, {email: 'mentor@tfi.example'}, {name: 'Priya Rao', role: 'trainer', passwordHash: hash})
  const now = new Date()
  const day = offset => istDay(new Date(now.getTime() + offset * 86400_000))
  const programmes = [
    ['Riverdale Engineering College', 'Warangal', 'Python Full Stack', 'CSE A', trainer],
    ['Summit Institute of Technology', 'Hyderabad', 'Applied AI Engineering', 'IT B', second],
    ['Crestview College of Engineering', 'Karimnagar', 'Java Full Stack', 'CSE B', trainer]
  ]
  for (const [collegeName, location, name, batchName, teacher] of programmes) {
    const college = await upsert(College, {name: collegeName}, {location})
    const department = await upsert(Department, {name: 'Computer Science & IT', college: college._id}, {})
    const batch = await upsert(Batch, {name: batchName, college: college._id}, {department: department._id, size: 60})
    const programme = await upsert(Programme, {name, college: college._id}, {
      batches: [batch._id], start: day(-4), end: day(11), trainers: [teacher._id], description: 'Hands-on training and final-year project mentoring.'
    })
    const topics = ['Development environment and project setup', 'Data modelling and validation', 'REST API fundamentals', 'Frontend integration', 'Project review and testing']
    for (const [index, title] of topics.entries()) {
      const lesson = await upsert(Lesson, {programme: programme._id, batch: batch._id, day: index + 1}, {
        date: day(index - 3), topics: title, practical: 'Build a small feature in teams.', assignment: 'Submit a working example with notes.'
      })
      if (index > 2) continue
      await upsert(Report, {lesson: lesson._id, trainer: teacher._id}, {
        programme: programme._id, batch: batch._id, date: lesson.date, status: index === 2 ? 'partial' : 'completed',
        topics: title, practical: 'Paired lab and code review', assignment: 'Submit the lab exercise',
        participation: 49 + index, summary: 'Students worked in pairs and presented their implementation.',
        challenges: index === 2 ? 'A few teams need extra time for validation.' : ''
      })
    }
    await upsert(Feedback, {programme: programme._id, trainer: teacher._id, source: 'trainer'}, {
      author: teacher._id, date: day(-1), rating: 4, students: 'Strong participation in the paired lab.',
      facilities: 'Projector and lab worked well.', session: 'Extend the Q&A segment next session.'
    })
    await upsert(Feedback, {programme: programme._id, trainer: teacher._id, source: 'faculty'}, {
      author: admin._id, date: day(-1), rating: 5, students: '', facilities: '', session: 'Examples were relevant to the student projects.'
    })
    for (const offset of [-3, -2, -1]) {
      const date = day(offset)
      const login = new Date(date + 'T09:00:00+05:30')
      const logout = new Date(date + 'T15:30:00+05:30')
      await upsert(Session, {user: teacher._id, date, login, role: 'trainer'}, {
        logout, expires: logout, version: 0, open: false,
        ...(offset === -1 && teacher === trainer && {correction: {
          proposedLogin: login, proposedLogout: new Date(date + 'T16:00:00+05:30'),
          reason: 'The last project review ended at 4 pm.', status: 'pending'
        }})
      })
    }
  }
}
