import type { Metadata } from 'next'
import './globals.css'
import OfflineShell from './offline-shell'
import BackendSetup from './backend-setup'
import { needsBackendSetup } from '../lib/hosting'

export const metadata: Metadata = { title: 'Saqrih SiteOps', description: 'Cleaning operations and service quality management.' }
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{needsBackendSetup() ? <BackendSetup /> : <>{children}<OfflineShell /></>}</body></html>
}
