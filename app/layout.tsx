import type { Metadata } from 'next'
import './globals.css'
import OfflineShell from './offline-shell'

export const metadata: Metadata = { title: 'Saqrih SiteOps', description: 'Cleaning operations and service quality management.' }
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}<OfflineShell /></body></html>
}
