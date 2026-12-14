import React, {useEffect, useRef, useState} from 'react'
import { X } from 'lucide-react'
import { date, request } from './api'
import { readSyllabusPdf } from './syllabus-pdf'
import { SyllabusPdfPreview } from './syllabus-preview'
import { batchLabel, ErrorText } from './ui'

export function SyllabusImport({options, token, initialProgramme, initialBatch, close, imported}) {
  const dialog = useRef(null)
  const [programmeId,setProgrammeId] = useState(initialProgramme || '')
  const [batch,setBatch] = useState(initialProgramme && initialBatch || '')
  const [file,setFile] = useState(null)
  const [days,setDays] = useState(null)
  const [busy,setBusy] = useState('')
  const [error,setError] = useState('')
  const [saved,setSaved] = useState(false)
  const programme = options.programmes.find(item => item._id === programmeId)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  const update = (index, key, value) => setDays(current =>
    current.map((day, position) => position === index ? {...day, [key]: value} : day))

  async function submit(event) {
    event.preventDefault()
    if (!programme || !file || busy) return
    setBusy(days ? 'import' : 'extract')
    setError('')
    try {
      if (!days) {
        setDays(await readSyllabusPdf(file, programme.start))
      } else {
        const result = await request('/syllabus/import', {
          method:'POST', token, body:{programme:programmeId, batch, days}
        })
        imported(programmeId, result.count, batch)
      }
    } catch (failure) {
      setError(failure.name === 'PasswordException' ? 'Unlock the PDF before importing it.' : failure.message)
    } finally {
      setBusy('')
    }
  }

  async function savePdf() {
    if (!programme || !file || busy) return
    setBusy('save')
    setError('')
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('Choose a PDF no larger than 10 MB.')
      await request('/programmes/' + programmeId + '/syllabus-pdf?batch=' + batch, {
        method:'PUT', token, body:new Blob([file], {type:'application/pdf'})
      })
      setSaved(true)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy('')
    }
  }

  return <dialog className="syllabus-import" ref={dialog} aria-labelledby="syllabus-import-title" onCancel={event => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <div className="modal-head">
      <h2 id="syllabus-import-title">Upload syllabus PDF</h2>
      <button type="button" className="icon-button" aria-label="Close dialog" disabled={!!busy} onClick={close}><X size={20}/></button>
    </div>
    <form className="modal-form" onSubmit={submit}>
      <label>Programme
        <select value={programmeId} onChange={event => {
          setProgrammeId(event.target.value)
          setBatch('')
          setSaved(false)
        }} disabled={!!busy || !!days} required>
          <option value="">Select programme</option>
          {options.programmes.map(item => <option value={item._id} key={item._id}>
            {item.name} · {options.colleges.find(college => college._id === item.college)?.name}
          </option>)}
        </select>
      </label>
      {programme && <label>Batch
        <select value={batch} required disabled={!!busy} onChange={event => {setBatch(event.target.value); setSaved(false)}}>
          <option value="">Select batch</option>
          {options.batches.filter(item => programme.batches.includes(item._id)).map(item =>
            <option key={item._id} value={item._id}>{batchLabel(options,item)}</option>)}
        </select>
      </label>}
      {programme && <p className="import-hint">{date(programme.start)} to {date(programme.end)}</p>}
      {!days ? <>
        <label>Syllabus PDF
          <input type="file" accept=".pdf,application/pdf" onChange={event => {
            setFile(event.target.files[0] ?? null)
            setSaved(false)
            setError('')
          }} disabled={!!busy} required/>
        </label>
        <p className="import-hint">Save the original for assigned trainers, or extract days from a PDF with selectable text and headings like Day 1 and Day 2.</p>
      </> : <>
        <p role="status">Review {days.length} extracted {days.length === 1 ? 'day' : 'days'} before importing.</p>
        {days.map((day, index) => <fieldset className="import-day" key={index} disabled={!!busy}>
          <legend>Day {day.day || index + 1}</legend>
          <div className="import-day-dates">
            <label>Day number<input type="number" value={day.day} required min={1} max={1000}
              onChange={event => update(index,'day',event.target.value === '' ? '' : event.target.valueAsNumber)}/></label>
            <label>Date<input type="date" value={day.date} required min={programme.start} max={programme.end}
              onChange={event => update(index,'date',event.target.value)}/></label>
          </div>
          <label>Topics<textarea rows={2} value={day.topics} required maxLength={6000}
            onChange={event => update(index,'topics',event.target.value)}/></label>
          <label>Practicals<textarea rows={2} value={day.practical} maxLength={6000}
            onChange={event => update(index,'practical',event.target.value)}/></label>
          <label>Assignment<textarea rows={2} value={day.assignment} maxLength={6000}
            onChange={event => update(index,'assignment',event.target.value)}/></label>
        </fieldset>)}
      </>}
      <ErrorText message={error}/>
      {saved && <p className="notice" role="status">The PDF is available to assigned trainers in Day-wise syllabus.</p>}
      <div className="modal-actions">
        <button type="button" className="button secondary" disabled={!!busy} onClick={close}>{saved ? 'Close' : 'Cancel'}</button>
        {days && <button type="button" className="button secondary" disabled={!!busy} onClick={() => {
          setDays(null)
          setFile(null)
          setSaved(false)
          setError('')
        }}>Choose another PDF</button>}
        <button type="button" className="button secondary" disabled={!!busy || !programme || !batch || !file || saved} onClick={savePdf}>
          {busy === 'save' ? 'Saving PDF…' : 'Save PDF for trainers'}
        </button>
        <button type="submit" className="button primary" disabled={!!busy || !programme || !file}>
          {days ? busy === 'import' ? 'Importing…' : 'Import syllabus' : busy === 'extract' ? 'Reading PDF…' : 'Extract syllabus days'}
        </button>
      </div>
      {file && <SyllabusPdfPreview file={file}/>}
    </form>
  </dialog>
}
