'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, clipboard, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const { resolvePaths } = require('./lib/paths');
const { ServerProcess } = require('./lib/server');
const { checkAnkiConnect } = require('./lib/anki');
const ytdlp = require('./lib/ytdlp');

const PORT = 8766; // o userscript do navegador fala com esta porta
const UPDATE_EVERY_MS = 12 * 60 * 60 * 1000;
const LINKS = {
  tampermonkey: 'https://www.tampermonkey.net/',
  languagereactor: 'https://www.languagereactor.com/',
  ankiconnect: 'https://ankiweb.net/shared/info/2055492159',
  anki: 'https://apps.ankiweb.net/',
  projeto: 'https://github.com/M4T4R0/youtube-anki-cards',
  problemas: 'https://github.com/M4T4R0/youtube-anki-cards/issues',
};
// Quando a extensão estiver na Chrome Web Store, coloque o link aqui: aparece um botão "Instalar no Chrome".
const CHROME_STORE_URL = '';

const DEFAULT_CONFIG = { start_offset: 0, end_offset: 0, snap_start_forward: false, cookies_browser: '' };

// No Linux o sandbox do Chromium costuma falhar em AppImage (Ubuntu 24+); o app só abre a própria página local.
if (process.platform === 'linux') app.commandLine.appendSwitch('no-sandbox');

let paths, server, win = null, tray = null, quitting = false;
const yt = { version: null, updating: false, lastResult: '' };

// ---------------------------------------------------------------- arquivos de estado
const readJson = (file, fallback) => {
  try { return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { return { ...fallback }; }
};
const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
};
const readConfig = () => readJson(paths.configFile, DEFAULT_CONFIG);
const readState = () => readJson(paths.stateFile, { appVersion: null, lastYtdlpCheck: 0 });

function writeConfig(patch) {
  const cur = readConfig();
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(-3, Math.min(3, n)) : d; };
  if ('start_offset' in patch) cur.start_offset = num(patch.start_offset, cur.start_offset);
  if ('end_offset' in patch) cur.end_offset = num(patch.end_offset, cur.end_offset);
  if ('snap_start_forward' in patch) cur.snap_start_forward = !!patch.snap_start_forward;
  if ('cookies_browser' in patch) cur.cookies_browser = String(patch.cookies_browser || '');
  writeJson(paths.configFile, cur); // o servidor relê este arquivo a cada pedido
  return cur;
}

// ---------------------------------------------------------------- yt-dlp
async function updateYtdlp() {
  if (yt.updating) return;
  yt.updating = true;
  yt.lastResult = 'Verificando atualização…';
  try {
    const r = await ytdlp.update(paths.ytdlp);
    yt.lastResult = r.message;
  } catch (e) {
    yt.lastResult = 'Não consegui atualizar (sem internet?).';
  } finally {
    yt.version = await ytdlp.getVersion(paths.ytdlp);
    yt.updating = false;
    const st = readState();
    st.lastYtdlpCheck = Date.now();
    writeJson(paths.stateFile, st);
  }
}

// ---------------------------------------------------------------- servidor
function startServer() {
  const env = {
    YTA_CACHE: paths.cacheDir,
    YTA_CONFIG: paths.configFile,
    YTA_USERSCRIPT: paths.userscript,
    YTA_VERSION: app.getVersion(),
  };
  if (paths.ffmpeg) env.YTA_FFMPEG = paths.ffmpeg;
  if (paths.deno) env.YTA_DENO = paths.deno;
  if (fs.existsSync(paths.ytdlp)) env.YTA_YTDLP = paths.ytdlp;

  server = new ServerProcess({ ...paths.server, env, port: PORT, logFile: paths.logFile });
  return server.start();
}

function cacheInfo() {
  let bytes = 0;
  try {
    for (const f of fs.readdirSync(paths.cacheDir)) {
      try { bytes += fs.statSync(path.join(paths.cacheDir, f)).size; } catch (e) { /* sumiu */ }
    }
  } catch (e) { /* pasta ainda não existe */ }
  return bytes;
}

async function collectStatus() {
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    server: {
      running: !!(server && server.running),
      failed: !!(server && server.failed),
      external: !!(server && server.external),
      error: server ? server.lastError : null,
    },
    anki: await checkAnkiConnect(),
    ytdlp: { version: yt.version, updating: yt.updating, message: yt.lastResult },
    cacheBytes: cacheInfo(),
    autostart: process.platform === 'linux' ? null : app.getLoginItemSettings().openAtLogin,
    chromeStoreUrl: CHROME_STORE_URL,
    config: readConfig(),
  };
}

// ---------------------------------------------------------------- janela e bandeja
function showWindow() {
  if (!win) createWindow(false);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow(hidden) {
  win = new BrowserWindow({
    width: 560,
    height: 780,
    minWidth: 480,
    minHeight: 560,
    show: !hidden,
    title: 'YouTube Anki',
    backgroundColor: '#14171a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); } // fecha a janela, o app continua na bandeja
  });
}

function setAutostart(on) {
  if (process.platform === 'linux') return;
  app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] });
}

function createTray() {
  let icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'tray.png'));
  if (process.platform === 'darwin') icon = icon.resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('YouTube Anki');
  const rebuild = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir', click: showWindow },
    ...(process.platform === 'linux' ? [] : [{
      label: 'Iniciar com o computador', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => { setAutostart(item.checked); rebuild(); },
    }]),
    { type: 'separator' },
    { label: 'Sair', click: () => { quitting = true; app.quit(); } },
  ]));
  rebuild();
  tray.on('click', showWindow);
}

// ---------------------------------------------------------------- IPC (janela -> app)
function registerIpc() {
  ipcMain.handle('status', collectStatus);
  ipcMain.handle('config:set', (_e, patch) => writeConfig(patch || {}));
  ipcMain.handle('autostart:set', (_e, on) => { setAutostart(on); return app.getLoginItemSettings().openAtLogin; });
  ipcMain.handle('copy', (_e, text) => { clipboard.writeText(String(text).slice(0, 500)); return true; });
  ipcMain.handle('link', (_e, key) => { if (LINKS[key]) shell.openExternal(LINKS[key]); return !!LINKS[key]; });
  ipcMain.handle('chrome-store', () => { if (CHROME_STORE_URL) shell.openExternal(CHROME_STORE_URL); });
  ipcMain.handle('logs:open', () => shell.openPath(paths.logFile));
  ipcMain.handle('ytdlp:update', () => { updateYtdlp(); return true; });
  ipcMain.handle('cache:clear', () => {
    let freed = 0;
    try {
      for (const f of fs.readdirSync(paths.cacheDir)) {
        const p = path.join(paths.cacheDir, f);
        try { freed += fs.statSync(p).size; fs.rmSync(p, { force: true }); } catch (e) { /* em uso */ }
      }
    } catch (e) { /* nada a limpar */ }
    return freed;
  });
  // O Tampermonkey instala o script quando o navegador abre uma URL terminada em .user.js
  ipcMain.handle('userscript:install', async () => {
    if (!(await server.ping())) return { ok: false, message: 'O servidor ainda não está pronto. Tente de novo em alguns segundos.' };
    await shell.openExternal(`http://127.0.0.1:${PORT}/youtube_anki.user.js`);
    return { ok: true };
  });
}

// ---------------------------------------------------------------- início
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => { /* continua na bandeja */ });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { if (server) server.kill(); });

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.m4t4r0.youtubeanki');
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);

    paths = resolvePaths({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      userData: app.getPath('userData'),
      appDir: __dirname,
    });
    fs.mkdirSync(paths.cacheDir, { recursive: true });
    if (!fs.existsSync(paths.configFile)) writeJson(paths.configFile, DEFAULT_CONFIG);

    // yt-dlp: cópia gravável na pasta do usuário; refeita quando o app muda de versão
    const state = readState();
    const newVersion = state.appVersion !== app.getVersion();
    ytdlp.ensureBinary({ bundled: paths.ytdlpBundled, target: paths.ytdlp, refresh: newVersion });
    if (newVersion) { state.appVersion = app.getVersion(); writeJson(paths.stateFile, state); }
    yt.version = await ytdlp.getVersion(paths.ytdlp);

    registerIpc();
    await startServer();

    const startHidden = process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAtLogin;
    createWindow(startHidden);
    createTray();

    // atualiza o yt-dlp em segundo plano (o YouTube muda toda hora) — no máximo a cada 12 h
    if (Date.now() - readState().lastYtdlpCheck > UPDATE_EVERY_MS) updateYtdlp();
    setInterval(() => {
      if (Date.now() - readState().lastYtdlpCheck > UPDATE_EVERY_MS) updateYtdlp();
    }, 60 * 60 * 1000);
  });
}
