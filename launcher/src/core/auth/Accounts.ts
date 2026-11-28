// Lux Client — account store + offline profile generation.
import * as crypto from 'crypto';
import * as fs from 'fs';
import { writeFileAtomic } from '../util/paths';

export type AccountType = 'microsoft' | 'offline';

export interface AccountProfile {
  id: string;
  username: string;
  type: AccountType;
  uuid: string;                // undashed, like Mojang
  accessToken?: string;
  createdAt: number;
}

export interface AccountStore {
  schemaVersion: 1;
  profiles: AccountProfile[];
}

/** Offline UUID: nameUUIDFromBytes("OfflinePlayer:" + name) — MD5, version 3. */
export function offlineUuid(name: string): string {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${name}`, 'utf8').digest();
  hash[6] = (hash[6]! & 0x0f) | 0x30;   // version 3
  hash[8] = (hash[8]! & 0x3f) | 0x80;   // IETF variant
  return [...hash].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function listAccounts(file: string): AccountStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as AccountStore;
    if (parsed.schemaVersion === 1 && Array.isArray(parsed.profiles)) return parsed;
  } catch {
    // unreadable or missing -> defaults; never crash the launcher
  }
  return { schemaVersion: 1, profiles: [] };
}

export function addOfflineAccount(file: string, store: AccountStore, username: string): AccountStore {
  if (username.length < 3 || username.length > 16 || !/^[A-Za-z0-9_]+$/.test(username)) {
    throw new Error('Username must be 3-16 characters (letters, numbers, underscore).');
  }
  const existing = store.profiles.find(p => p.username === username && p.type === 'offline');
  if (existing) return store;
  const profile: AccountProfile = {
    id: crypto.randomUUID(),   // internal store id (v4); the game uuid stays v3
    username,
    type: 'offline',
    uuid: offlineUuid(username),
    createdAt: Date.now()
  };
  return addAccount(file, store, profile);
}

/** Add any profile (used by the Microsoft flow). Replaces by uuid (re-login). */
export function addAccount(file: string, store: AccountStore, profile: AccountProfile): AccountStore {
  const next = {
    schemaVersion: 1 as const,
    profiles: [...store.profiles.filter(p => p.uuid !== profile.uuid), profile]
  };
  writeFileAtomic(file, JSON.stringify(next, null, 2));
  return next;
}

export function removeAccount(file: string, store: AccountStore, id: string): AccountStore {
  const next = {
    schemaVersion: 1 as const,
    profiles: store.profiles.filter(p => p.id !== id)
  };
  writeFileAtomic(file, JSON.stringify(next, null, 2));
  return next;
}
