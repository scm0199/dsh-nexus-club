import { lstat, mkdir } from 'node:fs/promises'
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

// Only one active Club account in this host profile. Never fall back to the
// last session for another account. Keep the bearer in process memory only.
export function apply(ctx) {
  let current
  let generation = 0
  function release(binding) {
    if (binding === current) current = undefined
    binding?.close()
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
    const { sessionId, accountId: owner, origin, grant } = packet
    if (typeof sessionId !== 'string' || !sessionIdPattern.test(sessionId) ||
        typeof owner !== 'string' || !accountPattern.test(owner)) return failure(400)
    const match = current && current.sessionId === sessionId && current.owner === owner && current.origin === origin
    if (packet.operation === 'network-unbind') {
      generation++
      if (!match) return reply({ ok: true })
      const binding = current
      release(binding)
      await binding.api('unbind', {}, AbortSignal.timeout(3000))
      return reply({ ok: true })
    }
    if (packet.operation === 'network-diagnostics' && match) {
      if (typeof packet.conversationId !== 'string' || !roomPattern.test(packet.conversationId)) return failure(400)
      return reply(current.diagnostics(packet.conversationId))
    }
    if (packet.operation !== 'network-grant' || grant?.owner !== owner || typeof grant.agentId !== 'string') {
      return failure(400)
    }
    if (current && current.sessionId === sessionId && current.owner !== owner) return failure(409)
    const api = transport(origin, grant.token)
    const seq = ++generation
    if (match && current.agentId === grant.agentId) {
      // Preserve the pending queue on UI reload and refresh the authorization.
      const active = current
      const identity = await api('manifest', undefined, request.signal)
      if (seq !== generation || identity.owner !== owner || identity.agentId !== active.agentId) {
        return failure(409)
      }
      if (active === current) {
        active.api = api
        // Revisit unacknowledged notices on reconnect. In-flight groups keep their deadlines.
        active.replay = true
        if (identity.version !== active.manifest.version) active.lastManifest = 0
        return reply({ version: active.manifest.version })
      }
      // The prior token may have expired on a concurrent poll while the UI
      // rotated its credentials. Reopen against the same agent and cursor.
    }
    release(current)
    const binding = new ClubBinding({ owner, agentId: grant.agentId, sessionId,
      ctx, api, defineTool, createUserMessage, onExpired: release })
    binding.origin = origin
    try {
      await binding.refresh()
      if (generation !== seq || request.signal.aborted) {
        binding.close()
        return failure(409)
      }
      current = binding
      binding.start()
      return reply({ version: binding.manifest.version })
    } catch {
      binding.close()
      return failure(503)
    }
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
  ctx.effect(() => () => { generation++; release(current) }, 'Nexus Club connection')
}
