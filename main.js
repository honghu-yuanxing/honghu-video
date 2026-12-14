const { app, BrowserWindow, ipcMain, dialog, shell, screen } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const MpvController = require('./mpv-controller');

// 视频由 mpv 原生窗口渲染，Electron 层不需要 GPU；
// 关闭硬件加速并使用 no-sandbox，避免部分无 GPU 环境下
// GPU 进程崩溃（FATAL: GPU process isn't usable. Goodbye）
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();

const VIDEO_EXT = ['mp4', 'mkv', 'avi', 'mov', 'flv', 'wmv', 'webm', 'm4v', 'ts', 'm2ts', 'rmvb', 'rm', 'mpg', 'mpeg', '3gp', 'vob', 'dat', 'asf'];

// 简易文件日志：打包后没有控制台，出问题时可直接看 %TEMP%\honghu-debug.log
const LOGF = path.join(require('os').tmpdir(), 'honghu-debug.log');
function dbg(...a) {
  try { fs.appendFileSync(LOGF, `${new Date().toISOString()} ${a.map(x => (x && x.stack) || String(x)).join(' ')}\n`); } catch {}
}

let win = null;
let pendingFile = null;
let mpv = null;
let containerHelper = null;   // 常驻 win-helper 进程，持有视频容器子窗口

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1280, width - 120),
    height: Math.min(800, height - 120),
    minWidth: 760,
    minHeight: 520,
    frame: false,
    backgroundColor: '#0e1015',
    icon: path.join(__dirname, 'app-icon-v4.ico'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
      allowRunningInsecureContent: true
    }
  });

  win.webContents.on('console-message', (_e, level, message) => {
    console.log('[RENDERER]', message);
  });

  win.loadFile(path.join(__dirname, 'index.html'));

  win.once('ready-to-show', () => {
    dbg('window ready-to-show');
    win.show();
    startMpv();
  });

  win.on('resize', () => { if (mpv && mpv.ready) setTimeout(syncGeometry, 60); });
  win.on('maximize', () => { win.webContents.send('window-state', 'maximized'); setTimeout(syncGeometry, 120); });
  win.on('unmaximize', () => { win.webContents.send('window-state', 'normal'); setTimeout(syncGeometry, 120); });
  win.on('enter-full-screen', () => { win.webContents.send('window-state', 'fullscreen'); setTimeout(syncGeometry, 200); });
  win.on('leave-full-screen', () => { win.webContents.send('window-state', 'normal'); setTimeout(syncGeometry, 200); });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

// 标题栏40 + 控制栏84（CSS像素）；播放列表显示时占260宽
const TITLE_H = 40, CTRL_H = 84, PLAYLIST_W = 260;
let lastPlaylistVisible = false;

// 计算视频区几何，通过常驻 helper 的 stdin 让容器窗口 MoveWindow
// mpv 用 --wid 嵌入该容器，无论如何重置都只能填满容器（视频区）
function setContainerVisible(v) {
  if (!containerHelper) return;
  try { containerHelper.stdin.write((v ? 'show' : 'hide') + '\n'); } catch {}
}

function syncGeometry(playlistVisible) {
  if (!win || !containerHelper) return;
  if (typeof playlistVisible === 'boolean') lastPlaylistVisible = playlistVisible;
  const [cw, ch] = win.getContentSize();
  const dpr = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1;
  // 全屏：标题栏隐藏(y=0)，控制栏是浮层——隐藏时铺满整屏，显示时让出底部 84px
  const fs = win.isFullScreen();
  const topH = fs ? 0 : TITLE_H;
  const bottomH = fs ? (ctrlBarVisible ? CTRL_H : 0) : CTRL_H;
  const w = Math.max(64, Math.round((cw - (lastPlaylistVisible ? PLAYLIST_W : 0)) * dpr));
  const h = Math.max(64, Math.round((ch - topH - bottomH) * dpr));
  const x = 0, y = Math.round(topH * dpr);
  try { containerHelper.stdin.write(`${x} ${y} ${w} ${h}\n`); } catch {}
}

function startMpv() {
  if (mpv) return;
  dbg('startMpv: enter, dirname=', __dirname);
  const hbuf = win.getNativeWindowHandle();
  const parentHwnd = process.platform === 'win32'
    ? (hbuf.length >= 8 ? hbuf.readBigUInt64LE(0).toString() : String(hbuf.readUInt32LE(0)))
    : String(hbuf);

  const [cw, ch] = win.getContentSize();
  const dpr = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1;
  const gx = 0, gy = Math.round(TITLE_H * dpr);
  const gw = Math.max(64, Math.round(cw * dpr));
  const gh = Math.max(64, Math.round((ch - TITLE_H - CTRL_H) * dpr));

  // 1) 先创建容器窗口，拿到它的 HWND
  // 打包后优先用 win-helper.exe（对方电脑不需要装 Python）；开发时回退到 .py
  const helperExe = path.join(__dirname, 'win-helper.exe');
  const helperPy = path.join(__dirname, 'win-helper.py');
  const useExe = fs.existsSync(helperExe);
  const helperCmd = useExe ? helperExe : 'python';
  const helperArgs = useExe ? [] : [helperPy];
  dbg('startMpv: useExe=', useExe, 'cmd=', helperCmd, 'existsPy=', fs.existsSync(helperPy));
  containerHelper = spawn(helperCmd, helperArgs.concat(['serve', parentHwnd,
    String(gx), String(gy), String(gw), String(gh)]), { windowsHide: true });
  dbg('startMpv: spawned pid=', containerHelper.pid);
  containerHelper.on('error', (e) => dbg('helper spawn error:', e));
  containerHelper.stdout.on('close', () => dbg('helper stdout closed, exitCode=', containerHelper && containerHelper.exitCode));
  containerHelper.stderr.on('data', d => console.log('[HELPER]', d.toString().trim()));
  containerHelper.on('exit', () => { containerHelper = null; });

  let started = false;
  containerHelper.stdout.on('data', (d) => {
    if (started) return;
    const m = d.toString().match(/HWND=(\d+)/);
    if (!m) return;
    started = true;
    const containerHwnd = parseInt(m[1], 10);
    console.log('[HELPER] container hwnd', containerHwnd);

    // 2) mpv 嵌入容器（不是整个 Electron 窗口）
    mpv = new MpvController();
    mpv.onEvent = (msg) => {
      if (!win || win.isDestroyed()) return;
      if (msg.event === 'file-loaded') {
        setTimeout(() => { if (win && !win.isDestroyed()) syncGeometry(); }, 250);
      }
      try { win.webContents.send('mpv-event', msg); } catch {}
    };
    mpv.start(containerHwnd);

    // 3) 连接后加载启动文件并订阅属性
    const init = async () => {
      if (!mpv.ready) return setTimeout(init, 300);
      if (pendingFile) {
        console.log('[MPV] auto-load startup file:', pendingFile);
        const f = pendingFile;
        pendingFile = null;
        await mpv.command(['loadfile', f, 'replace']);
        setContainerVisible(true);
        if (win) win.webContents.send('file-loaded', f);
      }
      ['time-pos', 'duration', 'pause', 'volume', 'speed'].forEach((p, idx) => {
        mpv.command(['observe_property', 100 + idx, p]);
      });
    };
    init();
    setTimeout(syncGeometry, 500);
  });
}

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('com.honghu.video');
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

function quitHelper() {
  if (containerHelper) {
    try { containerHelper.stdin.write('quit\n'); } catch {}
    try { containerHelper.kill(); } catch {}
    containerHelper = null;
  }
}
app.on('window-all-closed', () => {
  if (mpv) mpv.destroy();
  quitHelper();
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', () => { if (mpv) mpv.destroy(); quitHelper(); });

// 单实例
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const file = argv.slice(1).find((a) => VIDEO_EXT.includes(path.extname(a).slice(1).toLowerCase()));
    if (file) {
      if (win) win.webContents.send('open-file', file);
      else pendingFile = file;
    }
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}
const startFile = process.argv.slice(1).find((a) => VIDEO_EXT.includes(path.extname(a).slice(1).toLowerCase()));
if (startFile) pendingFile = startFile;

/* ---------- IPC ---------- */
ipcMain.handle('app-version', () => app.getVersion());

ipcMain.handle('open-file-dialog', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: '打开视频',
    filters: [{ name: '视频文件', extensions: VIDEO_EXT }, { name: '所有文件', extensions: ['*'] }],
    properties: ['openFile', 'multiSelections']
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle('save-image', async (_e, dataUrl, defaultName) => {
  const res = await dialog.showSaveDialog(win, {
    title: '保存截图',
    defaultPath: defaultName || '截图.png',
    filters: [{ name: 'PNG 图片', extensions: ['png'] }]
  });
  if (res.canceled) return false;
  fs.writeFileSync(res.filePath, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return true;
});

ipcMain.handle('save-mpv-screenshot', async () => {
  if (!mpv || !mpv.ready) return false;
  const res = await dialog.showSaveDialog(win, {
    title: '保存截图',
    defaultPath: '截图.png',
    filters: [{ name: 'PNG 图片', extensions: ['png'] }]
  });
  if (res.canceled) return false;
  await mpv.command(['screenshot-to-file', res.filePath, 'video']);
  return true;
});

// 打开当前视频所在文件夹，并选中该文件
ipcMain.on('open-folder', (_e, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return;
  shell.showItemInFolder(filePath);
});

// 渲染层通知播放列表显隐，用于重算视频区几何
ipcMain.on('playlist-visibility', (_e, visible) => syncGeometry(!!visible));

// 渲染层通知是否有视频：有则显示容器，无则隐藏以露出空状态提示
ipcMain.on('video-visibility', (_e, visible) => { dbg('ipc video-visibility', visible); setContainerVisible(!!visible); });

// 全屏时控制栏显隐：控制栏浮在 mpv 原生子窗口之上不可能，所以控制栏出现时
// 让容器让出底部高度，隐藏时容器铺满整屏（真沉浸）
let ctrlBarVisible = false;
ipcMain.on('controls-visibility', (_e, visible) => {
  ctrlBarVisible = !!visible;
  dbg('ipc controls-visibility', ctrlBarVisible);
  syncGeometry();
});

// 通用 mpv 命令转发
ipcMain.handle('mpv-command', async (_e, cmd) => {
  if (!mpv || !mpv.ready) return { error: 'mpv not ready' };
  return await mpv.command(cmd);
});

// 批量加载：第一个 replace，后续 append
ipcMain.handle('mpv-load', async (_e, files) => {
  if (!mpv || !mpv.ready) return { error: 'mpv not ready' };
  for (let i = 0; i < files.length; i++) {
    await mpv.command(['loadfile', files[i], i === 0 ? 'replace' : 'append']);
  }
  // 加载后重新订阅关键属性，触发初始 property-change 事件
  ['time-pos', 'duration', 'pause', 'volume', 'speed'].forEach((p, idx) => {
    mpv.command(['observe_property', 200 + idx, p]);
  });
  return { ok: true };
});

ipcMain.handle('mpv-state', async () => {
  if (!mpv || !mpv.ready) return null;
  const out = {};
  for (const p of ['time-pos', 'duration', 'pause', 'volume', 'speed', 'path']) {
    const r = await mpv.get(p);
    out[p] = r && r.data;
  }
  return out;
});

ipcMain.on('window-action', (_e, action) => {
  if (!win) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen());
  else if (action === 'close') win.close();
});
ipcMain.on('open-external', (_e, url) => shell.openExternal(url));
