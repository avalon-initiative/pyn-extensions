// No pyn command has a total time limit; a command that may wait on the server is watched instead. No vscode import.

// `read` and `lock` are stopped when the server is silent; a `write` is never stopped, only reported.
export type Watch = 'read' | 'lock' | 'write';

export interface Limits {
  // How long a command runs before the server is probed.
  afterMs: number;
  // How long a probe may take before the server counts as silent.
  probeMs: number;
  // The pause between probes while a command still waits.
  everyMs: number;
}

export const WATCHDOG: Limits = { afterMs: 10000, probeMs: 15000, everyMs: 30000 };

export interface Waiter {
  kind: Watch;
  // Stops a read or a lock whose server is silent.
  stop: () => void;
  // Tells that a write goes on waiting for a silent server.
  stuck: () => void;
}

// The commands of one repository: they share the probe and the verdict.
export class Watchdog {
  private readonly waiters = new Map<Waiter, NodeJS.Timeout>();
  private probing?: Promise<boolean>;
  private silentAt?: number;
  private answeredAt?: number;
  private told = false;

  constructor(
    private readonly probe: () => Promise<boolean>,
    private readonly limits: () => Limits = () => WATCHDOG,
    private readonly now: () => number = Date.now,
  ) {}

  // Whether the server went silent a moment ago, so a read or a lock need not wait to learn it again.
  get silent(): boolean {
    return this.silentAt !== undefined && this.now() - this.silentAt < this.limits().everyMs;
  }

  // True the first time it is asked during an outage: the one message of the outage.
  announce(): boolean {
    if (this.told) return false;
    this.told = true;
    return true;
  }

  // A command finished with an answer from the server.
  answered(): void {
    this.silentAt = undefined;
    this.told = false;
  }

  enter(w: Waiter): () => void {
    if (this.silent && w.kind === 'write') queueMicrotask(() => this.waiters.has(w) && w.stuck());
    this.schedule(w, this.limits().afterMs);
    return () => {
      const timer = this.waiters.get(w);
      if (timer) clearTimeout(timer);
      this.waiters.delete(w);
    };
  }

  private schedule(w: Waiter, ms: number): void {
    const old = this.waiters.get(w);
    if (old) clearTimeout(old);
    this.waiters.set(w, setTimeout(() => void this.check(w), ms));
  }

  private async check(w: Waiter): Promise<void> {
    if (!this.waiters.has(w)) return;
    const answer = await this.verdict();
    if (!this.waiters.has(w)) return;
    if (answer) {
      this.schedule(w, this.limits().everyMs);
      return;
    }
    if (w.kind === 'write') {
      w.stuck();
      this.schedule(w, this.limits().everyMs);
    } else {
      this.waiters.delete(w);
      w.stop();
    }
  }

  // One probe at a time, and an answer or a silence that is recent is not asked for again.
  private verdict(): Promise<boolean> {
    if (this.probing) return this.probing;
    const t = this.now();
    if (this.answeredAt !== undefined && t - this.answeredAt < this.limits().everyMs) return Promise.resolve(true);
    if (this.silent) return Promise.resolve(false);
    this.probing = this.probe()
      .catch(() => false)
      .then((ok) => {
        if (ok) {
          this.answeredAt = this.now();
          this.answered();
        } else {
          this.silentAt = this.now();
        }
        return ok;
      })
      .finally(() => {
        this.probing = undefined;
      });
    return this.probing;
  }

  dispose(): void {
    this.waiters.forEach((t) => clearTimeout(t));
    this.waiters.clear();
  }
}
