import { test, expect } from '@playwright/test';
import { SessionService } from '../../src/service.mjs';
import { BridgeSession } from '../../src/live-session.mjs';
import { sessionWindow } from '../../src/client-channel.mjs';

for (const iosSwitch of [false, true]) test(`swiping or holding the title switches to neighbouring sessions${iosSwitch ? ' through the iOS haptic switch' : ''}`, async ({ page }, testInfo) => {
  // iOS has no navigator.vibrate but supports <input switch>, so the dots get an invisible native switch on top.
  if (iosSwitch) await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'vibrate', { value: undefined });
    Object.defineProperty(HTMLInputElement.prototype, 'switch', { value: false, writable: true });
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const states = Array.from({ length: 6 }, (_, i) => ({ id: String(i), title: `Task ${i}`, cwd: '/project',
    status: i === 0 ? 'working' : 'idle', updatedAt: Date.now() - i * 1000,
    messages: [{ id: 'reply', role: 'assistant', text: `Reply for task ${i}` }] }));
  // The last session has a reply this device has not read, below the fold of the nearby list.
  await page.addInitScript(() => localStorage.setItem('pi-remote-seen', JSON.stringify({ 5: 0 })));
  // An idle pinned session tops the main list but stays out of the dots and the nearby list.
  states.push({ id: 'pinned', title: 'Pinned notes', cwd: '/project', status: 'idle', updatedAt: Date.now(), messages: [] });
  const service = Object.assign(Object.create(SessionService.prototype), {
    catalog: new Map(states.map(state => [state.id, state])), live: new Map(), pins: new Set(['pinned']), closedSessions: new Set(), warnings: [],
    restoring: new Set(),
  });
  service.live.set('0', new BridgeSession(states[0], {}, undefined, () => {}));
  await page.routeWebSocket('**/ws', ws => {
    const scroll = sessionWindow(service);
    ws.onMessage(raw => {
      const packet = JSON.parse(raw);
      if (packet.type === 'auth') ws.send(JSON.stringify({ type: 'ready', supportsSessionSections: true }));
      else if (packet.op === 'list') ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true, value: scroll.request(packet) }));
      else {
        if (packet.op === 'watch') ws.send(JSON.stringify({ type: 'snapshot', sessionId: packet.sessionId, version: 1,
          state: states.find(state => state.id === packet.sessionId) }));
        if (packet.id) ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true, value: [] }));
      }
    });
  });
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await expect(page.locator('#sessions .session[data-id="pinned"]')).toHaveCount(1);
  await page.locator('#sessions .session[data-id="2"]').tap();
  await expect(page.locator('#title')).toHaveText('Task 2');
  await expect(page.locator('#heading-prev')).toContainText('Task 1');
  await expect(page.locator('#heading-next')).toContainText('Task 3');
  await expect(page.locator('#session-dots i')).toHaveCount(6);
  const dot = () => page.locator('#session-dots b').evaluate(node => node.style.transform);
  expect(await dot()).toBe('translateX(24px)');
  // Five dots sit in the strip above the composer; the dot beyond the window's end shrinks to hint at more.
  expect((await page.locator('#heading').boundingBox()).height).toBe(44);
  await expect(page.locator('#session-swipe')).toBeVisible();
  await expect(page.locator('#session-swipe .session-swipe-haptic')).toHaveCount(iosSwitch ? 1 : 0);
  expect(await page.locator('#session-dots').evaluate(node => node.offsetWidth)).toBe(54);
  await expect(page.locator('#session-dots i.edge')).toHaveCount(1);
  await page.locator('.conversation-header').screenshot({ path: testInfo.outputPath('title-dots.png') });
  // Until the first swipe, the next title peeks in once.
  await expect.poll(() => page.locator('#heading-strip').evaluate(node => node.style.transform)).toBe('translateX(-20px)');
  await expect(page.locator('#app')).not.toHaveClass(/opening/);
  if (iosSwitch) { await page.locator('#heading').hover(); await page.mouse.down(); }
  await expect.poll(() => page.locator('#heading-strip').evaluate(node => node.style.transform)).toBe('');
  if (iosSwitch) await page.mouse.up();

  const box = await page.locator('#heading').boundingBox(), y = box.y + box.height / 2;
  const drag = async (from, to, during, atY = y) => {
    await page.mouse.move(from, atY); await page.mouse.down();
    await page.mouse.move(to, atY, { steps: 8 }); await during?.(); await page.mouse.up();
  };
  // The bright dot and the conversation follow the finger toward the next session.
  await drag(box.x + box.width - 20, box.x + 20, async () => {
    expect(parseFloat((await dot()).slice(11))).toBeGreaterThan(26);
    expect(await page.locator('#transcript').evaluate(node => node.style.transform)).toMatch(/^translateX\(-/);
  });
  await expect(page.locator('#title')).toHaveText('Task 3');
  await expect(page.locator('#transcript')).toContainText('Reply for task 3');
  expect(await dot()).toBe('translateX(36px)');
  // A ring marks the session switching started from.
  await expect(page.locator('#session-dots i.origin')).toHaveCount(1);
  expect(await page.locator('#session-dots i').nth(2).getAttribute('class')).toContain('origin');
  expect(await page.evaluate(() => localStorage.getItem('pi-remote-title-swipe-learned'))).toBe('1');
  // Swiping the other way returns to where you started, with that thread sliding in alongside.
  await page.locator('#transcript').evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  await drag(box.x + 20, box.x + box.width - 20, async () => {
    await expect(page.locator('.transcript-peek')).toContainText('Reply for task 2');
    const [peek, thread] = await Promise.all(['.transcript-peek', '#transcript'].map(selector => page.locator(selector).boundingBox()));
    expect(Math.round(peek.x + peek.width)).toBe(Math.round(thread.x));
    await page.screenshot({ path: testInfo.outputPath(`peek${iosSwitch ? '-ios' : ''}.png`) });
  });
  await expect(page.locator('.transcript-peek')).toHaveCount(0);
  await expect(page.locator('#title')).toHaveText('Task 2');
  await expect(page.locator('#transcript')).toContainText('Reply for task 2');
  const strip = await page.locator('#session-swipe').boundingBox(), stripY = strip.y + strip.height / 2;
  const center = strip.x + strip.width / 2;
  await drag(center, center - 70, async () => {
    await expect(page.locator('.transcript-peek')).toContainText('Reply for task 3');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.locator('.transcript-peek')).toHaveCount(0);
    for (const id of ['heading-strip', 'transcript']) await expect(page.locator('#' + id)).toHaveCSS('transform', 'none');
  }, stripY);
  expect(await dot()).toBe('translateX(24px)');
  // The strip above the composer switches too, and a double tap returns to where switching started.
  // On iOS the finger lands on the native switch itself; its events still drive the strip.
  if (iosSwitch) expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).className, [strip.x + strip.width / 2, stripY])).toBe('session-swipe-haptic');
  // The go-to-bottom button rises above the strip instead of covering its handle.
  expect(await page.locator('#scroll-bottom').evaluate(button => {
    button.hidden = false; const bottom = button.getBoundingClientRect().bottom; button.hidden = true;
    return bottom;
  })).toBeLessThanOrEqual(strip.y);
  for (const title of ['Task 3', 'Task 4']) {
    await drag(strip.x + strip.width - 10, strip.x + 10, undefined, stripY);
    await expect(page.locator('#title')).toHaveText(title);
  }
  await page.mouse.click(strip.x + strip.width / 2, stripY);
  await page.mouse.click(strip.x + strip.width / 2, stripY);
  await expect(page.locator('#title')).toHaveText('Task 2');
  await expect(page.locator('#transcript')).toContainText('Reply for task 2');
  expect(await dot()).toBe('translateX(24px)');
  // A short drag snaps back instead of switching.
  await drag(box.x + box.width / 2, box.x + box.width / 2 + 20);
  await expect(page.locator('#title')).toHaveText('Task 2');
  expect(await dot()).toBe('translateX(24px)');

  // Holding the title does nothing; only the dots open the nearby sessions.
  await page.mouse.move(box.x + box.width / 2, y); await page.mouse.down();
  await page.waitForTimeout(700);
  await expect(page.locator('#nearby-sessions')).toBeHidden();
  await page.mouse.up();

  // Holding the dots enlarges them and opens the list just above them.
  await page.mouse.move(strip.x + strip.width / 2, stripY); await page.mouse.down();
  await expect(page.locator('#session-swipe')).toHaveClass(/pressing/);
  await expect(page.locator('#nearby-sessions')).toBeVisible();
  await expect(page.locator('#session-swipe')).toHaveClass(/held/);
  await page.mouse.up();
  // Lifting the finger after the hold leaves the list open.
  await expect(page.locator('#nearby-sessions')).toBeVisible();
  // A few rows show at once and the rest scroll.
  await expect(page.locator('#nearby-list button')).toHaveCount(6);
  expect(await page.locator('#nearby-list').evaluate(menu => menu.scrollHeight > menu.clientHeight && menu.clientHeight < 5.5 * 52)).toBe(true);
  const pane = await page.locator('#nearby-sessions').boundingBox();
  expect(pane.y + pane.height).toBeLessThanOrEqual(strip.y + 1);
  expect(pane.y + pane.height).toBeGreaterThan(strip.y - 12);
  await expect(page.locator('#nearby-sessions [aria-current=true]')).toContainText('Task 2');
  // Line 2 says what each session is doing; a pill counts sessions below the fold that need you.
  await expect(page.locator('#nearby-list button', { hasText: 'Task 0' })).toContainText('Working');
  await expect(page.locator('#nearby-list button', { hasText: 'Task 1' })).toContainText('Pi: Reply for task 1');
  await expect(page.locator('#nearby-up')).toBeHidden();
  await expect(page.locator('#nearby-down')).toHaveText('↓ 1 new');
  await page.screenshot({ path: testInfo.outputPath(`nearby-sessions${iosSwitch ? '-ios' : ''}.png`) });
  await page.locator('#nearby-down').tap();
  await expect(page.locator('#nearby-list button', { hasText: 'Task 5' })).toBeInViewport();
  await expect(page.locator('#nearby-list button', { hasText: 'Task 5' })).toContainText(/^Task 5Reply for task 5/);
  await expect(page.locator('#nearby-down')).toBeHidden();
  await page.locator('#nearby-list button', { hasText: 'Task 1' }).tap();
  await expect(page.locator('#nearby-sessions')).toBeHidden();
  await expect(page.locator('#title')).toHaveText('Task 1');
  await expect(page.locator('#transcript')).toContainText('Reply for task 1');
  expect(errors).toEqual([]);
});
