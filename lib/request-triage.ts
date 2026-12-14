export const requestCategories = ['Safety concern', 'Service quality', 'Missed service', 'Supplies', 'Other'] as const

const rules: [typeof requestCategories[number], RegExp][] = [
  ['Safety concern', /\b(?:spill|slip hazard|broken glass|flood(?:ing)?|hazard|unsafe)\b|انسكاب|زجاج مكسور|خطر|فيضان/iu],
  ['Missed service', /\b(?:missed|no.?show|did not arrive|didn't arrive|not cleaned)\b|لم يحضر|لم يتم التنظيف|زيارة فائتة/iu],
  ['Supplies', /\b(?:soap|tissue|toilet paper|refill|supplies)\b|صابون|مناديل|إعادة تعبئة|مستلزمات/iu],
  ['Service quality', /\b(?:dirty|dust|stain|odor|odour|quality|smell)\b|متسخ|غبار|بقع|رائحة|جودة/iu],
]

export function suggestRequestTriage(title: string, details: string) {
  const text = title + ' ' + details
  const category = rules.find(([, matches]) => matches.test(text))?.[0] ?? 'Other'
  const urgent = category === 'Safety concern' || /\b(?:urgent|immediately|emergency)\b|عاجل|فورًا|حالة طارئة/iu.test(text)
  return { category, priority: urgent ? 'Urgent' : 'Normal' }
}
