'use client'

import { useState } from 'react'
import { checklistAnswers, checklistVisibility, isChecklistCheckbox, type ChecklistAnswer, type checklistFields } from '../lib/checklists'

export default function ChecklistInputs({ fields, evidence, translate = value => value }: {
  fields: ReturnType<typeof checklistFields>
  evidence?: { before: boolean; after: boolean }
  translate?: (text: string) => string
}) {
  const [answers, setAnswers] = useState<ChecklistAnswer[]>([])
  const visibility = checklistVisibility(fields, answers)
  return <div className="form" onChange={event => {
    const form = event.currentTarget.closest('form')
    if (form) setAnswers(checklistAnswers(fields, new FormData(form)))
  }}>{fields.map((field, index) => {
    if (!visibility[index]) return null
    const name = 'answer-' + index
    if (isChecklistCheckbox(field.type)) {
      const photoMissing = evidence && (field.type === 'before' || field.type === 'after') && !evidence[field.type]
      return <label className="check-label" key={name}><input name={name} type="checkbox" required disabled={photoMissing} />{field.title}{photoMissing ? ' · ' + translate(field.type === 'before' ? 'Upload before photo first' : 'Upload after photo first') : ''}</label>
    }
    return <label key={name}>{field.title}{field.type === 'choice' ? <select name={name} required defaultValue=""><option value="">{translate('Choose an option')}</option>{field.options.map(option => <option key={option} value={option}>{translate(option)}</option>)}</select> :
      <input name={name} type={field.type === 'number' ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined} required maxLength={300} />}</label>
  })}</div>
}
