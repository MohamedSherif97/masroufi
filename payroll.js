// مصروفي — مرتبات: قراءة ورقة المرتب (PDF) على الجهاز. الملف ده بيتحمّل مع التطبيق وبيتخزن في كاش الـSW.
/* ===== مصروفي — قراءة ورقة المرتب (PDF) على الجهاز =====
   الدوال هنا نصوص/أرقام بس: مفيش DOM ومفيش شبكة، عشان تتختبر لوحدها. */
(function (root) {
  'use strict';

  var PURE_NUM = /^[-−–]?\(?\d[\d,\u0660-\u0669\s]*\.?\d*\)?$/;
  var AR_DIGIT_MAP = { '٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9','٫':'.','٬':',' };

  function payrollLatinDigits(s) {
    return String(s == null ? '' : s).replace(/[\u0660-\u0669\u066b\u066c]/g, function (c) { return AR_DIGIT_MAP[c] || c; });
  }

  // "10,142.50" → 10142.5 · "(500)" → -500 · "−500" → -500 · فاضي → null
  function payrollNum(raw) {
    var s = payrollLatinDigits(raw).trim();
    if (!s) return null;
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/[−–]/g, '-').replace(/\s/g, '');
    if (s.charAt(0) === '-') { neg = !neg; s = s.slice(1); }
    if (!/^\d[\d,]*\.?\d*$/.test(s)) return null;
    s = s.replace(/,/g, '');
    var n = parseFloat(s);
    if (!isFinite(n)) return null;
    return neg ? -n : n;
  }

  // بنحوّل نص الصفحة لسطور: بنلمّ الأجزاء اللي على نفس السطر (فرق ٦ نقط تقريبًا)
  function payrollBuildLines(pages) {
    var out = [];
    (pages || []).forEach(function (items, pageIdx) {
      var its = (items || []).filter(function (it) {
        return it && typeof it.str === 'string' && it.str.replace(/\u00a0/g, ' ').trim() !== '';
      }).map(function (it) {
        return { s: it.str.replace(/\u00a0/g, ' '), x: Number(it.x) || 0, y: Number(it.y) || 0, w: Number(it.w) || 0 };
      });
      its.sort(function (a, b) { return (b.y - a.y) || (a.x - b.x); });
      var line = null;
      its.forEach(function (it) {
        if (!line || (line.y - it.y) > 6) { line = { y: it.y, page: pageIdx, segs: [] }; out.push(line); }
        line.segs.push(it);
      });
    });
    out.forEach(function (l) { l.segs.sort(function (a, b) { return a.x - b.x; }); });
    return out;
  }

  function segsText(segs) {
    var s = '';
    (segs || []).forEach(function (sg, i) {
      if (i === 0) { s = sg.s; return; }
      var prev = segs[i - 1];
      var gap = sg.x - (prev.x + prev.w);
      if (gap > 1.2 && !/\s$/.test(s) && !/^\s/.test(sg.s)) s += ' ';
      s += sg.s;
    });
    return s.replace(/\s+/g, ' ').trim();
  }

  function lineText(l) { return segsText(l && l.segs); }

  // بيفصل اسم البند عن المبلغ: المبلغ هو الرقم اللي على اليمين (أو آخر رقم في السطر)
  function payrollSplit(l, pageWidth) {
    var segs = (l && l.segs) ? l.segs.slice() : [];
    var rightEdge = (pageWidth || 595) * 0.5;
    var amtIdx = -1;
    for (var i = segs.length - 1; i >= 0; i--) {
      var t = payrollLatinDigits(segs[i].s).trim();
      if (t && PURE_NUM.test(t) && segs[i].x >= rightEdge) { amtIdx = i; break; }
    }
    if (amtIdx < 0) {
      var last = segs[segs.length - 1];
      if (last && PURE_NUM.test(payrollLatinDigits(last.s).trim())) amtIdx = segs.length - 1;
    }
    var amount = null, labelSegs = segs;
    if (amtIdx >= 0) {
      amount = payrollNum(segs[amtIdx].s);
      labelSegs = segs.filter(function (_, idx) { return idx !== amtIdx; });
    }
    var label = segsText(labelSegs).replace(/\s*:\s*$/, '').replace(/^[:\s]+/, '').trim();
    return { label: label, amount: amount };
  }

  // قيمة من سطر فيه «:» — اللي بعد النقطتين هو القيمة، وإلا الجزء اليمين
  function payrollAfterColon(l, pageWidth) {
    var segs = (l && l.segs) ? l.segs.slice() : [];
    var ci = -1;
    for (var i = 0; i < segs.length; i++) {
      if (segs[i].s.trim() === ':') { ci = i; break; }
      if (/:\s*$/.test(segs[i].s)) { ci = i; break; }
    }
    var label, value;
    if (ci >= 0) {
      label = segsText(segs.slice(0, ci + 1)).replace(/\s*:\s*$/, '').trim();
      value = segsText(segs.slice(ci + 1)).trim();
      if (!value) {
        var tail = segs.slice(ci + 1).map(function (s) { return s.s.trim(); }).filter(Boolean);
        value = tail.join(' ');
      }
    } else {
      var rightEdge = (pageWidth || 595) * 0.5;
      var left = segs.filter(function (s) { return s.x < rightEdge; });
      var right = segs.filter(function (s) { return s.x >= rightEdge; });
      label = segsText(left).replace(/\s*:\s*$/, '').trim();
      value = segsText(right).trim();
    }
    return { label: label, value: value };
  }

  var HEADER_KEYS = {
    'full gross': 'fullGross',
    'monthly basic': 'monthlyBasic',
    'working days': 'workingDays',
    'employee number': 'employeeNumber',
    'staff id': 'staffId',
    'company': 'company',
    'job': 'job',
    'organization': 'organization',
    'current location': 'location',
    'payment status': 'paymentStatus'
  };

  var AR_MONTHS = { january:'يناير', february:'فبراير', march:'مارس', april:'أبريل', may:'مايو', june:'يونيو',
    july:'يوليو', august:'أغسطس', september:'سبتمبر', october:'أكتوبر', november:'نوفمبر', december:'ديسمبر' };

  function payrollPeriod(text) {
    var m = String(text || '').match(/([A-Za-z]+)\s+(\d{4})/);
    if (!m) return null;
    var idx = ['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(m[1].toLowerCase());
    if (idx < 0) return null;
    var mm = String(idx + 1); if (mm.length < 2) mm = '0' + mm;
    return { key: m[2] + '-' + mm, label: AR_MONTHS[m[1].toLowerCase()] + ' ' + m[2], month: idx + 1, year: Number(m[2]) };
  }

  var TOTALS = [
    [/^total\s*earnings/i, 'totalEarnings'],
    [/^total\s*deductions/i, 'totalDeductions'],
    [/^net\s*salary/i, 'net'],
    [/^advance\s*received/i, 'advance'],
    [/^amount\s*due/i, 'amountDue']
  ];

  // القارئ نفسه: بياخد السطور ويرجّع شهر مرتب كامل
  function payrollParse(lines, pageWidth) {
    var rec = {
      period: null, header: {}, earnings: [], deductions: [], totals: {},
      zeros: 0, warnings: [], keptEarnings: 0, keptDeductions: 0
    };
    var section = 'header';
    var seenEarnings = false, seenDeductions = false;

    (lines || []).forEach(function (l) {
      var text = lineText(l);
      if (!text) return;
      var low = text.toLowerCase();

      if (/^salary\s+details\s+for\b/i.test(low)) {
        var per = payrollPeriod(text);
        if (per) rec.period = per;
        return;
      }
      if (low === 'earnings' || low === 'earning' || /^earnings\s*:?$/.test(low)) { section = 'earnings'; seenEarnings = true; return; }
      if (low === 'deductions' || low === 'deduction' || /^deductions\s*:?$/.test(low)) { section = 'deductions'; seenDeductions = true; return; }

      var isTotal = false;
      for (var t = 0; t < TOTALS.length; t++) {
        if (TOTALS[t][0].test(low)) {
          var sp = payrollSplit(l, pageWidth);
          if (sp.amount !== null) rec.totals[TOTALS[t][1]] = sp.amount;
          isTotal = true;
          break;
        }
      }
      if (isTotal) return;

      if (section === 'header') {
        var kv = payrollAfterColon(l, pageWidth);
        var key = HEADER_KEYS[String(kv.label || '').toLowerCase()];
        if (key && kv.value) {
          rec.header[key] = key === 'fullGross' || key === 'monthlyBasic' || key === 'workingDays' || key === 'paymentStatus'
            ? (payrollNum(kv.value) !== null ? payrollNum(kv.value) : kv.value)
            : kv.value;
        }
        return;
      }

      var row = payrollSplit(l, pageWidth);
      if (!row.label || row.amount === null) return;
      if (/^comments/i.test(row.label)) return;
      var target = section === 'earnings' ? rec.earnings : rec.deductions;
      if (row.amount === 0) { rec.zeros++; return; }
      target.push({ name: row.label, amount: row.amount });
    });

    if (!seenEarnings) rec.warnings.push('مفيش قسم Earnings في الورقة');
    if (!seenDeductions) rec.warnings.push('مفيش قسم Deductions في الورقة');

    rec.keptEarnings = rec.earnings.length;
    rec.keptDeductions = rec.deductions.length;

    var sumE = rec.earnings.reduce(function (a, x) { return a + x.amount; }, 0);
    var sumD = rec.deductions.reduce(function (a, x) { return a + x.amount; }, 0);
    if (rec.totals.totalEarnings == null) rec.totals.totalEarnings = Math.round(sumE * 100) / 100;
    if (rec.totals.totalDeductions == null) rec.totals.totalDeductions = Math.round(sumD * 100) / 100;
    if (rec.totals.net == null) rec.totals.net = Math.round((rec.totals.totalEarnings - rec.totals.totalDeductions) * 100) / 100;

    // تحقق حسابي: مجموع البنود لازم يساوي الإجمالي المطبوع، والصافي لازم يساوي الإجمالي ناقص الخصومات
    if (Math.abs(sumE - rec.totals.totalEarnings) > 0.05)
      rec.warnings.push('مجموع بنود الدخل (' + sumE + ') مش مطابق للإجمالي المطبوع (' + rec.totals.totalEarnings + ')');
    if (Math.abs(sumD - rec.totals.totalDeductions) > 0.05)
      rec.warnings.push('مجموع الخصومات (' + sumD + ') مش مطابق للمطبوع (' + rec.totals.totalDeductions + ')');
    if (Math.abs((rec.totals.totalEarnings - rec.totals.totalDeductions) - rec.totals.net) > 0.05)
      rec.warnings.push('الصافي مش مطابق: الإجمالي ناقص الخصومات = ' + (Math.round((rec.totals.totalEarnings - rec.totals.totalDeductions) * 100) / 100));

    return rec;
  }

  // بنود بتتكرر كل شهر: أقساط، كوبونات، تأمينات، ضرايب، صندوق الشهداء… أو أي بند كان موجود الشهر اللي فات
  var RECURRING_RE = /(install?ment|قسط|كوبون|coupon|social insurance|تأمينات|martyrs|syndicate|tax|ضريبة|ضرايب)/i;
  function payrollIsRecurring(name, prevNames) {
    if (RECURRING_RE.test(String(name || ''))) return true;
    if (prevNames && prevNames.length) {
      var n = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
      return prevNames.some(function (p) { return p === n; });
    }
    return false;
  }

  root.PayrollCore = {
    latinDigits: payrollLatinDigits,
    num: payrollNum,
    buildLines: payrollBuildLines,
    lineText: lineText,
    split: payrollSplit,
    afterColon: payrollAfterColon,
    period: payrollPeriod,
    parse: payrollParse,
    isRecurring: payrollIsRecurring
  };
})(typeof window !== 'undefined' ? window : globalThis);

// ===== مرتبات: قراءة ورقة المرتب (PDF) على الجهاز =====
// الورقة بتتقري على الموبايل نفسه (pdf.js)، والنص والأرقام مش بيطلعوا من الجهاز خالص.
// التخزين: state.payroll[familyId] — بيتحفظ مع كاش التطبيق، وبيتزامن عبر family_settings.

var payrollPdfLibPromise = null;
var payrollPending = null;      // شهر مقروء مستني تأكيد الحفظ
var payrollBusy = false;        // بنقرا الورقة دلوقتي
var payrollErr = '';
var payrollOpenKey = null;      // الشهر المفتوح في التفاصيل
var payrollDelKey = null;       // شهر مستني تأكيد المسح

var PAYROLL_AR = {
  'basic salary': 'المرتب الأساسي',
  'specialization allowance': 'بدل تخصص',
  'transportation refund': 'رد مواصلات',
  'productivity incentive': 'حافز إنتاجية',
  'productivity bonus': 'مكافأة إنتاجية',
  'special salary increase': 'زيادة خاصة في الأساسي',
  'lump sum monthly incentive': 'حافز شهري مقطوع',
  'incentive': 'حافز',
  'ot holidays': 'أوفر تايم أعياد',
  'onshore drilling allowance': 'بدل حفر بري',
  'special allowance': 'بدل خاص',
  'social allowance': 'بدل اجتماعي',
  'taxes diff': 'فرق ضرايب',
  'social insurance': 'التأمينات الاجتماعية',
  'taxes': 'الضرايب',
  'martyrs fund': 'صندوق الشهداء',
  'coupon deductions': 'خصم كوبونات',
  'syndicate coupons': 'كوبونات النقابة',
  'sw installment': 'قسط SW',
  'entertainment installment deduction': 'قسط الترفيه',
  'entertainment installment refund': 'رد قسط الترفيه',
  'incentive deduction': 'خصم من الحافز',
  'salary difference deduction': 'خصم فرق مرتب',
  'difference deduction': 'خصم فرق',
  'family social insurance': 'تأمينات اجتماعية للعائلة',
  'family medical subscription': 'اشتراك طبي للعائلة',
  'medical expense non taxable': 'مصاريف طبية (معفاة)',
  'loan instalments': 'أقساط قروض',
  'mobile installment': 'قسط موبايل',
  'tax settlement': 'تسوية ضرايب',
  'disciplinary deduction': 'خصم جزاء',
  'unpaid leave': 'إجازة بدون مرتب',
  'absence days': 'أيام غياب',
  'sick leave days': 'أيام مرضية'
};
function payrollAr(name) {
  var k = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return PAYROLL_AR[k] || '';
}
function prCount(n) {
  var v = Number(n) || 0;
  return v === 1 ? 'بند واحد' : v === 2 ? 'بندين' : num(v, 0) + ' بنود';
}
function prNum(n) {
  return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}
function prMoney(n) {
  return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ج.م';
}
function payrollFamKey(fam) { return (fam && fam.id) ? String(fam.id) : 'local'; }
// مفيش accept على الـinput (بيخلي منتقي الملفات يمنع PDF جاي من درايف أو My Files)،
// فالتحقق هنا: نوع application/pdf أو اسم بآخره .pdf
function payrollIsPdf(file) {
  if (!file) return false;
  if (String(file.type || '').toLowerCase() === 'application/pdf') return true;
  return /\.pdf$/i.test(String(file.name || '').trim());
}
function payrollStoreRoot() {
  if (!state.payroll || typeof state.payroll !== 'object' || Array.isArray(state.payroll)) state.payroll = {};
  return state.payroll;
}
function payrollOf(fam) {
  var root = payrollStoreRoot(), k = payrollFamKey(fam);
  if (!root[k] || typeof root[k] !== 'object') root[k] = { months: [] };
  if (!Array.isArray(root[k].months)) root[k].months = [];
  root[k].months = root[k].months.filter(function (m) { return m && m.key; })
    .sort(function (a, b) { return String(b.key).localeCompare(String(a.key)); });
  return root[k];
}
function payrollPersist(fam, data) {
  payrollStoreRoot()[payrollFamKey(fam)] = data;
  try { saveCache(); } catch (_) {}
  // السحابة اختيارية: لو مفيش نت أو مفيش حساب، الشهر بيتحفظ على الجهاز عادي
  try { if (typeof savingsCfgPush === 'function') savingsCfgPush(fam); } catch (_) {}
}
function payrollAdoptCloud(famId, cloud) {
  if (!famId || !cloud || !Array.isArray(cloud.months) || !cloud.months.length) return;
  var root = payrollStoreRoot();
  var local = (root[famId] && Array.isArray(root[famId].months)) ? root[famId].months : [];
  var byKey = {};
  local.concat(cloud.months).forEach(function (m) {
    if (!m || !m.key) return;
    var cur = byKey[m.key];
    if (!cur || (Number(m.importedAt) || 0) > (Number(cur.importedAt) || 0)) byKey[m.key] = m;
  });
  root[famId] = { months: Object.keys(byKey).map(function (k) { return byKey[k]; }) };
  try { saveCache(); } catch (_) {}
}

// ---------- قراءة الـ PDF على الجهاز ----------
function payrollLoadLib() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (payrollPdfLibPromise) return payrollPdfLibPromise;
  payrollPdfLibPromise = new Promise(function (resolve, reject) {
    var s = document.createElement('script');
    s.src = './pdf.min.js';
    s.async = true;
    s.onload = function () {
      try {
        if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions)
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.js';
      } catch (_) {}
      if (window.pdfjsLib) resolve(window.pdfjsLib);
      else { payrollPdfLibPromise = null; reject(new Error('lib')); }
    };
    s.onerror = function () { payrollPdfLibPromise = null; reject(new Error('lib')); };
    document.head.appendChild(s);
  });
  return payrollPdfLibPromise;
}
async function payrollExtract(file) {
  var lib = await payrollLoadLib();
  var buf = await file.arrayBuffer();
  var doc = await lib.getDocument({
    data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false
  }).promise;
  var pages = [], width = 595;
  try {
    for (var p = 1; p <= doc.numPages; p++) {
      var page = await doc.getPage(p);
      try { width = page.getViewport({ scale: 1 }).width || width; } catch (_) {}
      var tc = await page.getTextContent();
      pages.push((tc.items || []).map(function (it) {
        return { str: it.str, x: it.transform[4], y: it.transform[5], w: it.width };
      }));
    }
  } finally {
    try { doc.destroy(); } catch (_) {}
  }
  var lines = PayrollCore.buildLines(pages);
  return PayrollCore.parse(lines, width);
}

// ---------- الحفظ ----------
function payrollPrevNames(months) {
  var names = [];
  (months || []).forEach(function (m) {
    (m.deductions || []).forEach(function (d) { names.push(String(d.name || '').toLowerCase().replace(/\s+/g, ' ').trim()); });
  });
  return names;
}
function payrollRecordFrom(rec, fileName, fam) {
  var months = payrollOf(fam).months;
  var prevNames = payrollPrevNames(months);
  var tag = function (row, isDeduction) {
    var ar = payrollAr(row.name);
    // «كل شهر» للخصومات بس — بنود الدخل مش بتتكرر لوحدها
    return { name: row.name, ar: ar, amount: row.amount, recurring: isDeduction ? PayrollCore.isRecurring(row.name, prevNames) : false };
  };
  return {
    key: rec.period ? rec.period.key : 'unknown',
    label: rec.period ? rec.period.label : 'شهر من غير تاريخ',
    importedAt: Date.now(),
    fileName: String(fileName || '').slice(0, 120),
    header: rec.header || {},
    earnings: (rec.earnings || []).map(function (r) { return tag(r, false); }),
    deductions: (rec.deductions || []).map(function (r) { return tag(r, true); }),
    totals: rec.totals || {},
    zeros: rec.zeros || 0,
    warnings: rec.warnings || []
  };
}
function payrollSaveMonth() {
  if (!payrollPending) return;
  if (typeof readOnlyNow === 'function' && readOnlyNow()) { toast(roMsg(), 'err'); return; }
  var fam = activeFamily();
  var data = payrollOf(fam);
  var rec = payrollPending;
  data.months = (data.months || []).filter(function (m) { return m.key !== rec.key; });
  data.months.push(rec);
  payrollPersist(fam, data);
  payrollPending = null;
  payrollErr = '';
  payrollOpenKey = rec.key;
  render(false);
  toast('اتحفظ شهر ' + rec.label + ' — الصافي ' + prMoney(rec.totals.net), 'ok');
}
function payrollDeleteMonth(key) {
  if (typeof readOnlyNow === 'function' && readOnlyNow()) { toast(roMsg(), 'err'); return; }
  var fam = activeFamily(), data = payrollOf(fam);
  var gone = (data.months || []).find(function (m) { return m.key === key; });
  data.months = (data.months || []).filter(function (m) { return m.key !== key; });
  payrollDelKey = null;
  payrollPersist(fam, data);
  render(false);
  toast(gone ? ('اتمسح ' + gone.label) : 'اتمسح', 'ok');
}

// ---------- الشاشة ----------
function payrollRowsHtml(rows, kind) {
  if (!rows || !rows.length) return '<div class="mut">مفيش بنود.</div>';
  return rows.map(function (r) {
    var ar = r.ar || payrollAr(r.name);
    return '<div class="li" style="padding:7px 0;border-top:1px solid var(--line)">' +
      '<span class="sp"><b>' + esc(ar || r.name) + '</b>' +
      (ar ? '<div class="mut" style="font-size:11.5px">' + esc(r.name) + '</div>' : '') +
      '</span><span style="font-variant-numeric:tabular-nums;font-weight:700;color:' +
      (kind === 'out' ? 'var(--r)' : 'var(--g)') + '">' + prMoney(r.amount) + '</span>' +
      (r.recurring ? '<span class="badge" style="font-size:10.5px;margin-inline-start:6px">كل شهر</span>' : '') +
      '</div>';
  }).join('');
}
function payrollMonthHtml(m, prev) {
  var open = payrollOpenKey === m.key;
  var t = m.totals || {};
  var missing = [];
  if (prev) {
    var nowNames = (m.deductions || []).map(function (d) { return String(d.name).toLowerCase(); });
    (prev.deductions || []).forEach(function (d) {
      if (d.recurring && nowNames.indexOf(String(d.name).toLowerCase()) < 0)
        missing.push(d);
    });
  }
  var h = '<div class="card" style="padding-bottom:10px">' +
    '<div class="li" style="padding:0"><span class="sp"><b>' + esc(m.label) + '</b>' +
    '<div class="mut">الدخل ' + prNum(t.totalEarnings) + ' · الخصومات ' + prNum(t.totalDeductions) + '</div></span>' +
    '<span style="font-size:17px;font-weight:800;color:var(--g)">' + prMoney(t.net) + '</span></div>';
  if (missing.length) {
    h += '<div class="note" style="margin-top:8px">مش نازل الشهر ده: ' +
      missing.map(function (d) { return esc(d.ar || d.name) + ' (' + prMoney(d.amount) + ')'; }).join(' · ') +
      '. لو خلص خلاص، مفيش حاجة تتعمل.</div>';
  }
  h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">' +
    '<button type="button" class="btn-sec" data-payroll-open="' + esc(m.key) + '">' + (open ? 'اقفل التفاصيل' : 'التفاصيل') + '</button>' +
    '<button type="button" class="btn-sec" data-payroll-del="' + esc(m.key) + '">امسح الشهر</button></div>';
  if (open) {
    h += '<div style="margin-top:10px">' +
      '<div class="mut" style="font-weight:700;margin:6px 0">الدخل (' + prCount((m.earnings || []).length) + ')</div>' +
      payrollRowsHtml(m.earnings, 'in') +
      '<div class="mut" style="font-weight:700;margin:14px 0 0">الخصومات (' + prCount((m.deductions || []).length) + ')</div>' +
      payrollRowsHtml(m.deductions, 'out') +
      '<div class="li" style="padding:10px 0 0;border-top:1px solid var(--line);margin-top:10px"><span class="sp"><b>الصافي</b></span><b style="color:var(--g)">' + prMoney(t.net) + '</b></div>' +
      '<div class="mut" style="margin-top:8px;line-height:1.7">' +
      (m.header && m.header.fullGross != null ? 'الإجمالي قبل الخصم ' + prMoney(m.header.fullGross) + ' · ' : '') +
      (m.header && m.header.monthlyBasic != null ? 'الأساسي ' + prMoney(m.header.monthlyBasic) + ' · ' : '') +
      (m.header && m.header.workingDays != null ? 'أيام العمل ' + esc(String(m.header.workingDays)) : '') +
      '</div>' +
      '<div class="mut" style="margin-top:6px;font-size:11.5px">' + (m.zeros ? 'اتشال ' + num(m.zeros, 0) + ' بند بصفر. ' : '') +
      (m.fileName ? 'الملف: ' + esc(m.fileName) : '') + '</div>' +
      '</div>';
  }
  return h + '</div>';
}
function vPayroll(fam) {
  var data = payrollOf(fam);
  var months = data.months || [];
  var h = '';

  // ١) شاشة المراجعة قبل الحفظ
  if (payrollPending) {
    var r = payrollPending, t = r.totals || {};
    h += '<div class="card" style="border:2px solid var(--ac)">' +
      '<h2>📄 ورقة ' + esc(r.label) + ' — راجعها قبل الحفظ</h2>' +
      '<div class="stats-strip" style="grid-template-columns:1fr 1fr 1fr;margin-bottom:10px">' +
      '<div class="stat-mini"><small>الدخل (ج.م)</small><b>' + prNum(t.totalEarnings) + '</b></div>' +
      '<div class="stat-mini"><small>الخصومات (ج.م)</small><b style="color:var(--r)">' + prNum(t.totalDeductions) + '</b></div>' +
      '<div class="stat-mini"><small>الصافي (ج.م)</small><b style="color:var(--g)">' + prNum(t.net) + '</b></div>' +
      '</div>' +
      '<div class="mut" style="margin-bottom:6px">' + (r.header && r.header.fullGross != null ? 'الإجمالي قبل الخصم ' + prMoney(r.header.fullGross) + ' · ' : '') +
      (r.header && r.header.monthlyBasic != null ? 'الأساسي ' + prMoney(r.header.monthlyBasic) + ' · ' : '') +
      (r.header && r.header.workingDays != null ? 'أيام العمل ' + esc(String(r.header.workingDays)) : '') + '</div>' +
      '<div class="mut" style="font-weight:700;margin:10px 0 0">الدخل — ' + prCount((r.earnings || []).length) + '</div>' +
      payrollRowsHtml(r.earnings, 'in') +
      '<div class="mut" style="font-weight:700;margin:14px 0 0">الخصومات — ' + prCount((r.deductions || []).length) + '</div>' +
      payrollRowsHtml(r.deductions, 'out') +
      ((r.warnings && r.warnings.length) ? '<div class="note" style="margin-top:10px;border-color:var(--w)">' + r.warnings.map(esc).join('<br>') + '</div>' : '') +
      '<div class="mut" style="margin-top:10px;line-height:1.7">' + (r.zeros ? 'اتشال ' + num(r.zeros, 0) + ' بند قيمته صفر. ' : '') +
      'البنود اللي مكتوب جنبها «كل شهر» هتستنى لوحدها الشهر الجاي.</div>' +
      (months.some(function (m) { return m.key === r.key; }) ? '<div class="note" style="margin-top:8px">الشهر ده متحفظ قبل كده — الحفظ هيستبدل النسخة القديمة.</div>' : '') +
      '<button type="button" class="go" id="payrollSave" style="margin-top:12px">احفظ شهر ' + esc(r.label) + '</button>' +
      '<button type="button" class="btn-sec" id="payrollCancel" style="margin-top:8px;width:100%">إلغاء</button>' +
      '</div>';
    return h;
  }

  // ٢) الرفع
  h += '<div class="card"><h2>💵 مرتبات</h2>' +
    '<div class="mut" style="line-height:1.8">ارفع ورقة المرتب اللي بتيجي من الشركة كل شهر (PDF). ' +
    'البرنامج بيقراها على تليفونك، والورقة نفسها مش بتطلع من الجهاز.</div>' +
    (payrollErr ? '<div class="note" style="margin-top:10px;border-color:var(--r)">' + esc(payrollErr) + '</div>' : '') +
    '<button type="button" class="go" id="payrollPick" style="margin-top:12px"' + (payrollBusy ? ' disabled' : '') + '>' +
    (payrollBusy ? 'بنقرا الورقة…' : '📄 ارفع ورقة المرتب') + '</button>' +
    '<input type="file" id="payrollFile" style="position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0" tabindex="-1" aria-hidden="true">' +
    '<div class="mut" style="margin-top:10px;line-height:1.7">بيتحفظ بس البنود اللي فيها أرقام — البنود اللي بصفر مش بتتحفظ.</div>' +
    '</div>';

  // ٣) المتوقع الشهر الجاي
  var latest = months[0] || null;
  if (latest) {
    var recs = (latest.deductions || []).filter(function (d) { return d.recurring; });
    if (recs.length) {
      var tot = recs.reduce(function (a, d) { return a + (Number(d.amount) || 0); }, 0);
      h += '<div class="card"><h2>🔁 المتوقع الشهر الجاي</h2>' +
        recs.map(function (d) {
          return '<div class="li" style="padding:6px 0"><span class="sp">' + esc(d.ar || d.name) + '</span><span style="font-variant-numeric:tabular-nums">' + prMoney(d.amount) + '</span></div>';
        }).join('') +
        '<div class="li" style="padding:10px 0 0;border-top:1px solid var(--line)"><span class="sp"><b>المجموع</b></span><b>' + prMoney(tot) + '</b></div>' +
        '<div class="mut" style="margin-top:8px;line-height:1.7">دي الخصومات اللي بتنزل كل شهر زي الأقساط والكوبونات. لو بند مشي من الورقة، البرنامج هيقولك إنه خلص.</div></div>';
    }
  }

  // ٤) الشهور المحفوظة
  if (!months.length) {
    h += '<div class="card empty">لسه مفيش شهر متحفظ. ارفع ورقة المرتب وهتلاقي الشهر هنا.</div>';
  } else {
    h += '<div class="card"><h2>📅 الشهور المحفوظة</h2></div>';
    months.forEach(function (m, i) {
      var prev = months[i + 1] || null;
      if (payrollDelKey === m.key) {
        h += '<div class="card" style="border:2px solid var(--r)"><h2>تمسح ' + esc(m.label) + '؟</h2>' +
          '<div class="mut">الشهر هيتشال من الجهاز ومن حسابك. مفيش رجوع.</div>' +
          '<button type="button" class="btn-no" data-payroll-delgo="' + esc(m.key) + '" style="margin-top:10px">امسح</button>' +
          '<button type="button" class="btn-sec" data-payroll-delno="' + esc(m.key) + '" style="margin-top:8px;width:100%">سيبها</button></div>';
      } else {
        h += payrollMonthHtml(m, prev);
      }
    });
  }
  return h;
}


// ===== ربط أزرار المرتبات =====
document.addEventListener('click', function (e) {
  var b = e.target && e.target.closest ? e.target.closest('button') : null;
  if (!b) return;
  var d = b.dataset || {};
  if (b.id === 'payrollPick') {
    var inp = document.getElementById('payrollFile');
    if (!inp) return;
    try { inp.value = ''; } catch (_) {}
    inp.click();
    return;
  }
  if (b.id === 'payrollSave') { payrollSaveMonth(); return; }
  if (b.id === 'payrollCancel') { payrollPending = null; payrollErr = ''; render(false); return; }
  if (d.payrollOpen) { payrollOpenKey = (payrollOpenKey === d.payrollOpen) ? null : d.payrollOpen; render(false); return; }
  if (d.payrollDel) { payrollDelKey = d.payrollDel; render(false); return; }
  if (d.payrollDelgo) { payrollDeleteMonth(d.payrollDelgo); return; }
  if (d.payrollDelno) { payrollDelKey = null; render(false); return; }
});

document.addEventListener('change', async function (e) {
  if (!e.target || e.target.id !== 'payrollFile') return;
  var file = (e.target.files && e.target.files[0]) || null;
  try { e.target.value = ''; } catch (_) {}
  if (!file) return;
  if (!payrollIsPdf(file)) {
    payrollErr = 'الملف لازم يكون PDF — اختار ورقة المرتب من نوع PDF.';
    render(false);
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    payrollErr = 'الملف كبير قوي — ابعت ورقة المرتب بس.';
    render(false);
    return;
  }
  payrollBusy = true; payrollErr = '';
  render(false);
  try {
    var rec = await payrollExtract(file);
    if (!rec || (!(rec.earnings || []).length && !(rec.deductions || []).length)) throw new Error('empty');
    payrollPending = payrollRecordFrom(rec, file.name, activeFamily());
  } catch (err) {
    payrollErr = (err && err.message === 'empty')
      ? 'مقدرتش أطلع أرقام من الورقة دي. لو الورقة صورة ممسوحة (مش نص) مش هتنفع تتقري.'
      : 'مش قادر أقرا الورقة. اتأكد إنها PDF فيها نص وجرّب تاني.';
    if (err && err.message === 'lib') payrollErr = 'مش قادر أحمّل قارئ الـPDF. اتأكد إنك متصل بالنت مرة واحدة على الأقل وجرّب تاني.';
  }
  payrollBusy = false;
  render(false);
});

