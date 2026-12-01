// Timecard hours rules: rounding, lunch, away, holiday (8.00H), PTO (normal day), Friday-holiday ripple,
// planner-driven days (part-day PTO, unpaid shutdown) and the week's dates.
const { launch, planWith, openApp, suite } = require('./helpers');
const t = suite('Timecard rules');

(async () => {
  const b = await launch();
  const MON = '2026-11-02T09:00:00';   // week of Nov 2-6 2026: no company holidays
  const open = (extra, opts = {}) => openApp(b, Object.assign({ date: MON, plan: planWith(extra) }, opts));
  const text = (page, sel) => page.evaluate(s => document.querySelector(s).innerText.replace(/\s+/g, ' ').trim(), sel);
  const setTime = (page, id, v) => page.evaluate(([i, val]) => { const el = document.getElementById(i); el.value = val; el.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  const totals = async page => ({ total: await text(page, '#total'), target: await text(page, '#target-display'), diff: await text(page, '#diff'), sub: await text(page, '#diff-sub') });
  const pill = (page, i) => text(page, `#pill-${i}`);

  // default week
  let a = await open({});
  let s = await totals(a.page);
  t.ok('default week: 40.00H against a 40H target, on target', s.total === '40.00H' && s.target === '40H' && s.diff === 'ON TARGET', JSON.stringify(s));
  t.ok('default pills: Mon-Thu 8.25H, Fri 7.00H', (await Promise.all([0, 1, 2, 3, 4].map(i => pill(a.page, i)))).join(',') === '8.25H,8.25H,8.25H,8.25H,7.00H');
  t.ok('week label and dates are the real calendar week', await text(a.page, '#weekLabel') === 'WEEK OF NOV 2' && (await text(a.page, '#date-0')).includes('NOV 2') && (await text(a.page, '#date-4')).includes('NOV 6'));
  t.ok('today is marked on its row', await a.page.evaluate(() => document.getElementById('card-0').classList.contains('is-today') && !document.getElementById('card-1').classList.contains('is-today')));

  // rounding to the nearest quarter hour, lunch, away
  await setTime(a.page, 'in-0', '08:07');
  t.ok('clock-in 08:07 rounds down to 08:00', await pill(a.page, 0) === '8.25H');
  await setTime(a.page, 'in-0', '08:08');
  t.ok('clock-in 08:08 rounds up to 08:15 (8.00H)', await pill(a.page, 0) === '8.00H');
  await setTime(a.page, 'in-0', '08:00'); await setTime(a.page, 'out-0', '17:08');
  t.ok('clock-out 17:08 rounds up to 17:15', await pill(a.page, 0) === '8.25H');
  await setTime(a.page, 'out-0', '17:15');
  await a.page.click('.lunch-btn[data-day="0"][data-val="45"]');
  t.ok('45-minute lunch gives 8.50H', await pill(a.page, 0) === '8.50H');
  await a.page.click('.lunch-btn[data-day="0"][data-val="60"]');
  await a.page.click('.away-btn[data-day="1"]'); await a.page.fill('#a-out', '14:00'); await a.page.fill('#a-in', '14:30'); await a.page.click('#a-save');
  t.ok('an away block is subtracted (8.25 - 0.50 = 7.75H)', (await pill(a.page, 1)).startsWith('7.75H') && (await pill(a.page, 1)).includes('AWAY −0.50'), await pill(a.page, 1));
  t.ok('no page errors (default week)', a.errors.length === 0, a.errors.join('|')); await a.ctx.close();

  // holiday mid-week credits 8.00H -> week 15 minutes short
  a = await open({});
  await a.page.click('.hol-btn[data-day="1"]'); s = await totals(a.page);
  t.ok('Tue holiday: credited 8.00H, week 0.25H short', await pill(a.page, 1) === '8.00H' && s.total === '39.75H' && s.diff === '-0.25H' && /15 MIN SHORT/.test(s.sub), JSON.stringify(s));
  t.ok('Tue holiday: banner says to make up the 15 minutes', /WEEK IS 0\.25H SHORT/.test(await text(a.page, '#holiday-banner')));
  t.ok('Tue holiday: written to the planner as a holiday', await a.page.evaluate(() => JSON.parse(localStorage.getItem('pto-planner-v1')).days['2026-11-03'].t) === 'hol');
  await a.page.click('.hol-btn[data-day="1"]'); s = await totals(a.page);
  t.ok('toggling it off restores the 40.00H week', s.total === '40.00H' && s.diff === 'ON TARGET');
  await a.ctx.close();

  // PTO credits the day's normal hours
  a = await open({});
  await a.page.click('.pto-btn[data-day="2"]'); s = await totals(a.page);
  t.ok('Wed PTO: credited 8.25H, still on target', await pill(a.page, 2) === '8.25H' && s.total === '40.00H' && s.diff === 'ON TARGET');
  await a.page.click('.pto-btn[data-day="4"]'); s = await totals(a.page);
  t.ok('Fri PTO: credited 7.00H (not 8.25), still on target', await pill(a.page, 4) === '7.00H' && s.total === '40.00H');
  t.ok('PTO is written to the planner as a full day', await a.page.evaluate(() => { const d = JSON.parse(localStorage.getItem('pto-planner-v1')).days; return d['2026-11-04'].full === true && d['2026-11-06'].full === true; }));
  await a.ctx.close();

  // Friday holiday ripple: Mon-Thu targets drop to 8.00 so the week stays at 40
  a = await open({});
  await a.page.click('.hol-btn[data-day="4"]'); s = await totals(a.page);
  t.ok('Fri holiday: target stays 40H, Fri credited 8.00H', await pill(a.page, 4) === '8.00H' && s.target === '40H');
  t.ok('Fri holiday: default times now run 1.00H over', s.diff === '+1.00H', JSON.stringify(s));
  t.ok('Fri holiday: banner says to leave at 17:00 Mon-Thu', /LEAVE AT 17:00 MON.THU/.test(await text(a.page, '#holiday-banner')));
  for (let i = 0; i < 4; i++) await setTime(a.page, `out-${i}`, '17:00');
  s = await totals(a.page);
  t.ok('Fri holiday: leaving at 17:00 Mon-Thu lands exactly on target', s.total === '40.00H' && s.diff === 'ON TARGET', JSON.stringify(s));
  await a.ctx.close();

  // day lengths come from the planner's Settings (here 8.00 Mon-Thu, 7.00 Fri)
  a = await openApp(b, { date: MON, plan: planWith({}, { hMT: 8, hF: 7 }) });
  s = await totals(a.page);
  t.ok('custom hours: target follows Settings (39H)', s.target === '39.00H', JSON.stringify(s));
  await a.page.click('.pto-btn[data-day="0"]');
  t.ok('custom hours: Mon PTO credits 8.00H', await pill(a.page, 0) === '8.00H' && await a.page.inputValue('#pto-h-0') === '8.00');
  t.ok('custom hours: banner shows the 8.00H credit', /MONDAY PTO ACTIVE — 8\.00H CREDITED/.test(await text(a.page, '#holiday-banner')));
  await a.page.click('.pto-btn[data-day="0"]');
  await a.page.click('.hol-btn[data-day="1"]');
  t.ok('custom hours: an 8.00H day holiday leaves the week on target', /TUESDAY HOLIDAY ACTIVE — 8\.00H CREDITED\. WEEK ON TARGET/.test(await text(a.page, '#holiday-banner')));
  await a.page.click('.hol-btn[data-day="1"]');
  await a.page.click('.hol-btn[data-day="4"]');
  t.ok('custom hours: Friday-holiday ripple drops Mon-Thu to 7.75 (leave 16:45)', /LEAVE AT 16:45 MON.THU/.test(await text(a.page, '#holiday-banner')));
  for (let i = 0; i < 4; i++) await setTime(a.page, `out-${i}`, '16:45');
  s = await totals(a.page);
  t.ok('custom hours: leaving at 16:45 Mon-Thu lands on target', s.total === '39.00H' && s.diff === 'ON TARGET', JSON.stringify(s));
  t.ok('no page errors (custom hours)', a.errors.length === 0, a.errors.join('|'));
  await a.ctx.close();

  // Friday holiday + Mon-Thu PTO: payroll records 8.00 for the PTO day, matching the ripple
  a = await open({});
  await a.page.click('.hol-btn[data-day="4"]'); await a.page.click('.pto-btn[data-day="0"]');
  s = await totals(a.page);
  t.ok('Fri holiday + Mon PTO: Mon credited 8.00H, target stays 40H', await pill(a.page, 0) === '8.00H' && s.target === '40H', JSON.stringify(s));
  t.ok('Fri holiday + Mon PTO: banner shows the 8.00H credit', /MONDAY PTO ACTIVE — 8\.00H CREDITED/.test(await text(a.page, '#holiday-banner')));
  t.ok('Fri holiday + Mon PTO: planner charges 8.00', await a.page.evaluate(() => { document.getElementById('tab-pto').click(); return /-8\.00/.test(document.querySelector('button.p-day[data-k="2026-11-02"]').textContent); }));
  t.ok('no page errors (Fri holiday + PTO)', a.errors.length === 0, a.errors.join('|'));
  await a.ctx.close();

  // PTO hours box: a day off charged fewer hours (worked 2h extra, so Friday needs only 5 of its 7)
  a = await open({});
  await a.page.click('.pto-btn[data-day="4"]');
  t.ok('PTO box starts at the full day (Fri 7.00)', await a.page.inputValue('#pto-h-4') === '7.00');
  await setTime(a.page, 'out-0', '18:15'); await setTime(a.page, 'out-1', '18:15');
  s = await totals(a.page);
  t.ok('2h extra Mon/Tue with a full Friday PTO -> 2.00H over', s.diff === '+2.00H', JSON.stringify(s));
  await a.page.fill('#pto-h-4', '5'); await a.page.press('#pto-h-4', 'Enter'); await a.page.locator('#pto-h-4').blur();
  s = await totals(a.page);
  t.ok('PTO box 5 -> Friday credits 5.00H and the week is on target', await pill(a.page, 4) === '5.00H' && s.total === '40.00H' && s.diff === 'ON TARGET', JSON.stringify(s));
  t.ok('banner shows the 5.00H credit', /FRIDAY PTO ACTIVE — 5\.00H CREDITED/.test(await text(a.page, '#holiday-banner')));
  t.ok('planner stores Friday as a day off charged 5.00', await a.page.evaluate(() => { const e = JSON.parse(localStorage.getItem('pto-planner-v1')).days['2026-11-06']; return e.t === 'pto' && e.h === 5 && e.off === true; }));
  await a.page.click('#tab-pto'); await a.page.click('#tab-timecard');
  t.ok('switching tabs re-reads the planner: still 5.00 in the box', await a.page.inputValue('#pto-h-4') === '5.00' && await pill(a.page, 4) === '5.00H');
  await a.page.fill('#pto-h-4', '7'); await a.page.locator('#pto-h-4').blur();
  t.ok('typing the full day back stores a full day', await a.page.evaluate(() => JSON.parse(localStorage.getItem('pto-planner-v1')).days['2026-11-06'].full === true) && await pill(a.page, 4) === '7.00H');
  await a.page.evaluate(() => { const b = document.getElementById('pto-h-4'); b.value = '0'; b.dispatchEvent(new Event('change', { bubbles: true })); });
  t.ok('a bad value is ignored', await pill(a.page, 4) === '7.00H' && await a.page.inputValue('#pto-h-4') === '7.00');
  t.ok('no page errors (PTO hours box)', a.errors.length === 0, a.errors.join('|'));
  await a.ctx.close();

  // planner-driven: part-day PTO from the calendar is a day off charged those hours
  a = await open({ '2026-11-03': { t: 'pto', h: 4, u: 9 } });
  s = await totals(a.page);
  t.ok('calendar 4h PTO on Tue: [PTO] is on for that day', await a.page.evaluate(() => document.querySelector('.pto-btn[data-day="1"]').classList.contains('active')));
  t.ok('calendar 4h PTO on Tue: credits 4.00H, no worked time added', await pill(a.page, 1) === '4.00H' && await a.page.inputValue('#pto-h-1') === '4.00' && s.total === '35.75H', JSON.stringify(s));
  t.ok('calendar 4h PTO on Tue: banner shows the 4.00H credit', /TUESDAY PTO ACTIVE — 4\.00H CREDITED/.test(await text(a.page, '#holiday-banner')));
  t.ok('no page errors (calendar part-day PTO)', a.errors.length === 0, a.errors.join('|'));
  await a.ctx.close();

  // planner-driven: company shutdown week (Dec 28 - Jan 1), then one shutdown day left unpaid
  a = await open({}, { date: '2026-12-28T09:00:00' });
  s = await totals(a.page);
  t.ok('shutdown week: Mon-Wed PTO at 8.00 (Friday holiday), Thu/Fri holidays -> 40H, on target', s.target === '40H' && await pill(a.page, 0) === '8.00H' && s.diff === 'ON TARGET', JSON.stringify(s));
  await a.ctx.close();
  a = await open({ '2026-12-29': { t: 'shut', h: 0, n: 'Shutdown', u: 9 } }, { date: '2026-12-28T09:00:00' });
  s = await totals(a.page);
  t.ok('unpaid shutdown day: shows OFF and drops its 8.00H from the target', await pill(a.page, 1) === 'OFF' && s.target === '32.00H', JSON.stringify(s));
  t.ok('unpaid shutdown day: banner says the target was reduced', /SHUTDOWN . UNPAID/.test(await text(a.page, '#holiday-banner')));
  t.ok('no page errors (planner-driven weeks)', a.errors.length === 0, a.errors.join('|'));

  // Reset Week clears times but planned days come straight back
  await setTime(a.page, 'in-0', '09:00');
  await a.page.click('#resetBtn'); await a.page.click('#confirmYes');
  t.ok('Reset Week restores default times but keeps planned days', await a.page.inputValue('#in-0') === '08:00' && await pill(a.page, 1) === 'OFF');
  await a.ctx.close();

  await b.close(); t.done();
})();
