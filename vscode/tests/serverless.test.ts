import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  changesOf,
  committedBase,
  isNoServer,
  lockHolderText,
  pathStates,
  pushesAfterCommit,
  recheckDue,
  SERVER_RECHECK_MS,
  statusBarParts,
  StatusDoc,
} from '../src/model';

const file = (path: string, mode: 'shared' | 'exclusive', states: string[] = []) => ({
  path,
  mode,
  revision: null,
  staged: '-' as const,
  states,
  lock: null,
});

const status = (files: StatusDoc['files']): StatusDoc => ({ files, counts: {}, unpublished_commits: 0, head: undefined });

test('only the no_server code means there is no server', () => {
  assert.equal(isNoServer({ code: 'no_server', message: 'x' }), true);
  assert.equal(isNoServer({ code: 'network', message: 'a pyn server is needed' }), false);
  assert.equal(isNoServer(new Error('no_server')), false);
  assert.equal(isNoServer(undefined), false);
});

test('exclusive files with no server are offline, not free to lock', () => {
  const doc = status([file('art/a.png', 'exclusive'), file('src/a.rs', 'shared')]);
  const states = pathStates([{ path: 'art/a.png', mode: 'exclusive', revision: null, lock: null }], doc, '', true);
  assert.equal(states.get('art/a.png')?.lock, 'offline');
  assert.equal(states.get('src/a.rs')?.lock, 'shared');
  assert.match(lockHolderText(states.get('art/a.png')!, String), /locks start with a server/);
  assert.equal(pathStates([], doc, 'me').get('art/a.png')?.lock, 'free');
});

test('with no server nothing is incoming or outgoing', () => {
  const doc = status([file('a.txt', 'shared', ['behind', 'local_commit', 'modified'])]);
  const served = changesOf(doc, []);
  assert.equal(served.incoming.length + served.outgoing.length, 2);
  const solo = changesOf(doc, [], true);
  assert.deepEqual([solo.incoming, solo.outgoing], [[], []]);
  assert.equal(solo.working.length, 1);
});

test('the status bar keeps the branch and drops what needs a server', () => {
  assert.deepEqual(statusBarParts({ serverless: true, branch: true, unpublished: true, resolve: 2 }), ['branch']);
  assert.deepEqual(statusBarParts({ serverless: true, branch: false, unpublished: false, resolve: 0 }), []);
  assert.deepEqual(statusBarParts({ serverless: false, branch: true, unpublished: false, resolve: 0 }), ['branch', 'sync', 'locks']);
  assert.deepEqual(statusBarParts({ serverless: false, branch: true, unpublished: true, resolve: 1 }), [
    'branch',
    'publish',
    'locks',
    'resolve',
  ]);
});

test('commit pushes only with a server', () => {
  assert.equal(pushesAfterCommit(true, true), false);
  assert.equal(pushesAfterCommit(true, false), true);
  assert.equal(pushesAfterCommit(false, false), false);
});

test('the server is probed again only after the interval, and only while there is none', () => {
  assert.equal(recheckDue(true, 1000, 1000 + SERVER_RECHECK_MS - 1), false);
  assert.equal(recheckDue(true, 1000, 1000 + SERVER_RECHECK_MS), true);
  assert.equal(recheckDue(false, 0, 1e9), false);
});

test('a change is compared with the last commit when there is one to read', () => {
  assert.equal(committedBase('modified', true, 'abc', true), true);
  assert.equal(committedBase(undefined, true, 'abc', true), true);
  assert.equal(committedBase('untracked', true, 'abc', true), false);
  assert.equal(committedBase('added', true, 'abc', true), false);
  assert.equal(committedBase('modified', false, 'abc', true), false);
  assert.equal(committedBase('modified', true, undefined, true), false);
  assert.equal(committedBase('modified', true, 'abc', false), false);
});
