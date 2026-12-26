// Orbit v2.0 — Modern CKAN Frontend

const uiState = {
  view: 'dashboard', // 'dashboard' | 'installed' | 'browse' | 'updates' | 'profiles'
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
  openDetailId: null,
  featuredMods: [],
  featuredIdx: 0,
  shelfMods: [],
  profilesCache: [],
  filePath: '',
  modpacksCache: [],
  modpackFilter: 'all',
  modpacksRepo: '345Lith/orbit-mod-manager',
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
  uiState.page = 1;
  document.querySelectorAll('.nav-item[data-view]').forEach(b => {
    b.classList.toggle('active', b.dataset.view === view);
  });

  const isDash = view === 'dashboard';
  const isModList = view === 'installed' || view === 'browse';
  const hideTopbar = isDash || view === 'settings';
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

  // Keep Mission Control hero synced live
  const mcTitle = $('mc-profile-title');
  if (mcTitle) {
    mcTitle.textContent = s.activeProfileName || 'Custom KSP Setup';
    $('mc-status-text').textContent = s.kspRunning
      ? `FLIGHT IN PROGRESS · KSP ${s.kspVersion}`
      : `READY FOR LAUNCH · KSP ${s.kspVersion}`;
    $('mc-profile-sub').textContent = `${mainModCount} active mods · ${fmtBytes(s.gameDataSize)} GameData · ${s.switchMode === 'instant' ? 'Instant Swap enabled' : 'Space-Saving mode'}`;
    $('mc-kill-btn').classList.toggle('hidden', !s.kspRunning);
  }

  if (s.activeJob && !uiState.busy) {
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
    settings: 'Launcher Settings',
  };
  $('view-title').textContent = titles[uiState.view] || 'Mods';
  $('result-count').textContent = uiState.view === 'profiles'
    ? `${uiState.total} saved profile${uiState.total === 1 ? '' : 's'}`
    : uiState.view === 'modpacks'
      ? `${uiState.total} verified modpack${uiState.total === 1 ? '' : 's'}`
      : uiState.view === 'files'
        ? `${uiState.total} item${uiState.total === 1 ? '' : 's'}`
        : uiState.view === 'settings'
          ? 'Performance & storage preferences'
          : `${uiState.total.toLocaleString()} mod${uiState.total === 1 ? '' : 's'}`;

  const isProfiles = uiState.view === 'profiles';
  const isModpacks = uiState.view === 'modpacks';
  const isFiles = uiState.view === 'files';
  const isSettings = uiState.view === 'settings';
  $('toggle-compat-wrap').style.display = uiState.view === 'browse' ? 'inline-flex' : 'none';
  $('toggle-auto-wrap').style.display = uiState.view === 'installed' ? 'inline-flex' : 'none';
  $('sort-dropdown').style.display = (isProfiles || isModpacks || isFiles || isSettings) ? 'none' : '';
  document.querySelector('.segmented').style.display = (isProfiles || isModpacks || isFiles || isSettings) ? 'none' : 'inline-flex';
  $('btn-submit-modpack').classList.toggle('hidden', !isModpacks);
  $('btn-refresh-modpacks').classList.toggle('hidden', !isModpacks);
  $('btn-open-explorer').classList.toggle('hidden', !isFiles);
  $('btn-save-profile').classList.toggle('hidden', !isProfiles);
  $('btn-clean-slate').classList.toggle('hidden', !isProfiles);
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
    const stagger = Math.min(idx, 12);
    const pills = [];
    if (m.hasUpdate) pills.push(`<span class="pill update">Update</span>`);
    else if (m.installed && m.autoInstalled) pills.push(`<span class="pill dep">Dep</span>`);
    else if (m.installed) pills.push(`<span class="pill installed">Installed</span>`);
    else if (m.installedConflicts && m.installedConflicts.length) {
      const names = m.installedConflicts.map(c => c.name).join(', ');
      pills.push(`<span class="pill incompat" title="Conflicts with: ${esc(names)}">⚠ Conflict</span>`);
    }
    if (!m.compatible) pills.push(`<span class="pill incompat">${esc(m.kspVersion)}</span>`);

    let actionHtml = '';
    if (m.hasUpdate) {
      actionHtml = `<button class="btn amber sm" data-action="upgrade" data-id="${esc(m.id)}" ${uiState.busy ? 'disabled' : ''}>Update</button>`;
    } else if (m.installed) {
      const qLabel = uiState.queueRemove.has(m.id) ? 'Queued −' : 'Remove';
      actionHtml = `<button class="btn ${uiState.queueRemove.has(m.id) ? 'secondary' : 'danger'} sm" data-action="remove" data-id="${esc(m.id)}" ${uiState.busy ? 'disabled' : ''}>${qLabel}</button>`;
    } else {
      const qLabel = uiState.queueInstall.has(m.id) ? 'Queued +' : 'Install';
      actionHtml = `<button class="btn ${uiState.queueInstall.has(m.id) ? 'secondary' : 'primary'} sm" data-action="install" data-id="${esc(m.id)}" ${uiState.busy ? 'disabled' : ''}>${qLabel}</button>`;
    }

    const queueBtn = !m.hasUpdate
      ? `<button class="btn ghost sm" title="Add/remove from batch queue" data-queue="${m.installed ? 'remove' : 'install'}" data-id="${esc(m.id)}">${isQueued ? '✓' : '+'}</button>`
      : '';

    return `
      <article class="mod-card card-enter ${isQueued ? 'queued' : ''}" style="--stagger:${stagger}" data-open="${esc(m.id)}">
        <div class="mod-banner">
          <div class="mod-banner-fallback">${fallbackIconForMod(m.tags)}</div>
          <img data-thumb-id="${esc(m.id)}" alt="" loading="lazy" />
          <div class="mod-banner-pills">${pills.join('')}</div>
        </div>
        <div class="mod-card-body">
          <div class="card-head">
            <div class="card-title-block">
              <div class="card-title" title="${esc(m.name)}">${esc(m.name)}</div>
              <div class="card-author">by ${esc(m.author)}</div>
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
              <span title="Version">${esc(m.installed ? m.installedVersion : m.version)}</span>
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
    card.addEventListener('click', e => {
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        e.stopPropagation();
        runCkanAction(actionBtn.dataset.action, [actionBtn.dataset.id]);
        return;
      }
      const qBtn = e.target.closest('[data-queue]');
      if (qBtn) {
        e.stopPropagation();
        const id = qBtn.dataset.id;
        const set = qBtn.dataset.queue === 'install' ? uiState.queueInstall : uiState.queueRemove;
        if (set.has(id)) set.delete(id); else set.add(id);
        fetchMods();
        return;
      }
      openModDetail(card.dataset.open);
    });
  });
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
  if (m.installed) badges.push(`<span class="pill installed">Installed ${esc(m.installedVersion)}</span>`);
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

  $('detail-body').innerHTML = `
    <div class="detail-banner hidden" id="detail-banner-wrap"><img id="detail-banner-img" alt="" /></div>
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
    ${relBlock('Dependencies', m.dependsInfo)}
    ${relBlock('Recommends', m.recommendsInfo)}
    ${relBlock('Suggests', m.suggestsInfo)}
    ${relBlock('Conflicts', m.conflictsInfo, 'conflict')}
    ${links.length ? `<div class="rel-section"><h4>Links</h4><div class="links-row">${links.join('')}</div></div>` : ''}
  `;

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

  $('drawer-backdrop').classList.remove('hidden');
  $('detail-drawer').classList.remove('hidden');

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
  $('drawer-backdrop').classList.add('hidden');
  $('detail-drawer').classList.add('hidden');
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

  container.innerHTML = profiles.map(p => {
    const diff = p.diff || {};
    const isActive = Boolean(diff.isExactMatch);
    const previewMods = (p.allMods || []).filter(m => !m.autoInstalled).slice(0, 8);
    const extraCount = Math.max(0, (p.explicitCount || (p.mods || []).length) - previewMods.length);
    let diffText = 'Matches your currently installed mods';
    if (!isActive) {
      const bits = [];
      if (diff.toRemove?.length) bits.push(`−${diff.toRemove.length} to remove`);
      if (diff.toInstall?.length) bits.push(`+${diff.toInstall.length} to install`);
      diffText = bits.length ? `Switch diff: ${bits.join('  ·  ')}` : 'Ready to switch';
    }

    return `
      <article class="profile-card ${isActive ? 'active-profile' : ''}" style="--prof-color:${esc(p.color || '#7dd3fc')}">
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
        </div>
        <div class="profile-mods-preview">
          ${previewMods.length
            ? previewMods.map(m => `<span class="mini-tag">${esc(m.name)}</span>`).join('') + (extraCount ? `<span class="mini-tag">+${extraCount} more</span>` : '')
            : `<span class="mini-tag">Vanilla Stock KSP</span>`
          }
        </div>
        <div class="profile-diff">${esc(diffText)}</div>
        <div class="profile-actions">
          ${isActive
            ? `<button class="btn secondary sm" disabled>✓ Currently Active</button>`
            : `<button class="btn primary sm" data-prof-switch="${esc(p.id)}" ${uiState.busy ? 'disabled' : ''}>Switch to Profile</button>`
          }
          <button class="btn secondary sm" data-prof-edit="${esc(p.id)}" title="Rename profile or edit description and color">Rename</button>
          <button class="btn secondary sm" data-prof-update="${esc(p.id)}" title="Overwrite this profile with your currently installed mods">Update</button>
          <a class="btn ghost sm" href="/api/profiles/${encodeURIComponent(p.id)}/export" download="${esc(p.id)}.ckan">Export</a>
          <button class="btn danger sm" style="margin-left:auto" data-prof-delete="${esc(p.id)}">Delete</button>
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
      ${packs.length ? packs.map(p => `
        <article class="profile-card" style="--prof-color:${esc(p.color)}">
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
            ${p.modPreviews.slice(0, 8).map(m => `<button class="mini-tag" style="cursor:pointer" data-mp-mod="${esc(m.id)}">${esc(m.name)}</button>`).join('')}
            ${p.modPreviews.length > 8 ? `<span class="mini-tag">+${p.modPreviews.length - 8} more</span>` : ''}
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
      $('modal-icon').textContent = '📦';
      $('modal-title').textContent = `Install "${pack.name}"?`;
      $('modal-sub').textContent = `${pack.modCount} verified mods (${fmtBytes(pack.totalSize)}) · Saved automatically as a Profile.`;
      $('modal-body').innerHTML = `
        <div class="modal-note">
          <strong>100% Verified Safe:</strong> Orbit only downloads official mods from the verified CKAN-meta catalog with SHA-256 checks — never arbitrary files. Your current setup is safe if you saved it as a Profile first!
        </div>
      `;
      $('modal-footer').innerHTML = `
        <button class="btn secondary" id="modal-cancel">Cancel</button>
        <button class="btn primary" id="modal-go-mp">Install Modpack</button>
      `;
      $('modal-cancel').addEventListener('click', closeModal);
      $('modal-go-mp').addEventListener('click', async () => {
        closeModal();
        const r = await fetch('/api/modpacks/install', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: pack.id, saveOnly: false }),
        });
        const d = await r.json();
        if (!r.ok) return toast(d.error || 'Install failed', 'err');
        if (d.alreadyActive) return toast(`"${pack.name}" is already installed & saved to Profiles!`, 'ok');
        attachJobStream(d.jobId, d.title);
      });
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
  const res = await fetch('/api/settings');
  const s = await res.json();
  uiState.page = 1;
  uiState.pages = 1;
  renderPagination();
  updateHeaderBar();

  const isInstant = s.switchMode === 'instant';
  const curTheme = currentThemeId || s.theme || 'orbital';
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
      <h2>Orbit App Updates</h2>
      <p class="settings-sub">Check GitHub Releases for newer versions of Orbit and update in one click.</p>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div class="meta-val" id="settings-app-ver">Installed: ${esc($('app-version-label').textContent)}</div>
        <button class="btn primary sm" id="btn-check-app-update">Check for Orbit Updates</button>
      </div>
    </section>

    <section class="settings-card">
      <h2>KSP Installation Folder</h2>
      <p class="settings-sub">Orbit auto-detects Steam &amp; GOG installs, or you can enter a custom Kerbal Space Program path.</p>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <input class="form-input" id="settings-ksp-path" type="text" value="${esc(s.kspPath || '')}" style="flex:1;min-width:260px;font-family:var(--mono);font-size:12.5px;" />
        <button class="btn secondary" id="btn-autodetect-ksp">Auto-Detect</button>
        <button class="btn primary" id="btn-save-ksp-path">Save Path</button>
      </div>
    </section>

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
          <div class="mode-desc">Stashes each profile's extracted mod folders on the same drive and swaps them via instant NTFS directory rename. Switches in under 0.1 seconds!</div>
          <div class="mode-tag">Uses extra SSD space · &lt; 0.1s switch</div>
        </button>
      </div>
    </section>

    <section class="settings-card">
      <h2>Storage &amp; Disk Space</h2>
      <p class="settings-sub">Monitor free space on your KSP drive and manage cached Instant Swap folders.</p>
      <div class="storage-grid">
        <div class="meta-box">
          <div class="meta-label">Free Drive Space</div>
          <div class="meta-val">${fmtBytes(s.freeBytes)}</div>
        </div>
        <div class="meta-box">
          <div class="meta-label">Active GameData</div>
          <div class="meta-val">${fmtBytes(s.gameDataSize)}</div>
        </div>
        <div class="meta-box">
          <div class="meta-label">Cached Profile Stash</div>
          <div class="meta-val">${fmtBytes(s.stashBytes)} (${s.stashedProfiles.length} cached)</div>
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
        <button class="btn danger sm" id="btn-clear-stash" ${s.stashBytes === 0 ? 'disabled' : ''}>Clear Cached Profile Folders</button>
      </div>
    </section>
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
  if (uiState.busy) return toast('Another CKAN task is already running', 'err');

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
  const bar = $('activity-bar');
  const log = $('activity-log');
  const spinner = $('activity-spinner');
  const closeBtn = $('activity-close');

  bar.classList.remove('hidden');
  closeBtn.classList.add('hidden');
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
    if (d.speedBps) dlSpeedBps = d.speedBps;
    if (d.etaSec !== undefined) dlEtaSec = d.etaSec;
    if (d.downloadedBytes) dlDownloaded = d.downloadedBytes;
    if (d.totalBytes) dlTotal = d.totalBytes;
    renderActivityStats();
  });
  es.addEventListener('done', async e => {
    clearInterval(ticker);
    es.close();
    const { status, exitCode } = JSON.parse(e.data);
    const totalSec = (Date.now() - startMs) / 1000;
    const totalStr = fmtDuration(totalSec, true);
    uiState.busy = false;
    closeBtn.classList.remove('hidden');
    $('activity-title').textContent = title;
    if (status === 'done') {
      spinner.className = 'spinner done';
      $('activity-pct').textContent = `Done in ${totalStr}`;
      $('progress-fill').style.width = '100%';
      toast(`${title} — done in ${totalStr}!`, 'ok');
    } else {
      spinner.className = 'spinner error';
      $('activity-pct').textContent = `Exit ${exitCode}`;
      log.classList.remove('hidden');
      $('activity-expand-label').textContent = 'Hide Log ▼';
      toast(`${title} stopped`, 'err');
      showErrorModal(title, log.textContent);
    }
    await fetchStatus();
    if (uiState.view === 'dashboard') await loadDashboard(); else await fetchMods();
    if (uiState.openDetailId) openModDetail(uiState.openDetailId);
    if (status === 'done' && typeof onSuccess === 'function') onSuccess();
  });
  es.onerror = () => { clearInterval(ticker); es.close(); uiState.busy = false; closeBtn.classList.remove('hidden'); };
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
    if ((e.key === '/' || (e.ctrlKey && e.key.toLowerCase() === 'k')) && document.activeElement !== searchInput) {
      if (uiState.view === 'dashboard') switchView('browse');
      e.preventDefault();
      searchInput.focus();
    } else if (e.key === 'Escape') {
      if (!$('modal-backdrop').classList.contains('hidden')) closeModal();
      else if (uiState.openDetailId) closeDetail();
      else if (document.activeElement === searchInput) searchInput.blur();
    }
  });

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
      const parsed = JSON.parse(await file.text());
      const mods = Array.isArray(parsed.depends) ? parsed.depends.map(d => d.name).filter(Boolean) : (Array.isArray(parsed.mods) ? parsed.mods : []);
      openCreateProfileModal('import', { name: parsed.name || file.name.replace(/\.(ckan|json)$/i, ''), description: parsed.abstract || parsed.description || '', mods });
    } catch { toast('Invalid .ckan or JSON profile file', 'err'); }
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
    if (e.target.closest('#activity-close')) return;
    const hidden = $('activity-log').classList.toggle('hidden');
    $('activity-expand-label').textContent = hidden ? 'Show Log ▲' : 'Hide Log ▼';
  });
  $('activity-close').addEventListener('click', () => $('activity-bar').classList.add('hidden'));

  // Top update pill
  $('btn-app-update').addEventListener('click', () => {
    if (latestAppUpdateInfo) openAppUpdateModal(latestAppUpdateInfo);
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
