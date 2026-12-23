import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  LogEntry,
  branchName,
  branchNameError,
  branchPicks,
  bodyText,
  commitTooltip,
  branchTitle,
  checkoutArgs,
  detachArgs,
  detachedCommit,
  fileRevisions,
  getArgs,
  historyKey,
  moreMark,
  numberedPath,
  publishArgs,
  refLabel,
  relativeTime,
  revisionState,
  shortId,
  unpublishedBranch,
  publishedBase,
} from '../src/history';
import { Changes } from '../src/model';

const none: Changes = { staged: [], working: [], merge: [], incoming: [], outgoing: [] };
const change = { path: 'a', kind: 'modified' as const, mode: 'shared' as const, revision: 1 };

test('branch title marks working, staged and merge changes', () => {
  assert.equal(branchTitle('main', none), 'main');
  assert.equal(branchTitle('main', { ...none, working: [change] }), 'main*');
  assert.equal(branchTitle('topic', { ...none, working: [change], staged: [change], merge: [change] }), 'topic*+!');
  assert.equal(branchTitle(null, none), 'detached');
  assert.equal(branchTitle(null, { ...none, working: [change] }, '4174b06770e775a1'), '4174b06770*');
  assert.equal(branchTitle('main', none, '4174b06770e775a1'), 'main');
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
      ['main', '18bbca9cd6 · 2↑ · current', true],
      ['topic', '83f7726a4c', false],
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
  const entries = [
    entry({ commit: 'local2', published: false }),
    entry({ commit: 'local1', published: false }),
    entry({ commit: 'c4', revision: 4 }),
    entry({ commit: 'c3', revision: 3, deleted: true }),
    entry({ commit: 'c2', revision: 2 }),
    entry({ commit: 'c1', revision: 1 }),
  ];
  assert.deepEqual(
    fileRevisions(entries).map((r) => [r.entry.commit, r.ref, r.previous]),
    [
      ['local2', undefined, undefined],
      ['local1', undefined, { revision: 4 }],
      ['c4', { revision: 4 }, undefined],
      ['c3', undefined, { revision: 2 }],
      ['c2', { revision: 2 }, { revision: 1 }],
      ['c1', { revision: 1 }, undefined],
    ],
  );
  assert.deepEqual(
    fileRevisions(entries, true)
      .slice(0, 2)
      .map((r) => [r.entry.commit, r.ref, r.previous]),
    [
      ['local2', { commit: 'local2' }, { commit: 'local1' }],
      ['local1', { commit: 'local1' }, { revision: 4 }],
    ],
  );
});

test('an unpublished deletion has nothing to read but its previous content', () => {
  const revs = fileRevisions(
    [entry({ commit: 'gone', published: false, deleted: true }), entry({ commit: 'local', published: false })],
    true,
  );
  assert.deepEqual([revs[0].ref, revs[0].previous], [undefined, { commit: 'local' }]);
});

test('a file ref reads by revision or by commit', () => {
  assert.deepEqual(getArgs('docs/a.md', { revision: 3 }), ['get', '--rev', '3', '--', 'docs/a.md']);
  assert.deepEqual(getArgs('docs/a.md', { commit: '4174b06770e775a1' }), ['get', '--commit', '4174b06770e775a1', '--', 'docs/a.md']);
  assert.equal(refLabel({ revision: 3 }, '4174b06770e775a1', true), '3');
  assert.equal(refLabel({ revision: 3 }, '4174b06770e775a1', false), '4174b06770');
  assert.equal(refLabel({ commit: '4174b06770e775a1' }, '4174b06770e775a1', true), '4174b06770');
});

test('a path is numbered when its newest published revision is exclusive, or the CLI sends no mode', () => {
  assert.equal(numberedPath([entry({ revision: 2 }), entry({ revision: 1 })]), true);
  assert.equal(numberedPath([entry({ revision: 2, mode: 'exclusive' }), entry({ revision: 1, mode: 'shared' })]), true);
  assert.equal(numberedPath([entry({ revision: 2, mode: 'shared' }), entry({ revision: 1, mode: 'exclusive' })]), false);
  assert.equal(
    numberedPath([entry({ published: false, mode: null }), entry({ revision: 1, mode: 'exclusive' })]),
    true,
  );
  assert.equal(numberedPath([entry({ revision: 1, mode: null })]), false);
  assert.equal(numberedPath([entry({ published: false, mode: null })]), false);
  assert.deepEqual(
    fileRevisions([entry({ commit: 'c2', revision: 2, mode: 'shared' }), entry({ commit: 'c1', revision: 1, mode: 'shared' })]).map(
      (r) => [r.numbered, r.previousCommit],
    ),
    [
      [false, 'c1'],
      [false, undefined],
    ],
  );
});

test('the hover state names a revision only for a numbered path', () => {
  assert.equal(revisionState(entry({ revision: 4 }), true), 'Revision 4');
  assert.equal(revisionState(entry({ revision: 4 }), false), '');
  assert.equal(revisionState(entry({ revision: 3, deleted: true }), true), 'Deleted in revision 3');
  assert.equal(revisionState(entry({ revision: 3, deleted: true }), false), 'Deleted');
  assert.equal(revisionState(entry({ published: false }), true), 'Not pushed yet');
});

test('checking out a version names the commit and the path', () => {
  assert.deepEqual(checkoutArgs('docs/a.md', '4174b06770e775a1'), ['checkout', '--yes', '4174b06770e775a1', '--', 'docs/a.md']);
});

test('checking out a commit detaches HEAD, forcing only when asked', () => {
  assert.deepEqual(detachArgs('4174b06770e775a1'), ['checkout', '--detach', '4174b06770e775a1']);
  assert.deepEqual(detachArgs('4174b06770e775a1', true), ['checkout', '--detach', '--force', '4174b06770e775a1']);
});

test('history key follows branch, head, unpublished and behind', () => {
  const doc = { current: 'main', branches: [{ name: 'main', head: 'h1' }] };
  const k = historyKey(doc, 0, 0);
  assert.equal(k, historyKey({ ...doc }, 0, 0));
  assert.notEqual(k, historyKey({ current: 'main', branches: [{ name: 'main', head: 'h2' }] }, 0, 0));
  assert.notEqual(k, historyKey(doc, 1, 0));
  assert.notEqual(k, historyKey(doc, 0, 1));
  assert.notEqual(k, historyKey({ ...doc, current: 'topic' }, 0, 0));
  const at = (head: string) => historyKey({ ...doc, current: null, head }, 0, 0);
  assert.notEqual(at('h1'), at('h2'));
  assert.equal(shortId('18bbca9cd679b53d'), '18bbca9cd6');
});

test('a branch without ahead has no upstream and is published with --set-upstream', () => {
  const doc = {
    current: 'topic',
    branches: [
      { name: 'main', head: 'h1', ahead: 0 },
      { name: 'topic', head: 'h2' },
    ],
  };
  assert.equal(unpublishedBranch(doc, 'topic'), 'topic');
  assert.equal(unpublishedBranch(doc, 'main'), undefined);
  assert.equal(unpublishedBranch(doc, null), undefined);
  assert.equal(unpublishedBranch(doc, 'gone'), undefined);
  assert.equal(unpublishedBranch(undefined, 'topic'), undefined);
  const storeOff = { current: 'topic', head: null, branches: [{ name: 'main', head: 'h1' }, { name: 'topic', head: 'h2' }] };
  assert.equal(unpublishedBranch(storeOff, 'topic'), undefined);
  assert.deepEqual(publishArgs('topic'), ['push', '--set-upstream', 'origin', 'topic']);
});

test('a detached HEAD takes its commit from the CLI, and falls back to the remembered one without `head`', () => {
  const head = '4174b06770e775a1';
  assert.equal(detachedCommit({ branch: null, detached: true, head }), head);
  assert.equal(detachedCommit({ branch: null, detached: true, head }, 'old'), head);
  assert.equal(detachedCommit({ branch: null }, 'old'), 'old');
  assert.equal(detachedCommit({ branch: null }), undefined);
  assert.equal(detachedCommit({ branch: 'main', detached: false, head }, 'old'), undefined);
  assert.equal(detachedCommit({ head }, 'old'), undefined);
});

test('a commit with a description is marked and its text is cut at a limit', () => {
  assert.equal(moreMark({}), '');
  assert.equal(moreMark({ body: ' \n' }), '');
  assert.equal(moreMark({ body: 'Why.' }), '…');
  assert.equal(bodyText({}), '');
  assert.equal(bodyText({ body: 'One.\n\n- two\n' }), 'One.\n\n- two');
  assert.ok(bodyText({ body: 'a'.repeat(9000) }).endsWith('…'));
});

test('nothing from a commit reaches appendMarkdown', () => {
  const hostile = {
    commit: '4174b06770e775a1`](x)',
    author: '**a** ![x](https://evil.example/a.png)',
    at: '2026-12-01T00:00:00Z',
    summary: '[s](https://evil.example/s) $(bug)',
    body: '![x](https://evil.example/x.png)\nsecond line <img src="https://evil.example/y.png">',
    published: false,
  } as LogEntry;
  const markdown: string[] = [];
  const text: string[] = [];
  commitTooltip({ appendMarkdown: (v) => markdown.push(v), appendText: (v) => text.push(v) }, hostile, 'state ![x](y)', () => 'Dec 1');
  const syntax = markdown.join('');
  for (const part of ['evil.example', 'second line', '4174b067', 'state', '![']) assert.ok(!syntax.includes(part), part);
  assert.deepEqual(text, [hostile.author, 'Dec 1', hostile.summary, hostile.body, '4174b06770', 'state ![x](y)']);
});

test('a branch name that starts with a dash is refused', () => {
  assert.match(branchNameError('-x', []) ?? '', /cannot start with/);
});

test('a published version with no revision number is read by its commit', () => {
  for (const revision of [null, 0]) {
    const entries = [
      entry({ commit: 'c2', revision, published: true, mode: 'shared' }),
      entry({ commit: 'c1', revision: 1, published: true, mode: 'exclusive' }),
    ];
    assert.equal(numberedPath(entries), false);
    assert.deepEqual(fileRevisions(entries, true).map((r) => r.ref), [{ commit: 'c2' }, { revision: 1 }]);
    assert.equal(revisionState(entries[0], true), '');
  }
  assert.deepEqual(getArgs('a.txt', { latest: 'b1' }), ['get', '--', 'a.txt']);
});

test('an unpushed change with no revision number starts from the last published commit', () => {
  const entries = [
    entry({ commit: 'mine', revision: null, published: false }),
    entry({ commit: 'c1', revision: null, published: true }),
  ];
  assert.equal(publishedBase(['local_commit'], entries), 'c1');
  assert.equal(publishedBase(['local_commit', 'behind'], entries), undefined);
  assert.equal(publishedBase(['local_commit'], entries.slice(0, 1)), undefined);
  assert.equal(publishedBase(['local_commit'], [entry({ published: true, deleted: true })]), undefined);
});
