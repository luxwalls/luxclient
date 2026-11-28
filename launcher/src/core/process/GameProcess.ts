// Lux Client — managed game process: spawn java, live log capture, crash detection.
import { spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';

export type LogLine = { level: 'info' | 'warn' | 'error'; message: string; timestamp: number };

export class GameProcess extends EventEmitter {
  private buf: LogLine[] = [];
  private proc: ChildProcess | null = null;
  private killed = false;

  constructor(
    public readonly instanceId: string,
    private readonly javaPath: string,
    private readonly args: string[]
  ) {
    super();
  }

  get pid(): number | null {
    return this.proc?.pid ?? null;
  }

  recentLines(): LogLine[] {
    return this.buf.slice(-500);
  }

  start(): void {
    this.proc = spawn(this.javaPath, this.args, {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.proc.stdout?.on('data', (d: Buffer) => this.handleChunk(d));
    this.proc.stderr?.on('data', (d: Buffer) => this.handleChunk(d));
    this.proc.on('error', err => this.emit('exit', -1, String(err)));
    this.proc.on('exit', (code, signal) => this.emit('exit', code ?? -1, signal ?? undefined));
  }

  private handleChunk(chunk: Buffer): void {
    for (const line of chunk.toString('utf8').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const entry: LogLine = {
        level: this.classify(trimmed),
        message: trimmed,
        timestamp: Date.now()
      };
      this.buf.push(entry);
      if (this.buf.length > 2000) this.buf.splice(0, this.buf.length - 2000);
      this.emit('log', entry);
    }
  }

  private classify(line: string): 'info' | 'warn' | 'error' {
    if (line.includes('ERROR') || line.includes('Exception')) return 'error';
    if (line.includes('WARN')) return 'warn';
    return 'info';
  }

  stop(): void {
    if (this.killed) return;
    this.killed = true;
    if (this.proc && this.proc.pid !== undefined) {
      try {
        this.proc.kill(); // SIGTERM; Windows terminates the process tree
      } catch {
        // already gone
      }
    }
  }
}
