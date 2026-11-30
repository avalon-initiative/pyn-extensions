import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { changesOf, lockGroups, parseDoc, parseLockEvent, pathStates, StatusDoc, FileEntry } from '../src/model';

const status = (files: Partial<StatusDoc['files'][number]>[]): StatusDoc => ({
  files: files.map((f) => ({ path: 'x', mode: 'shared', revision: 1, staged: '-', states: [], lock: null, ...f })),
  counts: {},
  unpublished_commits: 0,
});

test('changes split into staged, working and merge groups', () => {
  const c = changesOf(
    status([
      { path: 'README.md', staged: 'modified', states: ['modified'] },
      { path: 'docs/new.md', mode: '-', revision: null, states: ['untracked'] },
      { path: 'gone.txt', states: ['deleted_locally'] },
      { path: 'a.txt', states: ['unmerged', 'modified'] },
      { path: 'Content/m.umap', mode: 'exclusive', states: ['local_commit', 'needs_lock'] },
      { path: 'behind.txt', states: ['behind'] },
    ]),
  );
  assert.deepEqual(c.staged.map((x) => [x.path, x.kind]), [['README.md', 'modified']]);
  assert.deepEqual(
    c.working.map((x) => [x.path, x.kind]),
    [
      ['README.md', 'modified'],
      ['docs/new.md', 'untracked'],
      ['gone.txt', 'deleted'],
    ],
  );
  assert.deepEqual(c.merge.map((x) => x.path), ['a.txt']);
});

test('path states classify shared, free, mine and others', () => {
  const files: FileEntry[] = [
    { path: 'README.md', mode: 'shared', revision: 1, lock: null },
    { path: 'Content/a.uasset', mode: 'exclusive', revision: 2, lock: null },
    { path: 'Content/b.uasset', mode: 'exclusive', revision: 1, lock: { owner: 'me' } },
    { path: 'Content/c.uasset', mode: 'exclusive', revision: 1, lock: { owner: 'bob' } },
  ];
  const s = pathStates(
    files,
    status([{ path: 'Content/new.uasset', mode: 'exclusive', revision: null, states: ['new', 'needs_lock'] }]),
    'me',
  );
  assert.equal(s.get('README.md')?.lock, 'shared');
  assert.equal(s.get('Content/a.uasset')?.lock, 'free');
  assert.equal(s.get('Content/b.uasset')?.lock, 'mine');
  assert.equal(s.get('Content/c.uasset')?.lock, 'other');
  assert.equal(s.get('Content/c.uasset')?.owner, 'bob');
  assert.equal(s.get('Content/new.uasset')?.needsLock, true);
  const g = lockGroups(s.values());
  assert.deepEqual(g.mine.map((x) => x.path), ['Content/b.uasset']);
  assert.deepEqual(g.others.map((x) => x.path), ['Content/c.uasset']);
  assert.deepEqual(g.free.map((x) => x.path), ['Content/a.uasset', 'Content/new.uasset']);
});

test('status lock with mine wins over the name check', () => {
  const s = pathStates(
    [{ path: 'm.umap', mode: 'exclusive', revision: 3, lock: null }],
    status([{ path: 'm.umap', mode: 'exclusive', revision: 2, states: ['modified'], lock: { owner: 'alice', mine: true } }]),
    'someone',
  );
  assert.equal(s.get('m.umap')?.lock, 'mine');
  assert.equal(s.get('m.umap')?.revision, 2);
});

test('json documents and errors parse', () => {
  assert.deepEqual(parseDoc<{ unlocked: string }>('{"unlocked":"a","version":1}\n').doc?.unlocked, 'a');
  const e = parseDoc('{"version":1,"error":{"code":"lock_held","status":409,"message":"held","lock":{"path":"a","owner":"bob"}}}');
  assert.equal(e.error?.code, 'lock_held');
  assert.equal(e.error?.lock?.owner, 'bob');
});

test('lock events parse and ignore noise', () => {
  const ev = parseLockEvent('{"version":1,"type":"lock.released","path":"a","holder":"bob","actor":"bob"}');
  assert.equal(ev?.type, 'lock.released');
  assert.equal(parseLockEvent('not json'), undefined);
  assert.equal(parseLockEvent('{"version":1}'), undefined);
});
