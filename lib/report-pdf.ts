import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import PDFDocument from 'pdfkit'
import type { Entry } from './catalog'
import { translate, type Locale } from './locale'

const font = () => readFile(join(/* webpackIgnore: true */ process.cwd(), 'assets/fonts/DejaVuSans.ttf'))
type ReportLanguage = Locale | 'bilingual'

export async function serviceReportPdf(report: Entry, company: string, language: ReportLanguage) {
  const typeface = await font()
  const document = new PDFDocument({ size: 'A4', margin: 42, info: {
    Title: language === 'ar' ? 'تقرير أداء الخدمة' : 'Service performance report', Author: company,
  } })
  const output = pdfBuffer(document)
  drawServiceReport(document, typeface, report, company, language === 'ar')
  if (language === 'bilingual') {
    document.addPage()
    drawServiceReport(document, typeface, report, company, true)
  }
  document.end()
  return output
}

function drawServiceReport(document: PDFKit.PDFDocument, typeface: Buffer, report: Entry, company: string, arabic: boolean) {
  const labels = arabic
    ? { title: 'تقرير أداء الخدمة', location: 'موقع الخدمة', from: 'بداية الفترة', to: 'نهاية الفترة', scheduled: 'الأعمال المجدولة', completed: 'الأعمال المكتملة', inspections: 'عمليات التفتيش', average: 'متوسط الجودة', slaMet: 'المواعيد الملتزم بها', slaMissed: 'المواعيد الفائتة', slaExceptions: 'الاستثناءات المعتمدة', slaPending: 'المواعيد قيد الانتظار', footer: 'تقرير منشور من سايت أوبس' }
    : { title: 'Service performance report', location: 'Service location', from: 'Period starts', to: 'Period ends', scheduled: 'Work scheduled', completed: 'Work completed', inspections: 'Inspections', average: 'Average quality', slaMet: 'SLA deadlines met', slaMissed: 'SLA deadlines missed', slaExceptions: 'Approved SLA exceptions', slaPending: 'SLA deadlines pending', footer: 'Published through SiteOps by Saqrih' }
  const locale = arabic ? 'ar-QA' : 'en-QA'
  const number = new Intl.NumberFormat(locale)
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 })
  const date = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Qatar', dateStyle: 'medium' })
  const { width } = document.page
  const text = (value: string, x: number, y: number, lineWidth: number) =>
    drawPdfLine(document, value, x, y, lineWidth, arabic)
  document.rect(0, 0, width, 130).fill('#123526')
  document.font(typeface).fontSize(12).fillColor('#d3f567')
  text('SITEOPS', 42, 29, width - 84)
  document.fontSize(26).fillColor('#ffffff')
  text(labels.title, 42, 54, width - 84)
  document.fontSize(10)
  text(company, 42, 99, width - 84)
  document.fillColor('#4b6559')
  text(labels.location, 42, 157, width - 84)
  document.fontSize(17).fillColor('#123526')
  text(report.data.location, 42, 180, width - 84)
  const metrics = [
    [labels.from, date.format(new Date(report.data.start))],
    [labels.to, date.format(new Date(report.data.end))],
    [labels.scheduled, number.format(Number(report.data.scheduled))],
    [labels.completed, number.format(Number(report.data.completed))],
    [labels.inspections, number.format(Number(report.data.inspections))],
    [labels.average, report.data.average === '—' ? '—' : percent.format(Number(report.data.average.replace('%', '')) / 100)],
  ]
  if (report.data.slaMet !== undefined) {
    for (const key of ['slaMet', 'slaMissed', 'slaExceptions', 'slaPending'] as const) metrics.push([labels[key], number.format(Number(report.data[key]))])
  }
  const boxWidth = (width - 98) / 2
  for (const [index, [label, value]] of metrics.entries()) {
    const column = arabic ? 1 - index % 2 : index % 2
    const x = 42 + column * (boxWidth + 14)
    const y = 253 + Math.floor(index / 2) * 72
    document.roundedRect(x, y, boxWidth, 56, 7).fill('#edf4f0')
    document.fillColor('#4b6559').fontSize(10)
    text(label, x + 12, y + 8, boxWidth - 24)
    document.fillColor('#123526').fontSize(14)
    text(value, x + 12, y + 28, boxWidth - 24)
  }
  document.fillColor('#4b6559').fontSize(9)
  text(labels.footer, 42, 277 + Math.ceil(metrics.length / 2) * 72, width - 84)
}

function pdfBuffer(document: PDFKit.PDFDocument) {
  const chunks: Buffer[] = []
  return new Promise<Buffer>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(chunk))
    document.once('end', () => resolve(Buffer.concat(chunks)))
    document.once('error', reject)
  })
}

function drawPdfLine(document: PDFKit.PDFDocument, value: string, x: number, y: number, width: number, rtl: boolean) {
  const normalized = value.replace(/[\u061c\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim()
  let text = normalized
  if (!text) return
  if (document.widthOfString(text) > width) {
    const characters = [...new Intl.Segmenter().segment(text)]
    let count = characters.length
    do {
      count--
      text = normalized.slice(0, characters[count].index).trimEnd() + '…'
    } while (count > 0 && document.widthOfString(text) > width)
  }
  if (rtl && /[٠-٩]/u.test(text) && !/\p{Letter}/u.test(text)) {
    // Arabic-Indic digits form a left-to-right run. Fontkit otherwise reverses
    // an all-Arabic glyph run, including digits and date separators.
    let left = x + width - document.widthOfString(text)
    for (const glyph of text) {
      document.text(glyph, left, y, { lineBreak: false })
      left += document.widthOfString(glyph)
    }
    return
  }
  if (!rtl || !/\p{Script=Arabic}/u.test(text)) {
    const left = rtl ? x + width - document.widthOfString(text) : x
    document.text(text, left, y, { lineBreak: false })
    return
  }

  // Fontkit shapes Arabic text. Keep multiword Latin names and identifiers together
  // so their words retain left-to-right order within the right-to-left line.
  const runs = text.match(/[^ ]*\p{Script=Arabic}[^ ]*|[^ ]+(?: (?![^ ]*\p{Script=Arabic})[^ ]+)*/gu) ?? []
  const space = document.widthOfString(' ')
  let right = x + width
  for (const run of runs) {
    const runWidth = document.widthOfString(run)
    document.text(run, right - runWidth, y, { lineBreak: false })
    right -= runWidth + space
  }
}

function wrappedLines(document: PDFKit.PDFDocument, value: string, width: number) {
  const lines: string[] = []
  let line = ''
  for (const word of value.split(/\s+/)) {
    const candidate = line ? line + ' ' + word : word
    if (document.widthOfString(candidate) <= width) {
      line = candidate
      continue
    }
    if (line) lines.push(line)
    line = ''
    for (const character of word) {
      if (line && document.widthOfString(line + character) > width) {
        lines.push(line)
        line = ''
      }
      line += character
    }
  }
  if (line) lines.push(line)
  return lines
}

export async function operationalReportPdf(
  title: string, company: string, from: string, through: string, values: (string | number)[][], language: ReportLanguage,
) {
  const typeface = await font()
  const margin = 36
  const primary = language === 'bilingual' ? 'en' : language
  const document = new PDFDocument({ size: 'A4', layout: 'landscape', margin, info: { Title: translate(primary, title), Author: company } })
  const output = pdfBuffer(document)
  document.font(typeface)
  const pages = drawOperationalReport(document, margin, title, company, from, through, values, primary, 0)
  if (language === 'bilingual') {
    document.addPage()
    drawOperationalReport(document, margin, title, company, from, through, values, 'ar', pages)
  }
  document.end()
  return output
}

function drawOperationalReport(
  document: PDFKit.PDFDocument, margin: number, title: string, company: string, from: string,
  through: string, values: (string | number)[][], language: Locale, pageOffset: number,
) {
  const rtl = language === 'ar'
  const t = (value: string) => translate(language, value)
  const { width, height } = document.page
  const contentWidth = width - margin * 2
  const cellWidth = (contentWidth - 24) / 3
  let y = 0
  let page = pageOffset

  function heading() {
    page++
    document.rect(0, 0, width, 96).fill('#123526')
    document.fontSize(10).fillColor('#d3f567')
    drawPdfLine(document, 'SITEOPS', margin, 12, contentWidth, rtl)
    document.fontSize(20).fillColor('#fff')
    drawPdfLine(document, t(title), margin, 29, contentWidth, rtl)
    document.fontSize(10)
    drawPdfLine(document, company, margin, 57, contentWidth, rtl)
    drawPdfLine(document, from + ' – ' + through, margin, 73, contentWidth, rtl)
    drawPdfLine(document, String(page), margin, 12, contentWidth, !rtl)
    y = 112
  }
  function ensureSpace(needed: number) {
    if (y + needed <= height - margin) return
    document.addPage()
    heading()
  }

  heading()
  const [columns, ...rows] = values
  if (!rows.length) drawPdfLine(document, t('No records found'), margin, y, contentWidth, rtl)
  for (const [index, row] of rows.entries()) {
    ensureSpace(63)
    document.roundedRect(margin, y, contentWidth, 20, 4).fill('#edf4f0')
    document.fillColor('#123526').fontSize(10)
    drawPdfLine(document, String(index + 1), margin + 8, y + 4, contentWidth - 16, rtl)
    y += 27
    for (let offset = 0; offset < columns.length; offset += 3) {
      const labels = columns.slice(offset, offset + 3)
      document.fontSize(9)
      const cells = labels.map((_, column) => wrappedLines(document, String(row[offset + column] ?? '') || '—', cellWidth))
      const lineCount = Math.max(...cells.map(lines => lines.length))
      for (let line = 0; line < lineCount; line++) {
        const labelLine = line === 0 || y + 12 > height - margin
        ensureSpace(labelLine ? 26 : 12)
        labels.forEach((label, column) => {
          const x = margin + (rtl ? 2 - column : column) * (cellWidth + 12)
          if (labelLine) {
            document.fontSize(8).fillColor('#4b6559')
            drawPdfLine(document, t(String(label)), x, y, cellWidth, rtl)
          }
          document.fontSize(9).fillColor('#123526')
          drawPdfLine(document, cells[column][line] ?? '', x, y + (labelLine ? 12 : 0), cellWidth, rtl)
        })
        y += labelLine ? 24 : 12
      }
      y += 4
    }
    y += 5
  }
  return page
}
