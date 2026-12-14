import { useState } from 'react'
import { suggestRequestTriage } from '../lib/request-triage'

export default function RequestTriage({ translate: t }: { translate: (value: string) => string }) {
  const [message, setMessage] = useState('')
  return <div className="heading-actions">
    <button className="button secondary" type="button" onClick={event => {
      const form = event.currentTarget.form
      if (!form) return
      const values = new FormData(form)
      const title = String(values.get('title') ?? '').trim()
      const details = String(values.get('details') ?? '').trim()
      if (!title && !details) {
        setMessage('Enter a request title or description to suggest triage.')
        return
      }
      const suggestion = suggestRequestTriage(title, details)
      const category = form.elements.namedItem('category')
      const priority = form.elements.namedItem('priority')
      if (!(category instanceof HTMLSelectElement) || !(priority instanceof HTMLSelectElement)) return
      category.value = suggestion.category
      priority.value = suggestion.priority
      setMessage('Review the suggested category and priority before submitting.')
    }}>{t('Suggest category and priority')}</button>
    {message && <small role="status">{t(message)}</small>}
  </div>
}
