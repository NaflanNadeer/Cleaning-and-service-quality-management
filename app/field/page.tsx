import type { Metadata } from 'next'
import FieldWorkspace from './workspace'

export const metadata: Metadata = { title: 'Offline field work · SiteOps' }
export default function Page() {
  return <FieldWorkspace />
}
