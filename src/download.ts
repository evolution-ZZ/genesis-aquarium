export function download(filename: string, data: string | Blob, type: string) {
  const link = document.createElement('a')
  link.download = filename
  link.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

/** Avoid materializing a single giant string for a multi-day weights CSV. */
export function downloadReport(filename: string, rows: Iterable<string>) {
  const type = 'text/csv;charset=utf-8'
  const chunks: Blob[] = []
  let buffer = ''
  for (const row of rows) {
    buffer += row + '\r\n'
    if (buffer.length >= 256 * 1024) {
      chunks.push(new Blob([buffer]))
      buffer = ''
    }
  }
  download(filename, new Blob([...chunks, buffer], { type }), type)
}
