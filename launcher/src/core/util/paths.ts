// Lux Client — cross-platform data folder resolution + safe path helpers.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface LauncherPaths {
  root: string;              // <data>/
  instances: string;         // <data>/instances/
  versions: string;          // <data>/versions/
  libraries: string;         // <data>/libraries/
  assets: string;            // <data>/assets/
  runtimes: string;          // <data>/runtimes/ (Java runtimes from Mojang)
  logs: string;              // <data>/logs/
  settings: string;          // <data>/settings.json
  accounts: string;          // <data>/accounts.json
}

export function resolvePaths(override?: string): LauncherPaths {
  const env = process.env['LUXCLIENT_LAUNCHER_HOME'];
  const root = override ?? env ?? defaultRoot();
  const paths: LauncherPaths = {
    root,
    instances: path.join(root, 'instances'),
    versions: path.join(root, 'versions'),
    libraries: path.join(root, 'libraries'),
    assets: path.join(root, 'assets'),
    runtimes: path.join(root, 'runtimes'),
    logs: path.join(root, 'logs'),
    settings: path.join(root, 'settings.json'),
    accounts: path.join(root, 'accounts.json')
  };
  for (const key of Object.keys(paths) as (keyof LauncherPaths)[]) {
    const p = paths[key];
    if (p.endsWith('.json')) continue;
    fs.mkdirSync(p, { recursive: true });
  }
  return paths;
}

function defaultRoot(): string {
  switch (process.platform) {
    case 'win32':
      return path.join(process.env['APPDATA'] ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'LuxClientLauncher');
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', 'LuxClientLauncher');
    default:
      return path.join(process.env['XDG_DATA_HOME'] ?? path.join(os.homedir(), '.local', 'share'), 'lux-client-launcher');
  }
}

/** Reject '..' segments and absolute paths from untrusted (metadata/user) input. */
export function safeJoin(base: string, ...segments: string[]): string {
  const joined = path.join(base, ...segments);
  const normalizedBase = path.resolve(base);
  if (path.resolve(joined) !== normalizedBase && !path.resolve(joined).startsWith(normalizedBase + path.sep)) {
    throw new Error(`Path traversal rejected: ${segments.join('/')}`);
  }
  return joined;
}

/** Idempotent atomic-ish write: write to .part then rename. */
export function writeFileAtomic(target: string, data: string | Buffer): void {
  const part = `${target}.part`;
  fs.writeFileSync(part, data);
  fs.renameSync(part, target);
}

export function readJsonIfExists(file: string): unknown | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}
