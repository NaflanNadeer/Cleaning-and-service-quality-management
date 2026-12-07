import type { Entry } from './catalog'
import { qatarDate } from './catalog'
import { db, entries, transaction } from './db'
import { isManager, requireThat } from './operations'
import type { Actor } from './auth'
import { subscription } from './subscriptions'
import { supplyForecast } from './supply-forecast'

import { insightModes, type InsightMode } from './insight-modes'
type SiteInsight = { location: string; scheduled: number; completed: number; overdue: number; failures: number; corrections: number; urgent: number; lowStock: number }

function metrics(rows: Entry[], today: string) {
  const start = today.slice(0, 7) + '-01'
  const byId = new Map<string, SiteInsight>()
  for (const row of rows) {
    if (row.kind === 'sites' && row.status === 'Active') byId.set(row.id, {
      location: row.title, scheduled: 0, completed: 0, overdue: 0, failures: 0, corrections: 0, urgent: 0, lowStock: 0,
    })
  }
  for (const row of rows) {
    const site = byId.get(row.data.site)
    if (!site) continue
    if (row.kind === 'work') {
      if (row.data.date >= start && row.data.date <= today) {
        site.scheduled++
        if (row.status === 'Completed') site.completed++
      }
      if (row.data.date < today && row.status !== 'Completed') site.overdue++
    }
    if (row.kind === 'inspections' && row.status === 'Failed' && row.created.slice(0, 10) >= start) site.failures++
    if (row.kind === 'corrections' && row.status !== 'Verified' && row.data.date < today) site.corrections++
    if (row.kind === 'requests' && !['Resolved', 'Closed'].includes(row.status) && row.data.priority === 'Urgent') site.urgent++
    if (row.kind === 'inventory' && row.status === 'Low stock') site.lowStock++
  }
  return [...byId.values()]
}

export async function insight(user: Actor, input: unknown, polish: boolean) {
  requireThat(isManager(user), 'Permission denied.', 403)
  requireThat(subscription(user.tenant, user.demo).intelligence, 'Operations intelligence is unavailable for this workspace.', 403)
  requireThat(typeof input === 'string' && Object.hasOwn(insightModes, input), 'Choose an analysis.')
  const mode = input as InsightMode
  const today = qatarDate()
  const rows = entries(user.tenant)
  if (mode === 'supply-forecast') {
    return { asOf: today, summary: '', generated: false, mode, sites: [], matching: 0, supply: supplyForecast(rows, today) }
  }
  const sites = metrics(rows, today)
  const attention = (site: SiteInsight) => site.overdue + site.failures + site.corrections + site.urgent + site.lowStock
  const ranked = sites.filter(site => {
    switch (mode) {
      case 'attention': return attention(site) > 0
      case 'trends': return site.failures > 0 || site.corrections > 0
      case 'supplies': return site.lowStock > 0
      default: return site.scheduled > 0
    }
  }).sort((a, b) => {
    switch (mode) {
      case 'attention': return attention(b) - attention(a)
      case 'trends': return b.failures + b.corrections - a.failures - a.corrections
      case 'supplies': return b.lowStock - a.lowStock
      default: return b.scheduled - a.scheduled
    }
  })
  const total = sites.reduce((sum, site) => ({
    sites: sum.sites + 1,
    scheduled: sum.scheduled + site.scheduled,
    completed: sum.completed + site.completed,
    overdue: sum.overdue + site.overdue,
    failures: sum.failures + site.failures,
    corrections: sum.corrections + site.corrections,
    urgent: sum.urgent + site.urgent,
    lowStock: sum.lowStock + site.lowStock,
  }), { sites: 0, scheduled: 0, completed: 0, overdue: 0, failures: 0, corrections: 0, urgent: 0, lowStock: 0 })
  const fallback = ranked.length
    ? mode === 'report-draft' || mode === 'staffing'
      ? total.completed + ' of ' + total.scheduled + ' work orders due this month are complete. Review the site breakdown for open work.'
      : ranked.length + ' active location(s) have records matching this analysis. Review the site breakdown below.'
    : 'There are no active locations with records matching this analysis.'
  let summary = fallback
  let generated = false
  const apiKey = process.env.SITEOPS_OPENAI_KEY
  if (polish && apiKey && !user.demo && ranked.length) {
    const remaining = transaction(() => {
      const limit = Math.min(100, Math.max(1, Number(process.env.SITEOPS_AI_DAILY_LIMIT) || 20))
      const usage = db.prepare(`INSERT INTO ai_usage VALUES(?,?,1)
        ON CONFLICT(tenant,day) DO UPDATE SET requests=ai_usage.requests+1 WHERE ai_usage.requests<?
        RETURNING requests`).get(user.tenant, today, limit)
      return !!usage
    })
    if (remaining) {
      try {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            model: process.env.SITEOPS_OPENAI_MODEL || 'gpt-4.1-mini',
            max_completion_tokens: 250,
            messages: [
              { role: 'system', content: 'Draft a short, factual operations summary. Use only the provided aggregate counts. Never suggest staff discipline, contractual changes, incident decisions, approvals, or invoices. Do not invent reasons or metrics. Return plain text.' },
              { role: 'user', content: JSON.stringify({ analysis: mode, asOf: today, counts: total, matchingLocations: ranked.length }) },
            ],
          }),
        })
        if (response.ok) {
          const result = await response.json()
          const text = result.choices?.[0]?.message?.content
          if (typeof text === 'string' && text.trim() && text.length <= 1600) {
            summary = text.trim()
            generated = true
          }
        }
      } catch { /* The deterministic analysis remains available during provider outages. */ }
    }
  }
  return { asOf: today, summary, generated, mode, sites: ranked.slice(0, 40), matching: ranked.length }
}
