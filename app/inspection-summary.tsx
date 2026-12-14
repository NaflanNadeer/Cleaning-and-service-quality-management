import type { Entry } from '../lib/catalog'
import { failedInspectionCriteria } from '../lib/quality-analysis'
import { translate, type Locale } from '../lib/locale'

export default function InspectionSummary({ inspection, corrections, openRecord, locale }: {
  inspection: Entry; corrections: Entry[]; openRecord: (record: Entry) => void; locale: Locale
}) {
  const t = (text: string) => translate(locale, text)
  const failed = failedInspectionCriteria(inspection)
  const percent = new Intl.NumberFormat(locale === 'ar' ? 'ar-QA' : 'en-GB', { style: 'percent' })
  const score = Number(inspection.data.score)
  return <section className="action-form" aria-label={t('Inspection findings')}>
    <h3>{t('Inspection findings')}</h3>
    <p>{t(inspection.status)} · {t('Score')} {Number.isFinite(score) ? percent.format(score / 100) : '—'} · {t('Passing score')} {percent.format(Number(inspection.data.threshold ?? 85) / 100)}</p>
    {inspection.data.critical === 'Yes' && <p><strong>{t('A critical criterion failed.')}</strong></p>}
    {failed ? failed.length ? <ul>{failed.map((item, index) => <li key={index} dir="auto">{item.title}{item.level === 'critical' && <> · {t('Critical')}</>}</li>)}</ul>
      : <p>{t('All recorded criteria passed.')}</p> : <p>{t('This inspection has no individual criterion results.')}</p>}
    {!!corrections.length && <div className="heading-actions">
      {corrections.map(correction => <button className="button secondary" type="button" key={correction.id} onClick={() => openRecord(correction)}>
        {correction.title} · {t(correction.status)}
      </button>)}
    </div>}
  </section>
}
