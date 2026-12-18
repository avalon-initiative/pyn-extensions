import { ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliError, parseDoc, stillWaitingText, timeoutText } from './model';
import { Limits, Watch, Watchdog, WATCHDOG } from './watchdog';

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export class PynError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly detail?: CliError,
    readonly exit?: number,
    // The repository whose server did not answer, for a `timeout`.
    readonly root?: string,
  ) {
    super(message);
  }
}

export type Log = (line: string) => void;

export interface RunOptions {
  // A command that may wait on the server: see the watchdog.
  watch?: Watch;
  env?: NodeJS.ProcessEnv;
}

// Tells that a write goes on waiting for a server that does not answer.
export type OnStuck = (root: string, text: string) => void;

export class Cli {
  private readonly capable = new Set<string>();
  private readonly dogs = new Map<string, Watchdog>();
  private readonly offline = new Set<string>();
  onStuck?: OnStuck;

  constructor(
    private readonly bin: () => string,
    private readonly log: Log,
    public limits: Limits = WATCHDOG,
  ) {}

  // A repository with no server has nothing to wait on, so nothing is watched there.
  serverless(root: string, yes: boolean): void {
    if (yes) this.offline.add(root);
    else this.offline.delete(root);
  }

  // A repository opened again asks its server afresh, and says so afresh.
  reset(root: string): void {
    this.dogs.get(root)?.answered();
  }

  // True the first time it is asked during an outage of this repository's server.
  announce(root: string): boolean {
    return this.dog(root).announce();
  }

  dispose(): void {
    this.dogs.forEach((d) => d.dispose());
    this.dogs.clear();
  }

  private dog(root: string): Watchdog {
    let d = this.dogs.get(root);
    if (!d) {
      d = new Watchdog(() => this.probe(root), () => this.limits);
      this.dogs.set(root, d);
    }
    return d;
  }

  // Whether the server answers `whoami`, with any answer of its own (an error with a status, or no server named).
  private probe(cwd: string): Promise<boolean> {
    this.log('> pyn --json whoami (is the server answering?)');
    return new Promise((resolve) => {
      const child = spawn(this.bin(), ['--json', 'whoami'], { cwd, env: { ...process.env, NO_COLOR: '1' } });
      let out = '';
      const done = (ok: boolean) => {
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        done(false);
      }, this.limits.probeMs);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d: string) => (out += d));
      child.stderr.resume();
      child.on('error', () => done(false));
      child.on('close', (code) => {
        if (code === 0) return done(true);
        try {
          const e = parseDoc(out).error;
          done(e !== undefined && (typeof e.status === 'number' || e.code === 'no_server'));
        } catch {
          done(false);
        }
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end();
    });
  }

  private serverOf(root: string): Promise<string> {
    return this.exec(root, ['config', 'get', 'server']).then((s) => s.trim(), () => '');
  }

  run(cwd: string, args: string[], input?: string, opts: RunOptions = {}): Promise<RunResult> {
    this.log(`> pyn ${args.join(' ')}`);
    const dog = opts.watch && !this.offline.has(cwd) ? this.dog(cwd) : undefined;
    const watched = dog !== undefined;
    if (dog?.silent && opts.watch !== 'write') {
      return this.serverOf(cwd).then((server) => Promise.reject(new PynError(timeoutText(server), 'timeout', undefined, undefined, cwd)));
    }
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin(), args, { cwd, env: { ...(opts.env ?? process.env), NO_COLOR: '1' } });
      let stdout = '';
      let stderr = '';
      let done = false;
      let release = () => {};
      if (watched) {
        release = dog!.enter({
          kind: opts.watch!,
          stop: () => {
            done = true;
            child.kill('SIGKILL');
            void this.serverOf(cwd).then((server) => reject(new PynError(timeoutText(server), 'timeout', undefined, undefined, cwd)));
          },
          stuck: () => {
            if (dog!.announce()) void this.serverOf(cwd).then((server) => this.onStuck?.(cwd, stillWaitingText(server, args[0])));
          },
        });
      }
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d: string) => (stdout += d));
      child.stderr.on('data', (d: string) => (stderr += d));
      child.on('error', (e: NodeJS.ErrnoException) => {
        release();
        if (done) return;
        done = true;
        reject(
          e.code === 'ENOENT'
            ? new PynError(`pyn CLI not found at "${this.bin()}". Set pyn.path in settings.`, 'not_found')
            : e,
        );
      });
      child.on('close', (code) => {
        release();
        if (done) return;
        done = true;
        // `branch` may answer from the workspace alone, which says nothing about the server.
        if (code === 0 && watched && args.find((a) => !a.startsWith('-')) !== 'branch') dog!.answered();
        if (stderr.trim()) this.log(stderr.trimEnd());
        resolve({ code: code ?? 1, stdout, stderr });
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(input ?? '');
    });
  }

  // Whether this CLI works in a repository with no server: what `files` answers in a fresh folder of its own.
  async serverlessCapable(): Promise<boolean> {
    const bin = this.bin();
    if (this.capable.has(bin)) return true;
    const dir = await mkdtemp(join(tmpdir(), 'pyn-probe-'));
    try {
      const config = join(dir, 'config');
      const work = join(dir, 'work');
      await mkdir(config);
      await mkdir(work);
      const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PYN_')));
      const env = { ...clean, PYN_CONFIG_DIR: config, HOME: config, USERPROFILE: config };
      const timed = { env };
      if ((await this.run(work, ['init'], undefined, timed)).code !== 0) return false;
      const r = await this.run(work, ['--json', 'files'], undefined, timed);
      const ok = r.code === 0 && !parseDoc(r.stdout).error;
      if (ok) this.capable.add(bin);
      return ok;
    } catch (e) {
      if (e instanceof PynError && e.code === 'not_found') throw e;
      return false;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // A failure nobody awaits (a background refresh) still reaches the output channel.
  report(e: unknown): void {
    this.log(`error: ${e instanceof Error ? e.message : String(e)}`);
  }

  async json<T>(cwd: string, args: string[], watch?: Watch): Promise<T> {
    const r = await this.run(cwd, ['--json', ...args], undefined, { watch });
    let parsed: { doc?: T; error?: CliError };
    try {
      parsed = parseDoc<T>(r.stdout);
    } catch {
      throw new PynError(firstLine(r.stderr) || `pyn ${args[0]} returned no JSON`, 'error', undefined, r.code);
    }
    if (parsed.error) throw new PynError(parsed.error.message, parsed.error.code, parsed.error, r.code);
    if (r.code !== 0 || !parsed.doc) {
      throw new PynError(firstLine(r.stderr) || `pyn ${args[0]} failed`, 'error', undefined, r.code);
    }
    return parsed.doc;
  }

  // A read of a refresh, or of a log: stopped when the server does not answer.
  query<T>(cwd: string, args: string[]): Promise<T> {
    return this.json<T>(cwd, args, 'read');
  }

  async exec(cwd: string, args: string[], input?: string, watch?: Watch): Promise<string> {
    const r = await this.run(cwd, args, input, { watch });
    if (r.code !== 0) {
      throw new PynError(lastLines(r.stderr) || lastLines(r.stdout) || `pyn ${args[0]} failed`, 'error', undefined, r.code);
    }
    return r.stdout;
  }

  spawnLines(cwd: string, args: string[], onLine: (line: string) => void): ChildProcess {
    this.log(`> pyn ${args.join(' ')}`);
    const child = spawn(this.bin(), args, { cwd, env: { ...process.env, NO_COLOR: '1' } });
    let buf = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      buf += d;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(line);
      }
    });
    child.stderr?.on('data', (d: string) => this.log(d.trimEnd()));
    child.on('error', () => undefined);
    return child;
  }
}

function firstLine(s: string): string {
  return s.trim().split('\n')[0] ?? '';
}

function lastLines(s: string): string {
  return s.trim().split('\n').slice(-3).join('\n');
}
