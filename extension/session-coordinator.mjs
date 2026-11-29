import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, dataDir } from '../src/config.mjs';
import { sessionKey, sessionCapability } from '../src/locks.mjs';
import { loadedClaudeWorkerSource } from '../src/task-provider.mjs';
import { callCoordinatorHost, extendPrompt, toolResult } from './host-rpc.mjs';

export const coordinatorGuidance = [
  'The user gives all instructions and replies in this main conversation. Worker logs are read-only inspection views. Never ask the user to enter a worker session to answer it or give it commands.',
  'Choose whether to use remote_tasks within the authorized task. Explicit worker requests are not required. Keep quick or tightly dependent work inline; delegate useful independent investigations or bounded coding tasks only when the benefit outweighs extra model usage and coordination.',
  'For non-trivial work, use the coordinate-work skill when available before deciding how to split the task. Honor requests to keep work inline or use no workers. Briefly announce useful delegation rather than asking for delegation permission each time. A question does not authorize edits; a worker report or mention does not authorize new work.',
  'Keep this conversation available. Assign returns after dispatch; do not wait for a worker to finish before answering another user message. Carry the user’s goals and relevant constraints into every assignment.',
  'Inspect worker questions, resolve routine clarifications from existing instructions, and present only missing user decisions here. Relay answers with remote_tasks message to the intended task. Clarify ambiguous references rather than guessing.',
  'Inspect complete reports before summarizing or accepting them. Review their evidence, accept a supported result, and synthesize useful findings here. Idle is not proof of completion, and a report is not permission for new work.',
  'Worker follow-ups are durable and wait for the current turn to settle. Do not describe a queued instruction as already applied. Safe recovery reuses the session/worktree, never blindly repeats tools. Inspect blocked recovery before using recover; unresolved tool effects remain blocked.',
  'Address follow-ups and Stop to explicit task IDs. Stopping your response does not stop workers. Never approve permission dialogs automatically or replay an uncertain dispatch or notification.',
  'Investigation workers remain read-only. For authorized development work, assign kind code. Coding workers edit and run checks in separate Git worktrees on this trusted host, not an OS sandbox. Carry all relevant project instructions into their assignment. Never delegate private host access or work outside the assignment.',
  'Inspect a returned coding result and review its entire diff, then use integrate with the exact review revision. Integration applies the reviewed patch to the parent repository without committing or pushing. Resolve conflicts through this conversation. Never integrate an unread or truncated diff. Accept is for investigation results. Integrated coding tasks are finished; use a new assignment for further changes.',
  'Workers cannot delegate. Your own tools and permissions are unchanged. Speak briefly, report evidence accurately, and do not expose private reasoning.'
].join('\n');

export const taskContext = snapshot => snapshot.tasks.slice(-30).map(({ id, title, kind, state, question, result, delivery, workspace }) => ({ id, title, kind, state, question: !!question, result: !!result, delivery, workspace }));

export function registerTasks(pi, call) {
  pi.registerTool({
    name: 'remote_tasks', label: 'Background workers', exposure: 'direct', executionMode: 'sequential',
    description: 'Delegate bounded investigations or user-authorized coding work when useful within the current task; an explicit worker request is not required. Keep quick or dependent work inline and honor no-workers requests. Assign kind code for edits and checks in a separate Git worktree. Inspect returns the code diff and revision; review it completely before integrate with that revision. Integration applies only that patch, without commit or push. List tasks, assign workers, inspect reports, queue task-specific instructions, stop one task, or accept a reviewed result. Safe interruptions recover automatically with at most two attempts. Use recover to recheck a blocked task after inspection. For interrupted integration, recover requires its inspected revision and only checks whether that patch is present. Assign returns immediately after dispatch. At most two tasks may be active. The optional worker model must be an available native Pi or enabled Claude SDK provider/model; the parent session model does not change.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['list', 'assign', 'inspect', 'message', 'stop', 'accept', 'integrate', 'recover'] },
      taskId: { type: 'string', maxLength: 100 }, title: { type: 'string', maxLength: 120 },
      instruction: { type: 'string', maxLength: 8000 }, text: { type: 'string', maxLength: 10000 },
      model: { type: 'string', maxLength: 500 }, kind: { type: 'string', enum: ['investigation', 'code'] },
      revision: { type: 'string', minLength: 40, maxLength: 64 }
    }, required: ['action'], additionalProperties: false },
    async execute(id, input, signal, _update, context) {
      const sdk = input.action === 'assign' && (input.model || (context.model && context.model.provider + '/' + context.model.id))?.startsWith('claude-sdk/');
      if (input.kind === 'code' || sdk) {
        const host = await call(undefined, signal, id, context);
        if (input.kind === 'code' && !host.supportsCodingWorkers) throw new Error('The host needs the coding-worker update before assigning code.');
        if (sdk && !host.supportsSdkWorkers) throw new Error('The host needs the Claude SDK worker update before assigning this model.');
      }
      if (sdk) {
        const providerExtension = loadedClaudeWorkerSource(pi.getCommands());
        if (!providerExtension) throw new Error('Claude SDK workers need pi-claude-sdk 0.1.1 or newer loaded in this parent. Update the package and reload the session.');
        input = { ...input, providerExtension };
      }
      return toolResult(await call(input, signal, id, context));
    }
  });
}

function sessionAccess(context) {
  try {
    const file = context.sessionManager.getSessionFile();
    if (!file) throw new Error('No saved session');
    const dir = dataDir(), id = sessionKey(file), lock = JSON.parse(readFileSync(join(dir, 'locks', id + '.json'), 'utf8'));
    if ((lock.kind === 'rpc' ? lock.workerPid : lock.pid) !== process.pid || sessionKey(lock.file) !== id || !lock.nonce) throw new Error('Session owner changed');
    const config = loadConfig(dir);
    return {
      origin: 'http://127.0.0.1:' + config.port,
      headers: { Authorization: 'Bearer ' + sessionCapability(config.bridgeToken, id, lock.nonce), 'X-Pi-Remote-Session': id }
    };
  } catch {
    throw new Error('This session has no active Pi Remote connection. Reload its Pi Remote extension or resume it from the phone.');
  }
}

export function registerSessionCoordinator(pi) {
  const call = (input, signal, id, context) => {
    const { origin, headers } = sessionAccess(context);
    return callCoordinatorHost(origin, headers, input, signal, id);
  };
  registerTasks(pi, call);
  pi.on('before_agent_start', async (event, context) => {
    let snapshot;
    try { snapshot = await call(undefined, undefined, undefined, context); } catch { return; }
    const models = context.modelRegistry.getAvailable().filter(model => model.provider !== 'claude-sdk').slice(0, 8).map(model => model.provider + '/' + model.id);
    const sdkModels = snapshot.supportsSdkWorkers && loadedClaudeWorkerSource(pi.getCommands())
      ? context.modelRegistry.getAvailable().filter(model => model.provider === 'claude-sdk').map(model => model.provider + '/' + model.id) : [];
    const modelGuidance = 'Workers inherit your native Pi or enabled Claude SDK model unless you specify another. Other extension-only providers need an explicitly selected supported worker model. Ask before choosing a different worker model unless the user already authorized it. Available native worker models: ' + models.join(', ') + (sdkModels.length ? '. Available Claude SDK worker models: ' + sdkModels.join(', ') : '');
    return extendPrompt(event, coordinatorGuidance + (snapshot.supportsCodingWorkers ? '' : '\nThis host has not enabled coding workers. Assign read-only investigations only.') + '\n' + modelGuidance + '\n\nDurable task context:\n' + JSON.stringify(taskContext(snapshot)));
  });
}
