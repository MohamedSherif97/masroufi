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

  // بعض مولّدات الـPDF (زي كروم) بتخزّن العربي في صور الحروف المنفصلة وبترتيب الشاشة
  // (من الشمال لليمين)، فالقراءة بتطلع مقلوبة: «ﺐﺗﺮﻣ نﺎﻴﺑ» بدل «بيان مرتب».
  // بنصلّحها بس لما نشوف صور الحروف (U+FB50–FDFF / U+FE70–FEFF) — الورق اللي متخزّن
  // بترتيب منطقي عادي (وورد) مالوش صور حروف، فمش بنلمسه.
  function payrollVisualArabic(s) {
    return /[\uFB50-\uFDFF\uFE70-\uFEFF]/.test(String(s || ''));
  }
  // بنقلب ترتيب المقاطع (مش حروف جوّه المقطع): كروم بيكتب المسافة بين الكلمتين
  // جوّه مقطع واحد، فقلب الحروف كان بيبدّل الحرفين اللي حوالين المسافة ويطلّع
  // «التأميناا تلاجتماعية». بقلب ترتيب المقاطع بس، المقطع بيفضل زي ما هو.
  function payrollUnvisualSegs(segs) {
    // بنحوّل السطر لتوكنات: كل مقطع توكن، والمسافة اللي بين المقاطع توكن لوحدها،
    // وبعدين بنقلب ترتيب التوكنات بس — فالمسافات تفضل في مكانها الصح.
    var toks = [], prev = null;
    (segs || []).forEach(function (sg) {
      if (prev && (sg.x - (prev.x + (prev.w || 0))) > 1.2) toks.push(' ');
      toks.push(sg.s);
      prev = sg;
    });
    var t = toks.reverse().join('');
    try { if (t.normalize) t = t.normalize('NFKC'); } catch (_) {}
    return t.replace(/\s+/g, ' ').trim();
  }
  function payrollLabelText(l) {
    var segs = (l && l.segs) || [];
    var t = segsText(segs);
    return payrollVisualArabic(t) ? payrollUnvisualSegs(segs) : t;
  }
  // بيفصل اسم البند عن المبلغ: المبلغ هو الرقم اللي على اليمين (أو آخر رقم في السطر)
  function payrollSplit(l, pageWidth) {
    var segs = (l && l.segs) ? l.segs.slice() : [];
    var rightEdge = (pageWidth || 595) * 0.5;
    var amtIdx = -1;
    // المبلغ على يمين السطر — ده شكل الورقة الإنجليزي، وليه الأولوية
    for (var i = segs.length - 1; i >= 0; i--) {
      var t = payrollLatinDigits(segs[i].s).trim();
      if (t && PURE_NUM.test(t) && segs[i].x >= rightEdge) { amtIdx = i; break; }
    }
    // ورقة عربي RTL: البند على اليمين والمبلغ على الشمال — أول رقم من الشمال هو المبلغ
    if (amtIdx < 0) {
      for (var j = 0; j < segs.length; j++) {
        var tj = payrollLatinDigits(segs[j].s).trim();
        if (tj && PURE_NUM.test(tj)) { amtIdx = j; break; }
      }
    }
    var amount = null, labelSegs = segs;
    if (amtIdx >= 0) {
      amount = payrollNum(segs[amtIdx].s);
      labelSegs = segs.filter(function (_, idx) { return idx !== amtIdx; });
    }
    var rawLabel = segsText(labelSegs);
    var label = (payrollVisualArabic(rawLabel) ? payrollUnvisualSegs(labelSegs) : rawLabel)
      .replace(/\s*:\s*$/, '').replace(/^[:\s]+/, '').trim();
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

  // أسماء الشهور بالعربي زي ما بتتكتب في بيان المرتب
  var AR_MONTH_NUM = {
    'يناير':1,'فبراير':2,'مارس':3,'ابريل':4,'أبريل':4,'مايو':5,'يونيو':6,'يونيه':6,
    'يوليو':7,'يوليه':7,'اغسطس':8,'أغسطس':8,'سبتمبر':9,'اكتوبر':10,'أكتوبر':10,
    'نوفمبر':11,'ديسمبر':12
  };

  function payrollPeriod(text) {
    var t = String(text || '');
    var m = t.match(/([A-Za-z]+)\s+(\d{4})/);
    if (m) {
      var idx = ['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(m[1].toLowerCase());
      if (idx >= 0) {
        var mm = String(idx + 1); if (mm.length < 2) mm = '0' + mm;
        return { key: m[2] + '-' + mm, label: AR_MONTHS[m[1].toLowerCase()] + ' ' + m[2], month: idx + 1, year: Number(m[2]) };
      }
    }
    var y = t.match(/\b(19|20)\d{2}\b/);
    if (!y) return null;
    for (var name in AR_MONTH_NUM) {
      if (new RegExp('(^|\\s)' + name + '(\\s|$)').test(t)) {
        var num = AR_MONTH_NUM[name];
        var m2 = String(num); if (m2.length < 2) m2 = '0' + m2;
        return { key: y[0] + '-' + m2, label: name + ' ' + y[0], month: num, year: Number(y[0]) };
      }
    }
    return null;
  }

  // أسماء الإجماليات زي ما بتتكتب في إيصالات حقيقية (إنجليزي وعربي).
  // الصافي أول واحد عن قصد: «Total Net Pay» لازم يتقرأ صافي، مش إجمالي.
  // أي صيغة جديدة تتضاف هنا، مش في عينة الاختبار.
  var TOTALS = [
    [/^(net\b|total\s*net\b|take[\s-]*home|th\s+take\s*home|صافي|الصافي|المبلغ\s*الصافي)/i, 'net'],
    [/^(total\s*(earnings|income|salary|gross)|gross\s*(salary|pay|earnings|income)\b|total\s*gross\b|إجمالي\s*(الاستحقاقات|الدخل|المرتب|الراتب|المستحقات)|اجمالي\s*(الاستحقاقات|الدخل|المرتب|الراتب)|مجموع\s*(الاستحقاقات|الدخل))/i, 'totalEarnings'],
    [/^(total\s*deductions?\b|إجمالي\s*(الخصومات|الخصم)|اجمالي\s*(الخصومات|الخصم)|مجموع\s*(الخصومات|الخصم))/i, 'totalDeductions'],
    [/^(advance\s*received|سلفة|سلفه)/i, 'advance'],
    [/^(amount\s*due|المبلغ\s*المستحق)/i, 'amountDue']
  ];

  // اسم شبيه بالصافي. لو ظهر جوه الخصومات أو الدخل يبقى القارئ مش متأكد، ولازم تحذير.
  var NET_LIKE = /(^|\s)(net|take[\s-]*home|th\s+take\s*home|صافي|الصافي)(\s|$)/i;

  // القارئ نفسه: بياخد السطور ويرجّع شهر مرتب كامل
  function payrollParse(lines, pageWidth) {
    var rec = {
      period: null, header: {}, earnings: [], deductions: [], totals: {},
      zeros: 0, warnings: [], keptEarnings: 0, keptDeductions: 0
    };
    var section = 'header';
    var seenEarnings = false, seenDeductions = false;

    (lines || []).forEach(function (l) {
      var text = payrollLabelText(l);
      if (!text) return;
      var low = text.toLowerCase();

      if (/^salary\s+details\s+for\b/i.test(low)) {
        var per = payrollPeriod(text);
        if (per) rec.period = per;
        return;
      }
      // ورقة عربي من غير العنوان الإنجليزي: بنلقط الشهر والسنة من أول سطر فيهم
      if (rec.period == null) {
        var per2 = payrollPeriod(text);
        if (per2) { rec.period = per2; return; }
      }
      if (low === 'earnings' || low === 'earning' || /^earnings\s*:?$/.test(low) || /^(الاستحقاقات|المستحقات)\s*:?$/.test(low)) { section = 'earnings'; seenEarnings = true; return; }
      if (low === 'deductions' || low === 'deduction' || /^deductions\s*:?$/.test(low) || /^(الخصومات|الخصم|المستقطعات)\s*:?$/.test(low)) { section = 'deductions'; seenDeductions = true; return; }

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

    // شبكة أمان: بند اسمه شبيه بالصافي اتسجل بند عادي = القارئ مش عارف يقرا الورقة.
    // لو الصافي نفسه لسه مش معروف، بناخده من البند ده بدل ما يسجّل خصم ويسكت.
    var netLikeDed = rec.deductions.filter(function (x) { return NET_LIKE.test(String(x.name || '').trim()); });
    var netLikeEarn = rec.earnings.filter(function (x) { return NET_LIKE.test(String(x.name || '').trim()); });
    if (netLikeDed.length) {
      if (rec.totals.net == null) {
        var promoted = Math.round(netLikeDed.reduce(function (a, x) { return a + x.amount; }, 0) * 100) / 100;
        rec.totals.net = promoted;
        rec.deductions = rec.deductions.filter(function (x) { return netLikeDed.indexOf(x) < 0; });
        rec.warnings.push('البند «' + netLikeDed[0].name + '» في الخصومات شكله صافي المرتب مش خصم، فاتقرأ كصافي (' + promoted + '). راجع الورقة.');
      } else {
        rec.warnings.push('البند «' + netLikeDed[0].name + '» في الخصومات شكله صافي المرتب مش خصم — راجع الورقة.');
      }
    }
    if (netLikeEarn.length) rec.warnings.push('البند «' + netLikeEarn[0].name + '» في الدخل شكله صافي المرتب مش دخل — راجع الورقة.');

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

    // صافي صفر أو سالب: مفيش دخل هيتسجل، فلازم يبان للمستخدم إن ده مش طبيعي
    if (!(Number(rec.totals.net) > 0))
      rec.warnings.push('الصافي طلع ' + rec.totals.net + ' (مش موجب) — مفيش دخل هيتسجل، راجع الورقة قبل ما تحفظ.');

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
var payrollIncomeAsk = null;    // الشهر ده فيه دخل متسجل — مستني قراره
var payrollIncomeOrphan = null; // ورقة اتمسحت ودخلها لسه في السجل
var payrollIncomeDateAsk = null; // بنسأله: الفلوس نزلت امتى؟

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
// ---------- ربط الصافي بدخل الشهر ----------
// قاعدة محمد (٢٤ ديسمبر ٢٠٢٦): الصافي هو دخل الشهر. الخصومات بتظهر تفصيل على كارت الشهر
// ومش بتتسجل مصاريف — الفلوس دي ما وصلتش إيده، فحسابها تاني بيخصمها مرتين.
function payrollIncomeInMonth(fam, monthKey) {
  return ((fam && fam.tx) || []).filter(function (t) {
    return t && !t.deletedAt && t.type === 'in' && String(t.date || '').slice(0, 7) === monthKey;
  });
}
// الدخل بيتسجل أول يوم في شهر الورقة. لو الشهر لسه مجاش، بنسجله النهاردة.
function payrollIncomeDate(monthKey) {
  var d = String(monthKey || '') + '-01';
  if (!/^\d{4}-\d{2}-01$/.test(d)) return today();
  return d > today() ? today() : d;
}
function payrollIncomeDay(date) {
  try { if (typeof dlLat === 'function') return dlLat(date); } catch (_) {}
  return date;
}
// تاريخ الدخل الافتراضي: النهاردة كل مرة — مفيش يوم ثابت، المرتب مش بينزل في نفس اليوم كل شهر
function payrollDefaultIncomeDate() { return today(); }
function payrollIncomeDesc(t) {
  return (t.src ? esc(t.src) + ' ' : '') + prMoney((Number(t.amountP) || 0) / 100) +
    (t.date ? ' في ' + esc(payrollIncomeDay(t.date)) : '');
}
// بيسجل دخل بالشكل اللي التطبيق بيسجل بيه المرتب عادةً (نفس حقول المرتب، ونفس طابور الرفع)
async function payrollAddIncome(fam, amountP, date, note) {
  var mem = (fam.members && fam.members[0]) || null;
  var idem = uuid(), txId = uuid();
  var tx = {
    id: txId, idempotencyKey: idem, type: 'in', amountP: amountP,
    mem: mem ? mem.name : '', date: date, note: note, ts: Date.now(),
    sal: true, startsPeriod: true, src: 'مرتب', syncStatus: 'synced'
  };
  if (state.mode === 'cloud' && sb && state.cloudFamily) {
    var cloudRow = {
      family_id: fam.id, type: 'in', amount_piasters: amountP,
      category_id: null, subcategory_id: null,
      category_name_override: null, subcategory_name_override: null,
      member_id: mem ? mem.id : null, tx_date: date, note: note,
      is_salary: true, starts_new_period: true, income_source: 'مرتب',
      idempotency_key: idem,
      created_by: state.cloudUser && state.cloudUser.id, updated_by: state.cloudUser && state.cloudUser.id
    };
    var queue = function () {
      tx.syncStatus = 'pending';
      state.syncQueue.push({ idempotencyKey: idem, cloudRow: cloudRow });
      if (typeof applyPendingTx === 'function') applyPendingTx(fam, tx, null); else fam.tx.unshift(tx);
      saveCache();
      if (state.online) { try { flushCloudQueue(); } catch (_) {} }
      return { id: txId };
    };
    if (!state.online || !(state.cloudUser && state.cloudUser.id)) return queue();
    var upErr = null, r = null;
    try {
      r = await withNetTimeout(sb.from('transactions')
        .upsert(cloudRow, { onConflict: 'family_id,idempotency_key' }).select('id'), 15000);
    } catch (e) { upErr = e; }
    upErr = upErr || (r && r.error) || ((!r || !Array.isArray(r.data) || !r.data.length) ? { code: 'NO_ROWS' } : null);
    if (upErr) {
      if (upErr.code === 'NO_ROWS') return { blocked: true };
      if (isNetworkError(upErr) || upErr.name === 'TimeoutError') return queue();
      return { error: upErr.message || '' };
    }
    tx.id = (r.data[0] && r.data[0].id) || txId;
    fam.tx.push(tx);
    saveCache();
    try { await syncFromSupabase(); } catch (_) {}
    return { id: tx.id };
  }
  fam.tx.push(tx);
  saveCache();
  return { id: txId };
}
async function payrollRemoveIncome(fam, txId, amountP) {
  try {
    var res = await removePaidExpense(fam, txId, Number(amountP) || 0);
    return res || { ok: false, reason: 'error' };
  } catch (_) { return { ok: false, reason: 'error' }; }
}
// mode: 'new' (مفيش دخل) · 'replace' (نستبدل اللي موجود) · 'keep' (نسيب القديم)
async function payrollWriteMonth(fam, rec, mode, existing, incomeDate) {
  var key = rec.key;
  var date = (incomeDate && /^\d{4}-\d{2}-\d{2}$/.test(incomeDate)) ? incomeDate : payrollIncomeDate(key);
  var net = Number(rec.totals && rec.totals.net) || 0;
  var amountP = Math.round(net * 100);
  var line = 'اتحفظ شهر ' + rec.label;

  if (mode === 'replace' && existing && existing.length) {
    for (var i = 0; i < existing.length; i++) {
      var res = await payrollRemoveIncome(fam, existing[i].id, existing[i].amountP);
      if (!res.ok) {
        payrollErr = 'مقدرتش أمسح الدخل القديم — مفيش حاجة اتغيرت. جرّب تاني.';
        render(false);
        return false;
      }
    }
  }

  var added = null;
  if (mode !== 'keep' && amountP > 0) {
    added = await payrollAddIncome(fam, amountP, date, 'مرتب ' + rec.label);
    if (!added || added.blocked || added.error) {
      payrollErr = 'اتحفظت الورقة بس الدخل مش اتسجل (' + (added && added.blocked ? 'الحساب في وضع قراءة بس' : 'مشكلة في الحفظ') + '). جرّب تحفظ الشهر تاني.';
      added = null;
    }
  }

  var data = payrollOf(fam);
  var prevRec = (data.months || []).find(function (m) { return m.key === key; }) || null;
  data.months = (data.months || []).filter(function (m) { return m.key !== key; });
  // في حالة «سيب القديم» بنحتفظ برابط الدخل القديم، عشان لو مسح الشهر بعدين نقوله إنه لسه موجود
  rec.incomeTxId = added && added.id ? added.id : (mode === 'keep' ? ((prevRec && prevRec.incomeTxId) || null) : null);
  rec.incomeAmountP = added ? amountP : (mode === 'keep' ? ((prevRec && prevRec.incomeAmountP) || 0) : 0);
  rec.incomeDate = added ? date : (mode === 'keep' ? ((prevRec && prevRec.incomeDate) || null) : null);
  data.months.push(rec);
  payrollPersist(fam, data);
  payrollPending = null;
  payrollIncomeAsk = null;
  payrollIncomeDateAsk = null;
  payrollOpenKey = key;
  render(false);

  if (mode === 'keep') toast(line + ' — الدخل القديم زي ما هو', 'ok');
  else if (!added && amountP <= 0) toast(line + ' — الصافي مش موجب فمفيش دخل اتسجل', 'ok');
  else if (!added) toast(line + ' — الدخل مش اتسجل', 'err');
  else if (mode === 'replace') toast(line + ' — والدخل اتغير لـ ' + prMoney(net) + ' في ' + payrollIncomeDay(date), 'ok');
  else toast(line + ' — والصافي ' + prMoney(net) + ' اتسجل دخل في ' + payrollIncomeDay(date), 'ok');
  return true;
}
async function payrollSaveMonth() {
  if (!payrollPending) return;
  if (typeof readOnlyNow === 'function' && readOnlyNow()) { toast(roMsg(), 'err'); return; }
  var fam = activeFamily();
  var rec = payrollPending;
  var existing = payrollIncomeInMonth(fam, rec.key);
  if (existing.length) { payrollIncomeAsk = { rec: rec, existing: existing }; render(false); return; }
  payrollErr = '';
  // الصافي مش موجب؟ مفيش دخل هيتسجل، فمفيش لزوم نسأل عن التاريخ
  if (!(Number(rec.totals && rec.totals.net) > 0)) { await payrollWriteMonth(fam, rec, 'new', null); return; }
  payrollIncomeDateAsk = { rec: rec, mode: 'new', existing: null, date: payrollDefaultIncomeDate() };
  render(false);
}
// تأكيد الحفظ بعد ما يختار تاريخ نزول الفلوس
async function payrollConfirmSaveWithDate() {
  var ask = payrollIncomeDateAsk;
  if (!ask) return;
  var el = document.getElementById('payrollIncomeDate');
  var v = el ? String(el.value || '') : String(ask.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    payrollErr = 'اختار تاريخ الفلوس نزلت فيه.';
    render(false);
    return;
  }
  ask.date = v;
  if (v > today()) {
    payrollErr = 'التاريخ ده لسه مجاش — اختار اليوم اللي الفلوس نزلت فيه فعلًا.';
    render(false);
    return;
  }
  payrollErr = '';
  payrollIncomeDateAsk = null;
  await payrollWriteMonth(activeFamily(), ask.rec, ask.mode, ask.existing, v);
}
function payrollDeleteMonth(key) {
  if (typeof readOnlyNow === 'function' && readOnlyNow()) { toast(roMsg(), 'err'); return; }
  var fam = activeFamily(), data = payrollOf(fam);
  var gone = (data.months || []).find(function (m) { return m.key === key; });
  data.months = (data.months || []).filter(function (m) { return m.key !== key; });
  payrollDelKey = null;
  payrollPersist(fam, data);
  // الدخل اللي اتسجل من الورقة مش بيتمسح معاها — بنقوله إنه لسه موجود ونسأله
  payrollIncomeOrphan = null;
  if (gone && gone.incomeTxId) {
    var t = (fam.tx || []).find(function (x) { return x.id === gone.incomeTxId && !x.deletedAt; });
    if (t) payrollIncomeOrphan = { txId: t.id, amountP: Number(t.amountP) || 0, date: t.date, label: gone.label };
  }
  render(false);
  toast(gone ? ('اتمسح ' + gone.label) : 'اتمسح', 'ok');
}

// أرقام الأرشيف: أعلى/أقل شهر، أعلى خصومات، والمتوسط — من الشهور المحفوظة بس
function payrollArchiveStatsHtml(months) {
  if (!months || !months.length) return '';
  var rows = months.map(function (m) {
    var t = m.totals || {};
    return {
      label: m.label || m.key,
      net: Number(t.net) || 0,
      ded: (t.totalDeductions != null) ? Number(t.totalDeductions)
        : (m.deductions || []).reduce(function (a, d) { return a + (Number(d.amount) || 0); }, 0)
    };
  });
  if (rows.length === 1) {
    return '<div class="card"><h2>📊 الأرقام</h2>' +
      '<div class="li" style="padding:0"><span class="sp"><b>صافي ' + esc(rows[0].label) + '</b></span>' +
      '<b style="color:var(--g);font-variant-numeric:tabular-nums">' + prMoney(rows[0].net) + '</b></div>' +
      '<div class="mut" style="margin-top:8px;line-height:1.7">لسه شهر واحد محفوظ. أول ما يبقى فيه شهر تاني، هتلاقي هنا أعلى شهر وأقل شهر وأعلى خصومات والمتوسط.</div></div>';
  }
  var top = rows[0], low = rows[0], maxDed = rows[0], sum = 0;
  rows.forEach(function (m) {
    if (m.net > top.net) top = m;
    if (m.net < low.net) low = m;
    if (m.ded > maxDed.ded) maxDed = m;
    sum += m.net;
  });
  var avg = sum / rows.length;
  var row = function (label, sub, val, color) {
    return '<div class="li" style="padding:8px 0;border-top:1px solid var(--line)"><span class="sp"><b>' + label + '</b>' +
      '<div class="mut" style="font-size:11.5px">' + esc(sub) + '</div></span>' +
      '<b style="font-variant-numeric:tabular-nums;color:' + color + '">' + prMoney(val) + '</b></div>';
  };
  return '<div class="card"><h2>📊 الأرقام</h2>' +
    row('أعلى شهر', top.label, top.net, 'var(--g)') +
    row('أقل شهر', low.label, low.net, 'var(--r)') +
    row('أعلى خصومات', maxDed.label, maxDed.ded, 'var(--r)') +
    row('المتوسط', 'على ' + num(rows.length, 0) + ' شهور', avg, 'var(--tx)') +
    '</div>';
}

// كارت الملخص: إجمالي خصومات المرتب — عرض بس، مش داخل في المصاريف ولا الرصيد
function payrollDeductionsCard(fam) {
  var data = payrollOf(fam);
  var months = (data && data.months) || [];
  if (!months.length) return '';
  var cur = today().slice(0, 7);
  var m = null;
  for (var i = 0; i < months.length; i++) { if (months[i].key === cur) { m = months[i]; break; } }
  var isCur = !!m;
  if (!m) m = months[0];
  var t = m.totals || {};
  var total = (t.totalDeductions != null) ? Number(t.totalDeductions)
    : (m.deductions || []).reduce(function (a, d) { return a + (Number(d.amount) || 0); }, 0);
  if (!(total > 0)) return '';
  return '<div class="card">' +
    '<h2>💵 خصومات المرتب — ' + esc(m.label) + '</h2>' +
    '<div class="li" style="padding:0"><span class="sp"><b>الإجمالي اللي اتخصم</b></span>' +
    '<b style="color:var(--r);font-variant-numeric:tabular-nums">' + prMoney(total) + '</b></div>' +
    '<div class="mut" style="margin-top:8px;line-height:1.7">اتخصم من المرتب قبل ما يوصلك، فمش محسوب مصاريف' +
    (isCur ? '' : ' — ده آخر شهر متحفظ') + '.</div>' +
    '</div>';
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

  // ٠) قرار الدخل: الشهر ده فيه دخل متسجل بالفعل
  if (payrollIncomeAsk) {
    var askEx = payrollIncomeAsk.existing, askRec = payrollIncomeAsk.rec;
    h += '<div class="card" style="border:2px solid var(--w)">' +
      '<h2>الشهر ده فيه دخل متسجل</h2>' +
      '<div class="mut" style="line-height:1.8">المسجل: ' + askEx.map(payrollIncomeDesc).join(' · ') +
      '<br>والورقة بتقول الصافي ' + prMoney(askRec.totals && askRec.totals.net) + '.</div>' +
      '<button type="button" class="go" id="payrollIncomeReplace" style="margin-top:10px">استبدله بصافي الورقة</button>' +
      '<button type="button" class="btn-sec" id="payrollIncomeKeep" style="margin-top:8px;width:100%">سيب القديم واحفظ الشهر بس</button>' +
      '<button type="button" class="btn-sec" id="payrollIncomeCancel" style="margin-top:8px;width:100%">إلغاء</button>' +
      '</div>';
  }

  // ٠) دخل ورقة اتمسحت: لسه في السجل
  if (payrollIncomeOrphan) {
    var orp = payrollIncomeOrphan;
    h += '<div class="card">' +
      '<h2>الدخل لسه موجود</h2>' +
      '<div class="mut" style="line-height:1.8">ورقة ' + esc(orp.label) + ' اتمسحت، بس الدخل اللي اتسجل منها لسه في السجل: ' +
      prMoney((Number(orp.amountP) || 0) / 100) + (orp.date ? ' في ' + esc(payrollIncomeDay(orp.date)) : '') + '.</div>' +
      '<button type="button" class="btn-no" id="payrollIncomeDel" style="margin-top:10px">امسح الدخل كمان</button>' +
      '<button type="button" class="btn-sec" id="payrollIncomeKeepIt" style="margin-top:8px;width:100%">سيبه</button>' +
      '</div>';
  }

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
      (payrollIncomeDateAsk
        ? '<div style="margin-top:12px"><label for="payrollIncomeDate" style="font-weight:700;font-size:13px">الفلوس نزلت امتى؟</label>' +
          '<input id="payrollIncomeDate" type="date" max="' + today() + '" value="' + esc(payrollIncomeDateAsk.date) + '">' +
          '<div class="mut" style="margin-top:6px;line-height:1.7">التاريخ ده هو تاريخ الدخل في السجل. شهر الورقة بيفضل ' + esc(r.label) + '.</div>' +
          '<button type="button" class="go" id="payrollIncomeDateGo" style="margin-top:10px">احفظ شهر ' + esc(r.label) + '</button>' +
          '<button type="button" class="btn-sec" id="payrollIncomeDateCancel" style="margin-top:8px;width:100%">إلغاء</button></div>'
        : '<button type="button" class="go" id="payrollSave" style="margin-top:12px">احفظ شهر ' + esc(r.label) + '</button>' +
          '<button type="button" class="btn-sec" id="payrollCancel" style="margin-top:8px;width:100%">إلغاء</button>') +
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

  // ٣.٥) أرقام الأرشيف فوق الشهور
  h += payrollArchiveStatsHtml(months);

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
  if (b.id === 'payrollCancel') { payrollPending = null; payrollErr = ''; payrollIncomeDateAsk = null; render(false); return; }
  if (b.id === 'payrollIncomeDateGo') { payrollConfirmSaveWithDate(); return; }
  if (b.id === 'payrollIncomeDateCancel') { payrollIncomeDateAsk = null; render(false); return; }
  if (b.id === 'payrollIncomeReplace') {
    var a1 = payrollIncomeAsk; if (!a1) return;
    payrollIncomeAsk = null;
    payrollIncomeDateAsk = { rec: a1.rec, mode: 'replace', existing: a1.existing, date: payrollDefaultIncomeDate() };
    render(false);
    return;
  }
  if (b.id === 'payrollIncomeKeep') {
    var a2 = payrollIncomeAsk; if (!a2) return;
    payrollIncomeAsk = null;
    payrollWriteMonth(activeFamily(), a2.rec, 'keep', a2.existing);
    return;
  }
  if (b.id === 'payrollIncomeCancel') { payrollIncomeAsk = null; render(false); return; }
  if (b.id === 'payrollIncomeKeepIt') { payrollIncomeOrphan = null; render(false); toast('الدخل سايب زي ما هو', 'ok'); return; }
  if (b.id === 'payrollIncomeDel') {
    var orp2 = payrollIncomeOrphan; if (!orp2) return;
    payrollIncomeOrphan = null;
    render(false);
    payrollRemoveIncome(activeFamily(), orp2.txId, orp2.amountP).then(function (res) {
      render(false);
      toast(res && res.ok ? 'اتمسح الدخل كمان' : 'مقدرتش أمسح الدخل — جرّب من السجل', res && res.ok ? 'ok' : 'err');
    });
    return;
  }
  if (d.payrollOpen) { payrollOpenKey = (payrollOpenKey === d.payrollOpen) ? null : d.payrollOpen; render(false); return; }
  if (d.payrollDel) { payrollDelKey = d.payrollDel; render(false); return; }
  if (d.payrollDelgo) { payrollDeleteMonth(d.payrollDelgo); return; }
  if (d.payrollDelno) { payrollDelKey = null; render(false); return; }
});

document.addEventListener('change', function (e) {
  if (e.target && e.target.id === 'payrollIncomeDate' && payrollIncomeDateAsk) {
    var dv = String(e.target.value || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(dv)) payrollIncomeDateAsk.date = dv;
  }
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

