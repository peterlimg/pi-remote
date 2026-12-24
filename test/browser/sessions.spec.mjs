import { test, expect } from '@playwright/test';
import { SessionService } from '../../src/service.mjs';
import { sessionWindow } from '../../src/client-channel.mjs';
import { initialState, applyEvent, noteExtensionInput } from '../../src/state.mjs';

test('Reload app warns about unsent text and returns to the open chat', async ({ page }) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Beta/ }).click();
  await expect(page.locator('#title')).toHaveText('Project Beta');
  await page.getByRole('combobox', { name: 'Message', exact: true }).fill('Keep this draft');
  await page.getByLabel('Session details').click();
  const reload = page.getByRole('button', { name: 'Reload app' });
  page.once('dialog', dialog => dialog.dismiss());
  await reload.click();
  await expect(page.locator('#prompt')).toHaveValue('Keep this draft');
  page.once('dialog', dialog => dialog.accept());
  await Promise.all([page.waitForEvent('domcontentloaded'), reload.click()]);
  await expect(page.locator('#title')).toHaveText('Project Beta');
  await expect(page.locator('#prompt')).toHaveValue('');
});

test('sessions sort by your last prompt without jumping during background activity', async ({ page }, testInfo) => {
  let client, scroll, connections = 0, time = Date.now();
  const states = ['Alpha', 'Beta'].map((name, i) => Object.assign(initialState({ id: name, title: `Task ${name}`, cwd: '/projects/app' },
    [{ id: 'prompt-' + name, role: 'user', text: 'Begin ' + name, timestamp: time - i * 60000 }]),
    { status: 'working', updatedAt: time - i * 60000 }));
  const service = Object.assign(Object.create(SessionService.prototype),
    { catalog: new Map(states.map(state => [state.id, state])), live: new Map(), pins: new Set(), closedSessions: new Set(), warnings: [], allowResume: true });
  const publish = () => {
    const update = scroll.active ? scroll.update() : service.list();
    if (update) client.send(JSON.stringify({ type: 'sessions', ...update }));
  };
  await page.routeWebSocket('**/ws', ws => {
    client = ws; scroll = sessionWindow(service);
    ws.onMessage(raw => {
      const packet = JSON.parse(raw);
      if (packet.type === 'auth') { connections++; ws.send(JSON.stringify({ type: 'ready' })); publish(); }
      else if (packet.op === 'list') ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true, value: scroll.request(packet) }));
      else if (packet.op === 'watch') {
        ws.send(JSON.stringify({ type: 'snapshot', sessionId: packet.sessionId, version: 1, state: service.catalog.get(packet.sessionId) }));
        ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true }));
      } else ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true, value: [] }));
    });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  const titles = page.locator('#sessions .session strong');
  await expect(titles).toHaveText(['Task Alpha', 'Task Beta']);
  const update = async (state, text, role = 'assistant', type = 'message_end') => {
    applyEvent(state, { type, message: { role, content: text, timestamp: time += 60000 } });
    state.updatedAt = time;
    publish();
    const row = page.locator('#sessions .session').filter({ hasText: state.title });
    await expect(row.locator('.session-preview')).toHaveCount(0);
    await expect(row.locator('time')).toHaveAttribute('datetime', new Date(time).toISOString());
  };
  await update(states[1], 'Beta streaming update', 'assistant', 'message_update');
  await expect(titles).toHaveText(['Task Alpha', 'Task Beta']);
  await expect(page.getByRole('button', { name: /Task Beta/ }).locator('.session-icon')).toHaveAttribute('data-unread', '');
  await update(states[0], 'Alpha full-page update');
  await expect(titles).toHaveText(['Task Alpha', 'Task Beta']);
  await page.getByRole('button', { name: /Task Beta/ }).click();
  await expect(page.locator('#title')).toHaveText('Task Beta');
  await update(states[0], 'Alpha updates while Beta is selected');
  await page.getByRole('button', { name: 'Show sessions' }).click();
  await expect(titles).toHaveText(['Task Alpha', 'Task Beta']);
  await expect(page.getByRole('button', { name: /Task Beta/ })).toHaveAttribute('aria-current', 'true');

  await page.getByRole('button', { name: 'Search sessions', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search sessions' }).fill('Task Beta');
  await expect(titles).toHaveText(['Task Beta']);
  await update(states[1], 'Beta filtered update');
  await page.getByRole('searchbox', { name: 'Search sessions' }).fill('');
  await expect(titles).toHaveText(['Task Alpha', 'Task Beta']);
  await page.getByRole('searchbox', { name: 'Search sessions' }).blur();
  await update(states[1], 'A new prompt for Beta', 'user');
  await expect(titles).toHaveText(['Task Beta', 'Task Alpha']);
  for (const type of ['agent_start', 'tool_execution_start', 'tool_execution_update', 'tool_execution_end', 'compaction_start', 'compaction_end']) {
    applyEvent(states[0], { type, toolCallId: 'read', toolName: 'read' });
    publish();
    await expect(titles).toHaveText(['Task Beta', 'Task Alpha']);
  }
  noteExtensionInput(states[0], 'Scheduled extension input');
  await update(states[0], 'Scheduled extension input', 'user');
  await expect(titles).toHaveText(['Task Beta', 'Task Alpha']);
  await update(states[1], 'Beta diff update');
  await expect(titles).toHaveText(['Task Beta', 'Task Alpha']);

  const fresh = initialState({ id: 'Gamma', title: 'Task Gamma', cwd: '/projects/app' },
    [{ id: 'prompt-Gamma', role: 'user', text: 'Begin Gamma', timestamp: time += 60000 }]);
  service.catalog.set(fresh.id, fresh); publish();
  await expect(titles).toHaveText(['Task Gamma', 'Task Beta', 'Task Alpha']);
  service.pins.add('Alpha'); service.pins.add('Beta'); publish();
  await expect(titles).toHaveText(['Task Beta', 'Task Alpha', 'Task Gamma']);
  await update(states[0], 'Pinned Alpha background update');
  await expect(titles).toHaveText(['Task Beta', 'Task Alpha', 'Task Gamma']);
  service.pins.clear(); publish();
  await expect(titles).toHaveText(['Task Gamma', 'Task Beta', 'Task Alpha']);
  client.close({ code: 1012, reason: 'Reconnect test' });
  await expect.poll(() => connections).toBe(2);
  await update(states[0], 'Alpha reconnect update');
  await expect(titles).toHaveText(['Task Gamma', 'Task Beta', 'Task Alpha']);
  await page.screenshot({ path: testInfo.outputPath('prompt-session-order-mobile.png') });
  await page.setViewportSize({ width: 1280, height: 900 });
  await update(states[1], 'Beta desktop update');
  await expect(titles).toHaveText(['Task Gamma', 'Task Beta', 'Task Alpha']);
  await page.screenshot({ path: testInfo.outputPath('prompt-session-order-desktop.png') });
  await update(states[0], 'A new prompt for Alpha', 'user');
  await expect(titles).toHaveText(['Task Alpha', 'Task Gamma', 'Task Beta']);
  await page.reload();
  await expect(titles).toHaveText(['Task Alpha', 'Task Gamma', 'Task Beta']);
});

test('compact same-project sessions show tasks and aligned bots without overflowing', async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.addInitScript(() => localStorage.setItem('pi-remote-session-icons', JSON.stringify([['login', { type: 'fix' }]])));
  let client;
  const now = Date.UTC(2026, 6, 21, 15, 45);
  const states = [
    { id: 'login', title: 'Pi · Rill', cwd: '/projects/Rill', status: 'working', updatedAt: now - 60000,
      messages: [{ role: 'user', text: 'Fix login timing out after the browser reconnects' }, { role: 'assistant', text: 'Checking the WebSocket authentication timeout.' }] },
    { id: 'release', title: 'Pi · Rill', cwd: '/projects/Rill', status: 'waiting', updatedAt: now,
      messages: [{ role: 'user', text: 'Prepare the release notes for the new dashboard' }, { role: 'assistant', text: 'Which version should I use for this release?' }] },
    { id: 'named', title: 'Mobile session picker', cwd: '/projects/' + 'long-directory-'.repeat(20), status: 'idle', updatedAt: now - 120000,
      messages: [{ role: 'user', text: 'Make sessions easier to distinguish' }, { role: 'assistant', text: 'Task previews and activity times are ready.' }] },
    ...Array.from({ length: 672 }, (_, i) => ({ id: 'saved-' + i, title: 'Pi · Rill', cwd: '/projects/Rill', status: 'saved', updatedAt: now - i * 3600000,
      messages: [{ role: 'user', text: i === 0 ? 'Investigate slow database migrations' : 'Review dashboard changes, session ' + (i + 1) }] }))
  ];
  const service = Object.assign(Object.create(SessionService.prototype),
    { catalog: new Map(states.map(state => [state.id, state])), live: new Map(), pins: new Set(), closedSessions: new Set(), warnings: [], allowResume: true });
  let scroll, failList = false;
  const requests = [];
  // Mirrors the host channel: whole pages until the phone scrolls or searches, then diffs.
  const publish = () => {
    const update = scroll.active ? scroll.update() : service.list();
    if (update) client.send(JSON.stringify({ type: 'sessions', ...update }));
  };
  await page.routeWebSocket('**/ws', ws => {
    client = ws; scroll = sessionWindow(service);
    ws.onMessage(raw => {
      const packet = JSON.parse(raw);
      if (packet.type === 'auth') { ws.send(JSON.stringify({ type: 'ready' })); publish(); }
      else if (packet.op === 'list') {
        requests.push(packet);
        if (failList) { ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: false, error: 'List unavailable' })); return; }
        ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true, value: scroll.request(packet) }));
      } else if (packet.op === 'watch') {
        ws.send(JSON.stringify({ type: 'snapshot', sessionId: packet.sessionId, version: 1, state: states.find(s => s.id === packet.sessionId) }));
        ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true }));
      } else ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true, value: [] }));
    });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  const savedIcon = page.locator('.session-icon[data-status=saved]');
  const online = page.locator('.session').filter({ hasNot: savedIcon });
  const saved = page.locator('.session').filter({ has: savedIcon });
  await expect(online).toHaveCount(3);
  await expect(saved).toHaveCount(17);
  await expect(page.locator('.session')).toHaveCount(20);
  await expect(page.locator('#list-page')).toBeHidden();
  expect(requests).toHaveLength(0); // No eager fetch of the remaining pages.
  await expect(page.locator('.brand h2')).toHaveText('Sessions');
  await expect(page.locator('.brand .badge')).toHaveCount(0);
  await expect(page.locator('.session').first()).toContainText('Prepare the release notes');
  const login = page.getByRole('button', { name: /Fix login timing out/ });
  await expect(login.locator('.session-preview')).toHaveCount(0);
  const workingState = login.locator('.session-state');
  await expect(workingState).toHaveText('Working');
  await expect(login).toHaveAccessibleName(/Working/);
  await expect(workingState).toHaveCSS('font-weight', '400');
  await expect(workingState).toHaveCSS('font-size', '14px');
  await expect(workingState).toHaveCSS('text-transform', 'lowercase');
  await expect(workingState).toHaveCSS('background-image', /repeating-linear-gradient\(90deg, rgb\(61, 115, 28\) 0%, rgb\(35, 74, 11\) 25%, rgb\(61, 115, 28\) 50%\)/);
  await expect(workingState).toHaveCSS('background-size', '200% 100%');
  await expect(workingState).toHaveCSS('background-clip', 'text');
  await expect(workingState).toHaveCSS('opacity', '1');
  await expect(workingState.locator('*')).toHaveCount(0);
  await expect(workingState).toHaveCSS('animation-name', 'session-working-shimmer');
  await expect(workingState).toHaveCSS('animation-duration', '1.4s');
  await expect(workingState).toHaveCSS('animation-timing-function', 'linear');
  await expect(workingState).toHaveCSS('animation-play-state', 'running');
  const position = await workingState.evaluate(node => getComputedStyle(node).backgroundPositionX);
  await expect.poll(() => workingState.evaluate(node => getComputedStyle(node).backgroundPositionX)).not.toBe(position);
  expect(await workingState.evaluate(node => getComputedStyle(node, '::after').content)).toBe('none');
  // The leading bot keeps its size and position when the session finishes.
  const workingIcon = login.locator('.session-indicators .bot');
  await expect(login.locator('.session-kind')).toHaveCount(0);
  await expect(workingIcon).toHaveAttribute('data-mood', 'working');
  await expect(workingIcon).toHaveAttribute('aria-label', 'Fix');
  await expect(workingIcon.locator('svg')).toHaveCSS('width', '32px');
  await expect(workingIcon.locator('.bot-figure')).toHaveCSS('animation-name', 'bot-bob');
  await expect(workingIcon.locator('.bot-look')).toHaveCSS('animation-name', 'bot-glance');
  expect(await workingIcon.evaluate(node => -parseFloat(node.style.getPropertyValue('--bot-t')) < performance.now() + 6000)).toBe(true);
  await expect(page.locator('.session-icon[data-status=waiting] path').first()).toHaveCSS('animation-name', 'none');
  await expect(page.locator('.session-icon[data-status=idle]')).toHaveAttribute('data-mood', 'idle');
  await expect(login.locator('time')).toHaveAttribute('datetime', new Date(now - 60000).toISOString());
  await expect(online.locator('.session-state')).toHaveText(['Needs input', 'Working']);
  await expect(saved.first().locator('.session-preview')).toHaveCount(0);
  const noOverflow = async () => expect(await page.evaluate(() => {
    const sidebar = document.getElementById('sidebar');
    return sidebar.scrollWidth <= sidebar.clientWidth && document.documentElement.scrollWidth <= innerWidth;
  })).toBe(true);
  await noOverflow();
  await page.screenshot({ path: testInfo.outputPath('working-bot-mobile.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(workingState).toHaveCSS('background-image', /repeating-linear-gradient\(90deg, rgb\(89, 156, 57\) 0%, rgb\(155, 220, 98\) 25%, rgb\(89, 156, 57\) 50%\)/);
  await page.screenshot({ path: testInfo.outputPath('working-bot-mobile-dark.png') });
  await page.setViewportSize({ width: 1280, height: 900 });
  await noOverflow();
  await page.screenshot({ path: testInfo.outputPath('working-bot-desktop-dark.png') });
  states[0].updatedAt = now + 1000;
  publish(); // The leading working bot keeps its motion without an unread badge across updates.
  await expect(login.locator('time')).toHaveAttribute('datetime', new Date(states[0].updatedAt).toISOString());
  await expect(login.locator('.session-icon[data-unread]')).toHaveCount(0);
  await expect(workingIcon).toHaveAttribute('data-mood', 'working');
  await expect(workingIcon.locator('.bot-badge')).toHaveCount(0);
  await expect(workingState).toHaveText('Working');
  // Rebuilt rows stay on the same clock instead of snapping to a new shimmer phase.
  await expect.poll(() => workingState.evaluate(node => {
    const animation = node.getAnimations()[0];
    return Math.abs(Number(animation.currentTime) - animation.effect.getTiming().delay - performance.now());
  })).toBeLessThan(150);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(workingState).toHaveCSS('animation-name', 'none');
  await expect(workingState).toHaveCSS('background-image', 'none');
  await expect(workingState).toHaveCSS('color', 'rgb(89, 156, 57)');
  await expect(workingState).toHaveCSS('opacity', '1');
  await expect(workingIcon.locator('.bot-figure')).toHaveCSS('animation-name', 'none');
  await page.screenshot({ path: testInfo.outputPath('working-bot-reduced-motion.png') });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(workingState).toHaveCSS('animation-name', 'session-working-shimmer');
  await expect(workingIcon.locator('.bot-figure')).toHaveCSS('animation-name', 'bot-bob');
  await page.setViewportSize({ width: 320, height: 640 });
  await noOverflow();
  await page.screenshot({ path: testInfo.outputPath('working-status-narrow.png') });
  await page.locator('.session').last().scrollIntoViewIfNeeded();
  await expect(page.locator('.session')).toHaveCount(40);
  await expect(workingState).toHaveCSS('animation-play-state', 'paused');
  publish(); // Live updates keep the grown list.
  await expect(page.locator('.session')).toHaveCount(40);
  await page.getByRole('button', { name: 'Search sessions' }).click();
  await page.locator('#search').fill('session 672');
  await expect(page.locator('.session')).toHaveCount(1);
  await expect(page.locator('.session')).toContainText('session 672');
  await page.locator('#search').fill('authentication');
  await expect(page.locator('.session')).toHaveCount(1);
  await page.locator('#search').fill('no such task');
  await expect(page.locator('#list-empty')).toHaveText('No matching sessions. Try another task or project.');
  const bar = await page.locator('#search-bar').boundingBox(); // An empty list must not pull search up to the top.
  expect(bar.y + bar.height).toBeGreaterThan(page.viewportSize().height - 24);
  failList = true;
  await page.getByRole('button', { name: 'Close search' }).click(); // Closing clears the filter.
  await expect(page.locator('#search')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Search sessions' })).toBeFocused();
  await page.getByRole('button', { name: 'Search sessions' }).click();
  await page.locator('#search').blur(); // Leaving an empty search folds it away.
  await expect(page.locator('#search')).toBeHidden();
  await expect(page.locator('#list-page')).toHaveText('Could not load sessions. Try again.');
  failList = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.locator('.session')).toHaveCount(20);
  await login.click();
  await expect(page.locator('#title')).toHaveText(states[0].messages[0].text);
  states[0].messages.push({ role: 'user', text: 'Now check logout' });
  states[0].status = 'idle'; states[0].updatedAt = now + 60000;
  publish();
  await expect(page.locator('#title')).toHaveText('Fix login timing out after the browser reconnects');
  await page.locator('#back').click();
  await expect(page.locator('.session').first()).toHaveAttribute('aria-current', 'true');
  await expect(login.locator('.session-state')).toHaveCount(0);
  await expect(login.locator('.session-kind')).toHaveCount(0);
  await expect(login.locator('.session-indicators .bot')).toHaveAttribute('data-kind', 'fix');
  await expect(login.locator('.session-indicators .bot')).toHaveAttribute('data-mood', 'idle');
  await expect(login.locator('.session-indicators .bot svg')).toHaveCSS('width', '32px');
  await expect(login.locator('.session-preview')).toHaveCount(0);
});

test('iPad sidebar keeps the search close button round', async ({ page }) => {
  await page.setViewportSize({ width: 744, height: 1133 });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: 'Search sessions', exact: true }).tap();
  expect(await page.locator('#search-close').boundingBox()).toMatchObject({ width: 44, height: 44 });
});

test('closing search clears the filter before the keyboard moves the close button', async ({ page }) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await expect(page.locator('#sessions .session')).toHaveCount(2);
  await page.getByRole('button', { name: 'Search sessions', exact: true }).tap();
  await page.getByRole('searchbox', { name: 'Search sessions' }).fill('Alpha');
  await expect(page.locator('#sessions .session')).toHaveCount(1);
  // Emulate the iOS keyboard viewport; blurring the field restores the full shell height.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { value: innerHeight - 300, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.getByRole('button', { name: 'Close search' }).tap();
  await expect(page.locator('#search')).toHaveValue('');
  await expect(page.locator('#search')).toBeHidden();
  await expect(page.locator('#sessions .session')).toHaveCount(2);
  await page.getByRole('button', { name: 'Search sessions', exact: true }).tap();
  await expect(page.locator('#search')).toHaveValue('');
});

test('new session button lists recent projects, hides projectless folders and starts sessions in either', async ({ page, browserName }, testInfo) => {
  if (browserName === 'chromium') await page.addInitScript(() => {
    window.pullMotion = [];
    window.webkit = { messageHandlers: { piRemotePullMotion: { postMessage: value => window.pullMotion.push(value) } } };
  });
  const states = [{ id: 'old', title: 'Old task', cwd: '/Users/me/beta', status: 'saved', messages: [] }];
  const operations = [];
  await page.routeWebSocket('**/ws', ws => {
    ws.onMessage(raw => {
      const packet = JSON.parse(raw);
      if (packet.type === 'auth') {
        ws.send(JSON.stringify({ type: 'ready', blankDir: '/Users/me/.pi/remote/projects' }));
        ws.send(JSON.stringify({ type: 'sessions', sessions: states }));
      } else if (packet.op === 'projects') {
        ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true,
          value: [...['beta', 'alpha', 'c', 'd', 'e', 'f', 'g'].map((name, i) => ({ cwd: '/Users/me/' + name, sessionId: i ? name : 'old' })),
            { cwd: '/Users/me/.pi/remote/projects/2026-10-11-2133', sessionId: 'blank' }] }));
      } else if (['new', 'newLikeCurrent', 'newProject'].includes(packet.op)) {
        operations.push(packet);
        const cwd = packet.op === 'newProject' ? '/Users/me/.pi/remote/projects/2026-10-12-0900' : '/Users/me/beta';
        states.push({ id: 'fresh' + operations.length, title: 'Untitled session', cwd, status: 'idle', messages: [] });
        ws.send(JSON.stringify({ type: 'sessions', sessions: states }));
        ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true, value: { ok: true, value: { sessionId: 'fresh' + operations.length } } }));
      } else if (packet.op === 'watch') {
        ws.send(JSON.stringify({ type: 'snapshot', sessionId: packet.sessionId, version: 0, state: states.find(x => x.id === packet.sessionId) }));
        ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true }));
      }
    });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: 'New session' }).tap();
  const picker = page.getByRole('dialog', { name: 'New session in…' }), options = picker.locator('#project-options');
  await expect(options.locator('.project-option-name')).toHaveText(['beta', 'alpha', 'c', 'd', 'e', 'f', 'g']);
  await picker.getByRole('searchbox', { name: 'Search projects' }).fill('G');
  await expect(options.locator('.project-option-name')).toHaveText(['g']);
  await picker.getByRole('searchbox', { name: 'Search projects' }).fill('zzz');
  await expect(picker.locator('#project-status')).toHaveText('No matching projects');
  await picker.getByRole('searchbox', { name: 'Search projects' }).fill('');
  await expect(options.locator('.project-option-path').first()).toHaveText('~/beta');
  await picker.getByRole('button', { name: 'Pin e' }).tap();
  await expect(options.locator('.project-option-name')).toHaveText(['e', 'beta', 'alpha', 'c', 'd', 'f', 'g']);
  await expect(picker.getByRole('button', { name: 'Pin e' })).toHaveAttribute('aria-pressed', 'true');
  await expect(picker.getByRole('button', { name: 'Pin e' })).not.toBeFocused();
  await picker.getByRole('button', { name: 'Close' }).tap();
  await page.getByRole('button', { name: 'New session' }).tap();
  await expect(options.locator('.project-option-name')).toHaveText(['e', 'beta', 'alpha', 'c', 'd', 'f', 'g']);
  await page.locator('#project-picker-title').evaluate(node => {
    for (const [type, y] of [['touchstart', 400], ['touchmove', 700], ['touchend']]) {
      node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: y ? [{ clientX: 100, clientY: y }] : [] }));
    }
  });
  await expect(picker).toBeHidden();
  await page.getByRole('button', { name: 'New session' }).tap();
  await picker.locator('.project-option', { hasText: 'beta' }).tap();
  await expect(picker).toBeHidden();
  await expect(page.locator('#title')).toHaveText('Untitled session');
  expect(operations.map(x => x.sessionId)).toEqual(['old']);
  const strip = page.locator('#session-swipe'), action = page.locator('#pull-new-session');
  await expect(strip).toBeVisible();
  const { x, y, width, height } = await strip.boundingBox(), center = x + width / 2, start = y + height / 2;
  const touchThread = (type, distance = 0) => page.locator('#transcript').evaluate((node, [type, distance]) => {
    node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      touches: type === 'touchend' ? [] : [{clientX: 100, clientY: 480 - distance}]
    }));
  }, [type, distance]);
  const release = () => browserName === 'webkit' ? touchThread('touchend') : page.mouse.up();
  const pull = async distance => {
    if (browserName === 'webkit') {
      await touchThread('touchstart');
      for (let i = 1; i <= 5; i++) await touchThread('touchmove', distance * i / 5);
      return;
    }
    await page.mouse.move(center, start); await page.mouse.down();
    await page.mouse.move(center, start - distance, { steps: 5 });
  };
  await page.evaluate(() => {
    window.pullTicks = 0;
    if (navigator.vibrate) navigator.vibrate = () => { window.pullTicks++; return true; };
    else document.addEventListener('change', event => {
      if (event.target.matches('body > label input[switch]')) window.pullTicks++;
    });
  });
  await pull(220);
  if (browserName === 'chromium') {
    const values = await page.evaluate(() => window.pullMotion);
    expect(values.length).toBeGreaterThan(1);
    expect(values.every((v, i) => v > (values[i - 1] || 0) && v < 1)).toBe(true);
    expect(await page.evaluate(() => window.pullTicks)).toBe(0);
  } else expect(await page.evaluate(() => window.pullTicks)).toBeGreaterThan(1);
  await expect(action).toHaveText('Pull up for new session');
  await release(); await expect(action).toBeHidden(); await expect(picker).toBeHidden();
  if (browserName === 'chromium') expect(await page.evaluate(() => window.pullMotion.at(-1))).toBe(0);
  await pull(260); await expect(action).toHaveText('Release for new session');
  if (browserName === 'chromium') expect(await page.evaluate(() => window.pullMotion.at(-1))).toBe(1);
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme });
    const colors = await page.locator('#send').evaluate(node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).color]);
    await expect(action.locator('circle')).toHaveCSS('fill', colors[0]);
    await expect(action.locator('path')).toHaveCSS('stroke', colors[1]);
  }
  const armedTicks = await page.evaluate(() => window.pullTicks);
  if (browserName === 'webkit') await touchThread('touchmove', 48);
  else await page.mouse.move(center, start - 48, { steps: 4 });
  expect(await page.evaluate(() => window.pullTicks)).toBe(armedTicks);
  if (browserName === 'chromium') expect(await page.evaluate(() => window.pullMotion.at(-1))).toBe(0);
  await release();
  await expect(action).toBeHidden(); await expect(picker).toBeHidden();
  const thread = page.locator('#transcript'), dock = page.locator('#composer');
  const dockY = (await dock.boundingBox()).y, threadY = (await thread.boundingBox()).y;
  if (browserName === 'chromium') {
    const touch = await page.context().newCDPSession(page);
    for (const dy of [0, 32, 260]) await touch.send('Input.dispatchTouchEvent', {
      type: dy ? 'touchMove' : 'touchStart', touchPoints: [{ x: center, y: start - 80 - dy }],
    });
    await expect(action).toHaveText('Release for new session');
    expect((await thread.boundingBox()).y).toBeLessThan(threadY - 70);
    expect((await dock.boundingBox()).y).toBe(dockY);
    await page.screenshot({ path: testInfo.outputPath('pull-new-session.png') });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
  } else { await pull(260); await release(); }
  await expect.poll(() => operations.map(x => [x.op, x.sessionId])).toEqual([['new', 'old'], ['newLikeCurrent', 'fresh1']]);
  await expect(page.locator('#project-name')).toHaveText('beta'); await expect(picker).toBeHidden();
  await page.locator('#back').tap(); await page.getByRole('button', { name: 'New session' }).tap();
  await picker.getByRole('button', { name: 'Start without a project' }).tap();
  await expect(picker).toBeHidden();
  expect(operations.map(x => x.op)).toEqual(['new', 'newLikeCurrent', 'newProject']);
  await expect(page.locator('#project-name')).toBeHidden();
  await page.locator('#back').tap();
  await expect(page.locator('.session', { hasText: 'Untitled session' }).last().locator('.session-project')).toHaveCount(0);
  await page.getByRole('button', { name: 'New session' }).tap();
  await expect(picker.getByRole('button', { name: 'Start without a project' })).toBeEnabled();
});
