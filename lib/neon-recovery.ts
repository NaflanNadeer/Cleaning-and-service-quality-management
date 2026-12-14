import { databaseUrl } from './hosting'

function configuration() {
  const { SITEOPS_NEON_API_KEY: key, SITEOPS_NEON_PROJECT_ID: project, SITEOPS_NEON_BRANCH_ID: branch } = process.env
  if (!databaseUrl() || !key || !project || !branch ||
    !/^[a-z0-9-]{1,100}$/.test(project) || !/^br-[a-z0-9-]{1,97}$/.test(branch)) return
  return { key, project, branch }
}

export const neonRecoveryAvailable = () => !!configuration()

export async function readNeonRecovery() {
  const config = configuration()
  if (!config) return
  const projectPath = 'https://console.neon.tech/api/v2/projects/' + config.project
  const request = (url: string) => fetch(url, {
    headers: { Authorization: 'Bearer ' + config.key },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(7000),
  })
  const [projectResponse, branchResponse] = await Promise.all([
    request(projectPath), request(projectPath + '/branches/' + config.branch),
  ])
  if (!projectResponse.ok || !branchResponse.ok) return
  const { project } = await projectResponse.json()
  const { branch } = await branchResponse.json()
  const retentionSeconds: unknown = project?.history_retention_seconds
  if (project?.id !== config.project || branch?.id !== config.branch ||
    typeof retentionSeconds !== 'number' || !Number.isSafeInteger(retentionSeconds) || retentionSeconds < 0) return
  return { retentionSeconds, checkedAt: new Date().toISOString() }
}
