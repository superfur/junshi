// 最简 service worker：只缓存本站的静态资源，让应用可安装、可离线打开外壳。
// 不拦截任何跨域请求（模型 API 都是跨域），也不处理非 GET 请求，所以绝不缓存 API 请求。
const CACHE = "junshi-static-v1";
// 本机识别模型（约 30 MB）单独一个缓存：下载一次长期留用，换模型时改这个名字。
const OCR_CACHE = "junshi-ocr-v1";
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg", "/icon-maskable.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE && key !== OCR_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：先走网络，失败再用缓存的外壳。
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/index.html")));
    return;
  }

  // 本机识别模型：缓存优先，没有再取并存入。
  if (url.pathname.startsWith("/ocr/")) {
    event.respondWith(
      caches.open(OCR_CACHE).then((cache) =>
        cache.match(request).then(
          (hit) =>
            hit ||
            fetch(request).then((response) => {
              if (response.ok) cache.put(request, response.clone());
              return response;
            }),
        ),
      ),
    );
    return;
  }

  // 带哈希的构建产物和图标：缓存优先，没有再取并存入。
  if (url.pathname.startsWith("/assets/") || SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});
