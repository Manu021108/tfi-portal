import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, ChevronLeft, ChevronRight, LoaderCircle, Search, X } from 'lucide-react'

export function Status({value}) {
  const labels = {partial: 'Partially completed', completed: 'Completed', pending: 'Pending', approved: 'Approved',
    rejected: 'Rejected', active: 'Active', inactive: 'Inactive', open: 'Signed in', missing: 'Missing sign-out', closed: 'Signed out',
    trainer: 'Trainer', student: 'Student', faculty: 'Faculty'}
  return <span className={'status ' + value}><i />{labels[value] ?? value}</span>
}

export function ErrorText({message}) {
  return message && <div className="error" role="alert"><AlertCircle size={17} />{message}</div>
}
export function Loading() {
  return <div className="empty" role="status"><LoaderCircle className="spin" size={20} /> Loading records…</div>
}

export function batchLabel(options, batch) {
  const department = options.departments.find(item => item._id === batch?.department)
  return [batch?.name, department?.name].filter(Boolean).join(' / ')
}

export function Filters({value, change, definitions, options, search = true}) {
  const list = key => key === 'programme' ? [...options.programmes, ...(options.history ?? [])] :
    options[{college:'colleges',trainer:'trainers',batch:'batches'}[key]] ?? []
  return <form className="filters" onSubmit={event => event.preventDefault()}>
    {search && <label className="search"><Search size={17} /><input aria-label="Search records" placeholder="Search records" value={value.q ?? ''} onChange={e => change('q', e.target.value)} /></label>}
    {definitions.map(key => <label key={key}>
      <span>{({college:'College',batch:'Batch',trainer:'Trainer',programme:'Programme',from:'From date',to:'To date'})[key]}</span>
      {['from','to'].includes(key)
        ? <input type="date" value={value[key] ?? ''} onChange={e => change(key,e.target.value)} />
        : <select value={value[key] ?? ''} onChange={e => change(key,e.target.value)}>
          <option value="">All</option>{list(key).filter(row =>
            (!['programme','batch'].includes(key) || !value.college || row.college === value.college) &&
            (key !== 'batch' || !value.programme || list('programme').find(p => p._id === value.programme)?.batches.includes(row._id)))
            .map(row => <option key={row._id} value={row._id}>{key === 'batch' ? batchLabel(options,row) : row.name}</option>)}
        </select>}
    </label>)}
  </form>
}

export function Table({columns, result, setPage}) {
  if (!result.items.length) return <div className="empty">No records match this view.</div>
  const pages = Math.max(1, Math.ceil(result.total / result.limit))
  return <>
    <div className="table-wrap" tabIndex={0} aria-label="Records table"><table><thead><tr>
      {columns.map(([title]) => <th key={title} scope="col">{title}</th>)}
    </tr></thead><tbody>
      {result.items.map(row => <tr key={row._id + (row.day ? ':' + (row.trainer ?? '') : '')}>
        {columns.map(([title, cell]) => <td key={title}>{cell(row)}</td>)}
      </tr>)}
    </tbody></table></div>
    <div className="pagination">
      <span>{result.total} {result.total === 1 ? 'record' : 'records'}</span>
      <div><button aria-label="Previous page" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}><ChevronLeft size={17}/></button>
        <span>Page {result.page} of {pages}</span>
        <button aria-label="Next page" disabled={result.page >= pages} onClick={() => setPage(result.page + 1)}><ChevronRight size={17}/></button></div>
    </div>
  </>
}
export const field = (key, label, type = 'text', extra = {}) => ({key, label, type, ...extra})
export const option = (value, label = value) => ({value,label})

export function Modal({definition, close, submit}) {
  const ref = useRef(null)
  const [values, setValues] = useState(definition.initial ?? {})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  function change(key, value) {
    setValues(current => {
      const next = {...current, [key]: value}
      for (const child of definition.reset?.[key] ?? []) next[child] = Array.isArray(current[child] ?? definition.fields.find(item => item.key === child)?.initial) ? [] : ''
      return next
    })
  }

  async function save(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const body = Object.fromEntries(definition.fields.map(({key,type,initial}) => [
        key, values[key] ?? initial ?? (type === 'multiple' ? [] : type === 'checkbox' ? false : '')
      ]))
      if (body.batches?.length === 0) throw new Error('Select at least one batch.')
      await submit(definition, body)
    } catch (failure) {
      setError(failure.message)
      setBusy(false)
    }
  }

  return <dialog ref={ref} aria-labelledby="modal-heading" onCancel={event => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <div className="modal-head"><h2 id="modal-heading">{definition.title}</h2>
      <button className="icon-button" aria-label="Close dialog" onClick={close} disabled={busy}><X size={20}/></button></div>
    <form className="modal-form" onSubmit={save}>
      {definition.details && <dl className="details">{definition.details.map(([key,value]) =>
        <React.Fragment key={key}><dt>{key}</dt><dd>{value || '—'}</dd></React.Fragment>)}</dl>}
      <ErrorText message={error}/>
      {definition.fields.map(({key,label,type,choices,optional,initial,min,max,readOnly}) => {
        const value = values[key] ?? initial ?? ''
        const entries = typeof choices === 'function' ? choices(values) : choices
        if (type === 'multiple') return <fieldset key={key}>
          <legend>{label}{key === 'batches' && value.length > 0 && ' (' + value.length + ' selected)'}</legend>
          <div className="choices">{entries.length ? entries.map(x => <label className="check" key={x.value}>
            <input type="checkbox" checked={value.includes(x.value)} onChange={e => change(key,e.target.checked
              ? [...value, x.value] : value.filter(v => v !== x.value))} />{x.label}
          </label>) : <span>{key === 'batches' ? (definition.path === '/taught' ? 'Select a programme first' : values.college ? 'No batches available for this college' : 'Select a college first') : 'No trainers available'}</span>}</div>
        </fieldset>
        return <label key={key} className={type === 'checkbox' ? 'check' : ''}>
          <span>{label}</span>
          {type === 'textarea' ? <textarea value={value} onChange={e => change(key,e.target.value)} maxLength={6000} required={!optional} rows={3} />
            : type === 'select' ? <select value={value} onChange={e => change(key,e.target.value)} required={!optional} disabled={readOnly}>
              <option value="">Select {label.toLowerCase()}</option>
              {entries.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
            </select> : type === 'checkbox' ? <input type="checkbox" checked={Boolean(value)} onChange={e => change(key,e.target.checked)} />
                : <input type={type} value={value} required={!optional} min={min} max={max} readOnly={readOnly}
                  autoComplete={key === 'current' ? 'current-password' : type === 'password' ? 'new-password' : undefined}
                  minLength={type === 'password' && key === 'password' ? 8 : undefined}
                  maxLength={type === 'password' ? 256 : type === 'text' ? 160 : undefined}
                  onChange={e => change(key,type === 'number' && e.target.value !== '' ? e.target.valueAsNumber : e.target.value)} />}
        </label>
      })}
      <div className="modal-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>{definition.action ? 'Cancel' : 'Close'}</button>
        {definition.action && <button className="button primary" disabled={busy}>{busy ? 'Saving…' : definition.action}</button>}</div>
    </form>
  </dialog>
}
