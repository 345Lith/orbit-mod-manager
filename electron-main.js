const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const { startServer } = require('./server');

// Avoid Windows Chromium disk-cache lock / permission errors (0x5) on localhost UI
app.commandLine.appendSwitch('disable-http-cache');

let mainWindow = null;
let serverHandle = null;

// Single-instance lock so double-clicking Orbit.exe focuses existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function createWindow() {
  const userDataDir = app.getPath('userData');
  serverHandle = await startServer({ port: 0, userDataDir });

  mainWindow = new BrowserWindow({
    width: 1340,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    title: 'Orbit — KSP Mod Manager',
    backgroundColor: '#0b0e18',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  // Open external links (GitHub, SpaceDock, Wiki) in user's default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://127.0.0.1:${serverHandle.port}`);
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (serverHandle && serverHandle.server) {
    try { serverHandle.server.close(); } catch {}
  }
  app.quit();
});
