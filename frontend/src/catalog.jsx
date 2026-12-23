import React from 'react'
import { Pencil } from 'lucide-react'
import { date, hours, inputTime, time } from './api'
import { batchLabel, field, option, Status } from './ui'

const textArea = (key,label,optional = true) => field(key,label,'textarea',{optional})
const dateField = (key,label) => field(key,label,'date')
const number = (key,label,min,max) => field(key,label,'number',{min,max})
const pick = (key,label,choices,readOnly = false) => field(key,label,'select',{choices,readOnly})
const toOptions = rows => rows.map(x => option(x._id,x.name))
const batchOptions = (options, matches) => options.batches.filter(matches)
  .map(item => option(item._id,batchLabel(options,item)))
const batchField = (options, readOnly = false) => pick('batch','Batch', values => {
  const programme = options.programmes.find(item => item._id === values.programme)
  return batchOptions(options,batch => programme?.batches.includes(batch._id))
}, readOnly)
const title = value => <strong>{value}</strong>
const small = value => value ? <span className="cell-text" title={value}>{value}</span> : '—'
const edit = (label, action) => <button className="row-action" onClick={action}><Pencil size={14}/>{label}</button>

export const names = {
  'student-attendance':['Student attendance','One student count per trainer per day across all batches.'],
  assessments: ['Assessments','Exam reports and top students by section.'],
  projects: ['Projects','Project titles and latest status updates.'],
  dashboard: ['Overview','Daily activity, programme delivery and attendance at a glance.'],
  trainers: ['Trainers','Manage trainer accounts and access.'],
  colleges: ['Colleges','Maintain the colleges where TFI delivers training.'],
  departments: ['Departments','Organize college departments.'],
  batches: ['Batches','Manage student groups and batch sizes.'],
  programmes: ['Programmes','Plan training engagements and assign trainers.'],
  syllabus: ['Day-wise syllabus','Manage scheduled topics, practicals and assignments.'],
  attendance: ['Attendance','Review check-in, check-out and working hours in Indian Standard Time.'],
  progress: ['Syllabus progress','Compare planned topics with completed work.'],
  reports: ['Daily reports','Review delivered topics, student participation and challenges.'],
  feedback: ['Feedback','Review programme feedback from trainers, students and faculty.'],
  summaries: ['College summaries','Summarize delivery and participation for future DPR preparation.']
}
const suffix = {trainers:'trainer',colleges:'college',departments:'department',batches:'batch',programmes:'programme',syllabus:'syllabus day'}
export const addLabel = key => suffix[key] ? 'Add ' + suffix[key] : key === 'feedback' ? 'Submit feedback' : null
export const filterFields = {
  'student-attendance':['trainer','from','to'],
  trainers: [], colleges: [], departments: ['college'], batches: ['college'],
  programmes: ['college','trainer','from','to'], syllabus: ['college','trainer','programme','batch','from','to'],
  attendance: ['college','trainer','programme','from','to'],
  progress: ['college','trainer','programme','batch','from','to'], reports: ['college','trainer','programme','batch','from','to'],
  feedback: ['college','trainer','programme','from','to'], summaries: ['college','trainer','programme','from','to']
}
export const exportKinds = ['attendance','progress','reports']

export function catalogForm(key, row, options, isAdmin) {
  if (key === 'feedback') return {
    title: isAdmin ? 'Record student or faculty feedback' : 'Submit training feedback',
    action: 'Submit feedback', path: '/feedback', initial: {source: isAdmin ? 'student' : 'trainer', rating: 4},
    reset: {programme:['trainer']},
    fields: [
      pick('programme','Programme',toOptions(options.programmes)),
      ...(isAdmin ? [
        pick('trainer','Trainer',v => toOptions(options.trainers.filter(t =>
          (options.programmes.find(p => p._id === v.programme)?.trainers ?? []).includes(t._id)))),
        pick('source','Feedback source',[option('student','Student'),option('faculty','Faculty')])
      ] : []),
      number('rating','Rating out of 5',1,5), textArea('students','Student engagement'),
      textArea('facilities','College facilities'), textArea('session','Training session feedback',false)
    ],
    transform: body => ({...body, source: isAdmin ? body.source : 'trainer'})
  }
  const college = pick('college','College',toOptions(options.colleges),Boolean(row))
  const configs = {
    trainers: [
      field('name','Full name'), field('email','Email','email'),
      ...(!row ? [field('password','Initial password','password')] : []),
      field('active','Account active','checkbox',{initial: true})
    ],
    colleges: [field('name','College name'),field('location','Location')],
    departments: [field('name','Department name'), college],
    batches: [field('name','Batch name'), college, pick('department','Department',v =>
      toOptions(options.departments.filter(d => d.college === v.college)),Boolean(row)),number('size','Student capacity',1,10000)],
    programmes: [
      field('name','Programme name'), college,
      field('batches','Batches','multiple',{
        initial:[], choices:v => batchOptions(options,b => b.college === v.college)
      }),
      dateField('start','Start date'), dateField('end','End date'), textArea('description','Programme description'),
      field('trainers','Assigned trainers','multiple',{
        initial: [],choices: toOptions(options.trainers.filter(t => t.active || row?.trainers.includes(t._id)))
      })
    ],
    syllabus: [
      pick('programme','Programme',toOptions(options.programmes),Boolean(row)),batchField(options,Boolean(row)),
      number('day','Day number',1,1000),
      dateField('date','Planned date'),textArea('topics','Planned topics',false),
      textArea('practical','Planned practicals'),textArea('assignment','Planned assignment')
    ]
  }
  return {
    title: (row ? 'Edit ' : 'Add ') + suffix[key], action: row ? 'Save changes' : 'Create record',
    path: '/' + key + (row ? '/' + row._id : ''), method: row ? 'PUT' : 'POST',
    initial: row ?? {}, fields: configs[key], reset: {college:['batches','department'],programme:['batch']}
  }
}

const todayInIndia = () => new Date(Date.now() + 19800000).toISOString().slice(0,10)
const planDetails = row => [
  ['Planned date (IST)',date(row.date)],['Planned topics',row.topics],
  ['Planned practicals',row.practical],['Planned assignment',row.assignment]
]
export function studentAttendanceForm(row) {
  const today = todayInIndia()
  return {
    title:row ? 'Edit student count' : 'Record student attendance',
    action:'Save daily count',path:'/student-attendance',method:'PUT',
    success:'Student attendance saved.',
    initial:row ?? {date:today},
    details:row ? undefined : [['Daily total','Saving again for the same date replaces your previous count.']],
    fields:[
      field('date','Session date (IST)','date',{max:today,readOnly:Boolean(row)}),
      field('count','Students attended','number',{min:0})
    ]
  }
}

export function taughtForm(options, historical = false) {
  const programme = values => options.programmes.find(item => item._id === values.programme)
  return {
    title:historical ? 'Add previous training record' : 'Add taught syllabus',
    action:'Save as completed', path:'/taught',
    success:historical ? 'Training records saved. Check-in attendance is unchanged.' : 'Taught syllabus saved for the selected batches.',
    reset:{programme:['batches','trainer']},
    initial:{date:historical ? '' : todayInIndia(), programme:options.programmes.length === 1 ? options.programmes[0]._id : ''},
    transform:({batches,...body}) => ({...body,batch:batches}),
    fields:[
      pick('programme','Programme',toOptions(options.programmes)),
      ...(historical ? [pick('trainer','Trainer',v => toOptions(options.trainers.filter(t => programme(v)?.trainers.includes(t._id))))] : []),
      field('batches','Batches taught','multiple',{
        initial:[],choices:v => batchOptions(options,b => programme(v)?.batches.includes(b._id))
      }),
      number('day','Day number',1,1000), field('date','Training date (IST)','date',{max:todayInIndia()}),
      textArea('topics','Topics taught',false), textArea('practical','Practicals conducted (optional)')
    ]
  }
}

function reportForm(row, options) {
  const batch = options.batches.find(x => x._id === row.batch)
  return {
    title: 'Topics taught · Day ' + row.day, action: 'Save daily report', path: '/reports/' + row._id, method: 'PUT',
    initial: row.report ?? {status:'completed', participation: 0},
    details: [['Batch',batchLabel(options,batch)],...planDetails(row)],
    fields: [
      pick('status','Syllabus status',[option('pending','Pending'),option('partial','Partially completed'),option('completed','Completed')]),
      textArea('topics','Topics taught'),textArea('practical','Practical activities delivered'),
      textArea('assignment','Assignments given'),number('participation','Students who participated',0,batch?.size ?? 10000),
      textArea('summary','Daily activity notes'),textArea('challenges','Challenges encountered')
    ]
  }
}

export const reportDetails = (row,options) => ({
  title: 'Daily training report', fields: [], details: [
    ['Batch',batchLabel(options,options.batches.find(item => item._id === row.batch))],['Training date (IST)',date(row.date)],['Syllabus status',row.status],['Completed topics',row.topics],
    ['Practical activities',row.practical],['Assignments',row.assignment],['Student participation',String(row.participation)],
    ['Daily activity report',row.summary],['Challenges',row.challenges]
  ]
})

const correctionDetails = row => [
  ['Recorded login (IST)',time(row.login)],['Recorded logout (IST)',time(row.logout)],
  ['Proposed login (IST)',time(row.correction?.proposedLogin)],['Proposed logout (IST)',time(row.correction?.proposedLogout)],
  ['Reason',row.correction?.reason]
]
function correctionForm(row, isAdmin) {
  if (isAdmin) return {
    title:'Review attendance correction', action:'Save decision', path:'/attendance/' + row._id + '/correction', method:'PATCH',
    details: correctionDetails(row),
    fields: [pick('status','Decision',[option('approved','Approve'),option('rejected','Reject')]),textArea('note','Review note')]
  }
  return {
    title:'Request attendance correction', action:'Send request', path:'/attendance/' + row._id + '/correction',
    initial:{proposedLogin: inputTime(row.login), proposedLogout: inputTime(row.logout)},
    details:[['Attendance date (IST)',date(row.date)]],
    fields:[field('proposedLogin','Corrected login (IST)','datetime-local'),field('proposedLogout','Corrected logout (IST)','datetime-local'),textArea('reason','Reason',false)],
    transform: body => ({...body, proposedLogin: body.proposedLogin + ':00+05:30', proposedLogout: body.proposedLogout + ':00+05:30'})
  }
}

function attendanceStatus(row) {
  if (row.effectiveLogout) return 'closed'
  return row.needsLogout ? 'missing' : 'open'
}

export function columnsFor(key, options, isAdmin, open) {
  const find = (type, id) => options[type]?.find(x => x._id === id)
  const programme = id => find('programmes',id) ?? find('history',id)
  const name = (type,id) => (type === 'programmes' ? programme(id) : find(type,id))?.name ?? '—'
  const trainer = row => name('trainers',row.trainer ?? row.user)
  const programmeCell = row => <div className="stack-cell"><strong>{name('programmes',row.programme)}</strong>
    <small>{name('colleges',programme(row.programme)?.college)}</small></div>
  const programmeColumn = ['Programme',programmeCell]
  const batchColumn = ['Batch',x => batchLabel(options,find('batches',x.batch))]
  const trainerColumn = isAdmin ? [['Trainer',trainer]] : []
  const editing = isAdmin && suffix[key] ? [['Actions',row => edit('Edit',() => open(catalogForm(key,row,options,isAdmin)))]] : []
  const columns = {
    'student-attendance':[
      ['Session date (IST)',row => title(date(row.date))],...trainerColumn,
      ['Students attended',row => row.count],
      ...(!isAdmin ? [['Actions',row => edit('Edit count',() => open(studentAttendanceForm(row)))]] : [])
    ],
    trainers: [['Trainer',x => title(x.name)],
      ...(options.isAdministrator ? [['Password',row => edit('Reset password',() => open({
        title:'Reset password for ' + row.name, action:'Reset password', method:'PUT',
        path:'/trainers/' + row._id + '/password',success:'Password updated. Previous sessions have ended.',
        details:[['Trainer account',row.email]],fields:[field('password','New password (at least 8 characters)','password'),
          field('confirm','Confirm new password','password')],
        transform:({password,confirm}) => {
          if (password !== confirm) throw new Error('Passwords do not match.')
          return {password}
        }
      }))]] : []),['Email',x => x.email],['Access',x => <Status value={x.active ? 'active' : 'inactive'}/>]],
    colleges: [['College',x => title(x.name)],['Location',x => x.location]],
    departments: [['Department',x => title(x.name)],['College',x => name('colleges',x.college)]],
    batches: [['Batch',x => title(x.name)],['College',x => name('colleges',x.college)],['Department',x => name('departments',x.department)],['Capacity',x => x.size]],
    programmes: [
      ['Programme',x => <div className="stack-cell"><strong>{x.name}</strong><small>{small(x.description)}</small></div>],
      ['College',x => name('colleges',x.college)],['Department',x => [...new Set(x.batches.map(id => name('departments',find('batches',id)?.department)))].join(', ')],
      ['Batches',x => small(x.batches.map(id => name('batches',id)).join(', '))],['Starts',x => date(x.start)],['Ends',x => date(x.end)],
      ...(isAdmin ? [['Assigned trainers',x => small(x.trainers.map(t => name('trainers',t)).join(', '))]] : [])
    ],
    syllabus: [
      programmeColumn,batchColumn,['Day',x => title('Day ' + x.day)],['Date (IST)',x => date(x.date)],
      ['Added by trainer',x => (isAdmin ? x.reports ?? [] : x.report ? [x.report] : []).map(report =>
        <div key={report._id}><strong>{isAdmin ? trainer(report) : 'You'}</strong>
          <div>Topics taught {small(report.topics)}</div>
          <div>Practicals {small(report.practical)}</div></div>)],
      ['Planned topics',x => x.addedBy ? 'Trainer-added day' : small(x.topics)],
      ['Planned practicals',x => small(x.addedBy ? '' : x.practical)],['Assignment',x => small(x.assignment)],
      ...(!isAdmin ? [
        ['Status',x => <Status value={x.report?.status ?? 'pending'}/>],
        ['Actions',x => x.date > todayInIndia()
          ? <button className="row-action" onClick={() => open({title:'Training plan · Day ' + x.day, fields: [], details: [['Batch',batchLabel(options,find('batches',x.batch))],...planDetails(x)]})}>View plan</button>
          : edit(x.report ? 'Edit report' : 'Record topics taught',() => open(reportForm(x,options)))]
      ] : [])
    ],
    attendance: [
      ...trainerColumn,['Date (IST)',x => title(date(x.date))],['Check-in (IST)',x => time(x.login)],
      ['Check-out (IST)',x => time(x.logout)],['Shift duration',x => hours(x.minutes)],['Daily total',x => hours(x.dailyMinutes)],
      ['Attendance',x => <Status value={attendanceStatus(x)}/>],
      ['Correction',x => {
        const status = x.correction?.status
        if (isAdmin && status === 'pending') return edit('Review',() => open(correctionForm(x,true)))
        if (status && (isAdmin || status !== 'rejected')) return <button className="status-button" onClick={() => open({
          title:'Attendance correction', fields:[], details:[...correctionDetails(x),['Status',status],['Review note',x.correction.note]]
        })}><Status value={status}/></button>
        if (!isAdmin && attendanceStatus(x) !== 'open') return <div className="stack-cell">
          {status && <Status value={status}/>}
          {x.correction?.note && <small>{x.correction.note}</small>}
          {edit('Request correction',() => open(correctionForm(x,false)))}
        </div>
        return '—'
      }]
    ],
    progress: [
      programmeColumn,batchColumn,...trainerColumn,['Day',x => 'Day ' + x.day],['Date (IST)',x => date(x.date)],['Planned topics',x => small(x.topics)],
      ['Completed topics',x => small(x.report?.topics)],['Status',x => <Status value={x.status}/>],
      ['Report',x => x.report ? <button className="row-action" onClick={() => open(reportDetails(x.report,options))}>View report</button> : '—']
    ],
    reports: [
      programmeColumn,batchColumn,...trainerColumn,['Date (IST)',x => date(x.date)],['Status',x => <Status value={x.status}/>],
      ['Topics taught',x => small(x.topics)],['Participation',x => x.participation],['Daily report',x => small(x.summary)],['Challenges',x => small(x.challenges)],
      ['Details',x => <button className="row-action" onClick={() => open(reportDetails(x,options))}>View report</button>]
    ],
    feedback: [
      programmeColumn,...trainerColumn,['Date (IST)',x => date(x.date)],['Source',x => <Status value={x.source}/>],
      ['Rating',x => x.rating + ' / 5'],['Session feedback',x => small(x.session)],
      ['Details',x => <button className="row-action" onClick={() => open({title:'Training feedback',fields:[],
        details:[['Source',x.source],['Rating',x.rating + ' / 5'],['Student engagement',x.students],['College facilities',x.facilities],['Session feedback',x.session]]
      })}>View feedback</button>]
    ],
    summaries: [
      ['College',x => <div className="stack-cell">{title(x.name)}<small>{x.location}</small></div>],
      ['Programmes',x => x.programmes],['Planned',x => x.planned],['Completed',x => x.completed],
      ['Partial',x => x.partial],['Pending',x => x.pending],['Reports',x => x.reports],
      ['Participation total',x => x.participation],['Feedback entries',x => x.feedback]
    ]
  }
  return [...columns[key],...editing]
}
