const { app, BrowserWindow, Menu, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const {
  APP_ID,
  LINUX_DESKTOP_ID,
  ensureLinuxAppImageIntegration,
  resolveWindowIconPath,
} = require('./desktopIntegration.cjs');

if (process.platform === 'win32') {
  app.setAppUserModelId(APP_ID);
} else if (process.platform === 'linux' && typeof app.setDesktopName === 'function') {
  app.setDesktopName(LINUX_DESKTOP_ID);
}

let mainWindow = null;
let serverInstance = null;

async function startLocalBackend() {
  const userDataDir = path.join(app.getPath('userData'), 'discbase-data');
  if (!fs.existsSync(userDataDir)) {
    fs.mkdirSync(userDataDir, { recursive: true });
  }
  process.env.APP_DATA_DIR = userDataDir;
  process.env.APP_ROOT_DIR = app.getAppPath();
  process.env.NODE_ENV = 'production';

  // Load bundled backend server
  const serverModulePath = path.join(__dirname, '..', 'dist-server', 'server.cjs');
  const { startAppServer } = require(serverModulePath);
  const { server, port } = await startAppServer({
    port: 0, // Let OS pick an available port and await socket bind
    dataDir: userDataDir,
    appRoot: app.getAppPath(),
    isProduction: true,
  });
  serverInstance = server;
  return port;
}

ipcMain.on('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window-toggle-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
});

ipcMain.on('window-close', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.handle('pick-sqlite-file', async (_event, opts = {}) => {
  const defaultDir = path.join(app.getPath('userData'), 'discbase-data', 'discbase_catalog.sqlite');
  const filters = [
    { name: 'SQLite Database', extensions: ['sqlite', 'db', 'sqlite3'] },
    { name: 'All Files', extensions: ['*'] },
  ];
  if (opts && opts.mode === 'save') {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Create or Select SQLite Database',
      defaultPath: opts.defaultPath || defaultDir,
      filters,
    });
    return res.canceled ? null : res.filePath || null;
  }
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Existing SQLite Database',
    defaultPath: opts?.defaultPath || path.dirname(defaultDir),
    properties: ['openFile'],
    filters,
  });
  return res.canceled ? null : res.filePaths?.[0] || null;
});

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function configureApplicationMenu() {
  if (process.platform === 'darwin') {
    const template = [
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      {
        label: 'Window',
        submenu: [
          { role: 'minimize' },
          { role: 'zoom' },
          { role: 'close' },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else {
    Menu.setApplicationMenu(null);
  }
}

async function createWindow() {
  configureApplicationMenu();
  const windowIcon = resolveWindowIconPath(process.platform, app.getAppPath());

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    title: 'DiscBase Studio',
    ...(windowIcon ? { icon: windowIcon } : {}),
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.platform !== 'darwin') {
    mainWindow.setMenuBarVisibility(false);
    if (typeof mainWindow.removeMenu === 'function') {
      mainWindow.removeMenu();
    }
  }

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[DiscBase] Renderer process exited unexpectedly:', details);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore invalid external URLs
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  try {
    const port = await startLocalBackend();
    await mainWindow.loadURL(`http://127.0.0.1:${port}`);
  } catch (err) {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    const html = `<!doctype html><html><body style="font-family:sans-serif;padding:32px;background:#0f172a;color:#f8fafc;"><h2>DiscBase Studio failed to start</h2><pre style="white-space:pre-wrap;color:#fca5a5;">${msg.replace(/</g, '&lt;')}</pre></body></html>`;
    await mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  }
}

app.whenReady().then(() => {
  if (gotTheLock) {
    if (process.platform === 'linux') {
      try {
        ensureLinuxAppImageIntegration({ appRoot: app.getAppPath() });
      } catch (err) {
        console.warn('[DiscBase] AppImage desktop integration warning:', err);
      }
    }
    createWindow();
  }
});

app.on('window-all-closed', () => {
  if (serverInstance) {
    serverInstance.close();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null && gotTheLock) {
    createWindow();
  }
});
