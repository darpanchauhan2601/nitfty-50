/**
 * Client-side file exports (CSV / Excel / PDF). Libraries are dynamically imported so they only load on use.
 * Money values come in as strings; pass `type: 'number'` on a column to write a numeric cell.
 */
export interface ExportColumn<T = any> {
  key: string
  label: string
  type?: 'text' | 'number'
  get?: (row: T) => unknown
}
export interface XlsxSheet { name: string; columns: ExportColumn[]; rows: any[] }
export interface PdfSection {
  title?: string
  /** key/value summary grid */
  kv?: [string, string][]
  /** table */
  columns?: ExportColumn[]
  rows?: any[]
  /** paragraphs / bullet lines */
  lines?: string[]
}

function cellValue(col: ExportColumn, row: any): unknown {
  const v = col.get ? col.get(row) : row?.[col.key]
  if (v === null || v === undefined) return ''
  if (col.type === 'number') {
    const n = Number(v)
    return Number.isFinite(n) ? n : ''
  }
  return Array.isArray(v) ? v.join(', ') : v
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function useExport() {
  async function downloadCsv(rows: any[], columns: ExportColumn[], filename: string) {
    const Papa = (await import('papaparse')).default
    const data = rows.map(r => Object.fromEntries(columns.map(c => [c.label, cellValue(c, r)])))
    const csv = Papa.unparse({ fields: columns.map(c => c.label), data: data.map(d => columns.map(c => d[c.label])) })
    // BOM so Excel opens UTF-8 (₹) correctly
    saveBlob(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), filename.endsWith('.csv') ? filename : `${filename}.csv`)
  }

  async function downloadXlsx(sheets: XlsxSheet[], filename: string) {
    const XLSX = await import('xlsx')
    const wb = XLSX.utils.book_new()
    for (const s of sheets) {
      const aoa = [s.columns.map(c => c.label), ...s.rows.map(r => s.columns.map(c => cellValue(c, r)))]
      const ws = XLSX.utils.aoa_to_sheet(aoa)
      ws['!cols'] = s.columns.map(c => ({ wch: Math.max(10, Math.min(40, c.label.length + 4)) }))
      XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31))
    }
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
    saveBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`)
  }

  /** A4 portrait report: title, subtitle, then sections of key/values, tables and text lines. */
  async function downloadPdf(opts: { title: string; subtitle?: string; sections: PdfSection[]; filename: string }) {
    const { jsPDF } = await import('jspdf')
    const autoTable = (await import('jspdf-autotable')).default
    const doc = new jsPDF({ unit: 'pt', format: 'a4' })
    const W = doc.internal.pageSize.getWidth()
    const M = 40
    let y = M

    doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(17, 24, 39)
    doc.text(opts.title, M, y + 8); y += 26
    if (opts.subtitle) { doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(100, 110, 125); doc.text(opts.subtitle, M, y); y += 18 }

    const ensure = (h: number) => { if (y + h > doc.internal.pageSize.getHeight() - M) { doc.addPage(); y = M } }

    for (const s of opts.sections) {
      if (s.title) {
        ensure(30); y += 8
        doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(17, 24, 39)
        doc.text(s.title, M, y); y += 8
      }
      if (s.kv?.length) {
        autoTable(doc, {
          startY: y + 4, margin: { left: M, right: M }, theme: 'plain',
          body: chunkPairs(s.kv), styles: { fontSize: 9, cellPadding: 4 },
          columnStyles: { 0: { textColor: [100, 110, 125] }, 1: { fontStyle: 'bold', halign: 'right' }, 2: { textColor: [100, 110, 125] }, 3: { fontStyle: 'bold', halign: 'right' } },
        })
        y = (doc as any).lastAutoTable.finalY + 6
      }
      if (s.columns && s.rows) {
        autoTable(doc, {
          startY: y + 4, margin: { left: M, right: M },
          head: [s.columns.map(c => c.label)],
          body: s.rows.length ? s.rows.map(r => s.columns!.map(c => String(cellValue({ ...c, type: 'text' }, r)))) : [[{ content: 'No data', colSpan: s.columns.length, styles: { halign: 'center', textColor: [130, 130, 130] } }]],
          styles: { fontSize: 8.5, cellPadding: 4 },
          headStyles: { fillColor: [79, 70, 229], textColor: 255 },
          alternateRowStyles: { fillColor: [246, 247, 249] },
          columnStyles: Object.fromEntries(s.columns.map((c, i) => [i, { halign: c.type === 'number' ? 'right' : 'left' }])),
        })
        y = (doc as any).lastAutoTable.finalY + 6
      }
      if (s.lines?.length) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(40, 46, 58)
        for (const line of s.lines) {
          const wrapped = doc.splitTextToSize(`•  ${line}`, W - M * 2)
          ensure(wrapped.length * 13 + 4)
          y += 12; doc.text(wrapped, M, y); y += (wrapped.length - 1) * 12
        }
        y += 6
      }
    }

    const pages = doc.getNumberOfPages()
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i); doc.setFontSize(8); doc.setTextColor(150, 150, 150)
      doc.text(`Ledger · page ${i} of ${pages}`, W - M, doc.internal.pageSize.getHeight() - 20, { align: 'right' })
    }
    doc.save(opts.filename.endsWith('.pdf') ? opts.filename : `${opts.filename}.pdf`)
  }

  return { downloadCsv, downloadXlsx, downloadPdf }
}

function chunkPairs(kv: [string, string][]): string[][] {
  const rows: string[][] = []
  for (let i = 0; i < kv.length; i += 2) rows.push([kv[i]![0], kv[i]![1], kv[i + 1]?.[0] ?? '', kv[i + 1]?.[1] ?? ''])
  return rows
}
