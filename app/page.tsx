import Workspace from './workspace'

export const dynamic = "force-dynamic"

export default function Page() {
  return <Workspace demoEnabled={process.env.SITEOPS_DEMO === '1'} />
}
