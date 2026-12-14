/**
 * Title-flow test: the first title must fire from `agent_settled`, after the
 * first AI answer is complete. Its source contains the first user prompt and
 * final visible answer only; tool calls/results and thinking are excluded.
 *
 * Also covers direct concise title output and title-length limits.
 *
 * Run: bun test test/title-flow.test.ts
 */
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
afterAll(() => {
	if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
	fs.rmSync(TEST_ROOT, { recursive: true });
});
const setThinkingLevel = (thinkingLevel: "auto" | "low") => fs.writeFileSync(`${TEST_CONFIG_DIR}/config.json`, JSON.stringify({ mode: "follow", thinkingLevel }));
setThinkingLevel("low");

const GOOD_TITLE = "侬好测试标题生成";
const goodRecap = (evidence = "a1") => JSON.stringify({ title: GOOD_TITLE, tasks: [{ title: "测试任务", status: "completed", evidence }] });
const GOOD_RECAP = goodRecap();
const recapDelta = (prompt: string) => prompt.split("<conversation-delta>\n")[1]?.split("\n</conversation-delta>")[0] ?? "";

type CallKind = "title" | "recap";
let completeSimpleImpl: (signal?: AbortSignal, kind?: CallKind) => Promise<unknown>;
let lastPrompt = "";
let lastRecapPrompt = "";
let recapPrompts: string[] = [];
let titleCalls = 0;
let recapCalls = 0;
let currentSessionName: string | undefined;
let fallbackSpec: string | undefined;
let lastOptions: { reasoning?: string; maxTokens?: number } = {};
let lastRecapOptions: { cacheRetention?: string; sessionId?: string; reasoning?: string; maxTokens?: number } = {};
let recapSimpleImpl: () => Promise<unknown> = async () => ({
	content: [{ type: "text", text: GOOD_RECAP }],
	stopReason: "end",
});

mock.module("@earendil-works/pi-ai/compat", () => ({
	completeSimple: (_model: unknown, opts: { messages?: Array<{ content?: Array<{ text?: string }> }> }, options?: { reasoning?: string; maxTokens?: number; cacheRetention?: string; sessionId?: string; signal?: AbortSignal }) => {
		const prompt = opts?.messages?.[0]?.content?.[0]?.text ?? "";
		const kind: CallKind = prompt.includes("<conversation-delta>") ? "recap" : "title";
		if (kind === "title") {
			titleCalls++;
			lastPrompt = prompt;
			lastOptions = options ?? {};
		} else {
			recapCalls++;
			lastRecapPrompt = prompt;
			recapPrompts.push(prompt);
			lastRecapOptions = options ?? {};
		}
		return kind === "recap" ? recapSimpleImpl() : completeSimpleImpl(options?.signal, kind);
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

const { default: factory } = await import("../index.ts");

let currentSessionId = "session-1";
let currentSessionFile = SESSION_FILE;
let authImpl: () => Promise<unknown> = async () => ({ ok: true, apiKey: "k", headers: {}, env: {} });

afterEach(() => {
	currentSessionId = "session-1";
	currentSessionFile = SESSION_FILE;
	currentSessionName = undefined;
	fallbackSpec = undefined;
	appendedData.length = 0;
	recapCalls = 0;
	lastRecapOptions = {};
	lastRecapPrompt = "";
	recapPrompts = [];
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: GOOD_RECAP }],
		stopReason: "end",
	});
	authImpl = async () => ({ ok: true, apiKey: "k", headers: {}, env: {} });
	setThinkingLevel("low");
});

let entries: Array<{
	id?: string;
	type: string;
	customType?: string;
	data?: unknown;
	summary?: string;
	message?: { role: string; content: unknown; stopReason?: string };
}> = [];

const sessionNames: string[] = [];
const notifications: string[] = [];
const TEST_MODEL = { provider: "opencode-go", id: "deepseek-v4-flash", reasoning: true, thinkingLevelMap: { xhigh: "xhigh", max: "max" }, contextWindow: 128000, maxTokens: 8192 };
const FALLBACK_MODEL = { ...TEST_MODEL, provider: "fixture-backup", id: "fixture-recap" };
const appendedEntries: string[] = [];
const appendedData: Array<{ customType: string; data?: unknown }> = [];

function boot() {
	const handlers: Record<string, (event: unknown, ctx: unknown) => Promise<void> | void> = {};
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const listeners: Record<string, Array<(event: unknown) => void>> = {};
	const events = {
		on: (name: string, fn: (event: unknown) => void) => {
			(listeners[name] ??= []).push(fn);
			return () => { listeners[name] = listeners[name].filter((candidate) => candidate !== fn); };
		},
		emit: (name: string, event: unknown) => { for (const fn of listeners[name] ?? []) fn(event); },
	};
	const pi = {
		events,
		registerFlag: () => {},
		registerCommand: (name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) => {
			commands[name] = def.handler;
		},
		on: (ev: string, fn: (event: unknown, ctx: unknown) => Promise<void> | void) => {
			handlers[ev] = fn;
		},
		getFlag: (name: string) => name === "recap-fallback-model" ? fallbackSpec : undefined,
		getSessionName: () => currentSessionName,
		setSessionName: (name: string) => {
			if (currentSessionName === name) return;
			currentSessionName = name;
			sessionNames.push(name);
		},
		appendEntry: (customType: string, data?: unknown) => {
			appendedEntries.push(customType);
			appendedData.push({ customType, data });
			entries.push({ id: `generated-${entries.length}`, type: "custom", customType, data });
		},
	};
	factory(pi as unknown as Parameters<typeof factory>[0]);
	const ctx = {
		hasUI: true,
		mode: "rpc",
		model: TEST_MODEL,
		thinkingLevel: "max",
		sessionManager: {
			getSessionId: () => currentSessionId,
			getSessionFile: () => currentSessionFile,
			getBranch: () => entries,
		},
		modelRegistry: {
			find: (provider: string, id: string) => provider === TEST_MODEL.provider && id === TEST_MODEL.id ? TEST_MODEL
				: provider === FALLBACK_MODEL.provider && id === FALLBACK_MODEL.id ? FALLBACK_MODEL : undefined,
			getApiKeyAndHeaders: () => authImpl(),
		},
		ui: {
			notify: (msg: string) => notifications.push(msg),
			setStatus: () => {},
			setWidget: () => {},
			theme: { fg: (s: string) => s, bold: (s: string) => s },
		},
	};
	return { handlers, commands, ctx, events };
}

function archiveBarrier(events: { emit: (name: string, value: unknown) => void }, action = "prepare") {
	const request: { version: number; action: string; operationId: string; sessionId: string; replies: Array<{ status: string; kind?: string; workId?: string; reason?: string }> } = {
		version: 1, action, operationId: "archive-1", sessionId: currentSessionId, replies: [],
	};
	events.emit("pi-web:archive-barrier:v1", request);
	expect(request.replies).toHaveLength(1);
	return request.replies[0];
}

test("archive waits for both an active title and its queued recap", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请修复问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "问题已修复并且完成了全部验证。" } },
	];
	titleCalls = 0;
	let finishTitle!: (value: unknown) => void;
	let finishRecap!: (value: unknown) => void;
	completeSimpleImpl = () => new Promise((resolve) => { finishTitle = resolve; });
	recapSimpleImpl = () => new Promise((resolve) => { finishRecap = resolve; });
	const { handlers, ctx, events } = boot();
	const updates: Array<Record<string, unknown>> = [];
	events.on("pi-web:archive-barrier-update:v1", (event) => updates.push(event as Record<string, unknown>));
	await handlers.session_start({}, ctx);
	await handlers.agent_settled({}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 0));
	const first = archiveBarrier(events);
	expect(first.status).toBe("busy");
	expect(first.kind).toBe("title");
	expect(first.workId).toBeTruthy();
	finishTitle({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(updates).toHaveLength(0);
	const second = archiveBarrier(events);
	expect(second.status).toBe("busy");
	expect(second.kind).toBe("recap");
	expect(second.workId).not.toBe(first.workId);
	finishRecap({ content: [{ type: "text", text: GOOD_RECAP }], stopReason: "end" });
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(updates).toEqual([{
		version: 1,
		participant: "session-recap-title",
		operationId: "archive-1",
		sessionId: currentSessionId,
	}]);
	expect(archiveBarrier(events).status).toBe("ready");
	expect(appendedData.some((entry) => entry.customType === "session-recap-title:title")).toBe(true);
	expect(appendedData.some((entry) => entry.customType === "session-recap-title:result")).toBe(true);
	await handlers.session_shutdown({}, ctx);
});

test("a pending archive prevents background restart until explicitly released", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请修复问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "问题已修复并且完成了全部验证。" } },
	];
	titleCalls = 0;
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
	const { handlers, ctx, events } = boot();
	expect(archiveBarrier(events).status).toBe("ready");
	await handlers.session_start({}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(titleCalls).toBe(0);
	expect(recapCalls).toBe(0);
	expect(archiveBarrier(events, "release").status).toBe("ready");
	await handlers.agent_settled({}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 30));
	expect(titleCalls).toBe(1);
	expect(recapCalls).toBe(1);
	await handlers.session_shutdown({}, ctx);
});

test("a failed in-flight paid request stays blocked instead of retrying during archive", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请修复问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "问题已修复并且完成了全部验证。" } },
	];
	titleCalls = 0;
	let failTitle!: (error: Error) => void;
	completeSimpleImpl = () => new Promise((_resolve, reject) => { failTitle = reject; });
	const { handlers, ctx, events } = boot();
	const updates: Array<Record<string, unknown>> = [];
	events.on("pi-web:archive-barrier-update:v1", (event) => updates.push(event as Record<string, unknown>));
	await handlers.session_start({}, ctx);
	await handlers.agent_settled({}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(archiveBarrier(events).status).toBe("busy");
	failTitle(new Error("unknown provider outcome"));
	await new Promise((resolve) => setTimeout(resolve, 30));
	expect(updates).toEqual([{
		version: 1,
		participant: "session-recap-title",
		operationId: "archive-1",
		sessionId: currentSessionId,
	}]);
	const stopped = archiveBarrier(events);
	expect(stopped.status).toBe("blocked");
	expect(stopped.reason).toBe("background_request_result_unknown");
	expect(titleCalls).toBe(1);
	expect(recapCalls).toBe(0);
	await handlers.session_shutdown({}, ctx);
});

test("an in-flight recap cannot be released or retried with an unknown outcome", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请修复问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "问题已修复并且完成了全部验证。" } },
	];
	currentSessionName = "手动标题";
	fallbackSpec = `${FALLBACK_MODEL.provider}/${FALLBACK_MODEL.id}`;
	let failRecap!: (error: Error) => void;
	recapSimpleImpl = () => new Promise((_resolve, reject) => { failRecap = reject; });
	const { handlers, ctx, events } = boot();
	await handlers.session_start({}, ctx);
	await handlers.agent_settled({}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(archiveBarrier(events).kind).toBe("recap");
	expect(archiveBarrier(events, "release").reason).toBe("background_request_running");
	failRecap(new Error("unknown provider outcome"));
	await new Promise((resolve) => setTimeout(resolve, 30));
	expect(archiveBarrier(events).status).toBe("blocked");
	expect(recapCalls).toBe(1);
	await handlers.session_shutdown({}, ctx);
});

test("an error response with uncertain billing does not trigger the fallback", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请修复问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "问题已修复并且完成了全部验证。" } },
	];
	currentSessionName = "手动标题";
	fallbackSpec = `${FALLBACK_MODEL.provider}/${FALLBACK_MODEL.id}`;
	let finishRecap!: (value: unknown) => void;
	recapSimpleImpl = () => new Promise((resolve) => { finishRecap = resolve; });
	const { handlers, ctx, events } = boot();
	await handlers.session_start({}, ctx);
	await handlers.agent_settled({}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(archiveBarrier(events).kind).toBe("recap");
	finishRecap({ content: [], stopReason: "error", errorMessage: "connection lost" });
	await new Promise((resolve) => setTimeout(resolve, 30));
	expect(archiveBarrier(events).status).toBe("blocked");
	expect(recapCalls).toBe(1);
	await handlers.session_shutdown({}, ctx);
});

test("agent_settled generates the first title from the final visible answer", async () => {
	sessionNames.length = 0;
	notifications.length = 0;
	appendedEntries.length = 0;
	titleCalls = 0;
	lastOptions = {};
	setThinkingLevel("auto");
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: [{ type: "text", text: "请修复这个扩展问题" }] } },
		{
			id: "a1",
			type: "message",
			message: {
				role: "assistant",
				content: [
					{ type: "thinking", text: "隐藏思考" },
					{ type: "text", text: "中间说明，不应进入标题素材" },
					{ type: "toolCall", name: "read", arguments: { path: "秘密路径" } },
				],
			},
		},
		{ id: "r1", type: "message", message: { role: "toolResult", content: [{ type: "text", text: "工具结果不应进入标题素材" }] } },
		{ id: "a2", type: "message", message: { role: "assistant", content: [{ type: "text", text: "最终回答已经完成修复，并确认验证结果正常。" }] } },
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: GOOD_TITLE }],
		stopReason: "end",
		usage: { input_tokens: 5, output_tokens: 8 },
	});
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(1);
	expect(lastPrompt).toContain("请修复这个扩展问题");
	expect(lastPrompt).toContain("最终回答已经完成修复");
	expect(lastPrompt).not.toContain("中间说明");
	expect(lastPrompt).not.toContain("秘密路径");
	expect(lastPrompt).not.toContain("工具结果不应进入标题素材");
	expect(lastPrompt).toContain("用户能凭标题在会话列表定位这条会话");
	expect(lastOptions.reasoning).toBe("max");
	expect(lastOptions.maxTokens).toBeUndefined();
	expect(sessionNames).toEqual([GOOD_TITLE]);
	expect(notifications.some((n) => n.includes("Session:"))).toBe(true);
	// F2: the titled fact is persisted, not just kept in memory.
	expect(appendedEntries).toContain("session-recap-title:title");
});

test("agent_settled defers recap work outside the lifecycle callback", async () => {
	currentSessionName = "手动标题";
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请修复问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "问题已修复并且完成验证。" } },
	];
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
	const { handlers, ctx } = boot();
	await handlers.session_start({ type: "session_start", reason: "startup" }, ctx);
	const getBranch = ctx.sessionManager.getBranch;
	let lifecycleCallbackReturned = false;
	ctx.sessionManager.getBranch = () => {
		expect(lifecycleCallbackReturned).toBe(true);
		return getBranch();
	};
	const result = handlers.agent_settled({ type: "agent_settled" }, ctx);
	lifecycleCallbackReturned = true;
	await result;
	await new Promise((resolve) => setTimeout(resolve, 50));
	expect(recapCalls).toBe(1);
	await handlers.session_shutdown({}, ctx);
});

test("automatic recap uses a stable short-cache session key for each turn", async () => {
	setThinkingLevel("low");
	titleCalls = 0;
	recapCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "第一轮有效问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "第一轮回答已经完成并确认结果正常。" } },
	];
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(recapCalls).toBe(1);
	expect(lastRecapOptions.cacheRetention).toBe("short");
	expect(lastRecapOptions.reasoning).toBe("low");
	expect(lastRecapOptions.maxTokens).toBeUndefined();
	expect(lastRecapOptions.sessionId).toMatch(/^recap-[0-9a-f]{58}$/);
	const cacheSessionId = lastRecapOptions.sessionId;
	expect(lastRecapPrompt).toContain("用户提问可能包含错别字，如发现请直接纠正");

	entries.push(
		{ id: "u2", type: "message", message: { role: "user", content: "第二轮有效问题" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "第二轮回答已经完成并确认结果正常。" } },
	);
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: goodRecap("a2") }], stopReason: "end" });
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(recapCalls).toBe(2);
	expect(lastRecapOptions.sessionId).toBe(cacheSessionId);
	expect(recapDelta(lastRecapPrompt)).toContain("第二轮有效问题");
	expect(recapDelta(lastRecapPrompt)).not.toContain("第一轮有效问题");
	expect(lastRecapPrompt).toContain("第一轮有效问题");
	await handlers["session_shutdown"]({}, ctx);
});

test("normalizes a single title separator to fullwidth punctuation", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: [{ type: "text", text: "请处理标题" }] } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已完成标题生成并确认结果可以正常保存。" } },
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: "haitao hub reader:修复标题生成" }],
		stopReason: "end",
		usage: { input_tokens: 5, output_tokens: 8 },
	});
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title: "haitao hub reader：修复标题生成", tasks: [{ title: "修复标题生成", status: "completed", evidence: "a1" }] }) }],
		stopReason: "end",
	});
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(sessionNames).toEqual(["haitao hub reader：修复标题生成"]);
	await handlers["session_shutdown"]({}, ctx);
});


test("accepts a short first title that keeps the named tool", async () => {
	sessionNames.length = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "用 ask 插件问三个问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已完成三个问题的提问。" } },
	];
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: "ask 三题问答" }], stopReason: "end" });
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(sessionNames).toEqual(["ask 三题问答"]);
	expect(lastPrompt).toContain("用 ask 插件问三个问题");
	expect(lastPrompt).toContain("ask 三题问答");
	await handlers["session_shutdown"]({}, ctx);
});

test("accepts mixed Latin/CJK title with punctuation", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请修复标题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已经完成修复并确认结果正常。" } },
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: "Pi-Web Reader：修复会话标题" }],
		stopReason: "end",
	});
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title: "Pi-Web Reader：修复会话标题", tasks: [{ title: "修复会话标题", status: "completed", evidence: "a1" }] }) }],
		stopReason: "end",
	});
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(1);
	expect(sessionNames).toEqual(["Pi-Web Reader：修复会话标题"]);
});

test("persisted TITLE_ENTRY blocks re-deriving the title after a reload", async () => {
	sessionNames.length = 0;
	notifications.length = 0;
	appendedEntries.length = 0;
	titleCalls = 0;
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: GOOD_TITLE }],
		stopReason: "end",
		usage: { input_tokens: 5, output_tokens: 8 },
	});
	currentSessionName = GOOD_TITLE;
	entries = [
		{
			id: "t1",
			type: "custom",
			customType: "session-recap-title:title",
			data: { title: GOOD_TITLE },
		},
		{ id: "u1", type: "message", message: { role: "user", content: "已有标题的会话" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已有标题，不应在刷新后被重新生成。" } },
	];
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(0);
	expect(sessionNames).toEqual([]); // title not overwritten after reload
});

test("session_start backfills a missing title for an already completed session", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "历史会话问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "历史会话回答已经完成并确认结果正常。" } },
	];
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(1);
	expect(sessionNames).toEqual([GOOD_TITLE]);
});

test("session_start resets title state when extension instance serves a new session", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	currentSessionId = "session-1";
	currentSessionFile = SESSION_FILE;
	entries = [
		{ id: "u-old", type: "message", message: { role: "user", content: "旧会话问题" } },
		{ id: "a-old", type: "message", message: { role: "assistant", content: "旧会话回答已经完成并确认结果正常。" } },
		{
			id: "r-old",
			type: "custom",
			customType: "session-recap-title:result",
			data: { title: GOOD_TITLE, stateKey: "old-state", recap: `○ ${GOOD_TITLE}\\n• 任务流转：\\n└─ 1.旧任务` },
		},
	];
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);

	currentSessionId = "session-2";
	currentSessionFile = SECOND_SESSION_FILE;
	entries = [
		{ id: "u-new", type: "message", message: { role: "user", content: "新会话问题" } },
		{ id: "a-new", type: "message", message: { role: "assistant", content: "新会话回答已经完成并确认结果正常。" } },
	];
	await handlers["session_start"]({ type: "session_start", reason: "switch" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));

	expect(titleCalls).toBe(1);
	expect(sessionNames).toEqual([GOOD_TITLE]);
	await handlers["session_shutdown"]({}, ctx);
});

test("session switch aborts an old title request before starting the new session", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	currentSessionId = "session-1";
	currentSessionFile = SESSION_FILE;
	entries = [
		{ id: "u-old", type: "message", message: { role: "user", content: "旧会话问题" } },
		{ id: "a-old", type: "message", message: { role: "assistant", content: "旧会话回答已经完成并确认结果正常。" } },
	];
	let oldAborted = false;
	completeSimpleImpl = (signal) => {
		if (titleCalls > 1) return Promise.resolve({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
		return new Promise((resolve, reject) => {
			const abort = () => {
				oldAborted = true;
				reject(new Error("aborted"));
			};
			if (signal?.aborted) abort();
			else signal?.addEventListener("abort", abort, { once: true });
			void resolve;
		});
	};
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 0));
	expect(titleCalls).toBe(1);

	currentSessionId = "session-2";
	currentSessionFile = SECOND_SESSION_FILE;
	entries = [
		{ id: "u-new", type: "message", message: { role: "user", content: "新会话问题" } },
		{ id: "a-new", type: "message", message: { role: "assistant", content: "新会话回答已经完成并确认结果正常。" } },
	];
	await handlers["session_start"]({ type: "session_start", reason: "switch" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));

	expect(oldAborted).toBe(true);
	expect(titleCalls).toBe(2);
	expect(sessionNames).toEqual([GOOD_TITLE]);
	await handlers["session_shutdown"]({}, ctx);
});

test("session switch releases the lock while auth lookup is pending", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	currentSessionId = "session-1";
	currentSessionFile = SESSION_FILE;
	entries = [
		{ id: "u-old", type: "message", message: { role: "user", content: "旧会话问题" } },
		{ id: "a-old", type: "message", message: { role: "assistant", content: "旧会话回答已经完成并确认结果正常。" } },
	];
	let releaseAuth!: (value: unknown) => void;
	let authCalls = 0;
	authImpl = () => {
		authCalls++;
		if (authCalls === 1) return new Promise((resolve) => { releaseAuth = resolve; });
		return Promise.resolve({ ok: true, apiKey: "k", headers: {}, env: {} });
	};
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 0));
	expect(authCalls).toBe(1);

	currentSessionId = "session-2";
	currentSessionFile = SECOND_SESSION_FILE;
	entries = [
		{ id: "u-new", type: "message", message: { role: "user", content: "新会话问题" } },
		{ id: "a-new", type: "message", message: { role: "assistant", content: "新会话回答已经完成并确认结果正常。" } },
	];
	await handlers["session_start"]({ type: "session_start", reason: "switch" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));

	expect(authCalls).toBe(3);
	expect(sessionNames).toEqual([GOOD_TITLE]);
	releaseAuth({ ok: true, apiKey: "k", headers: {}, env: {} });
	await handlers["session_shutdown"]({}, ctx);
});

test("manual session name blocks automatic title generation", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	currentSessionName = "用户自定义标题";
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请完成这个任务" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已完成这个任务并确认结果正常。" } },
	];
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" });
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(0);
	expect(sessionNames).toEqual([]);
});

test("manual rename after auto title is not overwritten by later recap", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	currentSessionName = GOOD_TITLE;
	entries = [
		{ id: "t1", type: "custom", customType: "session-recap-title:title", data: { title: GOOD_TITLE } },
		{ id: "u1", type: "message", message: { role: "user", content: "首个任务" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "首个任务已经完成并确认结果正常，同时保留足够的执行结果用于后续回顾。" } },
		{ id: "u2", type: "message", message: { role: "user", content: "首个任务已结束，这个会话现在用来处理后续项目。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "已切换并实际开始处理后续项目，现在正在逐项核对输入，尚未完成这项工作。" } },
	];
	const { commands, handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	currentSessionName = "用户自定义标题";
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title: "后续项目：不应覆盖用户标题", titleEvidence: "u2", tasks: [{ title: "后续任务", status: "active", evidence: "a2" }] }) }],
		stopReason: "end",
	});
	await commands["recap"]("", ctx);
	expect(appendedData.find((entry) => entry.customType === "session-recap-title:result")?.data)
		.toMatchObject({ title: "后续项目：不应覆盖用户标题" });
	expect(currentSessionName).toBe("用户自定义标题");
});

test("saved Recap keeps existing task IDs when a weak position conflicts with a title", async () => {
	const title = "既有会话回顾";
	const tasks = [
		{ id: "stable-a", title: "任务 A", status: "active" },
		{ id: "stable-b", title: "任务 B", status: "active" },
	];
	currentSessionName = title;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "开始任务 A 和任务 B" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "两个任务已开始处理。" } },
		{
			id: "r1", type: "custom", customType: "session-recap-title:result",
			data: { title, tasks, recap: `○ ${title}\n├─ 1.任务 A ◐\n└─ 2.任务 B ◐`, coverageEndEntryId: "a1", revision: 1 },
		},
		{ id: "u2", type: "message", message: { role: "user", content: "完成任务 B" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "任务 B 已经完成并验证，任务 A 继续进行；已经核对每项记录，确认任务身份和状态均需要保留。" } },
	];
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title, tasks: [{ id: "task-1", title: "任务 B", status: "completed", evidence: "a2" }] }) }],
		stopReason: "end",
	});
	const { commands, handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await commands["recap"]("", ctx);
	expect(recapCalls).toBe(1);
	const saved = appendedData.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data;
	expect(saved).toMatchObject({
		tasks: [tasks[0], { ...tasks[1], status: "completed" }],
		recap: `○ ${title}\n├─ 1.任务 A ◐\n└─ 2.任务 B ✓`,
	});
	await handlers["session_shutdown"]({}, ctx);
});

test("saved Recap updates the intended same-title task by weak position", async () => {
	const title = "同名任务回顾";
	const tasks = [
		{ id: "stable-a", title: "同名任务", status: "active" },
		{ id: "stable-b", title: "同名任务", status: "active" },
	];
	currentSessionName = title;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "开始两个同名任务" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "两个任务均已开始。" } },
		{
			id: "r1", type: "custom", customType: "session-recap-title:result",
			data: { title, tasks, recap: `○ ${title}\n├─ 1.同名任务 ◐\n└─ 2.同名任务 ◐`, coverageEndEntryId: "a1", revision: 1 },
		},
		{ id: "u2", type: "message", message: { role: "user", content: "完成第二个同名任务" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "第二个同名任务已经完成并核对，第一项仍在进行；两个任务的状态与身份均须分别保留。" } },
	];
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title, tasks: [{ id: "task-2", title: "同名任务", status: "completed", evidence: "a2" }] }) }],
		stopReason: "end",
	});
	const { commands, handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await commands["recap"]("", ctx);
	expect(recapCalls).toBe(1);
	const saved = appendedData.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data;
	expect(saved).toMatchObject({ tasks: [tasks[0], { ...tasks[1], status: "completed" }] });
	await handlers["session_shutdown"]({}, ctx);
});

test("a legacy numeric hash ID survives Recap reload and a later rename", async () => {
	const title = "旧任务回顾";
	const id = "task-5310349597844962";
	const task = { id, title: "任务621已修改", status: "active" };
	currentSessionName = title;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "处理任务621" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "任务名称已经修改，身份需保留。" } },
		{
			id: "r1", type: "custom", customType: "session-recap-title:result",
			data: { title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ◐`, coverageEndEntryId: "a1", revision: 1 },
		},
		{ id: "u2", type: "message", message: { role: "user", content: "完成任务621" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "任务621已经完成并验证，旧的任务标识保持不变，回顾需要保存最终状态和名称。" } },
	];
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title, tasks: [{ id, title: "任务621已完成", status: "completed", evidence: "a2" }] }) }],
		stopReason: "end",
	});
	const { commands, handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await commands["recap"]("", ctx);
	expect(recapCalls).toBe(1);
	expect(lastRecapPrompt).toContain(id);
	const saved = appendedData.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data;
	expect(saved).toMatchObject({ tasks: [{ id, title: "任务621已完成", status: "completed" }] });
	await handlers["session_shutdown"]({}, ctx);
});

test("empty coverage markers keep the prior non-empty Recap as baseline", async () => {
	sessionNames.length = 0;
	recapCalls = 0;
	const oldTitle = "旧任务标题";
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "旧任务" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "旧任务已经完成并确认结果正常。" } },
		{
			id: "r1",
			type: "custom",
			customType: "session-recap-title:result",
			data: {
				recap: `○ ${oldTitle}\\n└─ 1.旧任务 ✓`,
				title: oldTitle,
				tasks: [{ id: "old-task", title: "旧任务", status: "completed" }],
				revision: 1,
				coverageEndEntryId: "a1",
			},
		},
		{ id: "u2", type: "message", message: { role: "user", content: "新任务" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "新任务也已经处理完成并确认结果正常，已经核对保存结果并确认没有遗漏。" } },
		{
			id: "r2",
			type: "custom",
			customType: "session-recap-title:result",
			data: { recap: "", title: "", tasks: [], revision: 2, coverageEndEntryId: "a2" },
		},
		{ id: "u3", type: "message", message: { role: "user", content: "再核对新任务的收尾。" } },
		{ id: "a3", type: "message", message: { role: "assistant", content: "新任务已经收尾并完成检查，最新一轮已经确认所有必要结果和验收项。" } },
	];
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title: oldTitle, tasks: [{ id: "new-task", title: "新任务", status: "completed", evidence: "a3" }] }) }],
		stopReason: "end",
	});
	const { commands, handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await commands["recap"]("", ctx);
	expect(lastRecapPrompt).toContain('"title": "旧任务标题"');
	expect(lastRecapPrompt).toContain('"title": "旧任务"');
	expect(lastRecapPrompt).toContain("新任务");
	await handlers["session_shutdown"]({}, ctx);
});

test("long Recap input is processed in contiguous saved windows", async () => {
	sessionNames.length = 0;
	recapCalls = 0;
	entries = Array.from({ length: 13 }, (_, index) => [
		{ id: `u${index + 1}`, type: "message", message: { role: "user", content: `turn-${index + 1} user ${"x".repeat(1150)}` } },
		{ id: `a${index + 1}`, type: "message", message: { role: "assistant", content: `turn-${index + 1} assistant ${"y".repeat(1150)}` } },
	]).flat();
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({
			title: "长会话任务流转",
			tasks: [{ id: `window-${recapCalls}`, title: `回顾窗口 ${recapCalls}`, status: "completed", evidence: /Assistant \[([^\]]+)\]/u.exec(recapDelta(lastRecapPrompt))?.[1] }],
		}) }],
		stopReason: "end",
	});
	const { commands, handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await commands["recap"]("", ctx);
	const results = appendedData.filter((entry) => entry.customType === "session-recap-title:result" && (entry.data as { recap?: string }).recap);
	expect(recapCalls).toBeGreaterThan(1);
	expect(results.length).toBe(recapCalls);
	expect(recapPrompts[0]).toContain("turn-1 user");
	expect(recapPrompts[0]).not.toContain("turn-13 user");
	expect(recapPrompts.at(-1)).toContain("turn-13 user");
	expect((results.at(-1)?.data as { coverageEndEntryId?: string })?.coverageEndEntryId).toBe("a13");
	await handlers["session_shutdown"]({}, ctx);
});

test("Recap keeps the first title through verification, landing and cleanup", async () => {
	sessionNames.length = 0;
	const title = "乐观消息恢复后乱序修复";
	currentSessionName = title;
	entries = [
		{ id: "t1", type: "custom", customType: "session-recap-title:title", data: { title } },
		{ id: "u1", type: "message", message: { role: "user", content: "修复乐观消息恢复后乱序" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已修复，待验收。" } },
	];
	const { commands, handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	for (const [index, step] of ["核验消息顺序", "合入主线", "清理红测工作树"].entries()) {
		entries.push(
			{ id: `u${index + 2}`, type: "message", message: { role: "user", content: step } },
			{ id: `a${index + 2}`, type: "message", message: { role: "assistant", content: `已${step}。乐观消息恢复后保持原顺序，未重复插入，不再新增交付事项。` } },
		);
		const tasks = [{ id: "message-order", title, status: index === 2 ? "completed" : "active" }];
		recapSimpleImpl = async () => ({
			content: [{ type: "text", text: JSON.stringify({ title: `完成${step}`, tasks: tasks.map(task => ({ ...task, evidence: `a${index + 2}` })) }) }],
			stopReason: "end",
		});
		await commands["recap"]("", ctx);
		expect(appendedData.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data)
			.toMatchObject({ title, tasks });
		expect(lastRecapPrompt).toContain(`"title": "${title}"`);
	}
	expect(sessionNames).toEqual([]);
	await handlers["session_shutdown"]({}, ctx);
});

test("Recap can rename an automatic title when the user changes the main goal", async () => {
	sessionNames.length = 0;
	currentSessionName = GOOD_TITLE;
	const newTitle = "CPA 历史账期缺证修复";
	entries = [
		{ id: "t1", type: "custom", customType: "session-recap-title:title", data: { title: GOOD_TITLE } },
		{ id: "u1", type: "message", message: { role: "user", content: "首个任务" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已完成首个任务。" } },
		{
			id: "r1",
			type: "custom",
			customType: "session-recap-title:result",
			data: {
				recap: `○ ${GOOD_TITLE}\n└─ 1.首个任务 ✓`,
				title: GOOD_TITLE,
				tasks: [{ id: "first-task", title: "首个任务", status: "completed" }],
				coverageEndEntryId: "a1",
				revision: 1,
			},
		},
		{ id: "u2", type: "message", message: { role: "user", content: "改做 CPA 历史账期缺证修复" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "已切换到历史账期缺证修复，先检查关闭账号的账期数据和缺证状态。" } },
	];
	const tasks = [
		{ id: "first-task", title: "首个任务", status: "completed" },
		{ id: "billing-evidence", title: newTitle, status: "active", evidence: "a2" },
	];
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title: newTitle, titleEvidence: "u2", tasks }) }],
		stopReason: "end",
	});
	const { commands, handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await commands["recap"]("", ctx);
	const result = appendedData.find((entry) => entry.customType === "session-recap-title:result");
	expect(result?.data).toMatchObject({
		title: newTitle,
		tasks: [
			{ title: "首个任务", status: "completed" },
			{ id: "billing-evidence", title: newTitle, status: "active" },
		],
	});
	expect(result?.data).not.toHaveProperty("titleEvidence");
	expect(lastRecapPrompt).toContain("改做 CPA 历史账期缺证修复");
	expect(lastRecapPrompt).toContain("首个任务");
	expect(sessionNames).toEqual([newTitle]);
	await handlers["session_shutdown"]({}, ctx);
});

test.each([
	{ label: "same delta", covered: false, switches: false, manual: false, cite: "u-fix", allow: true },
	{ label: "across coverage", covered: true, switches: false, manual: false, cite: "u-fix", allow: true },
	{ label: "manual session name", covered: false, switches: false, manual: true, cite: "u-fix", allow: true },
	{ label: "after an unrelated request", covered: true, switches: true, manual: false, cite: "u-fix", allow: false },
	{ label: "a bare continuation is not the request", covered: false, switches: false, manual: false, cite: "u-resume", allow: false },
])("Recap validates the effective request behind a continued answer: $label", async ({ covered, switches, manual, cite, allow }) => {
	const oldTitle = "排查示例消息副本挂住原因";
	const title = "示例消息残留修复与验收";
	const request = "现在开始修复示例消息残留和恢复流程，并验收修复结果。";
	const diagnosis = { id: "diagnose", title: oldTitle, status: "completed" };
	const task = { id: "fix-delivery", title, status: "completed" };
	currentSessionName = manual ? "用户亲自设定的标题" : oldTitle;
	sessionNames.length = 0;
	entries = [
		{ id: "u-diagnose", type: "message", message: { role: "user", content: "只读排查示例消息副本为何挂住。" } },
		{ id: "a-diagnose", type: "message", message: { role: "assistant", content: "已完成根因排查，尚未修改源码。" } },
		{ id: "u-fix", type: "message", message: { role: "user", content: request } },
		{ id: "a-aborted", type: "message", message: { role: "assistant", content: "执行中断，未有验收结果。", stopReason: "aborted" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title: oldTitle, recap: `○ ${oldTitle}\n└─ 1.${oldTitle} ✓`, tasks: [diagnosis], revision: 1,
			coverageEndEntryId: covered ? "a-aborted" : "a-diagnose",
		} },
		...(switches ? [{ id: "u-new", type: "message", message: { role: "user", content: "改做无关的示例导出格式检查。" } }] : []),
		{ id: "u-try", type: "message", message: { role: "user", content: "继续" } },
		{ id: "process", type: "message", message: { role: "assistant", content: [{ type: "toolCall", name: "fixture" }] } },
		{ id: "summary", type: "compaction", summary: "本轮工作尚未对用户交付最终结果。" },
		{ id: "u-resume", type: "message", message: { role: "user", content: "继续" } },
		{ id: "a-final", type: "message", message: { role: "assistant", content: switches
			? "已完成与消息无关的导出格式检查，明确给出了不同文件格式的验证结果。"
			: "示例消息残留修复已经交付，重试、去重与恢复的验证全部通过，未修改任何现有历史数据。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, titleEvidence: cite, tasks: switches ? [] : [{ ...task, evidence: "a-final" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const persisted = appendedData.filter(item => item.customType === "session-recap-title:result").at(-1)?.data;
		expect(persisted).toMatchObject({
			title: allow ? title : oldTitle, coverageEndEntryId: "a-final", tasks: switches ? [diagnosis] : [diagnosis, task],
		});
		expect(currentSessionName).toBe(manual ? "用户亲自设定的标题" : allow ? title : oldTitle);
		if (allow) expect(lastRecapPrompt).toContain(request);
		expect(lastRecapPrompt).not.toContain("执行中断，未有验收结果");
	} finally {
		await f.handlers.session_shutdown({}, f.ctx);
	}
});

test("Recap separates feasibility from execution without handing the main title to the side question", async () => {
	const title = "消息恢复顺序修复";
	const main = { id: "main", title, status: "active" };
	const delivery = "批量更新示例标题";
	const assessment = "评估批量更新示例标题的可行性";
	currentSessionName = title;
	sessionNames.length = 0;
	entries = [
		{ id: "u-main", type: "message", message: { role: "user", content: "请修复消息恢复后的顺序问题。" } },
		{ id: "a-main", type: "message", message: { role: "assistant", content: "已开始检查恢复后的排序，下一步重现乱序。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [main], recap: `○ ${title}\n└─ 1.${title} ◐`, revision: 1, coverageEndEntryId: "a-main",
		} },
		{ id: "u-chat", type: "message", message: { role: "user", content: "插问一下：能否批量更新示例标题？先不用评估，也不要执行。" } },
		{ id: "a-chat", type: "message", message: { role: "assistant", content: "原则上可以；当前没有调查可行性，也没有开始改名。需要时再安排独立评估。" } },
	];
	const latest = () => appendedData.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data;
	const answer = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }], stopReason: "end" });
	recapSimpleImpl = async () => answer({ title, tasks: [] });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers["session_start"]({}, ctx);
		await commands["recap"]("", ctx);
		expect(latest()).toMatchObject({ title, tasks: [main], coverageEndEntryId: "a-chat" });
		entries.push(
			{ id: "u-inquiry", type: "message", message: { role: "user", content: "请单独交付一份可行性评估及检查清单，但不要执行批量改名。" } },
			{ id: "a-inquiry", type: "message", message: { role: "assistant", content: "已完成可行性评估并交付检查清单；没有执行任何改名，请确认后再开始。" } },
		);
		recapSimpleImpl = async () => lastRecapPrompt.includes("<invalid-output>")
			? answer({ title, tasks: [{ title: assessment, status: "completed", evidence: "a-inquiry" }] })
			: answer({ title: delivery, titleChange: "scope", titleEvidence: "a-inquiry", tasks: [{ title: delivery, status: "active", evidence: "u-inquiry" }] });
		await commands["recap"]("", ctx);
		expect(lastRecapPrompt).toContain("必须为这项实际工作新增或结项为 completed");
		expect(lastRecapPrompt).toContain("未交付独立成果则不新增");
		const feasibility = { name: currentSessionName, saved: latest() };
		entries.push(
			{ id: "u-start", type: "message", message: { role: "user", content: "同意，开始实际批量更新示例标题，但会话主任务仍是消息顺序修复。" } },
			{ id: "a-start", type: "message", message: { role: "assistant", content: "实际改名已开始，第一批已处理；尚未完成全部标题。主要任务仍是修复消息恢复后的顺序。" } },
		);
		recapSimpleImpl = async () => answer({ title: delivery, titleChange: "scope", titleEvidence: "a-start", tasks: [{ title: delivery, status: "active", evidence: "a-start" }] });
		await commands["recap"]("", ctx);
		expect({ feasibility, execution: { name: currentSessionName, saved: latest() }, sessionNames }).toEqual({
			feasibility: { name: title, saved: expect.objectContaining({ title, tasks: [main, expect.objectContaining({ title: assessment, status: "completed" })], coverageEndEntryId: "a-inquiry" }) },
			execution: { name: title, saved: expect.objectContaining({ title, tasks: [main, expect.objectContaining({ title: assessment, status: "completed" }), expect.objectContaining({ title: delivery, status: "active" })], coverageEndEntryId: "a-start" }) },
			sessionNames: [],
		});
	} finally {
		await handlers["session_shutdown"]({}, ctx);
	}
});

for (const protection of ["automatic", "manual session name during request", "manual Recap heading after reload"]) {
	test(`Recap uses covered evidence to correct title and close the right tasks (${protection})`, async () => {
		const oldTitle = "批量更新示例标题";
		const title = "会话 Recap 任务与标题修复";
		const manual = "用户固定的手动标题";
		const tasks = [
			{ id: "batch", title: oldTitle, status: "active" },
			{ id: "html", title: "制作 Recap HTML 机制图", status: "active" },
			{ id: "recap", title, status: "active" },
		];
		const heading = protection === "manual Recap heading after reload" ? manual : oldTitle;
		const oldResult = { title: heading, tasks, recap: `○ ${heading}\n├─ 1.${oldTitle} ◐\n├─ 2.${tasks[1].title} ◐\n└─ 3.${title} ◐`, revision: 7, coverageEndEntryId: "a-covered" };
		currentSessionName = heading;
		sessionNames.length = 0;
		entries = [
			{ id: "u-main", type: "message", message: { role: "user", content: "请修复 Recap 会话标题与任务流转。" } },
			{ id: "a-main", type: "message", message: { role: "assistant", content: "正在处理标题选题和任务状态。" } },
			{ id: "u-plan", type: "message", message: { role: "user", content: "能否批量更新示例标题？只看可行性。" } },
			{ id: "a-plan", type: "message", message: { role: "assistant", content: "已给出批量改名可行性评估，未开始改名。" } },
			{ id: "u-html", type: "message", message: { role: "user", content: "顺便制作 Recap HTML 机制图。" } },
			{ id: "a-html-tool", type: "message", message: { role: "assistant", content: [{ type: "text", text: "未公开中间状态" }, { type: "toolCall", name: "fixture" }] } },
			{ id: "tool-html", type: "message", message: { role: "toolResult", content: "仅夹具工具输出" } },
			{ id: "a-html", type: "message", message: { role: "assistant", content: "Recap HTML 机制图已交付并完成检查。" } },
			...Array.from({ length: 18 }, (_, index) => [
				{ id: `u-other-${index}`, type: "message", message: { role: "user", content: `阅读独立示例 ${index}。${"税目议程测试文字".repeat(100)}` } },
				{ id: `a-other-${index}`, type: "message", message: { role: "assistant", content: `已核对这则示例 ${index}。${"测试无关文字数据".repeat(100)}` } },
			]).flat(),
			{ id: "u-covered", type: "message", message: { role: "user", content: "看一下排队日志。" } },
			{ id: "a-covered", type: "message", message: { role: "assistant", content: "已核对排队日志。" } },
			{ id: "r7", type: "custom", customType: "session-recap-title:result", data: oldResult },
			...(heading === manual ? [{ id: "manual", type: "custom", customType: "session-recap-title:manual-title", data: { title: manual } }] : []),
		];
		const before = JSON.stringify(entries);
		const savedLength = entries.length;
		const { commands, handlers, ctx } = boot();
		try {
			await handlers["session_start"]({}, ctx);
			expect(appendedData).toEqual([]);
			expect(recapCalls).toBe(0);
			entries.push(
				{ id: "u-now", type: "message", message: { role: "user", content: "回到 Recap 的标题和任务流转修复，只先核对进度。" } },
				{ id: "a-now", type: "message", message: { role: "assistant", content: "正在核对标题选题与任务流转；主修复仍在进行，本轮没重做机制图，也没执行批量改名。" } },
			);
			recapSimpleImpl = async () => {
				if (protection === "manual session name during request") currentSessionName = manual;
				const canSeePlan = lastRecapPrompt.includes("已给出批量改名可行性评估，未开始改名");
				const canSeeDelivery = lastRecapPrompt.includes("Recap HTML 机制图已交付并完成检查");
				return { content: [{ type: "text", text: JSON.stringify({ title, titleEvidence: "u-main", tasks: [
					...(canSeePlan ? [{ id: "batch", title: "评估批量改名可行性", status: "completed", evidence: "a-plan" }] : []),
					...(canSeeDelivery ? [{ id: "html", title: tasks[1].title, status: "completed", evidence: "a-html" }] : []),
				] }) }], stopReason: "end" };
			};
			await commands["recap"]("", ctx);
			const saved = appendedData.filter(({ customType }) => customType === "session-recap-title:result").at(-1)?.data;
			expect({ saved, name: currentSessionName, deltaContainsHistory: recapDelta(lastRecapPrompt).includes("机制图已交付"), historyUnmodified: JSON.stringify(entries.slice(0, savedLength)) === before }).toEqual({
				saved: expect.objectContaining({ title: heading === manual ? manual : title, tasks: [
					{ id: "batch", title: "评估批量改名可行性", status: "completed" },
					{ ...tasks[1], status: "completed" }, tasks[2],
				], coverageEndEntryId: "a-now", revision: 8, parentRevision: 7 }),
				name: protection === "automatic" ? title : manual,
				deltaContainsHistory: false,
				historyUnmodified: true,
			});
			expect(lastRecapPrompt).toContain("Recap HTML 机制图已交付并完成检查");
			expect(lastRecapPrompt).not.toContain("仅夹具工具输出");
			expect(lastRecapPrompt).not.toContain("未公开中间状态");
			expect(saved).not.toHaveProperty("titleEvidence");
		} finally {
			await handlers["session_shutdown"]({}, ctx);
		}
	});
}

test.each([
	{ title: "从已覆盖回答凭空新增", status: "completed", evidence: "a-covered" },
	{ id: "done", title: "用已覆盖回答重开", status: "active", evidence: "a-covered" },
	{ id: "open", title: "用取消的回复结项", status: "completed", evidence: "a-aborted" },
	{ id: "open", title: "用不存在的回复结项", status: "completed", evidence: "a-unknown" },
])("Recap rejects unsupported task evidence: $title", async (patch) => {
	const title = "导出诊断报告";
	const tasks = [{ id: "done", title: "整理诊断数据", status: "completed" }, { id: "open", title, status: "active" }];
	currentSessionName = title;
	entries = [
		{ id: "u-covered", type: "message", message: { role: "user", content: "整理诊断数据并导出报告。" } },
		{ id: "a-covered", type: "message", message: { role: "assistant", content: "诊断数据已整理，报告正在生成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: { title, tasks, recap: `○ ${title}\n└─ 1.${title} ◐`, coverageEndEntryId: "a-covered" } },
		{ id: "u-check", type: "message", message: { role: "user", content: "查看导出状态。" } },
		{ id: "a-aborted", type: "message", message: { role: "assistant", stopReason: "aborted", content: "中断前的未确认报告" } },
		{ id: "a-check", type: "message", message: { role: "assistant", content: "已经核对导出的实际状态，报告仍在生成，没有交付或验收完成的证据。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [patch] }) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers["session_start"]({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(2);
		expect(lastRecapPrompt).toContain("Assistant [a-covered]");
		expect(lastRecapPrompt).toContain("Assistant [a-check]");
		expect(lastRecapPrompt.split("<invalid-output>")[0]).not.toContain("中断前的未确认报告");
		expect(appendedData.filter(({ customType }) => customType === "session-recap-title:result")).toEqual([]);
		expect(currentSessionName).toBe(title);
	} finally {
		await handlers["session_shutdown"]({}, ctx);
	}
});

test("an automatic title can be corrected without inventing a task", async () => {
	const old = "通用咨询讨论";
	const title = "发票对账可行性评估";
	currentSessionName = old;
	sessionNames.length = 0;
	entries = [
		{ id: "t1", type: "custom", customType: "session-recap-title:title", data: { title: old } },
		{ id: "u1", type: "message", message: { role: "user", content: "只讨论发票对账能否自动化，不需要执行。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "可以读取发票和账单的共同字段作初步匹配；目前只讨论可行性，没有执行任何对账。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, titleEvidence: "u1", tasks: [] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(sessionNames).toEqual([title]);
		expect(appendedData.find(({ customType }) => customType === "session-recap-title:result")?.data).toMatchObject({ recap: "", tasks: [], title, coverageEndEntryId: "a1" });
	} finally {
		await f.handlers.session_shutdown({}, f.ctx);
	}
});

test("repairs an invalid Recap response before consuming automatic retry", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	recapCalls = 0;
	currentSessionName = GOOD_TITLE;
	entries = [
		{ id: "t1", type: "custom", customType: "session-recap-title:title", data: { title: GOOD_TITLE } },
		{ id: "u1", type: "message", message: { role: "user", content: "修复 Recap 输出" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已确认问题并完成验证，准备保存任务流转。" } },
	];
	let responses = 0;
	recapSimpleImpl = async () => {
		responses++;
		if (responses === 1) return { content: [{ type: "text", text: "这不是合法的 Recap JSON" }], stopReason: "stop" };
		return { content: [{ type: "text", text: GOOD_RECAP }], stopReason: "stop" };
	};
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));

	expect(recapCalls).toBe(2);
	expect(lastRecapOptions.maxTokens).toBeUndefined();
	expect(appendedData.some((entry) => entry.customType === "session-recap-title:result")).toBe(true);
	expect(appendedData.some((entry) => entry.customType === "session-recap-title:attempt")).toBe(false);
	expect(lastRecapPrompt).toContain("<invalid-output>");
});

test("title generation keeps retrying when Recap also fails", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复标题重试" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "首轮回答已经完成并确认结果正常。" } },
	];
	let attempts = 0;
	recapSimpleImpl = async () => {
		throw new Error("recap unavailable");
	};
	completeSimpleImpl = async () => {
		attempts++;
		if (attempts <= 3) throw new Error("temporary failure");
		return { content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" };
	};
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	for (let i = 0; i < 3; i++) {
		await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
		await new Promise((r) => setTimeout(r, 40));
	}
	expect(titleCalls).toBe(3);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(4);
	expect(sessionNames).toEqual([GOOD_TITLE]);
});

test("recap title accepts a direct concise title", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "侬好" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已经完成这个任务并确认结果正常。" } },
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: "修复扩展问题并完成验证" }],
		stopReason: "end",
		usage: { input_tokens: 5, output_tokens: 3 },
	});
	recapSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title: "修复扩展问题并完成验证", tasks: [{ title: "侬好测试", status: "active", evidence: "a1" }] }) }],
		stopReason: "end",
	});
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(sessionNames).toEqual(["修复扩展问题并完成验证"]);
});

test("first title waits until the final answer settles", async () => {
	sessionNames.length = 0;
	titleCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请完成这个任务" } },
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: GOOD_TITLE }],
		stopReason: "end",
		usage: { input_tokens: 5, output_tokens: 8 },
	});
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(0);
	expect(sessionNames).toEqual([]);

	entries.push({ id: "a1", type: "message", message: { role: "assistant", content: "已完成" } });
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(1);
	expect(lastPrompt).toContain("请完成这个任务");
	expect(lastPrompt).toContain("已完成");
	expect(sessionNames).toEqual([GOOD_TITLE]);
});

test("a successful Recap satisfies a failed initial title", async () => {
	sessionNames.length = 0;
	notifications.length = 0;
	appendedEntries.length = 0;
	titleCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复右键菜单" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已完成首轮修复，并确认相关行为和验证结果正常。" } },
	];
	completeSimpleImpl = async () => {
		throw new Error("api down");
	};
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(1);
	// Successful cumulative Recap supplies the authoritative title and ends the
	// redundant first-title retry path.
	expect(sessionNames).toEqual([GOOD_TITLE]);

	entries.push(
		{ id: "u2", type: "message", message: { role: "user", content: "继续处理其他问题" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "后续问题也已经完成处理并确认结果。" } },
	);
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: GOOD_TITLE }],
		stopReason: "end",
		usage: { input_tokens: 5, output_tokens: 8 },
	});
	await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
	await new Promise((r) => setTimeout(r, 100));
	expect(titleCalls).toBe(1);
	expect(lastPrompt).toContain("修复右键菜单");
	expect(lastPrompt).toContain("已完成首轮修复");
	expect(lastPrompt).not.toContain("继续处理其他问题");
	expect(sessionNames).toEqual([GOOD_TITLE]);
});

test("a failed first title retries without another settled answer", async () => {
	sessionNames.length = 0;
	notifications.length = 0;
	titleCalls = 0;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复标题重试" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "首轮回答已经完成并确认结果正常。" } },
	];
	let calls = 0;
	recapSimpleImpl = async () => {
		throw new Error("recap unavailable");
	};
	completeSimpleImpl = async () => {
		calls++;
		if (calls === 1) throw new Error("temporary failure");
		return { content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end" };
	};
	const { handlers, ctx } = boot();
	await handlers["session_start"]({ type: "session_start", reason: "startup" }, ctx);
	const originalSetTimeout = globalThis.setTimeout;
	globalThis.setTimeout = ((handler: (...args: any[]) => void, _delay?: number, ...args: any[]) =>
		originalSetTimeout(handler, 0, ...args)) as typeof setTimeout;
	try {
		await handlers["agent_settled"]({ type: "agent_settled" }, ctx);
		await new Promise((resolve) => originalSetTimeout(resolve, 50));
		expect(titleCalls).toBe(2);
		expect(sessionNames).toEqual([GOOD_TITLE]);
	} finally {
		globalThis.setTimeout = originalSetTimeout;
	}
});
