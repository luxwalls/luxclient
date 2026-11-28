// Lux Client — Mojang version manifest (piston-meta).
import * as fs from 'fs';
import * as path from 'path';

export const VERSION_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
export const RESOURCES_URL = 'https://resources.download.minecraft.net/';

export interface VersionSummary2 {
  id: string;
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha';
  releaseTime: string;
  url: string;                 // per-version JSON URL
}

interface ManifestFile {
  latest?: { release?: string; snapshot?: string };
  versions?: Array<{ id: string; type: string; url: string; releaseTime: string }>;
}

/** Fetch + cache the manifest. Cached for 1h; refetched on demand. */
export async function fetchVersionManifest(cacheDir?: string): Promise<VersionSummary2[]> {
  const cacheFile = cacheDir ? path.join(cacheDir, 'version_manifest.json') : undefined;
  if (cacheFile && fs.existsSync(cacheFile)) {
    const age = Date.now() - fs.statSync(cacheFile).mtimeMs;
    if (age < 60 * 60 * 1000) {
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as ManifestFile;
      const fromCache = toSummaries(parsed);
      if (fromCache.length > 0) return fromCache;
    }
  }

  const res = await fetch(VERSION_MANIFEST_URL);
  if (!res.ok) throw new Error(`Version manifest download failed: HTTP ${String(res.status)}`);
  const body = (await res.json()) as ManifestFile;
  if (cacheFile) {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(body));
  }
  return toSummaries(body);
}

function toSummaries(m: ManifestFile): VersionSummary2[] {
  const out: VersionSummary2[] = [];
  for (const v of m.versions ?? []) {
    if (v.type !== 'release' && v.type !== 'snapshot' && v.type !== 'old_beta' && v.type !== 'old_alpha') continue;
    out.push({ id: v.id, type: v.type, releaseTime: v.releaseTime, url: v.url });
  }
  return out;
}
