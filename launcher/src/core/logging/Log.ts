// Lux Client — structured JSON logs with token redaction.
import * as fs from 'fs';
import * as path from 'path';

const REDACT_PATTERNS: RegExp[] = [
  /"accessToken"\s*:\s*"[^"]+"/g,
  /Bearer [A-Za-z0-9._-]+/g,
  /X-Box token [^\s]+/gi
];

export function redact(line: string): string {
  let out = line;
  for (const re of REDACT_PATTERNS) out = out.replace(re, '[REDACTED]');
  return out;
}

export function launchLog(logsDir: string, message: string, extra?: Record<string, unknown>): void {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const file = path.join(logsDir, `launcher-${day}.log`);
    const entry = JSON.stringify({ t: Date.now(), msg: redact(message), ...extra }) + '\n';
    fs.appendFileSync(file, entry);
  } catch {
    // logging must never crash the launcher
  }
}
