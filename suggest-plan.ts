// suggest-plan: يقترح خطة شهرية من أرقام العيلة الحقيقية (Gemini).
// بياخد ملخص أرقام بس — مفيش أسماء ولا تفاصيل شخصية.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// الأقوى الأول. لو مش متاح على الخطة المجانية أو رجّع خطأ، ننزل لللي بعده.
const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];

const RULES = `انت مستشار مالي مصري بتساعد عيلة تحدد خطة شهرية واقعية لمصاريفها.
هتوصلك أرقام العيلة في JSON. مهمتك: تحدد سقف شهري لكل قسم، بحيث الخطة تكون قابلة للتنفيذ فعلاً وتوفر فلوس حقيقية.

قواعد لازم تلتزم بيها:
1. السقف بالجنيه المصري، عدد صحيح، من مضاعفات 50.
2. سقف أي قسم ما يكونش أقل من 80% من اللي اتصرف فيه في آخر 30 يوم (يعني مش رقم خيالي).
3. لو قسم صرفه عالي بزيادة عن باقي الأقسام أو عن الشهر اللي فات، اقترح سقف يقلل الهدر بالتدريج، مش قطع مفاجئ.
4. لو الدخل معروف: إجمالي السقوف + المتكرر لازم يفضل أقل من 90% من الدخل، عشان يفضل توفير حقيقي.
5. لو الدخل مش معروف (income_monthly = 0): ما تخترعش رقم توفير، وركّز على السقوف بس.
6. سبب مختصر لكل سقف بالعامية المصرية، ويذكر رقم حقيقي من البيانات (مثلاً: صرفت 2400 في آخر 30 يوم، فالسقف 2000).
7. من 2 لـ 3 خطوات عملية محددة توفر فلوس فعلاً (مش كلام عام زي "قلل المصاريف").
8. ممنوع أي أسماء أشخاص أو تفاصيل شخصية في الكلام.
9. ارجع JSON بس، بالشكل ده بالظبط:
{"caps":[{"name":"البيت","cap":2800,"reason":"..."}],"why":["جملة","جملة"],"steps":["خطوة","خطوة"]}`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

async function callModel(model: string, key: string, prompt: string) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
  try {
    const r = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 1400, responseMimeType: "application/json" },
      }),
    });
    if (!r.ok) return { ok: false, status: r.status, body: (await r.text()).slice(0, 300) };
    const d = await r.json();
    const text = (d?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
    return { ok: true, text };
  } catch (e) {
    return { ok: false, status: 0, body: String(e).slice(0, 200) };
  }
}

function parseJsonLoose(raw: string) {
  const s = String(raw || "").replace(/^```json\s*/i, "").replace(/^```\s*/, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(s); } catch (_) {}
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (_) {} }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const t0 = Date.now();
  try {
    const body = await req.json();
    const summary = body && body.summary;
    if (!summary || typeof summary !== "object") return json({ error: "no_summary" }, 400);
    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "no_key" }, 500);
    const prompt = RULES + "\n\nأرقام العيلة:\n" + JSON.stringify(summary);
    if (body.probe) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`);
      const t = await r.text();
      let names: any = t.slice(0, 400);
      try {
        const parsed = JSON.parse(t);
        names = (parsed.models || []).map((m: any) => m.name.replace("models/", "") + " [" + (m.supportedGenerationMethods || []).join(",") + "]");
      } catch (_) {}
      return json({ probe: true, status: r.status, names });
    }
    const tried: string[] = [];
    const errors: any[] = [];
    for (const m of MODELS) {
      if (Date.now() - t0 > 30000) break;
      tried.push(m);
      const res = await callModel(m, key, prompt);
      if (!res.ok) { errors.push({ m, status: (res as any).status, body: (res as any).body }); continue; }
      const parsed = parseJsonLoose(res.text);
      if (parsed && Array.isArray(parsed.caps) && parsed.caps.length) {
        return json({ model: m, plan: parsed });
      }
    }
    return json({ error: "no_model", tried, errors }, 502);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
