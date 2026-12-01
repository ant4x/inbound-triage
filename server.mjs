import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const TOPICS = new Set(["delivery", "pricing", "other"]);
const MODEL_TIMEOUT_MS = 300;
const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

const html = await readFile(new URL("./index.html", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readText(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    const { text } = JSON.parse(Buffer.concat(chunks).toString("utf8")) ?? {};
    return typeof text === "string" && text.trim() ? text : null;
  } catch {
    return null;
  }
}

function parseModelOutput(raw) {
  try {
    const { topic, draft } = JSON.parse(raw);
    if (!TOPICS.has(topic) || typeof draft !== "string" || !draft.trim()) return null;
    return { topic, draft: draft.trim() };
  } catch {
    return null;
  }
}

function withTimeout(call) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Model timed out after ${MODEL_TIMEOUT_MS} ms`));
    }, MODEL_TIMEOUT_MS);
  });
  return Promise.race([call(controller.signal), timeout]).finally(() => clearTimeout(timer));
}

export async function triage(text, ai = classify) {
  try {
    const raw = await withTimeout((signal) => ai(text, { signal }));
    const result = parseModelOutput(raw);
    if (result) return { status: "ready", ...result };
    console.warn("Model output rejected:", raw);
  } catch (error) {
    console.warn("Model call failed:", error.message);
  }
  return MANUAL_REVIEW;
}

export function createApp() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      const text = await readText(request);
      if (!text) return json(response, 400, { status: "invalid_input" });
      json(response, 200, await triage(text));
    } catch {
      json(response, 500, { status: "server_error" });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
