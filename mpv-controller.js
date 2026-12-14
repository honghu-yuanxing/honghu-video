// mpv 进程控制器：启动 mpv、通过 JSON IPC 通信
const { spawn } = require('child_process');
const path = require('path');
const net = require('net');
const fs = require('fs');
const crypto = require('crypto');

const MPV_EXE = path.join(__dirname, 'vendor', 'mpv', 'mpv.exe');

class MpvController {
  constructor() {
    this.proc = null;
    this.socket = null;
    this.ipcPath = null;
    this.requestId = 0;
    this.pending = new Map();
    this.buf = '';
    this.onEvent = null;
    this.ready = false;
  }

  // 启动 mpv。wid = Electron 原生窗口句柄(Buffer)，用于嵌入视频
  // geometry = 'WxH+X+Y'，嵌入时把视频限制在视频区（相对父窗口客户区）
  start(wid, geometry) {
    if (this.proc) return;
    const id = crypto.randomBytes(6).toString('hex');
    // Windows 用 named pipe；Unix 用 socket 文件
    this.ipcPath = process.platform === 'win32'
      ? '\\\\.\\pipe\\hhv-mpv-' + id
      : path.join(require('os').tmpdir(), `hhv-mpv-${id}.sock`);

    const args = [
      '--idle=yes',
      '--force-window=yes',
      '--keep-open=yes',
      '--input-ipc-server=' + this.ipcPath,
      '--no-config',
      '--msg-level=all=error',
      '--osc=no',              // 关闭 mpv 自带控制栏，用我们的界面
      '--border=no',
      '--no-terminal'
    ];
    if (wid) {
      const hwnd = Buffer.isBuffer(wid) ? wid.readUInt32LE(0) : wid;
      args.push('--wid=' + hwnd);
      if (geometry) args.push('--geometry=' + geometry);
    }

    console.log('[MPV] spawn:', MPV_EXE, args.join(' '));
    this.proc = spawn(MPV_EXE, args, { windowsHide: true });
    this.proc.stdout.on('data', d => console.log('[MPV out]', d.toString().trim()));
    this.proc.stderr.on('data', d => console.log('[MPV err]', d.toString().trim()));
    this.proc.on('exit', (code) => {
      console.log('[MPV] exit', code);
      this.ready = false;
      this.proc = null;
      this.socket = null;
      this.cleanup();
    });

    this.connectIPC();
  }

  connectIPC() {
    const tryConnect = (attempt) => {
      if (attempt > 60 || !this.ipcPath) return;
      const sock = net.createConnection(this.ipcPath);
      sock.on('connect', () => {
        this.socket = sock;
        this.ready = true;
        console.log('[MPV] IPC connected');
      });
      sock.on('data', (chunk) => this.onData(chunk));
      sock.on('error', () => {
        sock.destroy();
        setTimeout(() => tryConnect(attempt + 1), 100);
      });
    };
    setTimeout(() => tryConnect(1), 200);
  }

  onData(chunk) {
    this.buf += chunk.toString();
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.request_id != null && this.pending.has(msg.request_id)) {
        const { resolve } = this.pending.get(msg.request_id);
        this.pending.delete(msg.request_id);
        resolve(msg);
      } else if (msg.event && this.onEvent) {
        this.onEvent(msg);
      }
    }
  }

  // 发送命令，返回 Promise
  command(cmd) {
    return new Promise((resolve) => {
      if (!this.socket || !this.ready) return resolve({ error: 'not ready' });
      const id = ++this.requestId;
      this.pending.set(id, { resolve });
      const payload = JSON.stringify({ command: cmd, request_id: id }) + '\n';
      this.socket.write(payload, () => {});
      // 超时保护
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          resolve({ error: 'timeout' });
        }
      }, 5000);
    });
  }

  // 查询属性
  get(prop) { return this.command(['get_property', prop]); }

  // 打开文件或 URL
  loadFile(file, append = false) {
    return this.command(['loadfile', file, append ? 'append' : 'replace']);
  }

  // 常用控制
  togglePause() { return this.command(['cycle', 'pause']); }
  setPause(v) { return this.command(['set_property', 'pause', v]); }
  seek(seconds, absolute = true) {
    return this.command(['seek', seconds, absolute ? 'absolute' : 'relative', 'exact']);
  }
  setVolume(v) { return this.command(['set_property', 'volume', v]); }
  setMute(v) { return this.command(['set_property', 'mute', v]); }
  setSpeed(v) { return this.command(['set_property', 'speed', v]); }
  fullscreen() { return this.command(['cycle', 'fullscreen']); }
  screenshot() { return this.command(['screenshot', 'subtitles']); }
  stop() { return this.command(['stop']); }
  quit() { return this.command(['quit']); }

  cleanup() {
    if (this.ipcPath) {
      try { fs.unlinkSync(this.ipcPath); } catch {}
      this.ipcPath = null;
    }
  }

  destroy() {
    this.ready = false;
    this.onEvent = null;
    try { if (this.socket) this.socket.destroy(); } catch {}
    try { if (this.proc) this.proc.kill(); } catch {}
    this.socket = null;
    this.proc = null;
    this.cleanup();
  }
}

module.exports = MpvController;
