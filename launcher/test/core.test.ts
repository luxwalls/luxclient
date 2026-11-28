// Unit tests for the launcher core — the parts that break launchers if wrong.
import { describe, expect, it } from 'vitest';
import { offlineUuid, listAccounts, addOfflineAccount, removeAccount } from '../src/core/auth/Accounts';
import { ruleAllows, mergeInherited, expandArgs } from '../src/core/minecraft/Downloader';
import { safeJoin } from '../src/core/util/paths';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const thisOs: 'windows' | 'osx' | 'linux' =
  process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';

describe('offlineUuid', () => {
  it('is stable for the same name', () => {
    expect(offlineUuid('LuxWalls')).toBe(offlineUuid('LuxWalls'));
  });
  it('is 32 hex chars, undashed', () => {
    expect(offlineUuid('Notch')).toMatch(/^[0-9a-f]{32}$/);
  });
  it('differs between names', () => {
    expect(offlineUuid('alice')).not.toBe(offlineUuid('bob'));
  });
});

describe('ruleAllows (OS rules, last match wins)', () => {
  it('allows when no rules', () => {
    expect(ruleAllows(undefined)).toBe(true);
    expect(ruleAllows([])).toBe(true);
  });
  it('last match wins', () => {
    expect(
      ruleAllows([
        { action: 'allow' },
        { action: 'disallow', os: { name: thisOs } }
      ])
    ).toBe(false);
    expect(
      ruleAllows([
        { action: 'disallow' },
        { action: 'allow', os: { name: thisOs } }
      ])
    ).toBe(true);
  });
  it('other-OS disallow does not grant us (no positive allow)', () => {
    const other = thisOs === 'windows' ? 'linux' : 'windows';
    expect(ruleAllows([{ action: 'disallow', os: { name: other } }])).toBe(false);
  });
});

describe('mergeInherited (inheritsFrom chain)', () => {
  const parent = {
    id: '1.21',
    mainClass: 'net.minecraft.client.main.Main',
    libraries: [{ name: 'parent-lib' }],
    minecraftArguments: '--parentOnly',
    assetIndex: { id: '5', url: 'u', sha1: 's', size: 1, totalSize: 2 }
  } as never;
  const child = {
    id: 'fabric-1.21',
    inheritsFrom: '1.21',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    libraries: [{ name: 'fabric-loader' }]
  } as never;

  it('child wins on mainClass', () => {
    expect(mergeInherited(child, parent).mainClass).toBe('net.fabricmc.loader.impl.launch.knot.KnotClient');
  });
  it('libraries concatenate', () => {
    const merged = mergeInherited(child, parent);
    expect(merged.libraries?.length).toBe(2);
  });
  it('inherits parent assetIndex and clears inheritsFrom', () => {
    const merged = mergeInherited(child, parent);
    expect(merged.assetIndex?.id).toBe('5');
    expect(merged.inheritsFrom).toBeUndefined();
  });
});

describe('expandArgs (modern + legacy)', () => {
  it('substitutes placeholders in modern arguments', () => {
    const out = expandArgs([{ value: '--username ${auth_player_name}' }], undefined, { auth_player_name: 'Lux' });
    expect(out).toEqual(['--username Lux']);
  });
  it('expands legacy minecraftArguments strings', () => {
    const out = expandArgs(undefined, '--username ${auth_player_name} --gameDir ${game_directory}', {
      auth_player_name: 'Lux', game_directory: 'C:/games'
    });
    expect(out).toEqual(['--username', 'Lux', '--gameDir', 'C:/games']);
  });
  it('skips disallowed rules', () => {
    const other = thisOs === 'windows' ? 'osx' : 'windows';
    const out = expandArgs(
      [
        { value: 'keep-me' },
        { value: 'drop-me', rules: [{ action: 'allow', os: { name: other } }] }
      ],
      undefined, {}
    );
    expect(out).toEqual(['keep-me']);
  });
});

describe('safeJoin (path traversal)', () => {
  it('joins normally', () => {
    const joined = safeJoin(path.join(os.tmpdir(), 'base'), 'sub', 'file.txt');
    expect(joined.startsWith(path.join(os.tmpdir(), 'base'))).toBe(true);
  });
  it('rejects traversal', () => {
    expect(() => safeJoin(path.join(os.tmpdir(), 'base'), '..', 'escape')).toThrow();
  });
});

describe('account store', () => {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lux-test-')), 'accounts.json');

  it('adds, dedupes and removes offline accounts', () => {
    let store = listAccounts(tmp);
    expect(store.profiles).toHaveLength(0);
    store = addOfflineAccount(tmp, store, 'LuxPlayer');
    store = addOfflineAccount(tmp, store, 'LuxPlayer'); // dedupe
    expect(store.profiles).toHaveLength(1);
    expect(store.profiles[0]?.username).toBe('LuxPlayer');
    store = removeAccount(tmp, store, store.profiles[0]!.id);
    expect(store.profiles).toHaveLength(0);
  });

  it('validates usernames', () => {
    expect(() => addOfflineAccount(tmp, listAccounts(tmp), 'no')).toThrow();
    expect(() => addOfflineAccount(tmp, listAccounts(tmp), 'bad name!')).toThrow();
  });
});
