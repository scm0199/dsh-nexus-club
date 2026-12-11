const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const maxMessages = 6;
const maxSourceLength = 4000;
const maxAnswerLength = 500;
const maxOutputLength = 4096;
const maxInstructionLength = 8000;
const diagnosticIdentifier = /^(?=.{1,96}$)[a-z0-9][a-z0-9._-]*(?:[/:][a-z0-9][a-z0-9._-]*)*$/i;
const credentialPrefix = /(?:^|[/:])(?:sk[-_]|rk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|eyJ)/i;
const finishReasons = new Set(['stop', 'tool-calls', 'max-tokens', 'aborted', 'error']);

function modelDiagnosticId(value) {
  return typeof value === 'string' && diagnosticIdentifier.test(value) && !credentialPrefix.test(value)
    ? value : undefined;
}

function isId(value) {
  return typeof value === 'string' && uuid.test(value);
}

function isText(value, limit) {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0;
}

function hasKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function normalizeJob(job) {
  const keys = ['instruction', 'conversationId', 'sourceId', 'messages'];
  if (job?.question !== undefined) keys.push('question');
  if (!hasKeys(job, keys) || !isText(job.instruction, maxInstructionLength) || !isId(job.conversationId)
      || !isId(job.sourceId) || !Array.isArray(job.messages)
      || job.messages.length < 1 || job.messages.length > maxMessages
      || (job.question !== undefined && !isText(job.question, maxAnswerLength))) {
    throw new Error('Invalid Club collaboration request.');
  }
  if (job.messages.some(message => !hasKeys(message, ['id', 'side', 'text']) || !isId(message.id)
      || !['self', 'peer'].includes(message.side) || !isText(message.text, maxSourceLength))) {
    throw new Error('Invalid Club collaboration messages.');
  }
  const ids = new Set(job.messages.map(message => message.id));
  if (ids.size !== job.messages.length || !ids.has(job.sourceId)) {
    throw new Error('Club collaboration source is unavailable.');
  }
  return {
    source_id: job.sourceId,
    messages: job.messages.map(({ id, side, text }) => ({ id, side, text })),
    ...(job.question === undefined ? {} : { question: job.question }),
  };
}

export function createClubCollaborator(ctx) {
  return async function collaborate({ job, sessionId, signal, onDiagnostic }) {
    const started = performance.now();
    let outcome = 'invalid-request';
    let deadline;
    let modelSelectionSource;
    let modelProvider;
    let modelId;
    let finishReason;
    try {
      const input = normalizeJob(job);
      deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
      deadline.throwIfAborted();
      outcome = 'provider-error';
      const sessionSelection = ctx.agents.get(sessionId)?.model.current();
      modelSelectionSource = sessionSelection == null ? 'default' : 'session';
      const selection = sessionSelection ?? ctx.agentDefaultModel.currentSelection();
      const call = await ctx.llm.prepareCall({ ...selection, maxTokens: 400 }, deadline, (controls, model) => {
        const canDisableReasoning = model.reasoning?.efforts.some(effort => effort.id === 'off');
        return canDisableReasoning ? { ...controls, reasoningEffort: 'off' } : controls;
      });
      // The resolved config is bound to the same adapter registration as stream().
      modelProvider = modelDiagnosticId(call.config.provider);
      modelId = modelDiagnosticId(call.config.model);
      const options = {
        ...call.config,
        system: job.instruction,
        messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(input) }] }],
        tools: [],
        signal: deadline,
      };
      let output = '';
      const stream = call.stream(options);
      finishReason = 'missing';
      for await (const chunk of stream) {
        deadline.throwIfAborted();
        if (chunk.type === 'text-delta') output += chunk.text;
        if (chunk.type === 'finish') {
          const kind = chunk.reason?.kind;
          finishReason = finishReasons.has(kind) ? kind : 'other';
        }
        if (output.length > maxOutputLength) {
          outcome = 'unparseable';
          throw new Error('Club collaboration response is too long.');
        }
      }
      deadline.throwIfAborted();
      outcome = finishReason === 'error' ? 'provider-error' : 'incomplete';
      if (finishReason !== 'stop') throw new Error('Club collaboration model call did not finish.');
      outcome = 'unparseable';
      let response;
      try {
        const text = output.trim();
        const fencedJson = /^```(?:json)?\s*\r?\n([\s\S]+)\r?\n```$/i.exec(text);
        response = JSON.parse(fencedJson?.[1] ?? text);
      } catch {
        throw new Error('Invalid Club collaboration response.');
      }
      const keys = Object.hasOwn(response ?? {}, 'confirmation') ? ['text', 'confirmation'] : ['text'];
      if (!hasKeys(response, keys) || (response.text !== null && !isText(response.text, maxAnswerLength)) ||
          (response.confirmation != null && (response.text !== null ||
            !['commitment', 'answer'].includes(response.confirmation)))) {
        throw new Error('Invalid Club collaboration response.');
      }
      outcome = response.confirmation ? 'needs-confirmation' : response.text === null ? 'declined' : 'success';
      return { text: response.text?.trim() ?? null, confirmation: response.confirmation ?? null };
    } finally {
      if (deadline?.aborted) outcome = deadline.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
      onDiagnostic?.({
        stage: 'model', outcome, durationMs: Math.round(performance.now() - started),
        ...(modelSelectionSource ? { modelSelectionSource } : {}),
        ...(finishReason ? { finishReason } : {}),
        ...(modelProvider ? { modelProvider } : {}),
        ...(modelId ? { modelId } : {}),
      });
    }
  };
}
