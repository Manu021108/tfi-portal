const base = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')
let sessionEnded = () => {}
export function onSessionEnded(callback) {
  sessionEnded = callback
  return () => { sessionEnded = () => {} }
}

export const queryString = values => {
  const params = new URLSearchParams(Object.entries(values).filter(([,value]) => value !== '' && value != null))
  const query = params.toString()
  return query ? '?' + query : ''
}

export async function request(path, {token, body, method = 'GET', signal, file = false} = {}) {
  const headers = {}
  const binary = body instanceof Blob
  if (body !== undefined) headers['Content-Type'] = binary ? body.type : 'application/json'
  if (token) headers.Authorization = 'Bearer ' + token
  const response = await fetch(base + '/api' + path, {
    method, headers, body: binary ? body : JSON.stringify(body), signal
  })
  if (!response.ok) {
    if (response.status === 401 && token) sessionEnded(token)
    const problem = await response.json().catch(() => ({}))
    throw new Error(problem.message || `Request failed (${response.status})`)
  }
  if (response.status === 204) return
  return file ? response.blob() : response.json()
}

const dateTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'
})
const dateOnly = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })
export const time = x => x ? dateTime.format(new Date(x)) : '—'
export const date = x => x ? dateOnly.format(new Date(x + 'T00:00:00+05:30')) : '—'
export const hours = minutes => minutes == null ? '—' : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
export const inputTime = x => x ? new Date(new Date(x).getTime() + 19800000).toISOString().slice(0,16) : ''
