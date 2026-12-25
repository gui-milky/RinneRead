import type { GlobalVocab, Note } from '@/types/models'

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

function formatMarkdownBlockquote(text: string): string {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n')
}

export function exportNotesToMarkdown(notes: Note[]): string {
  const nowIso = new Date().toISOString().slice(0, 10)
  const lines: string[] = [
    '---',
    `exported_from: RinneRead`,
    `exported_at: ${nowIso}`,
    `total_notes: ${notes.length}`,
    '---',
    '',
    '# Reading Notes',
    '',
  ]

  // Group by book title
  const byBook = new Map<string, Note[]>()
  for (const n of notes) {
    const key = n.bookTitle || 'Untitled Book'
    const list = byBook.get(key) ?? []
    list.push(n)
    byBook.set(key, list)
  }

  for (const [bookTitle, bookNotes] of byBook) {
    lines.push(`## ${bookTitle}`, '')
    for (const n of bookNotes) {
      if (n.chapterTitle) {
        lines.push(`*${n.chapterTitle}*`, '')
      }
      if (n.highlightText.trim()) {
        lines.push(formatMarkdownBlockquote(n.highlightText))
        lines.push('')
      }
      if (n.noteBody.trim()) {
        lines.push(n.noteBody.trim())
        lines.push('')
      }
      if (n.tags.length > 0) {
        lines.push(n.tags.map((t) => `#${t}`).join(' '))
        lines.push('')
      }
      lines.push('---', '')
    }
  }

  return lines.join('\n')
}

export function exportNotesToCsv(notes: Note[]): string {
  const header = [
    'Saved Passage',
    'Personal Note',
    'Book',
    'Chapter',
    'Color',
    'Tags',
    'Created At',
  ]
  const rows = [header.map(escapeCsvCell).join(',')]

  for (const n of notes) {
    const row = [
      n.highlightText,
      n.noteBody,
      n.bookTitle ?? '',
      n.chapterTitle ?? '',
      n.color,
      n.tags.join('; '),
      new Date(n.createdAt).toISOString(),
    ]
    rows.push(row.map(escapeCsvCell).join(','))
  }

  // UTF-8 BOM so Microsoft Excel on Windows displays Japanese characters cleanly
  return `\uFEFF${rows.join('\r\n')}`
}

export function exportNotesToAnkiTsv(notes: Note[]): string {
  const rows = notes.map((n) => {
    const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim()
    const front = clean(n.highlightText)
    const note = clean(n.noteBody)
    const tags = ['rinneread', ...n.tags].join(' ')
    return `${front}\t${note}\t${tags}`
  })
  return rows.join('\n')
}

export function exportBundleToJson(notes: Note[], vocab: GlobalVocab[]): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      notes,
      globalVocab: vocab,
    },
    null,
    2
  )
}
