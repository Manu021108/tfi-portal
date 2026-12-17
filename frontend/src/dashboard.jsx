import React from 'react'
import { ArrowRight, ArrowUpRight, BookOpen, Building2, CalendarDays, CheckCircle2, ClipboardList, Clock3, UsersRound } from 'lucide-react'
import { date, hours } from './api'
import { Status } from './ui'
import { reportDetails, taughtForm } from './catalog'

const indianDay = new Intl.DateTimeFormat('en-IN', {
  timeZone:'Asia/Kolkata', weekday:'long', day:'numeric', month:'long', year:'numeric'
})
const phases = [
  ['completed','Completed','#ad2432'], ['partial','Partially completed','#ec9d55'], ['pending','Pending','#e9e3e1']
]
const colors = ['#f9e7e9','#f4ede8','#e9edf7','#f2e8f4']

export function Dashboard({data, options, admin, user, navigate, open, filters}) {
  const roster = admin ? options.trainers.filter(person =>
    (!filters.trainer || filters.trainer === person._id) &&
    ((!filters.college && !filters.programme) || data.attendedDays[person._id] ||
      options.programmes.some(p => (!filters.college || filters.college === p.college) &&
        (!filters.programme || filters.programme === p._id) && p.trainers.includes(person._id)))) : []
  const status = data.progress
  const total = phases.reduce((sum,[key]) => sum + (status[key] ?? 0), 0)
  const completed = status.completed ?? 0
  const percentage = total ? Math.round(completed * 100 / total) : 0
  const metrics = admin ? [
    ['Active trainers',data.activeTrainers,'Trainer accounts with access',UsersRound,'trainers'],
    ['Colleges',data.colleges,'Partner institutions',Building2,'colleges'],
    ['Training programmes',data.programmeCount,'Programmes on record',BookOpen,'programmes'],
    ['Checked in today',data.today.count,'Trainers with attendance',Clock3,'attendance']
  ] : [
    ['Assigned programmes',data.programmeCount,'Programmes on your schedule',BookOpen,'programmes'],
    ['Colleges',data.colleges,'Institutions on your schedule',Building2,'programmes'],
    ['Days attended',data.attendedDays[user._id] ?? 0,'Distinct check-in dates (IST)',CheckCircle2,'attendance'],
    ['Today’s hours',hours(data.today.minutes),'Recorded in Indian Standard Time',Clock3,'attendance']
  ]
  const programme = id => [...options.programmes,...(options.history ?? [])].find(x => x._id === id)
  const college = id => options.colleges.find(x => x._id === id)
  const trainer = id => options.trainers.find(x => x._id === id)
  let cursor = 0
  const gradient = phases.map(([key,,color]) => {
    const start = cursor
    cursor += total ? (status[key] ?? 0) * 100 / total : 0
    return `${color} ${start}% ${cursor}%`
  })

  return <div className="dashboard">
    <section className="welcome">
      <div className="welcome-art" aria-hidden="true"><svg viewBox="0 0 590 230" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs><pattern id="dots" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1" fill="#f9ced0" opacity=".27"/></pattern></defs>
        <path d="M325 0H590V230H260Z" fill="url(#dots)"/>
        <path d="M385 242L466-15h48l-80 257z" fill="#fff" opacity=".10"/>
        <path d="M457 242L538-15h31l-81 257z" fill="#fff" opacity=".14"/>
        <path d="M505 242L586-15h72l-81 257z" fill="#fff" opacity=".20"/>
        <path d="M327 242L408-15M368 242l80-257M507 242l80-257" stroke="#ffb8bc" opacity=".42"/>
      </svg></div>
      <div className="welcome-content">
        <div className="welcome-date"><CalendarDays size={15}/>{indianDay.format(new Date())}</div>
        <h2>Welcome back, {admin ? 'Admin' : user.name.split(' ')[0]}.</h2>
        <p>{admin ? 'Manage trainer attendance and see how your college programmes are progressing.' : 'Check your assigned training, log daily activities and review your attendance.'}</p>
        <button className="button welcome-button" onClick={() => navigate(admin ? 'reports' : 'syllabus')}>
          {admin ? 'Review daily reports' : 'Open day-wise syllabus'} <ArrowRight size={16}/></button>
      </div>
    </section>
    {admin && <section className="card panel">
      <div className="panel-head"><div><h2>Days attended by trainer</h2>
        <p>Each check-in date counts once in IST, even across batches. Programme filters use assignments and programme dates.</p>
      </div>
      {options.isAdministrator && <button className="button primary" onClick={() => open(taughtForm(options,true))}>
        Add previous training record</button>}</div>
      <div className="trainer-days">{roster.map(person => <div className="attendance-line" key={person._id}>
        <span>{person.name}</span><strong>{data.attendedDays[person._id] ?? 0}</strong>
      </div>)}</div>
      {!roster.length && <p>No matching trainers.</p>}
    </section>}
    {!admin && <section className="card panel panel-head">
      <div><h2>Taught syllabus</h2><p>{options.programmes.length
        ? 'Select one or more batches that covered the same topics and practicals.'
        : 'A programme assignment is required to record a day.'}</p></div>
      <button className="button primary" disabled={!options.programmes.length}
        onClick={() => open(taughtForm(options))}>Add taught syllabus</button>
    </section>}
    <div className="metrics">{metrics.map(([label,value,detail,Icon,href],index) =>
      <button className="metric card" key={label} onClick={() => navigate(href)}>
        <div className="metric-top"><span className="metric-icon" style={{background: colors[index]}}><Icon size={20}/></span><ArrowUpRight className="metric-arrow" size={17}/></div>
        <div className="metric-label">{label}</div><strong>{value}</strong><small>{detail}</small>
      </button>)}
    </div>
    <div className="dashboard-grid">
      <section className="card panel progress-panel">
        <div className="panel-head"><div><h2>Syllabus progress</h2><p>Delivery against scheduled training</p></div>
          <button className="panel-link" onClick={() => navigate(admin ? 'progress' : 'syllabus')}>View progress <ArrowRight size={15}/></button></div>
        <div className="progress-body">
          <div className="donut" style={{background: total ? 'conic-gradient(' + gradient.join(',') + ')' : '#e9e3e1'}}>
            <div><strong>{percentage}%</strong><small>completed</small></div>
          </div>
          <div className="legend">{phases.map(([key,label,color]) =>
            <div key={key}><i style={{background:color}}/><span>{label}</span><strong>{status[key] ?? 0}</strong></div>)}
            <div className="legend-total"><span>Total planned</span><strong>{total}</strong></div>
          </div>
        </div>
      </section>
      <section className="card panel attendance-panel">
        <div className="panel-head"><div><h2>Attendance today</h2><p>Indian Standard Time</p></div><div className="metric-icon"><Clock3 size={20}/></div></div>
        <div className="attendance-main"><strong>{admin ? data.today.count : hours(data.today.minutes)}</strong>
          <span>{admin ? 'trainers recorded' : 'total recorded time'}</span></div>
        <div className="attendance-line"><span><i />{admin ? 'Open attendance' : 'Open shifts'}</span><strong>{data.today.open}</strong></div>
        <div className="attendance-line"><span><i />Pending corrections</span><strong>{data.pendingCorrections}</strong></div>
        <button className="panel-link attendance-link" onClick={() => navigate('attendance')}>View attendance <ArrowRight size={15}/></button>
      </section>
    </div>
    <section className="card panel recent">
      <div className="panel-head"><div><h2>Recent daily reports</h2><p>Training activity and student participation</p></div>
        <button className="panel-link" onClick={() => navigate('reports')}>All reports <ArrowRight size={15}/></button></div>
      {data.reports.items.length ? data.reports.items.map(row => <button className="recent-row" key={row._id} onClick={() => open(reportDetails(row,options))}>
        <span className="metric-icon"><ClipboardList size={18}/></span>
        <span className="stack-cell"><strong>{programme(row.programme)?.name ?? 'Training programme'} / {options.batches.find(b => b._id === row.batch)?.name}</strong>
          <small>{college(programme(row.programme)?.college)?.name}{admin && trainer(row.trainer) ? ' · ' + trainer(row.trainer).name : ''}</small></span>
        <span>{date(row.date)}</span><Status value={row.status}/><ArrowUpRight size={16}/></button>)
        : <div className="empty">Daily reports will appear here after submission.</div>}
    </section>
  </div>
}
