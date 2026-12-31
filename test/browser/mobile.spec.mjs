import { test, expect } from '@playwright/test';
import { browserOrigin } from '../browser-config.mjs';

test('mobile navigation preserves drafts and sends to the selected session', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await expect(page.locator('#connection')).toContainText('Computer connected');
  await expect(page.locator('#sessions .session')).toHaveCount(2);
  await expect(page.locator('#notice')).toBeHidden();
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(page.locator('#title')).toHaveText('Project Alpha');
  await expect(page.locator('#project-name')).toHaveText('Project Alpha');
  await expect(page.getByRole('button', { name: 'Show sessions' }).locator('svg')).toBeVisible();
  const details = page.locator('.session-info summary');
  await expect(details).toHaveAccessibleName('Session details');
  await expect(details.locator('svg')).toBeVisible();
  await details.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#project')).toBeVisible();
  await expect(page.locator('#project')).toHaveText('/projects/Project Alpha');
  await page.locator('#project').tap();
  await expect(page.locator('#project')).toBeVisible();
  await page.locator('#transcript').tap({ position: { x: 10, y: 10 } });
  await expect(page.locator('#project')).toBeHidden();
  await details.tap();
  await expect(page.locator('#project')).toBeVisible();
  await page.locator('#prompt').tap();
  await expect(page.locator('#project')).toBeHidden();
  await expect(page.locator('#prompt')).toBeFocused();
  await details.tap();
  await expect(page.locator('#project')).toBeVisible();
  await expect(page.locator('#composer select')).toHaveCount(0);
  await expect(page.locator('#transcript')).toContainText('Working on Project Alpha');
  await page.locator('#prompt').fill('draft for alpha');
  await page.locator('#back').click();
  await page.getByRole('button', { name: /Project Beta/ }).click();
  await expect(page.locator('#title')).toHaveText('Project Beta');
  await expect(page.locator('#project-name')).toHaveText('Project Beta');
  await expect(page.locator('#project')).toBeHidden();
  await expect(page.locator('#prompt')).toHaveValue('');
  await page.locator('#prompt').fill('instruction for beta');
  // Pressing send must not blur the editor: on iOS the keyboard would start closing and drop the composer before the tap lands.
  expect(await page.locator('#send').evaluate(button => !button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })))).toBe(true);
  await page.locator('#prompt').focus();
  await page.locator('#send').tap();
  await expect(page.locator('#transcript')).toContainText('instruction for beta');
  // Once sent, the keyboard closes to reveal the conversation.
  await expect(page.locator('#prompt')).not.toBeFocused();
  await page.locator('#back').click();
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(page.locator('#prompt')).toHaveValue('draft for alpha');
  // Edge-swipe back is browser history: it returns to the list and stays in the app.
  await page.evaluate(() => history.back());
  await expect(page.getByRole('button', { name: /Project Beta/ })).toBeVisible();
  await expect(page.locator('#prompt')).toBeHidden();
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(page.locator('#transcript')).not.toContainText('instruction for beta');
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
  expect(new URL(page.url()).hash).toBe('');
  expect(errors).toEqual([]);
});

test('conversation header floats above scrolling messages without crowding its controls', async ({ page }, testInfo) => {
  const state = { id: 'header', title: 'Rill conversation scoring data review with a very long session title',
    cwd: '/projects/rill-conversation-scoring-with-a-long-project-name/', status: 'idle', messages: [
      { id: 'reply', role: 'assistant', text: 'Review the conversation scores and compare the results.\n\n'.repeat(30) }
    ] };
  let client;
  await page.routeWebSocket('**/ws', ws => {
    client = ws;
    ws.onMessage(raw => {
      const packet = JSON.parse(raw);
      if (packet.type === 'auth') {
        ws.send(JSON.stringify({ type: 'ready' }));
        ws.send(JSON.stringify({ type: 'sessions', sessions: [state] }));
      } else if (packet.op === 'watch') {
        ws.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: 1, state }));
      }
      if (packet.id) ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true }));
    });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.locator('.session').click();
  await expect(page.locator('#app')).not.toHaveClass(/opening/);
  await expect(page.locator('#project-name')).toHaveText('rill-conversation-scoring-with-a-long-project-name');
  for (const [width, colorScheme] of [[390, 'dark'], [390, 'light'], [320, 'dark'], [1280, 'dark']]) {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('#title')).toHaveCSS('font-size', '14px');
    await expect(page.locator('#title')).toHaveCSS('font-weight', '500');
    await expect(page.locator('#project-name')).toHaveCSS('font-size', '12px');
    const transcript = page.locator('#transcript');
    await transcript.evaluate(node => { node.scrollTop = 0; });
    const header = await page.locator('.conversation-header').boundingBox();
    // The bot and both lines form a chip; the pill holding it stays centred.
    const title = await page.locator('.conversation-heading').boundingBox();
    expect((await page.locator('#title-kind svg').boundingBox()).width).toBe(32);
    const firstMessage = await page.locator('.message').first().boundingBox();
    expect(firstMessage.y).toBeGreaterThanOrEqual(header.y + header.height + 16);
    expect((await transcript.boundingBox()).y).toBeLessThan(header.y + header.height);
    await expect(page.locator('.conversation-header')).toHaveCSS('border-bottom-width', '0px');
    for (const selector of ['.conversation-heading', '.session-info summary', ...(width < 700 ? ['#back'] : [])]) {
      await expect(page.locator(selector)).toHaveCSS('border-radius', '999px');
    }
    const details = page.locator('.session-info summary');
    const control = await details.boundingBox();
    const composer = await page.locator('#composer').boundingBox(), send = await page.locator('#send').boundingBox();
    expect(Math.abs(header.x - composer.x)).toBeLessThan(1);
    expect(Math.abs(header.width - composer.width)).toBeLessThan(1);
    expect(Math.abs(control.x + control.width / 2 - send.x - send.width / 2)).toBeLessThan(1);
    const actions = page.locator('.conversation-actions');
    await expect(actions).toHaveCSS('border-left-width', '1px');
    expect(await actions.evaluate(node => getComputedStyle(node, '::before').backdropFilter)).toMatch(/blur/);
    await expect(actions).toHaveCSS('background-color', await page.locator('.conversation-heading').evaluate(node => getComputedStyle(node).backgroundColor));
    await expect(details.locator('svg')).toHaveCSS('width', '22px');
    const actionsBox = await actions.boundingBox();
    const leftSlotEnd = header.x + 9 + 44;
    expect(Math.abs(title.x + title.width / 2 - (leftSlotEnd + actionsBox.x + 1) / 2)).toBeLessThan(1);
    expect(title.x + title.width).toBeLessThan(actionsBox.x);
    expect(control.width).toBe(44);
    expect(control.height).toBe(44);
    expect(header.height).toBe(width < 700 ? 60 : 64);
    if (width < 700) {
      const back = await page.locator('#back').boundingBox();
      await expect(page.locator('#back')).toHaveCSS('border-left-width', '1px');
      await expect(page.locator('#back svg')).toHaveCSS('width', '22px');
      expect(back.width).toBe(44);
      expect(back.height).toBe(44);
      expect(back.x + back.width).toBeLessThan(title.x);
      const pill = await page.locator('.conversation-heading').boundingBox();
      expect(pill.width).toBeLessThanOrEqual(220);
      expect(pill.x - back.x - back.width).toBeGreaterThanOrEqual(16);
      expect(control.x - pill.x - pill.width).toBeGreaterThanOrEqual(16);
      const attach = await page.locator('#attach').boundingBox();
      expect(Math.abs(back.x + back.width / 2 - attach.x - attach.width / 2)).toBeLessThan(1);
      expect(await page.locator('#title').evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
    } else await expect(page.locator('#back')).toBeHidden();
    await transcript.evaluate(node => { node.scrollTop = 120; });
    expect((await page.locator('.message').first().boundingBox()).y).toBeLessThan(header.y + header.height);
    expect((await page.locator('.conversation-header').boundingBox()).y).toBe(header.y);
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x + 1, y + 24)?.closest('#transcript')?.id, header)).toBe('transcript');
    await page.screenshot({ path: testInfo.outputPath(`floating-header-${width}-${colorScheme}.png`) });
    await details.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#project')).toHaveText(state.cwd);
    await expect(page.locator('#project')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('#title').click();
    await expect(page.locator('#project')).toBeHidden();
    await details.click();
    await expect(page.locator('#project')).toBeVisible();
    await details.click();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  state.title = 'Video edit'; state.cwd = '';
  client.send(JSON.stringify({ type: 'sessions', sessions: [state] }));
  client.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: 2, state }));
  await expect(page.locator('#title')).toHaveText('Video edit');
  await expect(page.locator('#project-name')).toBeHidden();
  expect((await page.locator('.conversation-heading').boundingBox()).width).toBeLessThan(160);
  await page.screenshot({ path: testInfo.outputPath('floating-header-short-title.png') });
  client.send(JSON.stringify({ type: 'notice', error: 'Connection needs attention' }));
  await expect(page.locator('#notice')).toHaveText('Connection needs attention');
  const header = await page.locator('.conversation-header').boundingBox();
  const notice = await page.locator('#notice').boundingBox();
  expect(notice.y).toBeGreaterThanOrEqual(header.y + header.height);
  await expect(page.locator('#transcript')).toHaveCSS('scroll-padding-top', '0px');
});

test('conversation renders safe Markdown and keeps tool output collapsed across updates', async ({ page }) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(page.locator('.message-text strong')).toHaveText('The relay is ready.');
  await expect(page.locator('.message-text pre code')).toHaveText('npm test\n');
  await expect(page.locator('.message-text li')).toHaveCount(2);
  await expect(page.locator('#transcript script, #transcript img, #transcript a[href^="javascript:"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
  const tool = page.locator('#transcript details.tool');
  await expect(tool).toHaveCount(1);
  await expect(tool.locator('summary')).toContainText('read');
  await expect(tool.locator('.tool-context')).toHaveText('render.yaml:10-29');
  await expect(tool.locator('.tool-status')).toBeHidden();
  await expect(tool.locator('.tool-output')).not.toBeVisible();
  await expect(page.locator('#tools, .message-label')).toHaveCount(0);
  await expect(page.locator('#composer-hint')).toBeHidden();
  expect((await page.locator('.conversation-header').boundingBox()).height).toBeLessThan(80);
  await expect(page.locator('.tool-activity-label')).toHaveText('Read 1 file');
  await page.locator('.tool-activity > summary').click();
  await tool.locator('summary').click();
  await expect(tool.locator('.tool-output')).toBeVisible();
  await page.locator('#prompt').fill('Keep the tool expanded');
  await page.locator('#send').click();
  await expect(page.locator('#transcript')).toContainText('Keep the tool expanded');
  await expect(tool.locator('.tool-output')).toBeVisible();
  await tool.locator('summary').click();
  await expect(page.locator('#abort')).toBeHidden();
  await page.locator('#back').click();
  await page.getByRole('button', { name: /Project Beta/ }).click();
  await expect(page.locator('#title')).toHaveText('Project Beta');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('#sidebar')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('tool summaries group consecutive activity and hide raw commands until expanded', async ({ page }, testInfo) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Beta/ }).click();
  await expect(page.locator('#app')).not.toHaveClass(/opening/);
  const shell = page.locator('[data-tool-id="run-checks"]');
  await expect(shell.locator('.tool-context')).toHaveText('npm run check && npm test');
  const group = page.locator('.tool-activity').last();
  await expect(group.locator('.tool-activity-label')).toHaveText('Ran 1 command, read 2 files');
  const lastActivity = group.locator(':scope > summary .tool-activity-line');
  if (await page.locator('#status').textContent() === 'working') await expect(lastActivity).toHaveText('Last: read src/store/betslip/index.ts:60-85');
  else await expect(lastActivity).toHaveCount(0);
  await expect(shell.locator('.tool-context')).toBeHidden();
  await expect(page.locator('.tool-preview')).toHaveCount(0);
  await group.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('activity-mobile.png') });
  await expect(shell.locator('.tool-input')).toBeHidden();
  await expect(shell.locator('.tool-output')).toBeHidden();
  const read = page.locator('[data-tool-id="read-source"]');
  await expect(read.locator('.tool-context')).toHaveText('src/server/api/routers/history/bets.ts:270-386');
  await expect(read.locator('.tool-output')).toBeHidden();
  await expect(read.locator('.tool-preview')).toHaveCount(0);
  await group.locator(':scope > summary').focus();
  await page.keyboard.press('Enter');
  await expect(shell.locator('.tool-context')).toBeVisible();
  await shell.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(shell.locator('.tool-output')).toContainText('check 1: passed');
  await expect(shell.locator('.tool-input')).toContainText('"timeout": 120');
  await page.locator('#prompt').fill('Keep the shell expanded');
  await page.locator('#send').click();
  await expect(page.locator('#transcript')).toContainText('Keep the shell expanded');
  await expect(shell.locator('.tool-output')).toBeVisible();
  await shell.locator('summary').click();
  await expect(read).toBeVisible();
  await expect.poll(async () => (await read.boundingBox())?.height ?? Infinity).toBeLessThan(65);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await group.locator(':scope > summary').click();
  await expect(shell).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('activity-desktop-dark.png') });
});

test('streaming tool input, errors and shortened output stay readable and safe', async ({ page }) => {
  let client;
  const state = { id: 'stream', title: 'Streaming tools', cwd: '/project', status: 'working', model: 'openai/o3', thinkingLevel: 'high', messages: [
    { id: 'calls', role: 'assistant', toolCalls: [
      { id: 'partial', name: 'read', text: '{"path":' },
      { id: 'null', name: 'custom', text: 'null' },
      { id: 'safe', name: 'read', text: JSON.stringify({ path: '<img onerror=window.injected=true>', limit: 3 }) },
      { id: 'shell', name: 'bash', text: '{"command":"npm test"}' }
    ] }
  ], tools: [{ id: 'shell', name: 'bash', status: 'working', text: 'Checking…' }] };
  await page.routeWebSocket('**/ws', ws => {
    client = ws;
    ws.onMessage(raw => {
      const packet = JSON.parse(raw);
      if (packet.type === 'auth') {
        ws.send(JSON.stringify({ type: 'ready' }));
        ws.send(JSON.stringify({ type: 'sessions', sessions: [state] }));
      } else if (packet.op === 'watch') {
        ws.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: 1, state }));
        ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true }));
      }
    });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Streaming tools/ }).click();
  await expect(page.locator('.tool')).toHaveCount(4);
  await expect(page.locator('#model-name')).toHaveText('o3');
  await expect(page.locator('#reasoning-value')).toHaveText('High');
  await expect(page.locator('[data-tool-id="safe"] .tool-context')).toHaveText('<img onerror=window.injected=true>:1-3');
  await expect(page.locator('#transcript img')).toHaveCount(0);
  const shell = page.locator('[data-tool-id="shell"]');
  await expect(shell.locator('.tool-status')).toHaveText('working');
  const group = page.locator('.tool-activity');
  await expect(group.locator('.tool-activity-working')).toHaveCount(0);
  await expect(shell).toBeHidden();
  state.messages.push({ id: 'failed', role: 'toolResult', toolCallId: 'shell', text: 'Tests failed', isError: true, truncated: true });
  state.model = 'anthropic/claude-sonnet-4-5'; state.thinkingLevel = 'off';
  client.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: 2, state }));
  await expect(shell.locator('.tool-status')).toHaveText('error');
  await expect(page.locator('#model-name')).toHaveText('Sonnet 4.5');
  await expect(page.locator('#reasoning-value')).toHaveText('Off');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(group.locator('.tool-activity-error')).toHaveCount(0);
  await expect(shell).toBeHidden();
  await group.locator(':scope > summary').click();
  await shell.locator('summary').click();
  await expect(shell.locator('.hint')).toHaveText('Output shortened for mobile.');
  await expect(shell.locator('.tool-output')).toHaveText('Tests failed');
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
});

test('desktop Enter and Alt+Enter send normal prompts, while Shift+Enter adds a line', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });
  const page = await context.newPage(), commands = [];
  page.on('websocket', ws => ws.on('framesent', ({ payload }) => {
    const packet = JSON.parse(payload.toString());
    if (packet.op === 'command') commands.push(packet.command);
  }));
  try {
    await page.goto(browserOrigin + '/#token=browser-test-token-only-123456789012345');
    await page.getByRole('button', { name: /Project Alpha/ }).click();
    const prompt = page.locator('#prompt');
    await expect(page.locator('#send')).toBeEnabled();
    expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches)).toBe(true);
    await prompt.fill('first line');
    await prompt.press('Shift+Enter');
    await expect(prompt).toHaveValue('first line\n');
    expect(commands).toHaveLength(0);
    await prompt.press('Enter');
    await expect.poll(() => commands.length).toBe(1);
    await expect(prompt).toHaveValue('');
    await prompt.fill('next turn');
    // Clearing now means the draft was captured, not that delivery was acknowledged.
    await expect(page.locator('#send')).toBeEnabled();
    await prompt.press('Alt+Enter');
    await expect(prompt).toHaveValue('');
    await expect.poll(() => commands.length).toBe(2);
    expect(commands).toEqual([{ type: 'prompt', text: 'first line\n' }, { type: 'prompt', text: 'next turn' }]);
    await expect(page.locator('#composer select')).toHaveCount(0);
    await prompt.fill('normal message');
    await page.locator('#send').click();
    await expect(prompt).toHaveValue('');
    await expect.poll(() => commands.length).toBe(3);
    expect(commands.at(-1)).toEqual({ type: 'prompt', text: 'normal message' });
  } finally { await context.close(); }
});

test('home-screen edge swipe drags the thread off the live list without a history entry', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(page.locator('#prompt')).toBeVisible();
  expect(await page.evaluate(() => history.state)).toBeNull();
  const swipe = to => page.evaluate(to => {
    const main = document.querySelector('main');
    const touch = x => [new Touch({ identifier: 1, target: main, clientX: x, clientY: 300 })];
    const fire = (type, x) => main.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : touch(x), changedTouches: touch(x) }));
    fire('touchstart', 5); fire('touchmove', 20); fire('touchmove', to);
    const listShown = getComputedStyle(document.querySelector('aside')).visibility;
    fire('touchend', to);
    return listShown;
  }, to);
  expect(await swipe(60)).toBe('visible');
  await page.waitForTimeout(300);
  await expect(page.locator('#prompt')).toBeVisible();
  await swipe(300);
  await expect(page.getByRole('button', { name: /Project Beta/ })).toBeVisible();
  await expect(page.locator('#prompt')).toBeHidden();
});

test('switching to a session that has not loaded yet keeps the composer still', async ({ page }) => {
  let client, held;
  await page.routeWebSocket(/\/ws/, ws => {
    client = ws;
    const server = ws.connectToServer();
    server.onMessage(raw => { if (held && JSON.parse(raw).type === 'snapshot') held.push(raw); else ws.send(raw); });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  const footer = page.locator('#status-line'), composer = page.locator('#composer');
  await expect(footer).toBeVisible();
  await expect(page.locator('#app')).not.toHaveClass(/opening/);
  const before = { composer: await composer.boundingBox(), footer: await footer.boundingBox() };
  held = [];
  const strip = await page.locator('#session-swipe').boundingBox(), y = strip.y + strip.height / 2;
  await page.mouse.move(strip.x + 4, y); await page.mouse.down();
  await page.mouse.move(strip.x + strip.width + 200, y, { steps: 8 }); await page.mouse.up();
  await expect.poll(() => held.length).toBe(1);
  await expect(page.locator('#title')).toContainText('Beta');
  // While the snapshot is in flight the line keeps its space, blanked, and the chips fade out instead of flipping to placeholders.
  expect(await footer.boundingBox()).toEqual(before.footer);
  expect(await composer.boundingBox()).toEqual(before.composer);
  await expect(footer).toHaveClass(/settling/);
  await expect(composer).toHaveClass(/settling/);
  for (const raw of held.splice(0)) client.send(raw);
  held = undefined;
  await expect(footer).not.toHaveClass(/settling/);
  await expect(composer).not.toHaveClass(/settling/);
  await expect(footer).toBeVisible();
  expect(await composer.boundingBox()).toEqual(before.composer);
});

test('iPad header and scrolling transcript stay below the status bar', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Safe area emulation requires CDP');
  await page.setViewportSize({ width: 744, height: 1133 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 32 } });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).tap();
  await page.locator('#sidebar-toggle').tap();
  await expect(page.locator('#sidebar')).toBeHidden();
  for (const selector of ['.conversation-header', '#transcript']) {
    expect.soft((await page.locator(selector).boundingBox()).y, selector).toBe(32);
  }
});

test('iPad shortcut reserves space for a split keyboard by default and remembers opting out', async ({ page }) => {
  await page.setViewportSize({ width: 744, height: 1133 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).tap();
  const prompt = page.locator('#prompt'), app = page.locator('#app');
  const bottom = () => page.locator('#composer').evaluate(node => node.getBoundingClientRect().bottom);
  await prompt.tap();
  await expect.poll(bottom).toBeLessThanOrEqual(664);
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { value: 783, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await expect(app).toHaveCSS('height', '783px');
  await page.evaluate(() => { delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize')); });
  await expect.poll(bottom).toBeLessThanOrEqual(664);
  await prompt.blur();
  await expect(app).toHaveCSS('height', '1133px');
  await page.getByLabel('Session details').tap();
  await page.getByRole('button', { name: 'Split keyboard' }).tap();
  await page.getByLabel('Session details').tap();
  await page.getByRole('button', { name: 'Reload app' }).tap();
  await prompt.tap();
  await expect(app).toHaveCSS('height', '1133px');
});

test('keyboard footer spacing stays compact when iOS also resizes innerHeight', async ({ page }, testInfo) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(page.locator('#app')).not.toHaveClass(/opening/);
  await page.evaluate(() => {
    const sheet = document.styleSheets[0];
    sheet.insertRule(':root { --safe-bottom: 34px; }', sheet.cssRules.length);
  });
  const footer = page.locator('#status-line'), prompt = page.locator('#prompt');
  await expect(footer).toBeVisible();
  await expect(footer).toHaveCSS('padding-bottom', '34px');
  const full = await page.evaluate(() => innerHeight);
  for (const [resizeInnerHeight, resizeLayoutHeight] of [[false, false], [true, false], [true, true]]) {
    await prompt.tap();
    // Focus alone must keep the home-indicator inset until the viewport shrinks.
    await expect(footer).toHaveCSS('padding-bottom', '34px');
    await page.evaluate(({ full, resizeInnerHeight, resizeLayoutHeight }) => {
      const height = full - 300;
      Object.defineProperty(window, 'innerHeight', { value: resizeInnerHeight ? height : full, configurable: true });
      Object.defineProperty(document.documentElement, 'clientHeight', { value: resizeLayoutHeight ? height : full, configurable: true });
      Object.defineProperty(visualViewport, 'height', { value: height, configurable: true });
      visualViewport.dispatchEvent(new Event('resize'));
    }, { full, resizeInnerHeight, resizeLayoutHeight });
    await page.screenshot({ path: testInfo.outputPath(`keyboard-footer-${resizeLayoutHeight ? 'layout' : resizeInnerHeight ? 'inner' : 'visual'}-height.png`) });
    const composer = await page.locator('#composer').boundingBox();
    expect(composer.y + composer.height).toBeLessThanOrEqual(full - 300);
    await expect(footer).toHaveCSS('padding-bottom', resizeLayoutHeight ? '34px' : '6px');
    const box = await footer.boundingBox();
    expect(box.height).toBe(resizeLayoutHeight ? 54 : 26);
    expect(box.y + box.height).toBe(full - 300);
    await expect(page.locator('#app')).toHaveCSS('height', `${full - 300}px`);
    await prompt.blur();
    await expect(footer).toHaveCSS('padding-bottom', '34px');
    await page.evaluate(full => {
      delete document.documentElement.clientHeight;
      Object.defineProperty(window, 'innerHeight', { value: full, configurable: true });
      Object.defineProperty(visualViewport, 'height', { value: full, configurable: true });
      visualViewport.dispatchEvent(new Event('resize'));
    }, full);
  }
});

test('an open keyboard drops the home-indicator inset so bottom controls sit on it', async ({ page }) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await expect(page.locator('#sessions .session')).toHaveCount(2);
  // Chromium has no home indicator; stand in an iPhone's 34px inset.
  await page.evaluate(() => { const sheet = document.styleSheets[0]; sheet.insertRule(':root { --safe-bottom: 34px; }', sheet.cssRules.length); });
  const padding = () => page.locator('aside').evaluate(el => getComputedStyle(el).paddingBottom);
  expect(await padding()).toBe('34px');
  await page.locator('#search-open').click();
  await expect(page.locator('#search')).toBeFocused();
  // iOS may leave the keyboard closed for scripted focus.
  expect(await padding()).toBe('34px');
  const height = () => page.locator('.shell').evaluate(el => el.getBoundingClientRect().height);
  const full = await page.evaluate(() => innerHeight);
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { value: innerHeight - 300, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  expect(await padding()).toBe('12px');
  expect(await height()).toBe(full - 300);
  // A closing keyboard: the shell fills the screen before iOS reports the taller viewport.
  await page.locator('#search').blur();
  expect(await padding()).toBe('34px');
  expect(await height()).toBe(full);
});
