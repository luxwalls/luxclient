// Lux Client — Microsoft (Xbox Live + XSTS + Minecraft services) auth, OAuth 2.0 + PKCE.
// Opens Microsoft's own login window; the launcher never sees the password.
// REQUIRES an Azure app client ID approved by Mojang (README -> Accounts).
// Until one is configured, callers get a clear error and offline accounts remain usable.

import * as crypto from 'crypto';
import type { AccountStore, AccountProfile } from './Accounts';

const AUTHORIZE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize';
const TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
const XBL_URL = 'https://user.auth.xboxlive.com/user/authenticate';
const XSTS_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
const MC_SERVICES_URL = 'https://api.minecraftservices.com';
const REDIRECT_URL = 'https://login.microsoftonline.com/common/oauth2/nativeclient';

export interface MsAuthResult {
  profile: AccountProfile;
}

interface AppConfig {
  microsoftClientId?: string;
}

/** Read the client ID from app-config.json next to the running app. */
export function microsoftClientId(): string {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const { app } = require('electron') as typeof import('electron');
  try {
    const file = path.join(app.getAppPath(), 'app-config.json');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as AppConfig;
    return parsed.microsoftClientId ?? '';
  } catch {
    return '';
  }
}

/** Full flow: authorize (PKCE) -> token -> XBL -> XSTS -> MC profile.
 *  Wired but inactive until a client ID is configured; throws a precise error otherwise. */
export async function microsoftAuthFlow(): Promise<MsAuthResult> {
  const clientId = microsoftClientId();
  if (!clientId) {
    throw new Error(
      'Microsoft sign-in needs an Azure client ID (see README, Accounts section). ' +
      'Offline accounts work without one.'
    );
  }

  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64Url(crypto.randomBytes(16));

  const authorizeUrl =
    `${AUTHORIZE_URL}?client_id=${encodeURIComponent(clientId)}` +
    `&response_type=code&redirect_uri=${encodeURIComponent(REDIRECT_URL)}` +
    `&scope=${encodeURIComponent('XboxLive.signin offline_access')}` +
    `&code_challenge=${codeChallenge}&code_challenge_method=S256&state=${state}` +
    `&prompt=select_account`;

  const authCode = await openLoginWindow(authorizeUrl, state);
  const token = await exchangeCodeForToken(clientId, authCode, codeVerifier);
  const xbl = await authenticateXbl(token.access_token);
  const xsts = await authenticateXsts(xbl.Token, xbl.DisplayClaims.xui[0]?.uhs ?? '');
  const mcProfile = await fetchMinecraftProfile(xsts.Token);

  return {
    profile: {
      id: crypto.randomUUID(),
      username: mcProfile.name,
      type: 'microsoft',
      uuid: mcProfile.id.replace(/-/g, ''),
      accessToken: mcProfile.access_token,
      createdAt: Date.now()
    }
  };
}

// ---------- steps ----------

async function openLoginWindow(url: string, state: string): Promise<string> {
  const { BrowserWindow } = require('electron') as typeof import('electron');
  const win = new BrowserWindow({
    width: 480, height: 680, show: true, modal: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  void win.loadURL(url);
  return await new Promise<string>((resolve, reject) => {
    win.webContents.on('did-navigate', (_e, href) => {
      if (href.startsWith(REDIRECT_URL)) {
        const params = new URL(href).searchParams;
        const code = params.get('code');
        if (params.get('state') === state && code) {
          win.close();
          resolve(code);
        } else if (params.get('error')) {
          win.close();
          reject(new Error(`Microsoft sign-in failed: ${String(params.get('error_description') ?? params.get('error'))}`));
        }
      }
    });
    win.on('closed', () => reject(new Error('Sign-in window closed before finishing.')));
  });
}

interface TokenResponse { access_token: string; refresh_token?: string }

async function exchangeCodeForToken(clientId: string, code: string, verifier: string): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URL,
      code_verifier: verifier
    })
  });
  if (!res.ok) throw new Error('Token exchange failed');
  return await res.json() as TokenResponse;
}

interface XblResponse { Token: string; DisplayClaims: { xui: Array<{ uhs: string }> } }

async function authenticateXbl(accessToken: string): Promise<XblResponse> {
  const res = await fetch(XBL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: { AuthMethod: 'RPS', Device: 'LuxClient', RpsTicket: `d=${accessToken}` },
      RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT'
    })
  });
  if (!res.ok) throw new Error('Xbox Live sign-in failed');
  return await res.json() as XblResponse;
}

async function authenticateXsts(xblToken: string, userHash: string): Promise<XblResponse> {
  const res = await fetch(XSTS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: { SandboxId: 'RETAIL', UserTokens: [xblToken] },
      RelyingParty: 'rp://api.minecraftservices.com/', TokenType: 'JWT'
    })
  });
  if (!res.ok) {
    throw new Error(
      res.status === 401 ? 'Xbox Live says this account cannot play Minecraft (no Java Edition ownership or child restrictions).'
                          : 'XSTS authorization failed'
    );
  }
  return await res.json() as XblResponse;
}

interface McProfileResponse { id: string; name: string; access_token: string }

async function fetchMinecraftProfile(xstsToken: string): Promise<McProfileResponse> {
  // 1. login with XBOX_XSTS token
  const loginRes = await fetch(`${MC_SERVICES_URL}/authentication/login_with_xbox`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ identityToken: `XBL3.0 x=${''};${xstsToken}` })
  });
  if (!loginRes.ok) throw new Error('Minecraft services login failed');
  const login = await loginRes.json() as McProfileResponse;
  // 2. profile (confirms Java Edition ownership)
  const profileRes = await fetch(`${MC_SERVICES_URL}/minecraft/profile`, {
    headers: { Authorization: `Bearer ${login.access_token}` }
  });
  if (profileRes.status === 404) throw new Error('This Microsoft account does not own Minecraft: Java Edition.');
  if (!profileRes.ok) throw new Error('Fetching Minecraft profile failed');
  const profile = await profileRes.json() as { id: string; name: string };
  return { id: profile.id, name: profile.name, access_token: login.access_token };
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
