import { Layers3 } from 'lucide-react'

export default function BackendSetup() {
  return <div className="auth">
    <aside className="auth-story">
      <div className="brand"><div className="brand-icon"><Layers3 size={22} strokeWidth={2.5} /></div><div><strong>SiteOps<span>.</span></strong><small>BY SAQRIH</small></div></div>
      <div><h1>Every service.<br /><em>Verified.</em></h1><p>Cleaning operations and service quality management.</p></div>
    </aside>
    <main className="auth-main"><div className="auth-card">
      <h1>Connect the SiteOps backend</h1>
      <p>SiteOps needs a persistent backend for accounts, work orders, and evidence.</p>
      <ol className="backend-steps">
        <li>Connect a Neon database from the Vercel project’s Storage tab.</li>
        <li>Check that Production has the <code>DATABASE_URL</code> or <code>POSTGRES_URL</code> environment variable.</li>
        <li>Redeploy this Vercel project to apply the connection.</li>
      </ol>
      <a className="button secondary" href="https://github.com/NaflanNadeer/Cleaning-and-service-quality-management/blob/main/docs/VERCEL.md">Read the deployment guide</a>
    </div></main>
  </div>
}
