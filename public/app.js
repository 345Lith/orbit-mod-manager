// Orbit v2.0 — Modern CKAN Frontend

const uiState = {
  view: 'dashboard', // 'dashboard' | 'installed' | 'browse' | 'updates' | 'profiles' | 'modpacks' | 'files' | 'doctor' | 'settings'
  q: '',
  tag: 'all',
  dashTag: 'graphics',
  sort: 'downloads',
  compatible: true,
  showAuto: false,
  layout: 'grid',
  page: 1,
  pages: 1,
  total: 0,
  busy: false,
  queueInstall: new Set(),
  queueRemove: new Set(),
  bulkMode: false,
  bulkSelected: new Set(),
  currentItems: [],
  activeJobId: null,
  activeQueue: [],
  hardware: null,
  openDetailId: null,
  featuredMods: [],
  featuredIdx: 0,
  shelfMods: [],
  profilesCache: [],
  filePath: '',
  modpacksCache: [],
  detectedVisuals: null,
  modpackFilter: 'all',
  modpacksRepo: '345Lith/orbit-mod-manager',
  activeGuideId: 'reaching-orbit',
  guideWebMode: false,
};

const $ = id => document.getElementById(id);

function fmtNum(n) {
  if (!n) return '0';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
}

function fmtBytes(b) {
  if (!b) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let val = b;
  while (val >= 1024 && i < units.length - 1) { val /= 1024; i++; }
  return `${val.toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function fmtSpeed(bps) {
  if (!bps || bps < 1) return '';
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  let i = 0;
  let val = bps;
  while (val >= 1024 && i < units.length - 1) { val /= 1024; i++; }
  return `${val.toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function fmtDuration(sec, exactSubMin = false) {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) {
    return exactSubMin ? `${sec.toFixed(1)}s` : `${s}s`;
  }
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const remS = s % 60;
  if (hrs > 0) {
    return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  }
  return remS > 0 ? `${mins}m ${remS}s` : `${mins}m`;
}

function fmtPlaytime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  if (s < 60) return '';
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m played`;
  return `${mins}m played`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('toast-stack').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

// ---------- Navigation ----------

function switchView(view, opts = {}) {
  uiState.view = view;
  if (opts.tag !== undefined) {
    uiState.tag = opts.tag;
    document.querySelectorAll('#category-ribbon .cat-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.tag === uiState.tag);
    });
  }
  if (opts.filePath !== undefined) {
    uiState.filePath = opts.filePath;
  }
  if (view !== 'installed' && view !== 'browse') {
    uiState.bulkMode = false;
    uiState.bulkSelected.clear();
    renderBulkBar();
  }
  uiState.page = 1;
  document.querySelectorAll('.nav-item[data-view]').forEach(b => {
    b.classList.toggle('active', b.dataset.view === view);
  });

  const isDash = view === 'dashboard';
  const isModList = view === 'installed' || view === 'browse';
  const hideTopbar = isDash || view === 'settings' || view === 'doctor' || view === 'guides';
  $('dashboard-view').classList.toggle('hidden', !isDash);
  $('list-view-wrap').classList.toggle('hidden', isDash);
  $('main-topbar').classList.toggle('hidden', hideTopbar);
  $('section-bar').classList.toggle('hidden', isDash);
  $('category-ribbon').classList.toggle('hidden', !isModList);
  $('content-scroll').scrollTop = 0;

  if (isDash) {
    loadDashboard();
  } else {
    fetchMods();
  }
}

// ---------- API & Status ----------

const UI_THEMES = [
  { id: 'orbital', name: 'Orbital Blue', orb: 'linear-gradient(135deg, #7dd3fc, #6c8cff)' },
  { id: 'emerald', name: 'Kerbal Emerald', orb: 'linear-gradient(135deg, #34d399, #14b8a6)' },
  { id: 'solar', name: 'Solar Flare', orb: 'linear-gradient(135deg, #fbbf24, #f97316)' },
  { id: 'crimson', name: 'Crimson', orb: 'linear-gradient(135deg, #fb7185, #e11d48)' },
  { id: 'nebula', name: 'Nebula Violet', orb: 'linear-gradient(135deg, #c084fc, #9333ea)' },
  { id: 'stealth', name: 'Stealth Mono', orb: 'linear-gradient(135deg, #f1f5f9, #64748b)' },
];

let currentThemeId = document.documentElement.getAttribute('data-theme') || 'orbital';

function applyTheme(themeId) {
  const id = themeId || 'orbital';
  currentThemeId = id;
  if (id === 'orbital') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', id);
  try { localStorage.setItem('orbit_theme', id); } catch {}
}

let themeSyncedFromServer = false;

async function fetchStatus() {
  const res = await fetch('/api/status');
  const s = await res.json();

  if (s.theme && !themeSyncedFromServer) {
    themeSyncedFromServer = true;
    applyTheme(s.theme);
  }
  if (s.appVersion) {
    $('app-version-label').textContent = `KSP Mod Manager v${s.appVersion}`;
  }
  $('status-instance').textContent = s.kspRunning
    ? `KSP ${s.kspVersion} Running`
    : `KSP ${s.kspVersion} Connected`;
  $('btn-kill-ksp').classList.toggle('hidden', !s.kspRunning);
  const mainModCount = s.explicitInstalledCount ?? s.installedCount;
  $('gamedata-size').textContent = `GameData: ${fmtBytes(s.gameDataSize)}`;
  $('launch-mod-count').textContent = `${mainModCount} mod${mainModCount === 1 ? '' : 's'}`;
  $('badge-installed').textContent = mainModCount;
  $('badge-compatible').textContent = fmtNum(s.compatibleCount);
  $('badge-updates').textContent = s.updatesCount;
  $('badge-updates').classList.toggle('hidden', s.updatesCount === 0);
  $('badge-profiles').textContent = s.profilesCount ?? 0;

  $('stat-installed').textContent = mainModCount;
  $('stat-updates').textContent = s.updatesCount;
  $('stat-profiles').textContent = s.profilesCount ?? 0;
  const swEl = $('stat-switch-mode');
  if (swEl) swEl.textContent = s.switchMode === 'instant' ? '⚡ Instant Swap' : 'Space-Saving';

  $('top-profile-name').textContent = s.activeProfileName || 'Custom Setup';

  if (s.hardware) {
    uiState.hardware = s.hardware;
    const hwEl = $('telem-hw-row');
    if (hwEl) {
      const vramTxt = s.hardware.vramGB ? `${s.hardware.vramGB} GB` : `${s.hardware.totalRamGB} GB RAM`;
      hwEl.innerHTML = `<span>Graphics: ${esc(s.hardware.gpuName)} (${esc(vramTxt)})</span><span>${esc(s.hardware.tier)}</span>`;
    }
  }

  // Keep Mission Control hero synced live
  const mcTitle = $('mc-profile-title');
  if (mcTitle) {
    mcTitle.textContent = s.activeProfileName || 'Custom KSP Setup';
    $('mc-status-text').textContent = s.kspRunning
      ? `FLIGHT IN PROGRESS · KSP ${s.kspVersion}`
      : `READY FOR LAUNCH · KSP ${s.kspVersion}`;
    const pt = fmtPlaytime(s.activeProfilePlaytimeSec);
    const disabledNote = s.disabledCount ? ` · ${s.disabledCount} paused` : '';
    $('mc-profile-sub').textContent = `${mainModCount} active mods${disabledNote} · ${fmtBytes(s.gameDataSize)} GameData · ${s.switchMode === 'instant' ? 'Instant Swap' : 'Space-Saving'}${pt ? ` · ${pt}` : ''}`;
    $('mc-kill-btn').classList.toggle('hidden', !s.kspRunning);
  }

  if (s.activeJob && !uiState.busy) {
    if (s.activeJob.queue) {
      uiState.activeQueue = s.activeJob.queue;
      renderQueueDrawer();
    }
    attachJobStream(s.activeJob.id, s.activeJob.title);
  }
  return s;
}

// ---------- Mission Control Launchpad ----------

async function loadDashboard() {
  try {
    const [profRes, packRes, setRes] = await Promise.all([
      fetch('/api/profiles'),
      fetch('/api/modpacks'),
      fetch('/api/settings'),
    ]);
    const { profiles = [] } = await profRes.json();
    uiState.profilesCache = profiles;
    const { packs = [] } = await packRes.json();
    const settings = await setRes.json();

    // 1. Render Quick-Switch Profiles Dock
    const dock = $('mc-profiles-dock');
    dock.innerHTML = profiles.slice(0, 5).map(p => {
      const isActive = Boolean(p.diff?.isExactMatch);
      return `
        <button class="dock-card ${isActive ? 'active' : ''}" style="--prof-color:${esc(p.color || '#7dd3fc')}" data-dock-prof="${esc(p.id)}">
          <div class="dock-card-top">
            <span class="dock-card-name" title="${esc(p.name)}">${esc(p.name)}</span>
            ${isActive ? `<span class="pill installed">Active</span>` : ''}
          </div>
          <div class="dock-card-meta">${p.explicitCount ?? (p.mods || []).length} mods · ${fmtBytes(p.totalSize)}</div>
        </button>
      `;
    }).join('') + `
      <button class="dock-card add-card" id="mc-dock-new">+ Save Current / New</button>
    `;

    dock.querySelectorAll('[data-dock-prof]').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = profiles.find(x => x.id === btn.dataset.dockProf);
        if (!p) return;
        if (p.diff?.isExactMatch) return toast(`"${p.name}" is already active!`, 'ok');
        openSwitchProfileModal(p);
      });
    });
    $('mc-dock-new')?.addEventListener('click', () => openCreateProfileModal('current'));

    // 2. Render Curated Modpacks 2x2 showcase grid
    const packList = $('mc-pack-list');
    packList.innerHTML = packs.slice(0, 4).map(p => `
      <article class="mc-pack-card" style="--pack-color:${esc(p.color)}" data-mc-pack="${esc(p.id)}">
        <div class="mc-pack-top">
          <span class="mc-pack-cat">${esc(p.category)}</span>
          <span class="mini-tag">${p.modCount} mods</span>
        </div>
        <div class="mc-pack-title">${esc(p.name)}</div>
        <div class="mc-pack-desc">${esc(p.description)}</div>
        <div class="mc-pack-foot">
          <span>${fmtBytes(p.totalSize)}</span>
          <span class="mc-pack-cta">Explore →</span>
        </div>
      </article>
    `).join('');
    packList.querySelectorAll('[data-mc-pack]').forEach(card => {
      card.addEventListener('click', () => switchView('modpacks'));
    });

    // 3. Render Storage Telemetry bar
    const gd = settings.gameDataSize || 0;
    const free = settings.freeBytes || 0;
    $('telem-gd-size').textContent = `GameData: ${fmtBytes(gd)}`;
    $('telem-free-space').textContent = `Drive Free: ${fmtBytes(free)}`;
    const pct = (gd + free) > 0 ? Math.min(100, Math.max(4, Math.round((gd / (gd + free)) * 100))) : 10;
    $('telem-bar-fill').style.width = `${pct}%`;
  } catch {}
}

// ---------- Mods Fetching & Rendering ----------

let modsAbort = null;

async function fetchMods() {
  if (uiState.view === 'profiles') return fetchProfiles();
  if (uiState.view === 'modpacks') return fetchModpacksView(false);
  if (uiState.view === 'files') return fetchFiles(uiState.filePath);
  if (uiState.view === 'guides') return renderGuidesView();
  if (uiState.view === 'doctor') return fetchCrashDoctorView();
  if (uiState.view === 'settings') return fetchSettingsView();
  if (uiState.view === 'dashboard') return loadDashboard();

  if (modsAbort) modsAbort.abort();
  modsAbort = new AbortController();

  const params = new URLSearchParams({
    view: uiState.view,
    q: uiState.q,
    tag: uiState.tag,
    sort: uiState.sort,
    compatible: uiState.compatible ? '1' : '0',
    showAuto: uiState.showAuto ? '1' : '0',
    page: String(uiState.page),
    limit: uiState.layout === 'list' ? '60' : '48',
  });

  try {
    const res = await fetch(`/api/mods?${params}`, { signal: modsAbort.signal });
    const data = await res.json();
    uiState.page = data.page;
    uiState.pages = data.pages;
    uiState.total = data.total;
    uiState.currentItems = data.items || [];

    renderMods(data.items);
    renderPagination();
    updateHeaderBar();
  } catch (e) {
    if (e.name !== 'AbortError') throw e;
  }
}

function updateHeaderBar() {
  const titles = {
    installed: 'Mods Library',
    browse: 'Mods Store',
    updates: 'Available Updates',
    profiles: 'Modpack Profiles',
    modpacks: 'Modpacks Hub',
    files: 'GameData Explorer',
    guides: 'KSP & Orbit Guides',
    doctor: 'Crash & Freeze Doctor',
    settings: 'Launcher Settings',
  };
  $('view-title').textContent = titles[uiState.view] || 'Mods';
  $('result-count').textContent = uiState.view === 'profiles'
    ? `${uiState.total} saved profile${uiState.total === 1 ? '' : 's'}`
    : uiState.view === 'modpacks'
      ? `${uiState.total} verified modpack${uiState.total === 1 ? '' : 's'}`
      : uiState.view === 'files'
        ? `${uiState.total} item${uiState.total === 1 ? '' : 's'}`
        : uiState.view === 'guides'
          ? 'Flight tutorials, Delta-V cheat sheet & live web tools'
          : uiState.view === 'doctor'
            ? 'Automatic KSP log, GPU & shader diagnostics'
            : uiState.view === 'settings'
              ? 'Performance, saves, launch flags & theme preferences'
              : `${uiState.total.toLocaleString()} mod${uiState.total === 1 ? '' : 's'}`;

  const isProfiles = uiState.view === 'profiles';
  const isModpacks = uiState.view === 'modpacks';
  const isFiles = uiState.view === 'files';
  const isGuides = uiState.view === 'guides';
  const isDoctor = uiState.view === 'doctor';
  const isSettings = uiState.view === 'settings';
  const isModList = uiState.view === 'installed' || uiState.view === 'browse';
  $('toggle-compat-wrap').style.display = uiState.view === 'browse' ? 'inline-flex' : 'none';
  $('toggle-auto-wrap').style.display = uiState.view === 'installed' ? 'inline-flex' : 'none';
  $('sort-dropdown').style.display = (isProfiles || isModpacks || isFiles || isGuides || isDoctor || isSettings) ? 'none' : '';
  document.querySelector('.segmented').style.display = (isProfiles || isModpacks || isFiles || isGuides || isDoctor || isSettings) ? 'none' : 'inline-flex';
  $('btn-bulk-mode').classList.toggle('hidden', !isModList);
  $('btn-bulk-mode').textContent = uiState.bulkMode ? '✕ Exit Select Mode' : '☑ Select Multiple';
  $('btn-rescan-doctor').classList.toggle('hidden', !isDoctor);
  $('btn-submit-modpack').classList.toggle('hidden', !isModpacks);
  $('btn-refresh-modpacks').classList.toggle('hidden', !isModpacks);
  $('btn-open-explorer').classList.toggle('hidden', !isFiles);
  $('btn-save-profile').classList.toggle('hidden', !isProfiles);
  $('btn-clean-slate').classList.toggle('hidden', !isProfiles);
  $('btn-import-code').classList.toggle('hidden', !isProfiles);
  $('btn-save-backups').classList.toggle('hidden', !isProfiles);
  $('btn-import-profile').classList.toggle('hidden', !isProfiles);
  $('btn-upgrade-all').classList.toggle('hidden', !(uiState.view === 'updates' && uiState.total > 0));

  const qCount = uiState.queueInstall.size + uiState.queueRemove.size;
  $('btn-apply-queue').classList.toggle('hidden', qCount === 0);
  $('btn-clear-queue').classList.toggle('hidden', qCount === 0);
  if (qCount > 0) {
    const parts = [];
    if (uiState.queueInstall.size) parts.push(`+${uiState.queueInstall.size} install`);
    if (uiState.queueRemove.size) parts.push(`−${uiState.queueRemove.size} remove`);
    $('queue-label').textContent = `Apply (${parts.join(', ')})`;
  }
}

function fallbackIconForMod(tags) {
  const t = (tags || []).map(x => x.toLowerCase());
  if (t.includes('graphics')) return '🌌';
  if (t.includes('parts')) return '🚀';
  if (t.includes('planet-pack')) return '🪐';
  if (t.includes('science')) return '🔬';
  if (t.includes('sound')) return '🔊';
  if (t.includes('physics')) return '⚛️';
  if (t.includes('career')) return '🛰️';
  return '🧩';
}

const clientThumbCache = new Map();

async function loadThumbnailsForCards(ids) {
  const missing = ids.filter(id => !clientThumbCache.has(id));
  if (missing.length) {
    try {
      const r = await fetch('/api/thumbs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: missing }),
      });
      if (r.ok) {
        const { thumbs = {} } = await r.json();
        for (const [id, url] of Object.entries(thumbs)) {
          clientThumbCache.set(id, url);
        }
      }
    } catch {}
  }

  for (const id of ids) {
    const url = clientThumbCache.get(id);
    if (!url) continue;
    const img = document.querySelector(`img[data-thumb-id="${CSS.escape(id)}"]`);
    if (img && img.src !== url) {
      img.onload = () => {
        img.classList.add('loaded');
        img.closest('.mod-banner')?.classList.add('has-img');
      };
      img.onerror = () => img.remove();
      img.src = url;
    }
  }
}

function renderMods(items) {
  const container = $('mod-container');
  container.className = `mod-grid ${uiState.layout === 'list' ? 'list-mode' : ''}`;

  if (!items.length) {
    const msg = uiState.view === 'updates'
      ? 'All installed mods are up to date!'
      : 'No mods match your current search or filter.';
    container.innerHTML = `<div class="empty-state"><h3>Nothing here</h3><p>${msg}</p></div>`;
    return;
  }

  container.innerHTML = items.map((m, idx) => {
    const isQueued = uiState.queueInstall.has(m.id) || uiState.queueRemove.has(m.id);
    const isBulkSel = uiState.bulkSelected.has(m.id);
    const stagger = Math.min(idx, 10);
    const pills = [];
    if (m.disabled) pills.push(`<span class="pill disabled-pill">Paused</span>`);
    else if (m.hasUpdate) pills.push(`<span class="pill update">Update</span>`);
    else if (m.installed && m.autoInstalled) pills.push(`<span class="pill dep">Dep</span>`);
    else if (m.installed) pills.push(`<span class="pill installed">Installed</span>`);
    else if (m.installedConflicts && m.installedConflicts.length) {
      const names = m.installedConflicts.map(c => c.name).join(', ');
      pills.push(`<span class="pill incompat" title="Conflicts with: ${esc(names)}">⚠ Conflict</span>`);
    }
    if (m.pinned) pills.push(`<span class="pill pinned-pill" title="Version locked — skipped by Upgrade All">🔒</span>`);
    if (!m.compatible) pills.push(`<span class="pill incompat">${esc(m.kspVersion)}</span>`);

    let actionHtml = '';
    if (m.hasUpdate) {
      actionHtml = `<button class="btn amber sm" data-action="upgrade" data-id="${esc(m.id)}" ${uiState.busy ? 'disabled' : ''}>Update</button>`;
    } else if (m.installed) {
      const qLabel = uiState.queueRemove.has(m.id) ? 'Queued −' : 'Remove';
      const toggleBtn = `<button class="btn ghost sm" data-toggle-mod="${esc(m.id)}" data-next-enabled="${m.disabled ? '1' : '0'}" title="${m.disabled ? 'Re-enable mod' : 'Temporarily disable mod without deleting'}">${m.disabled ? '▶' : '⏸'}</button>`;
      actionHtml = `${toggleBtn}<button class="btn ${uiState.queueRemove.has(m.id) ? 'secondary' : 'danger'} sm" data-action="remove" data-id="${esc(m.id)}" ${uiState.busy ? 'disabled' : ''}>${qLabel}</button>`;
    } else {
      const qLabel = uiState.queueInstall.has(m.id) ? 'Queued +' : 'Install';
      actionHtml = `<button class="btn ${uiState.queueInstall.has(m.id) ? 'secondary' : 'primary'} sm" data-action="install" data-id="${esc(m.id)}" ${uiState.busy ? 'disabled' : ''}>${qLabel}</button>`;
    }

    const queueBtn = !m.hasUpdate && !uiState.bulkMode
      ? `<button class="btn ghost sm" title="Add/remove from batch queue" data-queue="${m.installed ? 'remove' : 'install'}" data-id="${esc(m.id)}">${isQueued ? '✓' : '+'}</button>`
      : '';

    const bulkCheckHtml = uiState.bulkMode
      ? `<div class="bulk-check" aria-hidden="true">${isBulkSel ? '✓' : ''}</div>`
      : '';

    return `
      <article class="mod-card card-enter ${isQueued ? 'queued' : ''} ${m.disabled ? 'is-disabled' : ''} ${isBulkSel ? 'bulk-selected' : ''}" style="--stagger:${stagger}" data-open="${esc(m.id)}">
        ${uiState.layout === 'list' ? bulkCheckHtml : ''}
        <div class="mod-banner">
          ${uiState.layout !== 'list' ? bulkCheckHtml : ''}
          <div class="mod-banner-fallback">${fallbackIconForMod(m.tags)}</div>
          <img data-thumb-id="${esc(m.id)}" alt="" loading="lazy" draggable="false" />
          <div class="mod-banner-pills">${pills.join('')}</div>
        </div>
        <div class="mod-card-body">
          <div class="card-head">
            <div class="card-title-block">
              <div class="card-title" title="${esc(m.name)}">${esc(m.name)}</div>
              <div class="card-author" title="by ${esc(m.author)} · ${esc(m.installed ? m.installedVersion : m.version)}">by ${esc(m.author)} · ${esc(m.installed ? m.installedVersion : m.version)}</div>
            </div>
          </div>
          <p class="card-abstract">${esc(m.abstract || 'No summary available.')}</p>
          <div class="card-tags">
            ${m.tags.slice(0, 4).map(t => `<span class="mini-tag">${esc(t)}</span>`).join('')}
          </div>
          <div class="card-foot">
            <div class="card-stats">
              <span title="Downloads">↓ ${fmtNum(m.downloads)}</span>
              <span title="Size">${fmtBytes(m.installSize || m.downloadSize)}</span>
            </div>
            <div class="card-actions">
              ${queueBtn}
              ${actionHtml}
            </div>
          </div>
        </div>
      </article>
    `;
  }).join('');

  if (uiState.layout === 'grid') {
    loadThumbnailsForCards(items.map(m => m.id));
  }

  container.querySelectorAll('.mod-card').forEach(card => {
    card.addEventListener('click', async e => {
      const id = card.dataset.open;
      if (uiState.bulkMode) {
        e.stopPropagation();
        if (uiState.bulkSelected.has(id)) uiState.bulkSelected.delete(id);
        else uiState.bulkSelected.add(id);
        card.classList.toggle('bulk-selected', uiState.bulkSelected.has(id));
        const chk = card.querySelector('.bulk-check');
        if (chk) chk.textContent = uiState.bulkSelected.has(id) ? '✓' : '';
        renderBulkBar();
        return;
      }
      const toggleBtn = e.target.closest('[data-toggle-mod]');
      if (toggleBtn) {
        e.stopPropagation();
        const modId = toggleBtn.dataset.toggleMod;
        const enabled = toggleBtn.dataset.nextEnabled === '1';
        await toggleSingleMod(modId, enabled);
        return;
      }
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        e.stopPropagation();
        runCkanAction(actionBtn.dataset.action, [actionBtn.dataset.id]);
        return;
      }
      const qBtn = e.target.closest('[data-queue]');
      if (qBtn) {
        e.stopPropagation();
        const qid = qBtn.dataset.id;
        const set = qBtn.dataset.queue === 'install' ? uiState.queueInstall : uiState.queueRemove;
        if (set.has(qid)) set.delete(qid); else set.add(qid);
        fetchMods();
        return;
      }
      openModDetail(id);
    });
  });

  renderBulkBar();
}

// ---------- Pagination ----------

function goToPage(targetPage) {
  const clamped = Math.max(1, Math.min(uiState.pages, Math.floor(targetPage)));
  if (isNaN(clamped) || clamped === uiState.page) return;
  uiState.page = clamped;
  $('content-scroll').scrollTop = 0;
  fetchMods();
}

function buildPageTokens(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const tokens = [1];
  let start = Math.max(2, current - 1);
  let end = Math.min(total - 1, current + 1);
  if (current <= 3) { start = 2; end = 4; }
  else if (current >= total - 2) { start = total - 3; end = total - 1; }
  if (start > 2) tokens.push('...');
  for (let p = start; p <= end; p++) tokens.push(p);
  if (end < total - 1) tokens.push('...');
  tokens.push(total);
  return tokens;
}

function renderPaginationBar(el) {
  if (!el) return;
  if (uiState.pages <= 1) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  const tokens = buildPageTokens(uiState.page, uiState.pages);
  el.innerHTML = `
    <button class="btn secondary sm" data-nav="prev" ${uiState.page <= 1 ? 'disabled' : ''}>← Previous</button>
    <div class="page-numbers">
      ${tokens.map(t => t === '...'
        ? `<button class="page-btn ellipsis" data-ellipsis="1" title="Click to jump to a specific page">...</button>`
        : `<button class="page-btn ${t === uiState.page ? 'active' : ''}" data-page="${t}">${t}</button>`
      ).join('')}
    </div>
    <button class="btn secondary sm" data-nav="next" ${uiState.page >= uiState.pages ? 'disabled' : ''}>Next →</button>
  `;

  el.querySelector('[data-nav="prev"]')?.addEventListener('click', () => goToPage(uiState.page - 1));
  el.querySelector('[data-nav="next"]')?.addEventListener('click', () => goToPage(uiState.page + 1));
  el.querySelectorAll('[data-page]').forEach(btn => {
    btn.addEventListener('click', () => goToPage(parseInt(btn.dataset.page, 10)));
  });
  el.querySelectorAll('[data-ellipsis]').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '1';
      input.max = String(uiState.pages);
      input.placeholder = `1-${uiState.pages}`;
      input.className = 'page-jump-input';
      btn.replaceWith(input);
      input.focus();
      let done = false;
      const commit = () => {
        if (done) return;
        done = true;
        const val = parseInt(input.value, 10);
        if (!isNaN(val) && val >= 1) goToPage(val); else renderPagination();
      };
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        else if (e.key === 'Escape') { done = true; renderPagination(); }
      });
      input.addEventListener('blur', commit);
    });
  });
}

function renderPagination() {
  renderPaginationBar($('pagination-top'));
  renderPaginationBar($('pagination-bottom'));
}

// ---------- Detail Drawer ----------

async function openModDetail(id) {
  uiState.openDetailId = id;
  const res = await fetch(`/api/mods/${encodeURIComponent(id)}`);
  if (!res.ok) return toast('Mod not found in repository', 'err');
  const m = await res.json();

  $('detail-name').textContent = m.name;
  $('detail-author').textContent = `by ${m.author}  ·  ${m.id}`;

  const badges = [];
  if (m.disabled) badges.push(`<span class="pill disabled-pill">Paused</span>`);
  else if (m.installed) badges.push(`<span class="pill installed">Installed ${esc(m.installedVersion)}</span>`);
  if (m.pinned) badges.push(`<span class="pill pinned-pill">🔒 Pinned</span>`);
  if (m.autoInstalled) badges.push(`<span class="pill dep">Auto-Dependency</span>`);
  if (m.hasUpdate) badges.push(`<span class="pill update">Update → ${esc(m.version)}</span>`);
  if (!m.compatible) badges.push(`<span class="pill incompat">KSP ${esc(m.kspVersion)}</span>`);
  $('detail-badges').innerHTML = badges.join('');

  const relBlock = (title, items, cls = '') => {
    if (!items || !items.length) return '';
    return `
      <div class="rel-section">
        <h4>${title} (${items.length})</h4>
        <div class="rel-chips">
          ${items.map(r => `<button class="rel-chip ${r.installed ? 'inst' : ''} ${cls}" data-jump="${esc(r.id)}">${r.installed ? '✓ ' : ''}${esc(r.name)}</button>`).join('')}
        </div>
      </div>
    `;
  };

  const links = [];
  for (const [k, label] of [['homepage', 'Homepage'], ['repository', 'GitHub / Repo'], ['spacedock', 'SpaceDock'], ['manual', 'Manual / Wiki'], ['bugtracker', 'Bug Tracker']]) {
    if (m.resources && m.resources[k]) {
      links.push(`<a class="ext-link" href="${esc(m.resources[k])}" target="_blank" rel="noreferrer">${label} ↗</a>`);
    }
  }

  const installedTools = m.installed ? `
    <div class="detail-quick-row">
      <button class="btn secondary sm" id="detail-toggle-enable">${m.disabled ? '▶ Enable Mod' : '⏸ Disable Mod'}</button>
      <button class="btn secondary sm" id="detail-toggle-pin">${m.pinned ? '🔓 Unpin Version' : '🔒 Pin Version'}</button>
      ${m.modFolder
        ? `<button class="btn secondary sm" id="detail-open-gd" ${m.disabled ? 'disabled title="Re-enable this mod to browse its GameData folder"' : ''}>📁 Browse Folder</button>`
        : ''
      }
    </div>
  ` : '';

  $('detail-body').innerHTML = `
    <div class="detail-banner hidden" id="detail-banner-wrap"><img id="detail-banner-img" alt="" /></div>
    ${installedTools}
    <div class="drawer-desc">${esc(m.description || m.abstract || 'No description provided.')}</div>
    <div class="meta-grid">
      <div class="meta-box"><div class="meta-label">Latest Version</div><div class="meta-val">${esc(m.version)}</div></div>
      <div class="meta-box"><div class="meta-label">KSP Compatibility</div><div class="meta-val">${esc(m.kspVersion)}</div></div>
      <div class="meta-box"><div class="meta-label">Downloads</div><div class="meta-val">${m.downloads.toLocaleString()}</div></div>
      <div class="meta-box"><div class="meta-label">Size (Download / Disk)</div><div class="meta-val">${fmtBytes(m.downloadSize)} / ${fmtBytes(m.installSize)}</div></div>
      <div class="meta-box"><div class="meta-label">License</div><div class="meta-val">${esc(m.license)}</div></div>
      <div class="meta-box"><div class="meta-label">Released</div><div class="meta-val">${fmtDate(m.releaseDate)}</div></div>
    </div>
    ${m.tags.length ? `<div class="rel-section"><h4>Tags</h4><div class="card-tags">${m.tags.map(t => `<span class="mini-tag">${esc(t)}</span>`).join('')}</div></div>` : ''}
    ${relBlock('Depends On', m.dependsInfo)}
    ${relBlock('Required By', m.requiredByInfo)}
    ${relBlock('Recommends', m.recommendsInfo)}
    ${relBlock('Suggests', m.suggestsInfo)}
    ${relBlock('Conflicts', m.conflictsInfo, 'conflict')}
    ${links.length ? `<div class="rel-section"><h4>Links</h4><div class="links-row">${links.join('')}</div></div>` : ''}
  `;

  $('detail-toggle-enable')?.addEventListener('click', () => toggleSingleMod(m.id, Boolean(m.disabled)));
  $('detail-toggle-pin')?.addEventListener('click', async () => {
    const r = await fetch(`/api/mods/${encodeURIComponent(m.id)}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinned: !m.pinned }),
    });
    if (r.ok) {
      toast(m.pinned ? `Unlocked ${m.name} version` : `🔒 Pinned ${m.name} at ${m.installedVersion}`, 'ok');
      await fetchStatus();
      await fetchMods();
      openModDetail(m.id);
    }
  });
  $('detail-open-gd')?.addEventListener('click', () => {
    closeDetail();
    switchView('files', { filePath: m.modFolder });
  });

  $('detail-body').querySelectorAll('[data-jump]').forEach(btn => {
    btn.addEventListener('click', () => openModDetail(btn.dataset.jump));
  });

  const footerBtns = [];
  if (m.hasUpdate) footerBtns.push(`<button class="btn amber full" id="detail-upgrade" ${uiState.busy ? 'disabled' : ''}>Upgrade to ${esc(m.version)}</button>`);
  if (m.installed) footerBtns.push(`<button class="btn danger full" id="detail-remove" ${uiState.busy ? 'disabled' : ''}>Remove Mod</button>`);
  else footerBtns.push(`<button class="btn primary full" id="detail-install" ${uiState.busy ? 'disabled' : ''}>Install Mod</button>`);
  $('detail-footer').innerHTML = footerBtns.join('');

  $('detail-install')?.addEventListener('click', () => runCkanAction('install', [m.id]));
  $('detail-remove')?.addEventListener('click', () => runCkanAction('remove', [m.id]));
  $('detail-upgrade')?.addEventListener('click', () => runCkanAction('upgrade', [m.id]));

  requestAnimationFrame(() => {
    $('drawer-backdrop').classList.add('open');
    $('detail-drawer').classList.add('open');
  });

  // Lazy-load banner screenshot for Detail Drawer
  (async () => {
    await loadThumbnailsForCards([m.id]);
    const url = clientThumbCache.get(m.id);
    if (url && uiState.openDetailId === m.id) {
      const wrap = $('detail-banner-wrap');
      const img = $('detail-banner-img');
      if (wrap && img) {
        img.onload = () => wrap.classList.remove('hidden');
        img.onerror = () => wrap.classList.add('hidden');
        img.src = url;
      }
    }
  })();
}

function closeDetail() {
  uiState.openDetailId = null;
  $('drawer-backdrop').classList.remove('open');
  $('detail-drawer').classList.remove('open');
}

function fileIconFor(entry) {
  if (entry.isDir) return '📁';
  const ext = entry.ext;
  if (ext === '.dll') return '⚙️';
  if (ext === '.cfg' || ext === '.json' || ext === '.version') return '📄';
  if (ext === '.png' || ext === '.jpg' || ext === '.dds' || ext === '.tga') return '🖼️';
  if (ext === '.txt' || ext === '.md' || ext === '.log') return '📝';
  if (ext === '.ogg' || ext === '.wav' || ext === '.mp3') return '🔊';
  return '📦';
}

const PREVIEWABLE_EXTS = new Set(['.cfg', '.txt', '.json', '.version', '.md', '.log', '.xml', '.csv', '.ini']);

async function fetchFiles(relPath = '') {
  const res = await fetch(`/api/files?path=${encodeURIComponent(relPath)}`);
  if (!res.ok) return toast('Could not open folder', 'err');
  const data = await res.json();
  uiState.filePath = data.currentPath || '';

  let entries = data.entries || [];
  if (uiState.q.trim()) {
    const q = uiState.q.trim().toLowerCase();
    entries = entries.filter(e => e.name.toLowerCase().includes(q));
  }

  uiState.total = entries.length;
  uiState.page = 1;
  uiState.pages = 1;
  renderPagination();
  updateHeaderBar();

  const container = $('mod-container');
  container.className = 'file-explorer';

  const parentPath = uiState.filePath.includes('/')
    ? uiState.filePath.split('/').slice(0, -1).join('/')
    : '';

  const crumbsHtml = data.breadcrumbs.map((c, idx) => {
    const isLast = idx === data.breadcrumbs.length - 1;
    return `${idx > 0 ? '<span class="crumb-sep">/</span>' : ''}<button class="crumb-btn ${isLast ? 'current' : ''}" data-crumb="${esc(c.path)}">${esc(c.name)}</button>`;
  }).join('');

  container.innerHTML = `
    <div class="file-toolbar">
      <div class="breadcrumbs">
        ${uiState.filePath ? `<button class="btn secondary sm" id="file-up-btn" style="margin-right:6px;">↑ Up</button>` : ''}
        ${crumbsHtml}
      </div>
      <div class="full-path-pill" title="${esc(data.fullPath)}">${esc(data.fullPath)}</div>
    </div>
    <div class="file-table">
      <div class="file-row file-header">
        <div></div>
        <div>Name</div>
        <div style="text-align:right">Size / Items</div>
        <div style="text-align:right">Modified</div>
        <div style="text-align:right">Action</div>
      </div>
      ${entries.length ? entries.map(e => `
        <div class="file-row" data-entry-path="${esc(e.relPath)}" data-is-dir="${e.isDir ? '1' : '0'}" data-ext="${esc(e.ext)}">
          <div class="file-icon">${fileIconFor(e)}</div>
          <div class="file-name ${e.isDir ? 'is-dir' : ''}" title="${esc(e.name)}">${esc(e.name)}</div>
          <div class="file-meta">${e.isDir ? (e.itemCount !== null ? `${e.itemCount} items` : 'Folder') : fmtBytes(e.size)}</div>
          <div class="file-meta">${fmtDate(e.mtime)}</div>
          <div style="text-align:right">
            ${e.isDir
              ? `<button class="btn ghost sm" data-explorer-sub="${esc(e.relPath)}" title="Open this folder in Windows File Explorer">↗</button>`
              : PREVIEWABLE_EXTS.has(e.ext)
                ? `<span class="mini-tag">View</span>`
                : ''
            }
          </div>
        </div>
      `).join('') : `<div class="empty-state"><h3>Empty folder</h3><p>No files match your filter here.</p></div>`}
    </div>
  `;

  $('file-up-btn')?.addEventListener('click', () => {
    uiState.q = '';
    $('search-input').value = '';
    $('search-clear').classList.add('hidden');
    fetchFiles(parentPath);
  });

  container.querySelectorAll('[data-crumb]').forEach(btn => {
    btn.addEventListener('click', () => {
      uiState.q = '';
      $('search-input').value = '';
      $('search-clear').classList.add('hidden');
      fetchFiles(btn.dataset.crumb);
    });
  });

  container.querySelectorAll('[data-explorer-sub]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      await fetch('/api/open-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: btn.dataset.explorerSub }),
      });
    });
  });

  container.querySelectorAll('.file-row[data-entry-path]').forEach(row => {
    row.addEventListener('click', () => {
      const p = row.dataset.entryPath;
      if (row.dataset.isDir === '1') {
        uiState.q = '';
        $('search-input').value = '';
        $('search-clear').classList.add('hidden');
        fetchFiles(p);
      } else if (PREVIEWABLE_EXTS.has(row.dataset.ext)) {
        openFilePreview(p);
      } else {
        toast('Binary file — use "Open in File Explorer" to inspect it', 'ok');
      }
    });
  });
}

async function openFilePreview(relPath) {
  const res = await fetch(`/api/files/read?path=${encodeURIComponent(relPath)}`);
  if (!res.ok) return toast('Could not read file', 'err');
  const f = await res.json();
  $('modal-icon').textContent = '📄';
  $('modal-title').textContent = f.name;
  $('modal-sub').textContent = `${fmtBytes(f.size)}${f.truncated ? ' (showing first 256 KB)' : ''}`;
  $('modal-body').innerHTML = `<pre class="file-preview-code">${esc(f.content)}</pre>`;
  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-open-parent">Open Folder in Explorer ↗</button>
    <button class="btn primary" id="modal-close-preview">Close</button>
  `;
  $('modal-open-parent').addEventListener('click', async () => {
    await fetch('/api/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: uiState.filePath }),
    });
  });
  $('modal-close-preview').addEventListener('click', closeModal);
  $('modal-backdrop').classList.remove('hidden');
}

// ---------- Profiles ----------

const PROFILE_COLORS = ['#7dd3fc', '#9db4ff', '#34d399', '#fbbf24', '#f472b6', '#fb7185', '#a78bfa'];

async function fetchProfiles() {
  const res = await fetch('/api/profiles');
  const data = await res.json();
  uiState.profilesCache = data.profiles || [];
  let profiles = uiState.profilesCache;
  if (uiState.q.trim()) {
    const q = uiState.q.trim().toLowerCase();
    profiles = profiles.filter(p =>
      `${p.name} ${p.description} ${(p.allMods || []).map(m => m.name).join(' ')}`.toLowerCase().includes(q)
    );
  }
  uiState.total = profiles.length;
  uiState.page = 1;
  uiState.pages = 1;
  renderPagination();
  updateHeaderBar();
  renderProfiles(profiles);
}

function renderProfiles(profiles) {
  const container = $('mod-container');
  container.className = 'profiles-grid';

  if (!profiles.length) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>No Saved Profiles Yet</h3>
        <p style="margin-bottom:16px;">Save your current mod setup as a profile so you can switch to a clean slate or try other modpacks anytime.</p>
        <button class="btn primary" id="empty-save-prof">+ Save Current Setup as Profile</button>
      </div>
    `;
    $('empty-save-prof')?.addEventListener('click', () => openCreateProfileModal('current'));
    return;
  }

  container.innerHTML = profiles.map((p, idx) => {
    const diff = p.diff || {};
    const isActive = Boolean(diff.isExactMatch);
    const previewMods = (p.allMods || []).filter(m => !m.autoInstalled).slice(0, 5);
    const extraCount = Math.max(0, (p.explicitCount || (p.mods || []).length) - previewMods.length);
    let diffText = 'Matches your currently installed mods';
    if (!isActive) {
      const bits = [];
      if (diff.toRemove?.length) bits.push(`−${diff.toRemove.length} to remove`);
      if (diff.toInstall?.length) bits.push(`+${diff.toInstall.length} to install`);
      diffText = bits.length ? `Switch diff: ${bits.join('  ·  ')}` : 'Ready to switch';
    }

    return `
      <article class="profile-card card-enter ${isActive ? 'active-profile' : ''}" style="--prof-color:${esc(p.color || '#7dd3fc')};--stagger:${Math.min(idx, 8)}">
        <div class="profile-head">
          <div>
            <div class="profile-title">${esc(p.name)}</div>
            <div class="profile-desc">${esc(p.description || (diff.isCleanSlate ? 'Clean stock KSP — no mods' : 'Custom KSP modpack'))}</div>
          </div>
          ${isActive ? `<span class="pill installed">Active</span>` : ''}
        </div>
        <div class="profile-stats">
          <span>${p.explicitCount ?? (p.mods || []).length} mod${(p.explicitCount ?? (p.mods || []).length) === 1 ? '' : 's'}</span>
          <span>${fmtBytes(p.totalSize)}</span>
          <span>KSP ${esc(p.kspVersion || '1.12.5')}</span>
          ${fmtPlaytime(p.playtimeSec) ? `<span>⏱ ${esc(fmtPlaytime(p.playtimeSec))}</span>` : ''}
        </div>
        <div class="profile-mods-preview">
          ${previewMods.length
            ? previewMods.map(m => `<span class="mini-tag">${esc(m.name)}</span>`).join('') + (extraCount ? `<span class="mini-tag" style="color:var(--accent);">+${extraCount} more</span>` : '')
            : `<span class="mini-tag">Vanilla Stock KSP</span>`
          }
        </div>
        <div class="profile-diff">${esc(diffText)}</div>
        <div class="profile-actions-stack">
          ${isActive
            ? `<button class="btn secondary full sm" disabled>✓ Currently Active</button>`
            : `<button class="btn primary full sm" data-prof-switch="${esc(p.id)}" ${uiState.busy ? 'disabled' : ''}>Switch to Profile</button>`
          }
          <div class="profile-actions-row">
            <button class="btn secondary sm" data-prof-share="${esc(p.id)}" title="Generate 1-click Discord share code (ORBIT1:...)">⚡ Share</button>
            <button class="btn secondary sm" data-prof-edit="${esc(p.id)}" title="Rename profile or edit description and color">Rename</button>
            <button class="btn secondary sm" data-prof-update="${esc(p.id)}" title="Overwrite this profile with your currently installed mods">Update</button>
            <a class="btn secondary sm" href="/api/profiles/${encodeURIComponent(p.id)}/export" download="${esc(p.id)}.ckan">Export</a>
            <button class="btn danger sm" style="margin-left:auto" data-prof-delete="${esc(p.id)}">Delete</button>
          </div>
        </div>
      </article>
    `;
  }).join('');

  container.querySelectorAll('[data-prof-switch]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = profiles.find(x => x.id === btn.dataset.profSwitch);
      if (p) openSwitchProfileModal(p);
    });
  });

  container.querySelectorAll('[data-prof-share]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = profiles.find(x => x.id === btn.dataset.profShare);
      if (p) openShareCodeModal(p);
    });
  });

  container.querySelectorAll('[data-prof-edit]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = profiles.find(x => x.id === btn.dataset.profEdit);
      if (p) openEditProfileModal(p);
    });
  });

  container.querySelectorAll('[data-prof-update]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const p = profiles.find(x => x.id === btn.dataset.profUpdate);
      if (!p) return;
      const res = await fetch(`/api/profiles/${encodeURIComponent(p.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshotCurrent: true }),
      });
      if (res.ok) {
        toast(`Updated "${p.name}" with current mods`, 'ok');
        await fetchStatus();
        await fetchProfiles();
      }
    });
  });

  container.querySelectorAll('[data-prof-delete]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = profiles.find(x => x.id === btn.dataset.profDelete);
      if (!p) return;
      $('modal-icon').textContent = '🗑';
      $('modal-title').textContent = `Delete "${p.name}"?`;
      $('modal-sub').textContent = 'This only deletes the saved profile snapshot — your installed KSP mods are untouched.';
      $('modal-body').innerHTML = '';
      $('modal-footer').innerHTML = `
        <button class="btn secondary" id="modal-cancel">Cancel</button>
        <button class="btn danger" id="modal-confirm-del">Delete Profile</button>
      `;
      $('modal-cancel').addEventListener('click', closeModal);
      $('modal-confirm-del').addEventListener('click', async () => {
        closeModal();
        const res = await fetch(`/api/profiles/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
        if (res.ok) {
          toast(`Deleted profile "${p.name}"`, 'ok');
          await fetchStatus();
          await fetchProfiles();
        }
      });
      $('modal-backdrop').classList.remove('hidden');
    });
  });
}

async function openTopProfileMenu() {
  const menu = $('top-profile-menu');
  if (!menu.classList.contains('hidden')) {
    menu.classList.add('hidden');
    return;
  }
  const res = await fetch('/api/profiles');
  const { profiles = [] } = await res.json();
  menu.innerHTML = `
    ${profiles.map(p => `
      <button class="profile-menu-item ${p.diff?.isExactMatch ? 'active' : ''}" data-menu-prof="${esc(p.id)}">
        <span>${p.diff?.isExactMatch ? '● ' : ''}${esc(p.name)}</span>
        <span style="font-size:11px;color:var(--text-dim)">${p.modCount ?? 0}</span>
      </button>
    `).join('')}
    ${profiles.length ? '<div class="profile-menu-sep"></div>' : ''}
    <button class="profile-menu-item" id="menu-manage-profiles">Manage Profiles →</button>
  `;
  menu.querySelectorAll('[data-menu-prof]').forEach(btn => {
    btn.addEventListener('click', () => {
      menu.classList.add('hidden');
      const p = profiles.find(x => x.id === btn.dataset.menuProf);
      if (!p) return;
      if (p.diff?.isExactMatch) return toast(`"${p.name}" is already active`, 'ok');
      openSwitchProfileModal(p);
    });
  });
  $('menu-manage-profiles').addEventListener('click', () => {
    menu.classList.add('hidden');
    switchView('profiles');
  });
  menu.classList.remove('hidden');
}

function openEditProfileModal(profile) {
  let selectedColor = profile.color || '#7dd3fc';
  $('modal-icon').textContent = '✎';
  $('modal-title').textContent = 'Edit Profile';
  $('modal-sub').textContent = 'Rename your profile, update its description, or pick a new accent color.';
  $('modal-body').innerHTML = `
    <div class="form-field">
      <label for="prof-name-in">Profile Name</label>
      <input class="form-input" id="prof-name-in" type="text" value="${esc(profile.name)}" />
    </div>
    <div class="form-field">
      <label for="prof-desc-in">Description (optional)</label>
      <input class="form-input" id="prof-desc-in" type="text" value="${esc(profile.description || '')}" />
    </div>
    <div class="form-field">
      <label>Accent Color</label>
      <div class="color-row" id="prof-colors">
        ${PROFILE_COLORS.map(c => `<button type="button" class="color-swatch ${c === selectedColor ? 'selected' : ''}" data-color="${c}" style="background:${c}"></button>`).join('')}
      </div>
    </div>
  `;
  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-cancel">Cancel</button>
    <button class="btn primary" id="modal-save-edit">Save Changes</button>
  `;

  $('prof-colors').querySelectorAll('.color-swatch').forEach(sw => {
    sw.addEventListener('click', () => {
      selectedColor = sw.dataset.color;
      $('prof-colors').querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
      sw.classList.add('selected');
    });
  });

  const saveEdit = async () => {
    const name = $('prof-name-in').value.trim();
    if (!name) return toast('Profile name cannot be empty', 'err');
    const description = $('prof-desc-in').value.trim();
    closeModal();
    const res = await fetch(`/api/profiles/${encodeURIComponent(profile.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description, color: selectedColor }),
    });
    if (!res.ok) return toast('Failed to rename profile', 'err');
    toast(`Renamed profile to "${name}"`, 'ok');
    await fetchStatus();
    await fetchProfiles();
  };

  $('modal-cancel').addEventListener('click', closeModal);
  $('modal-save-edit').addEventListener('click', saveEdit);
  $('prof-name-in').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); saveEdit(); }
  });
  $('modal-backdrop').classList.remove('hidden');
  $('prof-name-in').focus();
  $('prof-name-in').select();
}

function openCreateProfileModal(mode = 'current', importedData = null) {
  let selectedColor = mode === 'empty' ? '#34d399' : '#7dd3fc';
  const defaultName = mode === 'empty' ? 'Clean Slate (Vanilla)' : importedData?.name || 'My Visual Overhaul';
  const defaultDesc = mode === 'empty' ? 'Fresh unmodded KSP ready for a new modpack' : importedData?.description || '';

  $('modal-icon').textContent = mode === 'empty' ? '✦' : '★';
  $('modal-title').textContent = mode === 'empty' ? 'Create Clean Slate Profile' : mode === 'import' ? 'Import .ckan Modpack' : 'Save Current Setup as Profile';
  $('modal-sub').textContent = mode === 'empty'
    ? 'Creates an empty vanilla profile so you can wipe mods and start fresh anytime.'
    : mode === 'import'
      ? `Found ${importedData?.mods?.length || 0} mods in the imported file.`
      : 'Snapshots all your currently installed KSP mods so you can switch back in one click.';

  $('modal-body').innerHTML = `
    <div class="form-field">
      <label for="prof-name-in">Profile Name</label>
      <input class="form-input" id="prof-name-in" type="text" value="${esc(defaultName)}" />
    </div>
    <div class="form-field">
      <label for="prof-desc-in">Description (optional)</label>
      <input class="form-input" id="prof-desc-in" type="text" value="${esc(defaultDesc)}" />
    </div>
    <div class="form-field">
      <label>Accent Color</label>
      <div class="color-row" id="prof-colors">
        ${PROFILE_COLORS.map(c => `<button type="button" class="color-swatch ${c === selectedColor ? 'selected' : ''}" data-color="${c}" style="background:${c}"></button>`).join('')}
      </div>
    </div>
  `;

  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-cancel">Cancel</button>
    ${mode === 'empty'
      ? `<button class="btn secondary" id="modal-save-only">Save Only</button><button class="btn primary" id="modal-save-switch">Create &amp; Switch Now</button>`
      : `<button class="btn primary" id="modal-save-only">Save Profile</button>`
    }
  `;

  $('prof-colors').querySelectorAll('.color-swatch').forEach(sw => {
    sw.addEventListener('click', () => {
      selectedColor = sw.dataset.color;
      $('prof-colors').querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
      sw.classList.add('selected');
    });
  });

  const doSave = async switchAfter => {
    const name = $('prof-name-in').value.trim();
    if (!name) return toast('Please enter a profile name', 'err');
    const description = $('prof-desc-in').value.trim();
    closeModal();
    const res = await fetch('/api/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description, color: selectedColor, mode, mods: importedData?.mods }),
    });
    const data = await res.json();
    if (!res.ok) return toast(data.error || 'Failed to save profile', 'err');
    toast(`Saved profile "${name}"!`, 'ok');
    await fetchStatus();
    if (uiState.view === 'profiles') await fetchProfiles();
    if (switchAfter && data.profile) activateProfile(data.profile);
  };

  $('modal-cancel').addEventListener('click', closeModal);
  $('modal-save-only').addEventListener('click', () => doSave(false));
  $('modal-save-switch')?.addEventListener('click', () => doSave(true));
  $('modal-backdrop').classList.remove('hidden');
  $('prof-name-in').focus();
  $('prof-name-in').select();
}

function openSwitchProfileModal(profile) {
  const diff = profile.diff || {};
  const remCount = diff.toRemove?.length || 0;
  const insCount = diff.toInstall?.length || 0;
  $('modal-icon').textContent = '⇄';
  $('modal-title').textContent = `Switch to "${profile.name}"?`;
  $('modal-sub').textContent = 'Orbit will cleanly sync your GameData folder using CKAN.';
  $('modal-body').innerHTML = `
    ${remCount ? `<div class="conflict-item"><div><strong>Remove ${remCount} mod${remCount === 1 ? '' : 's'}</strong> not in this profile</div><div class="conflict-reason">${esc(diff.toRemove.slice(0, 10).join(', '))}${remCount > 10 ? ` +${remCount - 10} more` : ''}</div></div>` : ''}
    ${insCount ? `<div class="conflict-item" style="border-color:rgba(52,211,153,0.35)"><div><strong>Install ${insCount} mod${insCount === 1 ? '' : 's'}</strong> for this profile</div><div class="conflict-reason">${esc(diff.toInstall.slice(0, 10).join(', '))}${insCount > 10 ? ` +${insCount - 10} more` : ''}</div></div>` : ''}
    <div class="modal-note">CKAN caches previously downloaded mods locally, so switching back to saved profiles is super fast!</div>
  `;
  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-cancel">Cancel</button>
    <button class="btn primary" id="modal-confirm-switch">Switch Profile</button>
  `;
  $('modal-cancel').addEventListener('click', closeModal);
  $('modal-confirm-switch').addEventListener('click', () => { closeModal(); activateProfile(profile); });
  $('modal-backdrop').classList.remove('hidden');
}

async function activateProfile(profile) {
  if (uiState.busy) return toast('Another CKAN task is already running', 'err');
  try {
    const res = await fetch(`/api/profiles/${encodeURIComponent(profile.id)}/activate`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) return toast(data.error || 'Switch failed', 'err');
    if (data.alreadyActive) return toast(`"${profile.name}" is already active!`, 'ok');
    if (data.instant) {
      toast(`⚡ Instant-switched to "${data.profileName}" in ${data.elapsedMs} ms!`, 'ok');
      await fetchStatus();
      if (uiState.view === 'profiles') await fetchProfiles();
      else if (uiState.view === 'dashboard') await loadDashboard();
      else await fetchMods();
      return;
    }
    attachJobStream(data.jobId, data.title);
  } catch (e) {
    toast(`Network error: ${e.message}`, 'err');
  }
}

// ---------- Modpacks Hub (Pre-Made & Community Presets) ----------

async function fetchModpacksView(force = false) {
  const res = await fetch(`/api/modpacks${force ? '?force=1' : ''}`);
  const data = await res.json();
  uiState.modpacksCache = data.packs || [];
  uiState.detectedVisuals = data.detectedVisuals || null;
  if (data.repo) uiState.modpacksRepo = data.repo;
  renderModpacksView();
}

function renderModpacksView() {
  let packs = uiState.modpacksCache;
  if (uiState.modpackFilter === 'official') packs = packs.filter(p => p.official);
  else if (uiState.modpackFilter === 'community') packs = packs.filter(p => !p.official);
  else if (uiState.modpackFilter !== 'all') {
    packs = packs.filter(p => p.category.toLowerCase() === uiState.modpackFilter);
  }
  if (uiState.q.trim()) {
    const q = uiState.q.trim().toLowerCase();
    packs = packs.filter(p =>
      `${p.name} ${p.author} ${p.description} ${p.category} ${(p.tags || []).join(' ')}`.toLowerCase().includes(q)
    );
  }

  uiState.total = packs.length;
  uiState.page = 1;
  uiState.pages = 1;
  renderPagination();
  updateHeaderBar();

  const filters = [
    ['all', 'All Modpacks'],
    ['official', '★ Official'],
    ['community', 'Community'],
    ['visuals', 'Visuals'],
    ['gameplay', 'Gameplay'],
    ['parts & sci-fi', 'Parts & Sci-Fi'],
  ];

  const container = $('mod-container');
  container.className = '';
  container.innerHTML = `
    <div class="modpack-filter-bar" id="modpack-filters">
      ${filters.map(([key, label]) => `
        <button class="modpack-filter-pill ${uiState.modpackFilter === key ? 'active' : ''}" data-mp-filter="${esc(key)}">${label}</button>
      `).join('')}
    </div>
    <div class="profiles-grid" id="modpacks-grid">
      ${packs.length ? packs.map((p, idx) => `
        <article class="profile-card card-enter" style="--prof-color:${esc(p.color)};--stagger:${Math.min(idx, 8)}">
          <div class="profile-head">
            <div>
              <div class="profile-title">${esc(p.name)}</div>
              <div class="card-author">by ${esc(p.author)} · ${esc(p.category)}</div>
            </div>
            <div class="status-pills">
              ${p.official ? `<span class="pill official">★ Official</span>` : `<span class="pill dep">Community</span>`}
              <span class="pill safe" title="Only downloads verified official CKAN-meta mods with SHA-256 checks">✓ Verified</span>
            </div>
          </div>
          <div class="profile-desc">${esc(p.description)}</div>
          <div class="profile-stats">
            <span>${p.modCount} mods</span>
            <span>${fmtBytes(p.totalSize)}</span>
          </div>
          <div class="profile-mods-preview">
            ${p.modPreviews.slice(0, 5).map(m => `<button class="mini-tag" style="cursor:pointer" data-mp-mod="${esc(m.id)}">${esc(m.name)}</button>`).join('')}
            ${p.modPreviews.length > 5 ? `<span class="mini-tag" style="color:var(--accent);">+${p.modPreviews.length - 5} more</span>` : ''}
          </div>
          <div class="profile-actions">
            <button class="btn primary sm" data-mp-install="${esc(p.id)}" ${uiState.busy ? 'disabled' : ''}>Install Modpack</button>
            <button class="btn secondary sm" data-mp-save="${esc(p.id)}">Save to Profiles</button>
            ${p.sourceUrl ? `<a class="btn ghost sm" style="margin-left:auto" href="${esc(p.sourceUrl)}" target="_blank" rel="noreferrer">GitHub ↗</a>` : ''}
          </div>
        </article>
      `).join('') : `<div class="empty-state"><h3>No modpacks found</h3><p>Try a different filter or submit your own preset!</p></div>`}
    </div>
  `;

  container.querySelectorAll('[data-mp-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      uiState.modpackFilter = btn.dataset.mpFilter;
      renderModpacksView();
    });
  });

  container.querySelectorAll('[data-mp-mod]').forEach(btn => {
    btn.addEventListener('click', () => openModDetail(btn.dataset.mpMod));
  });

  container.querySelectorAll('[data-mp-save]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const r = await fetch('/api/modpacks/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packId: btn.dataset.mpSave, saveOnly: true }),
      });
      const d = await r.json();
      if (!r.ok) return toast(d.error || 'Failed to save modpack', 'err');
      toast(`Saved "${d.profile.name}" to your Profiles!`, 'ok');
      await fetchStatus();
    });
  });

  container.querySelectorAll('[data-mp-install]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pack = uiState.modpacksCache.find(x => x.id === btn.dataset.mpInstall);
      if (!pack) return;
      const isVisualPack = String(pack.category || '').toLowerCase() === 'visuals';
      const vis = uiState.detectedVisuals;
      const canCombine = !isVisualPack && vis && vis.count > 0;
      let combineVisuals = canCombine;

      const renderInstallModal = () => {
        $('modal-icon').textContent = '📦';
        $('modal-title').textContent = `Install "${pack.name}"?`;
        $('modal-sub').textContent = `${pack.modCount} verified mods (${fmtBytes(pack.totalSize)}) · Saved automatically as a Profile.`;
        $('modal-body').innerHTML = `
          ${canCombine ? `
            <div class="prof-pick-list" id="mp-combine-choice">
              <button type="button" class="prof-pick-item ${combineVisuals ? 'selected' : ''}" id="mp-opt-combine">
                <div class="prof-pick-left">
                  <span style="font-size:18px;">✨</span>
                  <div>
                    <div class="prof-pick-name">Combine with your ${esc(vis.label)}</div>
                    <div class="prof-pick-meta">Keeps your ${vis.count} installed visual mods and adds ${esc(pack.name)} on top</div>
                  </div>
                </div>
                <span class="pill installed">Recommended</span>
              </button>
              <button type="button" class="prof-pick-item ${!combineVisuals ? 'selected' : ''}" id="mp-opt-standalone">
                <div class="prof-pick-left">
                  <span style="font-size:18px;">📦</span>
                  <div>
                    <div class="prof-pick-name">Install Standalone Only</div>
                    <div class="prof-pick-meta">Replaces your current mods with only ${esc(pack.name)}</div>
                  </div>
                </div>
                <span class="mini-tag">Clean</span>
              </button>
            </div>
          ` : ''}
          <div class="modal-note">
            <strong>100% Verified Safe:</strong> Orbit only downloads official mods from the verified mod catalog — never arbitrary files.
          </div>
        `;
        $('modal-footer').innerHTML = `
          <button class="btn secondary" id="modal-cancel">Cancel</button>
          <button class="btn primary" id="modal-go-mp">${combineVisuals ? `Install Combined (${pack.name} + Visuals)` : 'Install Modpack'}</button>
        `;

        $('mp-opt-combine')?.addEventListener('click', () => { combineVisuals = true; renderInstallModal(); });
        $('mp-opt-standalone')?.addEventListener('click', () => { combineVisuals = false; renderInstallModal(); });
        $('modal-cancel').addEventListener('click', closeModal);
        $('modal-go-mp').addEventListener('click', async () => {
          closeModal();
          const r = await fetch('/api/modpacks/install', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ packId: pack.id, saveOnly: false, combineVisuals }),
          });
          const d = await r.json();
          if (!r.ok) return toast(d.error || 'Install failed', 'err');
          if (d.alreadyActive) return toast(`"${d.profile.name}" is already installed & saved to Profiles!`, 'ok');
          attachJobStream(d.jobId, d.title);
        });
      };

      renderInstallModal();
      $('modal-backdrop').classList.remove('hidden');
    });
  });
}

async function openSubmitModpackModal() {
  const res = await fetch('/api/profiles');
  const { profiles = [] } = await res.json();
  const validProfs = profiles.filter(p => (p.mods || []).length > 0);
  if (!validProfs.length) {
    return toast('Save a Profile with at least 1 mod first before submitting!', 'err');
  }

  let selectedId = validProfs[0].id;
  $('modal-icon').textContent = '🚀';
  $('modal-title').textContent = 'Submit Your Modpack to Orbit';
  $('modal-sub').textContent = 'Share your preset with the community — only verified CKAN mod IDs are included.';
  $('modal-body').innerHTML = `
    <div class="form-field">
      <label for="sub-prof-sel">Choose Profile to Share</label>
      <select class="form-input" id="sub-prof-sel">
        ${validProfs.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${p.mods.length} mods)</option>`).join('')}
      </select>
    </div>
    <div class="form-field">
      <label for="sub-cat-sel">Category</label>
      <select class="form-input" id="sub-cat-sel">
        <option value="Visuals">Visuals</option>
        <option value="Gameplay">Gameplay</option>
        <option value="Parts & Sci-Fi">Parts &amp; Sci-Fi</option>
        <option value="Community">Community</option>
      </select>
    </div>
    <div class="form-field">
      <label for="sub-desc-in">Short Description</label>
      <input class="form-input" id="sub-desc-in" type="text" value="${esc(validProfs[0].description || '')}" placeholder="Tell people what makes this modpack awesome..." />
    </div>
    <div class="modal-note">
      <strong>2 quick steps:</strong> Click <strong>Submit on GitHub</strong>, then click the green <strong>Create</strong> button on GitHub. Once approved (labeled <code>modpack-approved</code>), it goes live in every Orbit user's Modpacks Hub!
    </div>
  `;
  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-cancel">Cancel</button>
    <button class="btn primary" id="modal-submit-gh">Submit on GitHub ↗</button>
  `;

  $('sub-prof-sel').addEventListener('change', e => {
    selectedId = e.target.value;
    const p = validProfs.find(x => x.id === selectedId);
    if (p) $('sub-desc-in').value = p.description || '';
  });
  $('modal-cancel').addEventListener('click', closeModal);
  $('modal-submit-gh').addEventListener('click', () => {
    const p = validProfs.find(x => x.id === selectedId) || validProfs[0];
    const manifest = {
      name: p.name,
      category: $('sub-cat-sel').value,
      color: p.color || '#9db4ff',
      description: $('sub-desc-in').value.trim() || p.description || 'Community KSP modpack',
      tags: ['community'],
      mods: p.mods,
    };
    const title = encodeURIComponent(`[Modpack] ${manifest.name}`);
    const body = encodeURIComponent(
      `### Orbit Community Modpack Submission\n\n` +
      `All mod IDs below are verified CKAN identifiers (no binaries or external files).\n\n` +
      '```json\n' + JSON.stringify(manifest, null, 2) + '\n```\n'
    );
    const url = `https://github.com/${uiState.modpacksRepo}/issues/new?labels=modpack-submission&title=${title}&body=${body}`;
    window.open(url, '_blank');
    closeModal();
    toast('Opened GitHub submission page!', 'ok');
  });
  $('modal-backdrop').classList.remove('hidden');
}

// ---------- Settings View ----------

async function fetchSettingsView() {
  const [setRes, savesRes] = await Promise.all([
    fetch('/api/settings'),
    fetch('/api/saves'),
  ]);
  const s = await setRes.json();
  const savesData = savesRes.ok ? await savesRes.json() : { saves: [], backups: [] };
  uiState.page = 1;
  uiState.pages = 1;
  renderPagination();
  updateHeaderBar();

  const isInstant = s.switchMode === 'instant';
  const curTheme = currentThemeId || s.theme || 'orbital';
  const hw = s.hardware || {};
  const parallax = s.parallax || {};
  const launchArgs = s.launchArgs || {};
  const concurrency = s.downloadConcurrency || 3;
  const isolateSaves = Boolean(s.isolateSaves);
  const autoBackupSaves = s.autoBackupSaves !== false;

  const buildLaunchPreview = () => {
    const parts = ['KSP_x64.exe'];
    if (launchArgs.borderless) parts.push('-popupwindow');
    if (launchArgs.forceD3d11) parts.push('-force-d3d11');
    if (launchArgs.customArgs?.trim()) parts.push(launchArgs.customArgs.trim());
    return parts.join(' ');
  };

  const container = $('mod-container');
  container.className = 'settings-wrap';

  container.innerHTML = `
    <section class="settings-card">
      <h2>Appearance &amp; Color Presets</h2>
      <p class="settings-sub">Personalize Orbit's color palette — changes apply instantly.</p>
      <div class="theme-grid" id="theme-grid">
        ${UI_THEMES.map(t => `
          <button type="button" class="theme-card ${curTheme === t.id ? 'selected' : ''}" data-theme-pick="${t.id}">
            <span class="theme-orb" style="background:${t.orb}"></span>
            <span>${t.name}</span>
          </button>
        `).join('')}
      </div>
    </section>

    <section class="settings-card">
      <h2>Graphics Card Check</h2>
      <p class="settings-sub">Orbit automatically detects your PC's graphics card and warns you before installing super heavy 4K texture packs that could freeze your game.</p>
      <div class="storage-grid">
        <div class="meta-box">
          <div class="meta-label">Your Graphics Card</div>
          <div class="meta-val">${esc(hw.gpuName || 'Unknown')}</div>
        </div>
        <div class="meta-box">
          <div class="meta-label">Graphics Memory / PC Memory</div>
          <div class="meta-val">${hw.vramGB ? `${hw.vramGB} GB Graphics` : '—'} · ${hw.totalRamGB || '—'} GB RAM</div>
        </div>
        <div class="meta-box">
          <div class="meta-label">Best Visual Preset for Your PC</div>
          <div class="meta-val" style="color:var(--accent)">${esc(hw.tier || '1080p Balanced')}</div>
        </div>
      </div>
      <div class="modal-note">${esc(hw.recommendation || 'Orbit warns you before installing heavy texture packs that might freeze KSP.')}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div style="font-size:12.5px;color:var(--text-muted)">
          ${parallax.installed
            ? (parallax.tuned ? '✓ Parallax Continued is tuned for smooth 1080p gameplay.' : 'Parallax Continued is using default heavy settings.')
            : 'Parallax Continued is not currently installed.'
          }
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn secondary sm" id="btn-open-doctor-from-settings">🩺 Open Crash Doctor</button>
          ${parallax.installed ? `<button class="btn primary sm" id="btn-tune-parallax-1080p">${parallax.tuned ? '↻ Re-Apply 1080p Safe Settings' : '⚡ Apply 1080p Safe Settings'}</button>` : ''}
        </div>
      </div>
    </section>

    <div class="settings-row-2col">
      <section class="settings-card">
        <h2>Download Speed</h2>
        <p class="settings-sub">Download multiple mods at once with automatic retries if a download drops.</p>
        <div class="setting-row" style="margin-top:auto;">
          <div>
            <div class="setting-row-title">Mods Downloaded at Once</div>
            <div class="setting-row-desc">3x is recommended for fast modpack installs.</div>
          </div>
          <div class="concurrency-pills" id="concurrency-pills">
            ${[1, 2, 3, 4].map(n => `<button type="button" class="concurrency-pill ${concurrency === n ? 'active' : ''}" data-conc="${n}">${n}x</button>`).join('')}
          </div>
        </div>
      </section>

      <section class="settings-card">
        <h2>Orbit App Updates</h2>
        <p class="settings-sub">Check GitHub Releases for newer versions of Orbit and update in one click.</p>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:auto;">
          <div class="meta-val" id="settings-app-ver">Installed: ${esc($('app-version-label').textContent)}</div>
          <button class="btn primary sm" id="btn-check-app-update">Check for Orbit Updates</button>
        </div>
      </section>
    </div>

    <div class="settings-row-2col">
      <section class="settings-card">
        <h2>Protect Your Saved Games</h2>
        <p class="settings-sub">Keeps your KSP careers and rockets safe when switching profiles.</p>
        <div class="setting-row">
          <div>
            <div class="setting-row-title">Auto-Backup Before Switching</div>
            <div class="setting-row-desc">Automatically copies your saves before changing modpacks (keeps latest 12).</div>
          </div>
          <button type="button" class="switch-btn ${autoBackupSaves ? 'on' : ''}" id="sw-auto-backup" aria-label="Toggle auto-backup saves"></button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-row-title">Separate Saves for Each Profile</div>
            <div class="setting-row-desc">Each profile gets its own saves folder so modded rockets can't get wiped in Vanilla.</div>
          </div>
          <button type="button" class="switch-btn ${isolateSaves ? 'on' : ''}" id="sw-isolate-saves" aria-label="Toggle per-profile save isolation"></button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:auto;">
          <div style="font-size:12px;color:var(--text-muted);font-family:var(--mono);">
            ${savesData.saves.length} save${savesData.saves.length === 1 ? '' : 's'} · ${savesData.backups.length} backup${savesData.backups.length === 1 ? '' : 's'}
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn secondary sm" id="btn-settings-backup-now">🛡 Backup Now</button>
            <button class="btn secondary sm" id="btn-settings-manage-backups">Restore / Manage</button>
          </div>
        </div>
      </section>

      <section class="settings-card">
        <h2>KSP Launch Options</h2>
        <p class="settings-sub">Extra options passed to Kerbal Space Program on Launch.</p>
        <div class="setting-row">
          <div>
            <div class="setting-row-title">Borderless Windowed (<code>-popupwindow</code>)</div>
            <div class="setting-row-desc">Instant Alt-Tabbing without your screen flashing black.</div>
          </div>
          <button type="button" class="switch-btn ${launchArgs.borderless ? 'on' : ''}" id="sw-borderless" aria-label="Toggle borderless fullscreen"></button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-row-title">Use DirectX 11 (<code>-force-d3d11</code>)</div>
            <div class="setting-row-desc">Keeps visual mods like Deferred and Parallax stable on Windows.</div>
          </div>
          <button type="button" class="switch-btn ${launchArgs.forceD3d11 ? 'on' : ''}" id="sw-d3d11" aria-label="Toggle force DirectX 11"></button>
        </div>
        <div class="form-field">
          <label for="settings-custom-args">Extra Launch Flags (optional)</label>
          <div style="display:flex;gap:8px;">
            <input class="form-input" id="settings-custom-args" type="text" value="${esc(launchArgs.customArgs || '')}" placeholder="e.g. -single-instance" style="font-family:var(--mono);font-size:12.5px;" />
            <button class="btn primary sm" id="btn-save-launch-args">Save</button>
          </div>
        </div>
        <div class="full-path-pill" id="launch-preview">Launch command: ${esc(buildLaunchPreview())}</div>
      </section>
    </div>

    <section class="settings-card">
      <h2>Profile Switching Mode</h2>
      <p class="settings-sub">Choose how Orbit swaps your GameData folder when switching between modpack profiles.</p>
      <div class="mode-grid">
        <button type="button" class="mode-option ${!isInstant ? 'selected' : ''}" id="mode-ckan">
          <div class="mode-head">
            <span>Space-Saving</span>
            ${!isInstant ? `<span class="pill installed">Active</span>` : ''}
          </div>
          <div class="mode-desc">Removes old mods and installs or extracts the target profile from Orbit's local cache. Uses zero extra disk space; switch speed depends on mod size and drive or download speed.</div>
          <div class="mode-tag">0 extra disk space · Speed varies by mod size</div>
        </button>

        <button type="button" class="mode-option ${isInstant ? 'selected' : ''}" id="mode-instant">
          <div class="mode-head">
            <span>⚡ Instant Swap (Folder Swap)</span>
            ${isInstant ? `<span class="pill installed">Active</span>` : ''}
          </div>
          <div class="mode-desc">Keeps each profile's mod folders saved on the same drive and swaps them instantly. Switches in under 0.1 seconds!</div>
          <div class="mode-tag">Uses extra disk space · &lt; 0.1s switch</div>
        </button>
      </div>
    </section>

    <div class="settings-row-2col">
      <section class="settings-card">
        <h2>KSP Installation Folder</h2>
        <p class="settings-sub">Orbit auto-detects Steam &amp; GOG installs, or enter a custom path.</p>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:auto;">
          <input class="form-input" id="settings-ksp-path" type="text" value="${esc(s.kspPath || '')}" style="flex:1;min-width:200px;font-family:var(--mono);font-size:12px;" />
          <button class="btn secondary sm" id="btn-autodetect-ksp">Auto-Detect</button>
          <button class="btn primary sm" id="btn-save-ksp-path">Save Path</button>
        </div>
      </section>

      <section class="settings-card">
        <h2>Storage &amp; Disk Space</h2>
        <p class="settings-sub">Monitor free space on your KSP drive and manage cached profile folders.</p>
        <div class="storage-grid">
          <div class="meta-box">
            <div class="meta-label">Free Space</div>
            <div class="meta-val">${fmtBytes(s.freeBytes)}</div>
          </div>
          <div class="meta-box">
            <div class="meta-label">GameData</div>
            <div class="meta-val">${fmtBytes(s.gameDataSize)}</div>
          </div>
          <div class="meta-box">
            <div class="meta-label">Profile Stash</div>
            <div class="meta-val">${fmtBytes(s.stashBytes)} (${s.stashedProfiles.length})</div>
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:auto;">
          <button class="btn danger sm" id="btn-clear-stash" ${s.stashBytes === 0 ? 'disabled' : ''}>Clear Cached Profile Folders</button>
        </div>
      </section>
    </div>
  `;

  $('theme-grid').querySelectorAll('[data-theme-pick]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const theme = btn.dataset.themePick;
      applyTheme(theme);
      $('theme-grid').querySelectorAll('[data-theme-pick]').forEach(b => b.classList.toggle('selected', b === btn));
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme }),
      });
      const label = UI_THEMES.find(t => t.id === theme)?.name || theme;
      toast(`Theme changed to ${label}`, 'ok');
    });
  });

  $('btn-open-doctor-from-settings')?.addEventListener('click', () => switchView('doctor'));
  $('btn-tune-parallax-1080p')?.addEventListener('click', async () => {
    const r = await fetch('/api/hardware/tune-1080p', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Tune failed', 'err');
    toast(`Applied 1080p / 6 GB VRAM Parallax Safe Tune (${d.changed} params updated)!`, 'ok');
    fetchSettingsView();
  });

  $('concurrency-pills').querySelectorAll('[data-conc]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const n = parseInt(btn.dataset.conc, 10);
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ downloadConcurrency: n }),
      });
      toast(`Parallel downloads set to ${n}x concurrent threads`, 'ok');
      fetchSettingsView();
    });
  });

  $('sw-auto-backup').addEventListener('click', async () => {
    const next = !autoBackupSaves;
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoBackupSaves: next }),
    });
    toast(next ? 'Auto-backup before profile switch enabled' : 'Auto-backup disabled', 'ok');
    fetchSettingsView();
  });

  $('sw-isolate-saves').addEventListener('click', async () => {
    const next = !isolateSaves;
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isolateSaves: next }),
    });
    toast(next ? 'Per-profile save isolation enabled!' : 'Per-profile save isolation disabled', 'ok');
    fetchSettingsView();
  });

  $('btn-settings-backup-now').addEventListener('click', async () => {
    const r = await fetch('/api/saves/backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Manual Backup' }),
    });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Backup failed', 'err');
    toast(d.backedUp ? `Backed up ${d.backedUp} KSP save${d.backedUp === 1 ? '' : 's'}!` : 'No custom KSP saves found yet', 'ok');
    fetchSettingsView();
  });
  $('btn-settings-manage-backups').addEventListener('click', openSaveBackupsModal);

  const saveLaunchArgsPatch = async patch => {
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ launchArgs: patch }),
    });
    toast('Updated KSP launch options!', 'ok');
    fetchSettingsView();
  };
  $('sw-borderless').addEventListener('click', () => saveLaunchArgsPatch({ borderless: !launchArgs.borderless }));
  $('sw-d3d11').addEventListener('click', () => saveLaunchArgsPatch({ forceD3d11: !launchArgs.forceD3d11 }));
  $('btn-save-launch-args').addEventListener('click', () => saveLaunchArgsPatch({ customArgs: $('settings-custom-args').value }));

  $('btn-check-app-update').addEventListener('click', () => checkAppUpdateAndPrompt(true));

  $('btn-autodetect-ksp').addEventListener('click', async () => {
    const r = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoDetectKsp: true }),
    });
    const d = await r.json();
    if (r.ok) {
      toast(`Detected KSP at ${d.kspPath}`, 'ok');
      await fetchStatus();
      fetchSettingsView();
    } else {
      toast(d.error || 'Could not auto-detect KSP', 'err');
    }
  });

  $('btn-save-ksp-path').addEventListener('click', async () => {
    const kspPath = $('settings-ksp-path').value.trim();
    const r = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kspPath }),
    });
    const d = await r.json();
    if (r.ok) {
      toast('Saved KSP installation folder!', 'ok');
      await fetchStatus();
      fetchSettingsView();
    } else {
      toast(d.error || 'Invalid KSP folder', 'err');
    }
  });

  $('mode-ckan').addEventListener('click', async () => {
    if (!isInstant) return;
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ switchMode: 'ckan' }),
    });
    toast('Switched to Space-Saving mode', 'ok');
    fetchSettingsView();
  });

  $('mode-instant').addEventListener('click', () => {
    if (isInstant) return;
    $('modal-icon').textContent = '⚠';
    $('modal-title').textContent = 'Enable Instant Swap?';
    $('modal-sub').textContent = 'Heads up — Instant Swap uses more disk space.';
    $('modal-body').innerHTML = `
      <div class="conflict-item" style="border-color:rgba(251,191,36,0.4)">
        <div><strong>Extra SSD Space Required</strong></div>
        <div class="conflict-reason">Instant Swap keeps each switched profile's extracted mod folders in <code>OrbitProfiles</code> so switching back takes under 0.1 seconds. Heavy visual modpacks can use <strong>${fmtBytes(s.gameDataSize)}</strong> each.</div>
      </div>
      <div class="modal-note">
        You currently have <strong>${fmtBytes(s.freeBytes)}</strong> free on your KSP drive. You can turn this off or click <em>Clear Cached Profile Folders</em> anytime to reclaim all space.
      </div>
    `;
    $('modal-footer').innerHTML = `
      <button class="btn secondary" id="modal-cancel">Cancel</button>
      <button class="btn primary" id="modal-enable-instant">⚡ Enable Instant Swap</button>
    `;
    $('modal-cancel').addEventListener('click', closeModal);
    $('modal-enable-instant').addEventListener('click', async () => {
      closeModal();
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ switchMode: 'instant' }),
      });
      toast('⚡ Instant Swap enabled! Switching profiles is now < 0.1s.', 'ok');
      fetchSettingsView();
    });
    $('modal-backdrop').classList.remove('hidden');
  });

  $('btn-clear-stash').addEventListener('click', async () => {
    const r = await fetch('/api/settings/clear-stash', { method: 'POST' });
    if (r.ok) {
      toast('Cleared cached profile folders and reclaimed disk space!', 'ok');
      fetchSettingsView();
    }
  });
}

// ---------- Modals & CKAN Action Runner ----------

function closeModal() {
  $('modal-backdrop').classList.add('hidden');
}

function showConflictModal(requestedMods, conflicts) {
  const uniqueRemoveIds = [...new Set(conflicts.map(c => c.conflictsWithId))];
  const uniqueRemoveNames = [...new Set(conflicts.map(c => c.conflictsWithName))];
  $('modal-icon').textContent = '⚠';
  $('modal-title').textContent = 'Mod Conflict Detected';
  $('modal-sub').textContent = 'CKAN prevented a conflict with your currently installed mods.';
  $('modal-body').innerHTML = `
    ${conflicts.map(c => `
      <div class="conflict-item">
        <div><strong>${esc(c.modName)}</strong> conflicts with installed <span class="conflict-target">${esc(c.conflictsWithName)}</span></div>
        <div class="conflict-reason">${esc(c.reason)}</div>
      </div>
    `).join('')}
    <div class="modal-note">Nothing has been changed yet. Cancel safely, or remove <strong>${esc(uniqueRemoveNames.join(', '))}</strong> and install your new mod.</div>
  `;
  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-cancel">Cancel (Keep Current)</button>
    <button class="btn danger" id="modal-replace">Remove Conflicting &amp; Install</button>
  `;
  $('modal-cancel').addEventListener('click', closeModal);
  $('modal-replace').addEventListener('click', () => {
    closeModal();
    runCkanAction('remove', uniqueRemoveIds, {
      skipConflictCheck: true,
      skipProfilePicker: true,
      onSuccess: () => runCkanAction('install', requestedMods, { skipConflictCheck: true, skipProfilePicker: true }),
    });
  });
  $('modal-backdrop').classList.remove('hidden');
}

function showErrorModal(title, logText) {
  const lines = logText.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('Warning: CKAN is running as') && !l.startsWith('> ckan.exe'));
  const relevant = lines.filter(l => /conflict|cannot|error|oh no|too many|depend|incompatible|not found|failed/i.test(l));
  const summaryLines = (relevant.length ? relevant : lines.slice(-6)).slice(0, 8);
  $('modal-icon').textContent = '✕';
  $('modal-title').textContent = `${title} Stopped`;
  $('modal-sub').textContent = 'CKAN refused to make unsafe changes to your GameData folder.';
  $('modal-body').innerHTML = `
    <div class="conflict-item"><div style="white-space:pre-wrap;font-family:var(--mono);font-size:12px;color:#fecaca;">${esc(summaryLines.join('\n') || 'CKAN exited with an error.')}</div></div>
    <div class="modal-note">Your KSP install is still safe — CKAN automatically rolls back failed operations.</div>
  `;
  $('modal-footer').innerHTML = `<button class="btn primary" id="modal-ok">Got it</button>`;
  $('modal-ok').addEventListener('click', closeModal);
  $('modal-backdrop').classList.remove('hidden');
}

async function openInstallProfilePicker(mods) {
  const res = await fetch('/api/profiles');
  const { profiles = [] } = await res.json();

  // If no profiles exist yet, install directly as before
  if (!profiles.length) {
    return runCkanAction('install', mods, { skipProfilePicker: true });
  }

  const activeProf = profiles.find(p => p.diff?.isExactMatch) || null;
  let selectedId = activeProf ? activeProf.id : profiles[0].id;

  const renderModal = () => {
    const sel = profiles.find(p => p.id === selectedId);
    const isSelActive = Boolean(sel && sel.diff?.isExactMatch);

    $('modal-icon').textContent = '📦';
    $('modal-title').textContent = `Install ${mods.length === 1 ? mods[0] : `${mods.length} mods`} to Profile`;
    $('modal-sub').textContent = 'Choose which modpack profile should receive this mod.';

    $('modal-body').innerHTML = `
      <div class="prof-pick-list" id="prof-pick-list">
        ${profiles.map(p => {
          const isAct = Boolean(p.diff?.isExactMatch);
          const isSel = p.id === selectedId;
          return `
            <button type="button" class="prof-pick-item ${isSel ? 'selected' : ''}" data-pick-id="${esc(p.id)}">
              <div class="prof-pick-left">
                <span class="prof-pick-dot" style="background:${esc(p.color || '#7dd3fc')}"></span>
                <div>
                  <div class="prof-pick-name">${esc(p.name)}</div>
                  <div class="prof-pick-meta">${p.explicitCount ?? (p.mods || []).length} mods · ${fmtBytes(p.totalSize)}</div>
                </div>
              </div>
              ${isAct ? `<span class="pill installed">Active</span>` : `<span class="mini-tag">Saved</span>`}
            </button>
          `;
        }).join('')}
      </div>
      <div class="modal-note">
        ${isSelActive
          ? `Installs into KSP now and automatically updates <strong>${esc(sel.name)}</strong> so its mod count stays in sync.`
          : `Adds to <strong>${esc(sel?.name || 'profile')}</strong> without touching your currently active KSP setup (or click <em>Switch &amp; Install</em> to activate it now).`
        }
      </div>
    `;

    $('modal-footer').innerHTML = `
      <button class="btn secondary" id="modal-cancel">Cancel</button>
      ${isSelActive
        ? `<button class="btn primary" id="modal-confirm-pick">Install to "${esc(sel.name)}"</button>`
        : `<button class="btn secondary" id="modal-add-only">Add to Profile</button>
           <button class="btn primary" id="modal-switch-install">Switch &amp; Install Now</button>`
      }
    `;

    $('prof-pick-list').querySelectorAll('[data-pick-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedId = btn.dataset.pickId;
        renderModal();
      });
    });

    $('modal-cancel').addEventListener('click', closeModal);

    // Install into currently active profile (check conflicts first, then auto-sync profile!)
    $('modal-confirm-pick')?.addEventListener('click', async () => {
      closeModal();
      await runCkanAction('install', mods, {
        skipProfilePicker: true,
        onSuccess: async () => {
          await fetch(`/api/profiles/${encodeURIComponent(sel.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ snapshotCurrent: true }),
          });
          await fetchStatus();
          if (uiState.view === 'profiles') await fetchProfiles();
        },
      });
    });

    // Add directly to an inactive profile without switching KSP
    $('modal-add-only')?.addEventListener('click', async () => {
      closeModal();
      const r = await fetch(`/api/profiles/${encodeURIComponent(sel.id)}/add-mods`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mods }),
      });
      if (!r.ok) return toast('Failed to add mod to profile', 'err');
      toast(`Added to "${sel.name}"!`, 'ok');
      await fetchStatus();
      if (uiState.view === 'profiles') await fetchProfiles();
    });

    // Add to inactive profile AND immediately switch to it
    $('modal-switch-install')?.addEventListener('click', async () => {
      closeModal();
      const r = await fetch(`/api/profiles/${encodeURIComponent(sel.id)}/add-mods`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mods }),
      });
      if (!r.ok) return toast('Failed to update profile', 'err');
      const { profile: updatedProf } = await r.json();
      await activateProfile(updatedProf);
    });
  };

  renderModal();
  $('modal-backdrop').classList.remove('hidden');
}

async function runCkanAction(type, mods = [], opts = {}) {
  if (uiState.busy) return toast('Another Orbit task is already running', 'err');

  // Hardware / VRAM Guard: warn before installing 4K/8K texture packs on <= 6 GB VRAM GPUs
  if (type === 'install' && mods.length && !opts.skipVramGuard) {
    const hw = uiState.hardware;
    const heavy = mods.filter(id => /(4k|8k|8192|16k)/i.test(id));
    if (hw?.vramGB > 0 && hw.vramGB <= 6.5 && heavy.length) {
      return showVramGuardModal(mods, heavy, hw, opts);
    }
  }

  // Show Install-to-Profile picker first when installing
  if (type === 'install' && mods.length && !opts.skipProfilePicker) {
    return openInstallProfilePicker(mods);
  }

  if (type === 'install' && mods.length && !opts.skipConflictCheck) {
    try {
      const chk = await fetch('/api/check-conflicts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mods }),
      });
      if (chk.ok) {
        const { conflicts } = await chk.json();
        if (conflicts && conflicts.length) { showConflictModal(mods, conflicts); return; }
      }
    } catch {}
  }

  // If removing a mod while an active profile matches current KSP, auto-sync that profile after removal
  let onSuccessCb = opts.onSuccess || null;
  if (type === 'remove' && mods.length && !onSuccessCb) {
    try {
      const pr = await fetch('/api/profiles');
      const { profiles = [] } = await pr.json();
      const act = profiles.find(p => p.diff?.isExactMatch);
      if (act) {
        onSuccessCb = async () => {
          await fetch(`/api/profiles/${encodeURIComponent(act.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ snapshotCurrent: true }),
          });
          await fetchStatus();
          if (uiState.view === 'profiles') await fetchProfiles();
        };
      }
    } catch {}
  }

  try {
    const res = await fetch('/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, mods }),
    });
    const data = await res.json();
    if (!res.ok) return toast(data.error || 'Action failed', 'err');
    attachJobStream(data.jobId, data.title, onSuccessCb);
  } catch (e) {
    toast(`Network error: ${e.message}`, 'err');
  }
}

function attachJobStream(jobId, title, onSuccess = null) {
  uiState.busy = true;
  uiState.activeJobId = jobId;
  uiState.activeQueue = [];
  const bar = $('activity-bar');
  const log = $('activity-log');
  const spinner = $('activity-spinner');
  const closeBtn = $('activity-close');
  const cancelBtn = $('activity-cancel');
  const queueBtn = $('activity-queue-btn');

  bar.classList.remove('hidden');
  closeBtn.classList.add('hidden');
  cancelBtn.classList.remove('hidden');
  cancelBtn.disabled = false;
  cancelBtn.textContent = 'Cancel';
  queueBtn.classList.add('hidden');
  $('btn-open-queue').classList.add('hidden');
  $('queue-drawer-cancel').classList.remove('hidden');
  spinner.className = 'spinner';
  $('activity-title').textContent = title;
  $('activity-pct').textContent = 'Starting...';
  $('progress-fill').style.width = '8%';
  log.textContent = '';

  const startMs = Date.now();
  let realPct = 0;
  let displayPct = 8;
  let dlSpeedBps = 0;
  let dlEtaSec = null;
  let dlDownloaded = 0;
  let dlTotal = 0;

  const renderActivityStats = () => {
    const elapsedSec = (Date.now() - startMs) / 1000;
    const parts = [];
    if (realPct > 0) parts.push(`${realPct}%`);
    if (dlSpeedBps > 0) parts.push(fmtSpeed(dlSpeedBps));
    if (dlDownloaded > 0 && dlTotal > 0) parts.push(`${fmtBytes(dlDownloaded)} / ${fmtBytes(dlTotal)}`);
    if (dlEtaSec !== null && dlEtaSec > 0) parts.push(`~${fmtDuration(dlEtaSec)} left`);
    parts.push(fmtDuration(elapsedSec));
    $('activity-pct').textContent = parts.join(' · ');
  };

  // Smooth perceived-progress ticker while engine boots / downloads / extracts
  const ticker = setInterval(() => {
    if (realPct > displayPct) {
      displayPct = realPct;
    } else if (displayPct < 88) {
      displayPct = Math.min(88, displayPct + (realPct === 0 ? 1.8 : 0.35));
    }
    $('progress-fill').style.width = `${Math.round(displayPct)}%`;
    renderActivityStats();
  }, 250);

  const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/stream`);
  es.addEventListener('queue', e => {
    const { items = [] } = JSON.parse(e.data);
    uiState.activeQueue = items;
    if (items.length) {
      queueBtn.classList.remove('hidden');
      queueBtn.textContent = `Queue (${items.length})`;
      $('btn-open-queue').classList.remove('hidden');
      $('top-queue-count').textContent = String(items.length);
      renderQueueDrawer(title);
    }
  });
  es.addEventListener('log', e => {
    const line = JSON.parse(e.data).line;
    log.textContent += line + '\n';
    log.scrollTop = log.scrollHeight;
    if (/^Removing /i.test(line)) {
      dlSpeedBps = 0; dlEtaSec = null; dlDownloaded = 0; dlTotal = 0;
      $('activity-title').textContent = `${title} — ${line.replace(/\.\.\.$/, '')}`;
    } else if (/^Installing /i.test(line)) {
      dlSpeedBps = 0; dlEtaSec = null; dlDownloaded = 0; dlTotal = 0;
      $('activity-title').textContent = `${title} — ${line.replace(/\.\.\.$/, '')}`;
    } else if (/^Downloading /i.test(line)) {
      $('activity-title').textContent = `${title} — ${line.replace(/\.\.\.$/, '')}`;
    } else if (/^Committing /i.test(line)) {
      dlSpeedBps = 0; dlEtaSec = null; dlDownloaded = 0; dlTotal = 0;
      $('activity-title').textContent = `${title} — Finalizing GameData...`;
    }
  });
  es.addEventListener('progress', e => {
    const d = JSON.parse(e.data);
    realPct = Math.max(realPct, d.progress || 0);
    if (d.speedBps !== undefined) dlSpeedBps = d.speedBps;
    if (d.etaSec !== undefined) dlEtaSec = d.etaSec;
    if (d.downloadedBytes !== undefined) dlDownloaded = d.downloadedBytes;
    if (d.totalBytes !== undefined) dlTotal = d.totalBytes;
    renderActivityStats();
  });
  es.addEventListener('done', async e => {
    clearInterval(ticker);
    es.close();
    const { status, exitCode } = JSON.parse(e.data);
    const totalSec = (Date.now() - startMs) / 1000;
    const totalStr = fmtDuration(totalSec, true);
    uiState.busy = false;
    uiState.activeJobId = null;
    closeBtn.classList.remove('hidden');
    cancelBtn.classList.add('hidden');
    $('queue-drawer-cancel').classList.add('hidden');
    $('activity-title').textContent = title;
    if (status === 'done') {
      spinner.className = 'spinner done';
      $('activity-pct').textContent = `Done in ${totalStr}`;
      $('progress-fill').style.width = '100%';
      toast(`${title} — done in ${totalStr}!`, 'ok');
    } else if (status === 'cancelled') {
      spinner.className = 'spinner error';
      $('activity-pct').textContent = `Cancelled`;
      toast(`Cancelled: ${title}`, 'ok');
    } else {
      spinner.className = 'spinner error';
      $('activity-pct').textContent = `Exit ${exitCode}`;
      log.classList.remove('hidden');
      $('activity-expand-label').textContent = 'Hide Log ▼';
      toast(`${title} stopped`, 'err');
      showErrorModal(title, log.textContent);
    }
    renderQueueDrawer(title);
    // Auto-clear finished / cancelled download queue so completed mods never pile up
    if (status === 'done' || status === 'cancelled') {
      setTimeout(() => {
        if (!uiState.busy) {
          uiState.activeQueue = [];
          $('btn-open-queue').classList.add('hidden');
          $('activity-queue-btn').classList.add('hidden');
          $('top-queue-count').textContent = '0';
          renderQueueDrawer();
          if ($('queue-drawer').classList.contains('open')) closeQueueDrawer();
        }
      }, 2200);
    }
    await fetchStatus();
    if (uiState.view === 'dashboard') await loadDashboard(); else await fetchMods();
    if (uiState.openDetailId) openModDetail(uiState.openDetailId);
    if (status === 'done' && typeof onSuccess === 'function') onSuccess();
  });
  es.onerror = () => { clearInterval(ticker); es.close(); uiState.busy = false; uiState.activeJobId = null; closeBtn.classList.remove('hidden'); cancelBtn.classList.add('hidden'); };
}

// ---------- Toggle Enable/Disable, Bulk Mode, VRAM Guard, Queue Drawer ----------

async function toggleSingleMod(modId, enabled) {
  const r = await fetch(`/api/mods/${encodeURIComponent(modId)}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  const d = await r.json();
  if (!r.ok) return toast(d.error || 'Could not toggle mod', 'err');
  toast(enabled ? `Enabled ${modId} (${d.movedCount} files restored)` : `Paused ${modId} without deleting`, 'ok');
  await fetchStatus();
  if (uiState.view === 'dashboard') await loadDashboard(); else await fetchMods();
  if (uiState.openDetailId === modId) openModDetail(modId);
}

function renderBulkBar() {
  const bar = $('bulk-bar');
  const count = uiState.bulkSelected.size;
  if (!uiState.bulkMode || count === 0) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  $('bulk-count').textContent = `${count} mod${count === 1 ? '' : 's'} selected`;
  const actions = $('bulk-actions');
  const ids = [...uiState.bulkSelected];

  if (uiState.view === 'installed') {
    actions.innerHTML = `
      <button class="btn secondary sm" id="bulk-pause">⏸ Disable</button>
      <button class="btn secondary sm" id="bulk-resume">▶ Enable</button>
      <button class="btn danger sm" id="bulk-remove">Remove (${count})</button>
    `;
    $('bulk-pause').addEventListener('click', async () => {
      const r = await fetch('/api/mods/bulk-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mods: ids, enabled: false }),
      });
      const d = await r.json();
      if (!r.ok) return toast(d.error || 'Failed', 'err');
      toast(`Disabled ${d.count} mod${d.count === 1 ? '' : 's'}`, 'ok');
      uiState.bulkSelected.clear();
      await fetchStatus();
      await fetchMods();
    });
    $('bulk-resume').addEventListener('click', async () => {
      const r = await fetch('/api/mods/bulk-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mods: ids, enabled: true }),
      });
      const d = await r.json();
      if (!r.ok) return toast(d.error || 'Failed', 'err');
      toast(`Enabled ${d.count} mod${d.count === 1 ? '' : 's'}`, 'ok');
      uiState.bulkSelected.clear();
      await fetchStatus();
      await fetchMods();
    });
    $('bulk-remove').addEventListener('click', () => {
      uiState.bulkMode = false;
      uiState.bulkSelected.clear();
      renderBulkBar();
      runCkanAction('remove', ids);
    });
  } else {
    actions.innerHTML = `
      <button class="btn primary sm" id="bulk-install">Install / Add to Profile (${count})</button>
    `;
    $('bulk-install').addEventListener('click', () => {
      uiState.bulkMode = false;
      uiState.bulkSelected.clear();
      renderBulkBar();
      runCkanAction('install', ids);
    });
  }
}

function showVramGuardModal(allMods, heavyMods, hw, opts) {
  $('modal-icon').textContent = '⚠';
  $('modal-title').textContent = 'VRAM Guard Warning';
  $('modal-sub').textContent = `Detected ${hw.gpuName} (${hw.vramGB} GB VRAM)`;
  $('modal-body').innerHTML = `
    <div class="conflict-item" style="border-color:rgba(251,191,36,0.5)">
      <div><strong>High-VRAM 4K/8K pack detected:</strong> ${esc(heavyMods.join(', '))}</div>
      <div class="conflict-reason">On a ${hw.vramGB} GB VRAM GPU, 4K/8K texture packs often trigger <code>GPU readback error</code> freezes in KSP. A 2K texture pack gives virtually identical visuals at 1080p with rock-solid FPS!</div>
    </div>
    <div class="modal-note">You can cancel and pick the 2K version instead, or proceed anyway if you want to test it.</div>
  `;
  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-cancel">Cancel (Safer)</button>
    <button class="btn amber" id="modal-vram-proceed">Install Anyway</button>
  `;
  $('modal-cancel').addEventListener('click', closeModal);
  $('modal-vram-proceed').addEventListener('click', () => {
    closeModal();
    runCkanAction('install', allMods, { ...opts, skipVramGuard: true });
  });
  $('modal-backdrop').classList.remove('hidden');
}

function openQueueDrawer() {
  renderQueueDrawer();
  requestAnimationFrame(() => {
    $('queue-backdrop').classList.add('open');
    $('queue-drawer').classList.add('open');
  });
}

function closeQueueDrawer() {
  $('queue-backdrop').classList.remove('open');
  $('queue-drawer').classList.remove('open');
}

function renderQueueDrawer(title = '') {
  const items = uiState.activeQueue || [];
  const doneCount = items.filter(i => i.status === 'done').length;
  const sub = $('queue-drawer-sub');
  if (sub) {
    sub.textContent = items.length
      ? `${doneCount}/${items.length} completed${title ? ` · ${title}` : ''}`
      : 'No active downloads';
  }
  const body = $('queue-drawer-body');
  if (!body) return;
  if (!items.length) {
    body.innerHTML = `<div class="empty-state"><h3>Queue is empty</h3><p>Start installing a mod or modpack to track parallel downloads here.</p></div>`;
    return;
  }

  const pillMap = {
    queued: ['dep', 'Queued'],
    downloading: ['update', 'Downloading'],
    downloaded: ['installed', 'Ready'],
    cached: ['installed', 'Cached'],
    extracting: ['official', 'Extracting'],
    done: ['installed', '✓ Done'],
    error: ['incompat', 'Failed'],
    cancelled: ['incompat', 'Cancelled'],
  };

  body.innerHTML = items.map(it => {
    const [cls, label] = pillMap[it.status] || ['dep', it.status];
    const barCls = it.status === 'done' || it.status === 'cached' ? 'done' : (it.status === 'error' || it.status === 'cancelled' ? 'error' : '');
    const rightMeta = it.status === 'downloading' && it.speedBps
      ? `${fmtSpeed(it.speedBps)}${it.etaSec ? ` · ~${fmtDuration(it.etaSec)}` : ''}`
      : `${it.pct}%`;
    return `
      <div class="queue-item">
        <div class="queue-item-head">
          <div class="queue-item-name" title="${esc(it.name)}">${esc(it.name)}</div>
          <span class="pill ${cls}">${label}</span>
        </div>
        <div class="queue-bar"><div class="queue-bar-fill ${barCls}" style="width:${it.pct}%"></div></div>
        <div class="queue-item-meta">
          <span>${it.totalBytes ? `${fmtBytes(it.downloadedBytes)} / ${fmtBytes(it.totalBytes)}` : esc(it.version || '')}</span>
          <span>${rightMeta}</span>
        </div>
      </div>
    `;
  }).join('');
}

async function cancelActiveJob() {
  if (!uiState.activeJobId) return;
  const btn = $('activity-cancel');
  if (btn) { btn.disabled = true; btn.textContent = 'Cancelling...'; }
  try {
    await fetch(`/api/jobs/${encodeURIComponent(uiState.activeJobId)}/cancel`, { method: 'POST' });
  } catch {}
}

// ---------- Guides View (Split Nav + Visual Guides + YouTube Videos + Reddit Infographics) ----------

function ytCardHtml(videoId, title, channel) {
  return `
    <a class="yt-card" href="https://www.youtube.com/watch?v=${esc(videoId)}" target="_blank" rel="noreferrer">
      <div class="yt-thumb">
        <img src="https://i.ytimg.com/vi/${esc(videoId)}/hqdefault.jpg" alt="${esc(title)}" loading="lazy" draggable="false" />
        <div class="yt-play-badge">▶</div>
      </div>
      <div class="yt-info">
        <div class="yt-title">${esc(title)}</div>
        <div class="yt-author">YouTube · ${esc(channel)} ↗</div>
      </div>
    </a>
  `;
}

const GUIDES_CATALOG = [
  {
    id: 'reaching-orbit',
    group: 'KSP Flight Guides',
    icon: '🚀',
    title: 'Reaching Kerbin Orbit',
    summary: 'Master the gravity turn and get into a clean 80 km Kerbin orbit every time — zero wiki wall-of-text.',
    videos: [
      { id: 'tgPr4q5tj-Q', title: 'KSP 101: Construction, Piloting & Orbiting', channel: 'Scott Manley' },
    ],
    resources: [
      { icon: '🗺️', label: 'Reddit Dark-Mode Delta-V & Cheat Sheet', url: 'https://www.reddit.com/r/KerbalSpaceProgram/comments/gmcd56/updated_night_deltav_map_w_transfer_windows_and/' },
      { icon: '🎓', label: 'r/KerbalAcademy (Ask & Visual Guides)', url: 'https://www.reddit.com/r/KerbalAcademy/' },
    ],
    content: `
      <div class="guide-callout"><strong>Target Rocket Stats:</strong> Pack at least <strong>3,400 m/s</strong> of Delta-V and a launchpad Thrust-to-Weight Ratio (TWR) between <strong>1.3 and 1.6</strong>.</div>
      <h3>5-Step Gravity Turn</h3>
      <ol class="guide-steps">
        <li><span class="guide-step-num">1</span><div><strong>SAS On (T) &amp; Full Throttle (Z):</strong> Launch straight up until speed hits ~80–100 m/s.</div></li>
        <li><span class="guide-step-num">2</span><div><strong>Tilt East (D key → 90° heading):</strong> Gently pitch 5–10° east, then click SAS <strong>Prograde</strong> so the rocket curves over smoothly on its own.</div></li>
        <li><span class="guide-step-num">3</span><div><strong>Pass 45° around 10–12 km:</strong> Watch your <strong>Apoapsis (Ap)</strong> rise in Map View (M).</div></li>
        <li><span class="guide-step-num">4</span><div><strong>Cut Engines at 80 km Ap (X key):</strong> Coast above 70 km, drop a maneuver node at Ap, and pull Prograde until Periapsis (Pe) is above 75 km.</div></li>
        <li><span class="guide-step-num">5</span><div><strong>Circularize:</strong> Start burning halfway before Ap (e.g. 15s before Ap for a 30s burn). You're in orbit!</div></li>
      </ol>
    `,
  },
  {
    id: 'mun-minmus',
    group: 'KSP Flight Guides',
    icon: '🌑',
    title: 'Landing on the Mun & Minmus',
    summary: 'Transfer to a moon, touch down gently without tipping over, and bring your Kerbals home.',
    videos: [
      { id: 'kMmiVegFTqU', title: 'How to do your FIRST MUN LANDING! (Science Mode)', channel: 'Matt Lowne' },
      { id: 'eVPMTQfOvYQ', title: 'KSP 101: Getting To & Landing On Moons', channel: 'Scott Manley' },
    ],
    resources: [
      { icon: '🗺️', label: 'Reddit Dark-Mode Delta-V Map', url: 'https://www.reddit.com/r/KerbalSpaceProgram/comments/gmcd56/updated_night_deltav_map_w_transfer_windows_and/' },
    ],
    content: `
      <div class="guide-callout"><strong>Secret Tip:</strong> <strong>Minmus</strong> is actually <em>easier</em> than the Mun! Its gravity is tiny, it takes less fuel overall, and its frozen mint flats are completely flat for landing.</div>
      <h3>Transfer, Land &amp; Return</h3>
      <ol class="guide-steps">
        <li><span class="guide-step-num">1</span><div><strong>Transfer Burn (~860 m/s Mun / ~930 m/s Minmus):</strong> From an 80 km Kerbin orbit, wait until the Mun rises over Kerbin's horizon ahead of your ship, then burn Prograde until you get an encounter.</div></li>
        <li><span class="guide-step-num">2</span><div><strong>Capture (~300 m/s):</strong> Inside the Mun's gravity, burn <strong>Retrograde</strong> at Periapsis to settle into a 15–25 km orbit.</div></li>
        <li><span class="guide-step-num">3</span><div><strong>Land Gently (~580 m/s):</strong> Switch speed to <strong>Surface</strong> mode and lock SAS to <strong>Retrograde</strong>. Kill sideways drift first, then touch down under 5 m/s.</div></li>
        <li><span class="guide-step-num">4</span><div><strong>Fly Home (~860 m/s):</strong> Launch east into a 15 km Mun orbit, then burn out behind the Mun's orbit so your Kerbin Periapsis drops to <strong>32 km</strong> for safe heatshield reentry!</div></li>
      </ol>
    `,
  },
  {
    id: 'docking',
    group: 'KSP Flight Guides',
    icon: '🛰️',
    title: 'Orbital Rendezvous & Docking',
    summary: 'Match orbits, pull up right next to your space station, and dock cleanly with RCS.',
    videos: [
      { id: 'toulv4suzNw', title: 'Apollo-Style HOW TO DOCK Walkthrough!', channel: 'Matt Lowne' },
      { id: 'AHkY3FusJIQ', title: 'Orbital Rendezvous & Docking Tutorial', channel: 'Scott Manley' },
    ],
    resources: [
      { icon: '🖼️', label: 'Reddit Legendary Illustrated Docking Infographic', url: 'https://www.reddit.com/r/KerbalSpaceProgram/comments/4d4l10/the_most_useful_infographic_ive_ever_seen_orbital/' },
    ],
    content: `
      <h3>The 5 Rules of Stress-Free Docking</h3>
      <ol class="guide-steps">
        <li><span class="guide-step-num">1</span><div><strong>Match Tilt (0.0°):</strong> Click target in Map View → <em>Set as Target</em>. Burn Normal / Anti-Normal at AN or DN until inclination hits <strong>0.0°</strong>.</div></li>
        <li><span class="guide-step-num">2</span><div><strong>Catch Up or Wait:</strong> Lower orbit = faster (catch up). Higher orbit = slower (let target catch you).</div></li>
        <li><span class="guide-step-num">3</span><div><strong>Get Close (&lt; 2 km):</strong> Pull a maneuver node until the pink closest-approach arrows are under 1–2 km.</div></li>
        <li><span class="guide-step-num">4</span><div><strong>Zero Relative Speed:</strong> Click the speed display until it says <strong>Target</strong>. At closest approach, burn <strong>Retrograde</strong> until it reads <code>0.0 m/s</code>.</div></li>
        <li><span class="guide-step-num">5</span><div><strong>Final Dock with RCS:</strong> Right-click your port → <em>Control From Here</em>, target port → <em>Set as Target</em>. Use <strong>H/N</strong> (forward/back) and <strong>I/J/K/L</strong> (up/left/down/right) at 0.3 m/s!</div></li>
      </ol>
    `,
  },
  {
    id: 'interplanetary',
    group: 'KSP Flight Guides',
    icon: '🪐',
    title: 'Duna & Interplanetary Trips',
    summary: 'Hit the right launch window, aerobrake in Duna’s atmosphere, and land without doing math.',
    videos: [
      { id: '2jutM3MMGeQ', title: 'How To LAND On DUNA In KSP — The Easy Way', channel: 'YouTube Guide' },
      { id: 'Tew2pYY-qZY', title: 'Conquering the DUNA SYSTEM For the First Time!', channel: 'Matt Lowne' },
      { id: 'spoQq4f5fdQ', title: 'Duna & Ike First Landing (Beginner Series)', channel: 'Marcus House' },
    ],
    resources: [
      { icon: '🗺️', label: 'Reddit Dark-Mode Delta-V + Transfer Angles Map', url: 'https://www.reddit.com/r/KerbalSpaceProgram/comments/gmcd56/updated_night_deltav_map_w_transfer_windows_and/' },
    ],
    content: `
      <div class="guide-callout"><strong>Never Leave Randomly:</strong> Waiting for a launch window saves 3x–5x fuel! Use the interactive <strong>Launch Window Planner</strong> right below in the left menu.</div>
      <h3>Easy Duna Trip</h3>
      <ol class="guide-steps">
        <li><span class="guide-step-num">1</span><div><strong>Wait for Duna Window:</strong> Leave when Duna is ~<strong>44° ahead</strong> of Kerbin around the Sun (around Year 1, Day 236).</div></li>
        <li><span class="guide-step-num">2</span><div><strong>Ejection Burn (~1,080 m/s):</strong> Burn from a low 80 km Kerbin orbit escaping parallel to Kerbin's travel direction.</div></li>
        <li><span class="guide-step-num">3</span><div><strong>Mid-Course Tweak:</strong> Halfway there, make a tiny burn to set your Duna Periapsis to <strong>14–16 km</strong>.</div></li>
        <li><span class="guide-step-num">4</span><div><strong>Parachutes + Tiny Burn:</strong> Duna's thin air slows you down a lot, so pack drogues + main chutes and tap your engine right before touchdown.</div></li>
      </ol>
    `,
  },
  {
    id: 'delta-v-map',
    group: 'Cheat Sheets & Tools',
    icon: '📊',
    title: 'Delta-V Cheat Sheet & Map',
    summary: 'Quick fuel numbers for every major planet & moon + link to the Reddit dark-mode subway map.',
    resources: [
      { icon: '🗺️', label: 'Open Reddit Dark-Mode Delta-V Subway Map', url: 'https://www.reddit.com/r/KerbalSpaceProgram/comments/gmcd56/updated_night_deltav_map_w_transfer_windows_and/' },
      { icon: '💻', label: 'Community Delta-V Map (GitHub)', url: 'https://github.com/Soulshkin/KSP_DeltaV_Map' },
    ],
    content: `
      <p>Pack these Delta-V totals in the VAB (always add <strong>10–15% extra margin</strong> for safety):</p>
      <table class="dv-table">
        <thead>
          <tr><th>Destination</th><th>One-Way (Land)</th><th>Round-Trip (Back Home)</th><th>Quick Tip</th></tr>
        </thead>
        <tbody>
          <tr><td><strong>Low Kerbin Orbit (80 km)</strong></td><td class="mono">3,400 m/s</td><td class="mono">3,500 m/s</td><td>~100 m/s deorbit burn</td></tr>
          <tr><td><strong>Mun</strong></td><td class="mono">5,150 m/s</td><td class="mono">6,100 m/s</td><td>Aerobrake at Kerbin (32 km Pe)</td></tr>
          <tr><td><strong>Minmus</strong></td><td class="mono">4,670 m/s</td><td class="mono">5,100 m/s</td><td>Easiest moon to land on!</td></tr>
          <tr><td><strong>Duna</strong></td><td class="mono">5,500 m/s</td><td class="mono">7,500 m/s</td><td>Chutes + aerobraking save ~1,400 m/s</td></tr>
          <tr><td><strong>Ike</strong></td><td class="mono">5,300 m/s</td><td class="mono">6,500 m/s</td><td>Great refueling stop near Duna</td></tr>
          <tr><td><strong>Gilly (Eve Moon)</strong></td><td class="mono">5,900 m/s</td><td class="mono">6,900 m/s</td><td>Micro-gravity — tiny lander works</td></tr>
          <tr><td><strong>Eve (Surface Return)</strong></td><td class="mono">5,000 m/s</td><td class="mono">14,500+ m/s</td><td>Final boss — 8,000 m/s just to reach orbit</td></tr>
          <tr><td><strong>Laythe (Jool Moon)</strong></td><td class="mono">6,800 m/s</td><td class="mono">10,500 m/s</td><td>Oxygen air — jet engines work!</td></tr>
        </tbody>
      </table>
      <div class="guide-callout" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <span><strong>Pro Tip:</strong> Want the visual Delta-V map inside KSP itself (no Alt-Tabbing)? Install <em>Community Delta-V Maps</em> from the Mods Store!</span>
        <button class="btn primary sm" data-guide-search="Delta-V">Find in Mods Store →</button>
      </div>
    `,
  },
  {
    id: 'transfer-planner',
    group: 'Cheat Sheets & Tools',
    icon: '🧭',
    title: 'Launch Window Planner',
    summary: 'Interactive interplanetary transfer calculator loaded right inside Orbit — pick origin, destination, and go.',
    webUrl: 'https://alexmoon.github.io/ksp/',
    webLabel: 'alexmoon.github.io/ksp',
    defaultWeb: true,
    content: `
      <p>Calculate exact departure dates, ejection angles, and Delta-V plots for every planet in Kerbal Space Program.</p>
      <div class="guide-callout">Click <strong>Live Tool</strong> above to use the planner inside Orbit, or <strong>Open in Browser ↗</strong> to pop it out.</div>
    `,
  },
  {
    id: 'visual-mods-fps',
    group: 'Orbit & Modding Guides',
    icon: '🌌',
    title: 'Visual Mods & Smooth FPS Guide',
    summary: 'Make KSP look insane without freezing or maxing out your graphics card.',
    content: `
      <h3>Picking the Right Visual Setup</h3>
      <ol class="guide-steps">
        <li><span class="guide-step-num">1</span><div><strong>1080p / 6 GB Graphics Cards (e.g. GTX 1660 Super, RTX 2060):</strong> Use <strong>Visual Overhaul (1080p Balanced)</strong> with <strong>2K textures</strong>. At 1080p, 2K clouds look identical to 4K while cutting graphics memory in half!</div></li>
        <li><span class="guide-step-num">2</span><div><strong>Turn Off Hardware Anti-Aliasing with Deferred:</strong> Keep KSP's built-in Anti-Aliasing at <strong>Off (0)</strong> when using Deferred Rendering. Orbit's <strong>Crash Doctor</strong> detects &amp; fixes this in 1 click!</div></li>
        <li><span class="guide-step-num">3</span><div><strong>1-Click 1080p Parallax Safe Settings:</strong> Open <strong>Settings → Graphics Card Check</strong> and click <strong>Apply 1080p Safe Settings</strong> for buttery-smooth planetary surfaces.</div></li>
      </ol>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
        <button class="btn primary sm" data-guide-jump="modpacks">Open Modpacks Hub →</button>
        <button class="btn secondary sm" data-guide-jump="doctor">Open Crash Doctor →</button>
        <button class="btn secondary sm" data-guide-jump="settings">Open Graphics Card Check →</button>
      </div>
    `,
  },
  {
    id: 'modpacks-friends',
    group: 'Orbit & Modding Guides',
    icon: '⚡',
    title: 'Share Codes & Playing With Friends',
    summary: 'Send your exact modpack + FPS settings over Discord and combine visual + gameplay packs.',
    content: `
      <h3>Send Your Exact Setup to Friends</h3>
      <ol class="guide-steps">
        <li><span class="guide-step-num">1</span><div><strong>Save a Profile:</strong> Open <strong>Profiles</strong> and click <strong>+ Save Current Setup</strong>.</div></li>
        <li><span class="guide-step-num">2</span><div><strong>Copy Discord Share Code:</strong> Click <strong>⚡ Share</strong> on your profile card (toggle <em>Include Custom Parallax .cfg Tweaks</em> if you want them to get your FPS settings too) and hit <strong>Copy for Discord</strong>.</div></li>
        <li><span class="guide-step-num">3</span><div><strong>Friend Imports in 1 Click:</strong> They click <strong>Profiles → ⚡ Import Share Code</strong>, paste your <code>ORBIT1:...</code> code, and hit <strong>Import &amp; Switch Now</strong>.</div></li>
        <li><span class="guide-step-num">4</span><div><strong>Combine Visual + Gameplay Packs:</strong> Installing a gameplay/parts pack (like <em>Near Future Spaceflight</em>) while visual mods are installed automatically offers to keep all your visuals and combine them!</div></li>
      </ol>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
        <button class="btn primary sm" data-guide-jump="profiles">Go to Profiles →</button>
      </div>
    `,
  },
];

function renderGuidesView() {
  uiState.page = 1;
  uiState.pages = 1;
  renderPagination();
  updateHeaderBar();

  const current = GUIDES_CATALOG.find(g => g.id === uiState.activeGuideId) || GUIDES_CATALOG[0];
  const groups = [...new Set(GUIDES_CATALOG.map(g => g.group))];
  const showWeb = Boolean(current.webUrl && uiState.guideWebMode);

  const videosHtml = (current.videos && current.videos.length) ? `
    <h3>Video Walkthroughs (YouTube)</h3>
    <div class="yt-grid">
      ${current.videos.map(v => ytCardHtml(v.id, v.title, v.channel)).join('')}
    </div>
  ` : '';

  const resourcesHtml = (current.resources && current.resources.length) ? `
    <h3>Community Visual Guides &amp; Infographics</h3>
    <div class="resource-row">
      ${current.resources.map(r => `<a class="resource-pill" href="${esc(r.url)}" target="_blank" rel="noreferrer">${r.icon} ${esc(r.label)} ↗</a>`).join('')}
    </div>
  ` : '';

  const container = $('mod-container');
  container.className = 'guides-layout';

  container.innerHTML = `
    <aside class="guides-nav" aria-label="Guides Navigation">
      ${groups.map(grp => `
        <div class="guides-nav-group">
          <div class="guides-nav-heading">${esc(grp)}</div>
          ${GUIDES_CATALOG.filter(g => g.group === grp).map(g => `
            <button type="button" class="guide-nav-item ${g.id === current.id ? 'active' : ''}" data-guide-id="${esc(g.id)}">
              <span class="guide-nav-icon">${g.icon}</span>
              <span class="guide-nav-label">${esc(g.title)}</span>
              ${g.defaultWeb ? `<span class="guide-web-badge">TOOL</span>` : (g.videos?.length ? `<span class="guide-web-badge">YT</span>` : '')}
            </button>
          `).join('')}
        </div>
      `).join('')}
    </aside>

    <article class="guide-reader">
      <div class="guide-header">
        <div>
          <div class="guide-kicker">${esc(current.group)}</div>
          <h2 class="guide-title">${current.icon} ${esc(current.title)}</h2>
          <p class="guide-summary">${esc(current.summary)}</p>
        </div>
        <div class="guide-header-actions">
          ${current.webUrl ? `
            <button type="button" class="btn ${!showWeb ? 'primary' : 'secondary'} sm" id="guide-mode-builtin">📖 Overview</button>
            <button type="button" class="btn ${showWeb ? 'primary' : 'secondary'} sm" id="guide-mode-web">🌐 Live Tool</button>
            <a class="btn ghost sm" href="${esc(current.webUrl)}" target="_blank" rel="noreferrer">Open in Browser ↗</a>
          ` : ''}
        </div>
      </div>

      ${showWeb ? `
        <div class="guide-web-wrap">
          <div class="guide-web-bar">
            <span>🌐 ${esc(current.webUrl)}</span>
            <a class="link-btn" href="${esc(current.webUrl)}" target="_blank" rel="noreferrer">Open in Browser ↗</a>
          </div>
          <iframe class="guide-iframe" src="${esc(current.webUrl)}" title="${esc(current.title)}" referrerpolicy="no-referrer"></iframe>
        </div>
      ` : `
        <div class="guide-body">
          ${current.content}
          ${videosHtml}
          ${resourcesHtml}
        </div>
      `}
    </article>
  `;

  container.querySelectorAll('[data-guide-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = GUIDES_CATALOG.find(x => x.id === btn.dataset.guideId);
      if (!next) return;
      uiState.activeGuideId = next.id;
      uiState.guideWebMode = Boolean(next.defaultWeb);
      renderGuidesView();
      $('content-scroll').scrollTop = 0;
    });
  });

  $('guide-mode-builtin')?.addEventListener('click', () => {
    uiState.guideWebMode = false;
    renderGuidesView();
  });
  $('guide-mode-web')?.addEventListener('click', () => {
    uiState.guideWebMode = true;
    renderGuidesView();
  });

  container.querySelectorAll('[data-guide-jump]').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.guideJump));
  });

  container.querySelectorAll('[data-guide-search]').forEach(btn => {
    btn.addEventListener('click', () => {
      uiState.q = btn.dataset.guideSearch;
      $('search-input').value = uiState.q;
      $('search-clear').classList.remove('hidden');
      switchView('browse', { tag: 'all' });
    });
  });
}

// ---------- Crash & Freeze Doctor View ----------

async function fetchCrashDoctorView() {
  uiState.page = 1;
  uiState.pages = 1;
  renderPagination();
  updateHeaderBar();

  const container = $('mod-container');
  container.className = 'doctor-wrap';
  container.innerHTML = `<div class="empty-state"><h3>Scanning KSP logs &amp; configs...</h3><p>Checking KSP.log, Player.log, settings.cfg, Parallax tuning, and mod dependencies.</p></div>`;

  try {
    const r = await fetch('/api/crash-doctor');
    const d = await r.json();
    if (!r.ok) {
      container.innerHTML = `<div class="empty-state"><h3>Could not run diagnostics</h3><p>${esc(d.error || 'Unknown error')}</p></div>`;
      return;
    }

    const hw = d.hardware || {};
    const statusLabel = d.status === 'healthy'
      ? 'Flight Systems Nominal'
      : d.status === 'warning'
        ? 'Potential Stability Issues Found'
        : 'Critical Crash Triggers Detected';

    const maxExc = d.topExceptions?.[0]?.count || 1;

    container.innerHTML = `
      <div class="doctor-hero">
        <div class="health-ring ${esc(d.status)}">${d.score}</div>
        <div style="flex:1;min-width:220px;">
          <h2 style="font-size:19px;font-weight:750;">${statusLabel}</h2>
          <p style="font-size:13px;color:var(--text-muted);margin-top:4px;">
            ${d.issues.length ? `Found ${d.issues.length} issue${d.issues.length === 1 ? '' : 's'} across your KSP settings, shaders, and crash logs.` : 'Zero conflicts, MSAA bugs, or GPU readback crashes found in your setup!'}
          </p>
          <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;font-family:var(--mono);font-size:11.5px;color:var(--text-dim);">
            <span>Graphics: ${esc(hw.gpuName || 'Unknown')} (${hw.vramGB ? `${hw.vramGB} GB` : `${hw.totalRamGB || '?'} GB RAM`})</span>
            <span>KSP.log: ${d.logs.kspLogExists ? `${fmtBytes(d.logs.kspLogSize)} (${fmtDate(d.logs.kspLogMtime)})` : 'Not found'}</span>
            <span>Player.log: ${d.logs.playerLogExists ? `${fmtBytes(d.logs.playerLogSize)}` : 'Not found'}</span>
          </div>
        </div>
        ${d.parallax?.installed && !d.parallax?.tuned ? `<button class="btn primary sm" id="doc-quick-tune">⚡ 1-Click 1080p Safe Parallax Settings</button>` : ''}
      </div>

      <section class="settings-card">
        <h2>Diagnostic Findings (${d.issues.length})</h2>
        ${d.issues.length ? d.issues.map((iss, idx) => `
          <div class="doctor-issue ${esc(iss.severity)}">
            <div>
              <div class="doctor-issue-title">${iss.severity === 'critical' ? '🔴 ' : '🟡 '}${esc(iss.title)}</div>
              <div class="doctor-issue-detail">${esc(iss.detail)}</div>
            </div>
            ${iss.fixId ? `<button class="btn primary sm" data-doc-fix="${esc(iss.fixId)}" data-doc-idx="${idx}">⚡ ${esc(iss.fixLabel || 'Apply 1-Click Fix')}</button>` : ''}
          </div>
        `).join('') : `<div class="modal-note">✓ Everything looks clean! Hardware AA, Terrain Shaders, Graphics Memory, and dependencies all passed.</div>`}
      </section>

      ${d.topExceptions?.length ? `
        <section class="settings-card">
          <h2>Top Exception Sources in Recent Logs</h2>
          <p class="settings-sub">If KSP is stuttering or crashing, try temporarily disabling the top offending mod in Mods Library (⏸) without uninstalling it.</p>
          <div class="exc-bars">
            ${d.topExceptions.map(e => `
              <div class="exc-row">
                <span class="exc-name" title="${esc(e.source)}">${esc(e.source)}</span>
                <div class="exc-track"><div class="exc-fill" style="width:${Math.max(8, Math.round((e.count / maxExc) * 100))}%"></div></div>
                <span class="exc-count">${e.count}x</span>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <section class="settings-card">
        <h2>Recent Error &amp; Exception Lines (${d.recentErrors?.length || 0})</h2>
        ${d.recentErrors?.length
          ? `<pre class="file-preview-code doctor-log-box" style="max-height:300px;">${esc(d.recentErrors.join('\n'))}</pre>`
          : `<div class="modal-note">No [ERR] or [EXC] entries found in the tail of your KSP logs.</div>`
        }
      </section>
    `;

    $('doc-quick-tune')?.addEventListener('click', async () => {
      const res = await fetch('/api/crash-doctor/fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fixId: 'tune-parallax-1080p' }),
      });
      const out = await res.json();
      if (!res.ok) return toast(out.error || 'Fix failed', 'err');
      toast(out.message, 'ok');
      fetchCrashDoctorView();
    });

    container.querySelectorAll('[data-doc-fix]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const fixId = btn.dataset.docFix;
        if (fixId === 'install-missing-deps') {
          const iss = d.issues[parseInt(btn.dataset.docIdx, 10)];
          const depIds = iss?.missingDepIds || [];
          if (!depIds.length) return;
          runCkanAction('install', depIds, {
            skipProfilePicker: true,
            onSuccess: () => fetchCrashDoctorView(),
          });
          return;
        }
        const res = await fetch('/api/crash-doctor/fix', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fixId }),
        });
        const out = await res.json();
        if (!res.ok) return toast(out.error || 'Fix failed', 'err');
        toast(out.message, 'ok');
        fetchCrashDoctorView();
      });
    });
  } catch (e) {
    container.innerHTML = `<div class="empty-state"><h3>Scan failed</h3><p>${esc(e.message)}</p></div>`;
  }
}

// ---------- Discord Share Codes & Save Backups Modals ----------

async function openShareCodeModal(profile) {
  let includeConfigs = true;
  let lastResult = null;

  const refreshCode = async () => {
    const r = await fetch(`/api/profiles/${encodeURIComponent(profile.id)}/share-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeConfigs }),
    });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Failed to generate code', 'err');
    lastResult = d;

    $('modal-icon').textContent = '⚡';
    $('modal-title').textContent = `Share "${profile.name}"`;
    $('modal-sub').textContent = 'Paste this code in Discord — friends get your exact verified mod list in one click!';
    $('modal-body').innerHTML = `
      <div class="setting-row">
        <div>
          <div class="setting-row-title">Include Custom Parallax .cfg Tweaks</div>
          <div class="setting-row-desc">${d.configCount ? `Bundling ${d.configCount} tuned config file${d.configCount === 1 ? '' : 's'} (e.g. 1080p Parallax settings)` : 'No custom Parallax config detected'}</div>
        </div>
        <button type="button" class="switch-btn ${includeConfigs ? 'on' : ''}" id="sw-share-cfg"></button>
      </div>
      <div class="form-field">
        <label>Orbit Share Code (${d.modCount} verified mods · ${d.code.length} chars)</label>
        <textarea class="share-code-box" id="share-code-out" readonly>${esc(d.code)}</textarea>
      </div>
    `;
    $('modal-footer').innerHTML = `
      <button class="btn secondary" id="modal-dl-pack">⬇ Save .orbitpack</button>
      <button class="btn secondary" id="modal-cancel">Close</button>
      <button class="btn primary" id="modal-copy-code">📋 Copy for Discord</button>
    `;

    $('sw-share-cfg').addEventListener('click', () => { includeConfigs = !includeConfigs; refreshCode(); });
    $('modal-cancel').addEventListener('click', closeModal);
    $('modal-copy-code').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(lastResult.code);
        toast('Copied Share Code — drop it in Discord!', 'ok');
      } catch {
        $('share-code-out').select();
        document.execCommand('copy');
        toast('Copied Share Code!', 'ok');
      }
    });
    $('modal-dl-pack').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(lastResult.manifest, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${profile.id}.orbitpack`;
      a.click();
      URL.revokeObjectURL(url);
      toast(`Saved ${profile.id}.orbitpack`, 'ok');
    });
  };

  await refreshCode();
  $('modal-backdrop').classList.remove('hidden');
}

function openImportShareCodeModal() {
  let preview = null;
  let applyConfigs = true;

  const render = () => {
    $('modal-icon').textContent = '📥';
    $('modal-title').textContent = 'Import Friend\'s Share Code';
    $('modal-sub').textContent = 'Paste an ORBIT1:... code from Discord to import their exact verified modpack.';
    $('modal-body').innerHTML = `
      <div class="form-field">
        <label for="import-code-in">Paste ORBIT1:... Share Code</label>
        <textarea class="share-code-box" id="import-code-in" placeholder="ORBIT1:eJy..." style="min-height:70px;"></textarea>
      </div>
      <div id="import-code-preview">
        ${preview ? `
          <div class="conflict-item" style="border-color:rgba(52,211,153,0.45)">
            <div><strong>${esc(preview.name)}</strong> · ${preview.mods.length} verified mods (${fmtBytes(preview.totalSize)})</div>
            <div class="conflict-reason">${esc(preview.description || 'Verified CKAN-meta modpack')}</div>
            <div class="card-tags" style="margin-top:8px;">
              ${preview.modPreviews.slice(0, 10).map(m => `<span class="mini-tag">${esc(m.name)}</span>`).join('')}
              ${preview.modPreviews.length > 10 ? `<span class="mini-tag">+${preview.modPreviews.length - 10} more</span>` : ''}
            </div>
          </div>
          ${preview.configs.length ? `
            <div class="setting-row">
              <div>
                <div class="setting-row-title">Apply ${preview.configs.length} Bundled .cfg Tweak${preview.configs.length === 1 ? '' : 's'}</div>
                <div class="setting-row-desc">${esc(preview.configs.map(c => c.path).join(', '))}</div>
              </div>
              <button type="button" class="switch-btn ${applyConfigs ? 'on' : ''}" id="sw-apply-imp-cfg"></button>
            </div>
          ` : ''}
        ` : `<div class="modal-note">100% Safe: Every mod ID is verified against the official CKAN-meta catalog before installing.</div>`}
      </div>
    `;
    $('modal-footer').innerHTML = `
      <button class="btn secondary" id="modal-cancel">Cancel</button>
      ${preview
        ? `<button class="btn secondary" id="modal-imp-save">Save to Profiles</button>
           <button class="btn primary" id="modal-imp-switch">Import &amp; Switch Now</button>`
        : `<button class="btn primary" id="modal-imp-preview">Inspect Code</button>`
      }
    `;

    const input = $('import-code-in');
    if (preview && preview._raw) input.value = preview._raw;

    const doPreview = async () => {
      const code = input.value.trim();
      if (!code) return toast('Paste an ORBIT1:... share code first', 'err');
      const r = await fetch('/api/profiles/import-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, previewOnly: true }),
      });
      const d = await r.json();
      if (!r.ok) return toast(d.error || 'Invalid share code', 'err');
      preview = { ...d.preview, _raw: code };
      render();
    };

    const doImport = async switchNow => {
      const code = preview?._raw || input.value.trim();
      closeModal();
      const r = await fetch('/api/profiles/import-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, applyConfigs }),
      });
      const d = await r.json();
      if (!r.ok) return toast(d.error || 'Import failed', 'err');
      toast(`Imported "${d.profile.name}"${d.appliedConfigs ? ` (+${d.appliedConfigs} config tweak)` : ''}!`, 'ok');
      await fetchStatus();
      if (uiState.view === 'profiles') await fetchProfiles();
      if (switchNow && d.profile) activateProfile(d.profile);
    };

    $('modal-cancel').addEventListener('click', closeModal);
    $('modal-imp-preview')?.addEventListener('click', doPreview);
    $('sw-apply-imp-cfg')?.addEventListener('click', () => { applyConfigs = !applyConfigs; render(); });
    $('modal-imp-save')?.addEventListener('click', () => doImport(false));
    $('modal-imp-switch')?.addEventListener('click', () => doImport(true));
    input.addEventListener('paste', () => setTimeout(doPreview, 40));
  };

  render();
  $('modal-backdrop').classList.remove('hidden');
  $('import-code-in')?.focus();
}

async function openSaveBackupsModal() {
  const r = await fetch('/api/saves');
  const data = await r.json();
  const saves = data.saves || [];
  const backups = data.backups || [];

  $('modal-icon').textContent = '🛡';
  $('modal-title').textContent = 'KSP Save-Game Protection';
  $('modal-sub').textContent = `${saves.length} active KSP save${saves.length === 1 ? '' : 's'} · ${backups.length} Orbit backup${backups.length === 1 ? '' : 's'}`;
  $('modal-body').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:8px;">
      <div class="rel-section"><h4>Current KSP Saves</h4></div>
      ${saves.length ? saves.map(s => `
        <div class="backup-item">
          <div>
            <div style="font-weight:650;font-size:13px;">${esc(s.name)}</div>
            <div style="font-family:var(--mono);font-size:11px;color:var(--text-dim);">${s.shipCount} craft · ${fmtBytes(s.size)} · ${fmtDate(s.mtime)}</div>
          </div>
          <span class="pill installed">Active</span>
        </div>
      `).join('') : `<div class="modal-note">No career or sandbox saves found in KSP/saves yet.</div>`}

      <div class="rel-section" style="margin-top:6px;"><h4>Orbit Save Backups (Newest 12 Kept)</h4></div>
      ${backups.length ? backups.map(b => `
        <div class="backup-item">
          <div>
            <div style="font-weight:650;font-size:13px;">${esc(b.reason)}</div>
            <div style="font-family:var(--mono);font-size:11px;color:var(--text-dim);">${fmtDate(b.createdAt)} · ${b.saveNames.join(', ') || 'Empty'} (${fmtBytes(b.size)})</div>
          </div>
          <button class="btn secondary sm" data-restore-backup="${esc(b.id)}">Restore</button>
        </div>
      `).join('') : `<div class="modal-note">No backups yet — click "Backup Saves Now" or switch profiles with Auto-Backup on!</div>`}
    </div>
  `;
  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-backup-now">🛡 Backup Saves Now</button>
    <button class="btn primary" id="modal-cancel">Close</button>
  `;

  $('modal-cancel').addEventListener('click', closeModal);
  $('modal-backup-now').addEventListener('click', async () => {
    const res = await fetch('/api/saves/backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Manual Backup' }),
    });
    const d = await res.json();
    if (!res.ok) return toast(d.error || 'Backup failed', 'err');
    toast(d.backedUp ? `Backed up ${d.backedUp} save${d.backedUp === 1 ? '' : 's'}!` : 'No saves to back up', 'ok');
    openSaveBackupsModal();
  });
  $('modal-body').querySelectorAll('[data-restore-backup]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const res = await fetch('/api/saves/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId: btn.dataset.restoreBackup }),
      });
      const d = await res.json();
      if (!res.ok) return toast(d.error || 'Restore failed', 'err');
      toast(`Restored ${d.restored} KSP save${d.restored === 1 ? '' : 's'} (current saves safely backed up first)!`, 'ok');
      openSaveBackupsModal();
    });
  });
  $('modal-backdrop').classList.remove('hidden');
}

// ---------- Command Palette (Ctrl+K) ----------

let cmdActiveIdx = 0;
let cmdItems = [];
let cmdFetchTimer = null;

function openCommandPalette() {
  $('cmd-backdrop').classList.remove('hidden');
  const inp = $('cmd-input');
  inp.value = '';
  inp.focus();
  cmdActiveIdx = 0;
  updateCommandPalette('');
}

function closeCommandPalette() {
  $('cmd-backdrop').classList.add('hidden');
}

function renderCommandPaletteList() {
  const box = $('cmd-results');
  if (!cmdItems.length) {
    box.innerHTML = `<div class="empty-state" style="padding:28px;"><h3>No matches</h3><p>Try searching a mod name, profile, or command like "Launch" or "Crash".</p></div>`;
    return;
  }
  let html = '';
  let lastGroup = '';
  cmdItems.forEach((it, idx) => {
    if (it.group !== lastGroup) {
      lastGroup = it.group;
      html += `<div class="cmd-group-label">${esc(it.group)}</div>`;
    }
    html += `
      <button type="button" class="cmd-item ${idx === cmdActiveIdx ? 'active' : ''}" data-cmd-idx="${idx}">
        <div class="cmd-item-left">
          <span class="cmd-item-icon">${it.icon}</span>
          <div style="min-width:0;">
            <div class="cmd-item-title">${esc(it.title)}</div>
            ${it.sub ? `<div class="cmd-item-sub">${esc(it.sub)}</div>` : ''}
          </div>
        </div>
        ${it.meta ? `<span class="cmd-item-meta">${esc(it.meta)}</span>` : ''}
      </button>
    `;
  });
  box.innerHTML = html;
  box.querySelectorAll('[data-cmd-idx]').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = cmdItems[parseInt(btn.dataset.cmdIdx, 10)];
      if (item) { closeCommandPalette(); item.run(); }
    });
  });
  box.querySelector('.cmd-item.active')?.scrollIntoView({ block: 'nearest' });
}

async function updateCommandPalette(rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  const staticCommands = [
    { group: 'Quick Actions', icon: '🚀', title: 'Launch Kerbal Space Program', sub: 'Start KSP with your configured launch flags', meta: 'Action', run: () => $('btn-launch').click() },
    { group: 'Quick Actions', icon: '🩺', title: 'Diagnose Last Crash / Freeze', sub: 'Scan KSP.log, Player.log, MSAA & VRAM health', meta: 'Doctor', run: () => switchView('doctor') },
    { group: 'Quick Actions', icon: '🛡', title: 'Backup / Restore KSP Saves', sub: 'Protect your career & craft files', meta: 'Saves', run: () => openSaveBackupsModal() },
    { group: 'Quick Actions', icon: '⚡', title: 'Import Friend\'s Share Code', sub: 'Paste ORBIT1:... code from Discord', meta: 'Share', run: () => openImportShareCodeModal() },
    { group: 'Quick Actions', icon: '⬇', title: 'Open Download Queue Drawer', sub: 'View live parallel download progress', meta: 'Queue', run: () => openQueueDrawer() },
    { group: 'Quick Actions', icon: '↻', title: 'Sync Mod Catalog from GitHub', sub: 'Refresh 3,900+ CKAN-meta mods', meta: 'Sync', run: () => runCkanAction('update') },
    { group: 'Quick Actions', icon: '⬆', title: 'Check for Orbit App Updates', sub: 'Scan GitHub Releases', meta: 'Update', run: () => checkAppUpdateAndPrompt(true) },
    { group: 'Navigation', icon: '🏠', title: 'Dashboard', sub: 'Overview & launchpad', meta: 'View', run: () => switchView('dashboard') },
    { group: 'Navigation', icon: '📚', title: 'Mods Library', sub: 'Manage installed, paused & pinned mods', meta: 'View', run: () => switchView('installed') },
    { group: 'Navigation', icon: '🔍', title: 'Mods Store', sub: 'Browse & install KSP mods', meta: 'View', run: () => switchView('browse') },
    { group: 'Navigation', icon: '🗂', title: 'Profiles', sub: 'Switch or share modpack profiles', meta: 'View', run: () => switchView('profiles') },
    { group: 'Navigation', icon: '📦', title: 'Modpacks Hub', sub: 'Official & community curated presets', meta: 'View', run: () => switchView('modpacks') },
    { group: 'Navigation', icon: '📖', title: 'KSP & Orbit Guides', sub: 'Orbit, Mun, Docking, Delta-V & Launch Window Planner', meta: 'View', run: () => switchView('guides') },
    { group: 'Navigation', icon: '📁', title: 'GameData Folder Explorer', sub: 'Browse and preview .cfg files', meta: 'View', run: () => switchView('files') },
    { group: 'Navigation', icon: '⚙', title: 'Launcher Settings', sub: 'Themes, VRAM guard, saves & launch flags', meta: 'View', run: () => switchView('settings') },
  ];

  // Add cached profiles
  const profCmds = (uiState.profilesCache || []).map(p => ({
    group: 'Profiles',
    icon: p.diff?.isExactMatch ? '🟢' : '⇄',
    title: p.name,
    sub: `${p.explicitCount ?? (p.mods || []).length} mods · ${fmtBytes(p.totalSize)}`,
    meta: p.diff?.isExactMatch ? 'Active' : 'Switch',
    run: () => p.diff?.isExactMatch ? toast(`"${p.name}" is already active!`, 'ok') : openSwitchProfileModal(p),
  }));

  const matchFn = it => !q || `${it.title} ${it.sub} ${it.group}`.toLowerCase().includes(q);
  cmdItems = [...staticCommands, ...profCmds].filter(matchFn).slice(0, q ? 8 : 12);
  cmdActiveIdx = 0;
  renderCommandPaletteList();

  // Live mod search when user types >= 2 characters
  clearTimeout(cmdFetchTimer);
  if (q.length >= 2) {
    cmdFetchTimer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/mods?view=browse&compatible=0&q=${encodeURIComponent(q)}&limit=7`);
        const d = await r.json();
        const modCmds = (d.items || []).map(m => ({
          group: 'Mods Catalog',
          icon: m.installed ? '✓' : '🧩',
          title: m.name,
          sub: `by ${m.author} · ${m.abstract || ''}`,
          meta: m.installed ? 'Installed' : `↓ ${fmtNum(m.downloads)}`,
          run: () => openModDetail(m.id),
        }));
        if ($('cmd-input').value.trim().toLowerCase() === q) {
          cmdItems = [...staticCommands.filter(matchFn).slice(0, 4), ...profCmds.filter(matchFn).slice(0, 3), ...modCmds];
          cmdActiveIdx = 0;
          renderCommandPaletteList();
        }
      } catch {}
    }, 90);
  }
}

let latestAppUpdateInfo = null;

async function checkAppUpdateAndPrompt(manual = false) {
  try {
    const r = await fetch(`/api/app-update${manual ? '?force=1' : ''}`);
    const info = await r.json();
    latestAppUpdateInfo = info;
    const btn = $('btn-app-update');
    if (info.hasUpdate) {
      btn.innerHTML = `<span>⬆ Update to v${esc(info.latestVersion)}</span>`;
      btn.classList.remove('hidden');
      if (manual) openAppUpdateModal(info);
    } else {
      btn.classList.add('hidden');
      if (manual) {
        toast(`Orbit v${info.currentVersion} is up to date!`, 'ok');
      }
    }
  } catch {
    if (manual) toast('Could not reach GitHub Releases', 'err');
  }
}

function openAppUpdateModal(info) {
  if (!info) return;
  $('modal-icon').textContent = '⬆';
  $('modal-title').textContent = `Orbit v${info.latestVersion} Available`;
  $('modal-sub').textContent = `You're on v${info.currentVersion}. Download and install the latest release directly from GitHub.`;
  $('modal-body').innerHTML = `
    <div class="conflict-item" style="border-color:rgba(52,211,153,0.4)">
      <div><strong>${esc(info.assetName || `Orbit-Setup-${info.latestVersion}.exe`)}</strong> (${fmtBytes(info.assetSize)})</div>
      <div class="conflict-reason" style="white-space:pre-wrap;margin-top:6px;">${esc((info.releaseNotes || 'Bug fixes and improvements.').slice(0, 600))}</div>
    </div>
    <div class="modal-note">
      Orbit will download the update, apply it silently in the background (no installer wizard), and relaunch automatically!
    </div>
  `;
  $('modal-footer').innerHTML = `
    <button class="btn secondary" id="modal-cancel">Later</button>
    <button class="btn primary" id="modal-do-update">⬇ Download &amp; Update Now</button>
  `;
  $('modal-cancel').addEventListener('click', closeModal);
  $('modal-do-update').addEventListener('click', async () => {
    closeModal();
    const r = await fetch('/api/app-update/install', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Update failed', 'err');
    attachJobStream(d.jobId, d.title);
  });
  $('modal-backdrop').classList.remove('hidden');
}

async function openFirstBootSetupModal() {
  let settings = { freeBytes: 0, gameDataSize: 0, switchMode: 'ckan', theme: currentThemeId };
  try {
    const r = await fetch('/api/settings');
    if (r.ok) settings = await r.json();
  } catch {}

  let chosenTheme = currentThemeId || settings.theme || 'orbital';
  let chosenMode = settings.switchMode || 'ckan';

  const renderBody = () => {
    $('modal-icon').textContent = '✦';
    $('modal-title').textContent = 'Welcome to Orbit';
    $('modal-sub').textContent = 'Quick 10-second setup — you can change these anytime in Settings.';
    $('modal-body').innerHTML = `
      <div class="form-field">
        <label>Choose Your Color Theme</label>
        <div class="theme-grid" id="onboard-themes">
          ${UI_THEMES.map(t => `
            <button type="button" class="theme-card ${chosenTheme === t.id ? 'selected' : ''}" data-ob-theme="${t.id}">
              <span class="theme-orb" style="background:${t.orb}"></span>
              <span>${t.name}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="form-field" style="margin-top:6px;">
        <label>Profile Switching Mode</label>
        <div class="mode-grid" style="grid-template-columns:1fr 1fr;">
          <button type="button" class="mode-option ${chosenMode === 'ckan' ? 'selected' : ''}" id="ob-mode-ckan">
            <div class="mode-head"><span>Space-Saving</span></div>
            <div class="mode-desc">Uses 0 extra SSD space. Extracts mods from local cache on switch.</div>
          </button>
          <button type="button" class="mode-option ${chosenMode === 'instant' ? 'selected' : ''}" id="ob-mode-instant">
            <div class="mode-head"><span>⚡ Instant Swap</span></div>
            <div class="mode-desc">Switches in &lt; 0.1s via folder swap. Uses extra SSD space per cached profile.</div>
          </button>
        </div>
      </div>

      ${chosenMode === 'instant' ? `
        <div class="conflict-item" style="border-color:rgba(251,191,36,0.45)">
          <div><strong>Heads up on disk space</strong></div>
          <div class="conflict-reason">Instant Swap keeps each switched profile's mod folders on disk (you currently have <strong>${fmtBytes(settings.freeBytes)}</strong> free on your KSP drive).</div>
        </div>
      ` : ''}
    `;

    $('modal-footer').innerHTML = `
      <button class="btn primary" id="ob-finish">Get Started →</button>
    `;

    $('onboard-themes').querySelectorAll('[data-ob-theme]').forEach(btn => {
      btn.addEventListener('click', () => {
        chosenTheme = btn.dataset.obTheme;
        applyTheme(chosenTheme);
        renderBody();
      });
    });
    $('ob-mode-ckan').addEventListener('click', () => { chosenMode = 'ckan'; renderBody(); });
    $('ob-mode-instant').addEventListener('click', () => { chosenMode = 'instant'; renderBody(); });
    $('ob-finish').addEventListener('click', async () => {
      closeModal();
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: chosenTheme, switchMode: chosenMode, setupCompleted: true }),
      });
      await fetchStatus();
      if (uiState.view === 'dashboard') loadDashboard();
      toast('Orbit is ready for launch!', 'ok');
    });
  };

  renderBody();
  $('modal-backdrop').classList.remove('hidden');
}

// ---------- Event Wiring ----------

function init() {
  // Integrated frameless window controls (Electron only)
  if (window.orbitWindow) {
    $('win-controls')?.classList.remove('hidden');
    const setMaxIcon = isMax => {
      const icon = $('win-max-icon');
      const btn = $('win-maximize');
      if (!icon || !btn) return;
      btn.title = isMax ? 'Restore' : 'Maximize';
      icon.innerHTML = isMax
        ? '<path d="M3.5 3.5V2a.8.8 0 0 1 .8-.8h5.7a.8.8 0 0 1 .8.8v5.7a.8.8 0 0 1-.8.8H8.5"/><rect x="1.5" y="3.5" width="7" height="7" rx="1"/>'
        : '<rect x="1.75" y="1.75" width="8.5" height="8.5" rx="1.2"/>';
    };
    window.orbitWindow.isMaximized().then(setMaxIcon).catch(() => {});
    window.orbitWindow.onMaximizedChange(setMaxIcon);
    $('win-minimize')?.addEventListener('click', () => window.orbitWindow.minimize());
    $('win-maximize')?.addEventListener('click', () => window.orbitWindow.toggleMaximize());
    $('win-close')?.addEventListener('click', () => window.orbitWindow.close());
  }

  // Sidebar navigation
  document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // Collapse sidebar
  $('btn-collapse').addEventListener('click', () => {
    $('sidebar').classList.toggle('collapsed');
  });

  // Top profile switcher
  $('top-profile-btn').addEventListener('click', e => {
    e.stopPropagation();
    openTopProfileMenu();
  });
  document.addEventListener('click', () => {
    $('top-profile-menu').classList.add('hidden');
    $('sort-menu')?.classList.add('hidden');
    $('sort-dropdown')?.classList.remove('open');
  });

  // Mission Control quick buttons
  document.querySelectorAll('[data-jump-view]').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.jumpView));
  });
  $('mc-launch-btn').addEventListener('click', async () => {
    await fetch('/api/launch-ksp', { method: 'POST' });
    toast('Launching Kerbal Space Program...', 'ok');
    setTimeout(fetchStatus, 1500);
  });
  $('mc-kill-btn').addEventListener('click', async () => {
    await fetch('/api/kill-ksp', { method: 'POST' });
    toast('Terminated Kerbal Space Program (KSP_x64.exe)', 'ok');
    fetchStatus();
  });
  $('mc-view-mods').addEventListener('click', () => switchView('installed'));
  $('mc-browse-store').addEventListener('click', () => switchView('browse', { tag: 'all' }));
  $('mc-manage-profiles').addEventListener('click', () => switchView('profiles'));
  $('mc-all-modpacks').addEventListener('click', () => switchView('modpacks'));
  $('mc-open-settings').addEventListener('click', () => switchView('settings'));
  $('mc-sync-btn').addEventListener('click', () => runCkanAction('update'));
  $('mc-check-app-btn').addEventListener('click', () => checkAppUpdateAndPrompt(true));

  // Store/Library category ribbon
  document.querySelectorAll('#category-ribbon .cat-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('#category-ribbon .cat-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      uiState.tag = tab.dataset.tag;
      uiState.page = 1;
      fetchMods();
    });
  });

  // Search
  let timer;
  const searchInput = $('search-input');
  searchInput.addEventListener('input', () => {
    uiState.q = searchInput.value;
    $('search-clear').classList.toggle('hidden', !uiState.q);
    clearTimeout(timer);
    timer = setTimeout(() => { uiState.page = 1; fetchMods(); }, 40);
  });
  $('search-clear').addEventListener('click', () => {
    searchInput.value = '';
    uiState.q = '';
    $('search-clear').classList.add('hidden');
    uiState.page = 1;
    fetchMods();
    searchInput.focus();
  });

  window.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('cmd-backdrop').classList.contains('hidden')) openCommandPalette();
      else closeCommandPalette();
      return;
    }
    if (!$('cmd-backdrop').classList.contains('hidden')) {
      if (e.key === 'Escape') { e.preventDefault(); closeCommandPalette(); }
      else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (cmdItems.length) { cmdActiveIdx = (cmdActiveIdx + 1) % cmdItems.length; renderCommandPaletteList(); }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (cmdItems.length) { cmdActiveIdx = (cmdActiveIdx - 1 + cmdItems.length) % cmdItems.length; renderCommandPaletteList(); }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = cmdItems[cmdActiveIdx];
        if (item) { closeCommandPalette(); item.run(); }
      }
      return;
    }
    if (e.key === '/' && document.activeElement !== searchInput && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      if (uiState.view === 'dashboard') switchView('browse');
      e.preventDefault();
      searchInput.focus();
    } else if (e.key === 'Escape') {
      if ($('queue-drawer').classList.contains('open')) closeQueueDrawer();
      else if (!$('modal-backdrop').classList.contains('hidden')) closeModal();
      else if (uiState.openDetailId) closeDetail();
      else if (document.activeElement === searchInput) searchInput.blur();
    }
  });

  // Command Palette wiring
  $('btn-cmd-palette').addEventListener('click', openCommandPalette);
  $('cmd-backdrop').addEventListener('click', e => { if (e.target === $('cmd-backdrop')) closeCommandPalette(); });
  $('cmd-input').addEventListener('input', e => updateCommandPalette(e.target.value));

  // Download Queue Drawer & Cancel wiring
  $('btn-open-queue').addEventListener('click', openQueueDrawer);
  $('activity-queue-btn').addEventListener('click', e => { e.stopPropagation(); openQueueDrawer(); });
  $('activity-cancel').addEventListener('click', e => { e.stopPropagation(); cancelActiveJob(); });
  $('queue-drawer-close').addEventListener('click', closeQueueDrawer);
  $('queue-drawer-done').addEventListener('click', closeQueueDrawer);
  $('queue-backdrop').addEventListener('click', closeQueueDrawer);
  $('queue-drawer-cancel').addEventListener('click', cancelActiveJob);

  // Bulk Select Mode wiring
  $('btn-bulk-mode').addEventListener('click', () => {
    uiState.bulkMode = !uiState.bulkMode;
    uiState.bulkSelected.clear();
    renderBulkBar();
    fetchMods();
  });
  $('bulk-select-page').addEventListener('click', () => {
    for (const m of uiState.currentItems) uiState.bulkSelected.add(m.id);
    fetchMods();
  });
  $('bulk-clear').addEventListener('click', () => {
    uiState.bulkSelected.clear();
    fetchMods();
  });

  // Crash Doctor, Share Code & Save Backups buttons
  $('btn-rescan-doctor').addEventListener('click', fetchCrashDoctorView);
  $('btn-import-code').addEventListener('click', openImportShareCodeModal);
  $('btn-save-backups').addEventListener('click', openSaveBackupsModal);

  // Controls
  $('toggle-compat').addEventListener('change', e => { uiState.compatible = e.target.checked; uiState.page = 1; fetchMods(); });
  $('toggle-auto').addEventListener('change', e => { uiState.showAuto = e.target.checked; uiState.page = 1; fetchMods(); });

  // Custom Glassmorphic Sort Dropdown
  $('sort-trigger').addEventListener('click', e => {
    e.stopPropagation();
    const menu = $('sort-menu');
    const willOpen = menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !willOpen);
    $('sort-dropdown').classList.toggle('open', willOpen);
  });
  $('sort-menu').querySelectorAll('.dropdown-option').forEach(opt => {
    opt.addEventListener('click', e => {
      e.stopPropagation();
      uiState.sort = opt.dataset.sort;
      $('sort-label').textContent = opt.querySelector('span').textContent;
      $('sort-menu').querySelectorAll('.dropdown-option').forEach(o => o.classList.toggle('active', o === opt));
      $('sort-menu').classList.add('hidden');
      $('sort-dropdown').classList.remove('open');
      uiState.page = 1;
      fetchMods();
    });
  });
  $('layout-grid').addEventListener('click', () => { uiState.layout = 'grid'; $('layout-grid').classList.add('active'); $('layout-list').classList.remove('active'); fetchMods(); });
  $('layout-list').addEventListener('click', () => { uiState.layout = 'list'; $('layout-list').classList.add('active'); $('layout-grid').classList.remove('active'); fetchMods(); });

  // Drawer & Queue
  $('drawer-close').addEventListener('click', closeDetail);
  $('drawer-backdrop').addEventListener('click', closeDetail);
  $('btn-apply-queue').addEventListener('click', async () => {
    const installs = [...uiState.queueInstall];
    const removes = [...uiState.queueRemove];
    uiState.queueInstall.clear();
    uiState.queueRemove.clear();
    updateHeaderBar();
    if (installs.length) await runCkanAction('install', installs);
    else if (removes.length) await runCkanAction('remove', removes);
  });
  $('btn-clear-queue').addEventListener('click', () => { uiState.queueInstall.clear(); uiState.queueRemove.clear(); fetchMods(); });

  // Actions
  $('btn-refresh').addEventListener('click', () => runCkanAction('update'));
  $('status-check-updates').addEventListener('click', () => checkAppUpdateAndPrompt(true));
  $('btn-submit-modpack').addEventListener('click', openSubmitModpackModal);
  $('btn-refresh-modpacks').addEventListener('click', () => fetchModpacksView(true));
  $('btn-upgrade-all').addEventListener('click', () => runCkanAction('upgrade-all'));
  $('btn-save-profile').addEventListener('click', () => openCreateProfileModal('current'));
  $('btn-clean-slate').addEventListener('click', () => openCreateProfileModal('empty'));
  $('btn-import-profile').addEventListener('click', () => $('import-file-input').click());
  $('import-file-input').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      if (text.trim().startsWith('ORBIT1:') || file.name.toLowerCase().endsWith('.orbitpack')) {
        const r = await fetch('/api/profiles/import-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: text, applyConfigs: true }),
        });
        const d = await r.json();
        if (!r.ok) return toast(d.error || 'Invalid .orbitpack file', 'err');
        toast(`Imported "${d.profile.name}" (${d.profile.mods.length} mods)!`, 'ok');
        await fetchStatus();
        if (uiState.view === 'profiles') await fetchProfiles();
        return;
      }
      const parsed = JSON.parse(text);
      const mods = Array.isArray(parsed.depends) ? parsed.depends.map(d => d.name).filter(Boolean) : (Array.isArray(parsed.mods) ? parsed.mods : []);
      openCreateProfileModal('import', { name: parsed.name || file.name.replace(/\.(ckan|json)$/i, ''), description: parsed.abstract || parsed.description || '', mods });
    } catch { toast('Invalid .ckan, .orbitpack, or JSON profile file', 'err'); }
  });

  $('btn-launch').addEventListener('click', async () => {
    await fetch('/api/launch-ksp', { method: 'POST' });
    toast('Launching Kerbal Space Program...', 'ok');
    setTimeout(fetchStatus, 1500);
  });
  $('btn-kill-ksp').addEventListener('click', async () => {
    await fetch('/api/kill-ksp', { method: 'POST' });
    toast('Terminated Kerbal Space Program (KSP_x64.exe)', 'ok');
    fetchStatus();
  });

  // Live poll KSP running state every 3s so Kill KSP appears/disappears automatically
  setInterval(() => {
    if (!document.hidden && !uiState.busy) fetchStatus().catch(() => {});
  }, 3000);
  $('btn-open-explorer').addEventListener('click', async () => {
    await fetch('/api/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: uiState.filePath }),
    });
  });

  // Activity bar
  $('activity-toggle').addEventListener('click', e => {
    if (e.target.closest('#activity-close') || e.target.closest('#activity-cancel') || e.target.closest('#activity-queue-btn')) return;
    const hidden = $('activity-log').classList.toggle('hidden');
    $('activity-expand-label').textContent = hidden ? 'Show Log ▲' : 'Hide Log ▼';
  });
  $('activity-close').addEventListener('click', () => $('activity-bar').classList.add('hidden'));

  // Top update pill
  $('btn-app-update').addEventListener('click', () => {
    if (latestAppUpdateInfo) openAppUpdateModal(latestAppUpdateInfo);
  });

  // Prevent dragging images anywhere in the app
  document.addEventListener('dragstart', e => {
    if (e.target && e.target.tagName === 'IMG') e.preventDefault();
  });

  // Global cursor-tracking spotlight sheen + 3D perspective tilt on cards
  let activeTiltCard = null;
  const resetTilt = card => {
    if (!card) return;
    card.classList.remove('tilting');
    card.style.removeProperty('--rx');
    card.style.removeProperty('--ry');
  };

  document.addEventListener('pointermove', e => {
    const card = e.target.closest('.mod-card, .profile-card, .mc-pack-card, .dock-card, .telem-box');
    if (activeTiltCard && activeTiltCard !== card) {
      resetTilt(activeTiltCard);
      activeTiltCard = null;
    }
    if (!card) return;

    const rect = card.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    card.style.setProperty('--mx', `${x}px`);
    card.style.setProperty('--my', `${y}px`);

    if (!card.classList.contains('telem-box') && !card.closest('.list-mode')) {
      const nx = (x / rect.width) * 2 - 1;  // -1 (left) .. +1 (right)
      const ny = (y / rect.height) * 2 - 1; // -1 (top)  .. +1 (bottom)
      const maxDeg = 4.5;
      // Top-left cursor -> top tilts in (+rx) and left tilts in (-ry)
      const rx = (-ny * maxDeg).toFixed(2);
      const ry = (nx * maxDeg).toFixed(2);
      card.style.setProperty('--rx', `${rx}deg`);
      card.style.setProperty('--ry', `${ry}deg`);
      card.classList.add('tilting');
      activeTiltCard = card;
    }
  }, { passive: true });

  document.addEventListener('pointerleave', () => {
    resetTilt(activeTiltCard);
    activeTiltCard = null;
  });

  // Boot into Mission Control + First-Boot Setup + Auto-sync catalog + check Orbit releases!
  fetchStatus().then(s => {
    switchView('dashboard');
    if (!s.setupCompleted) {
      setTimeout(() => openFirstBootSetupModal(), 350);
    }
    setTimeout(() => checkAppUpdateAndPrompt(false), 2500);
    if (!s.totalCount) {
      // Brand-new PC / empty catalog: visible first-time sync
      runCkanAction('update');
    } else {
      // Silent background sync on every launch so new mods & updates appear automatically
      setTimeout(async () => {
        if (uiState.busy) return;
        try {
          const r = await fetch('/api/background-sync', { method: 'POST' });
          const d = await r.json();
          if (d.ok) {
            await fetchStatus();
            if (d.updatesCount > 0) {
              toast(`Catalog synced · ${d.updatesCount} mod update${d.updatesCount === 1 ? '' : 's'} available`, 'ok');
            }
          }
        } catch {}
      }, 1500);
    }
  });
}

init();
