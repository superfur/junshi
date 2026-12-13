/**
 * 军师桌面端主进程（T11，Windows 见 T16）。
 * - 用 app:// 协议加载 Web 端的构建产物（开发时可用 JUNSHI_WEB_URL 指向 Vite 开发服务器）。
 * - 给模型请求补跨域头，让不支持跨域的服务商也能直连。
 * - 提供截取聊天窗口、填入输入框、加密保存密钥三项能力。永远不替用户发送。
 */
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  ClipboardItem,
  net,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { captureChat } from "./capture.ts";
import { preflightStatusLine, requestedHeadersOf, rewriteCorsHeaders, shouldRewrite } from "./cors.ts";
import { fillReply, type ClipboardLike, type FillTarget } from "./fill.ts";
import { runNative } from "./native.ts";
import { existsSync } from "node:fs";
import { helperFileName, usesLocalOcrModel } from "./platform.ts";
import { createSecretStore } from "./secrets.ts";

const APP_SCHEME = "app";
const APP_HOST = "junshi";
/** 选窗口小窗单独一个来源，和主界面互不相通。 */
const PICKER_HOST = "picker";
const DEV_URL = process.env.JUNSHI_WEB_URL?.trim() || "";
const APP_ORIGIN = DEV_URL ? new URL(DEV_URL).origin : `${APP_SCHEME}://${APP_HOST}`;
const ACCESSIBILITY_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";

/**
 * 打包后资源在 Resources 里；开发时在仓库里。
 * 不用 __dirname：打包工具会把它写死成构建机上的源码路径。getAppPath() 是 package.json 所在目录。
 */
const appRoot = app.getAppPath();
const distDir = join(appRoot, "dist");
const webDist = app.isPackaged ? join(process.resourcesPath, "web") : join(appRoot, "..", "web", "dist");
const helperName = helperFileName(process.platform);
const helperPath = app.isPackaged ? join(process.resourcesPath, helperName) : join(appRoot, "native", "build", helperName);

app.setName("军师");
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

let mainWindow: BrowserWindow | null = null;
let fillTarget: FillTarget | undefined;
let explainedAccessibility = false;

const secrets = createSecretStore(safeStorage, {
  read: async () => {
    try {
      return await readFile(secretsFile(), "utf8");
    } catch {
      return undefined;
    }
  },
  write: async (content) => {
    await mkdir(dirname(secretsFile()), { recursive: true });
    await writeFile(secretsFile(), content, { mode: 0o600 });
  },
  remove: async () => {
    await rm(secretsFile(), { force: true });
  },
});

function secretsFile(): string {
  return join(app.getPath("userData"), "secrets.json");
}

/** 只接受主窗口发来的调用。 */
function fromMain(event: IpcMainInvokeEvent): boolean {
  return mainWindow !== null && event.sender === mainWindow.webContents;
}

/** app:// 协议：主界面（开发时改用 Vite 服务器）和选窗口小窗各占一个主机名，各自只能读自己的目录。 */
function serveApp() {
  const pickerDir = join(distDir, "picker");
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    const base = url.host === APP_HOST && !DEV_URL ? webDist : url.host === PICKER_HOST ? pickerDir : undefined;
    if (!base) return new Response("Not found", { status: 404 });
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    const file = normalize(join(base, relative));
    // 防止 ../ 跳出构建目录。
    if (file !== base && !file.startsWith(base + sep)) return new Response("Forbidden", { status: 403 });
    const response = await net.fetch(pathToFileURL(file).toString()).catch(() => undefined);
    if (response?.ok) return response;
    if (base !== webDist) return new Response("Not found", { status: 404 });
    // 主界面用 hash 路由，其余找不到的路径一律回到首页。
    return net.fetch(pathToFileURL(join(webDist, "index.html")).toString());
  });
}

function rewriteCors() {
  const requested = new Map<number, string | undefined>();
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    if (shouldRewrite(details.url, APP_ORIGIN) && details.method === "OPTIONS") {
      requested.set(details.id, requestedHeadersOf(details.requestHeaders));
    }
    callback({ requestHeaders: details.requestHeaders });
  });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // 本应用只有自己的窗口，预检请求可能不带 webContents，因此只按地址判断。
    if (!shouldRewrite(details.url, APP_ORIGIN)) {
      callback({});
      return;
    }
    const requestedHeaders = requested.get(details.id);
    requested.delete(details.id);
    const statusLine = preflightStatusLine(details.method, details.statusCode);
    callback({
      responseHeaders: rewriteCorsHeaders(details.responseHeaders, { origin: APP_ORIGIN, requestedHeaders }),
      ...(statusLine ? { statusLine } : {}),
    });
  });
}

function lockDownPermissions() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    // 只放行复制（界面里的“复制”按钮）和选窗口小窗取画面。
    const fromPicker = webContents !== mainWindow?.webContents;
    callback(permission === "clipboard-sanitized-write" || (fromPicker && (permission === "media" || permission === "display-capture")));
  });
}

function createMainWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const width = 460;
  const height = Math.min(860, area.height - 40);
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 360,
    minHeight: 480,
    x: area.x + area.width - width - 16,
    y: area.y + 20,
    title: "军师",
    show: false,
    alwaysOnTop: true,
    // Windows 的菜单栏画在窗口里，会占掉悬浮窗顶部一行：默认收起，按 Alt 显示。macOS 上这一项不起作用。
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(distDir, "main-preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  // 悬浮在聊天窗口旁边，切换桌面也跟着。
  mainWindow.setAlwaysOnTop(true, "floating");
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  // 外部链接交给系统浏览器，本窗口不离开本应用。
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== APP_ORIGIN) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  void mainWindow.loadURL(DEV_URL || `${APP_SCHEME}://${APP_HOST}/index.html`);
}

function toggleMainWindow() {
  if (!mainWindow) createMainWindow();
  else if (mainWindow.isVisible() && mainWindow.isFocused()) mainWindow.hide();
  else mainWindow.show();
}

function requestCapture() {
  if (!mainWindow) createMainWindow();
  mainWindow!.show();
  mainWindow!.webContents.send("desktop:capture-request");
}

function electronClipboard(): ClipboardLike {
  return {
    async snapshot() {
      try {
        // 把每种格式的内容都取出来，之后原样写回；书签这类特殊格式跳过。
        const items = await clipboard.read();
        const saved: ClipboardItem[] = [];
        for (const item of items) {
          const entries: Record<string, Blob> = {};
          for (const type of item.types) {
            if (type === "electron application/bookmark") continue;
            const data = await item.getType(type);
            if (data instanceof Blob) entries[type] = data;
          }
          if (Object.keys(entries).length > 0) saved.push(new ClipboardItem(entries));
        }
        return async () => {
          if (saved.length > 0) await clipboard.write(saved);
          else clipboard.clear();
        };
      } catch {
        return undefined;
      }
    },
    writeText: (text) => clipboard.writeText(text),
    readText: () => clipboard.readText(),
  };
}

async function explainAccessibility() {
  if (explainedAccessibility || !mainWindow) return;
  explainedAccessibility = true;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "info",
    message: "需要“辅助功能”权限才能直接填入",
    detail:
      "军师只用它把你选中的回复粘贴进聊天输入框（模拟一次 ⌘V）。不读取聊天内容，也不会替你按发送。\n\n不授权也能用：回复已经复制好，切到聊天窗口自己粘贴即可。",
    buttons: ["打开系统设置", "以后再说"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) void shell.openExternal(ACCESSIBILITY_SETTINGS);
}

function registerIpc() {
  ipcMain.handle("desktop:capture", async (event) => {
    if (!fromMain(event) || !mainWindow) throw new Error("拒绝的调用");
    return captureChat({
      parent: mainWindow,
      distDir,
      pickerUrl: `${APP_SCHEME}://${PICKER_HOST}/picker.html`,
      // 模型文件没打进来（比如构建不完整）就直接用系统识别。
      localOcr: usesLocalOcrModel(process.platform) && existsSync(join(distDir, "picker", "ocr", "det.onnx")),
      helperPath,
      setTarget: (target) => {
        fillTarget = target;
      },
    });
  });
  ipcMain.handle("desktop:fill", async (event, text: unknown) => {
    if (!fromMain(event) || typeof text !== "string" || !text.trim()) throw new Error("拒绝的调用");
    return fillReply(text, {
      target: fillTarget,
      clipboard: electronClipboard(),
      native: (args) => runNative(helperPath, args),
      explainAccessibility,
      later: (fn, ms) => setTimeout(() => void fn().catch(() => undefined), ms),
    });
  });
  ipcMain.handle("desktop:secrets:get", (event, name: unknown) => {
    if (!fromMain(event) || typeof name !== "string") throw new Error("拒绝的调用");
    return secrets.get(name);
  });
  ipcMain.handle("desktop:secrets:set", (event, name: unknown, value: unknown) => {
    if (!fromMain(event) || typeof name !== "string" || typeof value !== "string") throw new Error("拒绝的调用");
    return secrets.set(name, value);
  });
  ipcMain.handle("desktop:secrets:clear", (event) => {
    if (!fromMain(event)) throw new Error("拒绝的调用");
    return secrets.clear();
  });
}

function buildMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    // 应用菜单只有 macOS 有。
    ...(process.platform === "darwin" ? [{ role: "appMenu" } as const] : []),
    { role: "editMenu" },
    {
      label: "军师",
      submenu: [
        { label: "截取聊天窗口", accelerator: "CommandOrControl+Shift+K", click: requestCapture },
        { label: "显示 / 隐藏", accelerator: "CommandOrControl+Shift+J", click: toggleMainWindow },
        { type: "separator" },
        {
          label: "保持在最前面",
          type: "checkbox",
          checked: true,
          click: (item) => mainWindow?.setAlwaysOnTop(item.checked, "floating"),
        },
      ],
    },
    {
      label: "显示",
      submenu: [{ role: "reload" }, ...(app.isPackaged ? [] : [{ role: "toggleDevTools" } as const]), { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => mainWindow?.show());
  void app.whenReady().then(() => {
    serveApp();
    rewriteCors();
    lockDownPermissions();
    registerIpc();
    buildMenu();
    createMainWindow();
    // 全局快捷键：注册失败（被别的应用占用）不影响使用，菜单里仍有入口。
    globalShortcut.register("CommandOrControl+Shift+J", toggleMainWindow);
    globalShortcut.register("CommandOrControl+Shift+K", requestCapture);
  });
  app.on("activate", () => {
    if (!mainWindow) createMainWindow();
    else mainWindow.show();
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
