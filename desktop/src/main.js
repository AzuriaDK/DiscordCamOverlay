'use strict';

/**
 * Discord Cam Overlay – samlet desktop-app (Electron).
 *
 * Samler hele værktøjskæden i én installation:
 *   1. Lokal overlay-server (server/server.js via ELECTRON_RUN_AS_NODE=1)
 *   2. Indbygget Discord Web-visning med automatisk video-capture (ingen Chrome-extension)
 *   3. Indbygget Kontrolpanel (panel.html) + delt visning
 *   4. 1-kliks opsætning til OBS Studio og Elgato Stream Deck samt system-tray
 */

const fs = require('fs');
const path = require('path');
const {
  app,
  BrowserWindow,
  WebContentsView,
  Tray,
  Menu,
  nativeImage,
  ipcMain,
  shell,
  clipboard,
  session,
  dialog
} = require('electron');
const { ServerRunner, resolvePaths } = require('./server-runner');
const { DiscordBridge } = require('./discord-bridge');

// Hold Discord-videoer i gang, selv om vinduet er dækket af andre vinduer eller faner.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

const TOPBAR_HEIGHT = 50;
const DISCORD_URL = 'https://discord.com/app';
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome || '134.0.0.0'} Safari/537.36`;
app.userAgentFallback = CHROME_UA;
const DISCORD_ALLOWED_ORIGINS = new Set([
  'https://discord.com',
  'https://ptb.discord.com',
  'https://canary.discord.com'
]);
const ALLOWED_PERMISSIONS = new Set([
  'media',
  'mediaKeySystem',
  'notifications',
  'fullscreen',
  'clipboard-read',
  'clipboard-sanitized-write',
  'speaker-selection',
  'persistent-storage',
  'storage-access',
  'top-level-storage-access'
]);

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let discordSession = null;
let discordView = null;
let panelView = null;
let setupView = null;
let tray = null;
let activeTab = 'discord';
let allowClose = false;
let cleanedUp = false;
let paths = null;
let runner = null;
let bridge = null;
let flushTimer = null;

function assetPath(name) {
  return path.join(__dirname, '..', 'assets', name);
}

function isRememberedDiscordUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      DISCORD_ALLOWED_ORIGINS.has(parsed.origin) &&
      parsed.pathname.startsWith('/channels/')
    );
  } catch {
    return false;
  }
}

async function flushDiscordSession() {
  if (!discordSession) return;
  try {
    discordSession.flushStorageData();
  } catch {
    // ignorer
  }
  try {
    await discordSession.cookies.flushStore();
  } catch {
    // ignorer
  }
}

function scheduleDiscordFlush() {
  flushDiscordSession();
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => flushDiscordSession(), 3000);
}

function currentState() {
  const login = app.isPackaged ? app.getLoginItemSettings() : { openAtLogin: false };
  return {
    ...(bridge ? bridge.snapshot() : {}),
    activeTab,
    startOnLogin: Boolean(login.openAtLogin)
  };
}

function liveWebContents(target) {
  if (!target) return null;
  if (typeof target.isDestroyed === 'function' && target.isDestroyed()) return null;
  try {
    const wc = target.webContents;
    return wc && !wc.isDestroyed() ? wc : null;
  } catch {
    return null;
  }
}

function broadcastState() {
  if (cleanedUp) return;
  const state = currentState();
  for (const target of [mainWindow, setupView]) {
    const wc = liveWebContents(target);
    if (wc) wc.send('shell:state', state);
  }
  updateTrayMenu(state);
}

// --- View-layout (Discord forbliver ALTID synlig i baggrunden, så kameraer ikke pauser) ---

function layoutViews() {
  if (!mainWindow || mainWindow.isDestroyed() || !discordView || !panelView || !setupView) return;
  const [width, height] = mainWindow.getContentSize();
  const contentHeight = Math.max(0, height - TOPBAR_HEIGHT);
  const full = { x: 0, y: TOPBAR_HEIGHT, width, height: contentHeight };
  const cv = mainWindow.contentView;

  // Sørg for fast z-orden: discordView nederst, derefter panelView og setupView.
  if (activeTab === 'discord') {
    discordView.setBounds(full);
    discordView.setVisible(true);
    panelView.setVisible(false);
    setupView.setVisible(false);
    cv.addChildView(discordView);
  } else if (activeTab === 'panel') {
    discordView.setBounds(full);
    discordView.setVisible(true);
    panelView.setBounds(full);
    panelView.setVisible(true);
    setupView.setVisible(false);
    cv.addChildView(panelView);
  } else if (activeTab === 'split') {
    const panelWidth = Math.min(Math.max(360, Math.round(width * 0.38)), Math.max(360, width - 420));
    const discordWidth = Math.max(320, width - panelWidth);
    discordView.setBounds({ x: 0, y: TOPBAR_HEIGHT, width: discordWidth, height: contentHeight });
    panelView.setBounds({ x: discordWidth, y: TOPBAR_HEIGHT, width: width - discordWidth, height: contentHeight });
    discordView.setVisible(true);
    panelView.setVisible(true);
    setupView.setVisible(false);
  } else if (activeTab === 'setup') {
    discordView.setBounds(full);
    discordView.setVisible(true);
    panelView.setVisible(false);
    setupView.setBounds(full);
    setupView.setVisible(true);
    cv.addChildView(setupView);
  }
}

function setTab(tab) {
  if (!['discord', 'panel', 'split', 'setup'].includes(tab)) return;
  activeTab = tab;
  layoutViews();
  broadcastState();
}

// --- Vindue & views ---------------------------------------------------------

function configureDiscordSession(targetSession) {
  targetSession.setUserAgent(CHROME_UA);

  targetSession.setPermissionRequestHandler((webContents, permission, callback) => {
    try {
      const origin = new URL(webContents.getURL()).origin;
      callback(DISCORD_ALLOWED_ORIGINS.has(origin) && ALLOWED_PERMISSIONS.has(permission));
    } catch {
      callback(false);
    }
  });

  targetSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    try {
      const origin = new URL(requestingOrigin).origin;
      return DISCORD_ALLOWED_ORIGINS.has(origin) && ALLOWED_PERMISSIONS.has(permission);
    } catch {
      return false;
    }
  });
}

function createWindow() {
  const iconFile = fs.existsSync(assetPath('icon.png')) ? assetPath('icon.png') : undefined;

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 820,
    minHeight: 560,
    title: 'Discord Cam Overlay',
    backgroundColor: '#15171a',
    icon: iconFile,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload-shell.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'topbar.html'));

  discordSession = session.fromPartition('persist:discord');
  configureDiscordSession(discordSession);

  discordView = new WebContentsView({
    webPreferences: {
      session: discordSession,
      preload: path.join(__dirname, 'preload-discord.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });
  discordView.setBackgroundColor('#15171a');
  discordView.webContents.setUserAgent(CHROME_UA);

  const trackDiscordNavigation = (_event, url) => {
    if (isRememberedDiscordUrl(url)) {
      bridge?.setLastDiscordUrl(url);
      scheduleDiscordFlush();
    }
  };
  discordView.webContents.on('did-navigate', trackDiscordNavigation);
  discordView.webContents.on('did-navigate-in-page', trackDiscordNavigation);

  discordView.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (
        DISCORD_ALLOWED_ORIGINS.has(parsed.origin) ||
        parsed.hostname.endsWith('.google.com') ||
        parsed.hostname === 'appleid.apple.com'
      ) {
        return { action: 'allow' };
      }
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(url);
      }
    } catch {
      // ignorer ugyldige URL'er
    }
    return { action: 'deny' };
  });

  panelView = new WebContentsView({
    webPreferences: {
      partition: 'persist:panel',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  panelView.setBackgroundColor('#15171a');

  setupView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload-shell.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  setupView.setBackgroundColor('#15171a');

  mainWindow.contentView.addChildView(discordView);
  mainWindow.contentView.addChildView(panelView);
  mainWindow.contentView.addChildView(setupView);

  const initialDiscordUrl =
    bridge && isRememberedDiscordUrl(bridge.settings.lastDiscordUrl)
      ? bridge.settings.lastDiscordUrl
      : DISCORD_URL;
  discordView.webContents.loadURL(initialDiscordUrl);
  setupView.webContents.loadFile(path.join(__dirname, 'setup.html'));

  mainWindow.on('resize', layoutViews);
  mainWindow.on('maximize', () => setTimeout(layoutViews, 0));
  mainWindow.on('unmaximize', () => setTimeout(layoutViews, 0));
  mainWindow.on('close', (event) => {
    flushDiscordSession();
    if (!allowClose && bridge?.settings.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    discordView = null;
    panelView = null;
    setupView = null;
  });

  layoutViews();
}

function loadPanelView() {
  const wc = liveWebContents(panelView);
  if (!wc || !runner) return;
  wc.loadURL(`${runner.address.httpUrl}/panel.html`);
}

// --- System tray ------------------------------------------------------------

function createTray() {
  const file = fs.existsSync(assetPath('tray.png'))
    ? assetPath('tray.png')
    : fs.existsSync(assetPath('icon.png'))
      ? assetPath('icon.png')
      : null;
  if (!file) return;
  const img = nativeImage.createFromPath(file).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Discord Cam Overlay');
  tray.on('double-click', showWindow);
  updateTrayMenu(currentState());
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function updateTrayMenu(state) {
  if (!tray || tray.isDestroyed()) return;
  const menu = Menu.buildFromTemplate([
    { label: 'Åbn Discord Cam Overlay', click: showWindow },
    { type: 'separator' },
    {
      label: state.capturing ? 'Pause capture' : 'Start capture',
      click: () => bridge.updateSettings({ capturing: !state.capturing })
    },
    {
      label: state.panic ? 'Ophæv PANIK (vis igen)' : 'PANIK: Skjul alle',
      enabled: Boolean(state.serverOnline),
      click: () => bridge.togglePanic()
    },
    {
      label: 'Åbn Kontrolpanel i browser',
      enabled: Boolean(state.serverOnline),
      click: () => shell.openExternal(`${state.serverUrl}/panel.html`)
    },
    { type: 'separator' },
    {
      label: 'Afslut helt',
      click: () => {
        allowClose = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

// --- OBS & Stream Deck hjælpere ---------------------------------------------

function buildObsScenesJson(httpUrl) {
  const template = fs.readFileSync(paths.obsFile, 'utf8');
  return template.replace(/http:\/\/127\.0\.0\.1:3030/g, httpUrl);
}

function installObsScenes() {
  if (!fs.existsSync(paths.obsFile)) {
    return { ok: false, message: 'OBS-scenefilen blev ikke fundet i installationen.' };
  }
  const appData = process.env.APPDATA || app.getPath('appData');
  const obsScenesDir = path.join(appData, 'obs-studio', 'basic', 'scenes');
  const content = buildObsScenesJson(runner.address.httpUrl);

  try {
    fs.mkdirSync(obsScenesDir, { recursive: true });
    const dest = path.join(obsScenesDir, 'Discord_Web_Overlay.json');
    if (fs.existsSync(dest)) {
      fs.copyFileSync(dest, `${dest}.bak`);
    }
    fs.writeFileSync(dest, content, 'utf8');
    return {
      ok: true,
      message:
        'OBS-scenerne er installeret (Discord Web Overlay). Genstart OBS, og vælg "Discord Web Overlay" under Scene Collection.'
    };
  } catch (err) {
    return { ok: false, message: `Kunne ikke skrive til OBS-mappen: ${err.message}` };
  }
}

async function openStreamDeckItem(item) {
  const map = {
    plugin: 'dk.azuria.discordcam.streamDeckPlugin',
    xl: 'Discord Cam - Stream Deck XL.streamDeckProfile',
    plus: 'Discord Cam - Stream Deck Plus.streamDeckProfile'
  };
  if (item === 'folder') {
    await shell.openPath(paths.streamDeckDir);
    return { ok: true, message: 'Åbnede Stream Deck-mappen.' };
  }
  const file = map[item] && path.join(paths.streamDeckDir, map[item]);
  if (!file || !fs.existsSync(file)) {
    return { ok: false, message: 'Stream Deck-filen blev ikke fundet.' };
  }
  const err = await shell.openPath(file);
  if (err) {
    return {
      ok: false,
      message: `Kunne ikke åbne filen (er Elgato Stream Deck installeret?): ${err}`
    };
  }
  return { ok: true, message: 'Åbnede i Elgato Stream Deck – bekræft installationen dér.' };
}

// --- IPC --------------------------------------------------------------------

function registerIpc() {
  ipcMain.on('discord:get-scripts', (event) => {
    try {
      const rtcSender = fs.readFileSync(path.join(paths.extensionDir, 'rtc-sender.js'), 'utf8');
      const content = fs.readFileSync(path.join(paths.extensionDir, 'content.js'), 'utf8');
      event.returnValue = { rtcSender, content };
    } catch {
      event.returnValue = null;
    }
  });

  ipcMain.handle('discord:storage-get', () => bridge.getCaptureStorage());
  ipcMain.on('discord:port-connect', (event) => bridge.handleDiscordConnect(event.sender));
  ipcMain.on('discord:port-disconnect', () => bridge.handleDiscordDisconnect());
  ipcMain.on('discord:port-message', (_event, msg) => bridge.handleDiscordMessage(msg));

  ipcMain.handle('shell:get-state', () => currentState());
  ipcMain.handle('shell:set-tab', (_event, tab) => setTab(tab));
  ipcMain.handle('shell:update-settings', (_event, patch) => bridge.updateSettings(patch));
  ipcMain.handle('shell:toggle-panic', () => bridge.togglePanic());
  ipcMain.handle('shell:approve-all', () => bridge.approveAll());
  ipcMain.handle('shell:reload-discord', () => {
    const wc = liveWebContents(discordView);
    if (!wc) return;
    if (isRememberedDiscordUrl(wc.getURL())) wc.reload();
    else wc.loadURL(DISCORD_URL);
  });

  ipcMain.handle('shell:set-start-on-login', (_event, enabled) => {
    if (!app.isPackaged) {
      return {
        ok: false,
        message: 'Autostart med Windows virker først i den installerede .exe-udgave.'
      };
    }
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    broadcastState();
    return { ok: true, message: enabled ? 'Starter nu automatisk med Windows.' : 'Autostart slået fra.' };
  });

  ipcMain.handle('shell:restart-server', async () => {
    const ok = await runner.restart();
    if (ok) {
      bridge.setServerAddress(runner.address);
      loadPanelView();
      return { ok: true, message: `Serveren blev genstartet på ${runner.address.httpUrl}.` };
    }
    return { ok: false, message: runner.error || 'Serveren kunne ikke genstartes.' };
  });

  ipcMain.handle('shell:install-obs-scenes', () => installObsScenes());
  ipcMain.handle('shell:reveal-obs-file', () => {
    if (fs.existsSync(paths.obsFile)) shell.showItemInFolder(paths.obsFile);
  });
  ipcMain.handle('shell:open-streamdeck-item', (_event, item) => openStreamDeckItem(item));

  ipcMain.handle('shell:open-path', async (_event, target) => {
    if (target === 'config') await shell.openPath(paths.configFile);
    else if (target === 'logs') await shell.openPath(paths.logDir);
  });

  ipcMain.handle('shell:open-external', (_event, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  ipcMain.handle('shell:copy-text', (_event, value) => {
    if (typeof value === 'string') clipboard.writeText(value);
  });
}

// --- Livscyklus -------------------------------------------------------------

app.on('second-instance', showWindow);

app.whenReady().then(async () => {
  paths = resolvePaths(app.isPackaged, app.getPath('userData'));
  fs.mkdirSync(app.getPath('userData'), { recursive: true });

  bridge = new DiscordBridge({
    settingsFile: paths.desktopSettingsFile,
    appVersion: app.getVersion(),
    onStateChange: broadcastState
  });

  runner = new ServerRunner(paths, {
    onStatus({ ready, error, address }) {
      bridge.setServerError(error || '');
      if (ready) {
        bridge.setServerAddress(address);
        loadPanelView();
      }
      broadcastState();
    }
  });

  registerIpc();
  createWindow();
  createTray();

  const ok = await runner.start();
  if (!ok && mainWindow) {
    setTab('setup');
    dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Overlay-serveren kunne ikke starte',
      message: runner.error || 'Kontrollér om port 3030 allerede er i brug.'
    });
  }
});

app.on('window-all-closed', () => {
  if (!bridge?.settings.minimizeToTray || allowClose) {
    app.quit();
  }
});

app.on('before-quit', async (event) => {
  if (cleanedUp) return;
  event.preventDefault();
  allowClose = true;
  cleanedUp = true;
  clearTimeout(flushTimer);
  await flushDiscordSession();
  if (tray && !tray.isDestroyed()) tray.destroy();
  tray = null;
  if (bridge) bridge.dispose();
  if (runner) await runner.stop();
  app.quit();
});
