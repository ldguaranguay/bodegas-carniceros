// Motor del asistente de la app Carniceros (Cloudflare Worker + Workers AI, plan gratis).
// Solo pasa la conversación al modelo; las instrucciones viven en la app (index.html, assistPrompt),
// así se pueden mejorar publicando la app, sin tocar Cloudflare. No guarda nada.
// Binding necesario: AI (Workers AI).
// Si llega "audio" (base64 de la grabación del teléfono), lo transcribe con Whisper y devuelve {text}.
const ORIGINS = ["https://ldguaranguay.github.io", "http://localhost:8765"];
const MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/openai/gpt-oss-120b", "@cf/openai/gpt-oss-20b", "@cf/qwen/qwen3-30b-a3b-fp8", "@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/mistralai/mistral-small-3.1-24b-instruct"];
const H = o => ({ "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0], "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Content-Type": "application/json; charset=utf-8" });
const J = (o, x, s) => new Response(JSON.stringify(x), { status: s || 200, headers: H(o) });
function textOf(r) {
  if (typeof r === "string") return r;
  if (r && typeof r.response === "string") return r.response;
  if (r && r.response && typeof r.response === "object") return JSON.stringify(r.response);
  if (r && r.choices && r.choices[0]) return r.choices[0].message.content;
  if (r && Array.isArray(r.output)) { for (const x of r.output) if (x.type === "message") for (const c of x.content || []) if (c.text) return c.text; }
  return JSON.stringify(r);
}
export default {
  async fetch(req, env) {
    const o = req.headers.get("Origin") || "";
    if (req.method === "OPTIONS") return new Response(null, { headers: H(o) });
    if (req.method !== "POST") return J(o, { ok: true });
    if (!ORIGINS.includes(o)) return J(o, { error: "origen" }, 403);
    try {
      const b = await req.json();
      if (b.audio) { const a = String(b.audio); if (a.length > 4000000) return J(o, { error: "largo" }, 413); const w = await env.AI.run("@cf/openai/whisper-large-v3-turbo", { audio: a, task: "transcribe", language: "es", vad_filter: true, initial_prompt: String(b.prompt || "").slice(0, 600) }); return J(o, { text: (w && w.text || "").trim() }); }
      const model = MODELS.includes(b.model) ? b.model : MODELS[0];
      const sys = String(b.system || "").slice(0, 12000), text = String(b.text || "").slice(0, 1500);
      if (!text) return J(o, { error: "vacio" }, 400);
      const max = Math.min(+b.max || 1500, 3000);
      let r;
      if (/gpt-oss/.test(model)) r = await env.AI.run(model, { instructions: sys, input: text, reasoning: { effort: b.effort || "low" }, max_output_tokens: max });
      else r = await env.AI.run(model, { messages: [{ role: "system", content: sys }, { role: "user", content: text }], max_tokens: max, temperature: 0.1, ...(b.json ? { response_format: { type: "json_object" } } : {}) });
      return J(o, { text: textOf(r), model });
    } catch (e) {
      const m = String(e && e.message || e);
      return J(o, { error: /neuron|limit|quota|429|capacity|daily/i.test(m) ? "limite" : "fallo", detail: m.slice(0, 300) }, 502);
    }
  }
};
