const actualFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  const headers = new Headers(init?.headers)
  if (url.origin === 'https://identity.xero.com') {
    const credentials = Buffer.from('synthetic-xero-client:synthetic-xero-secret').toString('base64')
    return headers.get('authorization') === 'Basic ' + credentials
      ? Response.json({ access_token: 'synthetic-xero-access' })
      : Response.json({ error: 'invalid_client' }, { status: 401 })
  }
  if (url.origin === 'https://api.xero.com') {
    if (headers.get('authorization') !== 'Bearer synthetic-xero-access') return new Response(null, { status: 401 })
    const date = /DateTime\((\d+),(\d+),1\)/.exec(url.searchParams.get('where') ?? '')
    if (!date || url.searchParams.get('page') !== '1') return Response.json({ Invoices: [] })
    return Response.json({ Invoices: [
      { Type: 'ACCPAY', InvoiceID: 'f8855d62-3d67-4251-98d0-5ca3645f588b', InvoiceNumber: 'BILL-01',
        DateString: date[1].padStart(4, '0') + '-' + date[2].padStart(2, '0') + '-01T00:00:00', CurrencyCode: 'QAR',
        Total: 125.50, AmountDue: 25.50, Status: 'AUTHORISED' },
      { Type: 'ACCPAY', InvoiceID: '8c9e56fd-18f8-4f97-bec0-3df616a861dd', CurrencyCode: 'USD' },
    ] })
  }
  return actualFetch(input, init)
}
