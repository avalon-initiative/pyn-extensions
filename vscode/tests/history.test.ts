import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  LogEntry,
  branchName,
  branchNameError,
  branchPicks,
  branchTitle,
  fileRevisions,
  historyKey,
  relativeTime,
  shortId,
} from '../src/history';
import { Changes } from '../src/model';

const none: Changes = { staged: [], working: [], merge: [], incoming: [] };
const change = { path: 'a', kind: 'modified' as const, mode: 'shared' as const, revision: 1 };

test('branch title marks working, staged and merge changes', () => {
  assert.equal(branchTitle('main', none), 'main');
  assert.equal(branchTitle('main', { ...none, working: [change] }), 'main*');
  assert.equal(branchTitle('topic', { ...none, working: [change], staged: [change], merge: [change] }), 'topic*+!');
  assert.equal(branchTitle(null, none), 'detached');
});

test('branch picks sort by name and describe head, ahead and current', () => {
  const picks = branchPicks({
    current: 'main',
    branches: [
      { name: 'topic', head: '83f7726a4c99b620' },
      { name: 'main', head: '18bbca9cd679b53d', ahead: 2 },
      { name: 'empty', head: null },
    ],
  });
  assert.deepEqual(
    picks.map((p) => [p.name, p.description, p.current]),
    [
      ['empty', '', false],
      ['main', '18bbca9c · 2↑ · current', true],
      ['topic', '83f7726a', false],
    ],
  );
});

test('branch names replace whitespace and refuse empty or existing names', () => {
  assert.equal(branchName('  my new  branch '), 'my-new-branch');
  assert.equal(branchNameError('', []), 'Please provide a branch name.');
  assert.equal(branchNameError('main', ['main']), 'Branch "main" already exists.');
  assert.equal(branchNameError('topic', ['main']), undefined);
});

test('relative time picks the largest unit', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  assert.equal(relativeTime('2026-11-30T11:59:30Z', now), 'now');
  assert.equal(relativeTime('2026-11-30T11:59:00Z', now), '1 minute ago');
  assert.equal(relativeTime('2026-11-30T09:00:00Z', now), '3 hours ago');
  assert.equal(relativeTime('2026-11-28T12:00:00Z', now), '2 days ago');
  assert.equal(relativeTime('2026-11-16T12:00:00Z', now), '2 weeks ago');
  assert.equal(relativeTime('2025-11-30T12:00:00Z', now), '1 year ago');
  assert.equal(relativeTime('not a date', now), '');
});

const entry = (e: Partial<LogEntry>): LogEntry => ({
  commit: 'c',
  author: 'lv',
  at: '2026-11-30T12:00:00Z',
  summary: 's',
  published: true,
  revision: null,
  deleted: false,
  restored_from: null,
  ...e,
});

test('file revisions pair each entry with the one before it', () => {
  const revs = fileRevisions([
    entry({ commit: 'local', published: false }),
    entry({ commit: 'c4', revision: 4 }),
    entry({ commit: 'c3', revision: 3, deleted: true }),
    entry({ commit: 'c2', revision: 2 }),
    entry({ commit: 'c1', revision: 1 }),
  ]);
  assert.deepEqual(
    revs.map((r) => [r.entry.commit, r.revision, r.previous]),
    [
      ['local', undefined, 4],
      ['c4', 4, undefined],
      ['c3', undefined, 2],
      ['c2', 2, 1],
      ['c1', 1, undefined],
    ],
  );
});

test('history key follows branch, head, unpublished and behind', () => {
  const doc = { current: 'main', branches: [{ name: 'main', head: 'h1' }] };
  const k = historyKey(doc, 0, 0);
  assert.equal(k, historyKey({ ...doc }, 0, 0));
  assert.notEqual(k, historyKey({ current: 'main', branches: [{ name: 'main', head: 'h2' }] }, 0, 0));
  assert.notEqual(k, historyKey(doc, 1, 0));
  assert.notEqual(k, historyKey(doc, 0, 1));
  assert.notEqual(k, historyKey({ ...doc, current: 'topic' }, 0, 0));
  assert.equal(shortId('18bbca9cd679b53d'), '18bbca9c');
});
