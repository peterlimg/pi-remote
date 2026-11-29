import { realpathSync, lstatSync } from 'node:fs';
import { resolve, relative, join, dirname } from 'node:path';
import { parseTaskInput } from '../src/task-input.mjs';
import { EXTENSION_INPUT, isInsideDir, TASK_EVENT_PREFIX } from '../src/shared.mjs';
import { callCoordinatorHost, extendPrompt, scrubWorkerEnv, toolResult } from './host-rpc.mjs';
import { coordinatorGuidance, registerTasks, taskContext } from './session-coordinator.mjs';

export default async function workerExtension(pi) {
  const role = process.env.PI_REMOTE_COORDINATOR_ROLE, token = process.env.PI_REMOTE_COORDINATOR_TOKEN;
  const origin = process.env.PI_REMOTE_COORDINATOR_URL, privateDir = realpathSync(process.env.PI_REMOTE_COORDINATOR_DATA);
  if (!['coordinator', 'worker', 'coder'].includes(role) || !token || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin || '')) {
    throw new Error('This extension requires a host-owned coordinator session.');
  }
  const workspaceRoot = process.env.PI_REMOTE_WORKSPACE_ROOT;
  scrubWorkerEnv();
  const coding = role === 'coder';
  const allowed = role === 'coordinator' ? ['remote_tasks'] : ['read', 'grep', 'find', 'ls', ...(coding ? ['edit', 'write', 'bash'] : []), 'task_report'];
  if (coding) {
    const { createBashTool } = await import('@earendil-works/pi-coding-agent');
    pi.registerTool(createBashTool(process.cwd(), {
      spawnHook: ({ command, cwd, env }) => ({
        command, cwd,
        env: Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('PI_REMOTE_')))
      })
    }));
  }
  const call = (input, signal, id) => callCoordinatorHost(origin, { Authorization: 'Bearer ' + token }, input, signal, id);
  let reported = false, generation;
  const inside = (path, dir) => isInsideDir(path, dir, { allowEqual: true });
  if (role === 'coordinator') registerTasks(pi, call);
  else pi.registerTool({
    name: 'task_report', label: 'Report to coordinator', exposure: 'direct', executionMode: 'sequential',
    description: 'Persist a question or final result for your assigned task and return it to the owning coordinator. Include evidence and unresolved limits. A question waits for an explicit reply. This tool ends the current turn; do not continue working after reporting.',
    parameters: { type: 'object', properties: {
      kind: { type: 'string', enum: ['question', 'result'] }, text: { type: 'string', minLength: 1, maxLength: 10000 }
    }, required: ['kind', 'text'], additionalProperties: false },
    async execute(id, input, signal, _update, context) {
      const value = await call({ ...input, generation }, signal, id); reported = true;
      if (context.model?.provider === 'claude-sdk') {
        pi.setActiveTools([]);
        return toolResult(value);
      }
      return { ...toolResult(value), terminate: true };
    }
  });
  pi.on('session_start', () => pi.setActiveTools(allowed));
  pi.on('input', (event, ctx) => {
    reported = false;
    if (role === 'coordinator' && event.text.startsWith(TASK_EVENT_PREFIX)) {
      pi.appendEntry(EXTENSION_INPUT, { text: event.text }); ctx.ui.setStatus(EXTENSION_INPUT, event.text);
    }
  });
  pi.on('context', async event => {
    if (role === 'coordinator' || reported) return;
    const input = event.messages.filter(message => message.role === 'user').map(message => parseTaskInput(typeof message.content === 'string' ? message.content : message.content?.filter(part => part.type === 'text').map(part => part.text).join('\n'))).findLast(Boolean);
    if (!input) return;
    generation = input.generation;
    await call({ kind: 'receipt', generation, inputIds: input.inputIds }, undefined, 'receipt:' + generation);
  });
  pi.on('tool_call', async (event, ctx) => {
    if (!allowed.includes(event.toolName)) return { block: true, reason: 'This session cannot use that tool.' };
    if (role === 'coordinator') return;
    if (reported) return { block: true, reason: 'The task has reported. Wait for a new instruction.', terminate: true };
    const snapshot = await call();
    if (snapshot.protocol === 2 && (!generation || snapshot.generation !== generation || snapshot.state !== 'working')) return { block: true, reason: 'This execution attempt is no longer current. Wait for the coordinator.', terminate: true };
    if (event.toolName === 'task_report' || coding && event.toolName === 'bash') return;
    try {
      const root = realpathSync(coding ? workspaceRoot : ctx.cwd);
      const path = resolve(root, (event.input.path || '.').replace(/^@/, ''));
      let ancestor = path;
      if (coding && event.toolName === 'write') {
        while (true) {
          try { lstatSync(ancestor); break; }
          catch (error) { if (error.code !== 'ENOENT' || ancestor === dirname(ancestor)) throw error; ancestor = dirname(ancestor); }
        }
      }
      const target = resolve(realpathSync(ancestor), relative(ancestor, path));
      if (coding && ['edit', 'write'].includes(event.toolName) && target === join(root, '.git')) return { block: true, reason: 'Do not change the worktree ownership file.' };
      if (!inside(target, root) || inside(target, privateDir) || ['grep', 'find'].includes(event.toolName) && inside(privateDir, target)) {
        return { block: true, reason: coding ? 'File tools may access only the assigned worktree, excluding private host data.' : 'Read-only workers may inspect only their project, excluding private host data.' };
      }
    } catch { return { block: true, reason: 'The requested project path is unavailable.' }; }
  });
  pi.on('before_agent_start', async (event, context) => {
    pi.setActiveTools(allowed);
    const snapshot = await call();
    const durable = role !== 'coordinator' && context.model?.provider === 'claude-sdk'
      ? { role, coordinatorId: snapshot.coordinatorId, task: { id: snapshot.task.id, title: snapshot.task.title, instruction: snapshot.task.instruction, kind: snapshot.task.kind } } : snapshot;
    const section = role === 'coordinator'
      ? 'This is a legacy restricted coordinator. You have only remote_tasks, not shell or editing tools.\n' + coordinatorGuidance + '\n\nDurable task context:\n' + JSON.stringify(taskContext(snapshot))
      : coding ? [
        'You are a coding worker in an isolated Git worktree assigned by your coordinator. Make only the requested changes and run focused checks. Preserve existing error handling and validation.',
        'Read relevant project instructions, but only the coordinator integrates, commits or pushes the result. Do not change branches, other worktrees, Git configuration, private host data, or shared services. Do not delegate or install software without explicit authorization.',
        'Shell commands run on the trusted host, not in an OS sandbox. Stay inside your assigned worktree and task. Never print credentials or environment secrets. Ask the coordinator when additional authority or a decision is needed; never approve permission dialogs automatically.',
        'Use task_report question for a blocking decision, or result after edits and checks finish. Report changed files, commands and results, and unverified risks. Reporting ends this turn; wait for another explicit instruction.'
      ].join('\n') + '\n\nDurable task context:\n' + JSON.stringify(durable) : [
        'You are an independent, read-only Pi worker assigned by a Pi Remote coordinator. Your task and latest status are below.',
        'Inspect only this project with read, grep, find and ls. Do not edit files, run commands, install anything, access private host data, or delegate.',
        'Use task_report with kind question when you need a decision, or result when your assignment is complete. Include useful findings, file references, and what remains unverified.',
        'A question does not grant permission. After reporting, stop this turn and wait for an explicit reply. Never claim that tests ran or changes were applied.'
      ].join('\n') + '\n\nDurable task context:\n' + JSON.stringify(durable);
    return extendPrompt(event, section);
  });
}
