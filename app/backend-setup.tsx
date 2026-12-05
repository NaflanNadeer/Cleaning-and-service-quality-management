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
        <li>Run the SiteOps Docker image on a host with persistent storage and an HTTPS URL.</li>
        <li>In Vercel, set <code>SITEOPS_BACKEND_URL</code> to that backend’s HTTPS origin.</li>
        <li>Redeploy this Vercel project.</li>
      </ol>
      <a className="button secondary" href="https://github.com/NaflanNadeer/Cleaning-and-service-quality-management/blob/main/docs/VERCEL.md">Read the deployment guide</a>
    </div></main>
  </div>
}
