import { createHash } from 'node:crypto';

export const toolResult = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }], details: value });

export function extendPrompt(event, section) {
  if (event.systemPromptOptions?.sections && !event.systemPromptOptions.forceSystemPrompt) {
    event.systemPromptOptions.sections.pi_remote_coordination = section;
  } else {
    return { systemPrompt: event.systemPrompt + '\n\n' + section };
  }
}

export function scrubWorkerEnv() {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('PI_REMOTE_') && !['PI_REMOTE_WORKER', 'PI_REMOTE_COORDINATOR_ROLE'].includes(name)) {
      delete process.env[name];
    }
  }
}

export async function callCoordinatorHost(origin, headers, input, signal, toolCallId) {
  const signals = [AbortSignal.timeout(input ? 30000 : 3000)];
  if (signal) signals.push(signal);
  let result;
  try {
    const response = await fetch(origin + '/_pi/coordinator', {
      method: input ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.any(signals),
      headers: { ...headers, ...(input ? { 'Content-Type': 'application/json' } : {}) },
      ...(input ? { body: JSON.stringify({ ...input, requestId: createHash('sha256').update(toolCallId).digest('hex') }) } : {})
    });
    result = await response.json();
  } catch {
    throw new Error('Cannot reach the coordinator host. Inspect existing tasks before repeating an action.');
  }
  if (!result.ok) throw new Error(result.error || 'Coordinator action failed. Inspect the task before retrying.');
  return result.value;
}
