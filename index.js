import { lstat, mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import { ClubBinding, transport } from './network-runtime.mjs'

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
  let current, startup, panel
  const reserved = new Map()
  function release(binding) {
    if (binding === current) current = undefined
    binding?.close()
  }

  function cancelStartup() {
    const job = startup
    startup = undefined
    if (!job) return
    clearTimeout(job.timer)
    job.controller.abort()
    job.candidate?.close()
    job.notify?.()
  }

  // The desktop worker owns initialization, independent of a mounted iframe.
  // A new grant supersedes all outstanding attempts, including slow DSH lookups.
  async function initialize(job, api) {
    const { owner, agentId, sessionId, origin, controller } = job
    const attempt = ++job.attempt
    let stage = 'manifest'
    try {
      const data = await api('manifest', undefined, controller.signal, Math.min(60000, 15000 * attempt))
      if (job !== startup) return
      if (data == null) throw new SyntaxError('Empty manifest')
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
        job.candidate = undefined
        current.start()
      }
      job.result = { version: current.manifest.version }
      job.revoke = undefined
    } catch (error) {
      if (job !== startup) return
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
    if (job !== startup || (job.result?.version && !current)) return failure(409)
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
    if (typeof sessionId !== 'string' || !sessionIdPattern.test(sessionId) ||
        typeof owner !== 'string' || !accountPattern.test(owner)) return failure(400)
    if (generation !== undefined && (!Number.isSafeInteger(generation) || generation < 1)) return failure(400)
    const matches = item => item && item.sessionId === sessionId && item.owner === owner && item.origin === origin
    const match = matches(current)
    const active = matches(startup) && startup.id === initId && startup.generation === generation
    // The current page outlives its short-lived grant reservation. A refresh
    // advances the generation without cancelling a working background agent.
    const samePanel = matches(panel) && generation === panel.generation
    const newer = generation !== undefined && (!panel || generation > panel.generation)
    const stale = panel && !newer && (!samePanel || panel.closed)
    for (const [id, item] of reserved) if (item.expires <= Date.now()) reserved.delete(id)
    const reservation = reserved.get(initId)
    const unused = matches(reservation) && reservation.generation === generation
    if (packet.operation === 'network-status') {
      // The panel adapter and worker ship together. A stale adapter using
      // openedAt cannot safely participate in this reservation protocol.
      if (generation === undefined || stale) return failure(409)
      // Reserve an ID without replacing a working binding. A delayed request
      // cannot re-create an ID already revoked, consumed or superseded.
      if (packet.start === true && initId === undefined) {
        if (newer) panel = { owner, sessionId, origin, generation }
        const id = randomUUID()
        if (reserved.size >= 8) reserved.delete(reserved.keys().next().value)
        reserved.set(id, { owner, sessionId, origin, generation, expires: Date.now() + 120000 })
        return reply({ initId: id })
      }
      if (unused) return reply({ outcome: 'missing' })
      if (!initId || !active) return failure(409)
      return observe(startup, packet.after)
    }
    if (packet.operation === 'network-unbind') {
      if (stale || (!matches(startup) && !matches(panel))) return reply({ ok: true })
      if (generation !== undefined) {
        // Fence delayed grants even if logout precedes the first credential,
        // or the new page lost its initId before finishing a reconnect.
        panel = { owner, sessionId, origin, generation, closed: true }
      } else if (!active) return reply({ ok: true })
      for (const [id, entry] of reserved) if (matches(entry)) reserved.delete(id)
      if (!matches(startup)) return reply({ ok: true })
      const revoke = startup.revoke
      cancelStartup()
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
    if (initId && active && grant.agentId === startup.agentId) return observe(startup)
    // A legacy panel without IDs may renew only a legacy binding.
    if (initId ? !unused : startup?.id || reserved.size) return failure(409)
    const api = transport(origin, grant.token)
    // Reservations are ordered by creation. A late grant from a previous page
    // must not invalidate a newer page between its reservation and first send.
    for (const id of reserved.keys()) {
      reserved.delete(id)
      if (id === initId) break
    }
    cancelStartup()
    if (!match || current.agentId !== grant.agentId) release(current)
    startup = { owner, sessionId, origin, agentId: grant.agentId, id: initId, generation, attempt: 0,
      revoke: api, controller: new AbortController(), registrationFailures: 0 }
    void initialize(startup, api)
    return observe(startup)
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
  ctx.effect(() => () => { reserved.clear(); cancelStartup(); release(current) }, 'Nexus Club connection')
}
