import { createHash } from 'node:crypto'
import { audit, db, entry, transaction } from '../../../../../lib/db'
import { integrationTenant } from '../../../../../lib/integration-keys'
import { create, Rejected, requireThat } from '../../../../../lib/operations'

const fields = ['title', 'site', 'start', 'end', 'target', 'amount', 'scope'] as const
const quotationReference = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/
const siteCursor = /^[a-f0-9-]{36}$/
const pageSize = 100
const headers = { 'Cache-Control': 'private, no-store' }
const respond = (body: object, status: number) => Response.json(body, { status, headers })

async function readQuotation(request: Request): Promise<Record<string, unknown>> {
  requireThat(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json',
    'Expected JSON.', 415)
  const reader = request.body?.getReader()
  requireThat(reader, 'Missing request body.')
  const decoder = new TextDecoder()
  let json = ''
  let length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 16_384) {
      await reader.cancel()
      throw new Rejected('Quotation body is too large.', 413)
    }
    json += decoder.decode(value, { stream: true })
  }
  let body: unknown
  try { body = JSON.parse(json + decoder.decode()) }
  catch { throw new Rejected('Invalid JSON.') }
  requireThat(body && typeof body === 'object' && !Array.isArray(body), 'Invalid request.')
  return body as Record<string, unknown>
}

export function GET(request: Request) {
  const tenant = integrationTenant(request.headers.get('authorization'), 'quotation-key')
  if (!tenant) return respond({ error: 'Quotation integration access denied.' }, 401)
  const query = new URL(request.url).searchParams
  const reference = query.get('reference')
  const after = query.get('after') ?? ''
  if (reference !== null) {
    if (!quotationReference.test(reference) || query.has('after')) return respond({ error: 'Enter a valid quotation reference.' }, 400)
    const imported = db.prepare('SELECT contract FROM quotation_imports WHERE tenant=? AND reference=?').get(tenant, reference)
    const contract = imported?.contract ? entry(tenant, String(imported.contract)) : undefined
    return contract?.kind === 'contracts'
      ? respond({ version: 1, contractId: contract.id, status: contract.status }, 200)
      : respond({ error: 'Quotation import unavailable.' }, 404)
  }
  if (query.has('after') && !siteCursor.test(after)) return respond({ error: 'Enter a valid location cursor.' }, 400)
  const locations = db.prepare(`SELECT id,title,data FROM entries
    WHERE tenant=? AND kind='sites' AND status='Active' AND id>?
    ORDER BY id LIMIT ?`).all(tenant, after, pageSize + 1)
  const sites = locations.slice(0, pageSize).map(row => {
    const data = JSON.parse(String(row.data))
    return { id: row.id, title: row.title, kind: data.kind, parent: data.parent ?? null }
  })
  return respond({ version: 1, sites, nextCursor: locations.length > pageSize ? sites.at(-1)?.id : null }, 200)
}

export async function POST(request: Request) {
  const authorization = request.headers.get('authorization')
  if (!integrationTenant(authorization, 'quotation-key')) return respond({ error: 'Quotation integration access denied.' }, 401)
  try {
    const body = await readQuotation(request)
    const reference = body.reference
    requireThat(typeof reference === 'string' && quotationReference.test(reference), 'Enter a valid quotation reference.')
    const data = Object.fromEntries(fields.map(field => [field, typeof body[field] === 'string' ? body[field].trim() : null]))
    requireThat(Object.values(data).every(value => typeof value === 'string' && value.length > 0), 'Enter all required quotation fields.')
    const digest = createHash('sha256').update(JSON.stringify(data)).digest('hex')

    return transaction(() => {
      const tenant = integrationTenant(authorization, 'quotation-key')
      requireThat(tenant, 'Quotation integration access denied.', 401)
      const claimed = db.prepare(`INSERT INTO quotation_imports(tenant,reference,digest)
        VALUES(?,?,?) ON CONFLICT(tenant,reference) DO NOTHING`).run(tenant, reference, digest).changes
      if (!claimed) {
        const previous = db.prepare('SELECT digest,contract FROM quotation_imports WHERE tenant=? AND reference=?').get(tenant, reference)
        requireThat(previous?.digest === digest, 'This quotation reference was already imported with different terms.', 409)
        return respond({ version: 1, contractId: previous.contract }, 200)
      }
      const site = entry(tenant, String(data.site))
      requireThat(site?.kind === 'sites' && site.status === 'Active', 'Choose an active service location.', 404)
      const actor = { tenant, id: 'integration:quotation-studio', role: 'manager' as const, scope: '', demo: 0, email: '', name: 'Quotation Studio' }
      const contractId = create(actor, 'contracts', data)
      db.prepare('UPDATE quotation_imports SET contract=? WHERE tenant=? AND reference=?').run(contractId, tenant, reference)
      audit(tenant, actor.id, 'integration:quotation-imported', contractId)
      return respond({ version: 1, contractId }, 201)
    })
  } catch (error) {
    if (error instanceof Rejected) return respond({ error: error.message }, error.status)
    return respond({ error: 'Quotation import unavailable.' }, 500)
  }
}
