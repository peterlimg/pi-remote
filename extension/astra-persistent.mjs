import { ASTRA_PERSISTENT } from '../src/shared.mjs';

const supported = model => model?.provider === 'openai-codex' && model.id === 'gpt-6.3-astra' && model.api === 'openai-codex-responses';
const refreshInterval = 12 * 60 * 60 * 1000;
const instructions = `Persistent mode is active. Work through the user's request to a verified result. Track unfinished work, investigate obstacles, and try other safe approaches before giving up. Anticipate useful follow-ups within the authorized scope. Ask when a decision or new authority is needed. Respect stop requests and any shorter time limit the user sets. Report progress during long work. Finish when the work is complete or genuinely blocked, without waiting out the budget.`;

export function registerAstraPersistent(pi, changed) {
  let mode, deadline;
  function publish(ctx, active) {
    mode = supported(ctx.model) ? active : undefined;
    deadline = undefined;
    const showOff = mode === false && process.env.PI_REMOTE_WORKER === '1';
    ctx.ui.setStatus(ASTRA_PERSISTENT, mode ? 'Persistent' : showOff ? 'Off' : undefined);
    changed(mode);
  }
  function restore(_event, ctx) {
    const entry = ctx.sessionManager.getBranch().findLast(item => item.type === 'custom' && item.customType === ASTRA_PERSISTENT);
    publish(ctx, entry?.data === true);
  }
  function set(ctx, active) {
    if (active && !supported(ctx.model)) throw new Error('Persistent mode requires GPT-6.3 Astra on OpenAI Codex.');
    if (active !== !!mode) pi.appendEntry(ASTRA_PERSISTENT, active);
    publish(ctx, active);
  }
  pi.on('session_start', restore);
  pi.on('session_tree', restore);
  pi.on('model_select', (event, ctx) => {
    if (event.source !== 'restore') set(ctx, false);
  });
  pi.on('thinking_level_select', (_event, ctx) => { if (mode) set(ctx, false); });
  pi.registerCommand(ASTRA_PERSISTENT, {
    description: 'Turn GPT-6.3 Astra Persistent mode on or off',
    handler(args, ctx) {
      if (!['on', 'off'].includes(args.trim())) throw new Error(`Usage: /${ASTRA_PERSISTENT} on|off`);
      set(ctx, args.trim() === 'on');
    }
  });
  pi.on('agent_settled', () => { deadline = undefined; });
  pi.on('before_provider_request', ({ payload }, ctx) => {
    if (!mode || !supported(ctx.model) || payload.model !== ctx.model.id || !Array.isArray(payload.input)) return;
    const now = Date.now();
    if (!deadline || now >= deadline - refreshInterval) deadline = now + 2 * refreshInterval;
    const text = `${instructions}\nThe 24-hour budget refreshes every 12 hours. Deadline: ${new Date(deadline).toISOString()}. Current time: ${new Date(now).toISOString()}.`;
    // Pi can override the request effort with later configuration updates in the transcript.
    const input = payload.input.filter(item => item.type !== 'configuration_update' || !item.reasoning?.effort);
    input.push({ role: 'developer', content: [{ type: 'input_text', text }] });
    return { ...payload, input, reasoning: { effort: 'disabled', context: 'all_turns' } };
  });
  return { set, get mode() { return mode; } };
}
