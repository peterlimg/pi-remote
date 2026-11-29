import { parseTaskInput, TASK_INPUT } from './task-input.mjs';

const MUTATING_TOOLS = new Set(['edit', 'write', 'bash']);

export function analyzeTaskRecovery({ cwd, complete, messages }) {
  const recorded = new Map(), calls = new Map(), results = new Set(), failedTools = [];
  let generation, duplicate = false, invalid = false;
  for (const message of messages) {
    if (message.role === 'user') {
      const input = parseTaskInput(message.text);
      if (input) {
        generation = input.generation;
        for (const item of input.messages) {
          if (recorded.has(item.id)) duplicate = true;
          recorded.set(item.id, item.text);
        }
      } else if (generation || message.text.startsWith(TASK_INPUT)) invalid = true;
    }
    if (message.role === 'assistant') {
      for (const call of message.toolCalls) {
        if (typeof call.id !== 'string' || !call.id || calls.has(call.id)) invalid = true;
        calls.set(call.id, { id: call.id, name: call.name, generation });
      }
    }
    if (message.role === 'toolResult') {
      const call = calls.get(message.toolCallId);
      if (!call || results.has(message.toolCallId) || call.name !== message.toolName) invalid = true;
      results.add(message.toolCallId);
      if (message.isError && MUTATING_TOOLS.has(call?.name)) failedTools.push(call);
    }
  }
  return {
    cwd,
    recorded: [...recorded.keys()],
    bodies: [...recorded].map(([id, text]) => ({ id, text })),
    duplicate,
    invalid,
    complete,
    pendingTools: [...calls.values()].filter(call => !results.has(call.id)),
    failedTools
  };
}
