const dayHeading = /^day\s*[-–#]?\s*(\d{1,4})\b\s*[:.–-]?\s*/i
const datePrefix = /^(?:date\s*:\s*)?(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})(?=$|[\s,;|)–-])/i
const fieldHeading = /^(topics?(?: covered)?|practical(?:s| activities)?|assignments?)\s*:\s*/i

export function parseSyllabusLines(lines, programmeStart) {
  const days = []
  let row
  let field = 'topics'
  const append = (key, value) => {
    if (value) row[key] = row[key] ? row[key] + '\n' + value : value
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line || /^page\s+\d+(?:\s+of\s+\d+)?$/i.test(line)) continue
    const columns = line.split(/\t+\s*|\s*\|\s*/)
    if (/^day(?:\s+no\.?)?$/i.test(columns[0]) && columns.length > 1) continue
    const heading = line.match(dayHeading)
    const tableDay = columns.length > 1 && columns[0].match(/^(?:day\s*)?(\d{1,4})$/i)
    if (heading || tableDay) {
      row = {day: Number((tableDay || heading)[1]), date: '', topics: '', practical: '', assignment: ''}
      days.push(row)
      field = 'topics'
      if (tableDay) {
        const offset = datePrefix.test(columns[1]) ? 2 : 1
        if (offset === 2) row.date = normalizeDate(columns[1].match(datePrefix)[1])
        row.topics = columns[offset] ?? ''
        row.practical = columns[offset + 1] ?? ''
        row.assignment = columns.slice(offset + 2).join(' ')
        continue
      }
    }
    if (!row) continue
    let content = heading ? line.slice(heading[0].length) : line
    const date = content.match(datePrefix)
    if (date && !row.date) {
      row.date = normalizeDate(date[1])
      content = content.slice(date[0].length).replace(/^[\s,;|–-]+/, '')
    }
    const label = content.match(fieldHeading)
    if (label) {
      const name = label[1].toLowerCase()
      field = name.startsWith('topic') ? 'topics' : name.startsWith('practical') ? 'practical' : 'assignment'
      content = content.slice(label[0].length)
    }
    append(field, content)
  }
  return days.map(day => {
    if (day.date || day.day < 1 || day.day > 1000) return day
    const date = new Date(programmeStart + 'T00:00:00Z')
    date.setUTCDate(date.getUTCDate() + day.day - 1)
    return {...day, date: date.toISOString().slice(0,10)}
  })
}

function normalizeDate(value) {
  if (!value.includes('/')) return value
  const [day, month, year] = value.split('/')
  return [year, month.padStart(2,'0'), day.padStart(2,'0')].join('-')
}

export async function loadSyllabusPdf(file) {
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a PDF no larger than 10 MB.')
  const [{getDocument, GlobalWorkerOptions}, {default: workerUrl}] = await Promise.all([
    import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  ])
  GlobalWorkerOptions.workerSrc = workerUrl
  return getDocument({data: await file.arrayBuffer(), isEvalSupported: false})
}

export async function readSyllabusPdf(file, programmeStart) {
  const task = await loadSyllabusPdf(file)
  try {
    const pdf = await task.promise
    if (pdf.numPages > 100) throw new Error('Choose a PDF with 100 pages or fewer.')
    const lines = []
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const {items} = await page.getTextContent()
      let line = ''
      let right
      for (const item of items) {
        if (!('str' in item)) continue
        const x = item.transform[4]
        if (item.str && x - right > 12) line += '\t'
        line += item.str
        if (item.str) right = x + item.width
        if (item.hasEOL) {
          lines.push(line)
          line = ''
          right = undefined
        }
      }
      if (line.trim()) lines.push(line)
      page.cleanup()
    }
    const days = parseSyllabusLines(lines, programmeStart)
    if (!days.length) throw new Error('No syllabus days found. Use a PDF with selectable text and headings such as Day 1 and Day 2.')
    if (days.length > 200) throw new Error('Import up to 200 syllabus days at a time.')
    return days
  } finally {
    await task.destroy()
  }
}
