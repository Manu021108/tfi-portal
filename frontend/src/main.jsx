import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity, ArrowRight, BookOpen, Building2, CalendarDays, ChevronDown, ClipboardList, Clock3, Download, Eye, EyeOff,
  FileBarChart2, GraduationCap, LayoutDashboard, LockKeyhole, LogOut, Menu, MessageSquare, Plus, RefreshCw, UsersRound, X
} from 'lucide-react'
import { onSessionEnded, queryString, request, time } from './api'
import { addLabel, catalogForm, columnsFor, exportKinds, filterFields, names, taughtForm, studentAttendanceForm } from './catalog'
import { Assessments } from './assessments'
import { Dashboard } from './dashboard'
import { SyllabusImport } from './syllabus-import'
import { SyllabusPdfViewer } from './syllabus-preview'
import { ErrorText, field, Filters, Loading, Modal, Table } from './ui'
import './style.css'

const navigation = [
  ['assessments','Assessments',FileBarChart2],
  ['projects','Projects',ClipboardList],
  ['dashboard','Overview',LayoutDashboard], ['trainers','Trainers',UsersRound], ['colleges','Colleges',Building2],
  ['departments','Departments',GraduationCap], ['batches','Batches',UsersRound], ['programmes','Programmes',BookOpen],
  ['syllabus','Day-wise syllabus',CalendarDays], ['attendance','Attendance',Clock3], ['student-attendance','Student attendance',UsersRound], ['progress','Syllabus progress',Activity],
  ['reports','Daily reports',ClipboardList], ['feedback','Feedback',MessageSquare], ['summaries','College summaries',FileBarChart2]
]
const storageKey = 'tfi.portal.token'
const trainerTabs = new Set(['dashboard','assessments','projects','programmes','syllabus','attendance','student-attendance','reports','feedback'])
const logo = <img src="/tfi-logo.png" alt="Techno Future India · Learn Today, Lead Tomorrow" />

function Login({onLogin, notice}) {
  const [email,setEmail] = useState('')
  const [password,setPassword] = useState('')
  const [show,setShow] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      onLogin(await request('/login',{method:'POST',body:{email,password}}))
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <main className="login-layout">
    <section className="login-brand">
      <div className="login-logo">{logo}</div>
      <div className="login-brand-copy"><span className="login-kicker"><span/> Techno Future India</span>
        <h1>Trainer & Training<br/>Management Portal</h1>
        <p>Manage training delivery, attendance and campus reporting in one place.</p></div>
      <div className="login-mosaic" aria-hidden="true"><div/><div/><div/></div>
      <footer>Learn Today, Lead Tomorrow</footer>
    </section>
    <section className="login-content">
      <div className="login-card">
        <div className="mobile-logo">{logo}</div>
        <div className="login-icon"><LockKeyhole size={23}/></div>
        <h2>Sign in to TFI</h2><p>Use your TFI account.</p>
        {notice && <div className="notice" role="status">{notice}</div>}
        <form onSubmit={submit}>
          <ErrorText message={error}/>
          <label>Email address<input type="email" value={email} placeholder="name@example.com" required autoComplete="username" onChange={e => setEmail(e.target.value)}/></label>
          <label>Password<span className="password-field">
            <input type={show ? 'text' : 'password'} value={password} placeholder="Enter your password" required autoComplete="current-password" onChange={e => setPassword(e.target.value)}/>
            <button type="button" className="icon-button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
          </span></label>
          <button className="button primary sign-in" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={17}/></button>
        </form>
      </div>
    </section>
  </main>
}

function useRemote(path, token, revision, delay = 0, retainData = false) {
  const [state, setState] = useState({loading:true})
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setState(current => ({loading:true, ...(retainData && {data:current.data})}))
      request(path,{token,signal:controller.signal}).then(data => setState({data})).catch(error => {
        if (!controller.signal.aborted) setState({error:error.message})
      })
    }, delay)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [path,token,revision,delay,retainData])
  return state
}

function AttendanceControls({token, revision, refresh}) {
  const {data: shift, error, loading} = useRemote('/attendance/current', token, revision)
  const [busy,setBusy] = useState(false)
  const [failure,setFailure] = useState('')
  const [message,setMessage] = useState('')
  const completed = Boolean(shift?.logout)
  useEffect(() => {
    if (!shift?.autoCheckoutAt || completed) return
    const remaining = Date.parse(shift.autoCheckoutAt) - Date.now()
    const timer = setTimeout(refresh, Math.max(5000, remaining + 1000))
    return () => clearTimeout(timer)
  }, [shift,completed,refresh])

  async function markAttendance() {
    setBusy(true)
    setFailure('')
    setMessage('')
    try {
      await request(shift ? '/attendance/' + shift._id + '/check-out' : '/attendance/check-in', {
        token, method:'POST'
      })
      setMessage(shift ? 'Check-out recorded.' : 'Check-in recorded.')
    } catch (error) {
      setFailure(error.message)
    } finally {
      refresh()
      setBusy(false)
    }
  }

  return <div className="attendance-controls">
    <div>
      <strong>My attendance today</strong>
      <p role="status">{loading ? 'Checking attendance…' : error ? '' : completed
        ? 'Attendance complete for today.' : shift
          ? 'Checked in at ' + time(shift.login) + ' IST' : 'Ready to check in.'}</p>
      {!loading && completed && <p>In at {time(shift.login)} · Out at {time(shift.logout)} IST</p>}
      {message && <p role="status">{message}</p>}
      <ErrorText message={failure || error}/>
    </div>
    {error
      ? <button type="button" className="button secondary" onClick={refresh}>Retry</button>
      : !completed && <button type="button" className="button primary" disabled={loading || busy}
        onClick={markAttendance}>{shift ? 'Check out' : 'Check in'}</button>}
  </div>
}

function Records({tab, initialFilters, options, admin, token, revision, open, notify, navigate, refresh}) {
  const [filters, setFilters] = useState({page:1,...initialFilters})
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [viewingPdf, setViewingPdf] = useState(false)
  const {data,error,loading} = useRemote('/' + tab + queryString(filters), token, revision, filters.q ? 230 : 0)
  const definitions = filterFields[tab].filter(x => admin || x !== 'trainer')
  const add = (admin || tab === 'feedback') && addLabel(tab)

  function change(key,value) {
    setFilters(current => ({...current,[key]:value,...(key === 'college' && {programme:'',batch:''}),...(key === 'programme' && {batch:''}),page:1}))
  }
  async function download() {
    setExporting(true)
    try {
      const blob = await request('/export/' + tab + queryString(filters),{token,file:true})
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'tfi-' + tab + '.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
      notify('CSV exported.')
    } catch (failure) {
      notify(failure.message, true)
    } finally {
      setExporting(false)
    }
  }

  return <section className="card records">
    <div className="records-head"><div><h1>{names[tab][0]}</h1><p>{names[tab][1]}</p></div>
      <div className="record-actions">
        {!admin && tab === 'student-attendance' && <button className="button primary" onClick={() => open(studentAttendanceForm())}>
          <Plus size={17}/>Record student count</button>}
        {options.isAdministrator && tab === 'reports' && <button className="button primary" onClick={() => open(taughtForm(options,true))}>
          <Plus size={17}/>Add previous training record</button>}
        {!admin && tab === 'reports' && <button className="button primary" onClick={() => navigate('syllabus')}>
          <Plus size={17}/>Record topics taught</button>}
        {admin && exportKinds.includes(tab) && <button className="button secondary" disabled={exporting} onClick={download}>
          <Download size={17}/>{exporting ? 'Exporting…' : 'Export CSV'}</button>}
        {tab === 'syllabus' && <button className="button secondary" disabled={!options.programmes.length}
          onClick={() => setViewingPdf(true)}>View syllabus PDF</button>}
        {admin && tab === 'syllabus' && <button className="button secondary" disabled={!options.programmes.length}
          onClick={() => setImporting(true)}>Upload syllabus PDF</button>}
        {add && <button className="button primary" onClick={() => open(catalogForm(tab,null,options,admin))}><Plus size={17}/>{add}</button>}
      </div></div>
    {!admin && tab === 'attendance' && <AttendanceControls {...{token,revision,refresh}}/>}
    <Filters search={tab !== 'student-attendance'} value={filters} change={change} definitions={definitions} options={options}/>
    {tab === 'attendance' && (filters.college || filters.programme) && <p className="filter-note">Attendance matches trainers and dates covered by the selected programme assignments.</p>}
    {tab === 'summaries' && <p className="filter-note">Planned counts include a syllabus day for each assigned trainer. Participation counts add daily attendance and can include the same student across days.</p>}
    {loading && <Loading/>}
    {error && <div className="table-error"><ErrorText message={error}/></div>}
    {data && <Table columns={columnsFor(tab,options,admin,open)} result={data}
      setPage={page => setFilters(current => ({...current,page}))}/>}
    {viewingPdf && <SyllabusPdfViewer {...{options,token}} initialProgramme={filters.programme} initialBatch={filters.batch} close={() => setViewingPdf(false)}/>}
    {importing && <SyllabusImport {...{options, token}} initialProgramme={filters.programme} close={() => setImporting(false)}
      imported={(programme,count,batches) => {
        setImporting(false)
        setFilters({programme,batch:batches.length === 1 ? batches[0] : '',page:1})
        refresh()
        notify(`Imported ${count} syllabus ${count === 1 ? 'day' : 'days'} for ${batches.length} ${batches.length === 1 ? 'batch' : 'batches'}.`)
      }}/>}
  </section>
}

function AddProjectButton() {
  function openForm() {
    // A same-origin tab inherits the portal's sessionStorage when opened.
    const child = window.open('#projects/add', '_blank')
    if (child) child.opener = null
    else window.location.hash = 'projects/add'
  }
  return <button className="button primary" onClick={openForm}>
    <Plus size={16}/> Add project
  </button>
}

function Projects({options,admin,token,revision}) {
  const [adding,setAdding] = useState(window.location.hash === '#projects/add')
  useEffect(() => {
    const update = () => setAdding(window.location.hash === '#projects/add')
    window.addEventListener('hashchange',update)
    return () => window.removeEventListener('hashchange',update)
  },[])
  const [version,reload] = useState(0)
  const {data,error,loading} = useRemote('/projects',token,revision + version)
  const [edit,setEdit] = useState(null)
  const [busy,setBusy] = useState(false)
  const [problem,setProblem] = useState('')
  const [notice,setNotice] = useState('')
  async function save(event) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.currentTarget))
    if (body.allocated) body.allocated = Number(body.allocated)
    setBusy(true)
    setProblem('')
    setNotice('')
    try {
      await request(edit ? '/projects/' + edit._id : '/projects',{
        token,method:edit ? 'PUT' : 'POST',body
      })
      setEdit(null)
      if (adding) window.location.hash = 'projects'
      setNotice('Project saved.')
      reload(v => v + 1)
    } catch (failure) {
      setProblem(failure.message)
    } finally {
      setBusy(false)
    }
  }
  if (loading) return <Loading/>
  if (error) return <ErrorText message={error}/>
  const allocation = data[0]
  const canAdd = !allocation || allocation.projects.length < allocation.allocated
  const programme = edit ? edit.programme : allocation?.projects[0]?.programme
  const assigned = allocation ? options.programmes.some(p => p._id === programme?._id) : options.programmes.length > 0
  const trainers = new Map(options.trainers.map(t => [t._id,t.name]))
  const items = data.flatMap(a => a.projects.map(p => ({...p,trainer:trainers.get(a._id),allocated:a.allocated})))
  const columns = [
    ...(admin ? [['Trainer',p => p.trainer],['Allocated',p => p.allocated]] : []),
    ['Project title',p => p.title],['Programme',p => p.programme?.name || 'Unavailable'],
    ['Status',p => p.status],['Last updated',p => time(p.updated)],
    ...(!admin ? [['Action',p => <button className="button secondary" disabled={busy}
      onClick={() => {setEdit(p); setProblem(''); setNotice('')}}>Update</button>]] : [])
  ]
  return <section className="card overview-attendance projects">
    <h1>{admin ? 'Projects' : adding && canAdd ? 'Add project' : 'My projects'}</h1>
    {!admin && allocation && <p>{programme?.name || 'Programme unavailable'} · {items.length} of {allocation.allocated} allocated projects recorded</p>}
    {!admin && !adding && !edit && canAdd && <AddProjectButton/>}
    {!admin && (edit || (adding && canAdd)) && (assigned ?
      <form key={edit?._id || 'new'} onSubmit={save}>
        {!allocation && <label>Number of projects allocated<input required type="number" min="1" step="1" name="allocated"/></label>}
        <label>Project title<input required name="title" maxLength={160} defaultValue={edit?.title}/></label>
        {!allocation && <label>Programme<select required name="programme" defaultValue="">
          <option value="">Select programme</option>
          {options.programmes.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
        </select></label>}
        <label>Status<select required name="status" defaultValue={edit?.status || ''}>
          <option value="">Select status</option><option>Built</option><option>Pending</option><option>Progress</option>
        </select></label>
        <button className="button primary" disabled={busy}>{edit ? 'Save changes' : 'Add project'}</button>
        <button type="button" className="button secondary" disabled={busy}
          onClick={() => {setEdit(null); setProblem(''); if (adding) window.location.hash = 'projects'}}>Cancel</button>
      </form> : <p>A programme assignment is required to record projects.</p>)}
    {problem && <ErrorText message={problem}/>}
    {notice && <p role="status">{notice}</p>}
    {!admin && adding && !canAdd && <p>All allocated projects have been recorded.</p>}
    {(admin || !adding || !canAdd) && <>
      {items.length > 0 ? <Table columns={columns} result={{items,total:items.length,limit:items.length,page:1}}/> :
        <p>No project updates yet.</p>}
    </>}
  </section>
}

function AssessmentTab({options,admin,token,revision,notify}) {
  const [page,setPage] = useState(1)
  const [version,setVersion] = useState(0)
  const result = useRemote('/assessments?page=' + page, token, revision + version)
  function saved() {
    setPage(1)
    setVersion(v => v + 1)
    notify('Assessment submitted.')
  }
  return <Assessments {...{options,admin,token,result,setPage,saved}}/>
}

function Overview({options, admin, token, user, revision, open, navigate}) {
  const [filters,setFilters] = useState({})
  const {data,error,loading} = useRemote('/dashboard' + queryString(filters), token, revision)
  function change(key,value) {
    setFilters(current => ({...current,[key]:value,...(key === 'college' && {programme:''})}))
  }
  return <>
    {!admin && <section className="card overview-attendance project-actions">
      <h2>Project updates</h2>
      <button className="button secondary" onClick={() => navigate('projects')}>View all projects</button>
      <AddProjectButton/>
    </section>}
    {admin && <section className="card overview-attendance">
      <Filters definitions={filterFields.attendance} value={filters} {...{options,change}} search={false}/>
    </section>}
    {loading ? <Loading/> : error ? <ErrorText message={error}/> :
      <Dashboard {...{data,options,admin,user,navigate,open,filters}}/>}
  </>
}

function Portal({token,user,onExit}) {
  const admin = user.role === 'admin' || user.role === 'manager'
  const roleLabel = {admin:'Administrator', manager:'Manager', trainer:'Trainer'}[user.role]
  const allowed = key => Object.hasOwn(names,key) && (admin || trainerTabs.has(key))
  const currentTab = () => {
    const key = window.location.hash.slice(1)
    if (key === 'projects/add' && !admin) return 'projects'
    return allowed(key) ? key : 'dashboard'
  }
  const [savedBatch,setSavedBatch] = useState(null)
  const [tab,setTab] = useState(currentTab)
  useEffect(() => { if (tab !== 'syllabus') setSavedBatch(null) }, [tab])
  const [menu,setMenu] = useState(false)
  const [account,setAccount] = useState(false)
  const [modal,setModal] = useState(null)
  const [revision,setRevision] = useState(0)
  const refresh = () => setRevision(value => value + 1)
  const [toast,setToast] = useState(null)
  const [exitBusy,setExitBusy] = useState(false)
  const options = useRemote('/options', token, revision, 0, true)
  const notify = (message,error = false) => setToast({message,error})
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null),4500)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    const update = () => setTab(currentTab())
    window.addEventListener('hashchange',update)
    return () => window.removeEventListener('hashchange',update)
  }, [admin])

  function navigate(key) {
    window.location.hash = key
    setTab(key)
    setMenu(false)
    window.scrollTo(0,0)
  }
  async function signOut() {
    setExitBusy(true)
    try {
      await request('/logout',{token,method:'POST'})
      onExit('Signed out successfully.')
    } catch (failure) {
      notify(failure.message,true)
    } finally {
      setExitBusy(false)
    }
  }
  async function save(definition, payload) {
    await request(definition.path,{token,method:definition.method ?? 'POST', body:definition.transform?.(payload) ?? payload})
    if (definition.path === '/password') return onExit('Password changed. Sign in with your new password.')
    setModal(null)
    setRevision(value => value + 1)
    if (definition.path === '/taught') {
      setSavedBatch({programme:payload.programme, batch:payload.batches.length === 1 ? payload.batches[0] : '',from:payload.date,to:payload.date})
      navigate('syllabus')
    }
    notify(definition.success ?? 'Changes saved.')
  }
  const userInitials = user.name.split(/\s+/).slice(0,2).map(x => x[0]).join('').toUpperCase()
  const canAssess = user.role === 'admin' || (!admin && options.data?.assessmentProgrammes?.length > 0)
  const available = navigation.filter(([key]) => allowed(key) && (key !== 'assessments' || canAssess))
  const navGroup = (label, keys) => {
    const items = available.filter(([key]) => keys.includes(key))
    return items.length > 0 && <div className="nav-group"><div className="nav-label">{label}</div>{items.map(([key,text,Icon]) =>
      <button className={'nav-item ' + (tab === key ? 'selected' : '')} key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => navigate(key)}>
        <Icon size={18}/><span>{text}</span>
      </button>)}</div>
  }

  return <div className="shell">
    {menu && <button className="scrim" aria-label="Close navigation" onClick={() => setMenu(false)}/>}
    <aside className={'sidebar ' + (menu ? 'is-open' : '')}>
      <button className="brand" onClick={() => navigate('dashboard')}>{logo}</button>
      <nav aria-label="Portal navigation">
        {navGroup('Workspace',['dashboard','projects'])}
        {navGroup('Training management',['trainers','colleges','departments','batches','programmes','syllabus','assessments'])}
        {navGroup('Monitoring',['attendance','student-attendance','progress','reports','feedback','summaries'])}
      </nav>
      <div className="side-footer"><span>TFI workspace</span><small>Techno Future India</small></div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <button className="icon-button menu-toggle" aria-expanded={menu} aria-label="Toggle navigation" onClick={() => setMenu(!menu)}><Menu size={23}/></button>
        <div className="breadcrumbs"><span>TFI Portal</span><span>/</span><strong>{names[tab][0]}</strong></div>
        <div className="top-actions">
          <span className="timezone"><Clock3 size={15}/> IST</span>
          <div className="account-wrap">
            <button className="account" aria-expanded={account} onClick={() => setAccount(!account)}>
              <span className="avatar">{userInitials}</span><span className="account-text"><strong>{user.name}</strong><small>{roleLabel}</small></span><ChevronDown size={16}/>
            </button>
            {account && <div className="account-menu">
              {options.data?.canCreateManagers && <button onClick={() => {
                setAccount(false)
                setModal({title:'Create manager', action:'Create manager', path:'/managers', success:'Manager account created.', fields:[
                  field('name','Full name','text'), field('email','Email address','email'), field('password','Initial password','password')
                ]})
              }}><UsersRound size={16}/> Create manager</button>}
              <button onClick={() => {
                setAccount(false)
                setModal({title:'Change password',action:'Update password',path:'/password',fields:[
                  field('current','Current password','password'),field('password','New password','password')
                ]})
              }}><LockKeyhole size={16}/> Change password</button>
              <button onClick={signOut} disabled={exitBusy}><LogOut size={16}/>{exitBusy ? 'Signing out…' : 'Sign out'}</button>
            </div>}
          </div>
        </div>
      </header>
      <main className="content">
        {tab === 'dashboard' && <div className="page-head"><div><h1>{admin ? 'Training overview' : 'My training overview'}</h1>
          <p>{names[tab][1]}</p></div>
          <button className="button secondary refresh" onClick={() => setRevision(value => value + 1)}><RefreshCw size={15}/> Refresh</button></div>}
        {!admin && tab === 'dashboard' && <section className="card overview-attendance" aria-label="Mark attendance">
          <AttendanceControls {...{token,revision,refresh}}/>
        </section>}
        {options.loading && !options.data && <Loading/>}
        {options.error && <ErrorText message={options.error}/>}
        {options.data && (tab === 'dashboard'
          ? <Overview {...{options:options.data,admin,token,user,revision,open:setModal,navigate}}/>
          : tab === 'assessments' ? canAssess
            ? <AssessmentTab {...{options:options.data,admin,token,revision,notify}}/>
            : <ErrorText message="Assessments are unavailable for your current assignments."/>
          : tab === 'projects' ? <Projects {...{options:options.data,admin,token,revision}}/>
          : <Records key={tab} initialFilters={tab === 'syllabus' ? savedBatch : null} {...{tab,options:options.data,admin,token,revision,open:setModal,notify,navigate,refresh}}/>)}
        <footer className="page-footer"><span>Techno Future India</span><span>Learn Today, Lead Tomorrow</span></footer>
      </main>
    </div>
    {modal && <Modal definition={modal} submit={save} close={() => setModal(null)}/>}
    {toast && <div className={'toast ' + (toast.error ? 'toast-error' : '')} role={toast.error ? 'alert' : 'status'}>
      {toast.message}<button className="icon-button" aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={17}/></button>
    </div>}
  </div>
}

function App() {
  const [token,setToken] = useState(() => sessionStorage.getItem(storageKey))
  const [user,setUser] = useState(null)
  const [notice,setNotice] = useState('')
  const [loadError,setLoadError] = useState('')
  const [retry,setRetry] = useState(0)
  function exit(message) {
    sessionStorage.removeItem(storageKey)
    setToken(null)
    setUser(null)
    setNotice(message)
    setLoadError('')
  }

  useEffect(() => onSessionEnded(failed => {
    if (sessionStorage.getItem(storageKey) === failed) exit('Your session ended. Sign in again.')
  }), [])
  useEffect(() => {
    if (!token || user) return
    const control = new AbortController()
    request('/me',{token,signal:control.signal}).then(setUser).catch(error => {
      if (!control.signal.aborted && sessionStorage.getItem(storageKey) === token) setLoadError(error.message)
    })
    return () => control.abort()
  }, [token,user,retry])

  if (token && !user) return <main className="initial-loading">{loadError ? <>
    <ErrorText message={loadError}/><button className="button secondary" onClick={() => {
      setLoadError('')
      setRetry(value => value + 1)
    }}>Retry connection</button><button className="button secondary" onClick={() => exit('')}>Return to sign in</button>
  </> : <Loading/>}</main>
  return token && user ? <Portal {...{token,user,onExit:exit}}/> :
    <Login notice={notice} onLogin={session => {
      sessionStorage.setItem(storageKey,session.token)
      window.location.hash = 'dashboard'
      setUser(session.user)
      setToken(session.token)
      setNotice('')
    }}/>
}
createRoot(document.getElementById('root')).render(<App/>)
