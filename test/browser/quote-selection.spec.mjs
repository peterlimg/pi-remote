import { test, expect } from '@playwright/test';

test('quote a selected passage into a draft and send it with the reply', async ({ page }) => {
  await page.goto('/#token=browser-test-token-only-123456789012345');
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  const quote = page.locator('#composer').getByRole('button', { name: 'Quote selection' }), prompt = page.locator('#prompt');
  const reply = 'Which checks should I run?';
  await prompt.fill(reply);
  await expect(quote).toBeHidden();
  const passage = page.locator('#transcript .message-text').filter({ hasText: 'The relay is ready.' }).first();
  const preview = page.getByRole('group', { name: 'Quoted selection' });
  const selectPassage = async () => {
    await passage.locator('strong').click();
    await passage.evaluate(body => {
      body.querySelector('strong').scrollIntoView({ block: 'center' });
      const range = new Range();
      range.setStart(body.querySelector('strong').firstChild, 4);
      const end = body.querySelector('p:nth-child(2)').firstChild;
      range.setEnd(end, end.length);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
  };
  await selectPassage();
  await expect(quote).toBeVisible();
  const before = await quote.boundingBox();
  await page.locator('#transcript').evaluate(box => { box.scrollTop += 32; });
  expect((await quote.boundingBox()).y).toBeCloseTo(before.y, 0);
  await quote.evaluate(button => button.addEventListener('touchstart', () => {
    window.getSelection().removeAllRanges();
  }, { once: true }));
  await quote.tap();
  const draft = '> relay is ready.\n> \n> Run the checks before deploying:\n\n' + reply;
  await expect(prompt).toHaveValue(reply);
  await expect(preview).toContainText('relay is ready. Run the checks before deploying:');
  expect(await preview.locator('span').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Remove quote' }).tap();
  await expect(preview).toBeHidden();
  await expect(prompt).toHaveValue(reply);
  await selectPassage();
  await quote.tap();
  await expect(prompt).toBeFocused();
  await expect(quote).toBeHidden();
  await page.locator('#back').click();
  await page.getByRole('button', { name: /Project Beta/ }).click();
  await expect(prompt).toHaveValue('');
  await expect(preview).toBeHidden();
  await page.locator('#back').click();
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(prompt).toHaveValue(reply);
  await expect(preview).toBeVisible();
  await page.locator('#send').tap();
  await expect(preview).toBeHidden();
  await expect(prompt).toHaveValue('');
  await page.reload();
  await page.getByRole('button', { name: /Project Alpha/ }).click();
  await expect(page.locator('#transcript .message.user .message-text').last()).toHaveJSProperty('textContent', draft);
});
