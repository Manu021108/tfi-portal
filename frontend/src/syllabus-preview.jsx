import React, {useEffect, useRef, useState} from 'react'
import { X } from 'lucide-react'
import { request } from './api'
import { loadSyllabusPdf } from './syllabus-pdf'
import { batchLabel, ErrorText } from './ui'

function PdfPages({pdf}) {
  const canvas = useRef(null)
  const [number,setNumber] = useState(1)
  const [renderError,setRenderError] = useState('')

  useEffect(() => {
    let active = true
    let rendering
    setRenderError('')
    async function draw() {
      const page = await pdf.getPage(number)
      if (!active) return
      const size = page.getViewport({scale:1})
      const viewport = page.getViewport({scale:Math.min(2, 1200 / Math.max(size.width, size.height))})
      const element = canvas.current
      element.width = Math.ceil(viewport.width)
      element.height = Math.ceil(viewport.height)
      rendering = page.render({canvas:element, viewport})
      await rendering.promise
    }
    draw().catch(() => {
      if (active) setRenderError('This page could not be previewed. Download the PDF to open it.')
    })
    return () => {
      active = false
      rendering?.cancel()
    }
  }, [pdf, number])

  return <div className="pdf-preview">
    {pdf.numPages > 1 && <div className="pdf-preview-actions">
      <button type="button" className="button secondary" disabled={number === 1} onClick={() => setNumber(number - 1)}>Previous page</button>
      <span role="status">Page {number} of {pdf.numPages}</span>
      <button type="button" className="button secondary" disabled={number === pdf.numPages} onClick={() => setNumber(number + 1)}>Next page</button>
    </div>}
    <ErrorText message={renderError}/>
    <canvas ref={canvas} aria-label={`Syllabus PDF page ${number}`} hidden={!!renderError}/>
  </div>
}

export function SyllabusPdfPreview({file}) {
  const [pdf,setPdf] = useState(null)
  const [error,setError] = useState('')
  useEffect(() => {
    let active = true
    let task
    setPdf(null)
    setError('')
    async function open() {
      task = await loadSyllabusPdf(file)
      if (!active) {
        await task.destroy()
        return
      }
      const loaded = await task.promise
      if (active) setPdf(loaded)
    }
    open().catch(failure => {
      if (active) setError(failure.name === 'PasswordException'
        ? 'This PDF is password-protected. Download it to open it with the password.'
        : 'This PDF could not be previewed. Download it to open it.')
    })
    return () => {
      active = false
      task?.destroy().catch(() => {})
    }
  }, [file])

  function download() {
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = 'syllabus.pdf'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  return <section className="pdf-preview" aria-label="Original syllabus PDF">
    <button type="button" className="button secondary" onClick={download}>Download PDF</button>
    {error ? <ErrorText message={error}/> : pdf ? <PdfPages pdf={pdf}/>
      : <p role="status">Loading PDF preview…</p>}
  </section>
}

function SavedSyllabusPdf({programme, batch, token}) {
  const [file,setFile] = useState(null)
  const [error,setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    request('/programmes/' + programme + '/syllabus-pdf?batch=' + batch, {token, file:true, signal:controller.signal})
      .then(setFile)
      .catch(failure => {
        if (!controller.signal.aborted) setError(failure.message)
      })
    return () => controller.abort()
  }, [programme, batch, token])
  return error ? <ErrorText message={error}/> : file ? <SyllabusPdfPreview file={file}/>
    : <p role="status">Loading syllabus PDF…</p>
}

export function SyllabusPdfViewer({options, token, initialProgramme, initialBatch, close}) {
  const dialog = useRef(null)
  const [programme,setProgramme] = useState(() => options.programmes.some(item => item._id === initialProgramme)
    ? initialProgramme : options.programmes.length === 1 ? options.programmes[0]._id : '')
  const [batch,setBatch] = useState(initialBatch || '')
  const ids = options.programmes.find(item => item._id === programme)?.batches ?? []
  const selected = ids.includes(batch) ? batch : ids.length === 1 ? ids[0] : ''
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return <dialog className="syllabus-import" ref={dialog} aria-labelledby="view-syllabus-title" onCancel={event => {
    event.preventDefault()
    close()
  }}>
    <div className="modal-head">
      <h2 id="view-syllabus-title">Syllabus PDF</h2>
      <button type="button" className="icon-button" aria-label="Close dialog" onClick={close}><X size={20}/></button>
    </div>
    <div className="modal-form">
      <label>Programme
        <select value={programme} onChange={event => {setProgramme(event.target.value); setBatch('')}}>
          <option value="">Select programme</option>
          {options.programmes.map(item => <option value={item._id} key={item._id}>
            {item.name} · {options.colleges.find(college => college._id === item.college)?.name}
          </option>)}
        </select>
      </label>
      {programme && <label>Batch
        <select value={selected} onChange={event => setBatch(event.target.value)}>
          <option value="">Select batch</option>
          {options.batches.filter(item => ids.includes(item._id)).map(item =>
            <option key={item._id} value={item._id}>{batchLabel(options,item)}</option>)}
        </select>
      </label>}
      {selected && <SavedSyllabusPdf key={programme + selected} batch={selected} {...{programme,token}}/>}
    </div>
  </dialog>
}
