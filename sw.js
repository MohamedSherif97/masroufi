const CACHE_NAME = 'masroufi-cache-v180';
const ASSETS = ['./index.html', './privacy.html', './manifest.json', './supabase.min.js', './icon-192.png', './icon-512.png', './icon-512-maskable.png', './apple-touch-icon-180.png', './favicon-32.png'];
// لو الشبكة علّقت (نت ضعيف أو سيرفر نايم) منستناش أكتر من كده وبنفتح من الكاش
const SHELL_TIMEOUT = 4000;

// بناخد السيطرة على طول، والتحميل المسبق للأصول بيكمل في الخلفية — أول فتح مش بيستنى الـ8 ملفات
// مش بناخد السيطرة لوحدنا: بنستنى المستخدم يدوس «حدّث» (رسالة SKIP_WAITING) —
// عشان مفيش reload قسري يقفل التاب، وفي نفس الوقت يعرف إن فيه نسخة جديدة
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.all(ASSETS.map(a => cache.add(a).catch(() => {}))))
      .catch(() => {})
      // النسخة الجديدة بتاخد السيطرة على طول — الصفحة هي اللي بتقرر تعمل reload
      // امتى (بعد ما تتأكد إن المستخدم مش في نص إدخال)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      // مفيش reload قسري هنا: الـnavigate على التفعيل كان بيعمل دورة تحميل بتقفل التاب
      // (اتأكد بالقياس: الإقلاع بيخلص في ٨٧٦ms وبعدها التاب بيبقى مش مستجيب ٦٠ ثانية).
      // الصفحة اللي مفتوحة بتاخد الكود الجديد مع أول تحديث طبيعي، والـshell بيتجاب network-first.
      .then(() => self.clients.claim())
  );
});

// Network-first for the app shell so a new deploy is picked up on the next load,
// cache-first for everything else so the app still opens offline.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isShell = event.request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html');

  if (isShell) {
    // no-store: من غيرها المتصفح بيرجّع نسخة index.html قديمة من كاش HTTP
    // (GitHub Pages بيبعت max-age=600) فالنسخة الجديدة ما توصلش غير لو المستخدم مسح الكاش بنفسه
    const net = fetch(new Request(event.request.url, { cache: 'no-store', credentials: 'same-origin' })).then(res => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy)).catch(() => {});
      }
      return res;
    });
    net.catch(() => {});   // عشان ميبقاش فيه unhandled rejection لو استخدمنا الكاش بدلها

    event.respondWith((async () => {
      const cached = await caches.match('./index.html');
      if (!cached) return net;                 // مفيش كاش خالص: مفيش بديل غير الشبكة
      try {
        return await Promise.race([
          net,
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), SHELL_TIMEOUT))
        ]);
      } catch (_) {
        return cached;                          // نت واقف أو بطيء: افتح من الكاش
      }
    })());
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
