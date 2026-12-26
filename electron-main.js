const { app, BrowserWindow, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { startServer } = require('./server');
const pkg = require('./package.json');

// Avoid Windows Chromium disk-cache lock / permission errors (0x5) on localhost UI
app.commandLine.appendSwitch('disable-http-cache');

// Smart splash: 1s minimum on fast PCs, naturally stays open longer only if app is still loading
const MIN_SPLASH_MS = 1000;
const APP_ICON_PATH = path.join(__dirname, 'public', 'assets', 'orbit-icon.png');

let splashWindow = null;
let mainWindow = null;
let serverHandle = null;

// Single-instance lock so double-clicking Orbit.exe focuses existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = mainWindow || splashWindow;
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

// Custom integrated titlebar window controls IPC
ipcMain.on('orbit-win:minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
});
ipcMain.on('orbit-win:toggle-maximize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('orbit-win:close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
});
ipcMain.handle('orbit-win:is-maximized', () => {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
});

function readSavedTheme(userDataDir) {
  try {
    const p = path.join(userDataDir, 'orbit-settings.json');
    if (fs.existsSync(p)) {
      const s = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (s && s.theme) return s.theme;
    }
  } catch {}
  return 'orbital';
}

function createSplashWindow(theme) {
  splashWindow = new BrowserWindow({
    width: 500,
    height: 310,
    icon: APP_ICON_PATH,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    center: true,
    show: false,
    skipTaskbar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const splashPath = path.join(__dirname, 'public', 'splash.html');
  splashWindow.loadFile(splashPath, {
    query: {
      theme: theme || 'orbital',
      version: pkg.version || '2.3.0',
    },
  });

  splashWindow.on('closed', () => {
    splashWindow = null;
  });

  return new Promise(resolve => {
    splashWindow.once('ready-to-show', () => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.show();
      }
      resolve(Date.now());
    });
  });
}

async function createWindow() {
  const userDataDir = app.getPath('userData');
  const savedTheme = readSavedTheme(userDataDir);

  // 1. Show floating splash box immediately while server & catalog boot in parallel
  const splashShownAtPromise = createSplashWindow(savedTheme);

  serverHandle = await startServer({ port: 0, userDataDir });

  mainWindow = new BrowserWindow({
    width: 1340,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    title: 'Orbit — KSP Mod Manager',
    icon: APP_ICON_PATH,
    backgroundColor: '#0b0e18',
    frame: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'electron-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('orbit-win:maximized', true);
    }
  });
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('orbit-win:maximized', false);
    }
  });

  // Open external links (GitHub, SpaceDock, Wiki) in user's default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const mainReadyPromise = new Promise(resolve => {
    mainWindow.once('ready-to-show', resolve);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://127.0.0.1:${serverHandle.port}`);
  await mainReadyPromise;

  const splashShownAt = await splashShownAtPromise;
  const elapsed = Date.now() - splashShownAt;
  const remaining = Math.max(0, MIN_SPLASH_MS - elapsed);

  if (remaining > 0) {
    await new Promise(r => setTimeout(r, remaining));
  }

  // Smooth completion & fade-out from splash box into main Orbit window
  if (splashWindow && !splashWindow.isDestroyed()) {
    try {
      await splashWindow.webContents.executeJavaScript('window.orbitSplashReady && window.orbitSplashReady()');
    } catch {}
    await new Promise(r => setTimeout(r, 260));
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
  }
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (serverHandle && serverHandle.server) {
    try { serverHandle.server.close(); } catch {}
  }
  app.quit();
});
