import { lstat, mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import { checkedManifest, ClubBinding, transport } from './network-runtime.mjs'

export const name = 'dsh-nexus-club'
export const inject = ['connection', 'tools', 'agents', 'sessions', 'systemPrompt',
  'profileContext', 'workspaceController', 'sessionController']

const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const roomPattern = new RegExp('^' + uuid + '$')
const sessionIdPattern = new RegExp('^session-' + uuid + '$')
const accountPattern = new RegExp('^nexus:' + uuid + '$')
const reply = (value, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store' } })
const failure = status => reply({ error: 'network-unavailable' }, status)

function classify(error) {
  const { status, name } = error ?? {}
  if (status === 401 || status === 403) return 'unauthorized'
  if (name === 'TimeoutError' || status === 408) return 'timeout'
  if (status === 429) return 'busy'
  if ((status && status < 500) || name === 'SyntaxError' || error?.code === 'invalid_manifest') return 'invalid'
  return 'unavailable'
}

// Only one active Club account in this host profile. Never fall back to the
// last session for another account. Keep the bearer in process memory only.
export function apply(ctx) {
  let current, startup, incoming
  const panels = new Map()
  const reserved = new Map()
  function remember(key, generation, closed = false) {
    panels.delete(key)
    panels.set(key, { generation, closed })
    // Bound abandoned windows without evicting a live binding or reservation.
    if (panels.size > 16) {
      const keep = new Set([startup?.key, incoming?.key, ...Array.from(reserved.values(), r => r.key)])
      for (const old of panels.keys()) {
        if (keep.has(old)) continue
        panels.delete(old)
        break
      }
    }
  }
  function release(binding) {
    if (binding === current) current = undefined
    binding?.close()
  }

  function cancelStartup(job) {
    if (!job) return
    if (job === startup) startup = undefined
    if (job === incoming) incoming = undefined
    clearTimeout(job.timer)
    job.controller.abort()
    job.candidate?.close()
    job.notify?.()
  }

  // The desktop worker owns initialization, independent of a mounted iframe.
  // Only authenticated grants may replace a different account's job.
  async function initialize(job, api) {
    const { owner, agentId, sessionId, origin, controller } = job
    const attempt = ++job.attempt
    let stage = 'manifest'
    try {
      const data = await api('manifest', undefined, controller.signal, Math.min(60000, 15000 * attempt))
      if (job !== startup && job !== incoming) return
      if (data == null) throw new SyntaxError('Empty manifest')
      if (job === incoming || (current && current.agentId !== agentId)) {
        // A reservation or denied grant for another account cannot take over.
        checkedManifest(data, owner, agentId)
        if (job === incoming) {
          cancelStartup(startup)
          incoming = undefined
          startup = job
        }
        release(current)
      }
      if (current) {
        // Only a matching grant keeps the old binding. Its old poll can expire
        // during the manifest request, in which case attach the verified grant.
        current.renew(api, data)
      } else {
        const candidate = job.candidate = new ClubBinding({ owner, agentId, sessionId,
          ctx, api, defineTool, createUserMessage, onExpired: release })
        candidate.origin = origin
        // DSH's resolveAgent does not accept an AbortSignal. Closing the
        // candidate prevents even a late resolution from installing tools.
        const deadline = new Promise((_, reject) => {
          job.timer = setTimeout(() => reject(new DOMException('DSH lookup timeout', 'TimeoutError')), 15000)
          job.timer.unref?.()
        })
        try {
          await Promise.race([candidate.refresh(data, next => { stage = next }), deadline])
        } finally { clearTimeout(job.timer) }
        if (job !== startup) return
        current = candidate
        current.key = job.key
        job.candidate = undefined
        current.start()
      }
      job.result = { version: current.manifest.version }
      job.revoke = undefined
    } catch (error) {
      if (job !== startup && job !== incoming) return
      job.candidate?.close()
      job.candidate = undefined
      const reason = classify(error)
      if (stage === 'register') job.registrationFailures++
      const retry = !['invalid', 'unauthorized'].includes(reason) && job.registrationFailures < 6
      job.result = { stage, reason, attempt, outcome: retry ? 'retrying' : 'failed', time: new Date().toISOString() }
      if (retry) {
        job.timer = setTimeout(() => initialize(job, api), Math.min(60000, 2000 * 2 ** (attempt - 1)))
        job.timer.unref?.()
      }
    } finally {
      job.notify?.()
    }
  }

  // A manifest can take longer than a single local bridge request. Wait for
  // progress in short, token-free subscriptions; never replay the grant.
  async function observe(job, after = 0) {
    if (!job.result || (job.result.outcome === 'retrying' && job.result.attempt === after)) {
      await new Promise(resolve => {
        job.notify?.()
        const timeout = setTimeout(done, 12000)
        job.notify = done
        function done() {
          clearTimeout(timeout)
          job.notify = undefined
          resolve()
        }
      })
    }
    if ((job !== startup && job !== incoming) || (job.result?.version && !current)) return failure(409)
    if (job.result?.version) return reply(job.result)
    if (!job.id) return failure(503)
    return reply(job.result ?? { outcome: 'pending' }, 202)
  }

  async function post(request) {
    if (request.headers.get('content-type')?.split(';', 1)[0]?.trim() !== 'application/json') return failure(415)
    const raw = await request.text()
    if (Buffer.byteLength(raw) > 12000) return failure(413)
    const packet = JSON.parse(raw)
    if (packet.operation === 'workspace') {
      const path = join(ctx.profileContext.dir, 'nexus club')
      await mkdir(path, { recursive: true, mode: 0o700 })
      if (!(await lstat(path)).isDirectory()) return failure(409)
      const { workspace } = await ctx.workspaceController.create({ path })
      return reply({ workspaceId: workspace.workspaceId })
    }
    const { sessionId, accountId: owner, origin, grant, initId, generation } = packet
    if (typeof origin !== 'string' || origin.length > 512 ||
        typeof sessionId !== 'string' || !sessionIdPattern.test(sessionId) ||
        typeof owner !== 'string' || !accountPattern.test(owner)) return failure(400)
    if (generation !== undefined && (!Number.isSafeInteger(generation) || generation < 1)) return failure(400)
    const key = JSON.stringify([owner, sessionId, origin])
    const panel = panels.get(key)
    const matches = item => item?.key === key
    const match = matches(current)
    const job = matches(startup) ? startup : matches(incoming) ? incoming : undefined
    const active = job && job.id === initId && job.generation === generation
    // The current page outlives its short-lived grant reservation. A refresh
    // advances the generation without cancelling a working background agent.
    const samePanel = panel && generation === panel.generation
    const newer = generation !== undefined && (!panel || generation > panel.generation)
    const stale = panel && !newer && (!samePanel || panel.closed)
    for (const [id, item] of reserved) if (item.expires <= Date.now()) reserved.delete(id)
    const reservation = reserved.get(initId)
    const unused = matches(reservation) && reservation.generation === generation
    if (packet.operation === 'network-status') {
      // The panel adapter and worker ship together. A stale adapter using
      // openedAt cannot safely participate in this reservation protocol.
      if (generation === undefined || (stale && !active)) return failure(409)
      // Reserve an ID without replacing a working binding. A delayed request
      // cannot re-create an ID already revoked, consumed or superseded.
      if (packet.start === true && initId === undefined) {
        if (newer) remember(key, generation)
        const id = randomUUID()
        if (reserved.size >= 8) reserved.delete(reserved.keys().next().value)
        reserved.set(id, { key, generation, expires: Date.now() + 120000 })
        return reply({ initId: id })
      }
      if (unused) return reply({ outcome: 'missing' })
      if (!initId || !active) return failure(409)
      return observe(job, packet.after)
    }
    if (packet.operation === 'network-unbind') {
      // A newer reservation may have disappeared before supplying a grant.
      // Only a newer binding, not a reservation, fences an explicit logout.
      if (!job && !panel) return reply({ ok: true })
      if (stale && (!job || generation === undefined || generation < job.generation)) return reply({ ok: true })
      if (generation !== undefined) {
        // A retried logout may arrive after the next login has reserved an
        // ID but before it submits that grant. Keep newer reservations.
        // Older clients send the active generation without an event stamp.
        const through = generation === job?.generation ? Math.max(generation, panel?.generation ?? 0) : generation
        if (!panel || panel.generation <= through) remember(key, through, true)
        for (const [id, entry] of reserved) {
          if (matches(entry) && entry.generation <= through) reserved.delete(id)
        }
      } else if (!active) return reply({ ok: true })
      const revoke = job?.revoke
      cancelStartup(job)
      const api = match && current.api
      if (match) release(current)
      if (revoke || api) await (revoke || api)('unbind', {}, AbortSignal.timeout(3000))
      return reply({ ok: true })
    }
    if (packet.operation === 'network-diagnostics' && match) {
      if (typeof packet.conversationId !== 'string' || !roomPattern.test(packet.conversationId)) return failure(400)
      return reply(current.diagnostics(packet.conversationId))
    }
    if (packet.operation !== 'network-grant' || grant?.owner !== owner || typeof grant.agentId !== 'string') {
      return failure(400)
    }
    if (initId !== undefined && (typeof initId !== 'string' || !roomPattern.test(initId))) return failure(400)
    if (stale || (generation !== undefined && (!samePanel || !initId))) return failure(409)
    if ([current, startup].some(b => b && b.sessionId === sessionId && b.owner !== owner)) return failure(409)
    if (initId && active && grant.agentId === job.agentId) return observe(job)
    if (startup && !matches(startup) && generation < startup.generation) return failure(409)
    // A legacy panel without IDs may renew only a legacy binding.
    if (initId ? !unused : startup?.id || reserved.size) return failure(409)
    const api = transport(origin, grant.token)
    // Reservations are ordered by creation. A late grant from a previous page
    // must not invalidate a newer page between its reservation and first send.
    for (const [id, item] of reserved) {
      if (matches(item)) reserved.delete(id)
      if (id === initId) break
    }
    const next = { owner, sessionId, origin, key, agentId: grant.agentId, id: initId, generation, attempt: 0,
      revoke: api, controller: new AbortController(), registrationFailures: 0 }
    cancelStartup(incoming)
    if (startup && !matches(startup)) {
      incoming = next
    } else {
      cancelStartup(startup)
      startup = next
    }
    void initialize(next, api)
    return observe(next)
  }

  ctx.connection.fetch.register({
    path: '/api/nexus-club-context', methods: ['POST'], requestBody: 'buffered',
    fetch: request => post(request).catch(() => failure(400)),
  })
  // Claimed input is available before DSH captures this turn's tools. Never
  // grant access from model output, quotes in a remote event or restored text.
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (message.source?.kind === 'user') current?.beginOnce(agent, message, turn)
  })
  ctx.on('session/event', (session, event) => current?.track(session, event))
  ctx.on('agent/disposed', ({ agent }) => current?.endOnce(agent.session))
  ctx.effect(() => () => {
    panels.clear()
    reserved.clear()
    cancelStartup(incoming)
    cancelStartup(startup)
    release(current)
  }, 'Nexus Club connection')
}
