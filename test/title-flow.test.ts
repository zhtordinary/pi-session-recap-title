import { mock, test, expect, afterEach, afterAll } from "bun:test";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TEST_ROOT = fs.mkdtempSync(join(tmpdir(), "recap-title-flow-"));
const TEST_AGENT_DIR = join(TEST_ROOT, "agent");
const TEST_CONFIG_DIR = join(TEST_AGENT_DIR, "session-recap-title");
const SESSION_FILE = join(TEST_ROOT, "title-flow-session.json");
const SECOND_SESSION_FILE = join(TEST_ROOT, "title-flow-session-2.json");
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = TEST_AGENT_DIR;
fs.mkdirSync(TEST_CONFIG_DIR, { recursive: true });
fs.writeFileSync(SESSION_FILE, "");
fs.writeFileSync(SECOND_SESSION_FILE, "");
const setThinkingLevel = (thinkingLevel: "auto" | "low") => fs.writeFileSync(`${TEST_CONFIG_DIR}/config.json`, JSON.stringify({ mode: "follow", thinkingLevel }));
setThinkingLevel("low");

type CallKind = "title" | "recap";
type CompletionOptions = {
  signal?: AbortSignal;
  onProviderStreamEvent?: (data: unknown, model: unknown) => void | Promise<void>;
};
let completeSimpleImpl: (signal?: AbortSignal, kind?: CallKind, options?: CompletionOptions) => Promise<unknown>;
let lastPrompt = "";
let lastRecapPrompt = "";
let titleCalls = 0;
let recapCalls = 0;
let currentSessionName: string | undefined;
let widgetLines: string[] | undefined;
let fallbackSpec: string | undefined;
let recapSimpleImpl: (options?: CompletionOptions) => Promise<unknown> = async () => ({
  content: [{ type: "text", text: JSON.stringify({ title: "测试任务流转", tasks: [{ title: "测试任务", status: "active" }] }) }],
  stopReason: "end",
});

mock.module("@earendil-works/pi-ai/compat", () => ({
  completeSimple: (_model: unknown, opts: { messages?: Array<{ content?: Array<{ text?: string }> }> }, options?: CompletionOptions) => {
    const prompt = opts?.messages?.[0]?.content?.[0]?.text ?? "";
    const kind: CallKind = prompt.includes("<conversation-delta>") ? "recap" : "title";
    if (kind === "title") { titleCalls++; lastPrompt = prompt; }
    else { recapCalls++; lastRecapPrompt = prompt; }
    return kind === "recap" ? recapSimpleImpl(options) : completeSimpleImpl(options?.signal, kind, options);
  },
  getModel: () => undefined,
  getApiProvider: () => undefined,
  clampThinkingLevel: (level: string) => level,
  cleanupSessionResources: () => {},
  getSupportedThinkingLevels: () => [],
  isContextOverflow: () => false,
  isRecoverableLength: () => false,
  isRetryableAssistantError: () => false,
  modelsAreEqual: () => false,
  resetApiProviders: () => {},
  stream: () => ({ result: async () => ({}) }),
  streamSimple: () => ({ result: async () => ({}) }),
  setBedrockProviderModule: () => {},
}));

const { default: factory, buildFirstAnswerTitleSource } = await import("../index.ts");

let currentSessionId = "session-1";
let currentSessionFile = SESSION_FILE;
let authImpl: () => Promise<unknown> = async () => ({ ok: true, apiKey: "k", headers: {}, env: {} });
let entries: Array<Record<string, unknown>> = [];
const sessionNames: string[] = [];
const appendedData: Array<{ customType: string; data?: any }> = [];
const TEST_MODEL = { provider: "fixture-primary", id: "fixture-recap", api: "openai-responses", reasoning: true, thinkingLevelMap: { xhigh: "xhigh", max: "max" }, contextWindow: 128000, maxTokens: 8192 };
const FALLBACK_MODEL = { ...TEST_MODEL, provider: "fixture-fallback", id: "fixture-recap-fallback" };

function boot() {
  const handlers: Record<string, (event: unknown, ctx: any) => Promise<unknown> | unknown> = {};
  const commands: Record<string, (args: string, ctx: any) => Promise<unknown>> = {};
  const listeners: Record<string, Array<(event: unknown) => void>> = {};
  const events = {
    on: (name: string, fn: (event: unknown) => void) => { (listeners[name] ??= []).push(fn); return () => { listeners[name] = listeners[name].filter((candidate) => candidate !== fn); }; },
    emit: (name: string, event: unknown) => { for (const fn of listeners[name] ?? []) fn(event); },
  };
  const pi = {
    events,
    registerFlag: () => {},
    registerCommand: (name: string, def: { handler: (args: string, ctx: any) => Promise<unknown> }) => { commands[name] = def.handler; },
    on: (name: string, fn: (event: unknown, ctx: any) => Promise<unknown> | unknown) => { handlers[name] = fn; },
    getFlag: (name: string) => name === "recap-fallback-model" ? fallbackSpec : undefined,
    getSessionName: () => currentSessionName,
    setSessionName: (name: string) => { if (currentSessionName !== name) { currentSessionName = name; sessionNames.push(name); } },
    appendEntry: (customType: string, data?: unknown) => { appendedData.push({ customType, data }); entries.push({ id: `generated-${entries.length}`, type: "custom", customType, data }); },
  };
  factory(pi as any);
  const ctx = {
    hasUI: true,
    mode: "rpc",
    model: TEST_MODEL,
    thinkingLevel: "max",
    sessionManager: { getSessionId: () => currentSessionId, getSessionFile: () => currentSessionFile, getBranch: () => entries },
    modelRegistry: {
      find: (provider: string, id: string) => provider === TEST_MODEL.provider && id === TEST_MODEL.id ? TEST_MODEL : provider === FALLBACK_MODEL.provider && id === FALLBACK_MODEL.id ? FALLBACK_MODEL : undefined,
      getApiKeyAndHeaders: () => authImpl(),
    },
    ui: {
      notify: () => {},
      setStatus: () => {},
      setWidget: (_key: string, lines: string[] | undefined) => { widgetLines = lines; },
      editor: async (_title: string, prefill: string) => prefill,
      theme: { fg: (value: string) => value },
    },
  };
  return { handlers, commands, ctx, events };
}

function validRecap(title = "测试任务流转") {
  return JSON.stringify({ title, tasks: [
    { title: "进行中任务", status: "active" },
    { title: "已完成任务", status: "completed" },
    { title: "暂停任务", status: "paused" },
    { title: "受阻任务", status: "blocked" },
    { title: "待开始任务", status: "pending" },
  ] });
}

function wait(ms = 30) { return new Promise((resolve) => setTimeout(resolve, ms)); }

afterEach(() => {
  currentSessionId = "session-1";
  currentSessionFile = SESSION_FILE;
  currentSessionName = undefined;
  widgetLines = undefined;
  fallbackSpec = undefined;
  entries = [];
  appendedData.length = 0;
  sessionNames.length = 0;
  titleCalls = 0;
  recapCalls = 0;
  lastPrompt = "";
  lastRecapPrompt = "";
  recapSimpleImpl = async () => ({ content: [{ type: "text", text: validRecap() }], stopReason: "end" });
  completeSimpleImpl = async () => ({ content: [{ type: "text", text: "测试会话标题" }], stopReason: "end" });
  authImpl = async () => ({ ok: true, apiKey: "k", headers: {}, env: {} });
  setThinkingLevel("low");
});

afterAll(() => {
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
});

test("normal recap uses exactly one model call and writes one unified tasks array", async () => {
  currentSessionName = "手动标题";
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "处理任务流转" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "任务流转回答已经完成，并确认当前结果可以正常保存和继续使用。" } },
  ];
  recapSimpleImpl = async () => ({ content: [{ type: "text", text: validRecap() }], stopReason: "end" });
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  expect(recapCalls).toBe(1);
  const saved = appendedData.findLast((entry) => entry.customType === "session-recap-title:result")?.data;
  expect(saved.tasks.map((task: any) => task.status)).toEqual(["active", "completed", "paused", "blocked", "pending"]);
  expect(saved.pendingTasks).toBeUndefined();
  expect(saved.taskOrder).toBeUndefined();
  expect(saved.unresolvedTaskIds).toBeUndefined();
  expect(appendedData.some((entry) => entry.customType === "session-recap-title:attempt")).toBe(false);
  expect(lastRecapPrompt).not.toContain("evidenceQuote");
  await handlers.session_shutdown({}, ctx);
});

test("malformed output fails soft without repair or fallback", async () => {
  currentSessionName = "手动标题";
  fallbackSpec = `${FALLBACK_MODEL.provider}/${FALLBACK_MODEL.id}`;
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "第一次任务" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "第一次回答已经生成，并确认当前结果可以继续处理和保存，同时保留完整的执行信息供下一轮回顾使用。" } },
  ];
  recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title: "坏结果", tasks: [{ title: "缺状态" }] }) }], stopReason: "end" });
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  expect(recapCalls).toBe(1);
  expect(appendedData.some((entry) => entry.customType === "session-recap-title:result")).toBe(false);

  entries.push(
    { id: "u2", type: "message", message: { role: "user", content: "第二次任务" } },
    { id: "a2", type: "message", message: { role: "assistant", content: "第二次回答已经生成，并确认当前结果可以继续处理和保存，同时保留完整的执行信息供下一轮回顾使用。" } },
  );
  recapSimpleImpl = async () => ({ content: [{ type: "text", text: validRecap() }], stopReason: "end" });
  await commands.recap("", ctx);
  expect(recapCalls).toBe(2);
  expect(appendedData.findLast((entry) => entry.customType === "session-recap-title:result")?.data.coverageEndEntryId).toBe("a2");
  await handlers.session_shutdown({}, ctx);
});

test("primary transport failure uses one explicit fallback call", async () => {
  currentSessionName = "手动标题";
  fallbackSpec = `${FALLBACK_MODEL.provider}/${FALLBACK_MODEL.id}`;
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "回退任务" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "回退回答已经完成，并确认当前结果可以正常保存和继续使用，同时保留完整的执行信息供下一轮回顾使用。" } },
  ];
  let calls = 0;
  recapSimpleImpl = async () => {
    calls++;
    if (calls === 1) throw new Error("transport failed");
    return { content: [{ type: "text", text: validRecap("回退任务流转") }], stopReason: "end" };
  };
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  expect(recapCalls).toBe(2);
  expect(appendedData.findLast((entry) => entry.customType === "session-recap-title:result")?.data.title).toBe("回退任务流转");
  await handlers.session_shutdown({}, ctx);
});

test("empty tasks advance coverage with a silent marker", async () => {
  currentSessionName = "手动标题";
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "无任务变化" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "没有新的任务变化，并确认当前回顾覆盖范围可以安全推进，同时保留完整的执行信息供下一轮回顾使用。" } },
  ];
  recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ tasks: [] }) }], stopReason: "end" });
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  const marker = appendedData.findLast((entry) => entry.customType === "session-recap-title:result")?.data;
  expect(marker).toMatchObject({ recap: "", tasks: [], coverageEndEntryId: "a1" });
  expect(widgetLines).toBeUndefined();
  await handlers.session_shutdown({}, ctx);
});

test("first title uses the first visible answer and recap remains a separate single call", async () => {
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "请修复会话标题问题" } },
    { id: "a1", type: "message", message: { role: "assistant", content: [{ type: "thinking", text: "隐藏" }, { type: "toolCall", name: "read", arguments: { path: "hidden" } }] } },
    { id: "a2", type: "message", message: { role: "assistant", content: "最终回答已经完成标题修复。" } },
  ];
  completeSimpleImpl = async () => ({ content: [{ type: "text", text: "Pi-Web Reader：标题修复" }], stopReason: "end" });
  recapSimpleImpl = async () => ({ content: [{ type: "text", text: validRecap("Pi-Web Reader：标题修复") }], stopReason: "end" });
  const { handlers, ctx } = boot();
  await handlers.session_start({}, ctx);
  await handlers.agent_settled({}, ctx);
  await wait(80);
  expect(titleCalls).toBe(1);
  expect(recapCalls).toBe(1);
  expect(lastPrompt).toContain("请修复会话标题问题");
  expect(lastPrompt).toContain("最终回答已经完成标题修复");
  expect(lastPrompt).not.toContain("hidden");
  expect(sessionNames).toEqual(["Pi-Web Reader：标题修复"]);
  expect(appendedData.some((entry) => entry.customType === "session-recap-title:title")).toBe(true);
  await handlers.session_shutdown({}, ctx);
});

test("manual session names suppress automatic titles", async () => {
  currentSessionName = "用户标题";
  entries = [
    { id: "title-source", type: "custom", customType: "pi-web:session-title-source", data: { version: 1, source: "manual", title: "用户标题" } },
    { id: "u1", type: "message", message: { role: "user", content: "一个任务" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "任务回答已经完成，并确认当前结果可以正常保存和继续使用，同时保留完整的执行信息供下一轮回顾使用。" } }
  ];
  const { handlers, ctx } = boot();
  await handlers.session_start({}, ctx);
  await handlers.agent_settled({}, ctx);
  await wait(50);
  expect(titleCalls).toBe(0);
  expect(sessionNames).toEqual([]);
  await handlers.session_shutdown({}, ctx);
});

test("Reader-generated titles remain eligible for recap replacement", async () => {
  currentSessionName = "Reader 自动标题";
  entries = [
    { id: "title-source", type: "custom", customType: "pi-web:session-title-source", data: { version: 1, source: "reader-auto", title: "Reader 自动标题" } },
    { id: "u1", type: "message", message: { role: "user", content: "一个任务" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "任务回答已经完成，并确认当前结果可以正常保存和继续使用，同时保留完整的执行信息供下一轮回顾使用。" } },
  ];
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  expect(sessionNames).toEqual(["测试任务流转"]);
  expect(appendedData.some((entry) => entry.customType === "pi-web:session-title-source" && entry.data.source === "recap-auto" && entry.data.title === "测试任务流转")).toBe(true);
  await handlers.session_shutdown({}, ctx);
});

test("legacy title without provenance remains eligible for recap replacement", async () => {
  currentSessionName = "历史标题";
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "一个任务" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "任务回答已经完成，并确认当前结果可以正常保存和继续使用，同时保留完整的执行信息供下一轮回顾使用。" } },
  ];
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  expect(sessionNames).toEqual(["测试任务流转"]);
  await handlers.session_shutdown({}, ctx);
});

test("saved recap syncs an unprovenance title when /recap has no new content", async () => {
  currentSessionName = "历史标题";
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "一个任务" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "任务回答已经完成，并确认当前结果可以正常保存和继续使用，同时保留完整的执行信息供下一轮回顾使用。" } },
    {
      id: "recap-1",
      type: "custom",
      customType: "session-recap-title:result",
      data: {
        recap: "○ 测试任务流转\n└─ 1.完成测试任务 ✓",
        title: "测试任务流转",
        tasks: [{ id: "task-1", title: "完成测试任务", status: "completed" }],
        stateKey: "saved-state",
        coverageEndEntryId: "a1",
        revision: 1,
      },
    },
  ];
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  expect(sessionNames).toEqual(["测试任务流转"]);
  expect(appendedData.some((entry) => entry.customType === "pi-web:session-title-source" && entry.data.source === "recap-auto" && entry.data.title === "测试任务流转")).toBe(true);
  await handlers.session_shutdown({}, ctx);
});

test("first-title source excludes pure continuation prompts", () => {
  expect(buildFirstAnswerTitleSource([
    { id: "u1", type: "message", message: { role: "user", content: "继续" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "继续回答" } },
  ] as any)).toBeUndefined();
});

test("persists the terminal provider response service tier", async () => {
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "记录真实响应档位" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "响应档位已经记录，并确认当前结果可以正常保存和继续使用，同时保留完整的执行信息供下一轮回顾使用。" } },
  ];
  recapSimpleImpl = async (options) => {
    options?.onProviderStreamEvent?.({ type: "response.done", response: { service_tier: "PRIORITY" } }, TEST_MODEL);
    return { content: [{ type: "text", text: validRecap() }], usage: { input: 10, output: 4 }, stopReason: "end" };
  };
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  const saved = appendedData.findLast((entry) => entry.customType === "session-recap-title:usage")?.data;
  expect(saved.response_service_tier).toBe("priority");
  await handlers.session_shutdown({}, ctx);
});

test("does not infer a response service tier from requests or non-terminal events", async () => {
  entries = [
    { id: "u1", type: "message", message: { role: "user", content: "不要伪造档位" } },
    { id: "a1", type: "message", message: { role: "assistant", content: "响应档位缺失时保持普通计价，并确认当前结果可以正常保存和继续使用，同时保留完整的执行信息供下一轮回顾使用。" } },
  ];
  recapSimpleImpl = async (options) => {
    options?.onProviderStreamEvent?.({ type: "response.output_text.delta", response: { service_tier: "FAST" } }, TEST_MODEL);
    return { content: [{ type: "text", text: validRecap() }], usage: { input: 8, output: 2 }, stopReason: "end" };
  };
  const { handlers, commands, ctx } = boot();
  await handlers.session_start({}, ctx);
  await commands.recap("", ctx);
  const saved = appendedData.findLast((entry) => entry.customType === "session-recap-title:usage")?.data;
  expect(saved.response_service_tier).toBeUndefined();
  await handlers.session_shutdown({}, ctx);
});
