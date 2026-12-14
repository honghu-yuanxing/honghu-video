const api2 = window.bridge;
const $ = (id) => document.getElementById(id);

const stage = $('stage');
const seek = $('seek');
const volume = $('volume');

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const EXTS = /\.(mp4|mkv|avi|mov|flv|wmv|webm|m4v|ts|m2ts|rmvb|rm|mpg|mpeg|3gp|vob|dat|asf)$/i;

let playlist = [];
let current = -1;
let seeking = false;
let toastTimer = null;

// mpv 状态镜像
const state = {
  time: 0, duration: 0, pause: true, volume: 0.8, speed: 1, muted: false, path: ''
};

const settings = loadJSON('hhv:settings', { volume: 0.8, speed: 1 });

/* ---------- 工具 ---------- */
function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}
function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
               : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 1800);
}
function nameOf(p) { return p.split(/[\\/]/).pop(); }
function cmd(c) { return api2.mpvCommand(c); }

/* ---------- 播放列表 ---------- */
function renderList() {
  $('plItems').innerHTML = '';
  playlist.forEach((item, i) => {
    const li = document.createElement('li');
    if (i === current) li.classList.add('active');
    li.innerHTML = `<span class="idx">${String(i + 1).padStart(2, '0')}</span>
      <span class="name" title="${item.path.replace(/"/g, '&quot;')}">${item.name}</span>
      <span class="del" title="移除">×</span>`;
    li.onclick = () => playAt(i);
    li.querySelector('.del').onclick = (e) => {
      e.stopPropagation();
      playlist.splice(i, 1);
      if (i < current) current--;
      else if (i === current) { current = -1; resetUI(); }
      renderList();
    };
    $('plItems').appendChild(li);
  });
  $('plCount').textContent = playlist.length;
  const active = $('plItems').querySelector('.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function resetUI() {
  api2.videoVisibility(false);
  stage.classList.remove('has-video');
  $('emptyState').classList.remove('hidden');
  $('titleFile').textContent = '未打开视频';
  document.title = '鸿鹄视频';
  $('durTime').textContent = '00:00';
  $('curTime').textContent = '00:00';
  seek.value = 0;
}

async function addFiles(paths, autoplay = true) {
  const valid = paths.filter(p => EXTS.test(p));
  if (!valid.length) { toast('未找到支持的视频格式'); return; }
  const startAt = playlist.length;
  valid.forEach(p => playlist.push({ path: p, name: nameOf(p) }));
  renderList();
  if (autoplay) await playAt(startAt);
  else toast(`已添加 ${valid.length} 个文件`);
}

async function playAt(i) {
  if (i < 0 || i >= playlist.length) return;
  current = i;
  const item = playlist[i];
  api2.videoVisibility(true);
  stage.classList.add('has-video');
  $('emptyState').classList.add('hidden');
  $('titleFile').textContent = item.name;
  document.title = item.name + ' - 鸿鹄视频';
  renderList();
  // 恢复上次位置
  const saved = parseFloat(localStorage.getItem('hhv:pos:' + item.path) || '0');
  await api2.mpvLoad([item.path]);
  // 主动拉取一次状态，避免事件竞态
  setTimeout(async () => {
    const s = await api2.mpvState();
    if (s) {
      if (s.duration) { state.duration = s.duration; $('durTime').textContent = fmtTime(s.duration); }
      if (typeof s['time-pos'] === 'number') state.time = s['time-pos'];
      if (typeof s.pause === 'boolean') state.pause = s.pause;
    }
  }, 800);
  if (saved > 5) {
    await cmd(['seek', saved, 'absolute']);
    toast('已恢复到上次播放位置');
  }
  await cmd(['set_property', 'volume', Math.round(settings.volume * 100)]);
  await cmd(['set_property', 'speed', settings.speed || 1]);
}

/* ---------- 播放控制 ---------- */
async function togglePlay() {
  if (current < 0) { openFiles(); return; }
  await cmd(['cycle', 'pause']);
}
async function step(n) {
  if (!playlist.length) return;
  await playAt((current + n + playlist.length) % playlist.length);
}
async function stop() {
  await cmd(['set_property', 'pause', true]);
  await cmd(['seek', 0, 'absolute']);
}
async function setVolume(v) {
  v = Math.max(0, Math.min(1, v));
  state.volume = v;
  volume.value = v;
  $('volLabel').textContent = Math.round(v * 100);
  settings.volume = v;
  localStorage.setItem('hhv:settings', JSON.stringify(settings));
  await cmd(['set_property', 'volume', Math.round(v * 100)]);
}
async function toggleMute() {
  state.muted = !state.muted;
  await cmd(['set_property', 'mute', state.muted]);
  $('btnMute').style.opacity = state.muted ? '0.4' : '1';
}
async function cycleSpeed() {
  let i = SPEEDS.indexOf(state.speed);
  if (i < 0) i = 2;
  state.speed = SPEEDS[(i + 1) % SPEEDS.length];
  $('speedLabel').textContent = state.speed.toFixed(2).replace(/0$/, '') + 'x';
  settings.speed = state.speed;
  localStorage.setItem('hhv:settings', JSON.stringify(settings));
  await cmd(['set_property', 'speed', state.speed]);
}
async function toggleFullscreen() {
  // 嵌入模式下由 Electron 控制整窗全屏，mpv 子窗口随之重排
  api2.win('fullscreen');
}
async function screenshot() {
  if (current < 0) { toast('请先打开视频'); return; }
  try {
    const ok = await api2.mpvScreenshot();
    if (ok) toast('截图已保存');
  } catch (e) { toast('截图失败：' + e.message); }
}
async function openFiles() {
  const paths = await api2.openFiles();
  if (paths && paths.length) await addFiles(paths, true);
}
function openCurrentFolder() {
  if (current < 0) { toast('请先打开视频'); return; }
  api2.openFolder(playlist[current].path);
  toast('已打开所在文件夹');
}
function togglePlaylist() {
  const pl = $('playlist');
  pl.classList.toggle('hidden');
  api2.playlistVisibility(!pl.classList.contains('hidden'));
}

/* ---------- 事件绑定 ---------- */
$('btnOpenBig').onclick = openFiles;
$('btnPlay').onclick = togglePlay;
$('btnPrev').onclick = () => step(-1);
$('btnNext').onclick = () => step(1);
$('btnStop').onclick = stop;
$('btnMute').onclick = toggleMute;
$('btnSpeed').onclick = cycleSpeed;
$('btnShot').onclick = screenshot;
$('btnFolder').onclick = openCurrentFolder;
$('btnFull').onclick = toggleFullscreen;
$('btnList').onclick = togglePlaylist;
$('btnClearList').onclick = () => {
  playlist = []; current = -1;
  cmd(['stop']);
  resetUI();
  renderList();
};

$('btnMin').onclick = () => api2.win('minimize');
$('btnMax').onclick = () => api2.win('maximize');
$('btnClose').onclick = () => api2.win('close');

volume.oninput = () => setVolume(parseFloat(volume.value));
seek.oninput = () => {
  seeking = true;
  if (state.duration) $('curTime').textContent = fmtTime((seek.value / 1000) * state.duration);
};
seek.onchange = async () => {
  if (state.duration) await cmd(['seek', (seek.value / 1000) * state.duration, 'absolute']);
  seeking = false;
};

stage.onclick = () => { if (current >= 0) togglePlay(); };

// 拖放
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('dropMask').classList.remove('hidden'); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  if (--dragDepth <= 0) { dragDepth = 0; $('dropMask').classList.add('hidden'); }
});
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0;
  $('dropMask').classList.add('hidden');
  const files = Array.from(e.dataTransfer.files);
  addFiles(files.map(f => api2.getPathForFile(f)), true);
});

// 快捷键
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  switch (e.key) {
    case ' ': e.preventDefault(); togglePlay(); break;
    case 'ArrowLeft': cmd(['seek', -5, 'relative']); break;
    case 'ArrowRight': cmd(['seek', 5, 'relative']); break;
    case 'ArrowUp': setVolume(state.volume + 0.05); break;
    case 'ArrowDown': setVolume(state.volume - 0.05); break;
    case 'PageUp': step(-1); break;
    case 'PageDown': step(1); break;
    case 'f': case 'F': toggleFullscreen(); break;
    case 'Escape': if (isFullscreen()) { e.preventDefault(); toggleFullscreen(); } break;
    case 'm': case 'M': toggleMute(); break;
    case 's': case 'S': stop(); break;
    case 'c': case 'C': screenshot(); break;
    case 'd': case 'D': openCurrentFolder(); break;
    case 'l': case 'L': togglePlaylist(); break;
    case 'o': case 'O': openFiles(); break;
  }
});

/* ---------- mpv 事件 ---------- */
api2.onMpvEvent((msg) => {
  if (msg.event !== 'property-change') return;
  const { name, data } = msg;
  if (name === 'time-pos') {
    state.time = data || 0;
    if (!seeking && state.duration) {
      seek.value = Math.round((state.time / state.duration) * 1000);
      $('curTime').textContent = fmtTime(state.time);
    }
    // 定期保存进度
    if (current >= 0 && Math.floor(state.time) % 10 === 0) {
      localStorage.setItem('hhv:pos:' + playlist[current].path, String(state.time));
    }
  } else if (name === 'duration') {
    state.duration = data || 0;
    $('durTime').textContent = fmtTime(state.duration);
  } else if (name === 'pause') {
    state.pause = !!data;
    $('btnPlay').innerHTML = state.pause
      ? '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8V4z"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
    if (!state.pause && current >= 0) {
      localStorage.setItem('hhv:pos:' + playlist[current].path, String(state.time));
    }
  } else if (name === 'volume') {
    if (typeof data === 'number') { state.volume = data / 100; }
  } else if (name === 'speed') {
    if (typeof data === 'number') {
      state.speed = data;
      $('speedLabel').textContent = data.toFixed(2).replace(/0$/, '') + 'x';
    }
  }
});

api2.onOpenFile((p) => addFiles([p], true));
api2.onFileLoaded((p) => {
  // 启动文件已由主进程加载，只需同步列表与 UI
  if (!playlist.some(x => x.path === p)) playlist.push({ path: p, name: nameOf(p) });
  current = playlist.findIndex(x => x.path === p);
  api2.videoVisibility(true);
  stage.classList.add('has-video');
  $('emptyState').classList.add('hidden');
  $('titleFile').textContent = nameOf(p);
  document.title = nameOf(p) + ' - 鸿鹄视频';
  renderList();
  setTimeout(pollState, 800);
});
/* ---------- 全屏控制栏自动隐藏 ---------- */
let ctrlIdleTimer = null;
const isFullscreen = () => document.body.classList.contains('fullscreen');

function showControls() {
  if (!isFullscreen()) return;
  if (document.body.classList.contains('show-controls')) return;
  document.body.classList.add('show-controls');
  api2.controlsVisibility(true);
}

function scheduleHideControls(delay = 2500) {
  clearTimeout(ctrlIdleTimer);
  ctrlIdleTimer = setTimeout(() => {
    if (!isFullscreen()) return;
    document.body.classList.remove('show-controls');
    api2.controlsVisibility(false);
  }, delay);
}

document.addEventListener('mousemove', () => {
  if (!isFullscreen()) return;
  showControls();
  scheduleHideControls();
});

// 鼠标停在控制栏上时保持显示（否则栏淡出后 mpv 重新铺满，控制栏会被原生窗口盖住点不到）
const ctrlEl = document.getElementById('controls');
ctrlEl.addEventListener('mouseenter', () => clearTimeout(ctrlIdleTimer));
ctrlEl.addEventListener('mouseleave', () => { if (isFullscreen()) scheduleHideControls(1200); });

api2.onWindowState((state_) => {
  document.body.classList.toggle('maximized', state_ === 'maximized');
  const fs = state_ === 'fullscreen';
  document.body.classList.toggle('fullscreen', fs);
  clearTimeout(ctrlIdleTimer);
  document.body.classList.remove('show-controls');
  api2.controlsVisibility(false);   // 进/出全屏都先让容器铺满，非全屏时主进程忽略此值
});

// 定时轮询 mpv 状态（主同步机制，property-change 事件作辅助）
async function pollState() {
  try {
    const s = await api2.mpvState();
    if (!s) return;
    if (typeof s.duration === 'number' && s.duration > 0) {
      state.duration = s.duration;
      $('durTime').textContent = fmtTime(s.duration);
    }
    if (typeof s['time-pos'] === 'number') {
      state.time = s['time-pos'];
      if (!seeking && state.duration) {
        seek.value = Math.round((state.time / state.duration) * 1000);
        $('curTime').textContent = fmtTime(state.time);
      }
    }
    if (typeof s.pause === 'boolean') {
      state.pause = s.pause;
      $('btnPlay').innerHTML = s.pause
        ? '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8V4z"/></svg>'
        : '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
    }
  } catch {}
}
setInterval(pollState, 400);

// 初始化
api2.ready();
api2.getVersion().then((v) => {
  const el = $('appVersion');
  if (el && v) el.textContent = 'v' + v;
}).catch(() => {});
volume.value = settings.volume ?? 0.8;
$('volLabel').textContent = Math.round((settings.volume ?? 0.8) * 100);
$('speedLabel').textContent = (settings.speed || 1).toFixed(2).replace(/0$/, '') + 'x';
setTimeout(pollState, 1500);
