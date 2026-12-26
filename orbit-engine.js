// Orbit Native Mod Engine — 100% standalone, zero ckan.exe required.
// Uses the open-source CKAN-meta catalog directly from GitHub.

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const AdmZip = require('adm-zip');

const CKAN_META_TARBALL = 'https://github.com/KSP-CKAN/CKAN-meta/archive/refs/heads/master.tar.gz';
const DOWNLOAD_COUNTS_URL = 'https://raw.githubusercontent.com/KSP-CKAN/CKAN-meta/master/download_counts.json';
const USER_AGENT = 'Orbit-Mod-Manager/2.0 (KSP; +https://github.com/KSP-CKAN/CKAN-meta)';

const LOCAL_APPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const LEGACY_CKAN_APPDATA = path.join(LOCAL_APPDATA, 'CKAN');

// ---------- Auto-Detect KSP Installation ----------

function isValidKspDir(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  return fs.existsSync(path.join(dir, 'GameData')) && (
    fs.existsSync(path.join(dir, 'KSP_x64.exe')) ||
    fs.existsSync(path.join(dir, 'buildID64.txt')) ||
    fs.existsSync(path.join(dir, 'readme.txt'))
  );
}

function getSteamLibraryFolders() {
  const roots = [
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
  ];
  const libs = new Set(roots);
  for (const r of roots) {
    const vdf = path.join(r, 'steamapps', 'libraryfolders.vdf');
    if (!fs.existsSync(vdf)) continue;
    try {
      const text = fs.readFileSync(vdf, 'utf8');
      const matches = text.matchAll(/"path"\s+"([^"]+)"/g);
      for (const m of matches) {
        libs.add(m[1].replace(/\\\\/g, '\\'));
      }
    } catch {}
  }
  return [...libs];
}

function detectKspPath(savedPath = '') {
  if (isValidKspDir(savedPath)) return path.normalize(savedPath);

  // 1. Check all Steam library folders across drives
  for (const lib of getSteamLibraryFolders()) {
    const cand = path.join(lib, 'steamapps', 'common', 'Kerbal Space Program');
    if (isValidKspDir(cand)) return path.normalize(cand);
  }

  // 2. GOG Galaxy & common standalone locations
  const otherCandidates = [
    'C:\\Program Files (x86)\\GOG Galaxy\\Games\\Kerbal Space Program',
    'C:\\GOG Games\\Kerbal Space Program',
    'C:\\Games\\Kerbal Space Program',
    'D:\\Games\\Kerbal Space Program',
  ];
  for (const cand of otherCandidates) {
    if (isValidKspDir(cand)) return path.normalize(cand);
  }

  // 3. Fallback: read legacy CKAN config.json if present
  try {
    const cfgPath = path.join(LEGACY_CKAN_APPDATA, 'config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const inst = (cfg.GameInstances || []).find(i => i.Name === cfg.AutoStartInstance) || (cfg.GameInstances || [])[0];
      if (inst && isValidKspDir(inst.Path)) return path.normalize(inst.Path);
    }
  } catch {}

  return 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Kerbal Space Program';
}

function detectKspVersion(kspPath) {
  try {
    const readme = path.join(kspPath, 'readme.txt');
    if (fs.existsSync(readme)) {
      const head = fs.readFileSync(readme, 'utf8').slice(0, 1200);
      const m = head.match(/Version\s+(\d+\.\d+\.\d+)/i);
      if (m) return m[1];
    }
  } catch {}
  return '1.12.5';
}

// ---------- Orbit Registry (<KSP>\Orbit\registry.json) ----------

function getRegistryPath(kspPath) {
  return path.join(kspPath, 'Orbit', 'registry.json');
}

function readOrbitRegistry(kspPath) {
  const regPath = getRegistryPath(kspPath);
  if (fs.existsSync(regPath)) {
    try {
      return JSON.parse(fs.readFileSync(regPath, 'utf8'));
    } catch {}
  }

  // One-time seamless import from existing CKAN\registry.json if present
  const legacyRegPath = path.join(kspPath, 'CKAN', 'registry.json');
  const imported = { version: 1, installed_modules: {} };
  if (fs.existsSync(legacyRegPath)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(legacyRegPath, 'utf8'));
      const inst = legacy.installed_modules || {};
      for (const [id, info] of Object.entries(inst)) {
        const files = info.installed_files ? Object.keys(info.installed_files) : [];
        imported.installed_modules[id] = {
          version: info.source_module?.version || '',
          install_time: info.install_time || new Date().toISOString(),
          auto_installed: Boolean(info.auto_installed),
          installed_files: files,
          source_module: info.source_module || null,
        };
      }
    } catch {}
  }

  writeOrbitRegistry(kspPath, imported);
  return imported;
}

function writeOrbitRegistry(kspPath, reg) {
  const regPath = getRegistryPath(kspPath);
  fs.mkdirSync(path.dirname(regPath), { recursive: true });
  fs.writeFileSync(regPath, JSON.stringify(reg, null, 2), 'utf8');
}

// ---------- Native Catalog Sync (CKAN-meta from GitHub) ----------

function getCatalogPath(dataDir) {
  return path.join(dataDir, 'catalog.json');
}

async function syncCatalog(dataDir, onLog, onProgress) {
  fs.mkdirSync(dataDir, { recursive: true });
  onLog('Connecting to CKAN-meta open-source catalog on GitHub...');
  onProgress(5);

  // 1. Download CKAN-meta master.tar.gz
  const res = await fetch(CKAN_META_TARBALL, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`Failed to download catalog (HTTP ${res.status})`);

  const totalBytes = parseInt(res.headers.get('content-length') || '0', 10);
  const chunks = [];
  let downloaded = 0;
  const reader = res.body.getReader();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    downloaded += value.length;
    if (totalBytes > 0) {
      onProgress(Math.min(55, 5 + Math.round((downloaded / totalBytes) * 50)));
    } else {
      onProgress(Math.min(55, 10 + Math.round(downloaded / (300 * 1024))));
    }
  }

  const tarBuffer = Buffer.concat(chunks);
  onLog(`Downloaded catalog archive (${(tarBuffer.length / (1024 * 1024)).toFixed(1)} MB). Indexing mods...`);
  onProgress(60);

  // 2. Decompress gzip and parse every .ckan JSON directly in memory (zero temp files!)
  const rawTar = zlib.gunzipSync(tarBuffer);
  const available_modules = {};
  let parsedCount = 0;
  let offset = 0;
  let nextLongName = null;

  while (offset + 512 <= rawTar.length) {
    const header = rawTar.subarray(offset, offset + 512);
    // Check for empty 512-byte zero block (EOF)
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) { allZero = false; break; }
    }
    if (allZero) break;

    const readStr = (start, len) => {
      const slice = header.subarray(start, start + len);
      const nul = slice.indexOf(0);
      return (nul === -1 ? slice : slice.subarray(0, nul)).toString('utf8');
    };

    const nameField = readStr(0, 100);
    const prefixField = readStr(345, 155);
    const sizeOctal = readStr(124, 12).trim();
    const size = parseInt(sizeOctal, 8) || 0;
    const typeFlag = String.fromCharCode(header[156]);

    offset += 512;
    const bodyStart = offset;
    const bodyEnd = offset + size;
    const paddedSize = Math.ceil(size / 512) * 512;
    offset += paddedSize;

    if (typeFlag === 'L') {
      // GNU LongName for next entry
      nextLongName = rawTar.subarray(bodyStart, bodyEnd).toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (typeFlag === 'x') {
      // PAX extended header
      const pax = rawTar.subarray(bodyStart, bodyEnd).toString('utf8');
      const m = pax.match(/\d+ path=([^\n]+)\n/);
      if (m) nextLongName = m[1];
      continue;
    }

    const entryPath = nextLongName || (prefixField ? `${prefixField}/${nameField}` : nameField);
    nextLongName = null;

    if ((typeFlag === '0' || typeFlag === '\0') && entryPath.endsWith('.ckan') && size > 0) {
      try {
        const mod = JSON.parse(rawTar.subarray(bodyStart, bodyEnd).toString('utf8'));
        if (mod && mod.identifier && mod.version) {
          if (!available_modules[mod.identifier]) {
            available_modules[mod.identifier] = { module_version: {} };
          }
          available_modules[mod.identifier].module_version[mod.version] = mod;
          parsedCount++;
        }
      } catch {}
    }
  }

  // Compact catalog: keep only latest overall + latest KSP 1.8-1.12 release per mod (~90% smaller & 10x faster startup!)
  const isModernKsp = m => {
    const v = String(m.ksp_version || m.ksp_version_max || '');
    if (!v || v === 'any') return true;
    return /^1\.(8|9|10|11|12)(\.|$)/.test(v);
  };
  const byDateDesc = (a, b) => {
    const da = a.release_date ? Date.parse(a.release_date) : 0;
    const db = b.release_date ? Date.parse(b.release_date) : 0;
    if (da && db && da !== db) return db - da;
    return String(b.version || '').localeCompare(String(a.version || ''), undefined, { numeric: true });
  };

  const slim_modules = {};
  for (const [id, entry] of Object.entries(available_modules)) {
    const all = Object.values(entry.module_version || {});
    if (!all.length) continue;
    all.sort(byDateDesc);
    const kept = {};
    const newest = all[0];
    kept[newest.version] = newest;
    const newestModern = all.find(isModernKsp);
    if (newestModern && newestModern.version !== newest.version) {
      kept[newestModern.version] = newestModern;
    }
    slim_modules[id] = { module_version: kept };
  }

  onLog(`Indexed ${Object.keys(slim_modules).length} mods (${parsedCount} releases compacted for fast boot).`);
  onProgress(85);

  // 3. Fetch download counts (best-effort)
  let download_counts = {};
  try {
    const dcRes = await fetch(DOWNLOAD_COUNTS_URL, { headers: { 'User-Agent': USER_AGENT } });
    if (dcRes.ok) {
      download_counts = await dcRes.json();
    }
  } catch {}

  // Preserve existing download counts if GitHub download_counts.json wasn't available
  if (!Object.keys(download_counts).length) {
    try {
      const oldCatalog = getCatalogPath(dataDir);
      if (fs.existsSync(oldCatalog)) {
        const old = JSON.parse(fs.readFileSync(oldCatalog, 'utf8'));
        if (old.download_counts) download_counts = old.download_counts;
      }
    } catch {}
  }

  const catalog = {
    updatedAt: new Date().toISOString(),
    available_modules: slim_modules,
    download_counts,
  };
  fs.writeFileSync(getCatalogPath(dataDir), JSON.stringify(catalog), 'utf8');
  onLog(`Saved Orbit slim catalog (${Object.keys(slim_modules).length} mods ready).`);
  onProgress(100);
  return catalog;
}

// ---------- Native Dependency & Conflict Resolver ----------

function resolveInstallPlan(requestedIds, modsById, installedIdsSet) {
  const plan = new Map(); // id -> { mod, autoInstalled }
  const errors = [];

  // Build provides map for compatible mods
  const providersByVirtual = new Map();
  for (const mod of modsById.values()) {
    if (!mod.compatible) continue;
    for (const virt of (mod.provides || [])) {
      if (!providersByVirtual.has(virt)) providersByVirtual.set(virt, []);
      providersByVirtual.get(virt).push(mod);
    }
  }
  for (const list of providersByVirtual.values()) {
    list.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
  }

  const isAlreadySatisfied = name => {
    if (installedIdsSet.has(name) || plan.has(name)) return true;
    for (const instId of installedIdsSet) {
      const m = modsById.get(instId);
      if (m && (m.provides || []).includes(name)) return true;
    }
    for (const [pid] of plan) {
      const m = modsById.get(pid);
      if (m && (m.provides || []).includes(name)) return true;
    }
    return false;
  };

  const queue = requestedIds.map(id => ({ id, auto: false }));
  const visited = new Set();

  while (queue.length) {
    const { id, auto } = queue.shift();
    if (visited.has(id)) {
      if (!auto && plan.has(id)) plan.get(id).autoInstalled = false;
      continue;
    }
    visited.add(id);

    let mod = modsById.get(id);
    if (!mod) {
      // Check if it's a virtual package
      if (isAlreadySatisfied(id)) continue;
      const providers = providersByVirtual.get(id) || [];
      if (providers.length === 1) {
        mod = providers[0];
      } else if (providers.length > 1) {
        // Pick the default or highest-downloaded compatible provider
        const def = providers.find(p => p.id.endsWith('-default') || p.id.endsWith('-config') || p.id === id) || providers[0];
        mod = def;
      } else {
        errors.push(`Required dependency "${id}" could not be found in catalog.`);
        continue;
      }
    }

    if (installedIdsSet.has(mod.id)) {
      continue;
    }

    if (!mod.downloadUrl) {
      errors.push(`Mod "${mod.name}" (${mod.id}) has no downloadable archive URL (may be a metapackage).`);
      // Still process its dependencies if it's a metapackage!
    } else {
      plan.set(mod.id, { mod, autoInstalled: auto });
    }

    for (const depName of (mod.depends || [])) {
      if (!isAlreadySatisfied(depName)) {
        queue.push({ id: depName, auto: true });
      }
    }
  }

  // Check conflicts against installed mods
  for (const { mod } of plan.values()) {
    for (const c of (mod.installedConflicts || [])) {
      errors.push(`"${mod.name}" conflicts with already-installed "${c.name}".`);
    }
  }

  return { toInstall: [...plan.values()], errors };
}

// ---------- Native Downloader + Cache + Hash Verification ----------

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex').toUpperCase();
}

function findCachedArchive(mod, downloadsDir) {
  const expectedSha256 = (mod.downloadHash?.sha256 || '').toUpperCase();
  const safeName = `${mod.id}-${String(mod.version || 'latest').replace(/[^a-zA-Z0-9._-]/g, '_')}.zip`;
  const orbitPath = path.join(downloadsDir, safeName);

  if (fs.existsSync(orbitPath)) {
    if (!expectedSha256 || sha256File(orbitPath) === expectedSha256) {
      return orbitPath;
    }
  }

  // Also check legacy CKAN downloads cache so user doesn't re-download cached GBs!
  const legacyDir = path.join(LEGACY_CKAN_APPDATA, 'downloads');
  if (fs.existsSync(legacyDir)) {
    try {
      const files = fs.readdirSync(legacyDir);
      const needle = `-${mod.id}-`.toLowerCase();
      for (const f of files) {
        if (f.toLowerCase().includes(needle) && f.endsWith('.zip')) {
          const full = path.join(legacyDir, f);
          if (!expectedSha256 || sha256File(full) === expectedSha256) {
            return full;
          }
        }
      }
    } catch {}
  }
  return null;
}

async function downloadModArchive(mod, dataDir, onLog, onStepProgress) {
  const downloadsDir = path.join(dataDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const cached = findCachedArchive(mod, downloadsDir);
  if (cached) {
    onLog(`Using cached archive for ${mod.name}`);
    onStepProgress(100);
    return cached;
  }

  const urls = Array.isArray(mod.downloadUrl) ? mod.downloadUrl : [mod.downloadUrl];
  let lastErr = null;

  for (const url of urls) {
    if (!url) continue;
    try {
      onLog(`Downloading ${mod.name} from ${new URL(url).hostname}...`);
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const total = parseInt(res.headers.get('content-length') || '0', 10) || mod.downloadSize || 0;
      const safeName = `${mod.id}-${String(mod.version || 'latest').replace(/[^a-zA-Z0-9._-]/g, '_')}.zip`;
      const destPath = path.join(downloadsDir, safeName);
      const tmpPath = `${destPath}.part`;

      const out = fs.createWriteStream(tmpPath);
      const reader = res.body.getReader();
      let received = 0;
      const dlStart = Date.now();
      let lastReport = dlStart;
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
          const instantBps = (received - lastBytes) / dt;
          smoothBps = smoothBps > 0 ? (smoothBps * 0.65 + instantBps * 0.35) : instantBps;
          lastReport = now;
          lastBytes = received;

          const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
          const remaining = total > 0 ? Math.max(0, total - received) : 0;
          const etaSec = (total > 0 && smoothBps > 100) ? Math.round(remaining / smoothBps) : null;
          onStepProgress(pct, { speedBps: smoothBps, etaSec, downloadedBytes: received, totalBytes: total });
        }
      }
      await new Promise((resolve, reject) => {
        out.on('finish', resolve);
        out.on('error', reject);
        out.end();
      });

      const expectedSha256 = (mod.downloadHash?.sha256 || '').toUpperCase();
      if (expectedSha256) {
        const actual = sha256File(tmpPath);
        if (actual !== expectedSha256) {
          fs.unlinkSync(tmpPath);
          throw new Error(`SHA-256 mismatch for ${mod.name}`);
        }
      }

      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      fs.renameSync(tmpPath, destPath);
      onStepProgress(100);
      return destPath;
    } catch (e) {
      lastErr = e;
    }
  }

  throw new Error(`Failed to download ${mod.name}: ${lastErr?.message || 'unknown error'}`);
}

// ---------- Native CKAN `install` Directive Extractor ----------

function normalizeZipPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

function matchesFilter(relPath, filters, filterRegexps) {
  const parts = relPath.split('/');
  for (const f of filters) {
    const fl = String(f).toLowerCase();
    if (parts.some(seg => seg.toLowerCase() === fl)) return true;
  }
  for (const rx of filterRegexps) {
    try {
      if (new RegExp(rx, 'i').test(relPath)) return true;
    } catch {}
  }
  return false;
}

function matchesIncludeOnly(relPath, includes, includeRegexps) {
  if (!includes.length && !includeRegexps.length) return true;
  const parts = relPath.split('/');
  for (const inc of includes) {
    const il = String(inc).toLowerCase();
    if (parts.some(seg => seg.toLowerCase() === il) || relPath.toLowerCase().endsWith(il)) return true;
  }
  for (const rx of includeRegexps) {
    try {
      if (new RegExp(rx, 'i').test(relPath)) return true;
    } catch {}
  }
  return false;
}

function extractModArchive(zipPath, mod, kspPath, onLog) {
  onLog(`Installing ${mod.name} ${mod.version}...`);
  const zip = new AdmZip(zipPath);
  const allEntries = zip.getEntries().filter(e => !e.isDirectory);
  const installedFiles = [];

  const directives = Array.isArray(mod.installDirectives) && mod.installDirectives.length
    ? mod.installDirectives
    : [{ find: mod.id, install_to: 'GameData' }];

  const resolveDestRoot = installTo => {
    const t = String(installTo || 'GameData').replace(/\\/g, '/').replace(/^\/+/, '');
    if (t.toLowerCase() === 'game_root') return kspPath;
    return path.join(kspPath, t);
  };

  for (const dir of directives) {
    const destBase = resolveDestRoot(dir.install_to || 'GameData');
    const filters = Array.isArray(dir.filter) ? dir.filter : (dir.filter ? [dir.filter] : []);
    const filterRegexps = Array.isArray(dir.filter_regexp) ? dir.filter_regexp : (dir.filter_regexp ? [dir.filter_regexp] : []);
    const includes = Array.isArray(dir.include_only) ? dir.include_only : (dir.include_only ? [dir.include_only] : []);
    const includeRegexps = Array.isArray(dir.include_only_regexp) ? dir.include_only_regexp : (dir.include_only_regexp ? [dir.include_only_regexp] : []);

    // Find matching prefix in zip
    let matchedPrefix = null;
    let isSingleFile = false;

    if (dir.file) {
      const target = normalizeZipPath(dir.file).toLowerCase();
      for (const e of allEntries) {
        const ep = normalizeZipPath(e.entryName);
        if (ep.toLowerCase() === target) {
          matchedPrefix = ep;
          isSingleFile = true;
          break;
        }
        if (ep.toLowerCase().startsWith(target + '/')) {
          matchedPrefix = ep.slice(0, target.length);
          break;
        }
      }
    } else if (dir.find) {
      const needle = normalizeZipPath(dir.find).toLowerCase();
      // Search for a path segment or suffix matching `find`
      for (const e of allEntries) {
        const ep = normalizeZipPath(e.entryName);
        const epLow = ep.toLowerCase();
        if (epLow === needle || epLow.endsWith('/' + needle)) {
          matchedPrefix = ep;
          isSingleFile = true;
          break;
        }
        const idx = epLow.indexOf('/' + needle + '/');
        if (epLow.startsWith(needle + '/')) {
          matchedPrefix = ep.slice(0, needle.length);
          break;
        } else if (idx !== -1) {
          matchedPrefix = ep.slice(0, idx + 1 + needle.length);
          break;
        }
      }
    } else if (dir.find_regexp) {
      const rx = new RegExp(dir.find_regexp, 'i');
      for (const e of allEntries) {
        const ep = normalizeZipPath(e.entryName);
        const m = ep.match(rx);
        if (m) {
          const endIdx = m.index + m[0].length;
          matchedPrefix = ep.slice(0, endIdx).replace(/\/+$/, '');
          if (matchedPrefix === ep) isSingleFile = true;
          break;
        }
      }
    }

    // Fallback: if nothing matched default `find: mod.id`, check for a `GameData/` folder in the zip
    if (!matchedPrefix && (!mod.installDirectives || !mod.installDirectives.length)) {
      for (const e of allEntries) {
        const ep = normalizeZipPath(e.entryName);
        const low = ep.toLowerCase();
        if (low.startsWith('gamedata/')) {
          matchedPrefix = ep.slice(0, 'GameData'.length);
          break;
        }
      }
    }

    if (!matchedPrefix) continue;

    const targetFolderName = dir.as || path.basename(matchedPrefix);
    const isGameDataRootFallback = matchedPrefix.toLowerCase() === 'gamedata' && !dir.as;

    for (const e of allEntries) {
      const ep = normalizeZipPath(e.entryName);
      let relInside = null;

      if (isSingleFile) {
        if (ep !== matchedPrefix) continue;
        relInside = targetFolderName;
      } else {
        if (!ep.toLowerCase().startsWith(matchedPrefix.toLowerCase() + '/')) continue;
        const tail = ep.slice(matchedPrefix.length + 1);
        if (matchesFilter(tail, filters, filterRegexps)) continue;
        if (!matchesIncludeOnly(tail, includes, includeRegexps)) continue;
        relInside = isGameDataRootFallback ? tail : `${targetFolderName}/${tail}`;
      }

      const fullDest = path.resolve(path.join(destBase, relInside));
      if (!fullDest.startsWith(path.resolve(kspPath))) continue;

      fs.mkdirSync(path.dirname(fullDest), { recursive: true });
      fs.writeFileSync(fullDest, e.getData());
      installedFiles.push(path.relative(kspPath, fullDest).replace(/\\/g, '/'));
    }
  }

  return [...new Set(installedFiles)];
}

// ---------- High-Level Native Operations ----------

async function runNativeInstall(requestedIds, { kspPath, dataDir, modsById, onLog, onProgress }) {
  const reg = readOrbitRegistry(kspPath);
  const installedIds = new Set(Object.keys(reg.installed_modules || {}));

  const { toInstall, errors } = resolveInstallPlan(requestedIds, modsById, installedIds);
  if (errors.length) {
    throw new Error(errors.join('\n'));
  }
  if (!toInstall.length) {
    onLog('All requested mods are already installed.');
    onProgress(100);
    return;
  }

  onLog(`Resolved ${toInstall.length} mod${toInstall.length === 1 ? '' : 's'} to install: ${toInstall.map(x => x.mod.name).join(', ')}`);

  // Step 1: Download / verify all archives (0% -> 60%)
  const archives = [];
  for (let i = 0; i < toInstall.length; i++) {
    const item = toInstall[i];
    const zipPath = await downloadModArchive(item.mod, dataDir, onLog, (stepPct, stats) => {
      const overall = Math.round(((i + stepPct / 100) / toInstall.length) * 60);
      onProgress(overall, stats || null);
    });
    archives.push({ ...item, zipPath });
  }

  // Step 2: Extract into GameData & record files (60% -> 100%)
  for (let i = 0; i < archives.length; i++) {
    const { mod, autoInstalled, zipPath } = archives[i];
    const files = extractModArchive(zipPath, mod, kspPath, onLog);
    reg.installed_modules[mod.id] = {
      version: mod.version,
      install_time: new Date().toISOString(),
      auto_installed: autoInstalled,
      installed_files: files,
      source_module: mod.rawModule || { identifier: mod.id, name: mod.name, version: mod.version },
    };
    onProgress(60 + Math.round(((i + 1) / archives.length) * 40));
  }

  onLog('Committing Orbit registry...');
  writeOrbitRegistry(kspPath, reg);
  onLog('Done!');
  onProgress(100);
}

function pruneEmptyDirs(dirPath, stopAt) {
  const absStop = path.resolve(stopAt);
  let cur = path.resolve(dirPath);
  while (cur.startsWith(absStop) && cur !== absStop) {
    try {
      if (fs.readdirSync(cur).length === 0) {
        fs.rmdirSync(cur);
        cur = path.dirname(cur);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

function deleteModFiles(kspPath, files) {
  const gameDataAbs = path.resolve(path.join(kspPath, 'GameData'));
  for (const rel of (files || [])) {
    const full = path.resolve(path.join(kspPath, rel));
    if (!full.startsWith(path.resolve(kspPath))) continue;
    try {
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        fs.unlinkSync(full);
        pruneEmptyDirs(path.dirname(full), gameDataAbs);
      }
    } catch {}
  }
}

async function runNativeRemove(targetIds, { kspPath, modsById, onLog, onProgress, removeAll = false }) {
  const reg = readOrbitRegistry(kspPath);
  const inst = reg.installed_modules || {};

  const toRemove = new Set(removeAll ? Object.keys(inst) : targetIds.filter(id => inst[id]));
  if (!toRemove.size) {
    onLog('Nothing to remove.');
    onProgress(100);
    return;
  }

  // Also remove orphaned auto-installed dependencies that nothing remaining depends on
  if (!removeAll) {
    let changed = true;
    while (changed) {
      changed = false;
      const needed = new Set();
      for (const [id] of Object.entries(inst)) {
        if (toRemove.has(id)) continue;
        const m = modsById.get(id);
        for (const dep of (m?.depends || [])) needed.add(dep);
      }
      for (const [id, info] of Object.entries(inst)) {
        if (toRemove.has(id) || !info.auto_installed) continue;
        const m = modsById.get(id);
        const providesNeeded = (m?.provides || []).some(p => needed.has(p));
        if (!needed.has(id) && !providesNeeded) {
          toRemove.add(id);
          changed = true;
        }
      }
    }
  }

  const list = [...toRemove];
  for (let i = 0; i < list.length; i++) {
    const id = list[i];
    const info = inst[id];
    const name = modsById.get(id)?.name || info?.source_module?.name || id;
    onLog(`Removing ${name}...`);
    deleteModFiles(kspPath, info?.installed_files || []);
    delete inst[id];
    onProgress(Math.round(((i + 1) / list.length) * 95));
  }

  onLog('Committing Orbit registry...');
  writeOrbitRegistry(kspPath, reg);
  onLog('Done!');
  onProgress(100);
}

async function runNativeUpgrade(targetIds, ctx) {
  const reg = readOrbitRegistry(ctx.kspPath);
  const inst = reg.installed_modules || {};
  const list = targetIds.length
    ? targetIds
    : Object.keys(inst).filter(id => ctx.modsById.get(id)?.hasUpdate);

  if (!list.length) {
    ctx.onLog('All mods are already up to date.');
    ctx.onProgress(100);
    return;
  }

  const autoFlags = new Map(list.map(id => [id, Boolean(inst[id]?.auto_installed)]));
  // Remove old files without dropping dependents, then install latest
  for (const id of list) {
    const info = inst[id];
    if (!info) continue;
    ctx.onLog(`Removing old version of ${ctx.modsById.get(id)?.name || id}...`);
    deleteModFiles(ctx.kspPath, info.installed_files || []);
    delete inst[id];
  }
  writeOrbitRegistry(ctx.kspPath, reg);

  await runNativeInstall(list, ctx);

  // Restore original auto_installed flags
  const regAfter = readOrbitRegistry(ctx.kspPath);
  for (const [id, wasAuto] of autoFlags.entries()) {
    if (regAfter.installed_modules[id]) {
      regAfter.installed_modules[id].auto_installed = wasAuto;
    }
  }
  writeOrbitRegistry(ctx.kspPath, regAfter);
}

module.exports = {
  detectKspPath,
  detectKspVersion,
  isValidKspDir,
  getRegistryPath,
  readOrbitRegistry,
  writeOrbitRegistry,
  getCatalogPath,
  syncCatalog,
  runNativeInstall,
  runNativeRemove,
  runNativeUpgrade,
};
