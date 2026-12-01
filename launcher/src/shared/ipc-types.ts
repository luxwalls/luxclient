// Lux Client — shared IPC contract (used by both main and renderer).
// The channel list is the whitelist: main only binds what is declared here.

export const LUX_IPC = [
  'instances.list',
  'instances.create',
  'instances.delete',
  'instances.update',
  'versions.list',
  'java.list',
  'auth.add-offline',
  'auth.add-microsoft',
  'auth.list',
  'auth.remove',
  'instance.launch',
  'instance.stop',
  'instance.logs',
  'catalog.list',
  'catalog.install'
] as const;

export type IpcChannel = (typeof LUX_IPC)[number];

export interface IpcRequest {
  channel: IpcChannel;
  payload?: unknown;
}

export interface IpcResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface InstanceSummary {
  id: string;
  name: string;
  minecraftVersion: string;
  loader: 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge';
  lastPlayed: number | null;
}

export interface VersionSummary {
  id: string;
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha';
  releaseTime: string;
}

export interface AccountSummary {
  id: string;
  username: string;
  type: 'microsoft' | 'offline';
  active: boolean;
}

export interface LogLine {
  level: 'info' | 'warn' | 'error';
  message: string;
  timestamp: number;
}

/** One mod in the Lux Mods catalog, as served by luxwalls.github.io/luxmods. */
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
