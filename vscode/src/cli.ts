import { ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliError, parseDoc, QUERY_TIMEOUT_MS } from './model';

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
  ) {
    super(message);
  }
}

export type Log = (line: string) => void;

export interface RunOptions {
  // Kill the process and fail with `timeout` when it has not finished by the query limit.
  timed?: boolean;
  env?: NodeJS.ProcessEnv;
}

export class Cli {
  private readonly capable = new Set<string>();

  constructor(
    private readonly bin: () => string,
    private readonly log: Log,
    private readonly queryMs = QUERY_TIMEOUT_MS,
  ) {}

  run(cwd: string, args: string[], input?: string, opts: RunOptions = {}): Promise<RunResult> {
    this.log(`> pyn ${args.join(' ')}`);
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin(), args, { cwd, env: { ...(opts.env ?? process.env), NO_COLOR: '1' } });
      let stdout = '';
      let stderr = '';
      let done = false;
      const timer = opts.timed
        ? setTimeout(() => {
            done = true;
            child.kill('SIGKILL');
            reject(new PynError(`pyn ${args[0]} did not answer in ${Math.round(this.queryMs / 1000)} s`, 'timeout'));
          }, this.queryMs)
        : undefined;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d: string) => (stdout += d));
      child.stderr.on('data', (d: string) => (stderr += d));
      child.on('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (done) return;
        done = true;
        reject(
          e.code === 'ENOENT'
            ? new PynError(`pyn CLI not found at "${this.bin()}". Set pyn.path in settings.`, 'not_found')
            : e,
        );
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (done) return;
        done = true;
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
      const timed = { timed: true, env };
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

  async json<T>(cwd: string, args: string[], timed = false): Promise<T> {
    const r = await this.run(cwd, ['--json', ...args], undefined, { timed });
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

  // A read that a refresh makes: it gives up when the server does not answer.
  query<T>(cwd: string, args: string[]): Promise<T> {
    return this.json<T>(cwd, args, true);
  }

  async exec(cwd: string, args: string[], input?: string): Promise<string> {
    const r = await this.run(cwd, args, input);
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
