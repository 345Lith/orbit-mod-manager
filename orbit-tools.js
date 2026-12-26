// Orbit Tools — Crash & Freeze Doctor, Hardware/VRAM Guard, Save Protection, and Discord Share Codes

const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { execSync } = require('child_process');

const STOCK_SAVES_IGNORE = new Set(['training', 'scenarios', 'missions']);

// ---------- 1. Hardware & VRAM Detection ----------

let hardwareCache = null;

function detectHardware(force = false) {
  if (hardwareCache && !force) return hardwareCache;

  const totalRamBytes = os.totalmem();
  const totalRamGB = +(totalRamBytes / (1024 ** 3)).toFixed(1);
  const cpus = os.cpus() || [];
  const cpuModel = (cpus[0]?.model || 'Unknown CPU').replace(/\s+/g, ' ').trim();

  let gpuName = 'Unknown GPU';
  let vramMB = 0;

  // 1. Try nvidia-smi (instant & reports exact VRAM > 4GB)
  try {
    const out = execSync('nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits', {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 2500,
    }).trim();
    const first = out.split(/\r?\n/)[0];
    if (first && first.includes(',')) {
      const [name, mb] = first.split(',').map(s => s.trim());
      if (name) gpuName = name;
      const parsedMb = parseInt(mb, 10);
      if (parsedMb > 0) vramMB = parsedMb;
    }
  } catch {}

  // 2. Fallback: Windows registry qwMemorySize + CIM Win32_VideoController (handles AMD/Intel >4GB too)
  if (!vramMB || gpuName === 'Unknown GPU') {
    try {
      const ps = `
        $gpus = Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic Display|Virtual|Remote' }
        $best = $gpus | Sort-Object AdapterRAM -Descending | Select-Object -First 1
        $qw = 0
        try {
          Get-ChildItem 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object {
            $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
            if ($p.'HardwareInformation.qwMemorySize' -gt $qw) { $qw = [int64]$p.'HardwareInformation.qwMemorySize' }
          }
        } catch {}
        [PSCustomObject]@{ Name = $best.Name; AdapterRAM = [int64]$best.AdapterRAM; QwMem = $qw } | ConvertTo-Json -Compress
      `;
      const raw = execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`, {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 4500,
      }).trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.Name && gpuName === 'Unknown GPU') gpuName = parsed.Name;
        const bestBytes = Math.max(Number(parsed.QwMem) || 0, Number(parsed.AdapterRAM) || 0);
        if (!vramMB && bestBytes > 0) {
          vramMB = Math.round(bestBytes / (1024 * 1024));
        }
      }
    } catch {}
  }

  const vramGB = vramMB > 0 ? +(vramMB / 1024).toFixed(1) : 0;

  let tier = '1080p Balanced';
  let tierLevel = 'balanced';
  let recommendation = '1080p Balanced visuals (2K textures + tuned Parallax) will run smoothly on your graphics card.';
  if (vramGB > 0 && vramGB <= 4.5) {
    tier = 'Lite Visuals (4 GB Graphics)';
    tierLevel = 'lite';
    recommendation = 'Stick to Lite Visuals and avoid 4K textures or Parallax so your graphics memory does not max out.';
  } else if (vramGB > 4.5 && vramGB <= 6.5) {
    tier = '1080p Balanced (6 GB Graphics)';
    tierLevel = 'balanced';
    recommendation = 'Use 2K texture packs and 1080p Safe Parallax settings — avoid heavy 4K texture packs so KSP does not freeze.';
  } else if (vramGB > 6.5) {
    tier = '1440p / 4K Ultra (8 GB+ Graphics)';
    tierLevel = 'ultra';
    recommendation = 'Your graphics card has plenty of memory for 4K textures, full Parallax Continued, and Ultra Visuals!';
  }

  hardwareCache = {
    gpuName,
    vramMB,
    vramGB,
    totalRamGB,
    cpuModel,
    tier,
    tierLevel,
    recommendation,
  };
  return hardwareCache;
}

// ---------- 2. Parallax 1080p / 6 GB VRAM Safe Tune ----------

function getParallaxCfgPath(kspPath) {
  const candidates = [
    path.join(kspPath, 'GameData', 'ParallaxContinued', 'Config', 'ParallaxGlobalSettings.cfg'),
    path.join(kspPath, 'GameData', 'Parallax', 'Config', 'ParallaxGlobal.cfg'),
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
}

function inspectParallaxTuning(kspPath) {
  const cfgPath = getParallaxCfgPath(kspPath);
  if (!cfgPath) return { installed: false, tuned: false, path: null };
  try {
    const text = fs.readFileSync(cfgPath, 'utf8');
    const maxTess = parseFloat((text.match(/maxTessellation\s*=\s*([0-9.]+)/i) || [])[1] || '64');
    const density = parseFloat((text.match(/densityMultiplier\s*=\s*([0-9.]+)/i) || [])[1] || '1');
    const lightShad = ((text.match(/lightShadows\s*=\s*(True|False)/i) || [])[1] || 'True').toLowerCase();
    const tuned = maxTess <= 32 && density <= 0.6 && lightShad === 'false';
    return { installed: true, tuned, path: cfgPath, maxTessellation: maxTess, densityMultiplier: density, lightShadows: lightShad === 'true' };
  } catch {
    return { installed: true, tuned: false, path: cfgPath };
  }
}

function applyParallax1080pTune(kspPath) {
  const cfgPath = getParallaxCfgPath(kspPath);
  if (!cfgPath) throw new Error('Parallax config file not found in GameData.');

  const orig = fs.readFileSync(cfgPath, 'utf8');
  const bakPath = `${cfgPath}.orbit-backup`;
  if (!fs.existsSync(bakPath)) fs.writeFileSync(bakPath, orig, 'utf8');

  const replacements = [
    [/(\bmaxTessellation\s*=\s*)[^\r\n]+/gi, '$132'],
    [/(\btessellationEdgeLength\s*=\s*)[^\r\n]+/gi, '$18'],
    [/(\bdensityMultiplier\s*=\s*)[^\r\n]+/gi, '$10.5'],
    [/(\brangeMultiplier\s*=\s*)[^\r\n]+/gi, '$10.75'],
    [/(\blightShadows\s*=\s*)[^\r\n]+/gi, '$1False'],
    [/(\bscaledRaymarchedShadowStepCount\s*=\s*)[^\r\n]+/gi, '$124'],
  ];

  let next = orig;
  let changed = 0;
  for (const [rx, rep] of replacements) {
    const updated = next.replace(rx, rep);
    if (updated !== next) changed++;
    next = updated;
  }

  fs.writeFileSync(cfgPath, next, 'utf8');
  return { ok: true, cfgPath, changed, backupPath: bakPath };
}

// ---------- 3. Crash & Freeze Doctor ----------

function readTailText(filePath, maxBytes = 600 * 1024) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const st = fs.statSync(filePath);
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    fs.closeSync(fd);
    return { text: buf.toString('utf8'), size: st.size, mtime: st.mtime.toISOString() };
  } catch {
    return null;
  }
}

function analyzeKspCrash(kspPath, modsList, modsById, hardware) {
  const issues = [];
  const installedMods = modsList.filter(m => m.installed && !m.disabled);
  const installedIds = new Set(installedMods.map(m => m.id));

  // 1. Inspect KSP settings.cfg
  const settingsCfgPath = path.join(kspPath, 'settings.cfg');
  let antiAliasing = null;
  let terrainShader = null;
  if (fs.existsSync(settingsCfgPath)) {
    try {
      const cfg = fs.readFileSync(settingsCfgPath, 'utf8');
      const aaM = cfg.match(/^\s*ANTI_ALIASING\s*=\s*(\d+)/m);
      if (aaM) antiAliasing = parseInt(aaM[1], 10);
      const tsM = cfg.match(/^\s*TERRAIN_SHADER_QUALITY\s*=\s*(\d+)/m);
      if (tsM) terrainShader = parseInt(tsM[1], 10);
    } catch {}
  }

  const hasDeferred = installedIds.has('Deferred');
  const hasParallax = installedIds.has('ParallaxContinued') || installedIds.has('Parallax');

  if (hasDeferred && antiAliasing !== null && antiAliasing > 0) {
    issues.push({
      id: 'msaa-deferred',
      severity: 'critical',
      title: 'Hardware MSAA Conflicts with Deferred Rendering',
      detail: `Your KSP settings.cfg has ANTI_ALIASING = ${antiAliasing}, which causes DXGI_ERROR_DEVICE_REMOVED (0x887A0005) freezes when Deferred Rendering is installed. Deferred requires hardware AA set to 0 (use TUFX anti-aliasing instead).`,
      fixId: 'disable-msaa',
      fixLabel: 'Set ANTI_ALIASING = 0 in settings.cfg',
    });
  }

  if ((hasParallax || hasDeferred) && terrainShader !== null && terrainShader < 2) {
    issues.push({
      id: 'terrain-shader-low',
      severity: 'warning',
      title: 'Terrain Shader Quality Too Low for Visual Shaders',
      detail: `TERRAIN_SHADER_QUALITY is set to ${terrainShader}. Parallax Continued and Deferred expect High/Ultra (2+) terrain shaders to prevent shader compilation freezes and black terrain.`,
      fixId: 'fix-terrain-shader',
      fixLabel: 'Set TERRAIN_SHADER_QUALITY = 2',
    });
  }

  // 2. Check VRAM vs 4K/8K Texture Packs & Parallax Tuning
  const heavyTextures = installedMods.filter(m => /(4k|8k|8192|16k)/i.test(`${m.id} ${m.name}`));
  if (hardware?.vramGB > 0 && hardware.vramGB <= 6.5 && heavyTextures.length) {
    issues.push({
      id: 'vram-heavy-textures',
      severity: 'warning',
      title: `4K/8K Texture Pack Detected on ${hardware.vramGB} GB VRAM GPU`,
      detail: `Installed: ${heavyTextures.map(m => m.name).join(', ')}. On a ${hardware.gpuName} (${hardware.vramGB} GB VRAM), 4K/8K packs frequently trigger GPU readback errors and freezes. Swap to a 2K texture pack for rock-solid stability.`,
      fixId: null,
      fixLabel: null,
    });
  }

  const parallaxInfo = inspectParallaxTuning(kspPath);
  if (parallaxInfo.installed && !parallaxInfo.tuned && hardware?.vramGB > 0 && hardware.vramGB <= 6.5) {
    issues.push({
      id: 'parallax-untuned',
      severity: 'warning',
      title: 'Parallax Continued Not Tuned for 6 GB VRAM',
      detail: `Current Parallax settings (maxTessellation=${parallaxInfo.maxTessellation}, density=${parallaxInfo.densityMultiplier}, lightShadows=${parallaxInfo.lightShadows}) can spike VRAM past 6 GB on planetary surfaces.`,
      fixId: 'tune-parallax-1080p',
      fixLabel: 'Apply 1080p / 6 GB Safe Parallax Tune',
    });
  }

  // 3. Check Missing Dependencies
  const missingDeps = [];
  const satisfiedNames = new Set(installedIds);
  for (const m of installedMods) {
    for (const p of (m.provides || [])) satisfiedNames.add(p);
  }
  for (const m of installedMods) {
    for (const dep of (m.depends || [])) {
      if (!satisfiedNames.has(dep)) {
        missingDeps.push({ mod: m.name, dep });
      }
    }
  }
  if (missingDeps.length) {
    const missingDepIds = [...new Set(missingDeps.map(x => x.dep).filter(d => modsById.has(d)))];
    issues.push({
      id: 'missing-deps',
      severity: 'critical',
      title: `${missingDeps.length} Missing Mod Dependenc${missingDeps.length === 1 ? 'y' : 'ies'}`,
      detail: missingDeps.slice(0, 6).map(x => `${x.mod} requires ${x.dep}`).join(' · '),
      fixId: missingDepIds.length ? 'install-missing-deps' : null,
      fixLabel: missingDepIds.length ? `Install ${missingDepIds.join(', ')}` : null,
      missingDepIds,
    });
  }

  // 4. Scan KSP.log & Player.log for crashes, GPU hangs, VRAM readback, and mod exceptions
  const kspLogPath = path.join(kspPath, 'KSP.log');
  const playerLogPath = path.join(os.homedir(), 'AppData', 'LocalLow', 'Squad', 'Kerbal Space Program', 'Player.log');

  const kspLog = readTailText(kspLogPath, 700 * 1024);
  const playerLog = readTailText(playerLogPath, 500 * 1024);
  const combined = `${playerLog?.text || ''}\n${kspLog?.text || ''}`;

  if (/0x887A0005|DXGI_ERROR_DEVICE_REMOVED|d3d11:\s*failed to lock|D3D11Device/i.test(combined)) {
    issues.push({
      id: 'dxgi-device-removed',
      severity: 'critical',
      title: 'DirectX 11 GPU Device Hung / Reset (0x887A0005)',
      detail: 'Found DXGI_ERROR_DEVICE_REMOVED in your KSP logs. This usually happens from MSAA + Deferred, driver timeout under heavy shader load, or running out of VRAM.',
      fixId: hasDeferred && antiAliasing !== 0 ? 'disable-msaa' : (parallaxInfo.installed && !parallaxInfo.tuned ? 'tune-parallax-1080p' : null),
      fixLabel: hasDeferred && antiAliasing !== 0 ? 'Disable MSAA in settings.cfg' : (parallaxInfo.installed && !parallaxInfo.tuned ? 'Apply 1080p Safe Parallax Tune' : null),
    });
  }

  if (/GPU readback error|OutOfMemoryException|Failed to allocate|Parallax\.ScatterData/i.test(combined)) {
    issues.push({
      id: 'vram-readback',
      severity: 'critical',
      title: 'GPU VRAM / Scatterer Readback Error Detected in Logs',
      detail: 'Your last session logged GPU readback or memory allocation errors (commonly triggered by Scatterer + high-density Parallax scatters or 4K textures exceeding VRAM).',
      fixId: parallaxInfo.installed && !parallaxInfo.tuned ? 'tune-parallax-1080p' : null,
      fixLabel: parallaxInfo.installed && !parallaxInfo.tuned ? 'Apply 1080p Safe Parallax Tune' : null,
    });
  }

  // Group exception sources
  const excCounts = new Map();
  const recentErrors = [];
  const lines = combined.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\[(ERR|EXC)\s/i.test(line) || /NullReferenceException|ReflectionTypeLoadException|TypeLoadException|MissingMethodException|FileNotFoundException/i.test(line)) {
      if (recentErrors.length < 80) recentErrors.push(line.slice(0, 320));
      // Attribute the exception to a mod/namespace from [ModName]:, [ModName][Error], or stack frames
      const ctx = `${line} ${lines[i + 1] || ''} ${lines[i + 2] || ''}`;
      const stripped = line.replace(/^\[(ERR|EXC|WRN|LOG)\s+[^\]]+\]\s*/i, '');
      const bracketTag = stripped.match(/^\[([A-Za-z0-9_.-]{3,32})\](?:\s*:|\[|\s)/);
      const colonTag = !bracketTag ? ctx.match(/\[([A-Za-z0-9_.-]{3,32})\]:/) : null;
      const stackTag = (!bracketTag && !colonTag) ? ctx.match(/at\s+([A-Za-z0-9_]+)\.[A-Za-z0-9_.]+\s*\(/) : null;
      const src = (bracketTag || colonTag || stackTag)?.[1] || null;
      if (src && !['UnityEngine', 'System', 'ERR', 'EXC', 'WRN', 'LOG', 'KSP', 'Error', 'Warning', 'Exception'].includes(src)) {
        excCounts.set(src, (excCounts.get(src) || 0) + 1);
      }
    }
  }

  const topExceptions = [...excCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([source, count]) => ({ source, count }));

  if (topExceptions.length && topExceptions[0].count >= 15) {
    issues.push({
      id: 'exc-spam',
      severity: 'warning',
      title: `Repeated Exceptions from "${topExceptions[0].source}" (${topExceptions[0].count}x)`,
      detail: `"${topExceptions[0].source}" threw ${topExceptions[0].count} exceptions in the recent log tail. Try temporarily disabling that mod in Orbit's Mods Library to confirm if it's causing stutters or crashes.`,
      fixId: null,
      fixLabel: null,
    });
  }

  // Health score
  let score = 100;
  for (const iss of issues) {
    score -= iss.severity === 'critical' ? 30 : 12;
  }
  score = Math.max(10, score);

  return {
    score,
    status: score >= 85 ? 'healthy' : score >= 55 ? 'warning' : 'critical',
    issues,
    topExceptions,
    recentErrors: recentErrors.slice(-30).reverse(),
    logs: {
      kspLogExists: Boolean(kspLog),
      kspLogSize: kspLog?.size || 0,
      kspLogMtime: kspLog?.mtime || null,
      playerLogExists: Boolean(playerLog),
      playerLogSize: playerLog?.size || 0,
      playerLogMtime: playerLog?.mtime || null,
    },
    parallax: parallaxInfo,
    settingsCheck: { antiAliasing, terrainShader },
  };
}

function applyCrashFix(fixId, kspPath) {
  const settingsCfgPath = path.join(kspPath, 'settings.cfg');
  if (fixId === 'disable-msaa') {
    if (!fs.existsSync(settingsCfgPath)) throw new Error('KSP settings.cfg not found.');
    const orig = fs.readFileSync(settingsCfgPath, 'utf8');
    const bak = `${settingsCfgPath}.orbit-backup`;
    if (!fs.existsSync(bak)) fs.writeFileSync(bak, orig, 'utf8');
    const next = orig.replace(/^(\s*ANTI_ALIASING\s*=\s*)\d+/m, '$10');
    fs.writeFileSync(settingsCfgPath, next, 'utf8');
    return { ok: true, message: 'Set ANTI_ALIASING = 0 in KSP settings.cfg (backup saved).' };
  }
  if (fixId === 'fix-terrain-shader') {
    if (!fs.existsSync(settingsCfgPath)) throw new Error('KSP settings.cfg not found.');
    const orig = fs.readFileSync(settingsCfgPath, 'utf8');
    const bak = `${settingsCfgPath}.orbit-backup`;
    if (!fs.existsSync(bak)) fs.writeFileSync(bak, orig, 'utf8');
    const next = orig.replace(/^(\s*TERRAIN_SHADER_QUALITY\s*=\s*)\d+/m, '$12');
    fs.writeFileSync(settingsCfgPath, next, 'utf8');
    return { ok: true, message: 'Set TERRAIN_SHADER_QUALITY = 2 in KSP settings.cfg (backup saved).' };
  }
  if (fixId === 'tune-parallax-1080p') {
    const r = applyParallax1080pTune(kspPath);
    return { ok: true, message: `Applied 1080p / 6 GB VRAM Parallax tuning (${r.changed} parameters updated, backup saved).` };
  }
  throw new Error(`Unknown fix: ${fixId}`);
}

// ---------- 4. Per-Profile Save Protection & Auto-Backup ----------

function getDirSize(dirPath) {
  let total = 0;
  try {
    const stack = [dirPath];
    while (stack.length) {
      const cur = stack.pop();
      for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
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

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyDirRecursive(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

function listKspSaves(kspPath, dataDir) {
  const savesDir = path.join(kspPath, 'saves');
  const saves = [];
  if (fs.existsSync(savesDir)) {
    for (const e of fs.readdirSync(savesDir, { withFileTypes: true })) {
      if (!e.isDirectory() || STOCK_SAVES_IGNORE.has(e.name.toLowerCase())) continue;
      const full = path.join(savesDir, e.name);
      let mtime = null;
      let shipCount = 0;
      try {
        const pers = path.join(full, 'persistent.sfs');
        const st = fs.statSync(fs.existsSync(pers) ? pers : full);
        mtime = st.mtime.toISOString();
        const shipsVab = path.join(full, 'Ships', 'VAB');
        const shipsSph = path.join(full, 'Ships', 'SPH');
        if (fs.existsSync(shipsVab)) shipCount += fs.readdirSync(shipsVab).filter(f => f.endsWith('.craft')).length;
        if (fs.existsSync(shipsSph)) shipCount += fs.readdirSync(shipsSph).filter(f => f.endsWith('.craft')).length;
      } catch {}
      saves.push({ name: e.name, size: getDirSize(full), mtime, shipCount });
    }
  }
  saves.sort((a, b) => (Date.parse(b.mtime || 0) || 0) - (Date.parse(a.mtime || 0) || 0));

  const backupsRoot = path.join(dataDir, 'save-backups');
  const backups = [];
  if (fs.existsSync(backupsRoot)) {
    for (const e of fs.readdirSync(backupsRoot, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const full = path.join(backupsRoot, e.name);
      let meta = null;
      try {
        const mf = path.join(full, 'backup-meta.json');
        if (fs.existsSync(mf)) meta = JSON.parse(fs.readFileSync(mf, 'utf8'));
      } catch {}
      const saveNames = fs.readdirSync(full, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => x.name);
      backups.push({
        id: e.name,
        reason: meta?.reason || 'Manual Backup',
        createdAt: meta?.createdAt || fs.statSync(full).mtime.toISOString(),
        saveNames,
        size: getDirSize(full),
      });
    }
  }
  backups.sort((a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0));

  return { saves, backups };
}

function backupKspSaves(kspPath, dataDir, reason = 'Manual Backup') {
  const savesDir = path.join(kspPath, 'saves');
  if (!fs.existsSync(savesDir)) return { backedUp: 0, backupId: null };

  const userDirs = fs.readdirSync(savesDir, { withFileTypes: true })
    .filter(e => e.isDirectory() && !STOCK_SAVES_IGNORE.has(e.name.toLowerCase()));
  if (!userDirs.length) return { backedUp: 0, backupId: null };

  const backupsRoot = path.join(dataDir, 'save-backups');
  fs.mkdirSync(backupsRoot, { recursive: true });

  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const slug = String(reason).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'backup';
  const backupId = `${ts}-${slug}`;
  const dest = path.join(backupsRoot, backupId);
  fs.mkdirSync(dest, { recursive: true });

  for (const d of userDirs) {
    copyDirRecursive(path.join(savesDir, d.name), path.join(dest, d.name));
  }
  fs.writeFileSync(path.join(dest, 'backup-meta.json'), JSON.stringify({
    id: backupId,
    reason,
    createdAt: new Date().toISOString(),
    saves: userDirs.map(d => d.name),
  }, null, 2), 'utf8');

  // Auto-prune old backups (keep newest 12)
  try {
    const all = fs.readdirSync(backupsRoot, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => ({ name: d.name, mtime: fs.statSync(path.join(backupsRoot, d.name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const old of all.slice(12)) {
      fs.rmSync(path.join(backupsRoot, old.name), { recursive: true, force: true });
    }
  } catch {}

  return { backedUp: userDirs.length, backupId };
}

function restoreKspSavesBackup(kspPath, dataDir, backupId) {
  const backupsRoot = path.resolve(path.join(dataDir, 'save-backups'));
  const src = path.resolve(path.join(backupsRoot, backupId));
  if (!src.startsWith(backupsRoot) || !fs.existsSync(src)) {
    throw new Error('Save backup not found.');
  }

  // Safety: back up current saves before restoring!
  backupKspSaves(kspPath, dataDir, 'Pre-Restore Safety Backup');

  const savesDir = path.join(kspPath, 'saves');
  fs.mkdirSync(savesDir, { recursive: true });

  // Remove existing user saves
  for (const e of fs.readdirSync(savesDir, { withFileTypes: true })) {
    if (e.isDirectory() && !STOCK_SAVES_IGNORE.has(e.name.toLowerCase())) {
      fs.rmSync(path.join(savesDir, e.name), { recursive: true, force: true });
    }
  }

  // Copy backup saves back
  let restored = 0;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.isDirectory() && !STOCK_SAVES_IGNORE.has(e.name.toLowerCase())) {
      copyDirRecursive(path.join(src, e.name), path.join(savesDir, e.name));
      restored++;
    }
  }
  return { ok: true, restored };
}

function swapProfileSaves(kspPath, fromProfileId, toProfileId) {
  const savesDir = path.join(kspPath, 'saves');
  if (!fs.existsSync(savesDir)) return;
  const stashRoot = path.join(kspPath, 'OrbitProfiles');

  // 1. Stash current user saves into fromProfileId
  const fromDir = path.join(stashRoot, fromProfileId || '_last-unsaved', 'saves');
  fs.mkdirSync(fromDir, { recursive: true });
  for (const old of fs.readdirSync(fromDir)) {
    fs.rmSync(path.join(fromDir, old), { recursive: true, force: true });
  }
  for (const e of fs.readdirSync(savesDir, { withFileTypes: true })) {
    if (!e.isDirectory() || STOCK_SAVES_IGNORE.has(e.name.toLowerCase())) continue;
    fs.renameSync(path.join(savesDir, e.name), path.join(fromDir, e.name));
  }

  // 2. Restore target profile's saves if present
  const toDir = path.join(stashRoot, toProfileId, 'saves');
  if (fs.existsSync(toDir)) {
    for (const e of fs.readdirSync(toDir, { withFileTypes: true })) {
      if (!e.isDirectory() || STOCK_SAVES_IGNORE.has(e.name.toLowerCase())) continue;
      const dest = path.join(savesDir, e.name);
      if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
      fs.renameSync(path.join(toDir, e.name), dest);
    }
  }
}

// ---------- 5. Discord Share Codes (ORBIT1:...) ----------

const SHAREABLE_CFG_FILES = [
  'GameData/ParallaxContinued/Config/ParallaxGlobalSettings.cfg',
  'GameData/Parallax/Config/ParallaxGlobal.cfg',
];

function encodeShareCode(profile, kspPath, includeConfigs = false) {
  const payload = {
    v: 1,
    n: String(profile.name || 'Orbit Profile').slice(0, 80),
    d: String(profile.description || '').slice(0, 240),
    c: profile.color || '#7dd3fc',
    m: Array.isArray(profile.mods) ? profile.mods : [],
  };

  if (includeConfigs && kspPath) {
    const cfgs = [];
    for (const rel of SHAREABLE_CFG_FILES) {
      const full = path.join(kspPath, rel);
      if (fs.existsSync(full)) {
        try {
          const text = fs.readFileSync(full, 'utf8');
          if (text.length <= 24 * 1024) {
            cfgs.push({ p: rel, t: text });
          }
        } catch {}
      }
    }
    if (cfgs.length) payload.cfg = cfgs;
  }

  const raw = Buffer.from(JSON.stringify(payload), 'utf8');
  const compressed = zlib.deflateRawSync(raw, { level: 9 });
  const b64 = compressed.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return {
    code: `ORBIT1:${b64}`,
    modCount: payload.m.length,
    configCount: (payload.cfg || []).length,
    manifest: payload,
  };
}

function decodeShareCode(rawCode, modsById) {
  let clean = String(rawCode || '').trim();
  // Also accept raw JSON (.orbitpack file contents)
  let parsed = null;
  if (clean.startsWith('{')) {
    parsed = JSON.parse(clean);
  } else {
    const match = clean.match(/ORBIT1:([A-Za-z0-9_-]+)/);
    if (!match) throw new Error('Invalid Orbit Share Code — it should start with "ORBIT1:".');
    const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const buf = Buffer.from(b64, 'base64');
    const inflated = zlib.inflateRawSync(buf).toString('utf8');
    parsed = JSON.parse(inflated);
  }

  const rawMods = Array.isArray(parsed.m || parsed.mods) ? (parsed.m || parsed.mods) : [];
  const validMods = [];
  const skippedMods = [];
  let totalSize = 0;

  for (const id of rawMods) {
    if (typeof id !== 'string') continue;
    const mod = modsById.get(id.trim());
    if (mod) {
      validMods.push({ id: mod.id, name: mod.name, version: mod.version, size: mod.installSize || mod.downloadSize || 0 });
      totalSize += (mod.installSize || mod.downloadSize || 0);
    } else {
      skippedMods.push(id);
    }
  }

  // Strictly validate optional .cfg files (must stay inside GameData/ and end with .cfg)
  const safeConfigs = [];
  const rawCfgs = Array.isArray(parsed.cfg || parsed.configs) ? (parsed.cfg || parsed.configs) : [];
  for (const c of rawCfgs) {
    const rel = String(c?.p || c?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const txt = String(c?.t || c?.content || '');
    if (
      rel.startsWith('GameData/') &&
      !rel.includes('..') &&
      rel.toLowerCase().endsWith('.cfg') &&
      txt.length > 0 &&
      txt.length <= 32 * 1024
    ) {
      safeConfigs.push({ path: rel, content: txt });
    }
  }

  return {
    name: String(parsed.n || parsed.name || 'Imported Orbit Pack').slice(0, 80),
    description: String(parsed.d || parsed.description || '').slice(0, 240),
    color: /^#[0-9a-fA-F]{6}$/.test(parsed.c || parsed.color || '') ? (parsed.c || parsed.color) : '#7dd3fc',
    mods: validMods.map(m => m.id),
    modPreviews: validMods,
    skippedMods,
    totalSize,
    configs: safeConfigs,
  };
}

function applyImportedConfigs(kspPath, configs) {
  const gameDataAbs = path.resolve(path.join(kspPath, 'GameData'));
  let applied = 0;
  for (const c of (configs || [])) {
    const rel = String(c.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel.startsWith('GameData/') || rel.includes('..') || !rel.toLowerCase().endsWith('.cfg')) continue;
    const dest = path.resolve(path.join(kspPath, rel));
    if (!dest.startsWith(gameDataAbs)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) {
      const bak = `${dest}.orbit-backup`;
      if (!fs.existsSync(bak)) fs.copyFileSync(dest, bak);
    }
    fs.writeFileSync(dest, c.content, 'utf8');
    applied++;
  }
  return applied;
}

module.exports = {
  detectHardware,
  inspectParallaxTuning,
  applyParallax1080pTune,
  analyzeKspCrash,
  applyCrashFix,
  listKspSaves,
  backupKspSaves,
  restoreKspSavesBackup,
  swapProfileSaves,
  encodeShareCode,
  decodeShareCode,
  applyImportedConfigs,
};
