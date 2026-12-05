import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { startHost } from '../../src/host.mjs';
import { loadConfig } from '../../src/config.mjs';

test('Miso keeps failed check-ins useful and background compaction out of the chat', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'miso-checkin-')), config = loadConfig(dir);
  const host = await startHost({ dir, config, roots: [dir], relayUrl: '', port: 0, workerOptions: { bin: process.execPath,
    prefix: [fileURLToPath(new URL('../fixtures/fake-pi.mjs', import.meta.url))] } });
  try {
    await page.goto(`http://127.0.0.1:${host.http.address().port}/#token=${config.clientToken}`);
    await expect(page.locator('#connection')).toHaveText('Computer connected');
    await expect(page.locator('#assistant-open')).toBeHidden();
    await page.evaluate(() => localStorage.setItem('pi-remote-show-miso', '1'));
    await page.reload();
    await page.locator('#assistant-open').click();
    await expect(page.locator('#title')).toHaveText('Miso');
    const id = host.assistant.id, event = { sessionId: 'a'.repeat(64), kind: 'finished', title: 'Video',
      snapshot: { preview: 'Compressed video is ready.' }, at: new Date().toISOString() };
    let compactions = 0;
    host.service.live.get(id).worker.on('event', event => { if (event.type === 'compaction_end') compactions++; });
    await host.service.dispatch(id, randomUUID(), { type: 'taskEvent', text: '[Pi Remote session events]\n' + JSON.stringify([event]) });
    await expect(page.locator('.thread-row')).toContainText('Compressed video is ready.');
    await expect(page.locator('.thread-group')).toContainText('1 session update. Summary unavailable.');
    expect(compactions).toBe(0);
    await page.locator('#prompt').fill('provider error'); await page.locator('#send').click();
    await expect(page.locator('.message-error')).toHaveText('Reply failed. Try again.');
    writeFileSync(join(dir, 'assistant', 'retry-result.json'), JSON.stringify({ success: true }));
    await page.locator('#prompt').fill('retry reply'); await page.locator('#send').click();
    await expect(page.locator('#transcript')).toContainText('Recovered reply.');
    await expect.poll(() => compactions).toBe(1);
    expect(host.service.live.get(id).state.error).toBeUndefined();
    await expect(page.locator('#notice')).toBeHidden();
  } finally { await page.close(); await host.close(); rmSync(dir, { recursive: true, force: true }); }
});
