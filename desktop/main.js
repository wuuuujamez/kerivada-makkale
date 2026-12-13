const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, desktopCapturer, ipcMain, Menu, session } = require('electron');

const DEFAULT_SERVER_URL = 'https://kerivada-makkale.onrender.com';
const CONFIG_PATH = path.join(app.getPath('userData'), 'server-url.json');

function getSavedServerUrl() {
  if (process.env.APP_URL) return process.env.APP_URL;
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      if (data?.url) return data.url;
    }
  } catch {}
  return DEFAULT_SERVER_URL;
}

function saveServerUrl(url) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({ url }, null, 2), 'utf8');
  } catch {}
}

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'kerivada makkale',
    icon: path.join(__dirname, 'app-logo.jpg'),
    backgroundColor: '#1e1f22',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  // Grant camera, microphone, and notification permissions
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = ['media', 'mediaKeySystem', 'notifications', 'fullscreen', 'display-capture'];
    callback(allowed.includes(permission));
  });

  // Support native screen + audio sharing inside Electron
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      if (sources.length > 0) {
        callback({ video: sources[0], audio: 'loopback' });
      } else {
        callback({});
      }
    } catch {
      callback({});
    }
  });

  const savedUrl = getSavedServerUrl();
  if (savedUrl) {
    mainWindow.loadURL(savedUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, 'connect.html'));
  }

  const menu = Menu.buildFromTemplate([
    {
      label: 'App',
      submenu: [
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow?.reload(),
        },
        {
          label: 'Change Server URL',
          click: () => mainWindow?.loadFile(path.join(__dirname, 'connect.html')),
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

ipcMain.handle('get-server-url', () => getSavedServerUrl());
ipcMain.handle('save-server-url', (_event, rawUrl) => {
  const clean = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(clean)) {
    throw new Error('Please enter a valid http:// or https:// URL.');
  }
  saveServerUrl(clean);
  mainWindow?.loadURL(clean);
  return true;
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
