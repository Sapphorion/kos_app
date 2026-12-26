// Kos AI helper: estimates meals from a description or photo, and writes recipes.
// The Anthropic API key lives here as a secret, never in the app, so nobody
// using Kos can see it. Only signed-in people can call it, with a daily limit.
//
// Secrets to set in Supabase (Edge Functions, Secrets):
//   ANTHROPIC_API_KEY    required
//   KOS_AI_MODEL         optional, defaults to claude-haiku-5-5
//   KOS_AI_DAILY_LIMIT   optional, AI requests per person per day, defaults to 30
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const MODEL = Deno.env.get("KOS_AI_MODEL") ?? "claude-haiku-5-5";
const DAILY = Number(Deno.env.get("KOS_AI_DAILY_LIMIT") ?? "30");
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Use POST" }, 405);
  if (!KEY) return reply({ error: "The AI key is not set up yet" }, 503);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return reply({ error: "Sign in to use this" }, 401);

  let body: { prompt?: unknown; images?: unknown };
  try { body = await req.json(); } catch { return reply({ error: "Bad request" }, 400); }
  const prompt = typeof body.prompt === "string" ? body.prompt.slice(0, 8000) : "";
  const images = Array.isArray(body.images)
    ? body.images.filter((x): x is string => typeof x === "string" && x.length < 2_000_000 && /^[A-Za-z0-9+/=]+$/.test(x)).slice(0, 2)
    : [];
  if (!prompt) return reply({ error: "Nothing to ask" }, 400);

  const { data: allowed, error: limitError } = await sb.rpc("kos_ai_tick", { daily: DAILY });
  if (limitError) return reply({ error: "Could not check today's limit" }, 500);
  if (!allowed) return reply({ error: "That's all the AI help for today. Try again tomorrow." }, 429);

  const content = [
    ...images.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
    { type: "text", text: prompt },
  ];
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 1500, messages: [{ role: "user", content }] }),
  });
  if (!r.ok) {
    console.error("Anthropic API", r.status, await r.text());
    return reply({ error: "The AI service did not answer" }, r.status === 429 ? 429 : 502);
  }
  const m = await r.json();
  const text = (m.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  return reply({ text });
});
