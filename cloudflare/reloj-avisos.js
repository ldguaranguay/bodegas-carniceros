// Reloj de avisos (Cloudflare Worker, plan gratis).
// Cron en Cloudflare: "* * * * *" (cada minuto). Pide a GitHub que corra el vigilante de avisos;
// el vigilante decide por la hora si además manda los recordatorios (21:00, 06:00 y 07:00 Ecuador).
// Necesita la variable secreta GH_TOKEN: token de GitHub con permiso "Actions: lectura y escritura" solo en este repositorio.
const URL = "https://api.github.com/repos/ldguaranguay/bodegas-carniceros/actions/workflows/avisos.yml/dispatches";
export default {
  async scheduled(event, env, ctx) {
    const modo = event.cron === "*/5 * * * *" ? "cambios" : "recordatorio";
    const r = await fetch(URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "reloj-avisos" },
      body: JSON.stringify({ ref: "main", inputs: { modo } })
    });
    console.log(modo, r.status, r.status === 204 ? "ok" : await r.text());
  },
  async fetch() { return new Response("Reloj de avisos activo"); }
};
