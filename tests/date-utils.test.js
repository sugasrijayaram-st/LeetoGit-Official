import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/js/date-utils.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source, context);
const date = context.LeetoGitDate;
const plain = value => JSON.parse(JSON.stringify(value));

test('invalid timestamps do not become historical activity', () => {
  assert.equal(date.timestamp('not-a-date'), null);
  assert.equal(date.localDay('not-a-date'), null);
  assert.equal(date.parseLocalDay('2026-02-29'), null);
});

test('local day keys use calendar fields and leap-year boundaries', () => {
  assert.equal(date.localDay(new Date(2026, 1, 28, 23, 30)), '2026-02-28');
  assert.equal(date.localDay(new Date(2028, 1, 29, 0, 1)), '2028-02-29');
  assert.equal(date.localDay(date.addLocalDays(date.parseLocalDay('2028-02-28'), 1)), '2028-02-29');
  assert.equal(date.localDay(date.addLocalDays(date.parseLocalDay('2026-12-31'), 1)), '2027-01-01');
});

test('calendar additions are date-based rather than fixed millisecond increments', () => {
  const start = date.parseLocalDay('2026-03-08');
  const next = date.addLocalDays(start, 1);
  assert.equal(date.localDay(next), '2026-03-09');
});

test('activity days deduplicate canonical problems and exclude unsuccessful events', () => {
  const byDay = date.activityByDay([
    { problem: '0001-two-sum', at: '2026-12-14T12:00:00Z', kind: 'repository' },
    { problem: '1-two-sum', at: '2026-12-14T18:00:00Z', kind: 'success' },
    { problem: '0002-add-two-numbers', at: '2026-12-14T12:00:00Z', kind: 'failure' },
    { problem: '0003-longest-substring', at: '2026-12-14T12:00:00Z', kind: 'rejected' },
    { problem: '0004-median', at: 'invalid', kind: 'repository' },
  ]);
  assert.equal(byDay.get(date.localDay('2026-12-14T12:00:00Z')).size, 1);
});

test('current streak continues through today until today ends and longest is independent', () => {
  const days = ['2026-12-10', '2026-12-11', '2026-12-13', '2026-12-14'];
  assert.deepEqual(plain(date.calculateStreaks(days, '2026-12-15')), {
    current: 2,
    longest: 2,
  });
  assert.deepEqual(plain(date.calculateStreaks([...days, '2026-12-15'], '2026-12-15')), {
    current: 3,
    longest: 3,
  });
});

test('inactive today and yesterday ends the current streak while retaining longest', () => {
  assert.deepEqual(
    plain(date.calculateStreaks(['2026-12-10', '2026-12-11', '2026-12-13'], '2026-12-15')),
    { current: 0, longest: 2 },
  );
});

test('streaks cross month, year, leap-day, and daylight-saving boundaries by local date', () => {
  assert.deepEqual(plain(date.calculateStreaks(['2026-12-31', '2027-01-01'], '2027-01-01')), {
    current: 2,
    longest: 2,
  });
  assert.deepEqual(
    plain(date.calculateStreaks(['2028-02-28', '2028-02-29', '2028-03-01'], '2028-03-01')),
    { current: 3, longest: 3 },
  );

  const original = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const beforeDst = new Date(2026, 2, 7, 12);
    const afterDst = date.addLocalDays(beforeDst, 1);
    assert.equal(date.localDay(afterDst), '2026-03-08');
    assert.equal(plain(date.calculateStreaks(['2026-03-07', '2026-03-08'], afterDst)).current, 2);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('activity and streak days follow UTC, Asia/Kolkata, and daylight-saving local dates', () => {
  const original = process.env.TZ;
  const utcBoundaryEvents = [
    { problem: '0001-two-sum', at: '2026-12-14T20:00:00Z', kind: 'repository' },
    { problem: '0002-add-two-numbers', at: '2026-12-15T00:30:00Z', kind: 'repository' },
  ];
  try {
    process.env.TZ = 'UTC';
    const utcDays = date.activityByDay(utcBoundaryEvents);
    assert.deepEqual(plain(date.calculateStreaks(utcDays.keys(), '2026-12-15')), {
      current: 2,
      longest: 2,
    });

    process.env.TZ = 'Asia/Kolkata';
    const indiaDays = date.activityByDay(utcBoundaryEvents);
    assert.deepEqual(plain(date.calculateStreaks(indiaDays.keys(), '2026-12-15')), {
      current: 1,
      longest: 1,
    });

    process.env.TZ = 'America/New_York';
    const dstDays = date.activityByDay([
      { problem: '0001-two-sum', at: '2026-03-08T06:30:00Z', kind: 'repository' },
      { problem: '0002-add-two-numbers', at: '2026-03-09T05:30:00Z', kind: 'repository' },
    ]);
    assert.deepEqual(plain(date.calculateStreaks(dstDays.keys(), '2026-03-09')), {
      current: 2,
      longest: 2,
    });
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});
