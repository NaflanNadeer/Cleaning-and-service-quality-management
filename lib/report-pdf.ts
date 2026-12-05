import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import PDFDocument from 'pdfkit'
import type { Entry } from './catalog'

const font = () => readFile(join(/* webpackIgnore: true */ process.cwd(), 'assets/fonts/DejaVuSans.ttf'))
export async function serviceReportPdf(report: Entry, company: string, language: 'en' | 'ar') {
  const latinArabicFont = await font()
  const arabic = language === 'ar'
  const labels = arabic
    ? { title: 'تقرير أداء الخدمة', location: 'موقع الخدمة', from: 'بداية الفترة', to: 'نهاية الفترة', scheduled: 'الأعمال المجدولة', completed: 'الأعمال المكتملة', inspections: 'عمليات التفتيش', average: 'متوسط الجودة', footer: 'تقرير منشور من سايت أوبس' }
    : { title: 'Service performance report', location: 'Service location', from: 'Period starts', to: 'Period ends', scheduled: 'Work scheduled', completed: 'Work completed', inspections: 'Inspections', average: 'Average quality', footer: 'Published through SiteOps by Saqrih' }
  const number = new Intl.NumberFormat(arabic ? 'ar-QA' : 'en-QA')
  const date = new Intl.DateTimeFormat(arabic ? 'ar-QA' : 'en-GB', { timeZone: 'Asia/Qatar', dateStyle: 'medium' })
  const document = new PDFDocument({ size: 'A4', margin: 42, info: { Title: labels.title, Author: company } })
  const chunks: Buffer[] = []
  const output = new Promise<Buffer>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(chunk))
    document.once('end', () => resolve(Buffer.concat(chunks)))
    document.once('error', reject)
  })
  const { width } = document.page
  const align = arabic ? 'right' : 'left'
  document.rect(0, 0, width, 130).fill('#123526')
  document.font(latinArabicFont).fontSize(12).fillColor('#d3f567').text('SITEOPS', 42, 29, { width: width - 84, align, lineBreak: false })
  document.fontSize(26).fillColor('#ffffff').text(labels.title, 42, 54, { width: width - 84, align, lineBreak: false })
  document.fontSize(10).text(company, 42, 99, { width: width - 84, align, lineBreak: false, ellipsis: true })
  document.fontSize(10).fillColor('#4b6559').text(labels.location, 42, 157, { width: width - 84, align })
  document.fontSize(17).fillColor('#123526').text(report.data.location, 42, 180, { width: width - 84, height: 58, align, ellipsis: true })
  const metrics = [
    [labels.from, date.format(new Date(report.data.start))],
    [labels.to, date.format(new Date(report.data.end))],
    [labels.scheduled, number.format(Number(report.data.scheduled))],
    [labels.completed, number.format(Number(report.data.completed))],
    [labels.inspections, number.format(Number(report.data.inspections))],
    [labels.average, report.data.average === '—' ? '—' : number.format(Number(report.data.average.replace('%', ''))) + '%'],
  ]
  const boxWidth = (width - 98) / 2
  for (const [index, [label, value]] of metrics.entries()) {
    const column = arabic ? 1 - index % 2 : index % 2
    const x = 42 + column * (boxWidth + 14)
    const y = 253 + Math.floor(index / 2) * 72
    document.roundedRect(x, y, boxWidth, 56, 7).fill('#edf4f0')
    document.fillColor('#4b6559').fontSize(10).text(label, x + 12, y + 8, { width: boxWidth - 24, align, lineBreak: false })
    document.fillColor('#123526').fontSize(14).text(value, x + 12, y + 28, { width: boxWidth - 24, align, lineBreak: false })
  }
  document.fillColor('#4b6559').fontSize(9).text(labels.footer, 42, 493, { width: width - 84, align })
  document.end()
  return output
}
