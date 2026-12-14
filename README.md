# 鸿鹄视频

一个基于 Electron + mpv 的本地视频播放器。拖入即播，支持播放列表、倍速、截图、全屏和文件关联。

## 下载

到本仓库的 [Releases](../../releases) 页面下载安装包：

| 安装包 | 说明 |
| --- | --- |
| `鸿鹄视频-安装包-x.x.x.exe` | 双击即装，固定安装到 `%LOCALAPPDATA%\Programs\honghu-video` |
| `鸿鹄视频-自选目录版-x.x.x.exe` | 安装时可选择安装目录 |

两个版本功能完全相同，只是安装方式不同。安装过程自动创建桌面快捷方式，无需管理员权限，也不需要预装 Python 或解压软件。

> **首次运行提示**：程序未做数字签名，Windows 可能弹出蓝色提示「Windows 已保护你的电脑」。点击「更多信息」→「仍要运行」即可，只需操作一次。

## 功能

- 拖入视频文件即可播放，或点击「选择视频」打开
- 播放列表：批量打开多个文件，上一个 / 下一个切换
- 拖动进度条跳转，自由调节音量
- 倍速播放（0.5x ~ 2x）
- 视频截图（保存到视频同目录）
- 全屏播放，鼠标静止 2.5 秒自动隐藏控制栏，`Esc` 退出
- 记住每个视频的播放位置，下次打开自动续播
- 关联 18 种常见视频格式，双击视频文件直接用鸿鹄视频打开
- 打开视频所在文件夹

支持格式：`mp4` `mkv` `avi` `mov` `flv` `wmv` `webm` `m4v` `ts` `m2ts` `rmvb` `rm` `mpg` `mpeg` `3gp` `vob` `dat` `asf`

## 快捷键

| 按键 | 功能 | 按键 | 功能 |
| --- | --- | --- | --- |
| `空格` | 播放 / 暂停 | `F` | 全屏切换 |
| `←` / `→` | 后退 / 前进 5 秒 | `Esc` | 退出全屏 |
| `↑` / `↓` | 音量 + / - | `M` | 静音切换 |
| `PageUp` / `PageDown` | 上一个 / 下一个 | `S` | 停止 |
| `C` | 截图 | `D` | 打开所在文件夹 |
| `L` | 显示 / 隐藏播放列表 | `O` | 打开文件 |

## 从源码运行

需要 Node.js 18+。

```bash
npm install
npm run start
```

`npm run start` 需要本机预先装好 mpv 和 Python，用于开发调试。普通用户请直接使用 Releases 里的安装包。

## 从源码打包

完整构建依赖以下三项（均为开源组件，需自行准备）：

1. **Electron** / **electron-builder**：`npm install` 自动安装
2. **mpv**：把 `mpv.exe` 放到 `vendor/mpv/` 目录（约 120 MB，因超过 GitHub 单文件 100 MB 上限，未纳入本仓库）
3. **win-helper.exe**：由 `win-helper.py` 打包生成，需先安装 PyInstaller：
   ```bash
   pyinstaller --onefile --console --name win-helper win-helper.py
   ```

准备好后构建安装包：

```bash
npm run dist
```

产物在 `dist/` 目录。

## 项目结构

| 文件 | 作用 |
| --- | --- |
| `main.js` | Electron 主进程：窗口管理、与 mpv / helper 通信、文件关联 |
| `renderer.js` | 渲染进程：播放控制、播放列表、快捷键 |
| `preload.js` | 主进程与渲染进程之间的 IPC 桥接 |
| `mpv-controller.js` | 通过 JSON IPC 控制 mpv |
| `win-helper.py` | 创建原生子窗口容器，让 mpv 嵌入 Electron 窗口 |
| `index.html` / `style.css` | 界面与样式 |

## 开源许可

本项目的界面与控制逻辑代码可自由使用。

第三方组件各自的许可如下，请遵守对应条款：

- **mpv** — GPL v2+，详见 [mpv 官网](https://mpv.io/)
- **Electron** — MIT
- **electron-builder** — MIT
- **PyInstaller** — GPL v2+（带例外条款，允许打包商业程序）

若再分发包含 mpv 的安装包，请确保遵守 GPL 相关要求。

## 已知事项

- 未签名，首次运行会触发 SmartScreen 提示（见上文）
- Windows 10/11 对部分格式（如 `.mp4`、`.mkv`）的默认值有哈希保护，安装程序无法静默修改。若双击视频未用鸿鹄视频打开，请右键视频 → 打开方式 → 选择鸿鹄视频
- 仅提供 Windows x64 版本
