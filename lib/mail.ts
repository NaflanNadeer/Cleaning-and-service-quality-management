import nodemailer from 'nodemailer'

export function mailConfiguration() {
  const raw = process.env.SITEOPS_SMTP_URL
  const origin = process.env.SITEOPS_PUBLIC_URL
  const from = process.env.SITEOPS_SMTP_FROM
  if (!raw || !origin || !from) return
  try {
    const server = new URL(raw)
    const publicUrl = new URL('/', origin)
    if (!['smtp:', 'smtps:'].includes(server.protocol) || publicUrl.protocol !== 'https:') return
    return { server, publicUrl, from }
  } catch { return }
}
export async function sendSiteOpsMail(config: NonNullable<ReturnType<typeof mailConfiguration>>, message: { to: string; subject: string; text: string; messageId?: string }) {
  const url = config.server
  const transport = nodemailer.createTransport({
    host: url.hostname,
    port: url.port ? Number(url.port) : url.protocol === 'smtps:' ? 465 : 587,
    secure: url.protocol === 'smtps:',
    requireTLS: url.protocol === 'smtp:',
    auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12_000,
  })
  try {
    await transport.sendMail({ from: config.from, ...message, disableFileAccess: true, disableUrlAccess: true })
  } finally { transport.close() }
}
