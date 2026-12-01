// Lux Client — catalog pipeline backed by the Lux Mods website (https://luxwalls.github.io/luxmods/).
// The website's JSON manifests are the single source of truth for the mod library:
// categories, metadata and pinned jar URLs are all curated there — the launcher only
// reads them. Updating the site updates the launcher's library automatically.
import * as https from 'https';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import { pipeline } from 'stream/promises';
import * as path from 'path';

const CATALOG_BASE = 'https://luxwalls.github.io/luxmods/';
const MANIFESTS = ['mods', 'fun', 'tech', 'adventure', 'utility'] as const;
const CACHE_TTL = 10 * 60 * 1000; // re-fetch the site at most every 10 minutes
const UA = 'LuxClient/0.2 (github.com/luxwalls/luxclient)';

export interface CatalogEntry {
  id: string;
  name: string;
  author: string;
  license: string;
  category: string;
  loader: string;
  mc: string;
  version?: string;
  description: string;
  icon: string | null;
  file: string;
  filename: string;
  size?: string;
  downloads?: string;
  source?: string;
}

/** Follows redirects (up to 4) and resolves on a 200 response. */
function followGet(url: string, maxRedirects = 4): Promise<import('http').IncomingMessage> {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': UA } }, res => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (maxRedirects <= 0) {
            reject(new Error(`Too many redirects while fetching ${url}`));
            return;
          }
          const next = new URL(res.headers.location, url).toString();
          resolve(followGet(next, maxRedirects - 1));
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${String(status)} while fetching ${url}`));
          return;
        }
        resolve(res);
      })
      .on('error', reject);
  });
}

async function getJson(url: string): Promise<unknown> {
  const res = await followGet(url);
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function isEntry(v: unknown): v is CatalogEntry {
  const e = v as Partial<CatalogEntry>;
  return (
    typeof e.id === 'string' && e.id.length > 0 &&
    typeof e.name === 'string' &&
    typeof e.file === 'string' &&
    e.file.startsWith('https://')
  );
}

export class LuxCatalog {
  private cache: CatalogEntry[] | null = null;
  private cacheAt = 0;
  private inflight: Promise<CatalogEntry[]> | null = null;

  /** Every entry from every manifest on the site (cached for CACHE_TTL). */
  async list(): Promise<CatalogEntry[]> {
    if (this.cache && Date.now() - this.cacheAt < CACHE_TTL) return this.cache;
    if (!this.inflight) {
      this.inflight = this.fetchAll()
        .then(entries => {
          this.cache = entries;
          this.cacheAt = Date.now();
          return entries;
        })
        .finally(() => {
          this.inflight = null;
        });
    }
    return this.inflight;
  }

  async byId(id: string): Promise<CatalogEntry> {
    const all = await this.list();
    const entry = all.find(e => e.id === id);
    if (!entry) throw new Error(`No mod with id "${id}" in the Lux Mods catalog.`);
    return entry;
  }

  /** Distinct categories in the catalog, with entries attached — ready for the UI. */
  async categories(): Promise<{ id: string; entries: CatalogEntry[] }[]> {
    const all = await this.list();
    const byCat = new Map<string, CatalogEntry[]>();
    for (const e of all) {
      const list = byCat.get(e.category) ?? [];
      list.push(e);
      byCat.set(e.category, list);
    }
    return [...byCat.entries()].map(([id, entries]) => ({ id, entries }));
  }

  /** Downloads a mod's jar into an instance's mods folder (atomic via .part + rename). */
  async install(entry: CatalogEntry, modsDir: string): Promise<string> {
    await fsp.mkdir(modsDir, { recursive: true });
    const target = path.join(modsDir, entry.filename);
    const part = target + '.part';
    const res = await followGet(entry.file);
    await pipeline(res, fs.createWriteStream(part));
    await fsp.rename(part, target);
    return target;
  }

  /**
   * One manifest may be offline/malformed without taking the whole catalog down —
   * a failing manifest logs and contributes zero entries.
   */
  private async fetchAll(): Promise<CatalogEntry[]> {
    const settled = await Promise.allSettled(
      MANIFESTS.map(name => getJson(`${CATALOG_BASE}${name}.json`))
    );
    const byId = new Map<string, CatalogEntry>();
    for (const result of settled) {
      if (result.status !== 'fulfilled' || !Array.isArray(result.value)) continue;
      for (const raw of result.value) {
        if (!isEntry(raw)) continue;
        if (!byId.has(raw.id)) byId.set(raw.id, raw);
      }
    }
    return [...byId.values()];
  }
}
