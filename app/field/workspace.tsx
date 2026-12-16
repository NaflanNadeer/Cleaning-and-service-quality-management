'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, CloudUpload, Download, LockKeyhole, RefreshCw } from 'lucide-react'
import ChecklistInputs from '../checklist-inputs'
import { checklistAnswers, checklistFields } from '../../lib/checklists'
import { createVault, deleteVault, hasVault, saveVault, unlockVault, type FieldVault } from '../../lib/field-vault'
import { fieldLanguages, isFieldLocale, translateField, type FieldLocale } from '../../lib/field-locale'
import { fieldForm, type FieldDownload, type FieldDraft, type FieldTask } from '../../lib/field-work'

const endpoint = '/api/siteops'
class FieldRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
async function apiResponse(response: Response) {
  const body = await response.json()
  if (!response.ok) throw new FieldRequestError(body.error || 'The request did not succeed.', response.status)
  return body
}
async function download(): Promise<FieldDownload> {
  return apiResponse(await fetch(endpoint + '?field', { cache: 'no-store' }))
}
async function encodePhoto(file: File, compress: boolean) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 20_000_000) {
    throw new Error('Choose a JPEG or PNG photo up to 20 MB.')
  }
  let photo: Blob = file
  if (compress) {
    const bitmap = await createImageBitmap(file).catch(() => { throw new Error('This device could not open the photo.') })
    try {
      const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('This device could not resize the photo.')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const resized = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.78))
      if (!resized || resized.size > 2_000_000) throw new Error('Choose a smaller photo.')
      photo = resized
    } finally {
      bitmap.close()
    }
  }
  const bytes = new Uint8Array(await photo.arrayBuffer())
  let binary = ''
  for (let position = 0; position < bytes.length; position += 8192) binary += String.fromCharCode(...bytes.subarray(position, position + 8192))
  return { type: photo.type, base64: btoa(binary) }
}

export default function FieldWorkspace() {
  const [locale, setLocale] = useState<FieldLocale>('en')
  const t = (value: string, values?: Record<string, string>) => translateField(locale, value, values)
  const formatCount = (count: number) => new Intl.NumberFormat(locale).format(count)
  useEffect(() => {
    const savedLocale = localStorage.getItem('siteops-field-locale') ?? localStorage.getItem('siteops-locale')
    if (isFieldLocale(savedLocale)) setLocale(savedLocale)
  }, [])
  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = locale === 'ar' || locale === 'ur' ? 'rtl' : 'ltr'
  }, [locale])
  const [saved, setSaved] = useState<boolean>()
  const [vault, setVault] = useState<FieldVault>()
  const [task, setTask] = useState<FieldTask>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [syncedCount, setSyncedCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    void hasVault().then(setSaved).catch(() => setError('Offline storage is unavailable in this browser.'))
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Offline work is unavailable.')
    } finally { setBusy(false) }
  }
  function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const passphrase = String(new FormData(form).get('passphrase') ?? '')
    form.reset()
    void run(async () => {
      const opened = saved ? await unlockVault(passphrase) : await createVault({ ...await download(), drafts: [] }, passphrase)
      setVault(opened)
      setSaved(true)
      if (!saved) setNotice('Assignments downloaded and encrypted on this browser.')
    })
  }
  function saveDraft(event: FormEvent<HTMLFormElement>, order: FieldTask, unlocked: FieldVault) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      if (Date.now() > unlocked.data.expires) throw new Error('Refresh your assignments before recording more work.')
      if (unlocked.data.drafts.length >= 8) throw new Error('Sync existing submissions before saving more.')
      const draft: FieldDraft = {
        title: order.title, operation: crypto.randomUUID(), id: order.id, version: order.version, photos: {},
        answers: checklistAnswers(checklistFields(order.items), form),
      }
      const phases = ['before', 'after'] as const
      const photos = phases.map(phase => ({ phase, file: form.get(phase) })).filter(
        (photo): photo is { phase: typeof phases[number]; file: File } => photo.file instanceof File && photo.file.size > 0,
      )
      const compress = photos.some(({ file }) => file.size > 3_000_000) ||
        photos.reduce((size, { file }) => size + file.size, 0) > 4_000_000
      for (const { phase, file } of photos) draft.photos[phase] = await encodePhoto(file, compress)
      checklistFields(order.items).forEach((field, index) => {
        if (draft.answers[index] !== null && (field.type === 'before' || field.type === 'after') && !order[field.type] && !draft.photos[field.type]) {
          throw new Error('Attach the required ' + field.type + ' photo.')
        }
      })
      setVault(await saveVault({ ...unlocked, data: { ...unlocked.data, drafts: [...unlocked.data.drafts, draft] } }))
      setTask(undefined)
      setNotice('Completion saved on this browser. Sync it when connected.')
    })
  }
  function sync(unlocked: FieldVault) {
    void run(async () => {
      let current = unlocked
      const fresh = await download()
      if (fresh.account !== unlocked.data.account) throw new Error('Sign in with the employee account that downloaded these assignments.')
      let sent = 0
      for (const draft of unlocked.data.drafts) {
        if (draft.conflict) continue
        let conflict: string | undefined
        try {
          await apiResponse(await fetch(endpoint, { method: 'POST', body: fieldForm(current.data.account, draft) }))
        } catch (failure) {
          if (!(failure instanceof FieldRequestError) || ![404, 409].includes(failure.status)) throw failure
          conflict = failure.message
        }
        const drafts = current.data.drafts.filter(item => item.operation !== draft.operation)
        if (conflict) drafts.push({ ...draft, title: draft.title ?? current.data.tasks.find(item => item.id === draft.id)?.title, conflict })
        else sent++
        current = await saveVault({ ...current, data: { ...current.data, drafts, tasks: conflict ? current.data.tasks : current.data.tasks.filter(item => item.id !== draft.id) } })
        setVault(current)
      }
      const refreshed = await download()
      if (refreshed.account !== current.data.account) throw new Error('Your employee session changed.')
      setVault(await saveVault({ ...current, data: { ...refreshed, drafts: current.data.drafts } }))
      setTask(undefined)
      setNotice(sent ? '{count} completion(s) synced.' : 'Assignments refreshed.')
      setSyncedCount(sent)
    })
  }
  function requestReview(unlocked: FieldVault, draft: FieldDraft) {
    void run(async () => {
      await apiResponse(await fetch(endpoint, { method: 'POST', body: fieldForm(unlocked.data.account, draft, true) }))
      setVault(await saveVault({ ...unlocked, data: { ...unlocked.data, drafts: unlocked.data.drafts.filter(item => item.operation !== draft.operation) } }))
      setNotice('Supplemental evidence sent for supervisor review.')
    })
  }
  function discardDraft(unlocked: FieldVault, draft: FieldDraft) {
    if (!window.confirm(t('Discard this unsynced completion?'))) return
    void run(async () => {
      setVault(await saveVault({ ...unlocked, data: { ...unlocked.data, drafts: unlocked.data.drafts.filter(item => item.operation !== draft.operation) } }))
    })
  }
  const pending = vault?.data.drafts.filter(draft => !draft.conflict).length ?? 0
  return <main className="main field-main">
    <div className="page-heading">
      <div><div className="eyebrow"><i /> {t('SITEOPS FIELD WORK')}</div><h1>{t('Offline assignments')}</h1><p>{t(online ? 'Connected' : 'Offline')} · {t('On-device storage')}</p></div>
      <div className="heading-actions">
        <label>{t('Language')} <select value={locale} onChange={event => {
          const next = event.target.value
          if (!isFieldLocale(next)) return
          localStorage.setItem('siteops-field-locale', next)
          setLocale(next)
        }}>{Object.entries(fieldLanguages).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}</select></label>
        <a href="/" className="button secondary"><ArrowLeft size={16} /> {t('Workspace')}</a>
      </div>
    </div>
    {notice && <div className="notice" role="status">{t(notice, { count: formatCount(syncedCount) })}</div>}
    {error && <div className="alert" role="alert">{t(error)}</div>}
    {!vault && <section className="panel operator-form">
      <h2>{t(saved ? 'Unlock assignments' : 'Download assignments')}</h2>
      <p>{t(saved ? 'Enter the passphrase you set on this browser.' : 'Sign in as an employee and choose a separate passphrase. Assignments can be used offline for 48 hours.')}</p>
      {saved !== undefined && <form className="form" onSubmit={enter}><label>{t('Offline passphrase')}<input name="passphrase" type="password" autoComplete={saved ? 'current-password' : 'new-password'} minLength={12} maxLength={128} required /></label>
      <button className="button primary" disabled={busy || (!saved && !online)}>{saved ? <LockKeyhole size={16} /> : <Download size={16} />}{t(saved ? 'Unlock' : 'Download and encrypt')}</button></form>}
    </section>}
    {vault && <section className="panel operator-form">
      <div className="panel-heading"><div><h2>{t('Field assignments')}</h2><p>{t('{count} pending submission(s)', { count: formatCount(pending) })}</p></div><div className="heading-actions"><button className="button secondary" disabled={busy} onClick={() => { setVault(undefined); setTask(undefined) }}><LockKeyhole size={16} />{t('Lock')}</button><button className="button primary" disabled={!online || busy} onClick={() => sync(vault)}>{pending ? <CloudUpload size={16} /> : <RefreshCw size={16} />}{t(pending ? 'Sync submissions' : 'Refresh assignments')}</button></div></div>
      {Date.now() > vault.data.expires ? <p>{t('Assignment access expired. Connect and refresh to open the current list. Pending submissions can still sync.')}</p>
      : !vault.data.tasks.length ? <p>{t('No assignments in this download.')}</p>
      : <div className="field-tasks">{vault.data.tasks.map(order => {
        const draft = vault.data.drafts.find(item => item.id === order.id && !item.conflict)
        return <div className="field-task" key={order.id}><div><strong dir="auto">{order.title}</strong><p><bdi>{order.site}</bdi> · {order.date}</p></div>
          {draft ? <div className="heading-actions"><span className="badge amber">{t('Pending sync')}</span><button className="button secondary" disabled={busy} onClick={() => discardDraft(vault, draft)}>{t('Discard')}</button></div> : <button className="button secondary" disabled={busy} onClick={() => { setError(''); setTask(order) }}>{t('Open checklist')}</button>}</div>
      })}</div>}
    </section>}
    {vault?.data.drafts.some(draft => draft.conflict) && <section className="panel operator-form">
      <h2>{t('Submissions needing review')}</h2>
      <p>{t('These submissions are still encrypted on this browser. If the assignment is listed above, open its current checklist to record a new completion.')}</p>
      <div className="field-tasks">{vault.data.drafts.filter(draft => draft.conflict).map(draft =>
        <div className="field-task" key={draft.operation}>
          <div><strong dir="auto">{draft.title ?? t('Work order')}</strong><p>{t(draft.conflict ?? '')}</p></div>
          <div className="heading-actions">
            {draft.conflict === 'This work order already has a completion.' && <button className="button primary" disabled={busy || !online} onClick={() => requestReview(vault, draft)}>{t('Send for supervisor review')}</button>}
            <button className="button secondary" disabled={busy} onClick={() => discardDraft(vault, draft)}>{t('Discard conflicting submission')}</button>
          </div>
        </div>
      )}</div>
    </section>}
    {task && vault && <section className="panel operator-form"><h2 dir="auto">{task.title}</h2><form key={task.id} className="form" onSubmit={event => saveDraft(event, task, vault)}>
      <ChecklistInputs fields={checklistFields(task.items)} translate={t} />
      <p>{t('Larger JPEG and PNG photos are resized on this device before syncing.')}</p>
      <label>{t('Before photo')}<input name="before" type="file" accept="image/jpeg,image/png" /></label><label>{t('After photo')}<input name="after" type="file" accept="image/jpeg,image/png" /></label>
      <button className="button primary" disabled={busy}>{t('Save completion')}</button></form></section>}
    {saved && <button className="button secondary" disabled={busy} onClick={() => {
      if (!window.confirm(t('Remove the encrypted assignments and any unsynced work from this browser?'))) return
      void run(async () => { await deleteVault(); setSaved(false); setVault(undefined); setTask(undefined) })
    }}>{t('Remove field download')}</button>}
  </main>
}
