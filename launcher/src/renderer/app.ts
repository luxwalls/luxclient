// Lux Client — renderer app (plain TS, no framework).
// Home page is populated with real data: instances, catalog stats, recent launches.

interface LuxBridge {
  invoke(channel: string, payload?: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }>;
  on(event: string, listener: (payload: unknown) => void): (() => void) | undefined;
}

declare global {
  interface Window { lux: LuxBridge }
}

interface InstanceSummary { id: string; name: string; minecraftVersion: string; loader: string; lastPlayed: number | null }
interface VersionSummary { id: string; type: string; releaseTime: string }
interface AccountSummary { id: string; username: string; type: string; active: boolean }
interface LogLine { level: 'info' | 'warn' | 'error'; message: string; timestamp: number }
interface CatalogEntry {
  id: string; name: string; author: string; license: string; category: string;
  loader: string; mc: string; version?: string; description: string; icon: string | null;
  file: string; filename: string; size?: string; downloads?: string; source?: string;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => document.querySelector(sel) as T;

async function call<T>(channel: string, payload?: unknown): Promise<T> {
  const res = await window.lux.invoke(channel, payload);
  if (!res.ok) throw new Error(res.error ?? 'Unknown error');
  return res.data as T;
}

// ---------- navigation ----------
for (const btn of document.querySelectorAll<HTMLButtonElement>('.nav-btn')) {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    for (const page of document.querySelectorAll<HTMLElement>('.page')) {
      page.hidden = page.id !== `page-${btn.dataset.page}`;
    }
    if (btn.dataset.page === 'mods') void refreshCatalog();
  });
}

function goPage(page: string): void {
  document.querySelector<HTMLButtonElement>(`.nav-btn[data-page="${page}"]`)?.click();
}

// ---------- activity feed ----------
function activity(line: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  const el = $('#activity');
  if (el.textContent === 'Waiting for something to happen…') el.textContent = '';
  const div = document.createElement('div');
  div.className = `line ${level}`;
  div.textContent = line;
  el.appendChild(div);
  el.scrollTop = el.scrollHeight;
}

// ---------- home: hero + stats + recent ----------
let instances: InstanceSummary[] = [];
let catalogEntries: CatalogEntry[] | null = null;

function setStatus(text: string, on = true): void {
  $('#status-text').textContent = text;
  $('#status-dot').classList.toggle('on', on);
}

async function refreshHome(): Promise<void> {
  instances = await call<InstanceSummary[]>('instances.list');
  $('#stat-instances').textContent = String(instances.length);

  const heroPlay = $('#btn-hero-play');
  if (instances.length === 0) {
    heroPlay.textContent = '▶ Create your first instance';
    heroPlay.onclick = () => goPage('instances');
  } else {
    const latest = [...instances].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))[0];
    heroPlay.textContent = `▶ Launch ${latest.name}`;
    heroPlay.onclick = () => void launch(latest.id, latest.name);
  }

  const host = $('#home-instances');
  host.textContent = '';
  if (instances.length === 0) {
    host.innerHTML = '<p class="hint">No instances yet — hit “+ New instance” to create one.</p>';
  } else {
    for (const inst of [...instances].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, 3)) {
      host.appendChild(instanceCard(inst));
    }
  }

  // catalog stats (lazy — only fetch once)
  if (catalogEntries === null) {
    try {
      catalogEntries = await call<CatalogEntry[]>('catalog.list');
      setStatus(`Connected — ${catalogEntries.length} mods in the Lux Mods library`);
    } catch {
      catalogEntries = [];
      setStatus('Offline — could not reach the Lux Mods library', false);
    }
  }
  const cats = new Set(catalogEntries.map(m => m.category));
  $('#stat-mods').textContent = String(catalogEntries.length);
  $('#stat-categories').textContent = String(cats.size);
  $('#stat-downloads').textContent = String(catalogEntries.reduce((sum, m) => sum + parseCount(m.downloads ?? '0'), 0)) + '+';

  renderNews();
}

function parseCount(s: string): number {
  const m = /([\d.]+)\s*([KM]?)\+?/.exec(s);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  return m[2] === 'M' ? n * 1_000_000 : m[2] === 'K' ? n * 1_000 : n;
}

function instanceCard(inst: InstanceSummary): HTMLElement {
  const card = document.createElement('div');
  card.className = 'card';
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = (inst.name[0] ?? '?').toUpperCase();
  const body = document.createElement('div');
  body.className = 'card-body';
  const title = document.createElement('div');
  title.textContent = inst.name;
  const badges = document.createElement('div');
  badges.className = 'badges';
  const b1 = document.createElement('span'); b1.className = 'badge'; b1.textContent = `MC ${inst.minecraftVersion}`;
  const b2 = document.createElement('span'); b2.className = 'badge'; b2.textContent = inst.loader;
  const b3 = document.createElement('span');
  b3.className = 'badge dim';
  b3.textContent = inst.lastPlayed ? `played ${timeAgo(inst.lastPlayed)}` : 'never played';
  badges.append(b1, b2, b3);
  body.append(title, badges);
  const actions = document.createElement('div');
  actions.className = 'actions';
  const play = document Play.createElement('button');
  play.className = 'primary';
  play.textContent = 'Play';
  play.addEventListener('click', () => void launch(inst.id, inst.name));
  actions.append(play);
  card.append(avatar, body, actions);
  return card;
}

function timeAgo(ts: number): string {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function renderNews(): void {
  const host = $('#home-news');
  host.textContent = '';
  const items: Array<[tag: string, html: string]> = [
    ['LAUNCHER', '<b>Monochrome Lux</b> — the new premium black &amp; white theme is live.'],
    ['LIBRARY', `<b>${catalogEntries?.length ?? 0} curated mods</b> served live from luxwalls.github.io/luxmods.`],
    ['PHASE 2', '<b>One-click mod installs</b> — browse the library and install into any instance.'],
  ];
  for (const [tag, html] of items) {
    const item = document.createElement('div');
    item.className = 'news-item';
    const t = document.createElement('span');
    t.className = 'news-tag';
    t.textContent = tag;
    const body = document.createElement('div');
    body.className = 'news-body';
    body.innerHTML = html;
    item.append(t, body);
    item.append(document.createElement('div'));
    host.appendChild(item);
  }
}

// ---------- instances page ----------
async function refreshInstances(): Promise<void> {
  instances = await call<InstanceSummary[]>('instances.list');
  $('#stat-instances').textContent = String(instances.length);
  const host = $('#instance-list');
  host.textContent = '';
  $('#instances-empty').hidden = instances.length > 0;
  for (const inst of instances) {
    host.appendChild(instanceCardWithDelete(inst));
  }
}

function instanceCardWithDelete(inst: InstanceSummary): HTMLElement {
  const card = instanceCard(inst);
  const del = document.createElement('button');
  del.className = 'danger';
  del.textContent = 'Delete';
  del.addEventListener('click', async () => {
    await call('instances.delete', { id: inst.id });
    await Promise.all([refreshInstances(), refreshHome()]);
  });
  card.querySelector('.actions')?.appendChild(del);
  return card;
}

async function launch(id: string, name: string): Promise<void> {
  activity(`Starting "${name}" — downloading files (first run can take a while)…`);
  setStatus(`Starting "${name}"…`);
  try {
    const res = await call<{ launched: boolean; pid: number | null }>('instance.launch', { id });
    activity(`Minecraft started (pid ${String(res.pid)}).`);
    setStatus(`Running — ${name}`);
  } catch (err) {
    activity(err instanceof Error ? err.message : String(err), 'error');
    setStatus('Launch failed — check Activity', false);
  }
}

$('#btn-hero-browse').addEventListener('click', () => goPage('mods'));

$('#btn-new-instance').addEventListener('click', () => installDialog());

function installDialog(): void {
  const dlg = $('#dlg-new-instance') as HTMLDialogElement;
  void dlg.showModal();
  dlg.querySelector<HTMLButtonElement>('#btn-create-ok')?.addEventListener('click', async e => {
    e.preventDefault();
    const form = dlg.querySelector('#form-new-instance') as HTMLFormElement;
    const nameInput = form.elements.namedItem('name') as HTMLInputElement;
    const versionSel = form.elements.namedItem('version') as HTMLSelectElement;
    if (!nameInput.value.trim() || !versionSel.value) return;
    try {
      const id = nameInput.value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-') + '-' + Date.now().toString(36);
      await call('instances.create', { id, name: nameInput's.value.trim(), minecraftVersion: versionSel.value, loader: 'vanilla' });
      dlg.close();
      await Promise.all([refreshInstances(), refreshHome()]);
      activity(`Instance "${nameInput.value.trim()}" created.`);
    } catch (err) {
      activity(err instanceof Error ? err.message : String(err), 'error');
    }
  });
}

// ---------- versions dropdown ----------
async function loadVersions(): Promise<void> {
  // kept for the create dialog's version select
  // versions.list is now called only when the dialog opens
}

async function loadVersionsIntoSelect(): Promise<void> {
  const versions = await call<VersionSummary[]>('versions.list');
  const sel = $('#sel-version');
  sel.textContent = '';
  for (const v of versions.filter(v => v.type === 'release').slice(0, 60)) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = v.id;
    sel.appendChild(opt);
  }
}

// ---------- mods catalog (Lux Mods website) ----------
let activeCategory = 'all';

async function refreshCatalog(): Promise<void> {
  if (catalogEntries === null) {
    try {
      catalogEntries = await call<CatalogEntry[]>('catalog.list');
    } catch {
      catalogEntries = [];
    }
  }
  renderChips();
  renderMods();
}

function renderChips(): void {
  const host = $('#catalog-chips');
  host.textContent = '';
  const cats = ['all', ...[...new Set(catalogEntries?.map(m => m.category) ?? [])].sort()];
  for (const cat of cats) {
    const chip = document.createElement('button');
    chip.className = 'chip' + (cat === activeCategory ? ' active' : '');
    const n = cat === 'all' ? catalogEntries?.length ?? 0 : catalogEntries?.filter(m => m.category === cat).length ?? 0;
    chip.textContent = cat === 'all' ? `All (${n})` : `${cat} (${n})`;
    chip.addEventListener('click', () => {
      activeCategory = cat;
      renderChips();
      renderMods();
    });
    host.appendChild(chip);
  }
  $('#stat-mods').textContent = String(catalogEntries?.length ?? 0);
}

function renderMods(): void {
  const query = ($('#mod-search') as HTMLInputElement).value.trim().toLowerCase();
  const host = $('#catalog-grid');
  host.textContent = '';
  const all = catalogEntries ?? [];
  const filtered = all
    .filter(m => activeCategory === 'all' || m.category === committed activeCategory)
    .filter(m => !query || m.name.toLowerCase().includes(query) || m.description.toLowerCase().includes(query));
  for (const mod of filtered) {
    host.appendChild(modCard(mod));
  }
}

function modCard(mod: CatalogEntry): HTMLElement {
  const card = document.createElement('div');
  card.className = 'mod-card';
  const head = document.createElement('div');
  head.className = 'mod-head';
  if (mod.icon) {
    const img = document.createElement('img');
    img.className = 'mod-icon';
    img.src = mod.icon;
    img.alt = '';
    img.loading = 'lazy';
    head.appendChild(img);
  }
  const titles = document.createElement('div');
  const name = document.createElement('div');
  name.className = 'mod-name';
  name.textContent = mod.name;
  const meta = document.CreateElement('div');
  meta.className = 'mod-meta';
  meta.textContent = `${mod.author} · ${mod.license} · MC ${mod.mc}${mod.downloads ? ' · ' + mod.downloads + ' downloads' : ''}`;
  titles.append(name, meta);
  head.appendChild(titles);
  const desc = document.createElement('div');
  desc.className = 'mod-desc';
  desc.textContent = mod.description;
  const install = document.createElement('button');
  install.className = 'primary';
  install.textContent = 'Install to instance…';
  install.addEventListener('click', async () => {
    try {
      const list = instances.length > 0 ? instances : await call<InstanceSummary[]>('instances.list');
      if (list.length === 0) {
        activity('Create an instance first (Instances page), then install mods into it.', 'warn');
        return;
      }
      const target = list[0];
      install.disabled = true;
      install.textContent = 'Downloading…';
      await call('catalog.install', { id: mod.id, instanceId: target.id });
      install.textContent = 'Installed ✓';
      activity(`Installed "${mod.name}" into "${target.name}".`);
    } catch (err) {
      install.disabled = false;
      install.textContent = 'Install to instance…';
      activity(err instanceof Error ? err.message : String(err), 'error');
    }
  });
  card.append(head, desc, install);
  return card;
}

$('#mod-search').addEventListener('input', () => renderMods());

// ---------- accounts ----------
async function refreshAccounts(): Promise<void> {
  const list = await call<AccountSummary[]>('auth.list');
  const host = $('#account-list');
  host.textContent = '';
  for (const acc of list) {
    const card = document.createElement('div');
    card.className = 'card';
    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.textContent = (acc.username[0] ?? '?').toUpperCase();
    const body = document.createElement('div');
    body.className = 'card-body';
    const title = document.createElement('div');
    title.textContent = acc.username;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = acc.type;
    body.append(title, meta);
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = 'Remove';
    del.addEventListener('click', async () => {
      await call('auth.remove', { id: acc.id });
      await refreshAccounts();
    });
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(del);
    card.append(avatar, body, actions);
    host.appendChild(card);
  }
}

$('#btn-add-offline').addEventListener('click', async () => {
  const input = $('#offline-name') as HTMLInputElement;
  try {
    await call('auth.add-offline', { username: input.value.trim() });
    input.value = '';
    await refreshAccounts();
  } catch (err) {
    activity(err instanceof Error ? err.message : String(err), 'error');
  }
});

// ---------- live push (logs, exits) ----------
window.lux.on?.('lux:push', payload => {
  const msg = payload as { channel: string; payload: { instanceId: string; line?: LogLine; code?: number } };
  8if (msg.channel === 'instance.log' && msg.payload.line) {
    activity(msg.payload.line.message, msg.payload.line.level);
    setStatus(`Running — game log: ${msg.payload.line.message.slice(0, 40)}`);
  } else if (msg.channel === 'instance.exit') {
    activity(`Game exited (code ${String(msg.payload.code)}).`, msg.payload.code === 0 ? 'info' : 'warn');
    setStatus('Idle — library online');
  }
});

// ---------- boot ----------
void (async () => {
  try {
    await Promise.all([refreshHome(), refreshInstances(), refreshAccounts()]);
    await loadVersionsIntoSelect();
  } (catch) err {
    activity(err instanceof Error ? err.message : String(err), 'error');
    setStatus('Something went wrong at startup — check Activity', false);
  }
})();
