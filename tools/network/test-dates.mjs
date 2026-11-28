// Proves the date tags and the "today/yesterday" check.  node tools/network/test-dates.mjs
process.env.DAILY_TEST = '1';
const { execFileSync } = await import('node:child_process');
const { dateTag, dayWordsProblem } = await import('./daily.mjs');
let bad = 0;
const fail = (m) => { bad++; console.log('FAIL', m); };

// 1. every day of 2026 + 2027: weekday + month must match the Mac's own calendar (macOS `date -j`)
const days = [];
for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2027, 11, 31); t += 864e5) days.push(new Date(t).toISOString().slice(0, 10));
const mac = String(execFileSync('/bin/sh', ['-c', `for d in ${days.join(' ')}; do LC_ALL=C date -j -f %F "$d" "+%a %b %-d %u"; done`])).trim().split('\n');
days.forEach((d, i) => {
  const [wd, mo, day] = mac[i].split(' ');
  const en = dateTag(d, 'en');
  if (!en.startsWith(`${wd.toUpperCase()} ${mo.toUpperCase()} ${day}`)) fail(`${d}: got "${en}", Mac says ${wd} ${mo} ${day}`);
});
console.log(`checked ${days.length} days against the Mac calendar`);

// 2. ordinals
const ord = { 1: 'ST', 2: 'ND', 3: 'RD', 4: 'TH', 11: 'TH', 12: 'TH', 13: 'TH', 21: 'ST', 22: 'ND', 23: 'RD', 24: 'TH', 30: 'TH', 31: 'ST' };
for (const [d, s] of Object.entries(ord)) { const t = dateTag(`2026-12-${String(d).padStart(2, '0')}`, 'en'); if (!t.endsWith(`${d}${s}`)) fail(`Dec ${d}: ${t}`); }

// 3. known tags (English + French)
const known = [['2026-11-24', 'en', 'TUE NOV 24TH'], ['2026-11-24', 'fr', 'MAR 24 NOV'], ['2027-01-01', 'en', 'FRI JAN 1ST'],
  ['2027-01-01', 'fr', 'VEN 1 JANV'], ['2026-12-31', 'en', 'THU DEC 31ST'], ['2027-02-28', 'fr', 'DIM 28 FÉVR'], ['2027-08-15', 'fr', 'DIM 15 AOÛT']];
for (const [d, l, want] of known) { const got = dateTag(d, l); if (got !== want) fail(`${d} ${l}: got "${got}" want "${want}"`); }

// 4. "today" / "yesterday" words
const T = '2026-11-25';
const cases = [['Crews responded today.', '2026-11-25', null], ['Crews responded today.', '2026-11-24', 'today'],
  ['A fire last night in Kingsland.', '2026-11-24', null], ['A fire last night in Kingsland.', '2026-11-22', 'yesterday'],
  ["Le budget a été présenté hier.", '2026-11-24', null], ["Le budget a été présenté aujourd'hui.", '2026-11-24', 'today'],
  ['The fire on Monday night.', '2026-11-23', null], ['Council votes Thursday.', '2026-11-26', null]];
for (const [text, ev, want] of cases) {
  const got = dayWordsProblem(text, ev, T);
  if (want ? !(got || '').includes(want) : got) fail(`"${text}" event ${ev}: ${got}`);
}
console.log(bad ? `${bad} FAILED` : 'ALL DATE TESTS PASSED');
process.exit(bad ? 1 : 0);
