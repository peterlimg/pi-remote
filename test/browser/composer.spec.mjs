import { test, expect } from '@playwright/test';

test('focusing the message field has no tap overlay or border change', async ({ page }) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  const prompt = page.locator('#prompt'), composer = page.locator('#composer');
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await page.locator('#transcript').focus();
    const background = await composer.evaluate(node => getComputedStyle(node).backgroundColor);
    const border = await composer.evaluate(node => getComputedStyle(node).borderColor);
    // Native tap feedback is transient and is not reliably captured by screenshots.
    await expect(prompt).toHaveCSS('-webkit-tap-highlight-color', 'rgba(0, 0, 0, 0)');
    await prompt.tap();
    await expect(prompt).toBeFocused();
    await expect(composer).toHaveCSS('background-color', background);
    await expect(composer).toHaveCSS('border-color', border);
    await expect(prompt).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
});

test('Space ignores cached follow-ups until the reopened session refreshes', async ({ page }) => {
  const alpha = { id: 'alpha', title: 'Alpha', cwd: '/project', status: 'idle', messages: [
    { id: 'offer', role: 'assistant', stopReason: 'stop', text: 'Should I review the changes?' }
  ] };
  const beta = { id: 'beta', title: 'Beta', cwd: '/project', status: 'idle', messages: [] };
  let refresh;
  await page.routeWebSocket('**/ws', ws => ws.onMessage(raw => {
    const p = JSON.parse(raw), send = packet => ws.send(JSON.stringify(packet));
    const reply = () => send({ type: 'response', id: p.id, ok: true, value: [] });
    if (p.type === 'auth') {
      send({ type: 'ready' });
      send({ type: 'sessions', sessions: [alpha, beta] });
    } else if (p.op === 'watch') {
      const state = p.sessionId === alpha.id ? alpha : beta;
      const snapshot = () => { send({ type: 'snapshot', sessionId: state.id, version: 0, state }); reply(); };
      if (state.status === 'working') refresh = snapshot;
      else snapshot();
    } else reply();
  }));
  await page.goto('/#token=browser-test-token-only-123456789012345');
  const prompt = page.locator('#prompt'), followUp = page.locator('#follow-up');
  await page.locator('.session[data-id=alpha]').tap();
  await expect(followUp).toBeVisible();
  await page.locator('#back').tap();
  await page.locator('.session[data-id=beta]').tap();
  await expect(page.locator('#status')).toHaveText('idle');
  alpha.status = 'working';
  await page.locator('#back').tap();
  await page.locator('.session[data-id=alpha]').tap();
  await expect.poll(() => !!refresh).toBe(true);
  await prompt.press('Space');
  await expect(prompt).toHaveValue(' ');
  await prompt.fill('');
  await expect(followUp).toBeHidden();
  refresh();
  await expect(page.locator('#status')).toHaveText('working');
  await expect(followUp).toBeHidden();
});

test('compact composer keeps controls reachable across draft, working and offline states', async ({ page }, testInfo) => {
  const state = { id: 'composer', title: 'Review changes', cwd: '/project', status: 'idle',
    model: 'openai-codex/gpt-6.2-sol', modelName: 'GPT-6.2 Sol', thinkingLevel: 'xhigh', messages: [
      { id: 'reply', role: 'assistant', stopReason: 'stop', text: 'Fixed the issue. All tests passed.' }
    ] };
  const commands = [];
  let client, version = 0;
  const snapshot = () => client.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: ++version, state }));
  await page.routeWebSocket('**/ws', ws => {
    client = ws;
    ws.onMessage(raw => {
      const p = JSON.parse(raw);
      if (p.type === 'auth') {
        ws.send(JSON.stringify({ type: 'ready', supportsImages: true, supportsVoice: true, voiceInput: 'webrtc-buffered' }));
        ws.send(JSON.stringify({ type: 'sessions', sessions: [state] }));
      } else {
        if (p.op === 'watch') snapshot();
        if (p.op === 'command') commands.push(p.command);
        ws.send(JSON.stringify({ type: 'response', id: p.id, ok: true, value: [] }));
      }
    });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Review changes/ }).click();
  await expect(page.locator('#app')).not.toHaveClass(/opening/);
  await expect(page.locator('#model-name')).toHaveText('GPT-6.2 Sol');
  await expect(page.locator('#voice-record')).toBeVisible();
  await expect(page.locator('#reasoning-value')).toHaveText('XHigh');
  await expect(page.locator('#reasoning-control')).toHaveAttribute('title', 'Change reasoning effort: Extra high');
  await expect(page.locator('#reasoning-control')).toBeVisible();
  await expect(page.locator('#prompt')).toHaveAttribute('placeholder', 'Type / for commands');
  await expect(page.locator('#follow-up')).toBeHidden();
  await expect(page.locator('#abort')).toBeHidden();
  await expect(page.locator('#commands')).toBeEnabled();
  const rowFits = async () => {
    await expect(page.locator('#abort:not([hidden]), #send:not([hidden])')).toHaveCount(1);
    await expect(page.locator('#reasoning-value')).toBeVisible();
    const controls = await page.locator('#attach, #model, #reasoning-control, #fast-mode:not([hidden]), #commands, #voice-record:not([hidden]), #abort:not([hidden]), #send:not([hidden])')
      .evaluateAll(nodes => nodes.map(node => {
        const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, width: r.width, height: r.height };
      }).sort((a, b) => a.y - b.y || a.x - b.x));
    for (const [i, control] of controls.entries()) {
      expect(control.height).toBeGreaterThanOrEqual(44);
      expect(control.width).toBeGreaterThanOrEqual(44);
      expect(control.x).toBeGreaterThanOrEqual(8);
      expect(control.right).toBeLessThanOrEqual(page.viewportSize().width - 8);
      if (page.viewportSize().width >= 375) expect(Math.abs(control.y - controls[0].y)).toBeLessThan(1);
      if (i) {
        const previous = controls[i - 1];
        if (Math.abs(control.y - previous.y) < 1) expect(control.x).toBeGreaterThanOrEqual(previous.right - 1);
        else expect(control.y).toBeGreaterThanOrEqual(previous.y + previous.height - 1);
      }
    }
    for (const label of await page.locator(state.modelName ? '#model-name, #reasoning-value' : '#reasoning-value').all()) {
      expect(await label.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight), await label.textContent()).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  };
  await expect(page.getByRole('button', { name: 'Fast mode', exact: true })).toBeHidden();
  state.fastMode = true; snapshot();
  await expect(page.getByRole('button', { name: 'Fast mode', exact: true })).toBeVisible();
  for (const width of [320, 375, 390, 430, 484, 485, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await rowFits();
  }
  await page.setViewportSize({ width: 375, height: 500 });
  for (const [thinkingLevel, label] of [['minimal', 'Min'], ['medium', 'Med'], ['xhigh', 'XHigh']]) {
    state.thinkingLevel = thinkingLevel; snapshot();
    await expect(page.locator('#reasoning-value')).toHaveText(label);
    await rowFits();
  }
  await page.setViewportSize({ width: 390, height: 500 });
  await page.locator('#prompt').tap();
  await expect(page.locator('#model')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('composer-mobile.png') });
  state.status = 'working'; snapshot();
  await expect(page.locator('#abort')).toBeVisible();
  await expect(page.locator('#send')).toBeHidden();
  await expect(page.locator('#commands')).toBeEnabled();
  await rowFits();
  await expect(page.locator('#prompt')).toHaveAttribute('placeholder', 'Message Pi while it works…');
  const settingsWidth = (await page.locator('.composer-settings').boundingBox()).width;
  await page.locator('#prompt').fill('Keep working on the tests');
  await expect(page.locator('#send')).toBeVisible();
  await expect(page.locator('#abort')).toBeHidden();
  await rowFits();
  expect((await page.locator('.composer-settings').boundingBox()).width).toBeCloseTo(settingsWidth, 1);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: testInfo.outputPath('composer-working-draft-mobile-dark.png') });
  Object.assign(state, { model: 'openai-codex/gpt-6.3-astra', modelName: 'GPT-6.3 Astra', persistentMode: true });
  snapshot();
  await expect(page.locator('#model-name')).toHaveText('6.3 Astra');
  await expect(page.locator('#model')).toHaveAccessibleName('Switch model: GPT-6.3 Astra');
  await expect(page.locator('#reasoning-value')).toHaveText('Persistent');
  await page.locator('#prompt').fill('');
  await expect(page.locator('#abort')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('composer-persistent-mobile-dark.png') });
  await expect(page.locator('#model-name')).toHaveCSS('white-space', 'nowrap');
  for (const width of [371, 375, 390, 410, 430]) {
    await page.setViewportSize({ width, height: 500 });
    await rowFits();
  }
  await page.locator('#prompt').fill('Keep working on the tests');
  delete state.persistentMode;
  delete state.modelName;
  state.model = 'custom/provider/a-very-long-model-name-that-must-not-hide-the-send-button'; state.thinkingLevel = 'xhigh'; snapshot();
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.locator('#reasoning-value')).toHaveText('XHigh');
  await rowFits();
  await page.locator('#prompt').fill('');
  await expect(page.locator('#abort')).toBeVisible();
  await expect(page.locator('#send')).toBeHidden();
  await rowFits();
  await page.locator('#image-files').setInputFiles({ name: 'image.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=', 'base64') });
  await expect(page.locator('#send')).toBeVisible();
  await expect(page.locator('#abort')).toBeHidden();
  await rowFits();
  await page.getByRole('button', { name: 'Remove image.png' }).click();
  await expect(page.locator('#send')).toBeHidden();
  await expect(page.locator('#abort')).toBeVisible();
  await rowFits();
  const prompt = page.locator('#prompt'), followUp = page.locator('#follow-up');
  state.messages.push({ id: 'finished', role: 'assistant', stopReason: 'stop', text: 'Would you like me to review the changes?' });
  snapshot();
  await expect(page.locator('#transcript')).toContainText('Would you like me');
  await expect(followUp).toBeHidden();
  state.status = 'idle'; state.model = 'anthropic/claude-sonnet-4-6'; snapshot();
  await expect(page.locator('#send')).toBeVisible();
  await expect(followUp).toHaveText('Please review the changes. Space to insert');
  await expect(followUp.locator('kbd')).toBeVisible();
  await expect(prompt).toHaveValue('');
  await page.locator('#send').tap();
  await page.screenshot({ path: testInfo.outputPath('composer-follow-up-mobile.png') });
  await prompt.pressSequentially('My draft');
  await expect(prompt).toHaveValue('My draft');
  await expect(followUp).toBeHidden();
  await prompt.fill('');
  await prompt.press('Space');
  await expect(prompt).toHaveValue('Please review the changes.');
  await expect(followUp).toBeHidden();
  await prompt.press('Space');
  await expect(prompt).toHaveValue('Please review the changes. ');
  expect(commands).toEqual([]);
  await prompt.fill('');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await rowFits();
  await page.screenshot({ path: testInfo.outputPath('composer-desktop-dark.png') });
  state.messages.push({ id: 'choice', role: 'assistant', stopReason: 'stop', text: 'Should I review the changes or run the tests?' });
  snapshot();
  await expect(followUp).toBeHidden();
  state.messages.pop();
  state.status = 'saved'; snapshot();
  await expect(page.locator('#resume')).toBeVisible();
  await expect(followUp).toBeHidden();
  await expect(page.getByRole('button', { name: 'Fast mode', exact: true })).toBeHidden();
  await expect(page.locator('#send')).toBeDisabled();
  await expect(page.locator('#commands')).toBeDisabled();
  await expect(page.locator('#model')).toBeDisabled();
  await expect(page.locator('#reasoning-control')).toBeDisabled();
  await expect(page.locator('#composer-hint')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 568 });
  expect((await page.locator('#send').boundingBox()).x + 44).toBeLessThanOrEqual(312);
  await rowFits();
  const toolbar = await page.locator('.composer-toolbar').boundingBox();
  expect((await page.locator('#resume').boundingBox()).y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
});
