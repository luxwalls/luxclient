// Lux Client — Java runtime discovery and validation.
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface JavaRuntime {
  path: string;      // absolute path to the java executable
  version: number;   // major version, e.g. 21
  vendor: string;
}

/** Locate candidate Java executables from common locations. */
export function locateJavas(dataRuntimesDir?: string): JavaRuntime[] {
  const ext = process.platform === 'win32' ? 'java.exe' : 'java';
  const candidates: string[] = [];

  if (process.env['JAVA_HOME']) {
    candidates.push(path.join(process.env['JAVA_HOME'], 'bin', ext));
  }

  const javaHomeBin = findOnPath(ext);
  if (javaHomeBin) candidates.push(javaHomeBin);

  const home = os.homedir();
  if (process.platform === 'win32') {
    const roots = [
      path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Java'),
      path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Java'),
      path.join(process.env['LOCALAPPDATA'] ?? path.join(home, 'AppData', 'Local'), 'Programs')
    ];
    for (const r of roots) pushDirJavas(candidates, r, ext);
  } else if (process.platform === 'darwin') {
    pushDirJavas(candidates, '/Library/Java/JavaVirtualMachines', ext);
    pushDirJavas(candidates, path.join(home, 'Library', 'Java', 'JavaVirtualMachines'), ext);
    for (const jdk of ['21', '17']) {
      candidates.push(`/Library/Java/JavaVirtualMachines/jdk-${jdk}.jdk/Contents/Home/bin/${ext}`);
    }
  } else {
    for (const base of ['/usr/lib/jvm', '/opt/java']) pushDirJavas(candidates, base, ext);
    candidates.push('/usr/bin/java');
  }

  // Mojang-managed runtimes downloaded into our data folder
  if (dataRuntimesDir && fs.existsSync(dataRuntimesDir)) {
    for (const entry of fs.readdirSync(dataRuntimesDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        candidates.push(path.join(dataRuntimesDir, entry.name, 'bin', ext));
      }
    }
  }

  const seen = new Set<string>();
  const out: JavaRuntime[] = [];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const version = probeJavaVersionSync(candidate);
    if (version !== null) out.push({ path: resolved, version, vendor: 'unknown' });
  }
  out.sort((a, b) => b.version - a.version);
  return out;
}

function findOnPath(ext: string): string | null {
  const dirs = (process.env['PATH'] ?? '').split(path.delimiter);
  for (const d of dirs) {
    if (!d) continue;
    const candidate = path.join(d, ext);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function pushDirJavas(candidates: string[], dir: string, ext: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const guess = path.join(dir, entry.name, 'bin', ext);
      if (fs.existsSync(guess)) candidates.push(guess);
    }
  }
}

function probeJavaVersionSync(javaBin: string): number | null {
  try {
    const out = execFileSyncSafe(javaBin, ['-version']);
    const m = /version "(\d+)(?:\.(\d+))?/.exec(out);
    if (!m) return null;
    const major = Number(m[1]);
    // legacy scheme: 1.8 -> 8, 1.9 -> 9
    if (major === 1 && m[2]) return Number(m[2]);
    return major;
  } catch {
    return null;
  }
}

function execFileSyncSafe(javaBin: string, args: string[]): string {
  // execFileSync would block; use spawnSync semantics via child_process
  const { spawnSync } = require('child_process') as typeof import('child_process');
  const res = spawnSync(javaBin, args, { encoding: 'utf8', timeout: 5000 });
  return `${res.stdout ?? ''}${res.stderr ?? ''}`;
}

export function pickJavaForVersion(javas: JavaRuntime[], neededMajor: number): JavaRuntime | undefined {
  // Prefer the smallest suitable version (avoid running MC 1.8 on Java 25 if 21 exists).
  const suitable = javas.filter(j => j.version >= neededMajor).sort((a, b) => a.version - b.version);
  return suitable[0];
}
