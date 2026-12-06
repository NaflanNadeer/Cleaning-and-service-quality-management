import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import PDFDocument from 'pdfkit'
import type { Entry } from './catalog'

const font = () => readFile(join(/* webpackIgnore: true */ process.cwd(), 'assets/fonts/DejaVuSans.ttf'))
export async function serviceReportPdf(report: Entry, company: string, language: 'en' | 'ar') {
  const latinArabicFont = await font()
  const arabic = language === 'ar'
  const labels = arabic
    ? { title: 'تقرير أداء الخدمة', location: 'موقع الخدمة', from: 'بداية الفترة', to: 'نهاية الفترة', scheduled: 'الأعمال المجدولة', completed: 'الأعمال المكتملة', inspections: 'عمليات التفتيش', average: 'متوسط الجودة', slaMet: 'المواعيد الملتزم بها', slaMissed: 'المواعيد الفائتة', slaExceptions: 'الاستثناءات المعتمدة', slaPending: 'المواعيد قيد الانتظار', footer: 'تقرير منشور من سايت أوبس' }
    : { title: 'Service performance report', location: 'Service location', from: 'Period starts', to: 'Period ends', scheduled: 'Work scheduled', completed: 'Work completed', inspections: 'Inspections', average: 'Average quality', slaMet: 'SLA deadlines met', slaMissed: 'SLA deadlines missed', slaExceptions: 'Approved SLA exceptions', slaPending: 'SLA deadlines pending', footer: 'Published through SiteOps by Saqrih' }
  const number = new Intl.NumberFormat('en-QA')
  const date = arabic ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' })
    : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', dateStyle: 'medium' })
  const document = new PDFDocument({ size: 'A4', margin: 42, info: { Title: labels.title, Author: company } })
  const chunks: Buffer[] = []
  const output = new Promise<Buffer>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(chunk))
    document.once('end', () => resolve(Buffer.concat(chunks)))
    document.once('error', reject)
  })
  const { width } = document.page
  const align = arabic ? 'right' : 'left'
  function text(value: string, x: number, y: number, lineWidth: number) {
    if (!arabic || !/\p{Script=Arabic}/u.test(value)) {
      document.text(value, x, y, { width: lineWidth, align, lineBreak: false, ellipsis: true })
      return
    }
    // Shape each Arabic word with the embedded font, then lay words out in reading order.
    const space = document.widthOfString(' ')
    let right = x + lineWidth
    for (const word of value.trim().split(/\s+/)) {
      const wordWidth = document.widthOfString(word)
      if (right - wordWidth < x) break
      document.text(word, right - wordWidth, y, { lineBreak: false })
      right -= wordWidth + space
    }
  }
  document.rect(0, 0, width, 130).fill('#123526')
  document.font(latinArabicFont).fontSize(12).fillColor('#d3f567')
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
    [labels.average, report.data.average === '—' ? '—' : number.format(Number(report.data.average.replace('%', ''))) + '%'],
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
  document.end()
  return output
}
