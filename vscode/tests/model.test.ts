import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  acceptText,
  addArgs,
  branchChangeText,
  editedSinceMerge,
  literal,
  nothingToPublishText,
  stillWaitingText,
  unstageArgs,
  amendArgs,
  commitArgs,
  diverged,
  divergedText,
  failureText,
  mergingNow,
  mergeFirstText,
  pullBlock,
  pullConflictText,
  abortEditedText,
  clashText,
  commitMergeText,
  editedAfterMerge,
  untrackedOnServer,
  PullState,
  hasOwnCommits,
  lockTooltip,
  timeoutText,
  PathState,
  amendSupported,
  updateBlock,
  canRenew,
  changesOf,
  cliVersionProblem,
  Generation,
  spawnProblem,
  expiringOf,
  expiringText,
  renewText,
  hasConflictMarkers,
  isHeld,
  lockGroups,
  lockHolderText,
  needsResolvePaths,
  needsResolveText,
  parseDoc,
  parseLockEvent,
  pathStates,
  pushHistory,
  webUrl,
  StatusDoc,
  FileEntry,
  LockDoc,
} from '../src/model';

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
      { path: 'a.txt', states: ['unmerged', 'modified', 'behind'] },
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
  assert.deepEqual(c.incoming.map((x) => x.path), ['behind.txt']);
});

test('files in unpublished commits are outgoing, whether or not the working tree changed them', () => {
  const c = changesOf(
    status([
      { path: 'Content/m.umap', mode: 'exclusive', revision: 3, states: ['local_commit'] },
      { path: 'a.txt', mode: 'shared', states: ['local_commit', 'modified'] },
      { path: 'b.txt', mode: 'shared', states: [] },
    ]),
  );
  assert.deepEqual(c.outgoing.map((x) => [x.path, x.kind, x.revision]), [['Content/m.umap', 'committed', 3], ['a.txt', 'committed', 1]]);
  assert.deepEqual(c.working.map((x) => x.path), ['a.txt']);
});

test('a lock on a file in an unpushed commit says so', () => {
  const s = pathStates(
    [{ path: 'Content/m.umap', mode: 'exclusive', revision: 3, lock: { owner: 'me', mine: true } }],
    status([{ path: 'Content/m.umap', mode: 'exclusive', revision: 3, lock: { owner: 'me', mine: true }, states: ['local_commit'] }]),
    'me',
  );
  assert.equal(s.get('Content/m.umap')?.unpushed, true);
});

test('incoming changes carry the server revision', () => {
  const c = changesOf(
    status([
      { path: 'a.txt', revision: 1, states: ['behind', 'local_commit'] },
      { path: 'new.txt', revision: null, states: ['behind'] },
      { path: 'gone.txt', revision: 2, states: ['behind'] },
    ]),
    [
      { path: 'a.txt', mode: 'shared', revision: 3, lock: null },
      { path: 'new.txt', mode: 'shared', revision: 1, lock: null },
    ],
  );
  assert.deepEqual(
    c.incoming.map((x) => [x.path, x.kind, x.revision, x.head]),
    [
      ['a.txt', 'modified', 1, 3],
      ['new.txt', 'modified', null, 1],
      ['gone.txt', 'deleted', 2, null],
    ],
  );
  assert.equal(c.working.length, 0);
});

test('message history is newest first without duplicates', () => {
  let h = pushHistory([], 'one');
  h = pushHistory(h, 'two');
  h = pushHistory(h, ' one ');
  h = pushHistory(h, '   ');
  assert.deepEqual(h, ['one', 'two']);
  assert.deepEqual(pushHistory(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b']);
});

test('conflict markers need all three lines', () => {
  assert.equal(hasConflictMarkers('a\n<<<<<<< HEAD\nx\n||||||| base\n=======\ny\n>>>>>>> origin/main\n'), true);
  assert.equal(hasConflictMarkers('a\n=======\nheading underline\n'), false);
  assert.equal(hasConflictMarkers('<<<<<<< HEAD\nx\n'), false);
});

test('web urls follow the web app routes', () => {
  assert.equal(webUrl('https://dev.pynlab.cloud/', 'lv/vscode-demo'), 'https://dev.pynlab.cloud/lv/vscode-demo');
  assert.equal(
    webUrl('https://dev.pynlab.cloud', 'lv/vscode-demo', 'docs/my notes#1.md'),
    'https://dev.pynlab.cloud/lv/vscode-demo/blob/docs/my%20notes%231.md',
  );
});

test('lock holder text names the holder and the lease', () => {
  const when = (iso: string) => iso.slice(0, 10);
  const base = { path: 'm.umap', mode: 'exclusive' as const, revision: 1, needsLock: false, needsResolve: false };
  assert.equal(
    lockHolderText({ ...base, lock: 'other', owner: 'bob', acquiredAt: '2026-11-01T00:00:00Z', expiresAt: '2026-11-02T00:00:00Z' }, when),
    'm.umap is locked by bob since 2026-11-01. The lease ends 2026-11-02.',
  );
  assert.equal(lockHolderText({ ...base, lock: 'mine' }, when), 'You hold the lock on m.umap.');
  assert.equal(lockHolderText({ ...base, lock: 'free' }, when), 'Nobody holds the lock on m.umap.');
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

test('needs resolve marks the path and its lock stays mine', () => {
  const st = status([
    { path: 'Content/m.umap', mode: 'exclusive', revision: 3, states: ['modified', 'needs_resolve'], lock: { owner: 'me', mine: true } },
    { path: 'README.md', states: ['modified'] },
  ]);
  st.counts.needs_resolve = 1;
  const s = pathStates([{ path: 'Content/m.umap', mode: 'exclusive', revision: 4, lock: { owner: 'me' } }], st, 'me');
  assert.equal(s.get('Content/m.umap')?.needsResolve, true);
  assert.equal(s.get('Content/m.umap')?.lock, 'mine');
  assert.equal(s.get('README.md')?.needsResolve, false);
  assert.deepEqual(needsResolvePaths(st), ['Content/m.umap']);
  assert.deepEqual(changesOf(st).working.map((c) => c.path), ['Content/m.umap', 'README.md']);
});

test('lock documents carry the side to resolve', () => {
  const doc = parseDoc<LockDoc>(
    '{"version":1,"lock":{"path":"m.umap","owner":"me","acquired_at":"a","expires_at":"b"},"needs_resolve":{"base":3,"head":4}}',
  ).doc;
  assert.deepEqual(doc?.needs_resolve, { base: 3, head: 4 });
  assert.equal(
    needsResolveText('m.umap', doc!.needs_resolve),
    'm.umap has your changes on revision 3, and the lock was taken at revision 4. ' +
      'Keep Mine makes them an edit of revision 4; Take Theirs brings in revision 4 and keeps yours as m.umap.mine.',
  );
  assert.match(needsResolveText('m.umap'), /^m\.umap has your changes on an older revision .* the server's revision/);
  const theirs = parseDoc<LockDoc>('{"version":1,"lock":{"path":"m.umap","owner":"me"},"kept":"theirs","set_aside":"m.umap.mine"}').doc;
  assert.equal(theirs?.kept, 'theirs');
  assert.equal(theirs?.set_aside, 'm.umap.mine');
});

test('expiring events carry the lease and its cap', () => {
  const ev = parseLockEvent(
    '{"version":1,"type":"lock.expiring","path":"m.umap","holder":"me","expires_at":"2026-11-30T12:00:00Z","renewable_until":"2026-12-01T00:00:00Z","actor":null}',
  );
  assert.equal(ev?.expires_at, '2026-11-30T12:00:00Z');
  assert.equal(ev?.renewable_until, '2026-12-01T00:00:00Z');
  assert.deepEqual(expiringOf(ev!, 'me'), { path: 'm.umap', expiresAt: '2026-11-30T12:00:00Z', renewable: true });
  assert.equal(expiringOf(ev!, 'bob'), undefined);
  assert.equal(expiringOf({ ...ev!, type: 'lock.acquired' }, 'me'), undefined);
  const bare = parseLockEvent('{"version":1,"type":"lock.expiring","path":"m.umap","holder":"me","expires_at":"2026-11-30T12:00:00Z"}');
  assert.equal(bare?.renewable_until, null);
  assert.equal(expiringOf(bare!, 'me')?.renewable, true);
});

test('renew is offered only before the lease cap', () => {
  assert.equal(canRenew('2026-11-30T12:00:00Z', null), true);
  assert.equal(canRenew('2026-11-30T12:00:00Z', '2026-12-01T00:00:00Z'), true);
  assert.equal(canRenew('2026-11-30T12:00:00Z', '2026-11-30T12:00:00Z'), false);
  assert.equal(canRenew('2026-11-30T12:00:00Z', '2026-11-30T12:00:00.000Z'), false);
  assert.equal(canRenew(null, '2026-11-30T12:00:00Z'), true);
});

test('expiring and renew texts', () => {
  const when = (iso: string) => iso.slice(11, 16);
  assert.equal(
    expiringText({ path: 'm.umap', expiresAt: '2026-11-30T12:00:00Z', renewable: true }, when),
    'Your lock on m.umap ends 12:00.',
  );
  assert.match(expiringText({ path: 'm.umap', expiresAt: null, renewable: false }, when), /ends soon\. It is held as long/);
  const lock = (path: string) => ({ path, owner: 'me', expires_at: '2026-11-30T20:00:00Z' });
  assert.equal(renewText({ renewed: [lock('a')], at_limit: [] }, when), 'Renewed a until 20:00.');
  assert.equal(
    renewText({ renewed: [lock('a'), lock('b')], at_limit: [lock('c')] }, when),
    'Renewed 2 locks. Held as long as the policy allows, commit or unlock: c.',
  );
  assert.equal(renewText({ renewed: [], at_limit: [] }, when), 'You hold no locks to renew.');
});

test('amend takes the box message or keeps the tip message', () => {
  assert.deepEqual(amendArgs('  Fix the title \n'), ['commit', '--amend', '--message=Fix the title']);
  assert.deepEqual(amendArgs('   '), ['commit', '--amend', '--no-edit']);
});

test('amend is supported unless the probe is refused for a pyn server or the flag is unknown', () => {
  const usage = 'error: `pyn commit --amend` replaces the unpublished local tip with what is staged; it takes no paths';
  assert.equal(amendSupported(129, usage), true);
  assert.equal(
    amendSupported(129, 'error: `pyn commit --amend` applies to a git repository, not a pyn server: commits there are immutable'),
    false,
  );
  assert.equal(amendSupported(129, "error: unexpected argument '--amend' found"), false);
  assert.equal(amendSupported(128, 'fatal: not in a pyn workspace'), false);
});

test('the CLI must be at least the oldest supported full release', () => {
  assert.equal(cliVersionProblem('pyn 0.3.3\n'), undefined);
  assert.equal(cliVersionProblem('pyn 0.4.0-alpha'), undefined);
  assert.equal(cliVersionProblem('pyn 1.0.0'), undefined);
  assert.match(cliVersionProblem('pyn 0.3.2\n') ?? '', /0\.3\.3 or later \(found 0\.3\.2\)/);
  assert.match(cliVersionProblem('pyn 0.2.10') ?? '', /found 0\.2\.10/);
  assert.match(cliVersionProblem('') ?? '', /could not read the version/);
  assert.match(cliVersionProblem('Python 3.12.1\n') ?? '', /could not read the version/);
});

test('a spawn failure names pyn.path', () => {
  const e = Object.assign(new Error('spawn /tmp EACCES'), { code: 'EACCES' });
  const text = spawnProblem('/tmp', e);
  assert.match(text, /"\/tmp" \(EACCES\)/);
  assert.match(text, /pyn\.path/);
  assert.doesNotMatch(text, /spawn/);
});

test('only the newest run of a generation stays current', () => {
  const gen = new Generation();
  const first = gen.next();
  assert.equal(first(), true);
  const second = gen.next();
  assert.equal(first(), false);
  assert.equal(second(), true);
  gen.cancel();
  assert.equal(second(), false);
});

test('only a held lock has a colour', () => {
  assert.deepEqual((['shared', 'free', 'mine', 'other'] as const).filter(isHeld), ['mine', 'other']);
});

test('a file only the server has is incoming, not an added file in Changes', () => {
  const doc = status([
    { path: 'from-bob.txt', revision: null, states: ['new'] },
    { path: 'mine.txt', revision: null, staged: 'added', states: ['new'] },
  ]);
  const c = changesOf(doc, [{ path: 'from-bob.txt', mode: 'shared', revision: 4, lock: null }]);
  assert.deepEqual(c.incoming.map((x) => [x.path, x.kind, x.head]), [['from-bob.txt', 'added', 4]]);
  assert.deepEqual(c.working.map((x) => x.path), ['mine.txt']);
});

test('a commit message that starts with a dash is one argument', () => {
  assert.deepEqual(commitArgs('-a fix'), ['commit', '--message=-a fix']);
  assert.deepEqual(commitArgs('x', true), ['commit', '--message=x', '-a', '-u']);
  assert.deepEqual(commitArgs(''), ['commit']);
  assert.deepEqual(amendArgs('--amend'), ['commit', '--amend', '--message=--amend']);
});

test('a branch has something to publish unless the CLI counts none', () => {
  assert.equal(hasOwnCommits({ unpublished_commits: 0 }), false);
  assert.equal(hasOwnCommits({ unpublished_commits: 2 }), true);
  assert.equal(hasOwnCommits({} as { unpublished_commits: number }), true);
});

test('the timeout text names the server', () => {
  assert.match(timeoutText('https://pyn.example'), /^The pyn server at https:\/\/pyn\.example is not answering\./);
  assert.doesNotMatch(timeoutText(''), /\d+ s/);
  assert.match(timeoutText(''), /^The pyn server is not answering/);
});

test('a lock tooltip puts holder and path through appendText only', () => {
  const state: PathState = {
    path: '[p](https://evil.example)',
    mode: 'exclusive',
    lock: 'other',
    owner: '**o** ![x](https://evil.example/o.png)',
    expiresAt: '2026-12-01T00:00:00Z',
    revision: 1,
    needsLock: true,
    needsResolve: true,
    unpushed: true,
  };
  const markdown: string[] = [];
  const text: string[] = [];
  lockTooltip({ appendMarkdown: (v) => markdown.push(v), appendText: (v) => text.push(v) }, state, true, () => 'Dec 1');
  assert.ok(!markdown.join('').includes('evil.example'));
  assert.deepEqual(text, [state.path, state.owner, 'Dec 1']);
});

test('a file name is passed to add and restore as a literal, never as a pattern', () => {
  assert.equal(literal('tex[1].txt'), ':(literal)tex[1].txt');
  assert.deepEqual(addArgs(['tex[1].txt', 'we*rd.txt']), ['add', '--', ':(literal)tex[1].txt', ':(literal)we*rd.txt']);
  assert.deepEqual(unstageArgs(['a b.txt']), ['restore', '--staged', '--', ':(literal)a b.txt']);
});

test('a changed branch is asked about with both names, and only then', () => {
  assert.equal(branchChangeText('main', 'main', 'Push?'), undefined);
  assert.equal(branchChangeText(undefined, 'main', 'Push?'), undefined, 'a CLI that names no branch cannot tell');
  assert.equal(branchChangeText('main', 'feature', 'Publish "feature" instead?'), 'The branch was "main" when you started, and is "feature" now. Publish "feature" instead?');
  assert.match(branchChangeText('main', null, 'Commit?', 'game') ?? '', /^The branch in game was "main" when you started, and is a detached HEAD now\./);
});

test('a new branch with no commit says there is nothing to publish', () => {
  assert.equal(nothingToPublishText('wip'), 'There is nothing to publish: "wip" has no commit of its own yet.');
});

test('the text for a server that stays silent', () => {
  assert.match(stillWaitingText('https://pyn.example', 'push'), /^The pyn server at https:\/\/pyn\.example is not answering\. pyn push is still waiting/);
});

test('Accept asks about edited files by name and always confirms the All forms', () => {
  assert.equal(acceptText('Current', ['a.txt'], [], false), undefined);
  assert.match(acceptText('Current', ['a.txt'], ['a.txt'], false) ?? '', /^Accept Current replaces a\.txt with your side of the merge\. a\.txt has been changed since the merge/);
  assert.match(acceptText('Incoming', ['a', 'b'], [], true) ?? '', /^Accept All Incoming replaces 2 files with the incoming side of the merge\. Replace\?$/);
  assert.match(acceptText('Incoming', ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['a', 'b', 'c', 'd', 'e', 'f', 'g'], true) ?? '', /a, b, c, d, e and 2 more have been changed/);
});

test('a merged file counts as edited when its content changed or its conflict markers are gone', () => {
  assert.equal(editedSinceMerge('h1', 'h1', true), false);
  assert.equal(editedSinceMerge('h2', 'h1', true), true, 'edited, markers still there');
  assert.equal(editedSinceMerge('h1', 'h1', false), true, 'markers removed');
  assert.equal(editedSinceMerge('h1', undefined, true), false, 'no baseline, markers there');
});

const change = (path: string, kind: 'modified' | 'untracked' | 'added' = 'modified') => ({ path, kind, mode: 'shared' as const, revision: 1 });
const calm: PullState = { merging: false, abortable: true, branch: 'main', noUpstream: undefined, staged: [], working: [], incoming: [change('b.txt')], unsaved: [] };

test('a pull starts when nothing stands in its way', () => {
  assert.equal(pullBlock(calm), undefined);
  assert.equal(pullBlock({ ...calm, working: [change('a.txt'), change('new.txt', 'untracked')], incoming: [change('b.txt')] }), undefined);
});

test('a pull is refused, in this order, with a reason the person can act on', () => {
  assert.match(pullBlock({ ...calm, merging: true, staged: [change('a.txt')] })!, /merge is in progress.*abort the merge/);
  assert.match(pullBlock({ ...calm, merging: true, abortable: false })!, /^A merge is in progress\. Resolve the files in Merge Changes, stage them and commit, then try again\.$/);
  assert.match(pullBlock({ ...calm, branch: null })!, /detached HEAD/);
  assert.match(pullBlock({ ...calm, noUpstream: 'side' })!, /"side" on the server/);
  assert.match(pullBlock({ ...calm, staged: [change('a.txt')] })!, /staged changes.*a\.txt/);
  assert.match(pullBlock({ ...calm, working: [change('b.txt')] })!, /overwrite your changes to b\.txt/);
  assert.match(pullBlock({ ...calm, unsaved: ['b.txt'] })!, /unsaved changes in b\.txt first: pull updates it/);
});

test('a merge waits for its commit while files conflict, and after they are all staged', () => {
  assert.equal(mergingNow(1, 0, false), true);
  assert.equal(mergingNow(0, 1, true), true);
  assert.equal(mergingNow(0, 1, false), false);
  assert.equal(mergingNow(0, 0, true), false);
});

test('a push is refused when both sides have commits', () => {
  assert.equal(diverged({ counts: { behind: 1 }, unpublished_commits: 1 }, 0), true);
  assert.equal(diverged({ counts: { new: 1 }, unpublished_commits: 1 }, 1), true, 'a file only the server has');
  assert.equal(diverged({ counts: { behind: 1 }, unpublished_commits: 0 }, 1), false);
  assert.equal(diverged({ counts: {}, unpublished_commits: 2 }, 0), false);
  assert.match(divergedText('main'), /on "main" that you do not have/);
});

test('pull messages name the files and the way on', () => {
  assert.equal(
    pullConflictText(['a.txt']),
    'Pull stopped: a.txt conflicts. Resolve it in Merge Changes, stage it, commit, then Sync again. Nothing was pushed.',
  );
  assert.match(pullConflictText(['a', 'b']), /^Pull stopped: a, b conflict\. Resolve them in Merge Changes, stage them, commit/);
  assert.match(mergeFirstText(true), /abort the merge/);
  assert.equal(failureText('a\n\nb\nc\nd\ne\n', 'x'), 'b\nc\nd\ne');
  assert.equal(failureText('', 'out\n'), 'out');
});

test('an untracked file the server also has is a clash; new, deleted and tracked files are not', () => {
  const entry = (path: string) => ({ path, mode: 'shared' as const, revision: 1, lock: null });
  const working = [change('a.txt', 'untracked'), change('mine.txt', 'untracked'), change('b.txt'), change('gone.txt', 'untracked')];
  assert.deepEqual(untrackedOnServer(working, [entry('a.txt'), entry('b.txt')]), ['a.txt']);
  assert.match(clashText(['a.txt'], 'pull'), /^a\.txt exists on the server and is not tracked here, so pull would skip it\. Rename, move or delete the local file first/);
  assert.match(clashText(['a', 'b'], 'update'), /^a, b exist on the server and are not tracked here/);
});

test('only files the merge brought in cleanly and that changed since block an abort', () => {
  const file = (path: string, states: string[], staged: '-' | 'modified' = '-') => ({ path, mode: 'shared' as const, revision: 1, staged, states, lock: null });
  const files = [
    file('conflict.txt', ['unmerged', 'modified', 'merged']),
    file('untouched.txt', ['behind', 'merged']),
    file('edited.txt', ['behind', 'merged', 'modified']),
    file('staged.txt', ['behind', 'merged'], 'modified'),
    file('open.txt', ['behind', 'merged']),
    file('mine.txt', ['modified']),
  ];
  assert.deepEqual(editedAfterMerge(files, (p) => p === 'open.txt'), ['edited.txt', 'staged.txt', 'open.txt']);
  assert.match(abortEditedText(['a']), /^a was brought in by the merge and changed since\./);
  assert.match(commitMergeText(['a', 'b']), /^a, b still conflict\. Resolve them in Merge Changes and stage them, then commit\.$/);
});

test('update stops for a changed file that has a newer version, and for nothing else', () => {
  const c = (path: string, kind: 'modified' | 'untracked' = 'modified') => ({ path, kind, mode: 'shared' as const, revision: 1 });
  const state = (staged: string[], working: string[], incoming: string[]) => ({
    staged: staged.map((p) => c(p)),
    working: working.map((p) => c(p)),
    incoming: incoming.map((p) => c(p)),
  });
  assert.match(updateBlock(state([], ['a'], ['a', 'b']), []) ?? '', /of a,/);
  assert.match(updateBlock(state(['b'], [], ['a', 'b']), []) ?? '', /of b,/);
  assert.match(updateBlock(state([], [], ['a']), ['a']) ?? '', /of a,/);
  assert.equal(updateBlock(state(['x'], ['y'], ['a']), []), undefined);
  assert.equal(updateBlock({ ...state([], [], ['a']), working: [c('a', 'untracked')] }, []), undefined);
});

test('a shared file with no revision number is not read as added or deleted', () => {
  for (const none of [null, 0]) {
    const doc = status([
      { path: 'a.txt', revision: none, states: ['behind'] },
      { path: 'from-bob.txt', revision: none, states: ['new'] },
      { path: 'gone.txt', revision: none, states: ['behind'] },
    ]);
    const c = changesOf(doc, [
      { path: 'a.txt', mode: 'shared', revision: none, content: 'b1', lock: null },
      { path: 'from-bob.txt', mode: 'shared', revision: none, content: 'b2', lock: null },
    ]);
    assert.deepEqual(
      c.incoming.map((x) => [x.path, x.kind, x.revision, x.head, x.content]),
      [['a.txt', 'modified', null, null, 'b1'], ['from-bob.txt', 'added', null, null, 'b2'], ['gone.txt', 'deleted', null, null, undefined]],
    );
  }
});
