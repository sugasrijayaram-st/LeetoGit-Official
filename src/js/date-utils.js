/* Local-calendar date handling. Keep full timestamps as ISO strings and derive day keys locally. */
(() => {
  'use strict';

  const qualifyingKinds = new Set([
    'success',
    'updated',
    'unchanged',
    'repaired',
    'metadata',
    'repository',
  ]);

  function timestamp(value) {
    if (value && typeof value === 'object' && typeof value.getTime === 'function') {
      const millis = value.getTime();
      return Number.isFinite(millis) ? millis : null;
    }
    if (typeof value === 'number' || typeof value === 'string') {
      const millis = typeof value === 'number' ? value : Date.parse(value);
      return Number.isFinite(millis) ? millis : null;
    }
    return null;
  }

  function localDay(value = new Date()) {
    const millis = timestamp(value);
    if (millis === null) return null;
    const date = value instanceof Date ? value : new Date(millis);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function parseLocalDay(key) {
    if (typeof key !== 'string' || !/^(\d{4})-(\d{2})-(\d{2})$/.test(key)) return null;
    const [, year, month, day] = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const date = new Date(Number(year), Number(month) - 1, Number(day), 12, 0, 0, 0);
    return date &&
      date.getFullYear() === Number(year) &&
      date.getMonth() === Number(month) - 1 &&
      date.getDate() === Number(day)
      ? date
      : null;
  }

  function addLocalDays(value, count) {
    const date = value instanceof Date ? new Date(value) : parseLocalDay(localDay(value));
    if (!date) return null;
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + count);
    return date;
  }

  function compareDayKeys(a, b) {
    const left = parseLocalDay(a);
    const right = parseLocalDay(b);
    return left && right ? left.getTime() - right.getTime() : 0;
  }

  function problemIdentity(problem) {
    const name = String(problem || '');
    const match = name.match(/^(\d+)-/);
    return match ? `id:${match[1].replace(/^0+(?=\d)/, '')}` : `slug:${name.toLowerCase()}`;
  }

  function activityByDay(events) {
    const byDay = new Map();
    for (const event of events || []) {
      if (!qualifyingKinds.has(event?.kind) || !event.problem) continue;
      const day = localDay(event.at);
      if (!day) continue;
      if (!byDay.has(day)) byDay.set(day, new Map());
      const problems = byDay.get(day);
      const identity = problemIdentity(event.problem);
      if (!problems.has(identity)) problems.set(identity, event);
    }
    return byDay;
  }

  function calculateStreaks(dayKeys, today = new Date()) {
    const dayKeyInput = typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today);
    const todayKey = dayKeyInput ? (parseLocalDay(today) ? today : null) : localDay(today);
    if (!todayKey) throw new RangeError('A valid current date is required.');

    const days = new Set(
      [...(dayKeys || [])].filter(
        key => typeof key === 'string' && key <= todayKey && parseLocalDay(key),
      ),
    );
    const ordered = [...days].sort();
    let longest = 0;
    let run = 0;
    let previous = null;
    for (const key of ordered) {
      const nextDay = previous && localDay(addLocalDays(parseLocalDay(previous), 1));
      run = nextDay === key ? run + 1 : 1;
      longest = Math.max(longest, run);
      previous = key;
    }

    let cursor = parseLocalDay(todayKey);
    if (!days.has(todayKey)) cursor = addLocalDays(cursor, -1);
    let current = 0;
    while (cursor) {
      const key = localDay(cursor);
      if (!days.has(key)) break;
      current++;
      cursor = addLocalDays(cursor, -1);
    }

    return { current, longest };
  }

  globalThis.LeetoGitDate = Object.freeze({
    timestamp,
    localDay,
    parseLocalDay,
    addLocalDays,
    compareDayKeys,
    problemIdentity,
    activityByDay,
    calculateStreaks,
  });
})();
