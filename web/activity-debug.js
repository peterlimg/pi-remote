export function createActivityDebugger({ request, indicator, glyph, getContext, reducedMotion, updateActivity }) {
  const state = { page: crypto.randomUUID(), queue: [], sending: false, renders: 0, renderAt: 0, framePending: false, frameAt: 0, frameDelay: null, last: undefined };

  function flush() {
    const { connected, supported, token } = getContext();
    if (!connected || !supported || state.sending || !state.queue.length) return;
    const records = state.queue.splice(0, 20), login = token;
    state.sending = true;
    request('activityDebug', { records }).catch(() => {
      if (getContext().token === login) state.queue = [...records, ...state.queue].slice(-30);
    }).finally(() => { state.sending = false; });
  }

  function sample(reason = 'sample') {
    flush();
    const { selected, sessionState, connected, viewing, standalone, version } = getContext();
    const working = viewing && sessionState?.status === 'working';
    if (!working && !state.last?.working) return;
    const now = performance.now(), rm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const key = [selected, sessionState?.status, connected, viewing, document.visibilityState, rm].join(':');
    if (reason === 'sample' && key === state.last?.key && now - state.last.at < 5000) return;
    try {
      const animations = glyph.getAnimations({ subtree: true }), animation = animations[0];
      const computed = getComputedStyle(animation?.effect.target || glyph), rect = glyph.getBoundingClientRect();
      const ms = value => Number.isFinite(value) ? Math.round(value) : null;
      state.queue.push({
        page: state.page, session: /^[a-f0-9]{64}$/.test(selected || '') ? selected : null, reason, at: Date.now(), elapsedMs: ms(now),
        sampleGapMs: state.last ? ms(now - state.last.at) : null,
        status: sessionState?.status || 'none', connected, visible: !document.hidden, viewing, reducedMotion: rm, standalone,
        revision: version ?? null, renders: state.renders, updateAgeMs: state.renderAt ? ms(now - state.renderAt) : null,
        rendered: glyph.isConnected && rect.width > 0 && rect.height > 0,
        inViewport: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth,
        width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight,
        animationCount: animations.length, animationName: ['connection-spin', 'none'].includes(computed.animationName) ? computed.animationName : 'other',
        currentTime: ms(animation?.currentTime), startTime: ms(animation?.startTime), playState: animation?.playState || 'none', animationPending: animation?.pending === true,
        cssPlayState: computed.animationPlayState || 'none', durationMs: ms(parseFloat(computed.animationDuration) * 1000), transform: computed.transform || 'none',
        framePending: state.framePending, frameDelayMs: state.frameDelay,
        frameAgeMs: state.frameAt ? ms(now - state.frameAt) : null, userAgent: navigator.userAgent.slice(0, 256)
      });
      state.queue = state.queue.slice(-30);
      state.last = { key, working, at: now };
      if (!document.hidden && !state.framePending) {
        state.framePending = true;
        requestAnimationFrame(() => {
          state.frameAt = performance.now(); state.frameDelay = ms(state.frameAt - now); state.framePending = false;
        });
      }
      flush();
    } catch {}
  }

  function restartStalledIcon() {
    if (indicator.hidden || reducedMotion() || glyph.getAnimations({ subtree: true }).length || !glyph.getClientRects().length) return;
    if ([...glyph.querySelectorAll('svg, svg *')].some(part => getComputedStyle(part).animationName !== 'none')) {
      glyph.replaceChildren();
      updateActivity();
    }
  }

  window.addEventListener('pagehide', () => sample('pagehide'));
  setInterval(() => { if (!document.hidden) { updateActivity(); sample(); restartStalledIcon(); } }, 1000);

  return {
    sample,
    recordRender() { state.renders++; state.renderAt = performance.now(); },
    reset() { state.queue = []; state.last = undefined; }
  };
}
