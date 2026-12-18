import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, TestContext } from 'node:test';
import { Cli, PynError } from '../src/cli';

const executableOnly = { skip: process.platform === 'win32' };

async function fixture(t: TestContext, stdout: string, stderr: string, exit: number, args: string[]) {
  const cwd = await mkdtemp(join(tmpdir(), 'pyn-vscode-cli-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const bin = join(cwd, 'fixture');
  await writeFile(bin, [
    '#!/usr/bin/env node',
    "const assert = require('node:assert/strict');",
    `assert.deepEqual(process.argv.slice(2), ${JSON.stringify(args)});`,
    "assert.equal(process.env.NO_COLOR, '1');",
    `process.stdout.write(${JSON.stringify(stdout)});`,
    `process.stderr.write(${JSON.stringify(stderr)});`,
    `process.exitCode = ${exit};`,
  ].join('\n'), { mode: 0o700 });
  return { cwd, cli: new Cli(() => bin, () => {}) };
}

function isPynError(code: string, message: string, exit: number) {
  return (error: unknown) => {
    assert.ok(error instanceof PynError);
    assert.equal(error.code, code);
    assert.equal(error.message, message);
    assert.equal(error.exit, exit);
    return true;
  };
}

test('json returns the final success document', executableOnly, async (t) => {
  const doc = { version: 1, files: ['sample.txt'] };
  const { cwd, cli } = await fixture(t, `progress\n${JSON.stringify(doc)}\n`, '', 0, ['--json', 'status']);
  assert.deepEqual(await cli.json(cwd, ['status']), doc);
});

test('json preserves the code, detail and exit of a structured error', executableOnly, async (t) => {
  const detail = { code: 'lock_held', message: 'File is locked', status: 409 };
  const { cwd, cli } = await fixture(t, JSON.stringify({ version: 1, error: detail }), '', 7, ['--json', 'lock']);
  await assert.rejects(cli.json(cwd, ['lock']), (error: unknown) => {
    isPynError('lock_held', 'File is locked', 7)(error);
    assert.ok(error instanceof PynError);
    assert.deepEqual(error.detail, detail);
    return true;
  });
});

test('json uses the first stderr line when stdout is invalid JSON', executableOnly, async (t) => {
  const { cwd, cli } = await fixture(t, 'not JSON', 'First diagnostic\nMore context\n', 4, ['--json', 'status']);
  await assert.rejects(cli.json(cwd, ['status']), isPynError('error', 'First diagnostic', 4));
});

test('json falls back to a command error for a nonzero exit without a document', executableOnly, async (t) => {
  const { cwd, cli } = await fixture(t, '', '', 12, ['--json', 'status']);
  await assert.rejects(cli.json(cwd, ['status']), isPynError('error', 'pyn status failed', 12));
});

test('json maps a missing binary to not_found', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'pyn-vscode-cli-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const bin = join(cwd, 'missing-pyn');
  const cli = new Cli(() => bin, () => {});
  await assert.rejects(cli.json(cwd, ['status']), (error: unknown) => {
    assert.ok(error instanceof PynError);
    assert.equal(error.code, 'not_found');
    assert.ok(error.message.includes(bin));
    return true;
  });
});

test('exec keeps the last three stderr lines on failure', executableOnly, async (t) => {
  const { cwd, cli } = await fixture(t, 'stdout fallback', 'omitted\nline two\nline three\nline four\n', 8, ['push']);
  await assert.rejects(cli.exec(cwd, ['push']), isPynError('error', 'line two\nline three\nline four', 8));
});

test('report writes a failure to the log', () => {
  const lines: string[] = [];
  new Cli(() => 'pyn', (l) => lines.push(l)).report(new PynError('server unreachable', 'network'));
  assert.deepEqual(lines, ['error: server unreachable']);
});

async function script(t: TestContext, body: string): Promise<{ cwd: string; bin: string }> {
  const cwd = await mkdtemp(join(tmpdir(), 'pyn-vscode-cli-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const bin = join(cwd, 'fixture');
  await writeFile(bin, `#!/usr/bin/env node\n${body}`, { mode: 0o700 });
  return { cwd, bin };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('text split between two chunks is decoded whole', executableOnly, async (t) => {
  const { cwd, bin } = await script(
    t,
    [
      "const b = Buffer.from('{\"x\":\"héllo wörld ☃\"}\\n');",
      'const cut = b.indexOf(0xc3) + 1;',
      'process.stdout.write(b.subarray(0, cut));',
      'setTimeout(() => process.stdout.write(b.subarray(cut)), 100);',
    ].join('\n'),
  );
  const r = await new Cli(() => bin, () => {}).run(cwd, ['x']);
  assert.equal(r.stdout.trim(), '{"x":"héllo wörld ☃"}');
});

test('the lock watcher decodes lines split between chunks', executableOnly, async (t) => {
  const { cwd, bin } = await script(
    t,
    [
      "const b = Buffer.from('{\"path\":\"é☃.png\"}\\n');",
      'process.stdout.write(b.subarray(0, 10));',
      'setTimeout(() => process.stdout.write(b.subarray(10)), 100);',
    ].join('\n'),
  );
  const line = await new Promise<string>((resolve) => new Cli(() => bin, () => {}).spawnLines(cwd, ['locks'], resolve));
  assert.equal(line, '{"path":"é☃.png"}');
});

// A stand-in `pyn` for the watchdog: each command's behaviour is chosen per test, and every call is recorded.
interface Behave {
  // Milliseconds a command takes, or 'hang'.
  status?: number | 'hang';
  push?: number | 'hang';
  lock?: number | 'hang';
  whoami?: 'ok' | 'hang' | 'unauthenticated' | 'refused';
}

async function stuck(t: TestContext, b: Behave) {
  const { cwd, bin } = await script(
    t,
    [
      "const fs = require('node:fs');",
      "const args = process.argv.slice(2).filter((a) => a !== '--json');",
      "fs.appendFileSync(process.env.CALLS, args[0] + ' ' + process.pid + '\\n');",
      `const b = ${JSON.stringify(b)};`,
      "const out = (d) => process.stdout.write(JSON.stringify(d) + '\\n');",
      "if (args[0] === 'config') { process.stdout.write('https://pyn.example\\n'); process.exit(0); }",
      "if (args[0] === 'whoami') {",
      "  if (b.whoami === 'hang') setInterval(() => {}, 1000);",
      "  else if (b.whoami === 'unauthenticated') { out({ error: { code: 'unauthenticated', status: 401, message: 'no' }, version: 1 }); process.exit(128); }",
      "  else if (b.whoami === 'refused') { out({ error: { code: 'error', message: 'cannot connect' }, version: 1 }); process.exit(128); }",
      "  else { out({ user: 'a', version: 1 }); process.exit(0); }",
      "} else {",
      "  const ms = b[args[0]] ?? 0;",
      "  if (ms === 'hang') setInterval(() => {}, 1000);",
      "  else setTimeout(() => { out({ ok: args[0], version: 1 }); }, ms);",
      "}",
    ].join('\n'),
  );
  const calls = join(cwd, 'calls');
  await writeFile(calls, '');
  process.env.CALLS = calls;
  t.after(() => delete process.env.CALLS);
  const limits = { afterMs: 150, probeMs: 250, everyMs: 300 };
  const stuckCalls: string[] = [];
  const cli = new Cli(() => bin, () => {}, limits);
  cli.onStuck = (_root, text) => stuckCalls.push(text);
  t.after(() => cli.dispose());
  const called = async (name: string) => (await readFile(calls, 'utf8')).split('\n').filter((l) => l.startsWith(`${name} `));
  return { cwd, cli, called, stuckCalls };
}

test('a slow read of a server that answers is waited for, with no time limit', executableOnly, async (t) => {
  const { cwd, cli, called } = await stuck(t, { status: 900, whoami: 'ok' });
  assert.deepEqual(await cli.query(cwd, ['status']), { ok: 'status', version: 1 });
  assert.ok((await called('whoami')).length >= 1, 'the server was asked');
});

test('a read is stopped, naming the server, when the server does not answer', executableOnly, async (t) => {
  const { cwd, cli, called } = await stuck(t, { status: 'hang', whoami: 'hang' });
  const started = Date.now();
  await assert.rejects(cli.query(cwd, ['status']), (e: unknown) => {
    assert.ok(e instanceof PynError);
    assert.equal(e.code, 'timeout');
    assert.equal(e.root, cwd);
    assert.match(e.message, /^The pyn server at https:\/\/pyn\.example is not answering/);
    return true;
  });
  assert.ok(Date.now() - started < 3000);
  await new Promise((r) => setTimeout(r, 200));
  const pid = Number((await called('status'))[0].split(' ')[1]);
  assert.equal(alive(pid), false, 'the stuck read is gone');
});

test('a lock is stopped like a read, an unlock or a push is not', executableOnly, async (t) => {
  const { cwd, cli, stuckCalls } = await stuck(t, { lock: 'hang', push: 700, whoami: 'hang' });
  await assert.rejects(cli.json(cwd, ['lock'], 'lock'), (e: unknown) => e instanceof PynError && e.code === 'timeout');
  const r = await cli.run(cwd, ['push'], undefined, { watch: 'write' });
  assert.match(r.stdout, /"ok":"push"/);
  assert.equal(stuckCalls.length, 1, 'told once');
  assert.match(stuckCalls[0], /^The pyn server at https:\/\/pyn\.example is not answering\. pyn push is still waiting/);
});

test('commands that wait at once share one probe and one message', executableOnly, async (t) => {
  const { cwd, cli, called, stuckCalls } = await stuck(t, { status: 'hang', push: 550, whoami: 'hang' });
  const reads = [cli.query(cwd, ['status']), cli.query(cwd, ['status']), cli.query(cwd, ['status'])].map((p) => p.then(() => 'ok', (e: PynError) => e.code));
  const write = cli.run(cwd, ['push'], undefined, { watch: 'write' });
  assert.deepEqual(await Promise.all(reads), ['timeout', 'timeout', 'timeout']);
  await write;
  assert.equal((await called('whoami')).length, 1, 'one probe');
  assert.equal(stuckCalls.length, 1, 'one message');
});

test('a read started while the server is known to be silent does not wait again', executableOnly, async (t) => {
  const { cwd, cli, called } = await stuck(t, { status: 'hang', whoami: 'hang' });
  await assert.rejects(cli.query(cwd, ['status']));
  const spawned = (await called('status')).length;
  const started = Date.now();
  await assert.rejects(cli.query(cwd, ['status']), (e: unknown) => e instanceof PynError && e.code === 'timeout');
  assert.ok(Date.now() - started < 120, 'answered at once');
  assert.equal((await called('status')).length, spawned, 'and not even started');
});

test('an answer that comes from the server, even a refusal, keeps the wait going', executableOnly, async (t) => {
  const { cwd, cli } = await stuck(t, { status: 700, whoami: 'unauthenticated' });
  assert.deepEqual(await cli.query(cwd, ['status']), { ok: 'status', version: 1 });
});

test('a server that refuses the connection is not answering', executableOnly, async (t) => {
  const { cwd, cli } = await stuck(t, { status: 'hang', whoami: 'refused' });
  await assert.rejects(cli.query(cwd, ['status']), (e: unknown) => e instanceof PynError && e.code === 'timeout');
});

test('a repository with no server has no watchdog', executableOnly, async (t) => {
  const { cwd, cli, called } = await stuck(t, { status: 700, whoami: 'hang' });
  cli.serverless(cwd, true);
  assert.deepEqual(await cli.query(cwd, ['status']), { ok: 'status', version: 1 });
  assert.deepEqual(await called('whoami'), []);
});

test('serverless support is what files answers in a fresh repository', executableOnly, async (t) => {
  const answer = (fail: boolean) =>
    [
      "const args = process.argv.slice(2).join(' ');",
      "if (args === 'init') process.exit(0);",
      fail
        ? "process.stdout.write('{\"error\":{\"code\":\"error\",\"message\":\"needs a server\"},\"version\":1}\\n'); process.exit(128);"
        : "process.stdout.write('{\"files\":[],\"version\":1}\\n');",
    ].join('\n');
  const old = await script(t, answer(true));
  const current = await script(t, answer(false));
  assert.equal(await new Cli(() => old.bin, () => {}).serverlessCapable(), false);
  assert.equal(await new Cli(() => current.bin, () => {}).serverlessCapable(), true);
  await assert.rejects(new Cli(() => join(old.cwd, 'missing'), () => {}).serverlessCapable(), (e: unknown) => e instanceof PynError && e.code === 'not_found');
});
