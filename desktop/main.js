'use strict';
// LOOTFENCE — Electron desktop shell. Spawns the companion server hidden, opens
// the UI in one app window, tray icon, and the in-game overlay HUD.
// Packaged: server + web assets live in resources/app-runtime (real files on
// disk — the node child process cannot read inside app.asar).
const { app, BrowserWindow, shell, Tray, Menu, nativeImage, screen } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const PORT = 7474;
const URL = `http://localhost:${PORT}`;
const APP_ROOT = app.isPackaged
  ? path.join(process.resourcesPath, 'app-runtime')
  : path.join(__dirname, '..');
const ICON_DIR = path.join(APP_ROOT, 'public');
let win = null, overlay = null, timersHud = null, tray = null, serverProc = null, clickThrough = false;

app.setName('LOOTFENCE');
app.setAppUserModelId('com.lootfence.app');
if (!app.requestSingleInstanceLock()) app.quit();

function startServer() {
  serverProc = spawn(process.execPath, [path.join(APP_ROOT, 'server.js')], {
    cwd: APP_ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'ignore',
    windowsHide: true
  });
  serverProc.on('exit', () => setTimeout(startServer, 2000));
}
function waitForServer(cb, tries = 60) {
  const req = http.get(URL + '/api/health', res => { res.resume(); cb(); });
  req.on('error', () => { if (tries > 0) setTimeout(() => waitForServer(cb, tries - 1), 250); });
  req.setTimeout(900, () => req.destroy());
}
function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 980, minHeight: 640,
    backgroundColor: '#07090d', autoHideMenuBar: true,
    title: 'LOOTFENCE — ROB RUN Companion',
    icon: path.join(ICON_DIR, 'icon-512.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.loadURL(URL);
  win.on('close', e => { if (!app.quitting) { e.preventDefault(); win.hide(); } });
}
function createOverlay() {
  if (overlay) { overlay.show(); overlay.focus(); return; }
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  overlay = new BrowserWindow({
    width: 360, height: 190, x: width - 380, y: 30,
    frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    resizable: true, hasShadow: false, focusable: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  overlay.setAlwaysOnTop(true, 'screen-saver'); // floats above fullscreen-borderless games
  overlay.setIgnoreMouseEvents(clickThrough, { forward: true });
  overlay.loadURL(URL + '/overlay.html');
  overlay.on('closed', () => { overlay = null; });
}
function createTimersHud() {
  if (timersHud) { timersHud.show(); timersHud.focus(); return; }
  const { height } = screen.getPrimaryDisplay().workAreaSize;
  timersHud = new BrowserWindow({
    width: 230, height: 300, x: 30, y: height - 340,
    frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    resizable: true, hasShadow: false, focusable: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  timersHud.setAlwaysOnTop(true, 'screen-saver');
  timersHud.setIgnoreMouseEvents(clickThrough, { forward: true });
  timersHud.loadURL(URL + '/overlay.html?mode=timers');
  timersHud.on('closed', () => { timersHud = null; });
}
function toggleClickThrough() {
  clickThrough = !clickThrough;
  for (const w of [overlay, timersHud]) if (w) w.setIgnoreMouseEvents(clickThrough, { forward: true });
  buildTrayMenu();
}
function buildTrayMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open LOOTFENCE', click: () => { win.show(); win.focus(); } },
    { label: overlay ? 'Hide overlay' : 'Show in-game overlay', click: () => overlay ? overlay.close() : createOverlay() },
    { label: timersHud ? 'Hide timers HUD' : 'Show timers HUD', click: () => timersHud ? timersHud.close() : createTimersHud() },
    { label: (clickThrough ? '✓ ' : '') + 'Overlay click-through', click: toggleClickThrough },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.quitting = true; app.quit(); } }
  ]));
}
function createTray() {
  const icon = nativeImage.createFromPath(path.join(ICON_DIR, 'icon-192.png'));
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('LOOTFENCE — ROB RUN Companion');
  tray.on('click', () => { win.show(); win.focus(); });
  buildTrayMenu();
}
app.whenReady().then(() => {
  startServer();
  waitForServer(() => {
    createWindow(); createTray();
    if (process.argv.includes('--overlay')) createOverlay();
  });
});
app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
app.on('window-all-closed', e => e.preventDefault());
app.on('before-quit', () => { app.quitting = true; if (serverProc) serverProc.kill(); });
