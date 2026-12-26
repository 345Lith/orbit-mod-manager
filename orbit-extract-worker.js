// Off-thread zip extractor worker so Orbit's HTTP server and UI stay 100% responsive during huge mod installs.
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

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

try {
  const { zipPath, modId, installDirectives, kspPath } = workerData;
  const zip = new AdmZip(zipPath);
  const allEntries = zip.getEntries().filter(e => !e.isDirectory);
  const installedFiles = [];

  const directives = Array.isArray(installDirectives) && installDirectives.length
    ? installDirectives
    : [{ find: modId, install_to: 'GameData' }];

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

    if (!matchedPrefix && (!installDirectives || !installDirectives.length)) {
      for (const e of allEntries) {
        const ep = normalizeZipPath(e.entryName);
        if (ep.toLowerCase().startsWith('gamedata/')) {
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

  parentPort.postMessage({ ok: true, files: [...new Set(installedFiles)] });
} catch (err) {
  parentPort.postMessage({ ok: false, error: err?.message || String(err) });
}
