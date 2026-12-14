import type { InsightMode } from './insight-modes'

const topics: [InsightMode, RegExp][] = [
  ['staffing', /\b(?:staffing|roster|coverage|shift)s?\b|مناوبات|مناوبة|تغطية/iu],
  ['customer-feedback', /\b(?:feedback|ratings?|satisfaction)\b|تقييم|رضا|ملاحظات العملاء/iu],
  ['supply-forecast', /\b(?:forecast|estimate|next month)\b.*\b(?:stock|supplies|inventory|usage)\b|\b(?:stock|supplies|inventory)\b.*\bforecast\b|توقعات المستلزمات/iu],
  ['supplies', /\b(?:supplies|stock|inventory|reorder)\b|مخزون|مستلزمات/iu],
  ['trends', /\b(?:inspection|quality|failure|recurring)s?\b|تفتيش|جودة|متكرر/iu],
  ['report-draft', /\b(?:completion|completed|performance|summary)\b|إنجاز|مكتملة|ملخص الأداء/iu],
  ['attention', /\b(?:attention|overdue|urgent|priority)\b|متأخر|عاجل|أولوية/iu],
]

export function operationsQuestionMode(question: string) {
  return topics.find(([, pattern]) => pattern.test(question))?.[0]
}
