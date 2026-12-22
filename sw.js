const CACHE_NAME = 'masroufi-cache-v202';
const CACHE_PREFIX = 'masroufi-cache-';
const ASSETS = ['./index.html', './privacy.html', './manifest.json', './supabase.min.js', './icon-192.png', './icon-512.png', './icon-512-maskable.png', './apple-touch-icon-180.png', './favicon-32.png'];
// لو الشبكة علّقت (نت ضعيف أو سيرفر نايم) منستناش أكتر من كده وبنفتح من الكاش
const SHELL_TIMEOUT = 4000;

// صفحة أوفلاين حقيقية: بترجع بدل ما المتصفح يطلع ERR_FAILED لما الكاش يتمسح والنت واقع
const OFFLINE_HTML = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>مصروفي — مفيش نت</title>
<style>html,body{margin:0;height:100%;background:#F1F5F9;font-family:system-ui,Tahoma,sans-serif;color:#1E293B}
.wrap{max-width:420px;margin:0 auto;padding:56px 24px;text-align:center}
h1{font-size:20px;margin:0 0 12px}p{font-size:15px;line-height:1.8;color:#475569;margin:0 0 8px}
button{margin-top:22px;border:0;border-radius:14px;background:#4F46E5;color:#fff;font-size:16px;font-weight:700;padding:14px 26px}
.small{font-size:12.5px;color:#94A3B8;margin-top:26px}</style></head><body><div class="wrap">
<h1>مفيش نت، ومفيش نسخة من البرنامج محفوظة على الجهاز</h1>
<p>افتح التطبيق تاني أول ما الشبكة ترجع، وهيرجع زي ما هو.</p>
<p>الحركات اللي سجلتها متخزنة في التطبيق نفسه على الموبايل، والصفحة دي مش بتمسحها.</p>
<button onclick="location.reload()">جرّب تاني</button>
<div class="small">مصروفي</div></div></body></html>`;

const offlineResponse = () => new Response(OFFLINE_HTML, {
  status: 200,
  headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
});

// هل الصفحة نفسها محفوظة في كاش النسخة الحالية؟ (بنسأل الكاش ده بالذات، مش أي كاش)
async function shellInThisCache() {
  try {
    const cache = await caches.open(CACHE_NAME);
    if (await cache.match('./index.html')) return true;
    if (await cache.match('./')) return true;
  } catch (_) {}
  return false;
}

// الصفحة هي الشرط الوحيد اللي لازم ينجح. بنحاول مرتين قبل ما نقرر إنها فشلت.
async function cacheShell(cache) {
  for (let i = 0; i < 2; i++) {
    try { await cache.add('./index.html'); } catch (_) {}
    if (await cache.match('./index.html')) return true;
  }
  return false;
}

// تحميل مسبق للأصول. بترجع true بس لو الصفحة نفسها اتحفظت.
// باقي الأصول (أيقونات وصفحة الخصوصية) لو فشلت مش بتمنع النسخة من الشغل.
async function precache() {
  try {
    const cache = await caches.open(CACHE_NAME);
    const shellOk = await cacheShell(cache);
    await Promise.all(ASSETS.filter(a => a !== './index.html').map(a => cache.add(a).catch(() => {})));
    return shellOk;
  } catch (_) {
    return false;
  }
}

// لو الصفحة مش في كاش النسخة الحالية، بندوّر عليها في أي كاش قديم قبل ما نستسلم
async function anyCachedShell() {
  try {
    const hit = await caches.match('./index.html');
    if (hit) return hit;
    const root = await caches.match('./');
    if (root) return root;
  } catch (_) {}
  return null;
}

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const ready = await precache();
    // النسخة الجديدة مش بتاخد السيطرة غير لما تكون الصفحة محفوظة عندها فعلاً.
    // لو مش محفوظة، الـinstall بيفشل: الـSW القديم وكاشه بيفضلوا شغالين زي ما هما،
    // والمتصفح بيحاول ينزّل النسخة الجديدة تاني في أول فتحة فيها شبكة.
    // كده مستحيل يحصل إن الكاش القديم يتمسح والجديد لسه مش كامل.
    if (!ready) throw new Error('masroufi: shell not cached, keeping the previous version');
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // بنمسح الكاشات القديمة بعد ما نتأكد إن كاش النسخة دي فيه الصفحة.
    // لو مش فيها (حصل قبل كده)، منمسحش حاجة عشان النسخة القديمة تفضل تفتح أوفلاين.
    if (await shellInThisCache()) {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k !== CACHE_NAME && k.startsWith(CACHE_PREFIX)).map(k => caches.delete(k)));
    }
    await self.clients.claim();
  })());
});

// Network-first for the app shell so a new deploy is picked up on the next load,
// cache-first for everything else so the app still opens offline.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isNav = event.request.mode === 'navigate';
  const isShellPath = url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');

  if (isNav || isShellPath) {
    event.respondWith((async () => {
      const cached = await anyCachedShell();
      // no-store: من غيرها المتصفح بيرجّع نسخة index.html قديمة من كاش HTTP
      // (GitHub Pages بيبعت max-age=600) فالنسخة الجديدة ما توصلش غير لو المستخدم مسح الكاش بنفسه
      const net = fetch(new Request(event.request.url, { cache: 'no-store', credentials: 'same-origin' }))
        .then(res => {
          // بنحفظ الرد كـshell بس لو الطلب نفسه على الصفحة الرئيسية، ومش redirect.
          if (res && res.ok && isShellPath && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy)).catch(() => {});
            // الكاش كان ناقص؟ نرجّع باقي الأصول في الخلفية من غير ما نعطّل الفتح
            if (!cached) precache();
          }
          return res;
        });
      net.catch(() => {});   // مفيش unhandled rejection لو استخدمنا الكاش بدلها

      try {
        const res = await Promise.race([
          net,
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), SHELL_TIMEOUT))
        ]);
        if (res) return res;
      } catch (_) {}

      if (cached) return cached;      // نت واقف أو بطيء: افتح من الكاش
      return offlineResponse();       // مفيش نت ومفيش كاش: صفحة أوفلاين بدل ERR_FAILED
    })());
    return;
  }

  event.respondWith(
    caches.match(event.request)
      .then(cached => cached || fetch(event.request))
      .catch(() => new Response('', { status: 504, statusText: 'offline' }))
  );
});
