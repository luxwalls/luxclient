// Lux Client — full Minecraft file pipeline + launch argument construction.
//
// Pipeline: version JSON → (inheritsFrom merge) → client jar + libraries + natives
//           + assets → SHA-1 verified, .part staged → classpath + JVM/game args.

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { fetchVersionManifest, RESOURCES_URL, type VersionSummary2 } from './VersionManifest';
import { safeJoin, writeFileAtomic } from '../util/paths';
import type { LauncherPaths } from '../util/paths';

// ---------- Mojang JSON shapes (subset we consume) ----------

interface ArtifactDL { path?: string; sha1?: string; size?: number; url?: string }
interface LibraryRulesEntry { action: 'allow' | 'disallow'; os?: { name?: string } }
interface LibraryEntry {
  name: string;
  rules?: LibraryRulesEntry[];
  downloads?: { artifact?: ArtifactDL; classifiers?: Record<string, ArtifactDL> };
  natives?: Record<string, string>;
}
interface ArgumentEntry { rules?: LibraryRulesEntry[]; value: string | string[] }

export interface VersionJson {
  id: string;
  inheritsFrom?: string;
  assetIndex?: { id: string; url: string; sha1: string; size: number; totalSize: number };
  assets?: string;
  downloads?: { client?: ArtifactDL };
  libraries?: LibraryEntry[];
  arguments?: { game?: ArgumentEntry[]; jvm?: ArgumentEntry[] };
  minecraftArguments?: string;    // legacy (<=1.12)
  javaVersion?: { component: string; majorVersion: number };
  mainClass?: string;
  type?: string;
}

// ---------- OS rules ----------

function osName(): 'windows' | 'osx' | 'linux' {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'osx';
  return 'linux';
}

/** Rules are read top-to-bottom and the LAST match wins. */
export function ruleAllows(rules: LibraryRulesEntry[] | undefined): boolean {
  if (!rules) return true;
  let allowed = false;
  for (const r of rules) {
    if (!r.os?.name) { allowed = r.action === 'allow'; continue; }
    if (r.os.name === osName()) allowed = r.action === 'allow';
  }
  return allowed;
}

// ---------- Download primitives ----------

async function sha1File(file: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    fs.createReadStream(file)
      .on('data', d => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

/** Download → .part → verify sha1 → rename. Existing verified files are skipped (idempotent). */
async function downloadVerified(url: string, target: string, expectedSha1?: string, expectedSize?: number): Promise<void> {
  if (fs.existsSync(target)) {
    if (!expectedSha1) return;
    if (await sha1File(target) === expectedSha1) return;
    fs.rmSync(target); // corrupt → redownload
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${String(res.status)}): ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const hash = crypto.createHash('sha1').update(buf).digest('hex');
  if (expectedSha1 && hash !== expectedSha1) throw new Error(`Checksum mismatch for ${path.basename(target)}`);
  if (expectedSize !== undefined && buf.length !== expectedSize) throw new Error(`Size mismatch for ${path.basename(target)}`);
  writeFileAtomic(target, buf);
}

/** Bounded-concurrency downloader (never 3000 parallel sockets). */
async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers: Promise<void>[] = [];
  for (let w = 0; w < limit; w++) {
    workers.push((async () => {
      while (i < items.length) {
        const idx = i++;
        await fn(items[idx]!);
      }
    })());
  }
  await Promise.all(workers);
}

// ---------- Version JSON with inheritsFrom chain ----------

export async function fetchVersionJson(root: string, id: string, manifestUrl: string): Promise<VersionJson> {
  const file = safeJoin(root, `${id}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')) as VersionJson;
  const res = await fetch(manifestUrl);
  if (!res.ok) throw new Error(`Version JSON download failed for ${id}`);
  const json = (await res.json()) as VersionJson;
  writeFileAtomic(file, JSON.stringify(json));
  return json;
}

/** Merge the inheritsFrom chain — REQUIRED for loader profiles; naive
 *  implementations break Fabric/Forge. Merge order: parent ← child (child wins). */
export function mergeInherited(child: VersionJson, parent: VersionJson): VersionJson {
  return {
    ...parent,
    ...child,
    // libraries concatenate (child's patch versions win later at classpath time)
    libraries: [...(parent.libraries ?? []), ...(child.libraries ?? [])],
    // child usually overrides mainClass and arguments entirely
    mainClass: child.mainClass ?? parent.mainClass,
    arguments: child.arguments ?? parent.arguments,
    assetIndex: child.assetIndex ?? parent.assetIndex,
    downloads: child.downloads ?? parent.downloads,
    javaVersion: child.javaVersion ?? parent.javaVersion
  };
}

// ---------- Public pipeline ----------

export interface PreparedVersion {
  resolved: VersionJson;
  clientJar: string;
  libraryJars: string[];
  nativesDir: string;
  javaVersionMajor: number;
}

export async function ensureMinecraftFiles(paths: LauncherPaths, versionId: string, manifest: VersionSummary2[]): Promise<PreparedVersion> {
  const entry = manifest.find(v => v.id === versionId);
  if (!entry) throw new Error(`Unknown Minecraft version: ${versionId}`);

  let resolved = await fetchVersionJson(paths.versions, versionId, entry.url);

  // Resolve the inheritsFrom chain (up to 5 levels deep, loop-safe).
  let depth = 0;
  while (resolved.inheritsFrom && depth < 5) {
    const parentEntry = manifest.find(v => v.id === resolved.inheritsFrom);
    if (!parentEntry) throw new Error(`inheritsFrom version not in manifest: ${resolved.inheritsFrom}`);
    const parent = await fetchVersionJson(paths.versions, parentEntry.id, parentEntry.url);
    resolved = mergeInherited(resolved, parent);
    depth++;
  }

  // 1. Client jar.
  const client = resolved.downloads?.client;
  if (!client?.url) throw new Error(`No client download for ${versionId}`);
  const clientJar = safeJoin(paths.versions, versionId, `${versionId}.jar`);
  await downloadVerified(client.url, clientJar, client.sha1, client.size);

  // 2. Libraries + natives.
  const libraryJars: string[] = [];
  const nativesDir = safeJoin(paths.versions, `${versionId}-natives`);
  const nativeSet = new Set<string>();

  for (const lib of resolved.libraries ?? []) {
    if (!ruleAllows(lib.rules)) continue;
    const artifact = lib.downloads?.artifact;
    if (artifact?.path && artifact.url) {
      const target = safeJoin(paths.libraries, artifact.path);
      await downloadVerified(artifact.url, target, artifact.sha1, artifact.size);
      // natives-classified libs are NOT on the classpath
      if (!lib.natives) libraryJars.push(target);
    }
    // natives: pick classifier for this OS, extract dll/so/dylib
    if (lib.natives) {
      const classifierKey = lib.natives[osName()];
      const classifier = classifierKey ? lib.downloads?.classifiers?.[classifierKey] : undefined;
      if (classifier?.path && classifier.url) {
        const target = safeJoin(paths.libraries, classifier.path);
        await downloadVerified(classifier.url, target, classifier.sha1, classifier.size);
        nativeSet.add(target);
      }
    }
  }

  // Extract natives (unzip the dll/so/dylib members only).
  fs.mkdirSync(nativesDir, { recursive: true });
  for (const jar of nativeSet) {
    await extractNatives(jar, nativesDir);
  }

  // 3. Asset index + assets (objects stored by hash prefixes).
  if (resolved.assetIndex) {
    const indexFile = safeJoin(paths.assets, 'indexes', `${resolved.assetIndex.id}.json`);
    await downloadVerified(resolved.assetIndex.url, indexFile, resolved.assetIndex.sha1, resolved.assetIndex.size);
    const index = JSON.parse(fs.readFileSync(indexFile, 'utf8')) as { objects: Record<string, { hash: string; size: number }> };
    const objects = Object.entries(index.objects).map(([name, o]) => ({ name, ...o }));
    await mapLimit(objects, 16, async obj => {
      const target = safeJoin(paths.assets, 'objects', obj.hash.slice(0, 2), obj.hash);
      await downloadVerified(`${RESOURCES_URL}${obj.hash.slice(0, 2)}/${obj.hash}`, target, obj.hash, obj.size);
    });
  }

  return {
    resolved,
    clientJar,
    libraryJars,
    nativesDir,
    javaVersionMajor: resolved.javaVersion?.majorVersion ?? 8
  };
}

/** Unzip native members from a jar. (zip format parsed minimally: we scan
 *  the central directory for stored/deflated entries we care about.) */
export async function extractNatives(jarFile: string, outDir: string): Promise<void> {
  // Use Node's built-in zlib via a minimal reader — implemented in Natives.ts
  const { extractNativeJar } = await import('./Natives');
  await extractNativeJar(jarFile, outDir);
}

/** Classpath: libraries first, client jar LAST (Minecraft requirement). */
export function computeClasspath(v: PreparedVersion): string[] {
  return [...v.libraryJars, v.clientJar];
}

// ---------- Argument construction ----------

export interface LaunchContext {
  gameDir: string;
  classpath: string[];
  javaPath: string;
  minMemoryMb: number;
  maxMemoryMb: number;
  jvmArguments: string[];
  windowWidth: number;
  windowHeight: number;
  account: { uuid: string; username: string; accessToken: string };
}

const CP_SEPARATOR = process.platform === 'win32' ? ';' : ':';

export function buildLaunchArguments(v: PreparedVersion, ctx: LaunchContext): string[] {
  const resolved = v.resolved;
  const substitutes: Record<string, string> = {
    auth_player_name: ctx.account.username,
    version_name: resolved.id,
    game_directory: ctx.gameDir,
    assets_root: path.dirname(path.dirname(v.clientJar)).replace(/versions[\\/]*$/, '').concat('assets'),
    assets_index_name: resolved.assetIndex?.id ?? resolved.assets ?? 'legacy',
    auth_uuid: ctx.account.uuid,
    auth_access_token: ctx.account.accessToken,
    clientid: 'lux-client',
    auth_xuid: '',
    user_type: 'msa',
    version_type: resolved.type ?? 'release',
    resolution_width: String(ctx.windowWidth),
    resolution_height: String(ctx.windowHeight),
    natives_directory: v.nativesDir,
    launcher_name: 'LuxClient',
    launcher_version: '0.1.0',
    classpath: ctx.classpath.join(CP_SEPARATOR),
    library_directory: '',
    classpath_separator: CP_SEPARATOR
  };

  const gameArgs = expandArgs(resolved.arguments?.game, resolved.minecraftArguments, substitutes);
  const jvmBase = [
    `-Xms${String(ctx.minMemoryMb)}M`,
    `-Xmx${String(ctx.maxMemoryMb)}M`,
    `-Djava.library.path=${v.nativesDir}`,
    '-cp', substitutes.classpath!
  ];

  return [...jvmBase, ...ctx.jvmArguments, resolved.mainClass ?? 'net.minecraft.client.main.Main', ...gameArgs];
}

/** Expand modern argument arrays or legacy minecraftArguments strings. */
export function expandArgs(
  args: ArgumentEntry[] | undefined,
  legacy: string | undefined,
  subs: Record<string, string>
): string[] {
  if (args && args.length > 0) {
    const out: string[] = [];
    for (const entry of args) {
      if (entry.rules && !ruleAllows(entry.rules)) continue;
      const values = Array.isArray(entry.value) ? entry.value : [entry.value];
      for (const value of values) out.push(substitute(value, subs));
    }
    return out;
  }
  if (legacy) return legacy.split(' ').map(a => substitute(a, subs));
  return [];
}

function substitute(raw: string, subs: Record<string, string>): string {
  return raw.replace(/\$\{([^}]+)\}/g, (_m, key: string) => subs[key] ?? raw);
}
