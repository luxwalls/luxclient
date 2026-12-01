// Lux Client — renderer app (plain TS, no framework).
// The Mods page is powered live by the Lux Mods website (luxwalls.github.io/luxmods).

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

// ---------- home: activity feed ----------
function activity(line: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  const el = $('#activity');
  if (el.textContent === 'Waiting for something to happen…') el.textContent = '';
  const div = document.createElement('div');
  div.className = `line ${level}`;
  div.textContent = line;
  el.appendChild(div);
  el.scrollTop = el.scrollHeight;
}

// ---------- instances ----------
async function refreshInstances(): Promise<void> {
  const list = await call<InstanceSummary[]>('instances.list');
  const host = $('#instance-list');
  host.textContent = '';
  for (const inst of list) {
    const card = document.createElement('div');
    card.className = 'card';
    const left = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = inst.name;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${inst.minecraftVersion} · ${inst.loader}${inst.lastPlayed ? ' · played ' + new Date(inst.lastPlayed).toLocaleDateString() : ''}`;
    left.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const play = document.createElement('button');
    play.className = 'primary';
    play.textContent = 'Play';
    play.addEventListener('click', () => void launch(inst.id, inst.name));
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      await call('instances.delete', { id: inst.id });
      await refreshInstances();
    });
    actions.append(play, del);
    card.append(left, actions);
    host.appendChild(card);
  }
}

async function launch(id: string, name: string): Promise<void> {
  activity(`Starting "${name}" — downloading files (first run can take a while)…`);
  try {
    const res = await call<{ launched: boolean; pid: number | null }>('instance.launch', { id });
    activity(`Minecraft started (pid ${String(res.pid)}).`);
  } catch (err) {
    activity(err instanceof Error ? err.message : String(err), 'error');
  }
}

$('#btn-new-instance').addEventListener('click', () => {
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
      await call('instances.create', { id, name: nameInput.value.trim(), minecraftVersion: versionSel.value, loader: 'vanilla' });
      dlg.close();
      await refreshInstances();
    } catch (err) {
      activity(err instanceof Error ? err.message : String(err), 'error');
    }
  });
});

// ---------- versions dropdown ----------
async function loadVersions(): Promise<void> {
  const versions = await call<VersionSummary[]>('versions.list');
  const sel = $('#sel-version');
  for (const v of versions.filter(v => v.type === 'release').slice(0, 60)) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = v.id;
    sel.appendChild(opt);
  }
}

// ---------- mods catalog (Lux Mods website) ----------
let allMods: CatalogEntry[] = [];
let activeCategory = 'all';
let catalogLoaded = false;

async function refreshCatalog(): Promise<void> {
  if (!catalogLoaded) {
    try {
      allMods = await call<CatalogEntry[]>('catalog.list');
      catalogLoaded = true;
    } catch (err) {
      $('#catalog-grid').textContent = '';
      const note = document.createElement('p');
      note.className = 'hint';
      note.textContent = 'Could not reach the Lux Mods library. Check your internet connection.';
      $('#catalog-grid').appendChild(note);
      return;
    }
  }
  renderChips();
  renderMods();
}

function renderChips(): void {
  const host = $('#catalog-chips');
  host.textContent = '';
  const cats = ['all', ...[...new Set(allMods.map(m => m.category))].sort()];
  for (const cat of cats) {
    const chip = document.createElement('button');
    chip.className = 'chip' + (cat === activeCategory ? ' active' : '');
    chip.textContent = cat === 'all' ? `All (${String(allMods.length)})` : `${cat} (${String(allMods.filter(m => m.category === cat).length)})`;
    chip.addEventListener('click', () => {
      activeCategory = cat;
      renderChips();
      renderMods();
    });
    host.appendChild(chip);
  }
}

function renderMods(): void {
  const query = ($('#mod-search') as HTMLInputElement).value.trim().toLowerCase();
  const host = $('#catalog-grid');
  host.textContent = '';
  const filtered = allMods
    .filter(m => activeCategory === 'all' || m.category === activeCategory)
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
  const meta = document.createElement('div');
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
      const instances = await call<InstanceSummary[]>('instances.list');
      if (instances.length === 0) {
        activity('Create an instance first (Instances page), then install mods into it.', 'warn');
        return;
      }
      const target = instances[0]; // Phase 2 later adds an instance picker; first instance for now.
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
    const left = document.createElement('div');
    left.textContent = acc.username;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = acc.type;
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = 'Remove';
    del.addEventListener('click', async () => {
      await call('auth.remove', { id: acc.id });
      await refreshAccounts();
    });
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(meta, del);
    card.append(left, actions);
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
  if (msg.channel === 'instance.log' && msg.payload.line) {
    activity(msg.payload.line.message, msg.payload.line.level);
  } else if (msg.channel === 'instance.exit') {
    activity(`Game exited (code ${String(msg.payload.code)}).`, msg.payload.code === 0 ? 'info' : 'warn');
  }
});

// ---------- boot ----------
void (async () => {
  try {
    await Promise.all([refreshInstances(), loadVersions(), refreshAccounts()]);
  } catch (err) {
    activity(err instanceof Error ? err.message : String(err), 'error');
  }
})();
