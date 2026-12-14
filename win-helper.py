# -*- coding: utf-8 -*-
# 视频容器辅助进程（常驻）。
# 在 Electron 客户区内创建一个 WS_CHILD 容器窗口，mpv 用 --wid 嵌入该容器，
# 因此 mpv 无论怎么重置，最多只能填满容器（视频区），不会盖住标题栏/控制栏。
#
# 用法: python win-helper.py serve <parentHwnd> <x> <y> <w> <h>
#   stdout 输出: HWND=<容器句柄>
#   stdin  命令: "x y w h" 重新定位容器；"quit" 退出
import sys, threading, ctypes
from ctypes import wintypes

u = ctypes.windll.user32
k = ctypes.windll.kernel32

WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT,
                             wintypes.WPARAM, wintypes.LPARAM)

WS_POPUP        = 0x80000000
WS_CHILD        = 0x40000000
WS_VISIBLE      = 0x10000000
WS_CLIPSIBLINGS = 0x04000000
WS_CLIPCHILDREN = 0x02000000
GWL_STYLE       = -16
CS_HREDRAW      = 0x0002
CS_VREDRAW      = 0x0001
COLOR_WINDOW    = 5
IDC_ARROW       = 32512
WM_APP_MOVE     = 0x8001
WM_APP_QUIT     = 0x8002
WM_APP_SHOW     = 0x8003
WM_APP_HIDE     = 0x8004
CLASS_NAME      = "HHVidContainer"

class WNDCLASS(ctypes.Structure):
    _fields_ = [
        ("style", wintypes.UINT),
        ("lpfnWndProc", WNDPROC),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", wintypes.HINSTANCE),
    ("hIcon", wintypes.HICON),
    ("hCursor", ctypes.c_void_p),
        ("hbrBackground", wintypes.HBRUSH),
        ("lpszMenuName", wintypes.LPCWSTR),
        ("lpszClassName", wintypes.LPCWSTR),
    ]

class MSG(ctypes.Structure):
    _fields_ = [
        ("hwnd", wintypes.HWND),
        ("message", wintypes.UINT),
        ("wParam", wintypes.WPARAM),
        ("lParam", wintypes.LPARAM),
        ("time", wintypes.DWORD),
        ("pt", wintypes.POINT),
    ]

# 显式声明原型，避免 64 位 HWND 被 ctypes 默认 c_int 截断
u.CreateWindowExW.restype = wintypes.HWND
u.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR,
                              wintypes.DWORD, ctypes.c_int, ctypes.c_int,
                              ctypes.c_int, ctypes.c_int, wintypes.HWND,
                              wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID]
u.LoadCursorW.restype = ctypes.c_void_p
k.GetModuleHandleW.restype = wintypes.HINSTANCE
u.RegisterClassW.argtypes = [ctypes.POINTER(WNDCLASS)]
u.RegisterClassW.restype = wintypes.ATOM
u.SetParent.restype = wintypes.HWND
u.SetParent.argtypes = [wintypes.HWND, wintypes.HWND]
u.GetWindowLongW.restype = ctypes.c_long
u.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
u.SetWindowLongW.restype = ctypes.c_long
u.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]
u.MoveWindow.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_int,
                         ctypes.c_int, ctypes.c_int, wintypes.BOOL]
u.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
u.DefWindowProcW.restype = ctypes.c_ssize_t
u.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]

def pack(a, b):
    return ((a & 0xffff) << 16) | (b & 0xffff)

def unpack(v):
    return ((v >> 16) & 0xffff), (v & 0xffff)

_g_hwnd = None

def wndproc(hwnd, msg, wparam, lparam):
    if msg == WM_APP_MOVE:
        x, y = unpack(wparam)
        w, h = unpack(lparam)
        u.MoveWindow(hwnd, x, y, w, h, True)
        return 0
    if msg == WM_APP_SHOW:
        u.ShowWindow(hwnd, 5)  # SW_SHOW
        return 0
    if msg == WM_APP_HIDE:
        u.ShowWindow(hwnd, 0)  # SW_HIDE
        return 0
    if msg == WM_APP_QUIT:
        u.DestroyWindow(hwnd)
        return 0
    if msg == 0x0002:  # WM_DESTROY
        u.PostQuitMessage(0)
        return 0
    return u.DefWindowProcW(hwnd, msg, wparam, lparam)

def stdin_reader(hwnd):
    for line in sys.stdin:
        parts = line.strip().split()
        if not parts:
            continue
        if parts[0] == "quit":
            u.PostMessageW(hwnd, WM_APP_QUIT, 0, 0)
            break
        if parts[0] == "show":
            u.PostMessageW(hwnd, WM_APP_SHOW, 0, 0)
            continue
        if parts[0] == "hide":
            u.PostMessageW(hwnd, WM_APP_HIDE, 0, 0)
            continue
        if len(parts) >= 4:
            try:
                x, y, w, h = (int(float(v)) for v in parts[:4])
                u.PostMessageW(hwnd, WM_APP_MOVE, pack(x, y), pack(w, h))
            except ValueError:
                pass

def serve(parent_hwnd, x, y, w, h):
    hinst = k.GetModuleHandleW(None)
    wc = WNDCLASS()
    wc.style = CS_HREDRAW | CS_VREDRAW
    wc.lpfnWndProc = WNDPROC(wndproc)
    wc.cbClsExtra = 0
    wc.cbWndExtra = 0
    wc.hInstance = hinst
    wc.hIcon = None
    wc.hCursor = u.LoadCursorW(None, IDC_ARROW)
    wc.hbrBackground = ctypes.c_void_p(COLOR_WINDOW + 1)
    wc.lpszMenuName = None
    wc.lpszClassName = CLASS_NAME
    u.RegisterClassW(ctypes.byref(wc))

    hwnd = u.CreateWindowExW(0, CLASS_NAME, "", WS_POPUP | WS_CLIPSIBLINGS | WS_CLIPCHILDREN,
                             0, 0, 0, 0, None, None, hinst, None)
    if not hwnd:
        print("ERR create window", file=sys.stderr, flush=True)
        return 1

    # 跨进程挂到 Electron 窗口下（mpv 的 --wid 也是这么做）
    u.SetParent(hwnd, wintypes.HWND(parent_hwnd))
    # 初始为 WS_CHILD 但不带 WS_VISIBLE：无视频时隐藏，露出 HTML 空状态提示
    style = (u.GetWindowLongW(hwnd, GWL_STYLE) & ~WS_POPUP) | WS_CHILD
    u.SetWindowLongW(hwnd, GWL_STYLE, style)
    u.MoveWindow(hwnd, x, y, w, h, True)

    print("HWND=%d" % hwnd, flush=True)
    threading.Thread(target=stdin_reader, args=(hwnd,), daemon=True).start()

    msg = MSG()
    while True:
        r = u.GetMessageW(ctypes.byref(msg), None, 0, 0)
        if r <= 0:
            break
        u.TranslateMessage(ctypes.byref(msg))
        u.DispatchMessageW(ctypes.byref(msg))
    return 0

if __name__ == "__main__":
    if len(sys.argv) >= 7 and sys.argv[1] == "serve":
        sys.exit(serve(int(sys.argv[2]),
                       int(float(sys.argv[3])), int(float(sys.argv[4])),
                       int(float(sys.argv[5])), int(float(sys.argv[6]))))
    print("usage: win-helper.py serve <parentHwnd> <x> <y> <w> <h>", file=sys.stderr)
    sys.exit(2)
