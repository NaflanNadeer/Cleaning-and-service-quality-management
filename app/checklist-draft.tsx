import { useRef, useState } from 'react'
import { translate, type Locale } from '../lib/locale'

const instructions = {
  Office: [
    ['Empty waste bins and replace liners.', 'أفرغ سلال النفايات واستبدل الأكياس.'],
    ['Wipe agreed desk surfaces and shared touchpoints.', 'امسح أسطح المكاتب المتفق عليها ونقاط اللمس المشتركة.'],
    ['Vacuum or mop according to the floor finish.', 'اكنس بالمكنسة أو امسح وفقًا لنوع الأرضية.'],
  ],
  Washroom: [
    ['Clean basins, fixtures, and mirrors.', 'نظّف الأحواض والتجهيزات والمرايا.'],
    ['Disinfect toilets and frequently touched surfaces using the approved procedure.', 'عقّم المراحيض والأسطح كثيرة اللمس وفق الإجراء المعتمد.'],
    ['Replenish soap, tissue, and hand-drying supplies.', 'أعد تعبئة الصابون والمناديل ومستلزمات تجفيف اليدين.'],
  ],
  'Common area': [
    ['Remove litter and empty waste points.', 'أزل المخلفات وأفرغ نقاط تجميع النفايات.'],
    ['Wipe shared doors, handles, and handrails.', 'امسح الأبواب والمقابض والدرابزين المشترك.'],
    ['Clean walking surfaces and remove trip hazards.', 'نظّف ممرات المشاة وأزل مسببات التعثر.'],
  ],
}
type Area = keyof typeof instructions

export default function ChecklistDraft({ locale, label }: { locale: Locale; label: string }) {
  const t = (value: string) => translate(locale, value)
  const items = useRef<HTMLTextAreaElement>(null)
  const [area, setArea] = useState<Area>('Office')
  const [photos, setPhotos] = useState(false)
  return <>
    <fieldset className="form">
      <legend>{t('Checklist draft')}</legend>
      <label>{t('Cleaning area')}<select value={area} onChange={event => setArea(event.target.value as Area)}>
        {Object.keys(instructions).map(option => <option key={option} value={option}>{t(option)}</option>)}
      </select></label>
      <label className="check-label"><input type="checkbox" checked={photos} onChange={event => setPhotos(event.target.checked)} />{t('Require before and after photos')}</label>
      <button type="button" className="button secondary" onClick={() => {
        const target = items.current
        if (!target || (target.value.trim() && !window.confirm(t('Replace the current checklist items?')))) return
        const lines = instructions[area].map(item => item[locale === 'ar' ? 1 : 0])
        if (photos) {
          lines.unshift('before | ' + t('Before cleaning photo'))
          lines.push('after | ' + t('After cleaning photo'))
        }
        target.value = lines.join('\n')
        target.focus()
      }}>{t('Fill editable draft')}</button>
    </fieldset>
    <label>{label}
      <small>{t('One item per line. For typed fields use text | label, number | label, choice | label | option A | option B, or before | label and after | label for required photos. Use when | 1 | Yes | text | Notes to show a field only when item 1 is answered Yes.')}</small>
      <textarea ref={items} name="items" required maxLength={4000} />
    </label>
  </>
}
