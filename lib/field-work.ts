import type { ChecklistAnswer } from './checklists'
export type FieldTask = {
  id: string
  title: string
  site: string
  date: string
  version: string
  items: string
  before: boolean
  after: boolean
}
export type FieldDownload = { account: string; expires: number; tasks: FieldTask[] }
export type FieldDraft = {
  title?: string
  conflict?: string
  operation: string
  id: string
  version: string
  answers: ChecklistAnswer[]
  photos: Partial<Record<'before' | 'after', { type: string; base64: string }>>
}
export type FieldData = FieldDownload & { drafts: FieldDraft[] }

export function fieldForm(account: string, draft: FieldDraft, review = false) {
  const form = new FormData()
  form.set('action', review ? 'field-request-review' : 'field-submit')
  form.set('account', account)
  form.set('operation', draft.operation)
  form.set('id', draft.id)
  form.set('version', draft.version)
  form.set('answers', JSON.stringify(draft.answers))
  for (const phase of ['before', 'after'] as const) {
    const photo = draft.photos[phase]
    if (!photo) continue
    form.set(phase, new Blob([Uint8Array.from(atob(photo.base64), character => character.charCodeAt(0))], { type: photo.type }), phase + '.jpg')
  }
  return form
}
