import WebSocket from 'ws';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadConfig, dataDir, send, parseObject, saveConnection } from '../src/config.mjs';
import { acquireSessionLock, sessionKey } from '../src/locks.mjs';
import { registerAstraPersistent } from './astra-persistent.mjs';
import { registerSessionCoordinator } from './session-coordinator.mjs';
import { branchMessages, lastPromptTime, omittedMessages, usageTotals, EXTENSION_INPUT, takeText } from '../src/catalog.mjs';
import { initialState, applyEvent, noteExtensionInput } from '../src/state.mjs';
import { sessionTitle, registerSessionTitles } from '../src/session-title.mjs';
import { CommandJournal, validateCommand, commandList, modelList } from '../src/commands.mjs';
import { ensureHost, stopHost, hostStatus, handoffSession } from '../src/control.mjs';
import { pairingUrl, pairingQr, pairingLines, mobileUrl, requestPairingCode } from '../src/pairing.mjs';
import { progressWidget, wakeHint, connectionScreen, opentunnelInstalled, installOpentunnel, openTunnel, deploymentScreen, checkRelay, progress, relayGone, fullScreen } from '../src/setup.mjs';
import { MAX_WS_PAYLOAD, TASK_EVENT_PREFIX } from '../src/shared.mjs';
import { MAX_IMAGE_BYTES } from '../web/images.js';

export default function remoteExtension(pi: any, { verifyPhoneLogin }: any = {}) {
  let ctx: any, socket: any, state: any, lock: any;
  let retry: any, flush: any, generation = 0, stopped = true, enabled = false;
  let journal: any;
  const instanceId = randomUUID(), remoteInputs: string[] = [];
  let controlling = false;
  const resetHistory = () => {
    if (!state || !ctx) return;
    const messages = branchMessages(ctx.sessionManager.getBranch(), (x: any) => x.message.role + ':' + (x.message.timestamp ?? x.id) + ':' + (x.message.toolCallId || ''));
    const firstRequest = messages.find((x: any) => x.role === 'user');
    state.title = sessionTitle(pi.getSessionName?.(), firstRequest ? [firstRequest] : []);
    state.messages = messages.slice(-100);
    state.lastPromptAt = lastPromptTime(messages, state.lastPromptAt);
    state.historyTruncated = messages.length > 100;
    state.model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined; state.modelName = ctx.model?.name;
    state.thinkingLevel = pi.getThinkingLevel?.() ?? ctx.thinkingLevel;
    state.persistentMode = persistent.mode;
    state.contextUsage = ctx.getContextUsage?.();
    state.revision++;
  };
  const publish = () => {
    if (!state || !enabled || stopped) return;
    state.title = pi.getSessionName?.() || state.title;
    if (flush) return;
    flush = setTimeout(() => {
      flush = undefined;
      if (state && enabled && !stopped) {
        // Terminal extensions lack retry events; Pi's durable omission identifies the retry attempt.
        const failed = state.messages.find((message: any) => message.id === state.pendingReply);
        if (failed) {
          const branch = ctx.sessionManager.getBranch();
          const entry = branch.findLast((row: any) => row.type === 'message' && row.message.role === 'assistant' && row.message.timestamp === failed.timestamp);
          if (entry && omittedMessages(branch).get(entry.id)) applyEvent(state, { type: 'auto_retry_start' });
        }
        state.contextUsage = ctx.getContextUsage?.();
        send(socket || {}, { type: 'snapshot', state });
      }
    }, 80);
  };
  const persistent = registerAstraPersistent(pi, (mode: boolean | undefined) => {
    if (state) { state.persistentMode = mode; state.revision++; publish(); }
  });
  registerSessionTitles(pi, (title: string) => {
    if (state) { state.title = title; state.revision++; publish(); }
  });
  // Only the input event tells an extension's prompt from the user's; record it for saved history.
  pi.on('input', (event: any, context: any) => {
    if (event.source === 'extension' && takeText(remoteInputs, event.text)) return;
    if (event.source !== 'extension' && !event.text.startsWith(TASK_EVENT_PREFIX)) return;
    pi.appendEntry(EXTENSION_INPUT, { text: event.text });
    // A host worker has no bridge socket; RPC status updates are its channel to the host.
    if (process.env.PI_REMOTE_WORKER === '1') {
      context.ui.setStatus(EXTENSION_INPUT, event.text); context.ui.setStatus(EXTENSION_INPUT, undefined);
    } else if (state) noteExtensionInput(state, event.text);
  });
  pi.on('before_agent_start', (event: any, context: any) => {
    if (process.env.PI_REMOTE_WORKER !== '1' && !enabled) return;
    let guidance = [
      'The user is reading Pi Remote on a phone. For tasks needing tools, write one short, plain-language sentence in assistant text before the first tool call. Say what you will check or do.',
      'During multi-step work, write a brief result or next-step update every few tool calls and before long commands such as tests. Do not wait for all tool work to finish before writing to the user.',
      'Keep progress updates to one short sentence. Do not expose private reasoning, dump commands, invent progress, or claim success before verification.',
      'Normally finish without a follow-up. If one specific next action is clearly useful and the user has not already requested it, you may end an English reply with "Would you like me to <action>?" on its own line. Keep the action under 70 characters. Pi Remote offers it as an editable draft. Never use this for approvals or choices.'
    ].join('\n');
    if (context.model?.provider === 'claude-sdk') {
      const branch = context.sessionManager.getBranch();
      const recorded = branch.map((entry: any) => entry.message).filter((message: any) => message?.role === 'system')
        .map((message: any) => (message.sections?.pi_remote_progress || (typeof message.content === 'string' ? message.content : ''))
          .match(/<pi_remote_progress>\n([\s\S]*?)\n<\/pi_remote_progress>/)?.[1]).findLast(Boolean);
      // SDK checkpoints freeze the prompt: retain recorded guidance and leave older conversations unchanged.
      if (recorded) guidance = recorded;
      else if (branch.some((entry: any) => entry.message?.role === 'assistant' && entry.message.provider === 'claude-sdk')) return;
    }
    if (event.systemPromptOptions?.sections && !event.systemPromptOptions.forceSystemPrompt) {
      event.systemPromptOptions.sections.pi_remote_progress = guidance;
    } else {
      // Older Pi versions do not support named prompt sections.
      return { systemPrompt: event.systemPrompt + '\n\n<pi_remote_progress>\n' + guidance + '\n</pi_remote_progress>' };
    }
  });
  pi.on('agent_end', (_event: any, context: any) => { if (!context.hasQueuedMessages?.()) remoteInputs.length = 0; });
  registerSessionCoordinator(pi);
  if (process.env.PI_REMOTE_WORKER === '1') return;
  const connect = (epoch: number) => {
    if (stopped || !enabled || generation !== epoch) return;
    const config = loadConfig();
    const ws = new WebSocket('ws://127.0.0.1:' + config.port + '/bridge', { maxPayload: MAX_WS_PAYLOAD });
    socket = ws;
    ws.on('open', () => {
      if (generation !== epoch || stopped) { ws.close(); return; }
      send(ws, { type: 'auth', token: config.bridgeToken, instanceId });
      send(ws, { type: 'register', state, owner: lock.owner });
    });
    ws.on('message', async (raw: any) => {
      try {
        const message = parseObject(raw);
        if (message.type === 'ready' && !stopped && enabled && generation === epoch) ctx.ui.setStatus('pi-remote', 'remote connected');
        if (message.type !== 'command') return;
        if (stopped || generation !== epoch || message.sessionId !== state.id) throw new Error('Session changed');
        if (message.command?.type === 'getCommands') {
          send(ws, { type: 'result', id: message.id, ok: true, value: { commands: commandList(pi.getCommands?.()) } });
          return;
        }
        if (message.command?.type === 'getUsage') {
          const contextUsage = ctx.getContextUsage?.();
          let provider: any = {};
          if (message.command.includeProvider) {
            const commandName = ctx.model?.provider === 'claude-sdk' ? 'claude-usage' : 'usage';
            const command = pi.getCommands?.().find((item: any) => item.name === commandName && item.source === 'extension');
            if (!command?.sourceInfo?.path) provider.providerMessage = 'No provider usage extension is installed in this session.';
            else try {
              // shortcut: reuse pi-usage's exported queries until Pi has read-only command invocation.
              const usage = await import(command.sourceInfo.path);
              if (!usage.adapterForProvider || !usage.resolveUsageAuth || !usage.queryProviderUsage || !usage.formatUsageReport) {
                provider.providerMessage = 'Update the provider usage extension and reload this Pi terminal to check account limits.';
              } else {
                const context = ctx, adapter = usage.adapterForProvider(context.model?.provider);
                if (!adapter) provider.providerMessage = 'The usage extension does not report account limits for this provider.';
                else {
                  const signal = AbortSignal.timeout(10000), auth = await usage.resolveUsageAuth(context, adapter);
                  if (!auth) provider.providerMessage = 'Provider authentication is unavailable. Check /login in Pi.';
                  else {
                    const validate = async () => {
                      const current = await usage.resolveUsageAuth(context, adapter);
                      if (context !== ctx || stopped || generation !== epoch || current?.fingerprint !== auth.fingerprint) throw new Error('Session or provider authentication changed');
                    };
                    await validate();
                    const report = await usage.queryProviderUsage(adapter, auth, signal, 10000, validate);
                    await validate();
                    provider.providerUsage = { title: 'Provider usage\n' + usage.formatUsageReport(report, 'current') };
                  }
                }
              }
            } catch {
              provider.providerMessage = 'Provider usage is temporarily unavailable. Try again.';
            }
          }
          send(ws, { type: 'result', id: message.id, ok: true, value: { contextUsage, totals: usageTotals(ctx.sessionManager.getEntries()), ...provider } });
          return;
        }
        if (message.command?.type === 'getModels') {
          send(ws, { type: 'result', id: message.id, ok: true, value: {
            models: modelList(ctx.modelRegistry.getAvailable()), current: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined
          } });
          return;
        }
        if (message.command?.type === 'taskEvent') {
          if (typeof message.command.text !== 'string' || message.command.text.length > 50000 || !message.command.text.startsWith(TASK_EVENT_PREFIX)) throw new Error('Invalid task notification');
          pi.sendUserMessage(message.command.text, { deliverAs: 'followUp', expandPromptTemplates: false });
          send(ws, { type: 'result', id: message.id, ok: true, value: { accepted: true } });
          return;
        }
        const command = validateCommand(message.command);
        const result = await journal.execute(state.id, message.requestId, command, async () => {
          if (stopped || generation !== epoch) throw new Error('Session changed');
          if (command.type === 'setModel') {
            const model = ctx.modelRegistry.getAvailable().find((item: any) => item.provider === command.provider && item.id === command.modelId);
            if (!model) throw new Error('Model is not available in this session');
            if (!await pi.setModel(model)) throw new Error('Model authentication is not configured');
            return { model: `${model.provider}/${model.id}`, modelName: model.name, thinkingLevel: pi.getThinkingLevel?.() };
          }
          if (command.type === 'setThinkingLevel') {
            if (!pi.setThinkingLevel || !pi.getThinkingLevel) throw new Error('Update Pi and reload this terminal to change reasoning effort.');
            if (command.level === 'persistent') {
              persistent.set(ctx, true);
              return { thinkingLevel: pi.getThinkingLevel(), persistentMode: true };
            }
            if (persistent.mode) persistent.set(ctx, false);
            pi.setThinkingLevel(command.level);
            state.thinkingLevel = pi.getThinkingLevel(); state.revision++; publish();
            return { thinkingLevel: state.thinkingLevel };
          }
          if (command.type === 'compact') {
            if (!ctx.compact) throw new Error('Update Pi and reload this terminal to compact remotely.');
            const current = state;
            ctx.compact({ customInstructions: command.customInstructions, onError: (error: any) => {
              if (state !== current) return;
              state.error = error.message; state.revision++; publish();
            } });
          } else if (command.type === 'abort') {
            // ExtensionContext has no queue-clearing API. Abort only the current operation.
            ctx.abort();
          } else {
            const text = command.images?.length && !command.text.trim() ? '' : command.text;
            // shortcut: match phone input text until Pi exposes an origin tag; earlier input transforms can change the match.
            remoteInputs.push(text);
            try {
              pi.sendUserMessage(command.images?.length ? [...(command.text.trim() ? [{ type: 'text', text: command.text }] : []), ...command.images] : command.text,
                { deliverAs: command.type === 'followUp' ? 'followUp' : 'steer', expandPromptTemplates: true });
            } catch (error) { takeText(remoteInputs, text); throw error; }
          }
          return { accepted: true };
        });
        send(ws, { type: 'result', id: message.id, ...result });
      } catch (error: any) {
        try { const m = parseObject(raw); send(ws, { type: 'result', id: m.id, ok: false, error: error.message }); } catch {}
      }
    });
    ws.on('error', () => {});
    ws.on('close', () => {
      if (!stopped && enabled && generation === epoch) {
        ctx.ui.setStatus('pi-remote', 'remote disconnected');
        retry = setTimeout(() => connect(epoch), 2000);
      }
    });
  };
  const setChannel = (value: boolean, context: any) => {
    if (value && (!state || !lock)) throw new Error('Resolve session ownership and /reload first');
    generation++; enabled = value;
    clearTimeout(retry); clearTimeout(flush); flush = undefined;
    socket?.close(); socket = undefined;
    if (value) connect(generation);
    context.ui.setStatus('pi-remote', value ? 'remote connecting' : 'remote off');
  };
  let restoreStatus: (() => void) | undefined;
  const cleanup = () => {
    restoreStatus?.(); restoreStatus = undefined;
    remoteInputs.length = 0;
    stopped = true; enabled = false; generation++;
    clearTimeout(retry); clearTimeout(flush); flush = undefined;
    if (socket) { socket.removeAllListeners('close'); socket.close(); socket = undefined; }
    if (lock) { lock.release(); lock = undefined; }
    state = undefined;
  };
  // Render services created from the public repository URL never auto-deploy.
  const relayOutdated = 'Pi Remote: your relay runs an older version. Redeploy it: in Render, open the service and choose Manual Deploy > Deploy latest commit. On your own server, pull and restart it.';
  let outdatedShown = false;
  pi.on('session_start', async (_event: any, context: any) => {
    cleanup(); ctx = context; stopped = false;
    const file = ctx.sessionManager.getSessionFile();
    if (!file) {
      ctx.ui.notify('Pi Remote requires a saved session. Send a first message, then /reload.', 'info');
      return;
    }
    try {
      const id = sessionKey(file);
      const claim = () => acquireSessionLock(join(dataDir(), 'locks'), id, { file, instanceId });
      try { lock = claim(); }
      catch (error: any) {
        if (error.code !== 'ELOCKED') throw error;
        await handoffSession(id);
        lock = claim();
      }
      journal = new CommandJournal(join(dataDir(), 'extension-commands'));
      state = initialState({ id, file, piSessionId: ctx.sessionManager.getSessionId(),
        cwd: ctx.cwd, title: pi.getSessionName?.() || 'Pi · ' + ctx.cwd.split('/').pop(), instanceId });
      state.supportsImages = true;
      state.maxImageBytes = MAX_IMAGE_BYTES;
      // Terminal Pi shares the UI context but has no status event like RPC.
      if (ctx.hasUI && pi.getCommands?.().some((command: any) => command.name === 'fast')) {
        const ui = ctx.ui, setStatus = ui.setStatus, session = state;
        const mirror = (key: string, text?: string) => {
          setStatus.call(ui, key, text);
          if (key !== 'usage' || state !== session) return;
          const previous = session.fastMode;
          applyEvent(session, { type: 'extension_ui_request', method: 'setStatus', statusKey: key, statusText: text });
          if (session.fastMode !== previous) publish();
        };
        if (Reflect.set(ui, 'setStatus', mirror)) {
          restoreStatus = () => { if (ui.setStatus === mirror) ui.setStatus = setStatus; };
        }
      }
      resetHistory(); enabled = true; connect(generation);
      ctx.ui.setStatus('pi-remote', 'remote connecting');
      // Users who never open /pi-remote still learn that their relay needs a redeploy, once per Pi start.
      if (!outdatedShown) void hostStatus(loadConfig()).then(running => {
        if (running?.relayOutdated && !outdatedShown) { outdatedShown = true; context.ui.notify(relayOutdated, 'warning'); }
      }, () => {});
    } catch (error: any) {
      ctx.ui.notify('Pi Remote: ' + error.message, 'error');
    }
  });
  pi.on('session_shutdown', cleanup);
  pi.on('input', (_event: any, context: any) => {
    if (!stopped && state === undefined && !lock && context.sessionManager.getSessionFile()) {
      context.ui.notify('Remote ownership could not be established. Resolve the lock and /reload.', 'error');
      return { action: 'handled' };
    }
  });
  for (const name of ['agent_start', 'agent_end', 'message_start', 'message_update', 'message_end',
    'tool_execution_start', 'tool_execution_update', 'tool_execution_end', 'ui_prompt_start', 'ui_prompt_end', 'agent_settled',
    'model_select', 'thinking_level_select', 'session_before_compact', 'session_compact', 'session_compact_failed']) {
    pi.on(name, (event: any) => {
      // Pi Remote's own QR and setup screens ask nothing of the phone; don't flag them as needing input.
      if (!state || (controlling && event.type === 'ui_prompt_start')) return;
      applyEvent(state, event); publish();
    });
  }
  for (const name of ['session_compact', 'session_tree']) {
    pi.on(name, () => { resetHistory(); publish(); });
  }
  const control = async (args: string, context: any) => {
    if (controlling) { context.ui.notify('Pi Remote is already opening. Close its screen first.', 'info'); return; }
    controlling = true;
    // Status, relay and install checks can take seconds before the first step shows; say so at once.
    context.ui.setWidget(progressWidget, ['Opening Pi Remote...']);
    try {
      const action = args.trim();
      if (!['', 'start', 'stop', 'restart', 'status', 'setup'].includes(action)) throw new Error('Usage: /pi-remote [start|stop|restart|status|setup]');
      let config = loadConfig();
      let running = await hostStatus(config);
      if (action === 'status') {
        context.ui.notify(!running ? 'Pi Remote is stopped. /pi-remote starts it.' :
          'Pi Remote is ' + (running.closing ? 'stopping' : 'running') + ' at ' + running.publicUrl +
          (running.relayUrl ? (running.relayConnected ? '. Relay connected.' : '. Relay reconnecting; phone access is not ready.') : ''), 'info');
        if (running.relayOutdated) context.ui.notify(relayOutdated, 'warning');
        return;
      }
      if (action === 'stop') {
        await stopHost(config);
        context.ui.notify('Pi Remote stopped for all sessions. Terminal agents keep running; saved-session workers stop.', 'info');
        return;
      }
      if (action === 'restart' && running) {
        context.ui.notify('Restarting Pi Remote...', 'info');
        await stopHost(config);
        running = null;
      }
      if (context.mode !== 'tui') throw new Error('Open /pi-remote in an interactive Pi terminal to set up and display the private QR.');
      if (!state || !lock) throw new Error('Resolve session ownership and /reload first');
      const saved = running?.publicUrl || config.publicUrl;
      // Setup outlives uninstalling the package, so a saved relay may since have been deleted.
      const gone = action !== 'setup' && mobileUrl(saved) && await relayGone(saved);
      if (gone) {
        context.ui.notify('No relay answers at ' + saved + '. It may have been deleted. Set up a new one.', 'warning');
        if (running) { await stopHost(config); running = null; }
      }
      if (action === 'setup' || gone || !mobileUrl(saved)) {
        if (running) throw new Error('Stop Pi Remote with /pi-remote stop before changing its phone address.');
        if (process.env.PI_REMOTE_PUBLIC_URL || process.env.PI_REMOTE_RELAY_URL !== undefined) {
          throw new Error('Phone address is set by PI_REMOTE_PUBLIC_URL / PI_REMOTE_RELAY_URL. Update those variables and restart Pi, or unset them to use saved setup.');
        }
        const installed = await opentunnelInstalled();
        const choice = await context.ui.custom((tui: any, theme: any, keys: any, done: any) =>
          connectionScreen(tui, keys, done, { theme, installed }), fullScreen);
        if (!choice || stopped) return;
        let origin: string | undefined;
        if (choice === 'opentunnel') {
          if (!installed && (!await progress(context.ui, 'Installing opentunnel...', (signal: AbortSignal) => installOpentunnel(signal),
            'npm downloads the opentunnel command.') || stopped)) return;
          // The phone reaches the host directly through the tunnel, so no relay is saved.
          if (!await progress(context.ui, 'Creating your tunnel...', async (signal: AbortSignal) => { origin = await openTunnel(config.port, signal); },
            'The first tunnel waits for its certificate, which can take a few minutes.') || !origin || stopped) return;
        } else {
          // The guide ends by asking for the relay address, already validated.
          origin = await context.ui.custom((tui: any, theme: any, keys: any, done: any) =>
            deploymentScreen(config, tui, keys, done, { theme }),
          fullScreen);
          if (!origin || stopped) return;
        }
        saveConnection(origin, choice === 'render');
        config = loadConfig();
      }
      if (!await progress(context.ui, running ? 'Checking Pi Remote...' : 'Starting Pi Remote...', async (signal: AbortSignal) => {
        running = await ensureHost(config);
        if (!enabled) setChannel(true, context);
        // A just-started host needs a moment to reach the relay; checking earlier only meets an offline relay.
        for (const end = Date.now() + 15000; running.relayUrl && !running.relayConnected && Date.now() < end && !signal.aborted;) {
          await new Promise(resolve => setTimeout(resolve, 200));
          try { running = await hostStatus(config) ?? running; } catch { /* Busy starting; keep waiting. */ }
        }
      }, wakeHint(config))) return;
      if (mobileUrl(running.publicUrl) && !await checkRelay(context.ui, { ...config, publicUrl: running.publicUrl }, verifyPhoneLogin ? { verify: verifyPhoneLogin } : undefined)) return;
      if (running.relayOutdated) context.ui.notify(relayOutdated, 'warning');
      if (stopped) return;
      const pairing = await requestPairingCode(config);
      const url = pairingUrl(config, running.publicUrl), code = pairingQr(url);
      // UI-only: never persist the bearer link in session entries or model context.
      await context.ui.custom((tui: any, _theme: any, keys: any, done: any) => ({
        render: (width: number) => pairingLines(url, code, width, tui.terminal.rows, pairing),
        invalidate() {},
        handleInput(data: string) {
          if (keys.matches(data, 'tui.select.confirm') || keys.matches(data, 'tui.select.cancel') || data === '\u0003') done();
        }
      }), fullScreen);
    } catch (error: any) { context.ui.notify('Pi Remote: ' + error.message, 'error'); }
    finally { controlling = false; context.ui.setWidget(progressWidget, undefined); }
  };
  pi.registerCommand('pi-remote', {
    description: 'Start mobile control and show login QR: /pi-remote [stop|restart|status|setup]',
    getArgumentCompletions: (prefix: string) => ['start', 'stop', 'restart', 'status', 'setup']
      .filter(value => value.startsWith(prefix)).map(value => ({ value, label: value })),
    handler: control
  });
  pi.registerCommand('remote', {
    description: 'Show or disable mobile control: /remote [off|on]',
    handler: async (args: string, context: any) => {
      if (args.trim() === 'off') {
        setChannel(false, context);
        context.ui.notify('Remote control disabled; local session ownership retained.', 'info');
      } else if (args.trim() === 'on') {
        if (!enabled) setChannel(true, context);
      } else {
        await control(args, context);
      }
    }
  });
}
