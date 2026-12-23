import React, {useState} from 'react'
import {Plus, X} from 'lucide-react'
import {date,request} from './api'
import {batchLabel,ErrorText,Loading,Table} from './ui'

const today = () => new Date(Date.now()+19800000).toISOString().slice(0,10)
const label = (options,id) => batchLabel(options,options.batches.find(b => b._id === id)) || 'Section unavailable'

function SectionResults({batch,name,maxMarks}) {
  const [rows,setRows] = useState([0])
  return <fieldset className="exam-section">
    <legend>{name}</legend>
    <label>Final exam report<textarea required rows={4} name={'report-'+batch} maxLength={6000}
      placeholder="Summarise participation, results and areas for improvement."/></label>
    <h3>Top 10 students</h3>
    <p>Enter up to ten students. Scores are ranked from highest to lowest on submission.</p>
    {rows.map((key,index) => <div className="exam-student" key={key}>
      <label>Student {index+1}<input name={'name-'+batch} required maxLength={160}/></label>
      <label>Roll no. (optional)<input name={'roll-'+batch} maxLength={80}/></label>
      <label>Marks<input name={'marks-'+batch} type="number" min="0" step="any" max={maxMarks || undefined} required/></label>
      <button type="button" className="icon-button" disabled={rows.length===1} aria-label={'Remove student '+(index+1)}
        onClick={() => setRows(rows.filter(k => k !== key))}><X size={16}/></button>
    </div>)}
    {rows.length < 10 && <button type="button" className="panel-link" onClick={() => setRows([...rows,rows.at(-1)+1])}>
      <Plus size={16}/>Add student</button>}
  </fieldset>
}

function AssessmentForm({options,token,done,cancel}) {
  const programmes = options.programmes.filter(p => options.assessmentProgrammes.includes(p._id))
  const [programme,setProgramme] = useState(programmes[0]?._id)
  const plan = programmes.find(p => p._id === programme)
  const batches = options.batches.filter(b => plan?.batches.includes(b._id))
  const [selected,setSelected] = useState([])
  const [maxMarks,setMaxMarks] = useState('')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  if (!plan) return <ErrorText message="No eligible programme is assigned."/>
  async function submit(event) {
    event.preventDefault()
    if (busy || !selected.length) return
    const fields = new FormData(event.currentTarget)
    const sections = selected.map(batch => {
      const rolls = fields.getAll('roll-'+batch)
      const marks = fields.getAll('marks-'+batch)
      return {batch,report:fields.get('report-'+batch),students:fields.getAll('name-'+batch).map((name,i) =>
        ({name,roll:rolls[i],marks:Number(marks[i])}))}
    })
    setBusy(true)
    setError('')
    try {
      await request('/assessments',{token,method:'POST',body:{programme,sections,maxMarks:Number(maxMarks),
        title:fields.get('title'),date:fields.get('date'),topics:fields.get('topics'),questions:fields.get('questions')}})
      done()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }
  return <form className="modal-form exam-form" onSubmit={submit}>
    <fieldset disabled={busy}>
      <label>Programme<select value={programme} onChange={e => {setProgramme(e.target.value);setSelected([])}}>
        {programmes.map(p => <option key={p._id} value={p._id}>{p.name} / {options.colleges.find(c => c._id===p.college)?.name}</option>)}
      </select></label>
      <label>Assessment conducted<input required name="title" maxLength={160} placeholder="Assessment name or exam number"/></label>
      <div className="exam-pair">
        <label>Exam date (IST)<input key={programme} required type="date" name="date" min={plan.start}
          max={plan.end < today() ? plan.end : today()} defaultValue={today() >= plan.start && today() <= plan.end ? today() : ''}/></label>
        <label>Maximum marks<input required type="number" step="any" min="0.01" value={maxMarks} onChange={e => setMaxMarks(e.target.value)}/></label>
      </div>
      <label>Topics covered<textarea required name="topics" rows={3} maxLength={6000}/></label>
      <label>Questions assigned<textarea required name="questions" rows={5} maxLength={16000} placeholder="Enter one question per line"/></label>
      <fieldset><legend>Batches ({selected.length} selected)</legend>
        <div className="choices">{batches.map(b => <label key={b._id} className="check">
          <input type="checkbox" checked={selected.includes(b._id)} onChange={e =>
            setSelected(e.target.checked ? [...selected,b._id] : selected.filter(id => id !== b._id))}/>
          {batchLabel(options,b)}</label>)}</div>
      </fieldset>
      {!selected.length && <p>Select one or more batches to enter section results.</p>}
      {selected.map(id => <SectionResults key={id} batch={id} name={label(options,id)} maxMarks={maxMarks}/>)}
      <ErrorText message={error}/>
      <div className="modal-actions">
        <button type="button" className="button secondary" onClick={cancel}>Cancel</button>
        <button className="button primary" disabled={!selected.length}>{busy ? 'Submitting...' : 'Submit assessment'}</button>
      </div>
    </fieldset>
  </form>
}

export function Assessments({options,admin,token,result,setPage,saved}) {
  const [adding,setAdding] = useState(false)
  const [view,setView] = useState(null)
  const trainer = row => options.trainers.find(t => t._id === row.trainer)?.name
  const columns = [['Exam date',row => date(row.date)],['Assessment',row => row.title],
    ...(admin ? [['Trainer',trainer]] : []),
    ['Batches',row => row.sections.map(s => label(options,s.batch)).join(', ')],
    ['Results',row => <button className="row-action" onClick={() => setView(row)}>View report</button>]]
  return <section className="card records">
    <div className="records-head"><div><h1>{adding ? 'New assessment' : view ? view.title : 'Assessments'}</h1>
      <p>Data Structures and Algorithms-JAVA CSE 2026-27</p></div>
      {view ? <button className="button secondary" onClick={() => setView(null)}>Back to assessments</button>
        : !admin && !adding && <button className="button primary" onClick={() => setAdding(true)}><Plus size={16}/>Add assessment</button>}
    </div>
    {adding ? <AssessmentForm {...{options,token}} cancel={() => setAdding(false)} done={() => {setAdding(false);saved()}}/>
      : view ? <article className="panel exam-report">
        <p>{date(view.date)} {admin && trainer(view)}</p>
        <h3>Topics covered</h3><p>{view.topics}</p>
        <h3>Questions assigned</h3><p>{view.questions}</p>
        {view.sections.map(s => <section className="exam-section" key={s.batch}>
          <h2>{label(options,s.batch)}</h2><h3>Final exam report</h3><p>{s.report}</p>
          <h3>Top 10 students</h3>
          <div className="table-wrap"><table><thead><tr><th>Rank</th><th>Student</th><th>Roll no.</th><th>Marks / {view.maxMarks}</th></tr></thead>
            <tbody>{s.students.map((student,index) => <tr key={index}><td>{index+1}</td><td>{student.name}</td>
              <td>{student.roll || '-'}</td><td>{student.marks}</td></tr>)}</tbody></table></div>
        </section>)}
      </article> : result.loading ? <Loading/> : result.error ? <ErrorText message={result.error}/> :
        <Table columns={columns} result={result.data} setPage={setPage}/>}
  </section>
}
