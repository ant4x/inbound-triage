import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";

let server;
let base;

before(async () => {
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function post(body) {
  const response = await fetch(`${base}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { status: response.status, body: await response.json() };
}

const send = (text) => post(JSON.stringify({ text }));
const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

test("valid request returns topic and draft", async () => {
  const { status, body } = await send("Когда будет доставка?");
  assert.equal(status, 200);
  assert.equal(body.status, "ready");
  assert.equal(body.topic, "delivery");
  assert.ok(body.draft.trim());
});

for (const [name, raw] of [
  ["empty string", JSON.stringify({ text: "" })],
  ["whitespace only", JSON.stringify({ text: "   " })],
  ["missing text", JSON.stringify({})],
  ["non-string text", JSON.stringify({ text: 42 })],
  ["broken JSON", "{text:"],
  ["JSON null", "null"],
]) {
  test(`invalid input: ${name} returns 400`, async () => {
    const { status, body } = await post(raw);
    assert.equal(status, 400);
    assert.deepEqual(body, { status: "invalid_input" });
  });
}

for (const tag of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`model failure ${tag} returns manual_review`, async () => {
    const started = Date.now();
    const { status, body } = await send(`Где мой заказ? ${tag}`);
    assert.equal(status, 200);
    assert.deepEqual(body, MANUAL_REVIEW);
    assert.ok(Date.now() - started < 1000, "manager does not wait for a slow model");
  });
}
