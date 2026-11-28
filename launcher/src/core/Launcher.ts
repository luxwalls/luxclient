// Lux Client — top-level orchestrator: owns paths, settings, accounts,
// version manifest, Java detection and running game processes.
// Every IPC request from the renderer routes through handle().
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { resolvePaths, readJsonIfExists, writeFileAtomic, type LauncherPaths } from './util/paths';
import { listInstances, createInstance, loadInstance, saveInstance, deleteInstance, instanceDirs } from './instance/Instance';
import type { InstanceConfig } from './instance/Instance';
import { fetchVersionManifest, type VersionSummary2 } from './minecraft/VersionManifest';
import { ensureMinecraftFiles, computeClasspath, buildLaunchArguments } from './minecraft/Downloader';
import { locateJavas, pickJavaForVersion } from './java/JavaLocator';
import { listAccounts, addOfflineAccount, removeAccount, type AccountStore } from './auth/Accounts';
import { microsoftAuthFlow } from './auth/Microsoft';
import { GameProcess } from './process/GameProcess';
import { launchLog } from './logging/Log';
import type { IpcChannel } from '../shared/ipc-types';

interface AppSettings {
  schemaVersion: 1;
  activeAccountId: string | null;
}

const DEFAULT_SETTINGS: AppSettings = { schemaVersion: 1, activeAccountId: null };

export class Launcher {
  private readonly paths: LauncherPaths;
  private settings: AppSettings;
  private accounts: AccountStore;
  private readonly processes = new Map<string, GameProcess>();
  private manifest: VersionSummary2[] | null = null;

  constructor(overrideHome?: string) {
    this.paths = resolvePaths(overrideHome);
    this.settings = (readJsonIfExists(this.paths.settings) as AppSettings | undefined) ?? { ...DEFAULT_SETTINGS };
    this.accounts = listAccounts(this.paths.accounts);
  }

  initialize(): void {
    launchLog(this.paths.logs, 'Launcher initialized', { root: this.paths.root });
  }

  private saveSettings(): void {
    writeFileAtomic(this.paths.settings, JSON.stringify(this.settings, null, 2));
  }

  /** Typed router: the only entry point from the renderer. */
  async handle(channel: IpcChannel, req: unknown): Promise<unknown> {
    const p = (req ?? {}) as Record<string, unknown>;
    switch (channel) {
      case 'instances.list':
        return listInstances(this.paths.instances).map(toSummary);
      case 'instances.create': {
        const cfg = createInstance(this.paths.instances, {
          id: requireString(p, 'id'),
          name: requireString(p, 'name'),
          minecraftVersion: requireString(p, 'minecraftVersion'),
          loader: optionalLoader(p['loader'])
        });
        return toSummary(cfg);
      }
      case 'instances.delete':
        deleteInstance(this.paths.instances, requireString(p, 'id'));
        return { deleted: true };
      case 'instances.update': {
        const cfg = loadInstance(this.paths.instances, requireString(p, 'id'));
        const patch = (p['patch'] ?? {}) as Partial<InstanceConfig>;
        // id/schemaVersion are immutable
        delete patch.id;
        delete patch.schemaVersion;
        Object.assign(cfg, patch);
        saveInstance(this.paths.instances, cfg);
        return toSummary(cfg);
      }
      case 'versions.list':
        if (!this.manifest) this.manifest = await fetchVersionManifest();
        return this.manifest;
      case 'java.list':
        return locateJavas();
      case 'auth.add-offline':
        this.accounts = addOfflineAccount(this.paths.accounts, this.accounts, requireString(p, 'username'));
        return this.accounts.profiles.map(toAccountSummary);
      case 'auth.add-microsoft': {
        const result = await microsoftAuthFlow();
        this.accounts = result.store;
        this.settings.activeAccountId = result.profile.id;
        this.saveSettings();
        return this.accounts.profiles.map(toAccountSummary);
      }
      case 'auth.list':
        return this.accounts.profiles.map(toAccountSummary);
      case 'auth.remove':
        this.accounts = removeAccount(this.paths.accounts, this.accounts, requireString(p, 'id'));
        return this.accounts.profiles.map(toAccountSummary);
      case 'instance.launch':
        return this.launchGame(requireString(p, 'id'));
      case 'instance.stop':
        this.processes.get(requireString(p, 'id'))?.stop();
        return { stopped: true };
      case 'instance.logs':
        return this.processes.get(requireString(p, 'id'))?.recentLines() ?? [];
    }
  }

  private async launchGame(instanceId: string): Promise<unknown> {
    const cfg = loadInstance(this.paths.instances, instanceId);
    if (this.processes.has(instanceId)) {
      throw new Error('This instance is already running.');
    }
    if (this.manifest === null) {
      this.manifest = await fetchVersionManifest();
    }

    launchLog(this.paths.logs, 'Starting Minecraft', { instance: cfg.id, version: cfg.minecraftVersion });

    // 1. Ensure game files (client jar, libraries, natives, assets) with SHA-1 checks.
    const versionInfo = await ensureMinecraftFiles(this.paths, cfg.minecraftVersion, this.manifest);

    // 2. Java: per-instance override, else best detected runtime.
    const javas = locateJavas();
    const java = cfg.javaPath
      ? { path: cfg.javaPath, version: pickJavaForVersion(javas, cfg.javaPath)?.version ?? 0, vendor: 'custom' }
      : pickJavaForVersion(javas, versionInfo.javaVersionMajor);
    if (!java) {
      throw new Error(
        `No Java ${String(versionInfo.javaVersionMajor)}+ runtime found. Install Java or let the launcher fetch one (Phase 1: install JDK 21+ manually).`
      );
    }

    // 3. Account (offline until an MSA client id is configured).
    const account = this.accounts.profiles.find(a => a.id === this.settings.activeAccountId) ?? this.accounts.profiles[0];
    if (!account) throw new Error('Add an account before launching (Settings > Accounts).');

    // 4. Classpath + full argument list.
    const dirs = instanceDirs(this.paths.instances, cfg.id);
    const classpath = computeClasspath(versionInfo);
    const args = buildLaunchArguments(versionInfo, {
      gameDir: dirs.game,
      classpath,
      javaPath: java.path,
      minMemoryMb: cfg.minMemoryMb,
      maxMemoryMb: cfg.maxMemoryMb,
      jvmArguments: cfg.jvmArguments,
      windowWidth: cfg.windowWidth,
      windowHeight: cfg.windowHeight,
      account: { uuid: account.uuid, username: account.username, accessToken: account.type === 'microsoft' ? account.accessToken ?? '0' : '0' }
    });

    // 5. Spawn + live log capture.
    const proc = new GameProcess(instanceId, args);
    this.processes.set(instanceId, proc);
    cfg.lastPlayed = Date.now();
    saveInstance(this.paths.instances, cfg);

    proc.onLine(line => {
      launchLog(this.paths.logs, line);
      pushToRenderer('instance.log', { instanceId, line });
    });
    proc.onExit(code => {
      this.processes.delete(instanceId);
      pushToRenderer('instance.exit', { instanceId, code });
      launchLog(this.paths.logs, `Game exited (${String(code)})`, { instance: instanceId });
    });

    void proc.start();
    return { launched: true, pid: proc.pid };
  }
}

function requireString(p: Record<string, unknown>, key: string): string {
  const v = p[key];
  if (typeof v !== 'string' || v.length === 0) throw new Error(`Missing field: ${key}`);
  return v;
}

function optionalLoader(v: unknown): InstanceConfig['loader'] | undefined {
  const allowed = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'] as const;
  if (typeof v !== 'string') return undefined;
  return allowed.includes(v as (typeof allowed)[number]) ? (v as InstanceConfig['loader']) : undefined;
}

function toSummary(cfg: InstanceConfig) {
  return {
    id: cfg.id,
    name: cfg.name,
    minecraftVersion: cfg.minecraftVersion,
    loader: cfg.loader,
    lastPlayed: cfg.lastPlayed
  };
}

function toAccountSummary(a: AccountStore['profiles'][number]) {
  return { id: a.id, username: a.username, type: a.type, active: true };
}

// Renderer push hook — set by main.ts bindIpc via module state (kept dead simple).
let pushFn: ((channel: string, payload: unknown) => void) | null = null;
export function setRendererPush(fn: (channel: string, payload: unknown) => void): void {
  pushFn = fn;
}
function pushToRenderer(channel: string, payload: unknown): void {
  pushFn?.(channel, payload);
}
