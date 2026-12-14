import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";
import { registerApiProvider, unregisterApiProviders } from "@earendil-works/pi-ai/compat";

const root = mkdtempSync(join(tmpdir(), "recap-thinking-test-"));
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = root;
mkdirSync(join(root, "session-recap-title"));
const configPath = join(root, "session-recap-title", "config.json");
const sessionFile = join(root, "session.json");
writeFileSync(sessionFile, "");
const { default: factory } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("../index.ts");
const calls = [], bodies = [];
const stream = (model, _context, options) => {
  calls.push(options.reasoning);
  return { result: async () => {
    const payload = { model: model.id, service_tier: "priority" };
    bodies.push(await options.onPayload(payload, model) ?? payload);
    return { content: [{ type: "text", text: JSON.stringify({ title: "验证模型推理强度配置", tasks: [{ title: "验证推理等级", status: "completed", evidence: "a1", evidenceQuote: "任务已经完成" }] }) }], stopReason: "end" };
  } };
};
registerApiProvider({ api: "recap-test-api", stream, streamSimple: stream }, "recap-thinking-test");

async function invoke(thinkingLevel, thinkingLevelMap = { xhigh: "xhigh", max: "max" }, responseSpeed) {
  writeFileSync(configPath, JSON.stringify({ mode: "follow", thinkingLevel, responseSpeed }));
  const handlers = {}, commands = {}, notifications = [];
  const entries = [
    { id: "u1", type: "message", message: { role: "user", content: "请完成任务" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "任务已经完成，所有必要的检查和验证均已执行，并记录了清晰的结果与后续步骤。" } },
  ];
  const pi = {
    registerFlag() {}, registerCommand(name, value) { commands[name] = value.handler; },
    on(name, handler) { handlers[name] = handler; }, getFlag() {}, getSessionName: () => "手动标题",
    setSessionName() {}, appendEntry(customType, data) { entries.push({ type: "custom", customType, data }); },
    events: { emit(channel, event) {
      if (channel !== "pi-web:response-speed-tier:v1") return;
      assert.deepEqual([event.provider, event.modelId], ["recap-test", "fixture"]);
      event.tierOverride = event.mode === "ultrafast" ? "ultrafast" : event.mode === "standard" ? null : undefined;
    } },
  };
  const model = { provider: "recap-test", id: "fixture", api: "recap-test-api", reasoning: true, thinkingLevelMap, contextWindow: 128000, maxTokens: 8192 };
  const ctx = {
    hasUI: true, mode: "rpc", model, thinkingLevel: "medium",
    sessionManager: { getSessionId: () => "fixture", getSessionFile: () => sessionFile, getBranch: () => entries },
    modelRegistry: { getApiKeyAndHeaders: async () => ({ ok: true }) },
    ui: { notify(message) { notifications.push(message); }, setStatus() {}, setWidget() {}, theme: { fg: (value) => value } },
  };
  factory(pi);
  await handlers.session_start({ type: "session_start", reason: "startup" }, ctx);
  await commands.recap("", ctx);
  await handlers.session_shutdown({}, ctx);
  return notifications;
}

test("Recap passes supported levels and its session-following auto to the actual completion", async () => {
  try {
    for (const level of ["max", "xhigh", "off", "auto"]) await invoke(level);
    assert.deepEqual(calls, ["max", "xhigh", undefined, "medium"]);
    const notices = await invoke("max", { xhigh: "xhigh", max: null });
    assert.equal(calls.length, 4);
    assert.match(notices.join(" "), /does not support thinking level max/i);
    await invoke("off", undefined, "ultrafast");
    await invoke("off", undefined, "standard");
    assert.deepEqual(bodies.slice(-2), [{ model: "fixture", service_tier: "ultrafast" }, { model: "fixture" }]);
  } finally {
    unregisterApiProviders("recap-thinking-test");
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    rmSync(root, { recursive: true });
  }
});
