// Lux Client — instance model + persistence.
// Each instance: instances/<id>/instance.json + instances/<id>/minecraft/ (isolated game dir)
import * as fs from 'fs';
import * as path from 'path';
import { safeJoin, writeFileAtomic } from '../util/paths';

export type LoaderKind = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge';

export interface InstanceConfig {
  schemaVersion: 1;
  id: string;
  name: string;
  minecraftVersion: string;
  loader: LoaderKind;
  javaPath: string | null;        // null = auto
  minMemoryMb: number;
  maxMemoryMb: number;
  jvmArguments: string[];
  gameArguments: string[];
  windowWidth: number;
  windowHeight: number;
  created: number;
  lastPlayed: number | null;
}

export const DEFAULT_INSTANCE: Omit<InstanceConfig, 'schemaVersion' | 'id' | 'name' | 'minecraftVersion' | 'created'> = {
  loader: 'vanilla',
  javaPath: null,
  minMemoryMb: 512,
  maxMemoryMb: 2048,
  jvmArguments: [],
  gameArguments: [],
  windowWidth: 854,
  windowHeight: 480
};

export interface InstanceDirs {
  root: string;        // instances/<id>/
  game: string;        // instances/<id>/minecraft/
  mods: string;        // instances/<id>/minecraft/mods/
  config: string;       // instances/<id>/minecraft/config/
}

export function instanceDirs(instancesRoot: string, id: string): InstanceDirs {
  const root = safeJoin(instancesRoot, id);
  const game = path.join(root, 'minecraft');
  return {
    root,
    game,
    mods: path.join(game, 'mods'),
    config: path.join(game, 'config')
  };
}

export function loadInstance(instancesRoot: string, id: string): InstanceConfig {
  const file = safeJoin(instancesRoot, id, 'instance.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as InstanceConfig;
  if (raw.schemaVersion !== 1) throw new Error(`Unsupported instance schema: ${String(raw.schemaVersion)}`);
  return raw;
}

export function saveInstance(instancesRoot: string, cfg: InstanceConfig): void {
  const dirs = instanceDirs(instancesRoot, cfg.id);
  fs.mkdirSync(dirs.game, { recursive: true });
  fs.mkdirSync(dirs.mods, { recursive: true });
  fs.mkdirSync(dirs.config, { recursive: true });
  writeFileAtomic(path.join(dirs.root, 'instance.json'), JSON.stringify(cfg, null, 2));
}

export function createInstance(instancesRoot: string, opts: { id: string; name: string; minecraftVersion: string; loader?: LoaderKind }): InstanceConfig {
  const cfg: InstanceConfig = {
    schemaVersion: 1,
    id: opts.id,
    name: opts.name,
    minecraftVersion: opts.minecraftVersion,
    loader: opts.loader ?? 'vanilla',
    javaPath: DEFAULT_INSTANCE.javaPath,
    minMemoryMb: DEFAULT_INSTANCE.minMemoryMb,
    maxMemoryMb: DEFAULT_INSTANCE.maxMemoryMb,
    jvmArguments: [...DEFAULT_INSTANCE.jvmArguments],
    gameArguments: [...DEFAULT_INSTANCE.gameArguments],
    windowWidth: DEFAULT_INSTANCE.windowWidth,
    windowHeight: DEFAULT_INSTANCE.windowHeight,
    created: Date.now(),
    lastPlayed: null
  };
  saveInstance(instancesRoot, cfg);
  return cfg;
}

export function listInstances(instancesRoot: string): InstanceConfig[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(instancesRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: InstanceConfig[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      out.push(loadInstance(instancesRoot, entry.name));
    } catch {
      // unreadable instance: skip, never crash the launcher
    }
  }
  out.sort((a, b) => (b.lastPlayed ?? b.created) - (a.lastPlayed ?? a.created));
  return out;
}

export function deleteInstance(instancesRoot: string, id: string): void {
  const dirs = instanceDirs(instancesRoot, id);
  fs.rmSync(dirs.root, { recursive: true, force: true });
}
