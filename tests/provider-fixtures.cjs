const actualFetch = globalThis.fetch
const xeroDrafts = new Map()
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  const headers = new Headers(init?.headers)
  if (url.origin === 'https://console.neon.tech') {
    if (headers.get('authorization') !== 'Bearer synthetic-neon-key') return new Response(null, { status: 401 })
    if (url.pathname === '/api/v2/projects/siteops-test') return Response.json({ project: { id: 'siteops-test', history_retention_seconds: 86400 } })
    if (url.pathname === '/api/v2/projects/siteops-test/branches/br-test') return Response.json({ branch: { id: 'br-test' } })
    return new Response(null, { status: 404 })
  }
  if (url.origin === 'https://api.openai.com') {
    const body = JSON.parse(init?.body ?? '{}')
    if (headers.get('authorization') === 'Bearer synthetic-ai-key' && body.messages?.[1]?.content === 'Check the entrance.' &&
      body.messages?.[0]?.content.startsWith('Translate the user-supplied workplace instructions into Arabic.')) {
      return Response.json({ choices: [{ message: { content: 'تحقّق من المدخل.' } }] })
    }
    if (headers.get('authorization') === 'Bearer synthetic-ai-key' && body.messages?.[1]?.content === 'Clean the lobby twice each week.' &&
      body.messages?.[0]?.content.startsWith('Extract only explicit service requirements')) {
      return Response.json({ choices: [{ message: { content: 'Lobby cleaning twice each week.' } }] })
    }
    return new Response(null, { status: 400 })
  }
  if (url.origin === 'https://graph.facebook.com') {
    const body = JSON.parse(init?.body ?? '{}')
    return url.pathname === '/v24.0/123456789/messages' && headers.get('authorization') === 'Bearer synthetic-wa-token' &&
      body.to === '97455550001' && body.template?.name === 'siteops_notice' && !init.body.includes('Private operational text')
      ? Response.json({ messages: [{ id: 'synthetic-meta-message' }] })
      : new Response(null, { status: 400 })
  }
  if (url.origin === 'https://login.microsoftonline.com') {
    const form = new URLSearchParams(init?.body)
    const challenge = require('node:crypto').createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
    if (url.pathname !== '/11111111-2222-3333-4444-555555555555/oauth2/v2.0/token' ||
      form.get('code') !== 'synthetic-' + challenge || form.get('client_secret') !== 'synthetic-microsoft-secret') return new Response(null, { status: 401 })
    return Response.json({ access_token: 'synthetic-microsoft-access' })
  }
  if (url.origin === 'https://graph.microsoft.com') {
    return url.pathname === '/oidc/userinfo' && headers.get('authorization') === 'Bearer synthetic-microsoft-access'
      ? Response.json({ sub: 'synthetic-entra-subject', email: 'google-linked@example.test' })
      : new Response(null, { status: 401 })
  }
  if (url.origin === 'https://oauth2.googleapis.com') {
    const form = new URLSearchParams(init?.body)
    const challenge = require('node:crypto').createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
    if (form.get('code') !== 'synthetic-' + challenge || form.get('client_secret') !== 'synthetic-google-secret') return new Response(null, { status: 401 })
    return Response.json({ access_token: 'synthetic-google-access' })
  }
  if (url.origin === 'https://openidconnect.googleapis.com') {
    return headers.get('authorization') === 'Bearer synthetic-google-access'
      ? Response.json({ sub: 'synthetic-google-subject', email: 'google-linked@example.test', email_verified: true })
      : new Response(null, { status: 401 })
  }
  if (url.origin === 'https://api.stripe.com') {
    if (headers.get('authorization') !== 'Bearer synthetic-provider-key') return new Response(null, { status: 401 })
    const form = new URLSearchParams(init?.body)
    if (url.pathname === '/v1/customers' && headers.get('idempotency-key')) return Response.json({ id: 'cus_TestSetup' })
    if (url.pathname === '/v1/checkout/sessions' && form.get('mode') === 'setup' && form.get('customer') === 'cus_TestSetup') {
      return Response.json({ url: 'https://checkout.stripe.com/c/pay/synthetic-setup' })
    }
    if (url.pathname === '/v1/setup_intents/seti_TestSetup') {
      return Response.json({ status: 'succeeded', customer: 'cus_TestSetup', payment_method: 'pm_TestSetup' })
    }
    if (url.pathname === '/v1/payment_intents' && form.get('off_session') === 'true' && form.get('confirm') === 'true' &&
        form.get('customer') === 'cus_TestSetup' && form.get('payment_method') === 'pm_TestSetup' &&
        headers.get('idempotency-key') === 'siteops-autopay-' + form.get('metadata[siteops_auto_attempt]')) {
      return Response.json({
        id: 'pi_TestSetup', customer: 'cus_TestSetup', currency: form.get('currency'), status: 'succeeded',
        amount: Number(form.get('amount')), amount_received: Number(form.get('amount')),
        metadata: { siteops_invoice: form.get('metadata[siteops_invoice]'), siteops_auto_attempt: form.get('metadata[siteops_auto_attempt]') },
      })
    }
    return new Response(null, { status: 400 })
  }
  if (url.origin === 'https://identity.xero.com') {
    const credentials = Buffer.from('synthetic-xero-client:synthetic-xero-secret').toString('base64')
    return headers.get('authorization') === 'Basic ' + credentials
      ? Response.json({ access_token: 'synthetic-xero-access' })
      : Response.json({ error: 'invalid_client' }, { status: 401 })
  }
  if (url.origin === 'https://api.xero.com') {
    if (headers.get('authorization') !== 'Bearer synthetic-xero-access') return new Response(null, { status: 401 })
    if (init?.method === 'PUT') {
      const bill = JSON.parse(init.body).Invoices[0]
      if (bill.Type !== 'ACCPAY' || bill.Status !== 'DRAFT' || bill.CurrencyCode !== 'QAR' ||
          !headers.get('idempotency-key') || xeroDrafts.has(bill.InvoiceNumber)) return new Response(null, { status: 409 })
      const pending = bill.InvoiceNumber === 'XERO-PENDING'
      const invoice = {
        ...bill, InvoiceID: pending ? 'd8855d62-3d67-4251-98d0-5ca3645f588b' : 'e8855d62-3d67-4251-98d0-5ca3645f588b',
        DateString: bill.Date, Total: bill.LineItems.reduce((amount, line) => amount + line.Quantity * line.UnitAmount, 0),
      }
      xeroDrafts.set(bill.InvoiceNumber, invoice)
      if (pending) return new Response(null, { status: 503 })
      return Response.json({ Invoices: [invoice] })
    }
    if (/\/Invoices\/[a-f0-9-]{36}$/i.test(url.pathname)) {
      const id = url.pathname.split('/').at(-1)
      const invoice = [...xeroDrafts.values()].find(draft => draft.InvoiceID === id)
      return invoice ? Response.json({ Invoices: [{ ...invoice, AmountDue: 0 }] }) : new Response(null, { status: 404 })
    }

    const date = /DateTime\((\d+),(\d+),1\)/.exec(url.searchParams.get('where') ?? '')
    if (!date || url.searchParams.get('page') !== '1') return Response.json({ Invoices: [] })
    const month = date[1].padStart(4, '0') + '-' + date[2].padStart(2, '0')
    const exportedBills = [...xeroDrafts.values()].filter(draft => draft.Date.startsWith(month)).map(draft =>
      draft.InvoiceNumber === 'XERO-PENDING' ? { ...draft, Total: 6, AmountDue: 2, Status: 'AUTHORISED' } : { ...draft, AmountDue: 0 })
    return Response.json({ Invoices: [
      ...exportedBills,
      { Type: 'ACCPAY', InvoiceID: 'f8855d62-3d67-4251-98d0-5ca3645f588b', InvoiceNumber: 'BILL-01',
        DateString: date[1].padStart(4, '0') + '-' + date[2].padStart(2, '0') + '-01T00:00:00', CurrencyCode: 'QAR',
        Total: 125.50, AmountDue: 25.50, Status: 'AUTHORISED' },
      { Type: 'ACCPAY', InvoiceID: '8c9e56fd-18f8-4f97-bec0-3df616a861dd', CurrencyCode: 'USD' },
    ] })
  }
  return actualFetch(input, init)
}
