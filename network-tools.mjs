// Adapts one authenticated Network binding to one live DSH Agent. No account
// selector, storage path or service URL is supplied by the model.
function parameter({ type, description, enum: choices, items }) {
  // DSH accepts a subset of JSON Schema. Network validates the original
  // schema (including closed object keys and non-empty text) on every call.
  // The DSH parameter DSL represents nullable types as oneOf. Optional
  // fields must still be omittable; passing null is a separate choice.
  if (Array.isArray(type)) {
    return {
      oneOf: type.map(t => t === 'null' ? { type: t }
        : parameter({ type: t, enum: choices?.filter(value => value !== null), items })),
      ...(description && { description }),
    }
  }
  return {
    type,
    ...(description && { description }),
    ...(choices && { enum: choices }),
    ...(items && { items: parameter(items) }),
  }
}

export function registerNetworkTools(agent, { defineTool, catalog, invoke }) {
  const disposers = []
  let active = true
  function dispose() {
    active = false
    while (disposers.length) disposers.pop()()
  }
  try {
    for (const { name, description, inputSchema } of catalog) {
      if (!/^nexus_[a-z_]+$/.test(name)) throw new Error('Invalid Network tool name')
      const parameters = Object.fromEntries(Object.entries(inputSchema.properties).map(
        ([key, spec]) => [key, { ...parameter(spec), ...(inputSchema.required.includes(key) && { required: true }) }],
      ))
      const tool = defineTool({
        name, description, parameters,
        output: {
          schema: { type: 'object', additionalProperties: true },
          render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }],
        },
        async execute(args, exec) {
          if (!active || exec.agent !== agent) throw new Error('Network binding unavailable')
          exec.signal.throwIfAborted()
          let response
          try {
            response = await invoke({ name, arguments: args }, exec.signal, exec.callId)
          } catch {
            exec.signal.throwIfAborted()
            throw new Error('Network service unavailable')
          }
          exec.signal.throwIfAborted()
          if (!active) throw new Error('Network binding ended')
          if (response?.ok !== true) {
            throw new Error(response?.error?.message ?? 'Network tool unavailable')
          }
          return response.result
        },
      })
      disposers.push(agent.ctx.tools.register(tool))
    }
    return dispose
  } catch (error) {
    dispose()
    throw error
  }
}
