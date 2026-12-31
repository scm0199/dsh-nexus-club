window.__ModuleLoader__.load({
  id: '@local/dsh-nexus-club',
  factory(require) {
    const { createElement: h, useLayoutEffect, useRef } = require('react');
    const panelId = 'dsh-nexus-club';
    const panelLabel = 'nexusclub';
    const pluginVersion = "0.13.22";
    const defaultOrigin = 'https://47.82.182.133';
    const allowedOrigins = [defaultOrigin, 'https://47.82.182.133:8443'];
    const accountUrl = defaultOrigin + '/account?host=dsh';
    const panelSize = { width: '100%', height: '100%', minHeight: 0 };

    const personalAgentChannel = 'nexus-club-personal-v1';

    const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
    const accountPattern = new RegExp(`^nexus:${uuid}$`);
    const sessionPattern = new RegExp(`^session-${uuid}$`);
    const uuidPattern = new RegExp(`^${uuid}$`);
    const textPartSize = 4000;
    const historyPageSize = 100;
    const historyPageLimit = 10;
    const diagnosticLimit = 96;
    // Issued by the DSH adapter, never by Club. Keep ordering across iframe
    // mounts, even when the host clock has not advanced between two hellos.
    let lastPanelGeneration = 0;
    function nextPanelGeneration() {
      const tick = Math.floor((performance.timeOrigin + performance.now()) * 1000);
      lastPanelGeneration = Math.max(lastPanelGeneration + 1, tick);
      return lastPanelGeneration;
    }

    const maxDiagnosticFileBytes = 16 * 1024 * 1024;
    const diagnosticFileName = new RegExp(
      `^nexus-club-log-(${uuid}|personal-(?:alice|bob))-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{3}Z\\.json$`,
    );
    const diagnosticStages = new Set(['host', 'adapter', 'model']);
    const diagnosticOutcomes = new Set([
      'started', 'unready', 'unavailable', 'busy', 'invalid-request', 'success',
      'needs-confirmation', 'declined', 'timeout', 'cancelled', 'provider-error', 'incomplete', 'unparseable',
    ]);
    const diagnosticIdentifier = /^(?=.{1,96}$)[a-z0-9][a-z0-9._-]*(?:[/:][a-z0-9][a-z0-9._-]*)*$/i;
    const diagnosticCredentialPrefix = /(?:^|[/:])(?:sk[-_]|rk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|eyJ)/i;
    const diagnosticFinishReasons = new Set(['stop', 'tool-calls', 'max-tokens', 'aborted', 'error', 'missing', 'other']);
    const diagnosticResponseIssues = new Set(['empty-output', 'invalid-json', 'schema-mismatch', 'output-too-long']);
    const diagnosticSchemaIssues = new Set([
      'not-object', 'missing-text', 'extra-field', 'text-type', 'text-empty', 'text-too-long',
      'confirmation-type', 'confirmation-value', 'text-confirmation-conflict',
    ]);

    function isUuid(value) {
      return typeof value === 'string' && uuidPattern.test(value);
    }

    function unwrap(result, operation) {
      if (result?.ok !== true) {
        const code = result?.error?.code;
        const label = typeof code === 'string' && /^[a-z][a-z0-9/-]{0,64}$/.test(code) ? code : 'rejected';
        throw new Error(`${operation}: ${label}`);
      }
      return result.value;
    }

    function textOf(content) {
      if (!Array.isArray(content)) return '';
      return content.filter(part => part?.type === 'text' && typeof part.text === 'string')
        .map(part => part.text).join('\n');
    }

    function projectTimeline(publish, network = false) {
      let pendingReply;
      let privateReply = !network;
      let notice;
      const shownReplies = new Map();
      return (event, live = false) => {
        const { type, data, seq, time, surfaceOp } = event;
        if (type === 'turn/start') {
          pendingReply = undefined;
          privateReply = !network;
          notice = network ? { turn: data.turn, calls: new Map(), order: 0, accepted: 0 } : undefined;
        }
        if (type === 'user/message' && data.source?.kind === 'user') {
          privateReply = true;
          notice = undefined;
        }
        if (type === 'user/message' && data.source?.kind === 'nexus-network') {
          privateReply = false;
          pendingReply = undefined;
          if (notice && (data.turn == null || data.turn === notice.turn)) notice.active = true;
        }
        // A notification's ordinary assistant text and tool arguments are never
        // personal messages. Project only successful, explicitly addressed replies.
        if (notice?.active && data.turn === notice.turn && (surfaceOp == null || surfaceOp === 'append')) {
          if (type === 'tool/call' && data.name === 'club_reply_owner' && data.callId) {
            notice.calls.set(data.callId, ++notice.order);
          }
          if (type === 'tool/result') {
            // Use invocation order: a slow earlier call must not undo a correction.
            const callId = data.message?.toolCallId;
            const order = notice.calls.get(callId);
            notice.calls.delete(callId);
            const meta = data.meta;
            if (order > notice.accepted && !data.message.isError && meta?.kind === 'nexus-owner-reply' &&
                (isUuid(meta.conversationId) || (meta.handoff === true && meta.conversationId === '')) &&
                isUuid(meta.sourceId) &&
                typeof meta.text === 'string' && meta.text.trim() && meta.text.length <= textPartSize) {
              notice.accepted = order;
              notice.reply = meta;
            }
          }
        }
        if (type === 'assistant/message' && privateReply) {
          const text = textOf(data.message?.content);
          pendingReply = !data.interrupted && text.trim() ? { turn: data.turn, text } : undefined;
          return;
        }

        let author;
        let text;
        let reply;
        if (type === 'user/message' && data.source?.kind === 'user'
            && (surfaceOp === 'append' || surfaceOp === undefined)) {
          author = 'human';
          text = textOf(data.content);
        } else if (type === 'turn/end') {
          if (notice?.reply && notice.turn === data.turn && data.reason?.kind === 'completed') {
            reply = notice.reply;
            author = 'agent';
            text = reply.text;
          }
          notice = undefined;
          if (pendingReply?.turn === data.turn && ['completed', 'max-tokens'].includes(data.reason?.kind)) {
            author = 'agent';
            text = pendingReply.text;
          }
          pendingReply = undefined;
          if (privateReply && live && ['error', 'blocked', 'aborted'].includes(data.reason?.kind)) {
            publish({ type: 'host-turn-incomplete', reason: data.reason.kind });
          }
        }

        if (!author || !text?.trim() || !Number.isSafeInteger(seq)) return;
        const createdAt = new Date(time);
        if (Number.isNaN(createdAt.valueOf())) return;
        if (reply) {
          // The first completed turn fixes the timeline position. A later revision
          // of this source replaces its text without changing the original date.
          const { conversationId, sourceId } = reply;
          const key = conversationId + ':' + sourceId;
          const previous = shownReplies.get(key);
          if (previous && seq <= previous.replyRevision) return;
          const entry = { seq: previous?.seq ?? seq, created_at: previous?.created_at ?? createdAt.toISOString(),
            replyRevision: seq, text };
          shownReplies.set(key, entry);
          if (previous?.text === text) return;
          publish({ type: 'host-entry', ...entry, author, conversationId, sourceId,
            ownerReply: true, part: 0, last: true });
          return;
        }
        for (let offset = 0; offset < text.length; offset += textPartSize) {
          publish({
            type: 'host-entry', seq, author, created_at: createdAt.toISOString(),
            part: offset / textPartSize, text: text.slice(offset, offset + textPartSize),
            last: offset + textPartSize >= text.length,
          });
        }
      };
    }

    async function restoreHistory(session, address, opening, signal, consume) {
      const pages = [opening.records];
      let { records, hasMore } = opening;
      while (hasMore && pages.length < historyPageLimit) {
        const beforeSeq = records[0]?.event.seq;
        if (!Number.isSafeInteger(beforeSeq)) throw new Error('Harness returned an empty history page.');
        const page = unwrap(await session.events({
          address, beforeSeq, throughSeq: opening.cursor, maxMessages: historyPageSize,
        }, signal), 'events');
        if (page.records[0]?.event.seq >= beforeSeq) throw new Error('Harness history did not advance.');
        ({ records, hasMore } = page);
        pages.push(records);
      }
      for (const page of pages.reverse()) {
        for (const record of page) consume(record.event);
      }
    }

    async function ensureSession(session, window, storage, key, signal, getWorkspaceId) {
      const ensure = async () => {
        signal.throwIfAborted();
        let sessionId = storage.getItem(key);
        if (sessionId === null) {
          sessionId = `session-${window.crypto.randomUUID()}`;
          // Save the locally generated ID first so a retry can reopen the same Session.
          storage.setItem(key, sessionId);
        }
        if (!sessionPattern.test(sessionId)) throw new Error('Club Session bookmark is invalid.');
        const current = unwrap(await session.projections({ sessionId }, signal), 'projections');
        if (current === null) {
          const workspaceId = await getWorkspaceId?.(window, signal);
          signal.throwIfAborted();
          const created = unwrap(await session.create(workspaceId ? { sessionId, workspaceId } : { sessionId }), 'create');
          if (created.sessionId !== sessionId) throw new Error('Harness created another Session.');
        }
        if (current === null || current.values?.title === null) {
          unwrap(await session.rename({ sessionId, title: 'Nexus Club' }), 'rename');
        }
        return sessionId;
      };
      if (window.navigator?.locks) return window.navigator.locks.request(key, { signal }, ensure);
      return ensure();
    }

    function mountPersonalAgent({
      frame, session, allowedOrigins, storage, contextClient, getWorkspaceId, pluginVersion, networkClient,
    }) {
      const window = frame.ownerDocument.defaultView;
      const fileActions = window.parent === window && window.location?.protocol === 'dsh-app:' &&
        window.location.host === 'app' ? window.dshDesktop?.fileActions : undefined;
      const canSaveDiagnostics = typeof fileActions?.save === 'function';
      const origins = new Set(allowedOrigins ?? []);
      for (const origin of origins) {
        const url = new URL(origin);
        if (url.protocol !== 'https:' || origin !== url.origin) {
          throw new Error('The Club panel requires an exact HTTPS origin.');
        }
      }
      const supported = ['projections', 'create', 'rename', 'events', 'follow', 'prompt']
        .every(method => typeof session?.[method] === 'function');
      let binding;

      function publish(bound, payload) {
        if (binding !== bound || bound.signal.aborted || frame.contentWindow !== bound.source) return;
        bound.source.postMessage({
          ...payload, channel: personalAgentChannel, accountId: bound.accountId, channelId: bound.channelId,
          ...(bound.pageId === undefined ? {} : { pageId: bound.pageId }),
        }, bound.origin);
      }

      function savedBookmark(bound) {
        try {
          return (storage ?? window.localStorage).getItem(bound.key);
        } catch {
          return null;
        }
      }

      async function activateNetwork(bound, grant) {
        const active = () => !bound.signal.aborted && bound.networkPending;
        let attempt = 1, failed = false;
        const progress = row => {
          if (!active() || !['manifest', 'attach', 'register'].includes(row.stage) ||
              !['retrying', 'failed'].includes(row.outcome) ||
              !['timeout', 'invalid', 'unauthorized', 'busy', 'unavailable'].includes(row.reason) ||
              !Number.isSafeInteger(row.attempt) || row.attempt < 1) return;
          failed = row.outcome === 'failed';
          attempt = row.attempt + 1;
          publish(bound, { type: 'network-init', stage: row.stage, outcome: row.outcome,
            reason: row.reason, attempt: row.attempt, time: new Date().toISOString() });
        };
        try {
          const { version } = await networkClient(window, bound, 'network-grant', { grant }, progress);
          if (!active()) return;
          bound.networkReady = true;
          publish(bound, { type: 'network-init', stage: 'register', outcome: 'ready',
            attempt, time: new Date().toISOString() });
          publish(bound, { type: 'network-ready', version });
        } catch (error) {
          if (!active()) return;
          if (!failed) publish(bound, { type: 'network-init', stage: 'bridge', outcome: 'failed',
            reason: error?.name === 'TimeoutError' ? 'timeout' : 'unavailable', attempt, time: new Date().toISOString() });
          publish(bound, { type: 'network-error', code: 'unavailable' });
        } finally {
          bound.networkPending = false;
        }
      }

      function readContext(bound, request, signal) {
        const { requestId, conversationId, before, limit } = request;
        if (signal.aborted || !uuidPattern.test(requestId) || bound.contextReads.has(requestId)) {
          return Promise.reject(new Error('Club conversation history unavailable.'));
        }
        return new Promise((resolve, reject) => {
          const finish = (result) => {
            window.clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            bound.contextReads.delete(requestId);
            if (result === undefined) reject(new Error('Club conversation history unavailable.'));
            else resolve(result);
          };
          const cancel = () => finish(undefined);
          const timer = window.setTimeout(cancel, 9_000);
          bound.contextReads.set(requestId, finish);
          signal.addEventListener('abort', cancel, { once: true });
          publish(bound, { type: 'context-read', requestId, conversationId, before, limit });
        });
      }

      async function connect(bound) {
        if (!supported || !['unbound', 'error'].includes(bound.state)) return;
        bound.state = 'connecting';
        publish(bound, { type: 'status', binding: bound.state });
        let operation = 'prepare bookmark';
        let contextController;
        try {
          bound.sessionId = await ensureSession(session, window, storage ?? window.localStorage,
            bound.key, bound.signal, getWorkspaceId);
          bound.signal.throwIfAborted();
          const address = { kind: 'session', sessionId: bound.sessionId };
          operation = 'follow Session';
          let consume;
          for await (const packet of session.follow({ address, maxMessages: historyPageSize }, bound.signal)) {
            if (packet.type === 'snapshot') {
              operation = 'restore Session';
              publish(bound, { type: 'host-reset' });
              consume = projectTimeline(payload => publish(bound, payload), Boolean(networkClient));
              await restoreHistory(session, address, packet, bound.signal, consume);
              bound.signal.throwIfAborted();
              bound.state = 'connected';
              publish(bound, { type: 'host-ready' });
              if (networkClient && bound.pageId && !bound.networkPending && !bound.networkReady) {
                bound.networkPending = true;
                publish(bound, { type: 'network-bind', sessionId: bound.sessionId });
              }
              if (contextClient && bound.pageId && !contextController) {
                contextController = new AbortController();
                const signal = AbortSignal.any([bound.signal, contextController.signal]);
                void contextClient({ window, accountId: bound.accountId, sessionId: bound.sessionId, signal,
                  read: (request, requestSignal) => readContext(bound, request, requestSignal),
                  onCollaboration: (collaborate, protocol) => {
                    bound.collaborate = collaborate;
                    publish(bound, { type: 'collaboration-ready', active: Boolean(collaborate), protocol });
                  },
                }).catch(() => {
                  if (!signal.aborted) window.console?.warn('Club conversation tool disconnected.');
                });
              }
            } else if (packet.type === 'event' && bound.state === 'connected') {
              consume(packet.event, true);
            }
          }
        } catch (error) {
          if (!bound.signal.aborted) {
            const details = typeof error?.message === 'string' &&
              /^(projections|create|rename|events): [a-z][a-z0-9/-]{0,64}$/.test(error.message)
              ? error.message : error?.name;
            window.console?.warn('Club personal Session connection failed.', operation, details);
          }
        } finally {
          contextController?.abort();
          bound.state = 'error';
          publish(bound, { type: 'status', binding: bound.state });
        }
      }

      async function prompt(bound, clientId, text) {
        if (bound.state !== 'connected' || bound.pending.has(clientId)) return;
        bound.pending.add(clientId);
        try {
          const receipt = unwrap(await session.prompt({
            sessionId: bound.sessionId, requestId: clientId, mode: 'queue',
            content: [{ type: 'text', text }],
          }, bound.signal), 'prompt');
          if (receipt?.accepted !== true) throw new Error('Harness did not accept the message.');
          publish(bound, { type: 'host-ack', client_id: clientId });
        } catch {
          publish(bound, { type: 'host-error', client_id: clientId });
        } finally {
          bound.pending.delete(clientId);
        }
      }

      function recordDiagnostic(bound, job, requestId, diagnostic) {
        if (bound.signal.aborted || !isUuid(job?.conversationId) || !diagnosticStages.has(diagnostic?.stage)
            || !diagnosticOutcomes.has(diagnostic?.outcome)) return;
        const { stage, outcome, durationMs } = diagnostic;
        const row = {
          time: new Date().toISOString(), stage, outcome, requestId,
          ...(isUuid(job.sourceId) ? { sourceId: job.sourceId } : {}),
          ...(Number.isSafeInteger(durationMs) && durationMs >= 0 ? { durationMs } : {}),
        };
        if (stage === 'model') {
          for (const key of ['modelProvider', 'modelId']) {
            const value = diagnostic[key];
            if (typeof value === 'string' && diagnosticIdentifier.test(value) && !diagnosticCredentialPrefix.test(value)) {
              row[key] = value;
            }
          }
          if (diagnostic.modelSelectionSource === 'session' || diagnostic.modelSelectionSource === 'default') {
            row.modelSelectionSource = diagnostic.modelSelectionSource;
          }
          if (diagnosticFinishReasons.has(diagnostic.finishReason)) row.finishReason = diagnostic.finishReason;
          if (outcome === 'unparseable' && diagnosticResponseIssues.has(diagnostic.responseIssue)) {
            row.responseIssue = diagnostic.responseIssue;
            if (row.responseIssue === 'schema-mismatch' && diagnosticSchemaIssues.has(diagnostic.schemaIssue)) {
              row.schemaIssue = diagnostic.schemaIssue;
            }
          }
        }
        bound.diagnostics.push({ conversationId: job.conversationId, row });
        if (bound.diagnostics.length > diagnosticLimit) bound.diagnostics.shift();
      }

      async function collaborate(bound, requestId, job) {
        if (bound.collaborationRequests.has(requestId)) return;
        const started = performance.now();
        const record = diagnostic => recordDiagnostic(bound, job, requestId, diagnostic);
        const done = outcome => record({ stage: 'host', outcome, durationMs: Math.round(performance.now() - started) });
        if (bound.state !== 'connected' || !bound.collaborate) {
          done('unready');
          publish(bound, { type: 'collaboration-result', requestId, result: { unavailable: true } });
          return;
        }
        bound.collaborationRequests.add(requestId);
        record({ stage: 'host', outcome: 'started' });
        try {
          const result = await bound.collaborate(job, requestId, record);
          const outcome = result?.unavailable || result == null ? 'unavailable'
            : result.confirmation ? 'needs-confirmation' : result.text === null ? 'declined' : 'success';
          done(outcome);
          publish(bound, { type: 'collaboration-result', requestId, result });
        } catch (error) {
          done(error?.name === 'TimeoutError' ? 'timeout' : error?.name === 'AbortError' ? 'cancelled' : 'unavailable');
          publish(bound, { type: 'collaboration-result', requestId, result: { unavailable: true } });
        } finally {
          bound.collaborationRequests.delete(requestId);
        }
      }

      async function saveDiagnostics(bound, { requestId, name, text }) {
        const respond = status => publish(bound, { type: 'save-diagnostics-result', requestId, status });
        if (!canSaveDiagnostics) return respond('unavailable');
        if (bound.diagnosticsSave) {
          if (bound.diagnosticsSave !== requestId) respond('failed');
          return;
        }
        if (window.navigator?.userActivation?.isActive === false) return respond('activation-required');
        const basename = typeof name === 'string' ? diagnosticFileName.exec(name) : null;
        if (!basename || typeof text !== 'string' || !text || text.length > maxDiagnosticFileBytes) {
          return respond('failed');
        }

        bound.diagnosticsSave = requestId;
        let url;
        let status = 'failed';
        try {
          const blob = new window.Blob([text], { type: 'application/json' });
          if (blob.size > maxDiagnosticFileBytes) return respond(status);
          const report = JSON.parse(text);
          if (report?.format !== 'nexus-club-diagnostics' || report.version !== 1 ||
              report.conversationId !== basename[1]) return respond(status);
          // The bridge keeps its strict legacy basename. Only the native suggestion
          // includes the verified report scope. Older combined reports have none.
          if (report.scope !== undefined) {
            const allowed = report.conversationId.startsWith('personal-')
              ? report.scope === 'personal'
              : report.scope === 'real-space' || report.scope === 'subspace';
            if (!allowed) return respond(status);
            name = name.replace('.json', `-${report.scope}.json`);
          }
          url = window.URL.createObjectURL(blob);
          const result = await fileActions.save({ url, name, mediaType: 'application/json', mode: 'saveAs' });
          if (result?.status === 'saved' || result?.status === 'cancelled') status = result.status;
        } catch {
          // The hosted panel only receives an outcome, with no local path or native error details.
        } finally {
          if (url) window.URL.revokeObjectURL(url);
          bound.diagnosticsSave = undefined;
        }
        respond(status);
      }

      function unbind(bound) {
        if (bound.signingOut) return;
        bound.signingOut = true;
        bound.networkReady = false;
        bound.networkPending = false;
        // A worker may still be running while ensureSession is pending.
        const sessionId = bound.sessionId ?? savedBookmark(bound);
        if (networkClient && sessionPattern.test(sessionId)) {
          bound.sessionId = sessionId;
          // Order the explicit sign-out itself, not the opening of its window.
          // Retransmissions keep this value, so they cannot revoke a later login.
          bound.generation = nextPanelGeneration();
          void networkClient(window, bound, 'network-unbind').catch(() => {});
        }
      }

      function detach(bound) {
        publish(bound, { type: 'detached' });
        binding = undefined;
        bound.controller.abort();
      }

      function receive({ source, origin, data }) {
        if (source !== frame.contentWindow || !origins.has(origin) || data?.channel !== personalAgentChannel
            || typeof data.accountId !== 'string' || !accountPattern.test(data.accountId)) return;

        if (data.type === 'hello') {
          const closing = data.signingOut === true;
          if (closing && data.pageId === undefined) return;
          if (data.pageId !== undefined) {
            if (typeof data.pageId !== 'string' || !uuidPattern.test(data.pageId)) return;
            if (binding?.pageId === data.pageId && binding.source === source && binding.origin === origin
                && binding.accountId === data.accountId) {
              if (closing) {
                // The iframe may disappear before it gets our first reply.
                publish(binding, { type: 'available', network: Boolean(networkClient) });
                unbind(binding);
                detach(binding);
              }
              return;
            }
            if (closing && binding) return;
          }
          binding?.controller.abort();
          const controller = new AbortController();
          binding = {
            generation: nextPanelGeneration(),
            source, origin, controller, signal: controller.signal, pending: new Set(), contextReads: new Map(),
            collaborationRequests: new Set(), diagnostics: [],
            accountId: data.accountId, channelId: window.crypto.randomUUID(), pageId: data.pageId,
            key: `nexus-club-personal-session:${data.accountId}`,
            state: supported ? 'unbound' : 'unavailable',
          };
          publish(binding, { type: 'available', binding: binding.state, diagnostics: true,
            ...(networkClient ? { network: true } : {}),
            ...(canSaveDiagnostics ? { saveDiagnostics: true } : {}),
            ...(pluginVersion === undefined ? {} : { pluginVersion }) });
          if (closing) {
            unbind(binding);
            detach(binding);
          } else if (supported && savedBookmark(binding) !== null) void connect(binding);
          return;
        }

        if (!binding || binding.origin !== origin || binding.source !== source
            || binding.accountId !== data.accountId || binding.channelId !== data.channelId) return;
        if (binding.signingOut && data.type !== 'detach') return;

        if (networkClient && binding.pageId && data.pageId === binding.pageId) {
          const bound = binding;
          if (data.type === 'network-grant' && bound.sessionId && bound.networkPending === true) {
            if (data.grant?.owner !== bound.accountId) {
              bound.networkPending = false;
              publish(bound, { type: 'network-error', code: 'unavailable' });
              return;
            }
            bound.networkPending = 'activating';
            void activateNetwork(bound, data.grant);
            return;
          }
          if (data.type === 'network-unbind') {
            unbind(bound);
            return;
          }
        }
        if (data.type === 'detach' && binding.pageId && data.pageId === binding.pageId) {
          detach(binding);
        } else if (data.type === 'attach') {
          void connect(binding);
        } else if (data.type === 'context-result' && binding.pageId && data.pageId === binding.pageId) {
          binding.contextReads.get(data.requestId)?.(data.result);
        } else if (data.type === 'collaboration-request' && binding.pageId && data.pageId === binding.pageId &&
                   isUuid(data.requestId)) {
          void collaborate(binding, data.requestId, data.job);
        } else if (data.type === 'diagnostics-request' && binding.pageId && data.pageId === binding.pageId &&
                   isUuid(data.requestId) && isUuid(data.conversationId)) {
          if (networkClient) {
            const bound = binding;
            const respond = result => publish(bound, {
              type: 'diagnostics-result', requestId: data.requestId,
              diagnostics: Array.isArray(result?.entries) && typeof result.ready === 'boolean'
                ? { state: bound.state, ready: result.ready, entries: result.entries,
                  ...(typeof result.truncated === 'boolean' ? { truncated: result.truncated } : {}) }
                : null,
            });
            if (!bound.sessionId) return respond(null);
            void Promise.resolve().then(() => networkClient(window, bound, 'network-diagnostics',
              { conversationId: data.conversationId })).then(respond, () => respond(null));
            return;
          }
          const diagnostics = {
            state: binding.state, ready: binding.state === 'connected' && Boolean(binding.collaborate),
            entries: binding.diagnostics.filter(entry => entry.conversationId === data.conversationId).map(entry => entry.row),
          };
          publish(binding, { type: 'diagnostics-result', requestId: data.requestId, diagnostics });
        } else if (data.type === 'save-diagnostics' && binding.pageId && data.pageId === binding.pageId &&
                   isUuid(data.requestId)) {
          void saveDiagnostics(binding, data);
        } else if (data.type === 'prompt' && typeof data.client_id === 'string'
                   && uuidPattern.test(data.client_id) && typeof data.text === 'string'
                   && data.text.trim() && data.text.length <= textPartSize) {
          void prompt(binding, data.client_id, data.text);
        }
      }

      window.addEventListener('message', receive);
      return () => {
        window.removeEventListener('message', receive);
        binding?.controller.abort();
        binding = undefined;
      };
    }

    function clubHostPost(window) {
      const endpoint = new URL('api/nexus-club-context', window.document.baseURI);
      const transport = window.__DSH_TRANSPORT__;
      const nativeFetch = transport?.fetch?.bind(transport);
      const page = new URL(window.location.href);
      const desktop = endpoint.protocol === 'dsh-app:' && endpoint.host === 'app';
      if (endpoint.protocol !== page.protocol || endpoint.host !== page.host ||
          endpoint.username || endpoint.password ||
          (!nativeFetch && !desktop && !['http:', 'https:'].includes(endpoint.protocol))) {
        throw new Error('Club context requires the Harness host connection.');
      }
      const send = nativeFetch ?? window.fetch.bind(window);

      return async (payload, requestSignal, includeStatus = false) => {
        requestSignal.throwIfAborted();
        const response = await send(endpoint.href, {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: requestSignal,
        });
        if (!response.ok && !includeStatus) {
          throw Object.assign(new Error(`Club context request failed (${response.status}).`), { status: response.status });
        }
        return includeStatus ? { status: response.status, body: await response.json() } : response.json();
      };
    }

    async function getClubWorkspaceId(window, signal) {
      const { workspaceId } = await clubHostPost(window)({ operation: 'workspace' }, signal);
      if (typeof workspaceId !== 'string' || !workspaceId || workspaceId.length > 128) {
        throw new Error('Harness did not return the Nexus Club workspace.');
      }
      return workspaceId;
    }

    async function networkClient(window, binding, operation, extra = {}, onProgress) {
      const { accountId, sessionId, origin } = binding
      const post = clubHostPost(window)
      const send = (op, args) => post({ ...args, operation: op, accountId, sessionId, origin, generation: binding.generation },
        op === 'network-unbind' ? AbortSignal.timeout(4000)
          : AbortSignal.any([binding.signal, AbortSignal.timeout(20000)]))
      if (operation === 'network-unbind') {
        const initId = binding.initialization?.id
        binding.initialization = undefined
        try {
          return await send(operation, { initId })
        } catch (error) {
          // Only retry this idempotent local operation, with the original page
          // generation. A new login may already have replaced it.
          if (error?.status < 500) throw error
          return send(operation, { initId })
        }
      }
      if (operation !== 'network-grant') return send(operation, extra)

      const attempt = binding.initialization = {}
      try {
        return await submitGrant(binding, attempt, send, extra, onProgress)
      } catch (error) {
        if (binding.initialization === attempt) binding.initialization = undefined
        throw error
      }
    }

    async function submitGrant(binding, attempt, send, extra, onProgress) {
      let after = 0, submit = false, submitted = 0, missed = 0
      while (true) {
        binding.signal.throwIfAborted()
        if (attempt !== binding.initialization) throw new Error('Club binding cancelled')
        const initId = attempt.id
        let result
        try {
          if (!initId) {
            result = await send('network-status', { start: true })
          } else if (submit) {
            submit = false
            submitted++
            result = await send('network-grant', { ...extra, initId })
          } else {
            result = await send('network-status', { initId, after })
          }
          missed = 0
        } catch (error) {
          // First check whether the host ever received this grant.
          if (binding.signal.aborted || error?.status < 500 || ++missed > 2) throw error
          await new Promise(resolve => setTimeout(resolve, 500 * missed))
          continue
        }
        if (!initId) {
          if (typeof result.initId !== 'string' || !result.initId) throw new Error('Invalid initialization ID')
          attempt.id = result.initId
          submit = true
          continue
        }
        if (result.outcome === 'missing' && submitted < 2) {
          submit = true
          continue
        }
        if (result.version) return result
        if (result.outcome === 'failed') {
          onProgress?.(result)
          throw new Error('Club initialization failed')
        }
        if (result.outcome === 'retrying' && result.attempt > after) {
          onProgress?.(result)
          after = result.attempt
        } else if (!['pending', 'retrying'].includes(result.outcome)) {
          throw new Error('Invalid initialization status')
        }
      }
    }

    function ClubIcon({ size = 16 } = {}) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false,
      }, h('rect', { x: 0, y: 0, width: 24, height: 24, rx: 5, fill: '#25272c' }),
      h('path', {
        d: 'M4.5 7.3c0-1.2 1.3-1.7 2.2-1L12 10.5l5.3-4.2c.9-.7 2.2-.2 2.2 1v9.4c0 1.2-1.3 1.7-2.2 1L12 13.5l-5.3 4.2c-.9.7-2.2.2-2.2-1V7.3Z',
        fill: '#fff',
      }));
    }

    function createPanel(session) {
      let frame;
      let parking;
      let unbind;
      let disposed = false;

      function releaseFrame() {
        unbind?.();
        unbind = undefined;
        frame?.remove();
        frame = undefined;
      }

      return {
        mount(slot) {
          if (disposed) return;
          const document = slot.ownerDocument;
          if (frame?.isConnected && typeof slot.moveBefore === 'function') {
            slot.moveBefore(frame, null);
          } else {
            releaseFrame();
            frame = document.createElement('iframe');
            frame.title = panelLabel;
            Object.assign(frame.style, panelSize, { display: 'block', border: '0' });
            frame.referrerPolicy = 'no-referrer';
            frame.setAttribute('sandbox',
              'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads');
            frame.setAttribute('allow', 'clipboard-write');
            unbind = mountPersonalAgent({
              frame, session, allowedOrigins, networkClient,
              getWorkspaceId: getClubWorkspaceId, pluginVersion,
            });
            frame.src = accountUrl;
            slot.append(frame);
          }
          return () => {
            if (frame?.parentNode !== slot) return;
            if (!slot.isConnected || typeof slot.moveBefore !== 'function') {
              releaseFrame();
              return;
            }
            if (!parking) {
              parking = document.createElement('div');
              parking.hidden = true;
              document.body.append(parking);
            }
            // A normal append would reload the iframe, interrupting its peer connection.
            parking.moveBefore(frame, null);
          };
        },
        dispose() {
          disposed = true;
          releaseFrame();
          parking?.remove();
          parking = undefined;
        },
      };
    }

    function ClubPanel({ panel }) {
      const slot = useRef(null);
      useLayoutEffect(() => panel.mount(slot.current), [panel]);
      return h('div', { ref: slot, style: panelSize });
    }

    return {
      inject: ['slots', 'remote', 'remote.session'],
      apply(ctx) {
        const panel = createPanel(ctx.remote.session);
        ctx.effect(() => () => panel.dispose());
        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: panelId }, () => h(ClubPanel, { panel }),
        ));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: panelId, order: 5, label: () => panelLabel }, ClubIcon,
        ));
      },
    };
  },
});
