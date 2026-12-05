'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, CloudUpload, Download, LockKeyhole, RefreshCw } from 'lucide-react'
import { checklistFields } from '../../lib/catalog'
import { createVault, deleteVault, hasVault, saveVault, unlockVault, type FieldVault } from '../../lib/field-vault'
import { fieldForm, type FieldDownload, type FieldDraft, type FieldTask } from '../../lib/field-work'

const endpoint = '/api/siteops'
async function apiResponse(response: Response) {
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'The request did not succeed.')
  return body
}
async function download(): Promise<FieldDownload> {
  return apiResponse(await fetch(endpoint + '?field', { cache: 'no-store' }))
}
async function encodePhoto(file: File) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 3_000_000) throw new Error('Choose a JPEG or PNG photo up to 3 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let position = 0; position < bytes.length; position += 8192) binary += String.fromCharCode(...bytes.subarray(position, position + 8192))
  return { type: file.type, base64: btoa(binary) }
}

export default function FieldWorkspace() {
  const [saved, setSaved] = useState<boolean>()
  const [vault, setVault] = useState<FieldVault>()
  const [task, setTask] = useState<FieldTask>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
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
        operation: crypto.randomUUID(), id: order.id, version: order.version, photos: {},
        answers: checklistFields(order.items).map((field, index) => {
          const value = form.get('answer-' + index)
          return ['check', 'before', 'after'].includes(field.type) ? value === 'on' : String(value ?? '')
        }),
      }
      let combined = 0
      for (const phase of ['before', 'after'] as const) {
        const file = form.get(phase)
        if (!(file instanceof File) || !file.size) continue
        combined += file.size
        if (combined > 4_000_000) throw new Error('The two photos must total no more than 4 MB.')
        draft.photos[phase] = await encodePhoto(file)
      }
      for (const field of checklistFields(order.items)) {
        if (field.type === 'before' || field.type === 'after') {
          if (!order[field.type] && !draft.photos[field.type]) throw new Error('Attach the required ' + field.type + ' photo.')
        }
      }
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
      for (const draft of current.data.drafts) {
        await apiResponse(await fetch(endpoint, { method: 'POST', body: fieldForm(current.data.account, draft) }))
        current = await saveVault({ ...current, data: { ...current.data, drafts: current.data.drafts.filter(item => item.operation !== draft.operation), tasks: current.data.tasks.filter(item => item.id !== draft.id) } })
        setVault(current)
        sent++
      }
      const refreshed = await download()
      if (refreshed.account !== current.data.account) throw new Error('Your employee session changed.')
      setVault(await saveVault({ ...current, data: { ...refreshed, drafts: [] } }))
      setTask(undefined)
      setNotice(sent ? sent + ' completion(s) synced.' : 'Assignments refreshed.')
    })
  }
  return <main className="main field-main">
    <div className="page-heading"><div><div className="eyebrow"><i /> SITEOPS FIELD WORK</div><h1>Offline assignments</h1><p>{online ? 'Connected' : 'Offline'} · On-device storage</p></div><a href="/" className="button secondary"><ArrowLeft size={16} /> Workspace</a></div>
    {notice && <div className="notice" role="status">{notice}</div>}
    {error && <div className="alert" role="alert">{error}</div>}
    {!vault && <section className="panel operator-form">
      <h2>{saved ? 'Unlock assignments' : 'Download assignments'}</h2>
      <p>{saved ? 'Enter the passphrase you set on this browser.' : 'Sign in as an employee and choose a separate passphrase. Assignments can be used offline for 48 hours.'}</p>
      {saved !== undefined && <form className="form" onSubmit={enter}><label>Offline passphrase<input name="passphrase" type="password" autoComplete={saved ? 'current-password' : 'new-password'} minLength={12} maxLength={128} required /></label>
      <button className="button primary" disabled={busy || (!saved && !online)}>{saved ? <LockKeyhole size={16} /> : <Download size={16} />}{saved ? 'Unlock' : 'Download and encrypt'}</button></form>}
    </section>}
    {vault && <section className="panel operator-form">
      <div className="panel-heading"><div><h2>Field assignments</h2><p>{vault.data.drafts.length} pending submission(s)</p></div><div className="heading-actions"><button className="button secondary" disabled={busy} onClick={() => { setVault(undefined); setTask(undefined) }}><LockKeyhole size={16} />Lock</button><button className="button primary" disabled={!online || busy} onClick={() => sync(vault)}>{vault.data.drafts.length ? <CloudUpload size={16} /> : <RefreshCw size={16} />}{vault.data.drafts.length ? 'Sync submissions' : 'Refresh assignments'}</button></div></div>
      {Date.now() > vault.data.expires ? <p>Assignment access expired. Connect and refresh to open the current list. Pending submissions can still sync.</p>
      : !vault.data.tasks.length ? <p>No assignments in this download.</p>
      : <div className="field-tasks">{vault.data.tasks.map(order => {
        const draft = vault.data.drafts.find(item => item.id === order.id)
        return <div className="field-task" key={order.id}><div><strong>{order.title}</strong><p>{order.site} · {order.date}</p></div>
          {draft ? <div className="heading-actions"><span className="badge amber">Pending sync</span><button className="button secondary" disabled={busy} onClick={() => {
            if (!window.confirm('Discard this unsynced completion?')) return
            void run(async () => { setVault(await saveVault({ ...vault, data: { ...vault.data, drafts: vault.data.drafts.filter(item => item.operation !== draft.operation) } })) })
          }}>Discard</button></div> : <button className="button secondary" disabled={busy} onClick={() => { setError(''); setTask(order) }}>Open checklist</button>}</div>
      })}</div>}
    </section>}
    {task && vault && <section className="panel operator-form"><h2>{task.title}</h2><form key={task.id} className="form" onSubmit={event => saveDraft(event, task, vault)}>
      {checklistFields(task.items).map((field, index) => {
        const name = 'answer-' + index
        if (['check', 'before', 'after'].includes(field.type)) return <label className="check-label" key={name}><input type="checkbox" name={name} required />{field.title}</label>
        return <label key={name}>{field.title}{field.type === 'choice' ? <select required name={name} defaultValue=""><option value="">Choose an option</option>{field.options.map(option => <option key={option}>{option}</option>)}</select> : <input name={name} type={field.type === 'number' ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined} maxLength={300} required />}</label>
      })}
      <label>Before photo<input name="before" type="file" accept="image/jpeg,image/png" /></label><label>After photo<input name="after" type="file" accept="image/jpeg,image/png" /></label>
      <button className="button primary" disabled={busy}>Save completion</button></form></section>}
    {saved && <button className="button secondary" disabled={busy} onClick={() => {
      if (!window.confirm('Remove the encrypted assignments and any unsynced work from this browser?')) return
      void run(async () => { await deleteVault(); setSaved(false); setVault(undefined); setTask(undefined) })
    }}>Remove field download</button>}
  </main>
}
