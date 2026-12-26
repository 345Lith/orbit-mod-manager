const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const engine = require('./orbit-engine');
const tools = require('./orbit-tools');
const pkg = require('./package.json');

const APP_VERSION = pkg.version || '2.0.0';
const GITHUB_REPO = '345Lith/orbit-mod-manager';
const MODPACKS_LOCAL_FILE = path.join(__dirname, 'modpacks.json');
const MODPACKS_REMOTE_URL = `https://raw.githubusercontent.com/${GITHUB_REPO}/main/modpacks.json`;
const COMMUNITY_ISSUES_URL = `https://api.github.com/repos/${GITHUB_REPO}/issues?labels=modpack-approved&state=open&per_page=50`;

let modpacksCache = { fetchedAt: 0, packs: [] };

function sanitizePackMods(rawMods) {
  if (!Array.isArray(rawMods)) return [];
  const valid = [];
  const seen = new Set();
  for (const id of rawMods) {
    if (typeof id !== 'string') continue;
    const clean = id.trim();
    if (!clean || seen.has(clean)) continue;
    // Security: ONLY allow mod identifiers that exist in the verified CKAN-meta catalog!
    if (state.modsById.has(clean)) {
      seen.add(clean);
      valid.push(clean);
    }
  }
  return valid;
}

function enrichModpack(pack) {
  const validMods = sanitizePackMods(pack.mods);
  let totalSize = 0;
  const modPreviews = validMods.map(id => {
    const m = state.modsById.get(id);
    if (m) totalSize += (m.installSize || m.downloadSize || 0);
    return { id, name: m ? m.name : id, installed: Boolean(m?.installed) };
  });
  return {
    id: String(pack.id || slugifyProfile(pack.name)),
    name: String(pack.name || 'Untitled Modpack').slice(0, 80),
    author: String(pack.author || 'Community').slice(0, 40),
    official: Boolean(pack.official),
    category: String(pack.category || 'Community'),
    color: /^#[0-9a-fA-F]{6}$/.test(pack.color || '') ? pack.color : '#7dd3fc',
    description: String(pack.description || '').slice(0, 500),
    tags: Array.isArray(pack.tags) ? pack.tags.slice(0, 5).map(String) : [],
    mods: validMods,
    modPreviews,
    modCount: validMods.length,
    totalSize,
    sourceUrl: pack.sourceUrl || null,
  };
}

async function fetchModpacksCatalog(force = false) {
  if (!force && modpacksCache.packs.length && Date.now() - modpacksCache.fetchedAt < 5 * 60 * 1000) {
    return modpacksCache.packs.map(enrichModpack);
  }

  let officialPacks = [];
  // 1. Try live official modpacks.json from GitHub, fallback to bundled modpacks.json
  try {
    const r = await fetch(MODPACKS_REMOTE_URL, { headers: { 'User-Agent': `Orbit-Mod-Manager/${APP_VERSION}` } });
    if (r.ok) officialPacks = await r.json();
  } catch {}
  if (!officialPacks.length) {
    try {
      if (fs.existsSync(MODPACKS_LOCAL_FILE)) {
        officialPacks = JSON.parse(fs.readFileSync(MODPACKS_LOCAL_FILE, 'utf8'));
      }
    } catch {}
  }

  // 2. Fetch approved community modpacks from GitHub Issues labeled `modpack-approved`
  const communityPacks = [];
  try {
    const r = await fetch(COMMUNITY_ISSUES_URL, {
      headers: { 'User-Agent': `Orbit-Mod-Manager/${APP_VERSION}`, Accept: 'application/vnd.github+json' },
    });
    if (r.ok) {
      const issues = await r.json();
      for (const issue of (Array.isArray(issues) ? issues : [])) {
        const body = String(issue.body || '');
        const jsonMatch = body.match(/```json\s*([\s\S]*?)```/i);
        if (!jsonMatch) continue;
        try {
          const parsed = JSON.parse(jsonMatch[1]);
          if (parsed && parsed.name && Array.isArray(parsed.mods) && parsed.mods.length) {
            communityPacks.push({
              id: `community-${issue.number}`,
              name: parsed.name,
              author: issue.user?.login || parsed.author || 'Community',
              official: false,
              category: parsed.category || 'Community',
              color: parsed.color || '#9db4ff',
              description: parsed.description || '',
              tags: parsed.tags || ['community'],
              mods: parsed.mods,
              sourceUrl: issue.html_url,
            });
          }
        } catch {}
      }
    }
  } catch {}

  const combined = [...officialPacks, ...communityPacks];
  modpacksCache = { fetchedAt: Date.now(), packs: combined };
  return combined.map(enrichModpack).filter(p => p.modCount > 0);
}

function compareSemver(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

let cachedAppUpdate = null;
async function checkOrbitAppUpdate(force = false) {
  if (!force && cachedAppUpdate && Date.now() - cachedAppUpdate.checkedAt < 10 * 60 * 1000) {
    return cachedAppUpdate;
  }
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers: { 'User-Agent': `Orbit-Mod-Manager/${APP_VERSION}`, Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
  const rel = await res.json();
  const latestVersion = String(rel.tag_name || '').replace(/^v/i, '');
  const installer = (rel.assets || []).find(a => /\.exe$/i.test(a.name) && /setup/i.test(a.name))
    || (rel.assets || []).find(a => /\.exe$/i.test(a.name));
  cachedAppUpdate = {
    checkedAt: Date.now(),
    currentVersion: APP_VERSION,
    latestVersion,
    hasUpdate: Boolean(latestVersion && compareSemver(latestVersion, APP_VERSION) > 0),
    releaseUrl: rel.html_url || `https://github.com/${GITHUB_REPO}/releases`,
    releaseNotes: rel.body || '',
    downloadUrl: installer ? installer.browser_download_url : null,
    assetName: installer ? installer.name : null,
    assetSize: installer ? installer.size : 0,
  };
  return cachedAppUpdate;
}

const PORT = process.env.PORT ? Number(process.env.PORT) : 3847;
const PUBLIC_DIR = path.join(__dirname, 'public');
const LOCAL_APPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const CKAN_APPDATA = path.join(LOCAL_APPDATA, 'CKAN');
const DEFAULT_KSP_PATH = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Kerbal Space Program';

// Writable data directory (uses %APPDATA%\Orbit when packaged inside Electron asar)
let DATA_DIR = path.join(APPDATA, 'Orbit');
let PROFILES_DIR = path.join(DATA_DIR, 'profiles');
let SETTINGS_FILE = path.join(DATA_DIR, 'orbit-settings.json');
let THUMB_CACHE_FILE = path.join(DATA_DIR, 'thumb-cache.json');
let thumbCache = {};
let thumbSaveTimer = null;

function loadThumbCache() {
  try {
    if (fs.existsSync(THUMB_CACHE_FILE)) {
      thumbCache = JSON.parse(fs.readFileSync(THUMB_CACHE_FILE, 'utf8')) || {};
    }
  } catch { thumbCache = {}; }
}

function scheduleSaveThumbCache() {
  if (thumbSaveTimer) return;
  thumbSaveTimer = setTimeout(() => {
    thumbSaveTimer = null;
    try { fs.writeFileSync(THUMB_CACHE_FILE, JSON.stringify(thumbCache), 'utf8'); } catch {}
  }, 1500);
}

async function resolveModThumb(mod) {
  if (!mod) return null;
  if (Object.prototype.hasOwnProperty.call(thumbCache, mod.id)) {
    return thumbCache[mod.id];
  }

  let url = null;
  const res = mod.resources || {};

  // 1. SpaceDock API real mod banner screenshot
  if (res.spacedock) {
    const m = String(res.spacedock).match(/spacedock\.info\/mod\/(\d+)/i);
    if (m) {
      try {
        const apiRes = await fetch(`https://spacedock.info/api/mod/${m[1]}`, {
          headers: { 'User-Agent': `Orbit-Mod-Manager/${APP_VERSION}` },
          signal: AbortSignal.timeout(4500),
        });
        if (apiRes.ok) {
          const data = await apiRes.json();
          if (data && data.background) {
            url = data.background.startsWith('http')
              ? data.background
              : `https://spacedock.info${data.background.startsWith('/') ? '' : '/'}${data.background}`;
          }
        }
      } catch {}
    }
  }

  // 2. GitHub OpenGraph repo banner fallback (instant, no API rate limit!)
  if (!url && res.repository) {
    const gh = String(res.repository).match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
    if (gh) {
      const owner = gh[1];
      const repo = gh[2].replace(/\.git$/i, '');
      url = `https://opengraph.githubassets.com/1/${owner}/${repo}`;
    }
  }

  thumbCache[mod.id] = url;
  scheduleSaveThumbCache();
  return url;
}

function initDataDir(customDir) {
  DATA_DIR = customDir || path.join(APPDATA, 'Orbit');
  PROFILES_DIR = path.join(DATA_DIR, 'profiles');
  SETTINGS_FILE = path.join(DATA_DIR, 'orbit-settings.json');
  THUMB_CACHE_FILE = path.join(DATA_DIR, 'thumb-cache.json');
  fs.mkdirSync(PROFILES_DIR, { recursive: true });
  loadThumbCache();

  // One-time migration of legacy local profiles from dev folder if new folder is empty
  try {
    const legacyProfiles = path.join(__dirname, 'profiles');
    if (fs.existsSync(legacyProfiles) && fs.readdirSync(PROFILES_DIR).length === 0) {
      for (const f of fs.readdirSync(legacyProfiles).filter(x => x.endsWith('.json'))) {
        fs.copyFileSync(path.join(legacyProfiles, f), path.join(PROFILES_DIR, f));
      }
    }
    const legacySettings = path.join(__dirname, 'orbit-settings.json');
    if (fs.existsSync(legacySettings) && !fs.existsSync(SETTINGS_FILE)) {
      fs.copyFileSync(legacySettings, SETTINGS_FILE);
    }
  } catch {}
}

// ---------- Helpers ----------

function parseKspVer(v) {
  if (!v || v === 'any') return null;
  const parts = String(v).split('.').map(n => parseInt(n, 10));
  return [parts[0] || 0, parts[1] || 0, parts[2] ?? -1];
}

function compareKspVer(a, b) {
  for (let i = 0; i < 3; i++) {
    const av = a[i] < 0 ? 0 : a[i];
    const bv = b[i] < 0 ? 0 : b[i];
    if (av !== bv) return av - bv;
  }
  return 0;
}

function isModuleCompatible(mod, compatVersions) {
  if (!mod) return false;
  if (mod.ksp_version === 'any') return true;
  if (!mod.ksp_version && !mod.ksp_version_min && !mod.ksp_version_max) return true;

  for (const cvStr of compatVersions) {
    const cv = parseKspVer(cvStr);
    if (!cv) continue;
    if (mod.ksp_version) {
      const mv = parseKspVer(mod.ksp_version);
      if (mv) {
        if (mv[0] === cv[0] && mv[1] === cv[1]) {
          if (mv[2] < 0 || cv[2] < 0 || mv[2] === cv[2]) return true;
        }
      }
    } else {
      const minV = mod.ksp_version_min ? parseKspVer(mod.ksp_version_min) : [0, 0, 0];
      const maxV = mod.ksp_version_max ? parseKspVer(mod.ksp_version_max) : [99, 99, 99];
      // Treat 2-part max version (e.g. "1.12") as covering all patches (1.12.99)
      const maxAdj = maxV[2] < 0 ? [maxV[0], maxV[1], 9999] : maxV;
      const minAdj = minV[2] < 0 ? [minV[0], minV[1], 0] : minV;
      const cvAdj = cv[2] < 0 ? [cv[0], cv[1], 0] : cv;
      if (compareKspVer(cvAdj, minAdj) >= 0 && compareKspVer(cvAdj, maxAdj) <= 0) {
        return true;
      }
    }
  }
  return false;
}

function compareCkanVersion(a, b) {
  // Sort primarily by release_date if available, fallback to epoch + numeric version compare
  const da = a.release_date ? Date.parse(a.release_date) : 0;
  const db = b.release_date ? Date.parse(b.release_date) : 0;
  if (da && db && da !== db) return da - db;

  const parseEpoch = s => {
    const str = String(s || '0');
    const idx = str.indexOf(':');
    if (idx > -1) {
      return { epoch: parseInt(str.slice(0, idx), 10) || 0, rest: str.slice(idx + 1) };
    }
    return { epoch: 0, rest: str };
  };
  const ea = parseEpoch(a.version);
  const eb = parseEpoch(b.version);
  if (ea.epoch !== eb.epoch) return ea.epoch - eb.epoch;
  return ea.rest.localeCompare(eb.rest, undefined, { numeric: true, sensitivity: 'base' });
}

function normalizeAuthor(author) {
  if (Array.isArray(author)) return author.join(', ');
  return author || 'Unknown';
}

function getDirSizeFast(dirPath) {
  let total = 0;
  try {
    const stack = [dirPath];
    while (stack.length) {
      const cur = stack.pop();
      const entries = fs.readdirSync(cur, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(cur, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (e.isFile()) {
          try { total += fs.statSync(full).size; } catch {}
        }
      }
    }
  } catch {}
  return total;
}

// ---------- State & CKAN Cache ----------

let state = {
  instanceName: 'KSP-Steam',
  kspPath: DEFAULT_KSP_PATH,
  kspVersion: '1.12.5',
  compatVersions: ['1.12.5', '1.12', '1.11', '1.10', '1.9', '1.8'],
  ckanExe: null,
  modsById: new Map(),
  modsList: [],
  installedCount: 0,
  updatesCount: 0,
  compatibleCount: 0,
  gameDataSize: 0,
  lastLoaded: 0,
};

function findCkanExe(kspPath) {
  const candidates = [
    path.join(kspPath, 'ckan.exe'),
    path.join(kspPath, 'ckan-windows.exe'),
    path.join(CKAN_APPDATA, 'ckan.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return 'ckan.exe';
}

// Cached repo catalog so post-install/switch reloads skip re-parsing 38MB JSON
let repoCache = {
  signature: '',
  availableRaw: null,
  downloadCounts: null,
};

function getReposSignature(reposDir) {
  try {
    if (!fs.existsSync(reposDir)) return '';
    return fs.readdirSync(reposDir)
      .filter(f => f.endsWith('.json') && f !== 'etags.json')
      .sort()
      .map(f => {
        try { const st = fs.statSync(path.join(reposDir, f)); return `${f}:${st.size}:${st.mtimeMs}`; }
        catch { return f; }
      })
      .join('|');
  } catch { return ''; }
}

function refreshGameDataSizeAsync(kspPath) {
  setTimeout(() => {
    try {
      state.gameDataSize = getDirSizeFast(path.join(kspPath, 'GameData'));
    } catch {}
  }, 50);
}

function loadCkanData(forceRepoReload = false) {
  const t0 = Date.now();
  const orbitSettings = readOrbitSettings();

  // 1. Auto-detect KSP install (or use saved custom path)
  const kspPath = engine.detectKspPath(orbitSettings.kspPath);
  const instanceName = path.basename(kspPath) || 'Kerbal Space Program';

  // 2. Detect KSP version & compatible range
  const kspVersion = engine.detectKspVersion(kspPath);
  const majorMinor = kspVersion.split('.').slice(0, 2).join('.');
  const compatVersions = [...new Set([kspVersion, majorMinor, '1.12', '1.11', '1.10', '1.9', '1.8'])];

  // 3. Installed modules from Orbit's own registry (<KSP>\Orbit\registry.json)
  const installedMap = new Map();
  try {
    const reg = engine.readOrbitRegistry(kspPath);
    const inst = reg.installed_modules || {};
    for (const [id, info] of Object.entries(inst)) {
      const filesArr = Array.isArray(info.installed_files)
        ? info.installed_files
        : (info.installed_files ? Object.keys(info.installed_files) : []);
      installedMap.set(id, {
        version: info.version || info.source_module?.version || '',
        install_time: info.install_time || null,
        auto_installed: Boolean(info.auto_installed),
        disabled: Boolean(info.disabled),
        pinned: Boolean(info.pinned),
        installed_files_count: filesArr.length,
        mod_folder: engine.getModPrimaryFolder(filesArr),
        source_module: info.source_module || null,
      });
    }
  } catch (e) {
    console.error('Failed to read Orbit registry:', e.message);
  }

  // 4. Available modules & download counts from Orbit catalog (with legacy fallback on first boot)
  const orbitCatalogPath = engine.getCatalogPath(DATA_DIR);
  const hasOrbitCatalog = fs.existsSync(orbitCatalogPath);
  const reposDir = path.join(CKAN_APPDATA, 'repos');
  const sig = hasOrbitCatalog
    ? (() => { const st = fs.statSync(orbitCatalogPath); return `orbit:${st.size}:${st.mtimeMs}`; })()
    : getReposSignature(reposDir);

  let availableRaw;
  let downloadCounts;

  if (!forceRepoReload && repoCache.availableRaw && repoCache.signature === sig) {
    availableRaw = new Map(repoCache.availableRaw);
    downloadCounts = repoCache.downloadCounts;
  } else {
    availableRaw = new Map();
    downloadCounts = {};
    if (hasOrbitCatalog) {
      try {
        const data = JSON.parse(fs.readFileSync(orbitCatalogPath, 'utf8'));
        if (data.download_counts) Object.assign(downloadCounts, data.download_counts);
        if (data.available_modules) {
          for (const [id, entry] of Object.entries(data.available_modules)) {
            availableRaw.set(id, entry.module_version || {});
          }
        }
      } catch (err) {
        console.error('Failed to parse Orbit catalog.json:', err.message);
      }
    } else {
      try {
        if (fs.existsSync(reposDir)) {
          const files = fs.readdirSync(reposDir).filter(f => f.endsWith('.json') && f !== 'etags.json');
          for (const f of files) {
            try {
              const data = JSON.parse(fs.readFileSync(path.join(reposDir, f), 'utf8'));
              if (data.download_counts) Object.assign(downloadCounts, data.download_counts);
              if (data.available_modules) {
                for (const [id, entry] of Object.entries(data.available_modules)) {
                  if (!availableRaw.has(id)) availableRaw.set(id, entry.module_version || {});
                  else Object.assign(availableRaw.get(id), entry.module_version || {});
                }
              }
            } catch {}
          }
        }
      } catch {}
    }
    repoCache = { signature: sig, availableRaw: new Map(availableRaw), downloadCounts };
  }

  // Ensure any installed-only module is also represented
  for (const [id, inst] of installedMap.entries()) {
    if (!availableRaw.has(id) && inst.source_module) {
      availableRaw.set(id, { [inst.version]: inst.source_module });
    }
  }

  // 5. Build unified mod list
  const modsById = new Map();
  const modsList = [];
  let installedCount = 0;
  let updatesCount = 0;
  let compatibleCount = 0;

  for (const [id, versionsObj] of availableRaw.entries()) {
    const allVersions = Object.values(versionsObj).filter(Boolean);
    if (!allVersions.length) continue;

    allVersions.sort(compareCkanVersion);
    const compatList = allVersions.filter(v => isModuleCompatible(v, compatVersions));
    const compatible = compatList.length > 0;
    const latest = compatible ? compatList[compatList.length - 1] : allVersions[allVersions.length - 1];
    const inst = installedMap.get(id) || null;
    const installed = Boolean(inst);

    let hasUpdate = false;
    if (installed && compatible && inst.version && latest.version && inst.version !== latest.version) {
      const cmp = compareCkanVersion(inst.source_module || { version: inst.version }, latest);
      if (cmp < 0) hasUpdate = true;
    }

    if (installed) installedCount++;
    if (hasUpdate) updatesCount++;
    if (compatible) compatibleCount++;

    const modRecord = {
      id,
      name: latest.name || id,
      abstract: latest.abstract || '',
      description: latest.description || '',
      author: normalizeAuthor(latest.author),
      version: latest.version || '',
      installedVersion: inst ? inst.version : null,
      installed,
      autoInstalled: inst ? inst.auto_installed : false,
      disabled: inst ? inst.disabled : false,
      pinned: inst ? inst.pinned : false,
      modFolder: inst ? inst.mod_folder : '',
      installTime: inst ? inst.install_time : null,
      installedFilesCount: inst ? inst.installed_files_count : 0,
      hasUpdate,
      compatible,
      kspVersion: latest.ksp_version || (latest.ksp_version_min || latest.ksp_version_max
        ? `${latest.ksp_version_min || '*'} – ${latest.ksp_version_max || '*'}`
        : 'any'),
      license: Array.isArray(latest.license) ? latest.license.join(', ') : (latest.license || 'Unknown'),
      tags: Array.isArray(latest.tags) ? latest.tags : [],
      downloads: downloadCounts[id] || 0,
      downloadSize: latest.download_size || 0,
      installSize: latest.install_size || 0,
      releaseDate: latest.release_date || null,
      resources: latest.resources || {},
      depends: (latest.depends || []).map(d => d.name).filter(Boolean),
      recommends: (latest.recommends || []).map(d => d.name).filter(Boolean),
      suggests: (latest.suggests || []).map(d => d.name).filter(Boolean),
      conflicts: (latest.conflicts || []).map(d => d.name).filter(Boolean),
      conflictRules: (latest.conflicts || []).filter(d => d && d.name),
      provides: Array.isArray(latest.provides) ? latest.provides : [],
      installedConflicts: [],
      versionCount: allVersions.length,
      downloadUrl: latest.download || null,
      downloadHash: latest.download_hash || null,
      installDirectives: latest.install || null,
      rawModule: latest,
      _searchText: `${latest.name || id} ${id} ${normalizeAuthor(latest.author)} ${latest.abstract || ''} ${(latest.tags || []).join(' ')}`.toLowerCase(),
      _releaseTs: latest.release_date ? (Date.parse(latest.release_date) || 0) : 0,
    };

    modsById.set(id, modRecord);
    modsList.push(modRecord);
  }

  // 6. Compute bidirectional conflict info against currently installed mods
  const installedMods = modsList.filter(m => m.installed);
  const conflictRuleMatches = (rule, targetMod) => {
    if (!rule || !targetMod) return false;
    const nameMatch = rule.name === targetMod.id || (targetMod.provides || []).includes(rule.name);
    if (!nameMatch) return false;
    // If rule specifies version bounds, check them loosely
    const ver = targetMod.installedVersion || targetMod.version || '';
    if (rule.max_version && ver && compareCkanVersion({ version: ver }, { version: rule.max_version }) > 0) {
      return false;
    }
    if (rule.min_version && ver && compareCkanVersion({ version: ver }, { version: rule.min_version }) < 0) {
      return false;
    }
    return true;
  };

  for (const mod of modsList) {
    if (mod.installed) continue;
    const found = new Map();
    for (const instMod of installedMods) {
      if (instMod.id === mod.id) continue;
      for (const rule of mod.conflictRules) {
        if (conflictRuleMatches(rule, instMod)) {
          found.set(instMod.id, { id: instMod.id, name: instMod.name });
        }
      }
      for (const rule of instMod.conflictRules) {
        if (conflictRuleMatches(rule, mod)) {
          found.set(instMod.id, { id: instMod.id, name: instMod.name });
        }
      }
    }
    mod.installedConflicts = [...found.values()];
  }

  compatibleCount = modsList.filter(m => m.compatible && m.installedConflicts.length === 0).length;

  // Pre-sort by downloads descending so default browse queries need zero sorting
  modsList.sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name));

  const prevSize = state.gameDataSize || 0;

  state = {
    instanceName,
    kspPath,
    kspVersion,
    compatVersions,
    ckanExe: findCkanExe(kspPath),
    modsById,
    modsList,
    installedCount,
    explicitInstalledCount: installedMods.filter(m => !m.autoInstalled).length,
    updatesCount,
    compatibleCount,
    gameDataSize: prevSize,
    lastLoaded: Date.now(),
  };

  refreshGameDataSizeAsync(kspPath);

  console.log(
    `Loaded ${modsList.length} mods (${compatibleCount} compatible, ${installedCount} installed, ${updatesCount} updates) in ${Date.now() - t0}ms`
  );
}

// ---------- Native Orbit Job Runner (Zero ckan.exe) ----------

const jobs = new Map();
let activeJobId = null;

function startOrbitJob(title, runnerFn, forceRepoReloadOnFinish = false) {
  if (activeJobId) {
    const existing = jobs.get(activeJobId);
    if (existing && existing.status === 'running') {
      throw new Error('Another Orbit operation is already in progress.');
    }
  }

  const id = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const abortController = new AbortController();
  const job = {
    id,
    title,
    status: 'running',
    progress: 0,
    logs: [],
    queue: [],
    clients: new Set(),
    abortController,
    startedAt: Date.now(),
    finishedAt: null,
    exitCode: null,
  };
  jobs.set(id, job);
  activeJobId = id;

  const pushEvent = (event, payload) => {
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of job.clients) {
      try { res.write(data); } catch {}
    }
  };

  const onLog = line => {
    const text = String(line || '').trim();
    if (!text) return;
    job.logs.push(text);
    if (job.logs.length > 600) job.logs.shift();
    pushEvent('log', { line: text });
  };

  const onQueueUpdate = items => {
    job.queue = Array.isArray(items) ? items : [];
    pushEvent('queue', { items: job.queue });
  };

  const onProgress = (pct, stats = null) => {
    const clamped = Math.min(100, Math.max(0, Math.round(pct)));
    if (clamped !== job.progress || stats) {
      job.progress = clamped;
      pushEvent('progress', {
        progress: clamped,
        speedBps: stats?.speedBps || 0,
        etaSec: stats?.etaSec ?? null,
        downloadedBytes: stats?.downloadedBytes || 0,
        totalBytes: stats?.totalBytes || 0,
      });
    }
  };

  const finishJob = (status, code) => {
    job.exitCode = code;
    job.status = status;
    job.progress = status === 'done' ? 100 : job.progress;
    job.finishedAt = Date.now();
    activeJobId = null;
    try { loadCkanData(forceRepoReloadOnFinish); } catch (e) { console.error('Reload error:', e); }
    pushEvent('done', { status, exitCode: code });
    for (const res of job.clients) { try { res.end(); } catch {} }
    job.clients.clear();
  };

  Promise.resolve()
    .then(() => runnerFn({ onLog, onProgress, onQueueUpdate, signal: abortController.signal }))
    .then(() => finishJob('done', 0))
    .catch(err => {
      const cancelled = abortController.signal.aborted || /cancelled/i.test(err?.message || '');
      onLog(cancelled ? 'Cancelled by user.' : `Error: ${err?.message || err}`);
      finishJob(cancelled ? 'cancelled' : 'error', cancelled ? 2 : 1);
    });

  return job;
}

// ---------- Profiles Storage ----------

function ensureProfilesDir() {
  if (!fs.existsSync(PROFILES_DIR)) fs.mkdirSync(PROFILES_DIR, { recursive: true });
}

function slugifyProfile(name) {
  const base = String(name || 'profile')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'profile';
  return base;
}

function snapshotCurrentMods() {
  const installed = state.modsList.filter(m => m.installed);
  const explicit = installed.filter(m => !m.autoInstalled).map(m => m.id).sort();
  const all = installed.map(m => ({
    id: m.id,
    name: m.name,
    version: m.installedVersion || m.version,
    autoInstalled: m.autoInstalled,
  })).sort((a, b) => a.name.localeCompare(b.name));
  const totalSize = installed.reduce((acc, m) => acc + (m.installSize || m.downloadSize || 0), 0);
  return { mods: explicit, allMods: all, modCount: all.length, explicitCount: explicit.length, totalSize };
}

function readAllProfiles() {
  ensureProfilesDir();
  const files = fs.readdirSync(PROFILES_DIR).filter(f => f.endsWith('.json'));
  const profiles = [];
  for (const f of files) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(PROFILES_DIR, f), 'utf8'));
      if (p && p.id) profiles.push(p);
    } catch {}
  }
  profiles.sort((a, b) => (Date.parse(b.updatedAt || b.createdAt || 0) || 0) - (Date.parse(a.updatedAt || a.createdAt || 0) || 0));
  return profiles;
}

function computeProfileDiff(profile) {
  const installedIds = new Set(state.modsList.filter(m => m.installed).map(m => m.id));
  const installedExplicit = state.modsList.filter(m => m.installed && !m.autoInstalled).map(m => m.id);
  const targetExplicit = new Set(profile.mods || []);
  const targetAll = new Set((profile.allMods || []).map(m => m.id).concat(profile.mods || []));

  const toInstall = (profile.mods || []).filter(id => !installedIds.has(id));
  const toRemove = installedExplicit.filter(id => !targetAll.has(id));
  // If profile is empty (Clean Slate) and anything is installed, mark all installed for removal
  const isCleanSlate = (profile.mods || []).length === 0;
  const isExactMatch = isCleanSlate
    ? installedIds.size === 0
    : toInstall.length === 0 && toRemove.length === 0 && installedExplicit.length === targetExplicit.size;

  return {
    toInstall,
    toRemove: isCleanSlate ? [...installedIds] : toRemove,
    isCleanSlate,
    isExactMatch,
  };
}

function saveProfileFile(profile) {
  ensureProfilesDir();
  fs.writeFileSync(path.join(PROFILES_DIR, `${profile.id}.json`), JSON.stringify(profile, null, 2), 'utf8');
}

// ---------- Orbit Settings & Instant Folder-Swap Engine ----------

const STOCK_GAMEDATA_KEEP = new Set(['squad', 'squadexpansion']);

function readOrbitSettings() {
  const defaults = {
    switchMode: 'ckan',
    theme: 'orbital',
    setupCompleted: false,
    downloadConcurrency: 3,
    isolateSaves: false,
    autoBackupSaves: true,
    launchArgs: { borderless: false, forceD3d11: false, customArgs: '' },
    totalPlaytimeSec: 0,
  };
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const loaded = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      return {
        ...defaults,
        ...loaded,
        launchArgs: { ...defaults.launchArgs, ...(loaded.launchArgs || {}) },
      };
    }
  } catch {}
  return defaults;
}

function writeOrbitSettings(next) {
  const merged = { ...readOrbitSettings(), ...next };
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function getFreeDiskSpaceBytes(dirPath) {
  try {
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(dirPath);
      return Number(st.bavail) * Number(st.bsize);
    }
  } catch {}
  return 0;
}

function getStashRoot() {
  return path.join(state.kspPath, 'OrbitProfiles');
}

function getStashStats() {
  const root = getStashRoot();
  if (!fs.existsSync(root)) return { stashBytes: 0, stashedProfiles: [] };
  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory());
  let stashBytes = 0;
  const stashedProfiles = [];
  for (const d of dirs) {
    const p = path.join(root, d.name);
    const sz = getDirSizeFast(p);
    stashBytes += sz;
    stashedProfiles.push({ id: d.name, size: sz });
  }
  return { stashBytes, stashedProfiles };
}

let kspRunningCache = { value: false, checkedAt: 0 };
let kspSessionStartMs = null;

function isKspRunning(force = false) {
  const now = Date.now();
  if (!force && now - kspRunningCache.checkedAt < 1500) {
    return kspRunningCache.value;
  }
  const prev = kspRunningCache.value;
  let running = false;
  try {
    const { execSync } = require('child_process');
    const out = execSync('tasklist /FI "IMAGENAME eq KSP_x64.exe" /NH', { windowsHide: true, encoding: 'utf8' });
    running = out.toLowerCase().includes('ksp_x64.exe');
  } catch {}
  kspRunningCache = { value: running, checkedAt: now };

  // Playtime tracking across KSP sessions
  if (running && !prev) {
    kspSessionStartMs = now;
  } else if (!running && prev && kspSessionStartMs) {
    const deltaSec = Math.round((now - kspSessionStartMs) / 1000);
    kspSessionStartMs = null;
    if (deltaSec >= 5) {
      try {
        const s = readOrbitSettings();
        writeOrbitSettings({ totalPlaytimeSec: (s.totalPlaytimeSec || 0) + deltaSec });
        const matched = readAllProfiles().find(p => computeProfileDiff(p).isExactMatch);
        if (matched) {
          matched.playtimeSec = (matched.playtimeSec || 0) + deltaSec;
          saveProfileFile(matched);
        }
      } catch {}
    }
  }
  return running;
}

function moveEntrySameDrive(src, dest) {
  if (fs.existsSync(dest)) {
    fs.rmSync(dest, { recursive: true, force: true });
  }
  fs.renameSync(src, dest);
}

function stashCurrentGameData(profileId) {
  const gameData = path.join(state.kspPath, 'GameData');
  const regPath = engine.getRegistryPath(state.kspPath);
  const stashDir = path.join(getStashRoot(), profileId);
  const modsDir = path.join(stashDir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });

  for (const old of fs.readdirSync(modsDir)) {
    fs.rmSync(path.join(modsDir, old), { recursive: true, force: true });
  }

  for (const entry of fs.readdirSync(gameData)) {
    if (STOCK_GAMEDATA_KEEP.has(entry.toLowerCase())) continue;
    moveEntrySameDrive(path.join(gameData, entry), path.join(modsDir, entry));
  }

  if (fs.existsSync(regPath)) {
    fs.copyFileSync(regPath, path.join(stashDir, 'registry.json'));
  }
}

function restoreStashedGameData(profileId) {
  const gameData = path.join(state.kspPath, 'GameData');
  const regPath = engine.getRegistryPath(state.kspPath);
  const stashDir = path.join(getStashRoot(), profileId);
  const modsDir = path.join(stashDir, 'mods');
  const stashedReg = path.join(stashDir, 'registry.json');
  if (!fs.existsSync(modsDir) || !fs.existsSync(stashedReg)) return false;

  for (const entry of fs.readdirSync(modsDir)) {
    moveEntrySameDrive(path.join(modsDir, entry), path.join(gameData, entry));
  }
  fs.mkdirSync(path.dirname(regPath), { recursive: true });
  fs.copyFileSync(stashedReg, regPath);
  return true;
}

function resetRegistryToCleanSlate() {
  engine.writeOrbitRegistry(state.kspPath, { version: 1, installed_modules: {} });
}

// ---------- HTTP Helpers ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

// ---------- Server ----------

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = urlObj.pathname;

  // API: Status
  if (req.method === 'GET' && pathname === '/api/status') {
    const activeJob = activeJobId ? jobs.get(activeJobId) : null;
    const profiles = readAllProfiles();
    const matched = profiles.find(p => computeProfileDiff(p).isExactMatch);
    const orbitSettings = readOrbitSettings();
    const hw = tools.detectHardware(false);
    const disabledCount = state.modsList.filter(m => m.installed && m.disabled).length;
    const pinnedCount = state.modsList.filter(m => m.installed && m.pinned).length;
    return sendJson(res, 200, {
      appVersion: APP_VERSION,
      instanceName: state.instanceName,
      kspPath: state.kspPath,
      kspVersion: state.kspVersion,
      compatVersions: state.compatVersions,
      installedCount: state.installedCount,
      explicitInstalledCount: state.explicitInstalledCount ?? state.installedCount,
      disabledCount,
      pinnedCount,
      updatesCount: state.updatesCount,
      compatibleCount: state.compatibleCount,
      totalCount: state.modsList.length,
      gameDataSize: state.gameDataSize,
      profilesCount: profiles.length,
      activeProfileName: matched ? matched.name : null,
      activeProfilePlaytimeSec: matched ? (matched.playtimeSec || 0) : (orbitSettings.totalPlaytimeSec || 0),
      totalPlaytimeSec: orbitSettings.totalPlaytimeSec || 0,
      switchMode: orbitSettings.switchMode,
      theme: orbitSettings.theme || 'orbital',
      setupCompleted: Boolean(orbitSettings.setupCompleted),
      downloadConcurrency: orbitSettings.downloadConcurrency || 3,
      isolateSaves: Boolean(orbitSettings.isolateSaves),
      autoBackupSaves: orbitSettings.autoBackupSaves !== false,
      hardware: hw,
      kspRunning: isKspRunning(),
      activeJob: activeJob && activeJob.status === 'running'
        ? { id: activeJob.id, title: activeJob.title, progress: activeJob.progress, queue: activeJob.queue }
        : null,
    });
  }

  // API: List / Search / Filter Mods
  if (req.method === 'GET' && pathname === '/api/mods') {
    const view = urlObj.searchParams.get('view') || 'installed';
    const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const tag = (urlObj.searchParams.get('tag') || '').trim().toLowerCase();
    const sort = urlObj.searchParams.get('sort') || 'downloads';
    const compatibleOnly = urlObj.searchParams.get('compatible') !== '0';
    const showAuto = urlObj.searchParams.get('showAuto') !== '0';
    const page = Math.max(1, parseInt(urlObj.searchParams.get('page') || '1', 10));
    const limit = Math.min(100, Math.max(12, parseInt(urlObj.searchParams.get('limit') || '48', 10)));

    let list = state.modsList;

    if (view === 'installed') {
      list = list.filter(m => m.installed && (showAuto || !m.autoInstalled));
    } else if (view === 'updates') {
      list = list.filter(m => m.hasUpdate);
    } else if (compatibleOnly) {
      list = list.filter(m => m.compatible && (!m.installedConflicts || m.installedConflicts.length === 0));
    }

    if (tag && tag !== 'all') {
      list = list.filter(m => m.tags.some(t => t.toLowerCase() === tag));
    }

    if (q) {
      const terms = q.split(/\s+/).filter(Boolean);
      list = list.filter(m => terms.every(t => m._searchText.includes(t)));
    }

    // Sort (modsList is already pre-sorted by downloads!)
    let sorted = list;
    if (sort === 'updated') {
      sorted = list.slice().sort((a, b) => b._releaseTs - a._releaseTs);
    } else if (sort === 'name') {
      sorted = list.slice().sort((a, b) => a.name.localeCompare(b.name));
    } else if (sort === 'size-desc') {
      sorted = list.slice().sort((a, b) => (b.installSize || b.downloadSize) - (a.installSize || a.downloadSize));
    } else if (sort === 'size-asc') {
      sorted = list.slice().sort((a, b) => (a.installSize || a.downloadSize) - (b.installSize || b.downloadSize));
    }

    const total = sorted.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, pages);
    const start = (safePage - 1) * limit;
    const items = sorted.slice(start, start + limit).map(m => ({
      id: m.id,
      name: m.name,
      abstract: m.abstract,
      author: m.author,
      version: m.version,
      installedVersion: m.installedVersion,
      installed: m.installed,
      autoInstalled: m.autoInstalled,
      disabled: m.disabled,
      pinned: m.pinned,
      modFolder: m.modFolder,
      hasUpdate: m.hasUpdate,
      compatible: m.compatible,
      kspVersion: m.kspVersion,
      tags: m.tags,
      downloads: m.downloads,
      downloadSize: m.downloadSize,
      installSize: m.installSize,
      releaseDate: m.releaseDate,
      installedConflicts: m.installedConflicts,
    }));

    return sendJson(res, 200, { items, total, page: safePage, pages });
  }

  // API: Batch Mod Thumbnails (SpaceDock banners + GitHub previews, locally cached)
  if (req.method === 'POST' && pathname === '/api/thumbs') {
    try {
      const body = await readJsonBody(req);
      const ids = Array.isArray(body.ids) ? body.ids.slice(0, 60) : [];
      const thumbs = {};
      await Promise.all(ids.map(async id => {
        const mod = state.modsById.get(id);
        if (mod) thumbs[id] = await resolveModThumb(mod);
      }));
      return sendJson(res, 200, { thumbs });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // API: Bulk Enable / Disable Mods
  if (req.method === 'POST' && pathname === '/api/mods/bulk-toggle') {
    try {
      const body = await readJsonBody(req);
      const ids = Array.isArray(body.mods) ? body.mods : [];
      const enabled = Boolean(body.enabled);
      if (isKspRunning()) {
        return sendJson(res, 409, { error: 'Please close Kerbal Space Program before toggling mods.' });
      }
      const results = [];
      for (const id of ids) {
        try {
          results.push(engine.toggleModEnabled(id, enabled, state.kspPath));
        } catch {}
      }
      loadCkanData(false);
      return sendJson(res, 200, { ok: true, count: results.length, results });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // API: Single Mod Toggle / Pin / Detail
  if (pathname.startsWith('/api/mods/')) {
    const rest = pathname.slice('/api/mods/'.length);
    const slashIdx = rest.lastIndexOf('/');
    const sub = slashIdx > -1 ? rest.slice(slashIdx + 1) : '';
    const modIdRaw = slashIdx > -1 ? rest.slice(0, slashIdx) : rest;
    const id = decodeURIComponent(modIdRaw);

    if (req.method === 'POST' && sub === 'toggle') {
      try {
        if (isKspRunning()) {
          return sendJson(res, 409, { error: 'Please close Kerbal Space Program before toggling mods.' });
        }
        const body = await readJsonBody(req);
        const result = engine.toggleModEnabled(id, Boolean(body.enabled), state.kspPath);
        loadCkanData(false);
        return sendJson(res, 200, { ok: true, ...result });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (req.method === 'POST' && sub === 'pin') {
      try {
        const body = await readJsonBody(req);
        const result = engine.setModPinned(id, Boolean(body.pinned), state.kspPath);
        loadCkanData(false);
        return sendJson(res, 200, { ok: true, ...result });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    if (req.method === 'GET' && !sub) {
      const mod = state.modsById.get(id);
      if (!mod) return sendJson(res, 404, { error: 'Mod not found' });

      const enrichRel = ids => ids.map(rid => {
        const target = state.modsById.get(rid);
        return {
          id: rid,
          name: target ? target.name : rid,
          installed: target ? target.installed : false,
          exists: Boolean(target),
        };
      });

      // Reverse dependency lookup ("Required By")
      const providesSet = new Set([mod.id, ...(mod.provides || [])]);
      const requiredByInfo = [];
      for (const other of state.modsList) {
        if (other.id === mod.id) continue;
        if ((other.depends || []).some(d => providesSet.has(d))) {
          if (other.installed || requiredByInfo.length < 18) {
            requiredByInfo.push({
              id: other.id,
              name: other.name,
              installed: other.installed,
              exists: true,
            });
          }
        }
      }
      requiredByInfo.sort((a, b) => (b.installed - a.installed) || a.name.localeCompare(b.name));

      return sendJson(res, 200, {
        ...mod,
        dependsInfo: enrichRel(mod.depends),
        requiredByInfo: requiredByInfo.slice(0, 20),
        recommendsInfo: enrichRel(mod.recommends),
        suggestsInfo: enrichRel(mod.suggests),
        conflictsInfo: enrichRel(mod.conflicts),
      });
    }
  }

  // API: Pre-flight Conflict Check
  if (req.method === 'POST' && pathname === '/api/check-conflicts') {
    try {
      const body = await readJsonBody(req);
      const requestedIds = Array.isArray(body.mods) ? body.mods : [];
      const conflicts = [];
      const seen = new Set();

      for (const id of requestedIds) {
        const mod = state.modsById.get(id);
        if (!mod) continue;
        // Direct conflicts with installed mods
        for (const c of (mod.installedConflicts || [])) {
          const key = `${mod.id}->${c.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            conflicts.push({
              modId: mod.id,
              modName: mod.name,
              conflictsWithId: c.id,
              conflictsWithName: c.name,
              reason: 'Directly conflicts with an installed mod',
            });
          }
        }
        // Check direct dependencies' conflicts with installed mods
        for (const depId of (mod.depends || [])) {
          const dep = state.modsById.get(depId);
          if (!dep || dep.installed) continue;
          for (const c of (dep.installedConflicts || [])) {
            const key = `${dep.id}->${c.id}`;
            if (!seen.has(key)) {
              seen.add(key);
              conflicts.push({
                modId: mod.id,
                modName: `${mod.name} (via dependency ${dep.name})`,
                conflictsWithId: c.id,
                conflictsWithName: c.name,
                reason: `Required dependency "${dep.name}" conflicts with an installed mod`,
              });
            }
          }
        }
      }

      return sendJson(res, 200, { conflicts });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // API: Check & Install Orbit App Updates from GitHub Releases
  if (req.method === 'GET' && pathname === '/api/app-update') {
    try {
      const force = urlObj.searchParams.get('force') === '1';
      const info = await checkOrbitAppUpdate(force);
      return sendJson(res, 200, info);
    } catch (e) {
      return sendJson(res, 200, {
        currentVersion: APP_VERSION,
        hasUpdate: false,
        error: e.message,
      });
    }
  }

  if (req.method === 'POST' && pathname === '/api/app-update/install') {
    try {
      const info = await checkOrbitAppUpdate(true);
      if (!info.downloadUrl) {
        return sendJson(res, 404, { error: 'No Windows installer found in latest GitHub release.' });
      }
      const job = startOrbitJob(`Updating Orbit to v${info.latestVersion}`, async ({ onLog, onProgress }) => {
        onLog(`Downloading ${info.assetName} from GitHub Releases...`);
        const resDl = await fetch(info.downloadUrl, {
          headers: { 'User-Agent': `Orbit-Mod-Manager/${APP_VERSION}` },
          redirect: 'follow',
        });
        if (!resDl.ok) throw new Error(`Download failed (HTTP ${resDl.status})`);
        const total = parseInt(resDl.headers.get('content-length') || '0', 10) || info.assetSize || 0;
        const destPath = path.join(os.tmpdir(), info.assetName || `Orbit-Setup-${info.latestVersion}.exe`);
        const out = fs.createWriteStream(destPath);
        const reader = resDl.body.getReader();
        let received = 0;
        let lastReport = Date.now();
        let lastBytes = 0;
        let smoothBps = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          out.write(Buffer.from(value));
          received += value.length;
          const now = Date.now();
          const dt = (now - lastReport) / 1000;
          if (dt >= 0.35) {
            const instBps = (received - lastBytes) / dt;
            smoothBps = smoothBps > 0 ? (smoothBps * 0.65 + instBps * 0.35) : instBps;
            lastReport = now;
            lastBytes = received;
            const pct = total > 0 ? Math.min(95, Math.round((received / total) * 95)) : 0;
            const etaSec = (total > 0 && smoothBps > 100) ? Math.round(Math.max(0, total - received) / smoothBps) : null;
            onProgress(pct, { speedBps: smoothBps, etaSec, downloadedBytes: received, totalBytes: total });
          }
        }
        await new Promise((resolve, reject) => {
          out.on('finish', resolve);
          out.on('error', reject);
          out.end();
        });
        onLog(`Downloaded update (${(received / (1024 * 1024)).toFixed(1)} MB). Closing Orbit, applying update silently, and relaunching...`);
        onProgress(100);
        // Launch a fully detached hidden updater via WScript -> .bat so it survives Electron exiting
        // and works with zero PowerShell ExecutionPolicy or quoting issues.
        const currentExe = process.execPath;
        const installDir = path.dirname(currentExe);
        const batPath = path.join(os.tmpdir(), 'orbit-updater.bat');
        const vbsPath = path.join(os.tmpdir(), 'orbit-updater.vbs');
        const logPath = path.join(os.tmpdir(), 'orbit-update.log');
        const batLines = [
          '@echo off',
          `echo [%DATE% %TIME%] Starting Orbit silent update > "${logPath}"`,
          'ping 127.0.0.1 -n 2 >nul',
          'taskkill /F /IM Orbit.exe >> "' + logPath + '" 2>&1',
          'ping 127.0.0.1 -n 2 >nul',
          `echo [%DATE% %TIME%] Running silent installer >> "${logPath}"`,
          `"${destPath}" /S /D=${installDir}`,
          `echo [%DATE% %TIME%] Installer exit code: %ERRORLEVEL% >> "${logPath}"`,
          'ping 127.0.0.1 -n 2 >nul',
          `if exist "${currentExe}" start "" "${currentExe}"`,
          `del /f /q "${destPath}" >nul 2>&1`,
          `del /f /q "${vbsPath}" >nul 2>&1`,
          'del /f /q "%~f0" >nul 2>&1',
        ];
        fs.writeFileSync(batPath, batLines.join('\r\n'), 'utf8');
        fs.writeFileSync(
          vbsPath,
          `Set WshShell = CreateObject("WScript.Shell")\r\nWshShell.Run """${batPath}""", 0, False\r\n`,
          'utf8'
        );
        spawn('wscript.exe', [vbsPath], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        }).unref();
        setTimeout(() => { process.exit(0); }, 500);
      });
      return sendJson(res, 200, { jobId: job.id, title: job.title });
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  }

  // API: Silent background catalog sync (runs automatically on every launch!)
  if (req.method === 'POST' && pathname === '/api/background-sync') {
    if (activeJobId) return sendJson(res, 200, { skipped: true });
    try {
      await engine.syncCatalog(DATA_DIR, () => {}, () => {});
      loadCkanData(true);
      return sendJson(res, 200, {
        ok: true,
        totalCount: state.modsList.length,
        updatesCount: state.updatesCount,
      });
    } catch (e) {
      return sendJson(res, 200, { ok: false, error: e.message });
    }
  }

  // API: Run Native Orbit Action (Zero ckan.exe!)
  if (req.method === 'POST' && pathname === '/api/action') {
    try {
      const body = await readJsonBody(req);
      const { type, mods = [] } = body;
      const concurrency = readOrbitSettings().downloadConcurrency || 3;

      let job;
      if (type === 'update') {
        job = startOrbitJob('Syncing KSP mod catalog from GitHub', ({ onLog, onProgress }) =>
          engine.syncCatalog(DATA_DIR, onLog, onProgress), true);
      } else if (type === 'install') {
        if (!mods.length) return sendJson(res, 400, { error: 'No mods specified' });
        job = startOrbitJob(`Installing ${mods.length} mod${mods.length > 1 ? 's' : ''}`, ({ onLog, onProgress, onQueueUpdate, signal }) =>
          engine.runNativeInstall(mods, { kspPath: state.kspPath, dataDir: DATA_DIR, modsById: state.modsById, onLog, onProgress, onQueueUpdate, signal, concurrency }));
      } else if (type === 'remove') {
        if (!mods.length) return sendJson(res, 400, { error: 'No mods specified' });
        job = startOrbitJob(`Removing ${mods.length} mod${mods.length > 1 ? 's' : ''}`, ({ onLog, onProgress }) =>
          engine.runNativeRemove(mods, { kspPath: state.kspPath, modsById: state.modsById, onLog, onProgress }));
      } else if (type === 'upgrade') {
        if (!mods.length) return sendJson(res, 400, { error: 'No mods specified' });
        job = startOrbitJob(`Upgrading ${mods.length} mod${mods.length > 1 ? 's' : ''}`, ({ onLog, onProgress, onQueueUpdate, signal }) =>
          engine.runNativeUpgrade(mods, { kspPath: state.kspPath, dataDir: DATA_DIR, modsById: state.modsById, onLog, onProgress, onQueueUpdate, signal, concurrency }));
      } else if (type === 'upgrade-all') {
        job = startOrbitJob('Upgrading all mods', ({ onLog, onProgress, onQueueUpdate, signal }) =>
          engine.runNativeUpgrade([], { kspPath: state.kspPath, dataDir: DATA_DIR, modsById: state.modsById, onLog, onProgress, onQueueUpdate, signal, concurrency }));
      } else {
        return sendJson(res, 400, { error: `Unknown action type: ${type}` });
      }

      return sendJson(res, 200, { jobId: job.id, title: job.title });
    } catch (e) {
      return sendJson(res, 409, { error: e.message });
    }
  }

  // API: Cancel Running Job
  if (req.method === 'POST' && pathname.startsWith('/api/jobs/') && pathname.endsWith('/cancel')) {
    const jobId = pathname.slice('/api/jobs/'.length, -'/cancel'.length);
    const job = jobs.get(jobId);
    if (!job) return sendJson(res, 404, { error: 'Job not found' });
    if (job.status === 'running' && job.abortController) {
      job.abortController.abort();
      return sendJson(res, 200, { ok: true, cancelling: true });
    }
    return sendJson(res, 200, { ok: true, cancelling: false });
  }

  // API: Job SSE Stream
  if (req.method === 'GET' && pathname.startsWith('/api/jobs/') && pathname.endsWith('/stream')) {
    const jobId = pathname.slice('/api/jobs/'.length, -'/stream'.length);
    const job = jobs.get(jobId);
    if (!job) return sendJson(res, 404, { error: 'Job not found' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    // Replay existing logs & queue
    for (const line of job.logs) {
      res.write(`event: log\ndata: ${JSON.stringify({ line })}\n\n`);
    }
    if (job.queue && job.queue.length) {
      res.write(`event: queue\ndata: ${JSON.stringify({ items: job.queue })}\n\n`);
    }
    res.write(`event: progress\ndata: ${JSON.stringify({ progress: job.progress })}\n\n`);

    if (job.status !== 'running') {
      res.write(`event: done\ndata: ${JSON.stringify({ status: job.status, exitCode: job.exitCode })}\n\n`);
      return res.end();
    }

    job.clients.add(res);
    req.on('close', () => job.clients.delete(res));
    return;
  }

  // API: Crash & Freeze Doctor
  if (req.method === 'GET' && pathname === '/api/crash-doctor') {
    try {
      const hw = tools.detectHardware(false);
      const report = tools.analyzeKspCrash(state.kspPath, state.modsList, state.modsById, hw);
      return sendJson(res, 200, { ...report, hardware: hw });
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/crash-doctor/fix') {
    try {
      const body = await readJsonBody(req);
      const result = tools.applyCrashFix(body.fixId, state.kspPath);
      return sendJson(res, 200, result);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // API: Hardware & VRAM Guard
  if (req.method === 'GET' && pathname === '/api/hardware') {
    const force = urlObj.searchParams.get('force') === '1';
    const hw = tools.detectHardware(force);
    const parallax = tools.inspectParallaxTuning(state.kspPath);
    return sendJson(res, 200, { ...hw, parallax });
  }

  if (req.method === 'POST' && pathname === '/api/hardware/tune-1080p') {
    try {
      const result = tools.applyParallax1080pTune(state.kspPath);
      return sendJson(res, 200, result);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // API: KSP Saves & Auto-Backup
  if (req.method === 'GET' && pathname === '/api/saves') {
    try {
      return sendJson(res, 200, tools.listKspSaves(state.kspPath, DATA_DIR));
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/saves/backup') {
    try {
      const body = await readJsonBody(req);
      const result = tools.backupKspSaves(state.kspPath, DATA_DIR, body.reason || 'Manual Backup');
      return sendJson(res, 200, { ok: true, ...result });
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/saves/restore') {
    try {
      if (isKspRunning()) {
        return sendJson(res, 409, { error: 'Please close Kerbal Space Program before restoring saves.' });
      }
      const body = await readJsonBody(req);
      const result = tools.restoreKspSavesBackup(state.kspPath, DATA_DIR, body.backupId);
      return sendJson(res, 200, result);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

const KNOWN_VISUAL_MOD_IDS = new Set([
  'Deferred', 'ParallaxContinued', 'Parallax', 'Parallax-StockTextures',
  'AstronomersVisualPack', 'AVP-2kTextures', 'AVP-4kTextures', 'AVP-8kTextures',
  'EnvironmentalVisualEnhancements', 'EnvironmentalVisualEnhancements-HR',
  'Scatterer', 'Scatterer-config', 'Scatterer-sunflare',
  'Firefly', 'ReStock', 'ReStockPlus', 'Waterfall', 'WaterfallRestock', 'StockWaterfallEffects',
  'TUFX', 'BallisticFoxsNeutralTUFXProfile', 'DistantObject', 'DistantObject-default',
  'VaporCones', 'PlanetShine', 'PlanetShine-Config-Default', 'EngineLightRelit',
  'TextureReplacer', 'Spectra', 'VolumetricClouds',
]);

function detectInstalledVisualSetup() {
  const installedExplicit = state.modsList.filter(m => m.installed && !m.autoInstalled);
  const visualMods = installedExplicit.filter(m =>
    KNOWN_VISUAL_MOD_IDS.has(m.id) || (m.tags || []).some(t => t.toLowerCase() === 'graphics')
  );
  if (!visualMods.length) {
    return { count: 0, label: null, modIds: [], modNames: [] };
  }
  const activeProf = readAllProfiles().find(p => computeProfileDiff(p).isExactMatch);
  return {
    count: visualMods.length,
    label: activeProf ? activeProf.name : `${visualMods.length} Visual Mods`,
    modIds: visualMods.map(m => m.id),
    modNames: visualMods.map(m => m.name),
  };
}

  // API: Modpacks Hub (Official + Approved Community Modpacks — 100% verified CKAN IDs only!)
  if (req.method === 'GET' && pathname === '/api/modpacks') {
    try {
      const force = urlObj.searchParams.get('force') === '1';
      const packs = await fetchModpacksCatalog(force);
      const detectedVisuals = detectInstalledVisualSetup();
      return sendJson(res, 200, { packs, repo: GITHUB_REPO, detectedVisuals });
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/modpacks/install') {
    try {
      const body = await readJsonBody(req);
      const packId = String(body.packId || '');
      const saveOnly = Boolean(body.saveOnly);
      const combineVisuals = Boolean(body.combineVisuals);
      const packs = await fetchModpacksCatalog(false);
      const pack = packs.find(p => p.id === packId);
      if (!pack) return sendJson(res, 404, { error: 'Modpack not found' });

      // Optionally combine with the user's currently detected visual modpack!
      let finalModIds = [...pack.mods];
      let finalName = pack.name;
      let finalDesc = pack.description;
      if (combineVisuals) {
        const vis = detectInstalledVisualSetup();
        if (vis.modIds.length) {
          const merged = new Set([...finalModIds, ...vis.modIds]);
          finalModIds = [...merged];
          finalName = `${pack.name} + Visuals`;
          finalDesc = `${pack.description} Combined with your ${vis.label} visual setup.`;
        }
      }

      // Create/save a new Profile for this modpack
      let id = slugifyProfile(finalName);
      ensureProfilesDir();
      if (fs.existsSync(path.join(PROFILES_DIR, `${id}.json`))) {
        id = `${id}-${Date.now().toString(36).slice(-4)}`;
      }
      const now = new Date().toISOString();
      let totalSize = 0;
      const allMods = finalModIds.map(mid => {
        const info = state.modsById.get(mid);
        if (info) totalSize += (info.installSize || info.downloadSize || 0);
        return {
          id: mid,
          name: info ? info.name : mid,
          version: info ? info.version : '',
          autoInstalled: false,
        };
      });
      const profile = {
        id,
        name: finalName,
        description: finalDesc,
        color: pack.color,
        kspVersion: state.kspVersion,
        createdAt: now,
        updatedAt: now,
        mods: finalModIds,
        allMods,
        modCount: allMods.length,
        explicitCount: finalModIds.length,
        totalSize,
      };
      saveProfileFile(profile);

      if (saveOnly) {
        return sendJson(res, 200, { savedOnly: true, profile });
      }

      // Immediately activate/install the new modpack profile!
      const diff = computeProfileDiff(profile);
      if (diff.isExactMatch) {
        return sendJson(res, 200, { alreadyActive: true, profile });
      }
      const concurrency = readOrbitSettings().downloadConcurrency || 3;
      const job = startOrbitJob(`Installing modpack "${finalName}"`, async ({ onLog, onProgress, onQueueUpdate, signal }) => {
        if (diff.toRemove.length) {
          await engine.runNativeRemove(diff.toRemove, {
            kspPath: state.kspPath,
            modsById: state.modsById,
            onLog,
            onProgress: p => onProgress(Math.round(p * 0.3)),
          });
        }
        if (diff.toInstall.length) {
          await engine.runNativeInstall(diff.toInstall, {
            kspPath: state.kspPath,
            dataDir: DATA_DIR,
            modsById: state.modsById,
            onLog,
            onQueueUpdate,
            signal,
            concurrency,
            onProgress: (p, stats) => onProgress(diff.toRemove.length ? 30 + Math.round(p * 0.7) : p, stats),
          });
        }
      });
      return sendJson(res, 200, { jobId: job.id, title: job.title, profile });
    } catch (e) {
      return sendJson(res, 409, { error: e.message });
    }
  }

  // API: Orbit Settings & Disk Space
  if (req.method === 'GET' && pathname === '/api/settings') {
    const settings = readOrbitSettings();
    const freeBytes = getFreeDiskSpaceBytes(state.kspPath);
    const { stashBytes, stashedProfiles } = getStashStats();
    const hardware = tools.detectHardware(false);
    const parallax = tools.inspectParallaxTuning(state.kspPath);
    return sendJson(res, 200, {
      ...settings,
      kspPath: state.kspPath,
      kspValid: engine.isValidKspDir(state.kspPath),
      freeBytes,
      gameDataSize: state.gameDataSize,
      stashBytes,
      stashedProfiles,
      hardware,
      parallax,
    });
  }

  if (req.method === 'PUT' && pathname === '/api/settings') {
    try {
      const body = await readJsonBody(req);
      const next = {};
      if (body.switchMode === 'ckan' || body.switchMode === 'instant') {
        next.switchMode = body.switchMode;
      }
      if (['orbital', 'emerald', 'solar', 'crimson', 'nebula', 'stealth'].includes(body.theme)) {
        next.theme = body.theme;
      }
      if (typeof body.setupCompleted === 'boolean') {
        next.setupCompleted = body.setupCompleted;
      }
      if (body.downloadConcurrency !== undefined) {
        const c = parseInt(body.downloadConcurrency, 10);
        if (c >= 1 && c <= 4) next.downloadConcurrency = c;
      }
      if (typeof body.isolateSaves === 'boolean') {
        next.isolateSaves = body.isolateSaves;
      }
      if (typeof body.autoBackupSaves === 'boolean') {
        next.autoBackupSaves = body.autoBackupSaves;
      }
      if (body.launchArgs && typeof body.launchArgs === 'object') {
        const cur = readOrbitSettings().launchArgs || {};
        next.launchArgs = {
          borderless: body.launchArgs.borderless !== undefined ? Boolean(body.launchArgs.borderless) : Boolean(cur.borderless),
          forceD3d11: body.launchArgs.forceD3d11 !== undefined ? Boolean(body.launchArgs.forceD3d11) : Boolean(cur.forceD3d11),
          customArgs: body.launchArgs.customArgs !== undefined ? String(body.launchArgs.customArgs).slice(0, 200) : String(cur.customArgs || ''),
        };
      }
      if (body.autoDetectKsp) {
        next.kspPath = engine.detectKspPath('');
      } else if (typeof body.kspPath === 'string' && body.kspPath.trim()) {
        const candidate = path.normalize(body.kspPath.trim());
        if (!engine.isValidKspDir(candidate)) {
          return sendJson(res, 400, { error: 'That folder does not look like a valid KSP installation (missing GameData).' });
        }
        next.kspPath = candidate;
      }
      const saved = writeOrbitSettings(next);
      if (next.kspPath) loadCkanData(false);
      return sendJson(res, 200, { settings: saved, kspPath: state.kspPath });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/settings/clear-stash') {
    try {
      const root = getStashRoot();
      if (fs.existsSync(root)) {
        fs.rmSync(root, { recursive: true, force: true });
      }
      return sendJson(res, 200, { ok: true });
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  }

  // API: Profiles CRUD & Switch
  if (req.method === 'GET' && pathname === '/api/profiles') {
    const profiles = readAllProfiles().map(p => ({
      ...p,
      diff: computeProfileDiff(p),
    }));
    return sendJson(res, 200, { profiles });
  }

  if (req.method === 'POST' && pathname === '/api/profiles') {
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: 'Profile name is required' });
      const description = String(body.description || '').trim();
      const color = String(body.color || '#38bdf8');
      const mode = body.mode || 'current'; // 'current' | 'empty' | 'import'

      let id = slugifyProfile(name);
      ensureProfilesDir();
      if (fs.existsSync(path.join(PROFILES_DIR, `${id}.json`))) {
        id = `${id}-${Date.now().toString(36).slice(-4)}`;
      }

      let snap;
      if (mode === 'empty') {
        snap = { mods: [], allMods: [], modCount: 0, explicitCount: 0, totalSize: 0 };
      } else if (mode === 'import') {
        const importedIds = Array.isArray(body.mods) ? [...new Set(body.mods.filter(Boolean))] : [];
        const allMods = importedIds.map(mid => {
          const m = state.modsById.get(mid);
          return { id: mid, name: m ? m.name : mid, version: m ? m.version : '', autoInstalled: false };
        });
        const totalSize = importedIds.reduce((acc, mid) => {
          const m = state.modsById.get(mid);
          return acc + (m ? (m.installSize || m.downloadSize || 0) : 0);
        }, 0);
        snap = { mods: importedIds, allMods, modCount: allMods.length, explicitCount: importedIds.length, totalSize };
      } else {
        snap = snapshotCurrentMods();
      }

      const now = new Date().toISOString();
      const profile = {
        id,
        name,
        description,
        color,
        kspVersion: state.kspVersion,
        createdAt: now,
        updatedAt: now,
        ...snap,
      };
      saveProfileFile(profile);
      return sendJson(res, 200, { profile: { ...profile, diff: computeProfileDiff(profile) } });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // API: Import Orbit Discord Share Code (preview or save)
  if (req.method === 'POST' && pathname === '/api/profiles/import-code') {
    try {
      const body = await readJsonBody(req);
      const decoded = tools.decodeShareCode(body.code, state.modsById);
      if (body.previewOnly) {
        return sendJson(res, 200, { preview: decoded });
      }
      let id = slugifyProfile(body.name || decoded.name);
      ensureProfilesDir();
      if (fs.existsSync(path.join(PROFILES_DIR, `${id}.json`))) {
        id = `${id}-${Date.now().toString(36).slice(-4)}`;
      }
      const now = new Date().toISOString();
      const allMods = decoded.modPreviews.map(m => ({
        id: m.id,
        name: m.name,
        version: m.version,
        autoInstalled: false,
      }));
      const profile = {
        id,
        name: String(body.name || decoded.name).trim(),
        description: String(body.description ?? decoded.description).trim(),
        color: decoded.color,
        kspVersion: state.kspVersion,
        createdAt: now,
        updatedAt: now,
        mods: decoded.mods,
        allMods,
        modCount: allMods.length,
        explicitCount: decoded.mods.length,
        totalSize: decoded.totalSize,
      };
      saveProfileFile(profile);

      let appliedConfigs = 0;
      if (body.applyConfigs && decoded.configs.length) {
        appliedConfigs = tools.applyImportedConfigs(state.kspPath, decoded.configs);
      }

      return sendJson(res, 200, {
        profile: { ...profile, diff: computeProfileDiff(profile) },
        appliedConfigs,
        skippedMods: decoded.skippedMods,
      });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  if (pathname.startsWith('/api/profiles/')) {
    const rest = pathname.slice('/api/profiles/'.length);
    const parts = rest.split('/');
    const profId = decodeURIComponent(parts[0]);
    const subAction = parts[1] || '';
    const profPath = path.join(PROFILES_DIR, `${profId}.json`);

    if (!fs.existsSync(profPath)) return sendJson(res, 404, { error: 'Profile not found' });
    const profile = JSON.parse(fs.readFileSync(profPath, 'utf8'));

    // Generate 1-click Discord Share Code (ORBIT1:...)
    if (req.method === 'POST' && subAction === 'share-code') {
      try {
        const body = await readJsonBody(req);
        const result = tools.encodeShareCode(profile, state.kspPath, Boolean(body.includeConfigs));
        return sendJson(res, 200, result);
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Export as .ckan metapackage
    if (req.method === 'GET' && subAction === 'export') {
      const ckanDoc = {
        spec_version: 'v1.4',
        identifier: `orbit-profile-${profile.id}`,
        name: profile.name,
        abstract: profile.description || `Exported from Orbit (Modern CKAN)`,
        author: 'Orbit User',
        version: '1.0',
        kind: 'metapackage',
        depends: (profile.mods || []).map(id => ({ name: id })),
      };
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${profile.id}.ckan"`,
      });
      return res.end(JSON.stringify(ckanDoc, null, 2));
    }

    // Activate / Switch to profile
    if (req.method === 'POST' && subAction === 'activate') {
      try {
        const diff = computeProfileDiff(profile);
        if (diff.isExactMatch) {
          return sendJson(res, 200, { alreadyActive: true });
        }

        const settings = readOrbitSettings();
        const concurrency = settings.downloadConcurrency || 3;
        const allProfs = readAllProfiles();
        const currentActive = allProfs.find(p => computeProfileDiff(p).isExactMatch);
        const stashFromId = currentActive ? currentActive.id : '_last-unsaved';

        // Save Protection: auto-backup saves before switching profiles!
        if (settings.autoBackupSaves !== false) {
          try { tools.backupKspSaves(state.kspPath, DATA_DIR, `Pre-Switch to ${profile.name}`); } catch {}
        }

        if (settings.switchMode === 'instant') {
          if (isKspRunning()) {
            return sendJson(res, 409, { error: 'Please close Kerbal Space Program before instant-switching profiles.' });
          }

          const t0 = Date.now();
          stashCurrentGameData(stashFromId);
          if (settings.isolateSaves) {
            try { tools.swapProfileSaves(state.kspPath, stashFromId, profile.id); } catch {}
          }

          // Try instant restore from warm stash
          const restored = restoreStashedGameData(profile.id);
          if (restored) {
            loadCkanData(false);
            const postDiff = computeProfileDiff(profile);
            // If user added extra mods while profile was inactive, install only the delta
            if (!postDiff.isCleanSlate && postDiff.toInstall.length) {
              const job = startOrbitJob(
                `Instant-swapped to "${profile.name}" (+${postDiff.toInstall.length} new mod${postDiff.toInstall.length > 1 ? 's' : ''})`,
                ({ onLog, onProgress, onQueueUpdate, signal }) => engine.runNativeInstall(postDiff.toInstall, { kspPath: state.kspPath, dataDir: DATA_DIR, modsById: state.modsById, onLog, onProgress, onQueueUpdate, signal, concurrency })
              );
              return sendJson(res, 200, { jobId: job.id, title: job.title });
            }
            return sendJson(res, 200, { instant: true, elapsedMs: Date.now() - t0, profileName: profile.name });
          }

          // Cold target: reset registry cleanly
          resetRegistryToCleanSlate();
          loadCkanData(false);

          if (diff.isCleanSlate) {
            return sendJson(res, 200, { instant: true, elapsedMs: Date.now() - t0, profileName: profile.name });
          }

          // First-time hydration of a cold profile via Orbit native engine
          const job = startOrbitJob(
            `Preparing "${profile.name}" for Instant Swap`,
            ({ onLog, onProgress, onQueueUpdate, signal }) => engine.runNativeInstall(profile.mods || [], { kspPath: state.kspPath, dataDir: DATA_DIR, modsById: state.modsById, onLog, onProgress, onQueueUpdate, signal, concurrency })
          );
          return sendJson(res, 200, { jobId: job.id, title: job.title });
        }

        // Standard Space-Saving native diff mode
        if (settings.isolateSaves && !isKspRunning()) {
          try { tools.swapProfileSaves(state.kspPath, stashFromId, profile.id); } catch {}
        }
        const job = startOrbitJob(`Switching to profile "${profile.name}"`, async ({ onLog, onProgress, onQueueUpdate, signal }) => {
          if (diff.isCleanSlate) {
            await engine.runNativeRemove([], { kspPath: state.kspPath, modsById: state.modsById, onLog, onProgress, removeAll: true });
            return;
          }
          if (diff.toRemove.length) {
            await engine.runNativeRemove(diff.toRemove, {
              kspPath: state.kspPath,
              modsById: state.modsById,
              onLog,
              onProgress: p => onProgress(diff.toInstall.length ? Math.round(p * 0.4) : p),
            });
          }
          if (diff.toInstall.length) {
            await engine.runNativeInstall(diff.toInstall, {
              kspPath: state.kspPath,
              dataDir: DATA_DIR,
              modsById: state.modsById,
              onLog,
              onQueueUpdate,
              signal,
              concurrency,
              onProgress: (p, stats) => onProgress(diff.toRemove.length ? 40 + Math.round(p * 0.6) : p, stats),
            });
          }
        });
        return sendJson(res, 200, { jobId: job.id, title: job.title });
      } catch (e) {
        return sendJson(res, 409, { error: e.message });
      }
    }

    // Add mods directly to an inactive (or any) profile without switching
    if (req.method === 'POST' && subAction === 'add-mods') {
      try {
        const body = await readJsonBody(req);
        const toAdd = Array.isArray(body.mods) ? body.mods.filter(Boolean) : [];
        if (!toAdd.length) return sendJson(res, 400, { error: 'No mods specified' });

        const modSet = new Set(profile.mods || []);
        const allMap = new Map((profile.allMods || []).map(m => [m.id, m]));
        for (const mid of toAdd) {
          modSet.add(mid);
          if (!allMap.has(mid)) {
            const info = state.modsById.get(mid);
            allMap.set(mid, {
              id: mid,
              name: info ? info.name : mid,
              version: info ? info.version : '',
              autoInstalled: false,
            });
          }
        }
        profile.mods = [...modSet].sort();
        profile.allMods = [...allMap.values()].sort((a, b) => a.name.localeCompare(b.name));
        profile.explicitCount = profile.mods.length;
        profile.modCount = profile.allMods.length;
        profile.totalSize = profile.allMods.reduce((acc, item) => {
          const info = state.modsById.get(item.id);
          return acc + (info ? (info.installSize || info.downloadSize || 0) : 0);
        }, 0);
        profile.updatedAt = new Date().toISOString();
        saveProfileFile(profile);
        return sendJson(res, 200, { profile: { ...profile, diff: computeProfileDiff(profile) } });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Update profile metadata or snapshot current mods
    if (req.method === 'PUT' && !subAction) {
      try {
        const body = await readJsonBody(req);
        if (body.name) profile.name = String(body.name).trim();
        if (body.description !== undefined) profile.description = String(body.description).trim();
        if (body.color) profile.color = String(body.color);
        if (body.snapshotCurrent) {
          Object.assign(profile, snapshotCurrentMods());
        }
        profile.updatedAt = new Date().toISOString();
        saveProfileFile(profile);
        return sendJson(res, 200, { profile: { ...profile, diff: computeProfileDiff(profile) } });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }

    // Delete profile
    if (req.method === 'DELETE' && !subAction) {
      fs.unlinkSync(profPath);
      return sendJson(res, 200, { ok: true });
    }
  }

  // API: Kill KSP
  if (req.method === 'POST' && pathname === '/api/kill-ksp') {
    try {
      const { execSync } = require('child_process');
      execSync('taskkill /F /IM KSP_x64.exe', { windowsHide: true, stdio: 'ignore' });
    } catch {}
    kspRunningCache = { value: false, checkedAt: Date.now() };
    return sendJson(res, 200, { ok: true });
  }

  // API: Launch KSP (with custom launch options!)
  if (req.method === 'POST' && pathname === '/api/launch-ksp') {
    const kspExe = path.join(state.kspPath, 'KSP_x64.exe');
    const launchArgs = readOrbitSettings().launchArgs || {};
    const args = [];
    if (launchArgs.borderless) args.push('-popupwindow');
    if (launchArgs.forceD3d11) args.push('-force-d3d11');
    if (launchArgs.customArgs && launchArgs.customArgs.trim()) {
      const extra = launchArgs.customArgs.trim().match(/(?:[^\s"]+|"[^"]*")+/g) || [];
      for (const tok of extra) args.push(tok.replace(/^"|"$/g, ''));
    }
    if (fs.existsSync(kspExe)) {
      spawn(kspExe, args, { cwd: state.kspPath, detached: true, stdio: 'ignore' }).unref();
      return sendJson(res, 200, { ok: true, launched: kspExe, args });
    }
    spawn('cmd', ['/c', 'start', '', 'steam://rungameid/220200'], { detached: true, stdio: 'ignore' }).unref();
    return sendJson(res, 200, { ok: true, launched: 'steam://rungameid/220200', args: [] });
  }

  // API: Built-in GameData File Explorer
  if (req.method === 'GET' && pathname === '/api/files') {
    const gameDataRoot = path.resolve(path.join(state.kspPath, 'GameData'));
    const rel = (urlObj.searchParams.get('path') || '').replace(/^[/\\]+/, '');
    const target = path.resolve(path.join(gameDataRoot, rel));

    if (!target.startsWith(gameDataRoot) || !fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      return sendJson(res, 404, { error: 'Folder not found' });
    }

    const normRel = path.relative(gameDataRoot, target).replace(/\\/g, '/');
    const breadcrumbs = [{ name: 'GameData', path: '' }];
    if (normRel) {
      let acc = '';
      for (const seg of normRel.split('/')) {
        acc = acc ? `${acc}/${seg}` : seg;
        breadcrumbs.push({ name: seg, path: acc });
      }
    }

    const rawEntries = fs.readdirSync(target, { withFileTypes: true });
    const entries = rawEntries.map(e => {
      const full = path.join(target, e.name);
      let size = 0;
      let mtime = null;
      let itemCount = null;
      try {
        const st = fs.statSync(full);
        mtime = st.mtime.toISOString();
        if (e.isFile()) {
          size = st.size;
        } else if (e.isDirectory()) {
          try { itemCount = fs.readdirSync(full).length; } catch {}
        }
      } catch {}
      const entryRel = normRel ? `${normRel}/${e.name}` : e.name;
      return {
        name: e.name,
        relPath: entryRel,
        isDir: e.isDirectory(),
        ext: e.isFile() ? path.extname(e.name).toLowerCase() : '',
        size,
        itemCount,
        mtime,
      };
    });

    entries.sort((a, b) => (b.isDir - a.isDir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    return sendJson(res, 200, {
      currentPath: normRel,
      fullPath: target,
      breadcrumbs,
      entries,
    });
  }

  // API: Preview text/config file inside GameData
  if (req.method === 'GET' && pathname === '/api/files/read') {
    const gameDataRoot = path.resolve(path.join(state.kspPath, 'GameData'));
    const rel = (urlObj.searchParams.get('path') || '').replace(/^[/\\]+/, '');
    const target = path.resolve(path.join(gameDataRoot, rel));

    if (!target.startsWith(gameDataRoot) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return sendJson(res, 404, { error: 'File not found' });
    }
    const st = fs.statSync(target);
    const maxBytes = 256 * 1024;
    const fd = fs.openSync(target, 'r');
    const buf = Buffer.alloc(Math.min(st.size, maxBytes));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return sendJson(res, 200, {
      name: path.basename(target),
      fullPath: target,
      size: st.size,
      truncated: st.size > maxBytes,
      content: buf.toString('utf8'),
    });
  }

  // API: Open GameData (or subfolder) in Windows File Explorer
  if (req.method === 'POST' && pathname === '/api/open-folder') {
    let rel = '';
    try {
      const body = await readJsonBody(req);
      rel = String(body.path || '').replace(/^[/\\]+/, '');
    } catch {}
    const gameDataRoot = path.resolve(path.join(state.kspPath, 'GameData'));
    const target = path.resolve(path.join(gameDataRoot, rel));
    const safeTarget = target.startsWith(gameDataRoot) && fs.existsSync(target) ? target : gameDataRoot;
    spawn('explorer.exe', [safeTarget], { detached: true, stdio: 'ignore' }).unref();
    return sendJson(res, 200, { ok: true, opened: safeTarget });
  }

  // Static files
  let filePath = pathname === '/' ? '/index.html' : pathname;
  filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, filePath);
  if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    const ext = path.extname(fullPath).toLowerCase();
    if (filePath === '/index.html') {
      const savedTheme = readOrbitSettings().theme || 'orbital';
      let html = fs.readFileSync(fullPath, 'utf8');
      if (savedTheme && savedTheme !== 'orbital') {
        html = html.replace('<html lang="en">', `<html lang="en" data-theme="${savedTheme}">`);
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(html);
    }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    return fs.createReadStream(fullPath).pipe(res);
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

function startServer(options = {}) {
  initDataDir(options.userDataDir);
  const listenPort = options.port !== undefined ? options.port : PORT;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', () => {
      const actualPort = server.address().port;
      // Load slim catalog right after port binds so Electron window shows immediately
      try { loadCkanData(); } catch (e) { console.error('Initial catalog load error:', e); }
      // Warm hardware detection asynchronously so first UI load is instant
      setTimeout(() => { try { tools.detectHardware(false); } catch {} }, 150);
      console.log(`Orbit Mod Manager running at http://127.0.0.1:${actualPort}`);
      resolve({ server, port: actualPort });
    });
  });
}

if (require.main === module) {
  startServer({ port: PORT });
}

module.exports = { startServer };
