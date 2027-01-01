// Run against the published game or a local static preview. Separate contexts
// force the controller through the same WebRTC path used by a second device.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'https://ahadhashmani.github.io/AhadHashmani/';
const browser = await chromium.launch({
  executablePath: process.env.PAPER_CHROMIUM || undefined,
  args: ['--use-fake-device-for-media-stream', '--allow-loopback-in-peer-connection'],
});
try {
  const errors = [];
  const tv = await browser.newPage({ reducedMotion: 'reduce', permissions: ['microphone'] });
  const phone = await browser.newPage({ viewport: {width:390,height:844}, permissions: ['microphone'] });
  for (const page of [tv, phone]) {
    page.on('pageerror', err => errors.push(err.message));
    page.on('response', r => { if (r.status() >= 400) errors.push(new URL(r.url()).pathname); });
  }
  await tv.goto(url, {waitUntil:'domcontentloaded'});
  await tv.waitForFunction(() => document.querySelector('#pair-link')?.href.includes('#peer='));
  const link = new URL(await tv.locator('#pair-link').getAttribute('href'));
  assert.equal(link.origin, new URL(url).origin);
  assert.equal(await tv.locator('.card img.card-art').count(), 11);
  const alternate = tv.locator('.card-alt[data-play="paper-tennis"]');
  for (const [width, height] of [[390,844], [800,600], [1280,720]]) {
    await tv.setViewportSize({width, height});
    assert.ok(await alternate.evaluate(el => el.offsetHeight >= 44 && parseFloat(getComputedStyle(el).fontSize) >= 14));
    assert.ok(await tv.locator('.card-body h3').evaluateAll(titles =>
      titles.length === 11 && titles.every(el => el.scrollWidth <= el.clientWidth && parseFloat(getComputedStyle(el).fontSize) >= 22)));
  }
  await phone.goto(link.href, {waitUntil:'domcontentloaded'});
  await phone.fill('#nickname', 'Preview');
  await phone.selectOption('#friend', 'fox');
  // Check both the rendered model and the idle clip before submitting.
  if (await phone.evaluate(() => Boolean(document.createElement('canvas').getContext('webgl2')))) {
    await phone.waitForSelector('#friend-preview[data-friend-model="fox"]');
    const first = await phone.locator('#friend-preview').evaluate(el => el.toDataURL());
    await phone.waitForFunction(frame => document.querySelector('#friend-preview').toDataURL() !== frame, first);
  }
  await phone.click('#identity button');
  await phone.click('#buttons-only');
  await tv.waitForSelector('#presence.live');
  if (await phone.locator('#friend-preview[data-friend-model]').count()) {
    await phone.waitForSelector('#mini[data-friend-model="fox"]');
  }
  await tv.click('.card-play[data-play=race]');
  await phone.waitForFunction(() => document.body.dataset.game === 'race');
  await phone.click('#playtest');
  await phone.getByText('Start sharing').waitFor();
  await tv.click('#nav-lobby');
  await tv.getByRole('button',{ name:'Feedback',exact:true }).click();
  await tv.getByText('Review on GitHub').waitFor();
  assert.deepEqual(errors, []);
  console.log('All covers, pairing, Grand Prix and feedback controls passed.');
} finally {
  await browser.close();
}
