import { test, expect } from '@playwright/test';
import { SessionService } from '../../src/service.mjs';
import { BridgeSession } from '../../src/live-session.mjs';
import { sessionWindow } from '../../src/client-channel.mjs';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.vibrations = [];
    navigator.vibrate = duration => { window.vibrations.push(duration); return true; };
  });
});

for (const standalone of [false, true]) {
  test(`returning to sessions keeps the list still in ${standalone ? 'home-screen' : 'browser'} mode`, async ({ page, browserName }, testInfo) => {
    if (standalone) await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    const states = Array.from({ length: 24 }, (_, i) => ({ id: String(i), title: `Task ${i}`, cwd: '/project',
      status: i === 0 ? 'working' : 'idle', updatedAt: Date.now() - i * 1000,
      messages: [{ id: 'reply', role: 'assistant', text: `Reply for task ${i}` }] }));
    const service = Object.assign(Object.create(SessionService.prototype), {
      catalog: new Map(states.map(state => [state.id, state])), live: new Map(), pins: new Set(['1', '2', '3']), closedSessions: new Set(), warnings: [],
      assistant: { id: 'miso' }, restoring: new Set(), coordination: { taskForSession: () => undefined, describe: () => undefined },
    });
    service.live.set('0', new BridgeSession(states[0], {}, undefined, () => {}));
    let client, scroll;
    await page.routeWebSocket('**/ws', ws => {
      client = ws; scroll = sessionWindow(service);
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
    const sidebar = page.locator('#sidebar');
    const now = page.getByRole('region', { name: 'Now', exact: true });
    await expect(now).toBeVisible();
    const cdp = browserName === 'chromium' && await page.context().newCDPSession(page);
    const touch = (type, x) => cdp ? cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 300 }],
    }) : page.locator('main').evaluate((main, { type, x }) => main.dispatchEvent(Object.assign(
      new Event(type.toLowerCase(), { bubbles: true, cancelable: true }), {
        touches: type === 'touchEnd' ? [] : [{ clientX: x, clientY: 300 }],
      })), { type, x });
    await page.evaluate(() => addEventListener('touchstart', event => { window.nativeSwipePrevented = event.defaultPrevented; }));
    for (const id of [2, 18]) {
      const initialHaptics = await page.evaluate(() => window.vibrations.length);
      const row = page.locator(`#sessions .session[data-id="${id}"]`);
      await row.scrollIntoViewIfNeeded();
      const initialTop = await sidebar.evaluate(node => node.scrollTop);
      if (id === 18) expect(initialTop).toBeGreaterThan(500);
      const initialNow = (await now.boundingBox()).y;
      await sidebar.evaluate(node => {
        window.sessionListFrames = [];
        const sample = () => {
          window.sessionListFrames.push({ top: node.scrollTop, visible: getComputedStyle(node).visibility === 'visible' });
          window.sessionListFrame = requestAnimationFrame(sample);
        };
        window.sessionListFrame = requestAnimationFrame(sample);
      });
      await row.tap();
      await expect(page.locator('#transcript')).toContainText(`Reply for task ${id}`);
      await expect(page.locator('#app')).not.toHaveClass(/opening/);
      await touch('touchStart', 5);
      await touch('touchMove', 20);
      expect(await page.evaluate(() => window.nativeSwipePrevented)).toBe(true);
      // The swipe must reveal the live list, not the browser's older history screenshot.
      await expect(sidebar).toHaveCSS('visibility', 'visible');
      states[0].updatedAt += 1000;
      states[0].title = `Working during swipe from task ${id}`;
      client.send(JSON.stringify({ type: 'sessions', ...scroll.update() }));
      await expect(now).toContainText(`Working during swipe from task ${id}`);
      await touch('touchMove', 180);
      await page.screenshot({ path: testInfo.outputPath(`swiping-sessions-${id}.png`) });
      expect(await page.evaluate(start => window.vibrations.slice(start), initialHaptics)).toEqual([10]);
      await touch('touchEnd', 180);
      expect(await page.evaluate(start => window.vibrations.slice(start), initialHaptics)).toEqual([10, 10]);
      await expect(page.locator('#app')).not.toHaveClass(/viewing/);
      await expect.poll(() => page.evaluate(() => history.state)).toBeNull();
      await expect(sidebar).toHaveJSProperty('scrollTop', initialTop);
      expect((await now.boundingBox()).y).toBe(initialNow);
      await page.screenshot({ path: testInfo.outputPath(`returned-sessions-${id}.png`) });
      const frames = await page.evaluate(() => {
        cancelAnimationFrame(window.sessionListFrame);
        return window.sessionListFrames;
      });
      await testInfo.attach(`sessions-scroll-${id}`, { body: JSON.stringify(frames), contentType: 'application/json' });
      expect(frames.filter(frame => frame.visible && frame.top !== initialTop)).toEqual([]);
    }
  });
}

for (const standalone of [false, true]) {
  test(`a short right-handed swipe returns to sessions in ${standalone ? 'home-screen' : 'browser'} mode`, async ({ page, browserName }, testInfo) => {
    if (standalone) await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.goto('/#token=browser-test-token-only-123456789012345');
    await page.getByRole('button', { name: /Project Alpha/ }).tap();
    await expect(page.locator('#transcript')).toContainText('Working on Project Alpha');
    await expect(page.locator('#app')).not.toHaveClass(/opening/);
    await page.locator('#prompt').fill('Keep my draft');
    const x = Math.round(page.viewportSize().width * .55);
    // Starting away from the edge must not steal controls, code scrolling, or vertical drags.
    for (const selector of ['#prompt', '#heading', '#session-swipe', '#transcript pre code', '#transcript a']) {
      await page.locator(selector).first().evaluate((node, x) => {
        for (const type of ['touchstart', 'touchmove', 'touchend']) node.dispatchEvent(Object.assign(
          new Event(type, { bubbles: true, cancelable: true }), {
            touches: type === 'touchend' ? [] : [{ clientX: x + (type === 'touchmove' ? 90 : 0), clientY: 300 }],
          }));
      }, x);
      await expect(page.locator('#app')).toHaveClass(/viewing/);
      await expect(page.locator('#app')).not.toHaveClass(/swiping/);
    }
    const prevented = await page.locator('#transcript').evaluate((node, x) => {
      const fire = (type, dx, dy) => !node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        touches: type === 'touchend' ? [] : [{ clientX: x + dx, clientY: 300 + dy }],
      }));
      return [fire('touchstart', 0, 0), fire('touchmove', 90, 140), fire('touchmove', 100, 140), fire('touchend', 100, 140)];
    }, x);
    expect(prevented).toEqual([false, false, false, false]);
    await expect(page.locator('#app')).not.toHaveClass(/swiping/);
    const reply = page.getByText('Working on Project Alpha', { exact: true });
    await reply.scrollIntoViewIfNeeded();
    const box = await reply.boundingBox(), y = box.y + box.height / 2;
    const cdp = browserName === 'chromium' && await page.context().newCDPSession(page);
    // Chromium sends trusted touches; WebKit replays the same path synthetically.
    const touch = (type, x) => cdp ? cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    }) : page.locator('#transcript').evaluate((node, { type, x, y }) => node.dispatchEvent(Object.assign(
      new Event(type.toLowerCase(), { bubbles: true, cancelable: true }), {
        touches: type === 'touchEnd' ? [] : [{ clientX: x, clientY: y }],
      })), { type, x, y });
    await touch('touchStart', x);
    await touch('touchMove', x + 12);
    await touch('touchMove', x + 90);
    await expect(page.locator('#app')).toHaveClass(/swiping/);
    await page.screenshot({ path: testInfo.outputPath('right-handed-swipe.png') });
    await touch('touchEnd', x + 90);
    await expect(page.locator('#app')).not.toHaveClass(/viewing/);
    await expect.poll(() => page.evaluate(() => history.state)).toBeNull();
    await expect(page.getByRole('button', { name: /Project Alpha/ })).toBeVisible();
    await page.getByRole('button', { name: /Project Alpha/ }).tap();
    await expect(page.locator('#prompt')).toHaveValue('Keep my draft');
    await expect(page.locator('#transcript')).toContainText('Working on Project Alpha');
  });
}

for (const standalone of [false, true]) for (const distance of [0, 52, 90]) {
  test(`a live reply cannot strand a ${distance === 0 ? 'tap' : distance < 72 ? 'canceled swipe' : 'completed swipe'} in ${standalone ? 'home-screen' : 'browser'} mode`, async ({ page, browserName }, testInfo) => {
    if (standalone) await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    const state = { id: 'streaming', title: 'Streaming session', cwd: '/project', status: 'working',
      messages: [{ id: 'reply', role: 'assistant', text: 'Swipe from this live reply.' }] };
    let client;
    await page.routeWebSocket('**/ws', ws => {
      client = ws;
      ws.onMessage(raw => {
        const packet = JSON.parse(raw);
        if (packet.type === 'auth') {
          ws.send(JSON.stringify({ type: 'ready' }));
          ws.send(JSON.stringify({ type: 'sessions', sessions: [state] }));
        } else if (packet.op === 'watch') ws.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: 1, state }));
        if (packet.id) ws.send(JSON.stringify({ type: 'response', id: packet.id, ok: true, value: [] }));
      });
    });
    await page.goto('/#token=browser-test-token-only-123456789012345');
    await page.getByRole('button', { name: /Streaming session/ }).tap();
    const reply = page.getByText('Swipe from this live reply.', { exact: true });
    await expect(reply).toBeVisible();
    await expect(page.locator('#app')).not.toHaveClass(/opening/);
    await page.locator('#prompt').fill('Keep this draft');
    const box = await reply.boundingBox(), x = Math.round(page.viewportSize().width * .55), y = box.y + box.height / 2;
    await reply.evaluate(node => { window.swipeTouchTarget = node; });
    const cdp = browserName === 'chromium' && await page.context().newCDPSession(page);
    const touch = (type, x) => cdp ? cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    }) : page.evaluate(({ type, x, y }) => window.swipeTouchTarget.dispatchEvent(Object.assign(
      new Event(type.toLowerCase(), { bubbles: true, cancelable: true }), {
        touches: type === 'touchEnd' ? [] : [{ clientX: x, clientY: y }],
      })), { type, x, y });
    await touch('touchStart', x);
    if (distance) {
      await touch('touchMove', x + 12);
      await touch('touchMove', x + distance);
      await expect(page.locator('#app')).toHaveClass(/swiping/);
    }
    state.messages[0].text = 'The reply updated during the swipe.';
    client.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: 2, state }));
    // The following notice is an ordering barrier: the browser has handled the preceding snapshot.
    client.send(JSON.stringify({ type: 'notice', error: 'Live reply update delivered.' }));
    await expect(page.locator('#notice')).toHaveText('Live reply update delivered.');
    await touch('touchEnd', x + distance);
    if (distance > 72) {
      state.messages[0].text = 'The newest reply after lifting the finger.';
      client.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: 3, state }));
    }
    await expect(page.locator('#app')).not.toHaveClass(/swiping/);
    await expect(page.locator('main')).toHaveCSS('transform', 'none');
    if (distance > 72) {
      await expect(page.locator('#app')).not.toHaveClass(/viewing/);
      await page.getByRole('button', { name: /Streaming session/ }).tap();
    } else await expect(page.locator('#app')).toHaveClass(/viewing/);
    await expect(page.locator('#transcript')).toContainText(state.messages[0].text);
    await expect(page.locator('#prompt')).toHaveValue('Keep this draft');
    await page.screenshot({ path: testInfo.outputPath('swipe-after-live-update.png') });
  });
}

for (const standalone of [false, true]) for (const interruption of ['short swipe', 'second touch', 'touchcancel', 'navigation during settling']) {
test(`${standalone ? 'home-screen' : 'browser'} swipe recovers from ${interruption} while a session is running`, async ({ page }, testInfo) => {
  if (standalone) await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  let client;
  const state = { id: 'running', title: 'Running session', cwd: '/project', status: 'working',
    messages: [{ id: 'reply', role: 'assistant', text: 'Still working' }] };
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
  await page.getByRole('button', { name: /Running session/ }).click();
  await expect(page.locator('#transcript')).toContainText('Still working');
  await page.clock.install();
  await page.locator('main').evaluate((main, interruption) => {
    const touch = (identifier, clientX) => ({ identifier, target: main, clientX, clientY: 300 });
    const fire = (type, touches, changedTouches = touches) => main.dispatchEvent(Object.assign(
      new Event(type, { bubbles: true, cancelable: true }), { touches, changedTouches }));
    fire('touchstart', [touch(1, 5)]);
    const x = ['short swipe', 'second touch'].includes(interruption) ? 57 : 300;
    fire('touchmove', [touch(1, x)]);
    if (interruption === 'second touch') {
      fire('touchstart', [touch(1, x), touch(2, 180)], [touch(2, 180)]);
      fire('touchend', [], [touch(1, x), touch(2, 180)]);
    } else fire(interruption === 'touchcancel' ? 'touchcancel' : 'touchend', [], [touch(1, x)]);
  }, interruption);
  if (['short swipe', 'touchcancel'].includes(interruption)) {
    await page.clock.runFor(250);
    await expect(page.locator('#prompt')).toBeVisible();
  }
  expect(await page.evaluate(() => window.vibrations)).toEqual(interruption === 'navigation during settling' ? [10, 10] : [10]);
  state.messages[0].text = 'Work continues';
  client.send(JSON.stringify({ type: 'snapshot', sessionId: state.id, version: 2, state }));
  // Dispatch the button click before the 200ms settle timer can run.
  await page.getByRole('button', { name: 'Show sessions' }).dispatchEvent('click');
  await page.getByRole('button', { name: /Running session/ }).click();
  await page.clock.runFor(250);
  await expect(page.locator('#prompt')).toBeVisible();
  await expect(page.locator('#transcript')).toContainText('Work continues');
  await expect(page.locator('main')).toHaveCSS('transform', 'none');
  await expect(page.locator('#app')).not.toHaveClass(/swiping/);
  await page.screenshot({ path: testInfo.outputPath('reopened-session.png') });
  await testInfo.attach('reopened-session', { body: await page.locator('body').ariaSnapshot(), contentType: 'text/plain' });
});
}

test('edge swipes leave header controls and desktop navigation alone', async ({ page }) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(page.locator('#app')).not.toHaveClass(/opening/);
  const start = node => !node.dispatchEvent(Object.assign(new Event('touchstart', { bubbles: true, cancelable: true }), {
    touches: [{ clientX: 5, clientY: 30 }],
  }));
  expect(await page.locator('#back').evaluate(start)).toBe(false);
  await page.getByRole('button', { name: 'Show sessions' }).click();
  await expect(page.locator('#app')).not.toHaveClass(/viewing/);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  expect(await page.locator('main').evaluate(start)).toBe(false);
  await page.locator('main').evaluate(main => {
    for (const type of ['touchmove', 'touchend']) main.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      touches: type === 'touchend' ? [] : [{ clientX: 300, clientY: 30 }],
    }));
  });
  await expect(page.locator('#sidebar')).toBeVisible();
  await expect(page.locator('#transcript')).toContainText('Working on Project Alpha');
  await expect(page.locator('main')).toHaveCSS('transform', 'none');
});
