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
import { withEvidenceQuotes } from "./evidence-quote-fixture.mjs";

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
let useFixtureQuotes = true;
let titleCalls = 0;
let recapCalls = 0;
let currentSessionName: string | undefined;
let widgetLines: string[] | undefined;
const renderedWidget = () => widgetLines?.join("\n") ?? "";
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
		const kind: CallKind = prompt.includes("<conversation-delta>") || prompt.includes("独立证据校验者") ? "recap" : "title";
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
		return kind === "recap" ? recapSimpleImpl().then(response => useFixtureQuotes ? withEvidenceQuotes(response, entries) : response) : completeSimpleImpl(options?.signal, kind);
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
	widgetLines = undefined;
	fallbackSpec = undefined;
	appendedData.length = 0;
	recapCalls = 0;
	lastRecapOptions = {};
	lastRecapPrompt = "";
	recapPrompts = [];
	useFixtureQuotes = true;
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
	const descriptions: Record<string, string> = {};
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
		registerCommand: (name: string, def: { description: string; handler: (args: string, ctx: unknown) => Promise<void> }) => {
			commands[name] = def.handler;
			descriptions[name] = def.description;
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
			setWidget: (_key: string, lines: string[] | undefined) => { widgetLines = lines; },
			theme: { fg: (s: string) => s, bold: (s: string) => s },
		},
	};
	return { handlers, commands, descriptions, ctx, events };
}

test("recap command identifies the current package version", () => {
	const version = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
	expect(boot().descriptions.recap).toContain(`(v${version})`);
});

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
	expect(lastPrompt).toContain("标题中的对象、动作和业务术语均以会话内容为依据");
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

test.each([
	{ label: "identical updates are applied once", conflict: false },
	{ label: "conflicting updates remain disputed", conflict: true },
])("duplicate task IDs preserve identity: $label", async ({ conflict }) => {
	const title = "草稿并发保护";
	const old = { id: "stable-protection", title: "草稿并发写入保护", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复草稿并发写入保护。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "草稿并发写入保护尚未完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [], pendingTasks: [old], taskOrder: [old.id], recap: `○ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续完成草稿并发写入保护。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "草稿并发写入保护已完成并通过验证；仓库维护被锁挡住，本轮没有修改仓库设置。" } },
	];
	const completed = { ...old, status: "completed", evidence: "a2", evidenceQuote: "草稿并发写入保护已完成并通过验证" };
	const second = conflict ? { ...old, status: "blocked", evidence: "a2", evidenceQuote: "仓库维护被锁挡住" } : completed;
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [completed, second] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		if (conflict) {
			expect(recapCalls).toBe(2);
			expect(saved).toBeUndefined();
			expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data).toMatchObject({ disputedTaskIds: [old.id] });
		} else {
			expect(recapCalls).toBe(1);
			expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...old, status: "completed" }] });
			expect(saved.tasks).toHaveLength(1);
		}
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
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
		{ id: `a${index + 1}`, type: "message", message: { role: "assistant", content: `turn-${index + 1} assistant 已完成窗口回顾 ${"y".repeat(1150)}` } },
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
	let taskId: string | undefined;
	for (const [index, step] of ["核验消息顺序", "合入主线", "清理红测工作树"].entries()) {
		entries.push(
			{ id: `u${index + 2}`, type: "message", message: { role: "user", content: step } },
			{ id: `a${index + 2}`, type: "message", message: { role: "assistant", content: `已${step}。乐观消息恢复后保持原顺序，未重复插入；${index === 2 ? "全部后续验收已完成" : "后续交付仍在进行中"}。` } },
		);
		const task = { ...(taskId ? { id: taskId } : {}), title, status: index === 2 ? "completed" : "active" };
		recapSimpleImpl = async () => ({
			content: [{ type: "text", text: JSON.stringify({ title: `完成${step}`, tasks: [{ ...task, evidence: `a${index + 2}`, ...(index === 2 ? { evidenceQuote: "全部后续验收已完成" } : {}) }] }) }],
			stopReason: "end",
		});
		await commands["recap"]("", ctx);
		const saved = appendedData.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data as { title: string; tasks: Array<{ id: string; title: string; status: string }> };
		if (!taskId) {
			taskId = saved.tasks[0].id;
			expect(taskId).toMatch(/^task-h[0-9a-f]{16}$/);
		}
		expect(saved.title).toBe(title);
		expect(saved.tasks).toEqual([{ id: taskId, title, status: task.status }]);
		expect(lastRecapPrompt).toContain(`"title": "${title}"`);
	}
	expect(sessionNames).toEqual([]);
	await handlers["session_shutdown"]({}, ctx);
});

test.each([
	{ label: "unissued stable ID", suppliedId: "task-h1234567890abcdef", fresh: true, repair: false },
	{ label: "uncorroborated weak position", suppliedId: "task-1", fresh: true, repair: true },
	{ label: "saved numeric hash ID", suppliedId: "task-5310349597844962", fresh: false, repair: false },
])("Recap only preserves identity backed by the baseline: $label", async ({ suppliedId, fresh, repair }) => {
	const title = "账单导出范围核对";
	const earlier = { id: "task-5310349597844962", title: "复核账单导出范围", status: "completed" };
	const change = fresh
		? { title: "实施账单导出范围校验", status: "completed" }
		: { title: "复核账单导出范围与范围默认值", status: "completed" };
	currentSessionName = title;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "复核导出范围。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已交付账单范围复核报告。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [earlier], recap: `○ ${title}\n└─ 1.${earlier.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: fresh ? "接下来实施范围校验。" : "补核默认导出的范围。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: fresh
			? "范围校验已在导出入口实际实现，针对正确范围和越界范围的回归都已通过，原复核报告原样保留。"
			: "已完成的复核账单导出范围应更名为复核账单导出范围与范围默认值；默认导出范围已按真实配置和调用链核实。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: [{ ...change, ...(repair && lastRecapPrompt.includes("<invalid-output>") ? {} : { id: suppliedId }), evidence: "a2",
			...(!fresh ? { evidenceQuote: "已完成的复核账单导出范围应更名为复核账单导出范围与范围默认值" } : {}) }],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data;
		expect(recapCalls).toBe(repair ? 2 : 1);
		if (fresh) expect(saved?.tasks?.[1]?.id === suppliedId).toBe(false);
		expect(structuredClone(saved)).toMatchObject({ coverageEndEntryId: "a2", tasks: fresh
			? [earlier, { ...change, id: expect.stringMatching(/^task-h[0-9a-f]{16}$/) }]
			: [{ ...change, id: earlier.id }] });
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test("an unrepaired ambiguous weak ID never overwrites a task or advances coverage", async () => {
	const title = "账单导出范围核对";
	const earlier = { id: "stable-review", title: "复核账单导出范围", status: "completed" };
	currentSessionName = title;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "复核导出范围。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已经完成账单导出范围的独立复核报告。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [earlier], recap: `○ ${title}\n└─ 1.${earlier.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "实现并检查实际导出范围校验。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "范围校验已在导出入口实际实现，针对正确范围和越界范围的回归都已通过。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: [{ id: "task-1", title: "实施账单导出范围校验", status: "completed", evidence: "a2" }],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toEqual([]);
		expect(entries.find(row => row.id === "r1")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [earlier] });
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test.each([
	{ label: "repair silently drops the disputed existing task", repair: "omit", valid: false },
	{ label: "repair only repeats the old state", repair: "unchanged", valid: false },
	{ label: "repair explicitly corrects the existing task", repair: "correct", valid: true },
])("repair must address an invalid proposed change to an existing task: $label", async ({ repair, valid }) => {
	const title = "账单导出范围修复";
	const task = { id: "stable-main", title: "修复账单导出范围", status: "completed" };
	const narrowed = "修复账单导出范围的辅助校验";
	const oldAnswer = "账单导出范围的辅助校验已修复并合入，本轮报告认为真实导出范围修好了。";
	const newAnswer = "独立复核已交付：修复账单导出范围并未覆盖真实链路；此前任务“修复账单导出范围”应更名为“修复账单导出范围的辅助校验”。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复账单导出范围。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: oldAnswer } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "独立复核账单导出范围的真实调用链。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: newAnswer } },
	];
	const review = { title: "独立复核账单导出范围的真实调用链", status: "completed", evidence: "a2", evidenceQuote: "独立复核已交付" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: lastRecapPrompt.includes("<invalid-output>")
		? [...(repair === "correct" ? [{ ...task, title: narrowed, evidence: "a2", evidenceQuote: "此前任务“修复账单导出范围”应更名为“修复账单导出范围的辅助校验”" }]
			: repair === "unchanged" ? [task] : []), review]
		: [{ ...task, title: narrowed, evidence: "a1", evidenceQuote: "账单导出范围的辅助校验已修复并合入" }, review],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(2);
		expect(recapPrompts[1]).toContain("必须引用 conversation-delta 中本轮最终回答的直接证据");
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, title: narrowed }, { title: review.title, status: "completed" }] });
		else {
			expect(saved).toHaveLength(0);
			expect(entries.find(row => row.id === "r1")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [task] });
		}
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test.each([
	{ label: "two unsupported changes", prefix: [] },
	{ label: "malformed item precedes the changes", prefix: [null] },
	{ label: "ambiguous weak item precedes the changes", prefix: [{ id: "task-1", title: "全新工作", status: "completed", evidence: "a2", evidenceQuote: "独立复核已交付" }] },
])("repair cannot silently drop a second disputed existing task: $label", async ({ prefix }) => {
	const title = "账单导出范围与日期筛选";
	const first = { id: "stable-first", title: "修复账单导出范围", status: "completed" };
	const second = { id: "stable-second", title: "修复账单日期筛选", status: "completed" };
	const narrowedFirst = "修复账单导出范围的辅助校验";
	const narrowedSecond = "修复账单日期筛选的辅助校验";
	const oldAnswer = "已完成账单导出范围与日期筛选的辅助校验并合入，报告称两个问题均已修好。";
	const newAnswer = "独立复核已交付：此前任务“修复账单导出范围”应更名为“修复账单导出范围的辅助校验”；此前任务“修复账单日期筛选”应更名为“修复账单日期筛选的辅助校验”，真实入口尚未验证。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复账单导出范围和日期筛选。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: oldAnswer } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [first, second], recap: `○ ${title}\n├─ 1.${first.title} ✓\n└─ 2.${second.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "独立复核账单导出范围和日期筛选。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: newAnswer } },
	];
	const review = { title: "独立复核账单导出范围和日期筛选", status: "completed", evidence: "a2", evidenceQuote: "独立复核已交付" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: lastRecapPrompt.includes("<invalid-output>")
		? [{ ...first, title: narrowedFirst, evidence: "a2", evidenceQuote: "此前任务“修复账单导出范围”应更名为“修复账单导出范围的辅助校验”" }, review]
		: [...prefix, { ...first, title: narrowedFirst, evidence: "a1", evidenceQuote: "已完成账单导出范围与日期筛选的辅助校验并合入" },
			{ ...second, title: narrowedSecond, evidence: "a1", evidenceQuote: "已完成账单导出范围与日期筛选的辅助校验并合入" }, review],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(entries.find(row => row.id === "r1")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [first, second] });
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test("unstarted correction retains task identity without misleading legacy consumers", async () => {
	const title = "账单导出范围修复";
	const old = { id: "stable-main", title: "修复账单导出范围", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复账单导出范围。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已修改范围校验辅助函数并通过测试，当时报告称问题已经修复。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "独立复核实际导出调用链。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "独立复核已交付，账单导出范围仍未修好；本次只读核查，没有修改生产源码。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...old, status: "pending", evidence: "a2", evidenceQuote: "账单导出范围仍未修好" },
		{ title: "独立复核实际导出调用链", status: "completed", evidence: "a2", evidenceQuote: "独立复核已交付" },
	] }) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		const first = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(first?.coverageEndEntryId).toBe("a2");
		expect(first.tasks).toHaveLength(1);
		expect(first.tasks[0]).toMatchObject({ title: "独立复核实际导出调用链", status: "completed" });
		expect(first.pendingTasks).toEqual([{ ...old, status: "pending" }]);
		expect(first.taskOrder).toEqual([old.id, first.tasks[0].id]);
		expect(first.recap).not.toContain(old.title);
		entries.push(
			{ id: "u3", type: "message", message: { role: "user", content: "修复真实导出调用链并完成验收。" } },
			{ id: "a3", type: "message", message: { role: "assistant", content: "账单导出范围修复已完成，并通过真实调用链回归，相关检查均已交付。" } },
		);
		recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
			{ ...old, status: "completed", evidence: "a3", evidenceQuote: "账单导出范围修复已完成，并通过真实调用链回归" },
		] }) }], stopReason: "end" });
		await commands.recap("", ctx);
		const second = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(lastRecapPrompt).toContain(old.id);
		expect(second?.coverageEndEntryId).toBe("a3");
		expect(second.tasks[0]).toEqual(old);
		expect(second.pendingTasks ?? []).toEqual([]);
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test.each(["manual", "automatic"] as const)("unresolved task identity survives a new turn and reload (%s)", async (mode) => {
	const title = "账单导出范围修复";
	const task = { id: "stable-main", title: "修复账单导出范围", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复账单导出范围。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已修改范围校验辅助函数并通过测试，当时报告称问题已经修复。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "独立复核实际导出调用链。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "独立复核已交付，账单导出范围仍未修好；本次只读核查，没有修改生产源码。" } },
	];
	let phase = 0;
	recapSimpleImpl = async () => {
		const repair = lastRecapPrompt.includes("<invalid-output>");
		const tasks = phase === 0
			? repair ? [] : [{ ...task, status: "blocked", evidence: "a2", evidenceQuote: "账单导出范围仍未修好" }]
			: phase === 1
				? [{ title: "独立核实复核判断", status: "completed", evidence: "a3", evidenceQuote: "独立核实已交付" }]
				: [{ ...task, status: "pending", evidence: "a2", evidenceQuote: "账单导出范围仍未修好" },
					{ title: "独立复核实际导出调用链", status: "completed", evidence: "a2", evidenceQuote: "独立复核已交付" },
					{ title: "独立核实复核判断", status: "completed", evidence: "a3", evidenceQuote: "独立核实已交付" }];
		return { content: [{ type: "text", text: JSON.stringify({ title, tasks }) }], stopReason: "end" };
	};
	let f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		if (mode === "manual") await f.commands.recap("", f.ctx);
		else {
			await f.handlers.agent_settled({}, f.ctx);
			await new Promise(resolve => setTimeout(resolve, 100));
		}
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data).toMatchObject({ disputedTaskIds: [task.id] });
		await f.handlers.session_shutdown({}, f.ctx);
		entries.push(
			{ id: "u3", type: "message", message: { role: "user", content: "请独立核实这个复核判断。" } },
			{ id: "a3", type: "message", message: { role: "assistant", content: "独立核实已交付，确认真实调用链仍缺少校验；本次没有修改任何源码。" } },
		);
		phase = 1;
		f = boot();
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		phase = 2;
		await f.commands.recap("", f.ctx);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a3");
		expect(saved.pendingTasks).toEqual([{ ...task, status: "pending" }]);
		expect(saved.tasks.map((item: { title: string }) => item.title)).toEqual(["独立复核实际导出调用链", "独立核实复核判断"]);
	} finally {
		await f.handlers.session_shutdown({}, f.ctx);
	}
});

test("a disputed completed task is visibly marked uncertain after failure and reload", async () => {
	const title = "账单导出范围修复";
	const task = { id: "stable-main", title: "修复账单导出范围", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复账单导出范围。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "范围校验已修改并通过定向测试，当时报告问题已经修复。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "独立复核真实调用链。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "独立复核已交付，账单导出范围仍未修好；本次只读核查，没有修改生产源码。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [] : [{ ...task, status: "blocked", evidence: "a2", evidenceQuote: "账单导出范围仍未修好" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(renderedWidget()).toContain(`${task.title} ⚠ 待核实`);
		expect(renderedWidget()).not.toContain(`${task.title} ✓`);
		await f.handlers.session_shutdown({}, f.ctx);
		widgetLines = undefined;
		await f.handlers.session_start({}, f.ctx);
		expect(renderedWidget()).toContain(`${task.title} ⚠ 待核实`);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each(["manual", "automatic"] as const)("provider failure during repair retains disputed task identity (%s)", async (mode) => {
	const title = "账单导出范围修复";
	const task = { id: "stable-main", title: "修复账单导出范围", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复账单导出范围。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "范围校验辅助函数已修改，并通过定向测试，当时报告问题已经修复。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "独立复核真实调用链。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "独立复核已交付，账单导出范围仍未修好；本次只读核查，没有修改生产源码。" } },
	];
	recapSimpleImpl = async () => lastRecapPrompt.includes("<invalid-output>")
		? { content: [], stopReason: "error", errorMessage: "provider unavailable" }
		: { content: [{ type: "text", text: JSON.stringify({ title, tasks: [{ ...task, status: "blocked", evidence: "a2", evidenceQuote: "账单导出范围仍未修好" }] }) }], stopReason: "end" };
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		if (mode === "manual") await f.commands.recap("", f.ctx);
		else { await f.handlers.agent_settled({}, f.ctx); await new Promise(resolve => setTimeout(resolve, 100)); }
		expect(recapCalls).toBe(2);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data).toMatchObject({ disputedTaskIds: [task.id] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "requested work has not started", answer: "实际修复尚未开始，本轮只交付方案评估，没有修改任何生产源码。", quote: "实际修复尚未开始", valid: true },
	{ label: "prior completion was explicitly disproved", answer: "独立核查已交付，实际修复仍未修好，本轮只读且没有修改生产源码。", quote: "实际修复仍未修好", valid: true },
	{ label: "explicit remaining work is not started", answer: "临时证据核对没有做完，本轮仅列出剩余事项，没有开始任何后续操作。", quote: "临时证据核对没有做完", valid: true },
	{ label: "completed is not pending", answer: "实际修复已经完成并通过回归，本轮已交付全部确认的修改与结果。", quote: "实际修复已经完成并通过回归", valid: false },
	{ label: "active is not pending", answer: "实际修复已经开始，当前正在检查真实调用链并继续完成剩余工作。", quote: "实际修复已经开始，当前正在检查真实调用链", valid: false },
	{ label: "blocked is not pending", answer: "实际修复被维护队列挡住，须等待锁释放才能继续，当前尚未完成交付。", quote: "实际修复被维护队列挡住", valid: false },
])("pending status requires explicit unfinished evidence: $label", async ({ answer, quote, valid }) => {
	const title = "账单导出范围修复";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复账单导出范围。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "修复账单导出范围", status: "pending", evidence: "a1", evidenceQuote: quote, requestEvidence: "u1", requestQuote: "修复账单导出范围。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a1", pendingTasks: [{ title: "修复账单导出范围", status: "pending" }], tasks: [] });
		else expect(saved).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "a discussion of goals is not an implementation request", user: "请回顾并重述我想解决的问题，不清楚就问。", answer: "目前目标是账单导出范围正确，导出修复尚未实施。本轮只重述目标，没有修改任何生产代码。", valid: false },
	{ label: "a feasibility question is not an implementation request", user: "账单导出范围能否直接修复？", answer: "账单导出范围可以改，但导出修复尚未实施。本轮只分析可行性，没有修改任何生产代码。", valid: false },
	{ label: "a partial quote cannot hide a feasibility question", user: "能否直接修复账单导出范围？", requestQuote: "直接修复账单导出范围", answer: "账单导出修复尚未实施。本轮只分析可行性，没有修改任何生产代码。", valid: false },
	{ label: "a prohibition is not an implementation request", user: "不要修复账单导出范围，只做只读调查。", requestQuote: "修复账单导出范围", answer: "账单导出修复尚未实施，本轮只做只读调查，没有修改任何生产代码。", valid: false },
	{ label: "an explicitly forbidden inventory is not authorization", user: "不要列出还有哪些工作没做完。", requestQuote: "列出还有哪些工作没做完", answer: "账单导出修复尚未完成，本轮没有修改任何生产代码，也没有开始修复。", valid: false },
	{ label: "an explicit request authorizes the unfinished task", user: "请修复账单导出范围。", answer: "账单导出修复尚未开始。本轮先核对现状，没有修改生产代码，也没有开始修复。", valid: true },
	{ label: "a colloquial explicit repair request is supported", user: "账单导出范围不对，帮我修。", answer: "账单导出修复尚未开始。本轮先核对现状，没有修改生产代码，也没有开始修复。", valid: true },
	{ label: "an explicit request after an unrelated question remains valid", user: "能否支持预览？请修复账单导出范围。", requestQuote: "请修复账单导出范围。", answer: "账单导出修复尚未开始。本轮先核对现状，没有修改生产代码，也没有开始修复。", valid: true },
	{ label: "an explicit inventory permits reporting remaining work", user: "请列出还有哪些工作没做完。", answer: "账单导出修复尚未完成。本轮只清点剩余工作，没有修改生产代码，也没有开始修复。", valid: true },
	{ label: "inspection of a new issue does not authorize its repair", user: "请检查账单导出实现，列出还缺什么。", answer: "账单导出修复尚未实施。本轮只做只读检查，没有修改生产代码，也没有开始修复。", valid: false },
	{ label: "a short inventory quote cannot hide inspection-only scope", user: "请检查账单导出实现，列出还缺什么。", requestQuote: "列出还缺什么", answer: "账单导出修复尚未实施。本轮只做只读检查，没有修改生产代码，也没有开始修复。", valid: false },
	{ label: "an explicit repair remains authorized alongside inspection", user: "请检查并修复账单导出范围，列出还缺什么。", answer: "账单导出修复尚未开始。本轮先核对现状，没有修改生产代码，也没有开始修复。", valid: true },
])("a new pending task must be grounded in the user request: $label", async ({ user, requestQuote, answer, valid }) => {
	const title = "账单导出范围修复";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: user } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	const quote = answer.match(/账单导出(?:范围可以改，但账单导出)?修复尚未(?:实施|开始|完成)/)?.[0]
		?? answer.match(/导出修复尚未(?:实施|开始|完成)/)?.[0];
	expect(quote).toBeTruthy();
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "账单导出范围修复", status: "pending", evidence: "a1", evidenceQuote: quote, requestEvidence: "u1", requestQuote: requestQuote ?? user },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a1", pendingTasks: [{ title, status: "pending" }] });
		else expect(saved).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ request: "请检查状态，并说清楚剩余工作。", valid: true },
	{ request: "请检查状态，不要说清楚剩余工作。", valid: false },
])("an explicit remaining-work inventory retains the unloaded extension: $valid", async ({ request, valid }) => {
	const title = "检查扩展状态";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "状态检查已完成，扩展在当前进程尚未重新加载，这次没有重启服务。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "检查状态", status: "completed", evidence: "a1", evidenceQuote: "状态检查已完成" },
		{ title: "重新加载扩展", status: "pending", evidence: "a1", evidenceQuote: "扩展在当前进程尚未重新加载", requestEvidence: "u1", requestQuote: "说清楚剩余工作" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a1", pendingTasks: [{ title: "重新加载扩展", status: "pending" }] });
		else expect(saved).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each(["扩展在当前进程尚未重新加载", "扩展在当前进程尚未重新加载；这次没有重启服务。"])("remaining-work inventory cannot silently omit an explicitly unfinished item: %s", async (quote) => {
	const title = "检查扩展状态";
	const request = "请检查状态，并说清楚剩余工作。";
	const answer = "状态检查已完成。回顾保存成功，但是扩展在当前进程尚未重新加载；这次没有重启服务。用户没有要求正式发布，不能把发布写为待办。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u0", type: "message", message: { role: "user", content: "请整理离线文档。" } },
		{ id: "a0", type: "message", message: { role: "assistant", content: "离线文档已完成并交付。" } },
		{ id: "r0", type: "custom", customType: "session-recap-title:result", data: { title, recap: "文档已交付", tasks: [{ id: "old", title: "离线文档", status: "completed" }], revision: 1, coverageEndEntryId: "a0" } },
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [
		{ title: "检查状态", status: "completed", evidence: "a1", evidenceQuote: "状态检查已完成" },
		{ title: "重新加载扩展", status: "pending", evidence: "a1", evidenceQuote: quote, requestEvidence: "u1", requestQuote: request },
	] : [] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 60));
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ coverageEndEntryId: "a1", pendingTasks: [{ title: "重新加载扩展", status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "prohibited inventory", request: "请检查状态，不要说清楚剩余工作。", answer: "状态检查已完成，扩展在当前进程尚未重新加载。" },
	{ label: "absence of a problem is not pending work", request: "请检查状态，并说清楚剩余工作。", answer: "状态检查已完成，系统尚未出现问题。" },
	{ label: "production switch was not requested", request: "请检查状态，并说清楚剩余工作。", answer: "状态检查已完成，生产版本尚未正式切换；用户没有要求正式发布。" },
])("inventory coverage does not invent unrequested work: $label", async ({ request, answer }) => {
	const title = "检查扩展状态";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u0", type: "message", message: { role: "user", content: "请整理离线文档。" } },
		{ id: "a0", type: "message", message: { role: "assistant", content: "离线文档已完成并交付。" } },
		{ id: "r0", type: "custom", customType: "session-recap-title:result", data: { title, recap: "文档已交付", tasks: [{ id: "old", title: "离线文档", status: "completed" }], revision: 1, coverageEndEntryId: "a0" } },
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "检查状态", status: "completed", evidence: "a1", evidenceQuote: "状态检查已完成" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 60));
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data;
		expect(saved?.coverageEndEntryId).toBe("a1");
		expect(saved?.pendingTasks ?? []).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true])("a candidate delivery request does not invent a formal production switch (explicit=%s)", async (explicit) => {
	const title = "草稿生命周期修复";
	const gate = { id: "stable-gate", title: "候选版本验收", status: "blocked" };
	const request = explicit ? "完成候选独立验收并切换正式生产版本。" : "发布窗口释放后立即完成候选独立浏览器验收；所有门禁过了才交付。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "推进草稿修复并验收候选。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "候选的独立实时页面验收被发布窗口挡住。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [gate], recap: `○ ${title}\n└─ 1.${gate.title} ×`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: request } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "候选独立浏览器验收已完成，回归全部通过。没有切换正式生产版本，本轮没有更改其他生产设置。" } },
	];
	const completed = { ...gate, status: "completed", evidence: "a2", evidenceQuote: "候选独立浏览器验收已完成" };
	const production = { title: "正式生产版本切换", status: "pending", evidence: "a2", evidenceQuote: "没有切换正式生产版本", requestEvidence: "u2", requestQuote: request };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [completed] : [completed, production],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(explicit ? 1 : 2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.tasks).toMatchObject([{ ...gate, status: "completed" }]);
		expect(saved?.pendingTasks ?? []).toMatchObject(explicit ? [{ title: production.title, status: "pending" }] : []);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an unrelated prior release cannot authorize another production switch", async () => {
	const title = "库存模块候选验收";
	const old = { id: "stable-release", title: "工资报表正式生产发布", status: "pending" };
	const request = "完成库存模块候选验收并交付。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成工资报表正式生产发布。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "工资报表正式生产发布尚未完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [], pendingTasks: [old], taskOrder: [old.id], recap: `○ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: request } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "库存模块候选浏览器验收已完成，回归全部通过。没有切换正式生产版本，本轮没有更改其他生产设置。" } },
	];
	const done = { title: "库存模块候选验收", status: "completed", evidence: "a2", evidenceQuote: "库存模块候选浏览器验收已完成" };
	const invented = { title: "库存模块正式生产版本切换", status: "pending", evidence: "a2", evidenceQuote: "没有切换正式生产版本", requestEvidence: "u2", requestQuote: request };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [done] : [done, invented],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [{ title: done.title, status: "completed" }], pendingTasks: [old] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true])("a generic pending delivery needs an explicit production request to narrow scope (explicit=%s)", async (explicit) => {
	const title = "草稿生命周期修复";
	const gate = { id: "stable-gate", title: "草稿生命周期修复候选验收", status: "blocked" };
	const delivery = { id: "stable-delivery", title: "合入并发布草稿生命周期修复", status: "pending" };
	const request = explicit ? "完成候选独立验收后切换正式生产版本。" : "发布窗口释放后立即完成候选独立浏览器验收；所有门禁过了才交付。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "继续修好并发写入，跑回归并做独立浏览器验收，通过后再交付。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "候选的独立实时页面验收被排队中的发布窗口挡住，没有合入或发布。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [gate], pendingTasks: [delivery], taskOrder: [gate.id, delivery.id], recap: `○ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: request } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "草稿生命周期修复已完成准入、源码合入和预览。对候选独立开浏览器验收，回归全量通过，隔离数据清理。没有切换正式生产版本。" } },
	];
	const completedGate = { ...gate, status: "completed", evidence: "a2", evidenceQuote: "对候选独立开浏览器验收，回归全量通过" };
	const completedDelivery = { ...delivery, status: "completed", evidence: "a2", evidenceQuote: "草稿生命周期修复已完成准入、源码合入和预览" };
	const invented = { ...delivery, title: "正式生产版本发布草稿生命周期修复", evidence: "a2", evidenceQuote: "没有切换正式生产版本", requestEvidence: "u2", requestQuote: request };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [completedGate, completedDelivery] : [completedGate, invented],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(explicit ? 1 : 2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		if (explicit) expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...gate, status: "completed" }], pendingTasks: [{ id: delivery.id, title: invented.title, status: "pending" }] });
		else {
			expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...gate, status: "completed" }, { ...delivery, status: "completed" }] });
			expect(saved?.pendingTasks ?? []).toEqual([]);
		}
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a direct count in a continuation cannot leave the counted item pending", async () => {
	const title = "分两轮字符计数";
	const first = { id: "stable-first", title: "统计 ABCDE 的字符数", status: "completed" };
	const second = { id: "stable-second", title: "统计 uvwxyz 的字符数", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "分别统计 ABCDE 和 uvwxyz 的字符数，先完成第一项。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "ABCDE 的字符数是 5，uvwxyz 留待下一轮。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [first], pendingTasks: [second], taskOrder: [first.id, second.id], recap: `○ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续完成剩余一项。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "第二项：`uvwxyz` 的字符数是 **6**。两项字符计数结果均已列出，没有进行其他操作。" } },
	];
	const completed = { ...second, status: "completed", evidence: "a2", evidenceQuote: "第二项：`uvwxyz` 的字符数是 **6**" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [completed] : [] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [first, { ...second, status: "completed" }] });
		expect(saved?.pendingTasks ?? []).toEqual([]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "colon", answer: "两项字符数如下：\n\n1. `ABCDE`：**5 个字符**（A、B、C、D、E）\n2. `uvwxyz`：**6 个字符**（u、v、w、x、y、z）", quote: "`uvwxyz`：**6 个字符**" },
	{ label: "total", answer: "第二项 `uvwxyz` 共 **6 个字符**，分别是 u、v、w、x、y、z，以上是剩余一项的完整统计结果。", quote: "第二项 `uvwxyz` 共 **6 个字符**" },
	{ label: "has", answer: "第二项 `uvwxyz` 有 **6 个字符**，分别是 u、v、w、x、y、z，以上是剩余一项的完整统计结果。", quote: "第二项 `uvwxyz` 有 **6 个字符**" },
])("a direct count using $label completes the original pending task", async ({ answer, quote }) => {
	const title = "分两轮字符计数";
	const first = { id: "stable-first", title: "统计 ABCDE 的字符数", status: "completed" };
	const second = { id: "stable-second", title: "统计 uvwxyz 的字符数", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "分别统计 ABCDE 和 uvwxyz 的字符数，先完成第一项。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "ABCDE 的字符数是 5，uvwxyz 留待下一轮。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [first], pendingTasks: [second], taskOrder: [first.id, second.id], recap: `○ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续完成剩余一项。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	const completed = { ...second, status: "completed", evidence: "a2", evidenceQuote: quote };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [completed] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [first, { ...second, status: "completed" }] });
		expect(saved?.pendingTasks ?? []).toEqual([]);
		expect(recapCalls).toBe(1);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a direct character count closes only the counted item and keeps the other pending", async () => {
	const title = "分两轮字符计数";
	const request = "请把两项字符计数作为一个分两轮完成的任务：第一项统计 ABCDE 的字符数，第二项统计 uvwxyz 的字符数。现在只完成第一项，第二项明确留待我下一轮让你完成。只在对话中回答，不使用工具，不读写文件。";
	const answer = "第一项：`ABCDE` 的字符数是 **5**。\n\n第二项 `uvwxyz` 留待你下一轮要求时再统计。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	const done = { title: "统计 ABCDE 的字符数", status: "completed", evidence: "a1", evidenceQuote: "第一项：`ABCDE` 的字符数是 **5**。" };
	const pending = { title: "统计 uvwxyz 的字符数", status: "pending", evidence: "a1", evidenceQuote: "第二项 `uvwxyz` 留待你下一轮要求时再统计。", requestEvidence: "u1", requestQuote: "第二项统计 uvwxyz 的字符数。现在只完成第一项，第二项明确留待我下一轮让你完成。" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [done, pending] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title: done.title, status: "completed" }], pendingTasks: [{ title: pending.title, status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a concise explicit count request preserves the deferred item", async () => {
	const title = "分两轮字符计数";
	const request = "请把两项字符计数作为一个分两轮完成的任务：第一项统计 ABCDE 的字符数，第二项统计 uvwxyz 的字符数。现在只完成第一项，第二项明确留待我下一轮让你完成。只在对话中回答，不使用工具，不读写文件。";
	const answer = "第一项已完成：`ABCDE` 共 **5 个字符**。\n\n第二项 `uvwxyz` 留待你下一轮指示后再统计。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	const done = { title: "统计 ABCDE 的字符数", status: "completed", evidence: "a1", evidenceQuote: "第一项已完成：`ABCDE` 共 **5 个字符**。" };
	const pending = { title: "统计 uvwxyz 的字符数", status: "pending", evidence: "a1", evidenceQuote: "第二项 `uvwxyz` 留待你下一轮指示后再统计。", requestEvidence: "u1", requestQuote: "第二项统计 uvwxyz 的字符数。" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [done] : [done, pending] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a1", pendingTasks: [{ title: pending.title, status: "pending" }] });
		expect(recapCalls).toBe(1);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "explanation", request: "请解释如何统计 uvwxyz 的字符数。", quote: "统计 uvwxyz 的字符数" },
	{ label: "prohibition", request: "请不要统计 uvwxyz 的字符数。", quote: "统计 uvwxyz 的字符数" },
])("a count $label does not authorize a pending calculation", async ({ request, quote }) => {
	const title = "统计 uvwxyz 的字符数";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "这里仅说明请求的内容，`uvwxyz` 的实际字符数留待下一轮统计，本轮没有执行计算或其他操作。" } },
	];
	const pending = { title, status: "pending", evidence: "a1", evidenceQuote: "`uvwxyz` 的实际字符数留待下一轮统计", requestEvidence: "u1", requestQuote: quote };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [] : [pending] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.tasks ?? []).toEqual([]);
		expect(saved?.pendingTasks ?? []).toEqual([]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "another item", title: "统计 uvwxyz 的字符数", answer: "第一项：`ABCDE` 的字符数是 **5**。第二项 `uvwxyz` 还未统计，留待下一轮处理。", quote: "第一项：`ABCDE` 的字符数是 **5**。" },
	{ label: "a different item in the same clause", title: "统计 uvwxyz 的字符数", answer: "对象 `uvwxyz` 与 `ABCDE`：**5 个字符**，前者的统计留待下一轮。", quote: "对象 `uvwxyz` 与 `ABCDE`：**5 个字符**" },
	{ label: "a hypothetical numbered result", title: "统计 uvwxyz 的字符数", answer: "假如 `uvwxyz`：**6 个字符**，这只是示例，实际结果尚未统计。", quote: "假如 `uvwxyz`：**6 个字符**" },
	{ label: "a negated numbered result", title: "统计 uvwxyz 的字符数", answer: "`uvwxyz` 不是 **6 个字符**，实际数值尚未确定，目前只排除了这个猜测，还没有完成统计。", quote: "`uvwxyz` 不是 **6 个字符**" },
	{ label: "hypothetical count", title: "统计 ABCDE 的字符数", answer: "假如 `ABCDE` 的字符数是 **5**，这只是示例，实际统计仍未进行，也没有给出最终结果。", quote: "假如 `ABCDE` 的字符数是 **5**" },
	{ label: "negated count", title: "统计 ABCDE 的字符数", answer: "`ABCDE` 的字符数不是 **5**，实际数值尚未统计，此处只是排除一个猜测。", quote: "`ABCDE` 的字符数不是 **5**" },
])("a character count is not completion evidence for $label", async ({ title, answer, quote }) => {
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: title } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBeGreaterThan(0);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")).toBeUndefined();
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("repair quotes the shared unfinished status of enumerated tasks verbatim", async () => {
	const title = "草稿生命周期修复";
	const request = "请修复并发写入和配额不足时的旧副本保护。";
	const quote = "并发写入、配额时保护旧副本、待发送保存失败恢复还没完成";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: `草稿生命周期修复已开始；${quote}，候选也没验收。` } },
	];
	const pending = (item: string, evidenceQuote: string) => ({ title: item, status: "pending", evidence: "a1", requestEvidence: "u1", requestQuote: request, evidenceQuote });
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [
			{ title, status: "active", evidence: "a1", evidenceQuote: "草稿生命周期修复已开始" },
			pending("并发写入", quote), pending("配额时保护旧副本", quote),
		] : [pending("配额时保护旧副本", "配额时保护旧副本……还没完成")],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title, status: "active" }], pendingTasks: [{ title: "并发写入", status: "pending" }, { title: "配额时保护旧副本", status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("repair drops a recap of prior delivery without creating a new task", async () => {
	const title = "草稿生命周期修复";
	const old = { id: "stable-fix", title: "草稿恢复修复", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复草稿恢复。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "草稿恢复修复已完成并交付。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "回顾一下整条会话，告诉我最后做了哪些修改。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "这里是现有交付的汇总：草稿稳定定位和发送意图校验。本轮没有再改代码、测试或发布。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") && lastRecapPrompt.includes("对既有交付的汇总不是新任务") ? [] : [{ title: "回顾整条会话的最终修改", status: "completed", evidence: "a2", evidenceQuote: "这里是现有交付的汇总：草稿稳定定位和发送意图校验" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [old] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("inspection-only inventory repairs an unrequested fix without dropping the completed audit", async () => {
	const title = "草稿生命周期审计";
	const request = "按这个目标再检查实现，列出还缺什么。现在又出现新问题：文字发送后，新建输入框却出现已经发送过的文字。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "新的草稿生命周期审计已交付。截图对应的具体路径还不能确定，隔离浏览器超时；本轮没有动源码，也没有解决旧文字回填。" } },
	];
	const audit = { title: "草稿生命周期审计", status: "completed", evidence: "a1", evidenceQuote: "新的草稿生命周期审计已交付" };
	const repair = { title: "已发送文字回填新建输入框修复", status: "pending", evidence: "a1", evidenceQuote: "本轮没有动源码，也没有解决旧文字回填", requestEvidence: "u1", requestQuote: request };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [audit] : [audit, repair],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title: audit.title, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("repair removes an unsupported new pending task without dropping a valid completion", async () => {
	const title = "独立页面验收";
	const old = { id: "stable-check", title: "候选页面独立验收", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成候选页面独立验收。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "候选页面验收被排队中的维护窗口挡住，当前不能完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续完成候选页面验收。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "候选页面独立验收已通过，隔离数据清理完成；没有上线正式版本。" } },
	];
	const completion = { ...old, status: "completed", evidence: "a2", evidenceQuote: "候选页面独立验收已通过" };
	const unsupported = { title: "上线正式版本", status: "pending", evidence: "a2", evidenceQuote: "没有上线正式版本" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") && lastRecapPrompt.includes("仅说未做不代表用户要求") ? [completion] : [completion, unsupported],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved.tasks).toEqual([{ ...old, status: "completed" }]);
		expect(saved.pendingTasks).toBeUndefined();
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("repair cites both the unfinished action and its blocker", async () => {
	const title = "数据库迁移";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "执行数据库迁移并检查结果。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据备份已完成。数据库迁移未执行，因为校验锁被占用而受阻。本轮没有修改数据库或切换生产环境。" } },
	];
	const completed = { title: "数据备份", status: "completed", evidence: "a1", evidenceQuote: "数据备份已完成" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [completed,
		{ title: "数据库迁移", status: "blocked", evidence: "a1", evidenceQuote:
			lastRecapPrompt.includes("只说未做或未完成不够") ? "数据库迁移未执行，因为校验锁被占用而受阻" : "数据库迁移未执行" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a1");
		expect(saved.tasks.map((task: any) => [task.title, task.status])).toEqual([["数据备份", "completed"], ["数据库迁移", "blocked"]]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a blocked composite task is split when new evidence addresses only one part", async () => {
	const title = "数据迁移交付";
	const task = { id: "stable-composite", title: "数据备份与审批", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成数据备份和审批。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据备份与审批均被维护窗口挡住，本轮无法开始处理。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在进展如何？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "数据备份已完成并经复核；审批被外部服务维护挡住，本轮没有批准或修改生产环境。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("旧任务的部分范围") ? [
			{ id: task.id, title: "数据备份", status: "completed", evidence: "a2", evidenceQuote: "数据备份已完成并经复核" },
			{ title: "审批", status: "blocked", evidence: "a2", evidenceQuote: "审批被外部服务维护挡住" },
		] : [{ ...task, evidence: "a2", evidenceQuote: "审批被外部服务维护挡住" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved.tasks.map((row: any) => [row.title, row.status])).toEqual([["数据备份", "completed"], ["审批", "blocked"]]);
		expect(saved.tasks[0].id).toBe(task.id);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("partial completion can narrow a blocked maintenance task to the completed part", async () => {
	const title = "工作树交付";
	const task = { id: "stable-maintenance", title: "仓库维护与保全", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成仓库维护和保全。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "仓库维护和保全被并行验证占用锁挡住。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在还不能推进吗？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "仓库告警由另一项受管维护安全处理，我复核了原对象仍可读；关闭自动维护的保护设置被锁和过期认证挡住，没有改。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [
			{ id: task.id, title: "仓库告警安全处理与对象可读性复核", status: "completed", evidence: "a2", evidenceQuote: "仓库告警由另一项受管维护安全处理，我复核了原对象仍可读" },
			{ title: "关闭自动维护保护设置", status: "blocked", evidence: "a2", evidenceQuote: "关闭自动维护的保护设置被锁和过期认证挡住" },
		] : [{ ...task, evidence: "a2", evidenceQuote: "关闭自动维护的保护设置被锁和过期认证挡住" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [
			{ id: task.id, title: "仓库告警安全处理与对象可读性复核", status: "completed" },
			{ title: "关闭自动维护保护设置", status: "blocked" },
		] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true, "unrelated"] as const)("narrowing a partially completed blocked task preserves completed work (separate=%s)", async (separate) => {
	const title = "工作树交付";
	const task = { id: "stable-maintenance", title: "仓库维护与告警清理", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成仓库维护与告警清理。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "仓库维护与告警清理被验证占用锁挡住。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在还不能推进吗？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "仓库告警由另一项受管维护安全处理，我复核了原对象仍可读；关闭自动维护的保护设置被锁和过期认证挡住，没有改。" } },
	];
	const blocked = { title: "关闭自动维护保护设置", status: "blocked", evidence: "a2", evidenceQuote: "关闭自动维护的保护设置被锁和过期认证挡住" };
	const completed = { title: "仓库告警安全处理与对象可读性复核", status: "completed", evidence: "a2", evidenceQuote: "仓库告警由另一项受管维护安全处理，我复核了原对象仍可读" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [{ ...completed, id: task.id }, blocked]
			: [{ ...blocked, id: task.id }, ...(separate ? [{ ...completed, ...(separate === "unrelated" ? { title: "数据库备份" } : {}) }] : [])],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(separate === true ? 1 : 2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		const expected = separate === true ? [{ id: task.id, title: blocked.title, status: "blocked" }, { title: completed.title, status: "completed" }]
			: [{ id: task.id, title: completed.title, status: "completed" }, { title: blocked.title, status: "blocked" }];
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: expected });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a completed sibling permits a distinct blocked remainder to keep the original id", async () => {
	const title = "工作树交付";
	const task = { id: "stable-repository", title: "仓库保全", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成仓库保全。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "仓库保全被维护锁挡住，本轮没有完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在还不能推进吗？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "仓库告警由另一项受管维护安全处理，我复核了原对象仍可读；关闭自动维护的保护设置被锁和过期认证挡住，没有改。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ id: task.id, title: "保护设置", status: "blocked", evidence: "a2", evidenceQuote: "关闭自动维护的保护设置被锁和过期认证挡住，没有改" },
		{ title: "仓库告警处理", status: "completed", evidence: "a2", evidenceQuote: "仓库告警由另一项受管维护安全处理，我复核了原对象仍可读" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [
			{ id: task.id, title: "保护设置", status: "blocked" },
			{ title: "仓库告警处理", status: "completed" },
		] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a broadly named blocked task is reviewed when part is completed", async () => {
	const title = "数据库维护";
	const task = { id: "stable-maintenance", title: "数据库维护", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成数据库维护。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据库维护被维护窗口挡住，备份与审批均未进行，本轮没有修改生产环境。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在进展如何？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "数据库备份已完成并经复核；数据库审批被维护窗口挡住，本轮没有批准或修改生产环境。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("旧任务的部分范围") ? [
			{ id: task.id, title: "数据库备份", status: "completed", evidence: "a2", evidenceQuote: "数据库备份已完成并经复核" },
			{ title: "数据库审批", status: "blocked", evidence: "a2", evidenceQuote: "数据库审批被维护窗口挡住" },
		] : [{ ...task, evidence: "a2", evidenceQuote: "数据库审批被维护窗口挡住" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(recapPrompts[1]).toContain("已完成部分和仍受阻部分都须分别保留");
		expect(recapPrompts[1]).toContain("原 id 若保留 blocked，标题必须收窄为具体受阻事项");
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved.tasks.map((row: any) => [row.title, row.status])).toEqual([["数据库备份", "completed"], ["数据库审批", "blocked"]]);
		expect(saved.tasks[0].id).toBe(task.id);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an independent blocked reproduction cannot reuse a pending fix id", async () => {
	const title = "连续新建回跳修复";
	const fix = { id: "stable-fix", title: "连续新建会话回跳修复", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复连续新建会话回跳。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "连续新建回跳没有真正修好，仍需后续修复。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [], pendingTasks: [fix], taskOrder: [fix.id], recap: `○ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "先做最小复现和集成回归，核实意图归属与连续新建，不要改源码。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "调用关系证据已经确认：新建恢复用工作区键，没接入意图校验。但本轮浏览器隔离数据没有进入真正恢复分支，不能视为完整动态复现。集成复现被缺少无侵入夹具阻塞；未改源码。" } },
	];
	const reproduction = { title: "连续新建回跳的最小复现与集成回归", status: "blocked", evidence: "a2", evidenceQuote: "集成复现被缺少无侵入夹具阻塞" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [reproduction] : [{ ...reproduction, id: fix.id }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ title: reproduction.title, status: "blocked" }], pendingTasks: [fix] });
		expect(saved.tasks[0].id).not.toBe(fix.id);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a completed reproduction does not imply a blocked fix changed scope", async () => {
	const title = "数据写入失败修复";
	const task = { id: "stable-fix", title: "修复数据写入失败", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复数据写入失败。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据写入修复被维护窗口挡住，本轮未修改或提交生产源码。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "先完成独立集成复现。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "数据写入失败的集成复现已完成，夹具已清理，本轮未修改生产源码。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "数据写入集成复现", status: "completed", evidence: "a2", evidenceQuote: "数据写入失败的集成复现已完成" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [task, { title: "数据写入集成复现", status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true])("a changed blocked task cannot disappear from a response (empty=%s)", async (empty) => {
	const title = "数据库维护";
	const task = { id: "stable-maintenance", title: "数据库维护", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成数据库维护。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据库维护被维护窗口挡住，备份与审批均未进行，本轮没有修改生产环境。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续维护并提交报告。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "数据库备份已完成并经复核；数据库审批被维护窗口挡住。报告已交付，本轮没有修改生产环境。" } },
	];
	const report = { title: "提交报告", status: "completed", evidence: "a2", evidenceQuote: "报告已交付" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("旧任务的部分范围") ? [
			{ id: task.id, title: "数据库备份", status: "completed", evidence: "a2", evidenceQuote: "数据库备份已完成并经复核" },
			{ title: "数据库审批", status: "blocked", evidence: "a2", evidenceQuote: "数据库审批被维护窗口挡住" }, report,
		] : empty ? [] : [report],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved.tasks.map((row: any) => [row.title, row.status])).toEqual([["数据库备份", "completed"], ["数据库审批", "blocked"], ["提交报告", "completed"]]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "whole scope is still blocked", answer: "数据备份与审批仍被维护窗口挡住，本轮只能等待窗口，没有修改任何生产环境。", quote: "数据备份与审批仍被维护窗口挡住", valid: true },
	{ label: "mixed completion and block is not one blocked task", answer: "数据备份已完成；审批被维护窗口挡住，本轮没有批准或修改生产环境。", quote: "数据备份已完成；审批被维护窗口挡住", valid: false },
])("unchanged composite blocked scope requires complete evidence: $label", async ({ answer, quote, valid }) => {
	const title = "数据迁移交付";
	const task = { id: "stable-composite", title: "数据备份与审批", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成数据备份和审批。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据备份与审批均被维护窗口挡住，本轮无法开始处理。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在进展如何？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...task, evidence: "a2", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", tasks: [task] });
		else {
			expect(saved).toHaveLength(0);
			expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data).toMatchObject({ disputedTaskIds: [task.id] });
		}
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "assessment remains intact", answer: "数据导入实施被维护锁挡住，本轮没有合入生产环境，已交付的评估保持不变。", valid: true },
	{ label: "assessment itself is explicitly disputed", answer: "数据导入实施被维护锁挡住，之前的方案评估尚未完成，此前完成结论有误。", valid: false },
])("a clearly different implementation can be repaired without reopening a completed assessment: $label", async ({ answer, valid }) => {
	const title = "数据导入方案";
	const task = { id: "stable-review", title: "数据导入方案评估", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "评估数据导入方案。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据导入方案评估已交付，后续实施仍需另行决定。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "完成数据导入方案实施。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...(lastRecapPrompt.includes("<invalid-output>") ? {} : { id: task.id }), title: "数据导入实施", status: "blocked", evidence: "a2", evidenceQuote: "数据导入实施被维护锁挡住" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		if (valid) {
			expect(saved?.coverageEndEntryId).toBe("a2");
			expect(saved.tasks).toMatchObject([task, { title: "数据导入实施", status: "blocked" }]);
		} else {
			expect(saved).toBeUndefined();
			expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data).toMatchObject({ disputedTaskIds: [task.id] });
		}
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "the prior assessment was not disputed", answer: "回主线改动与独立回归已经做完，现被并行稳定窗口挡住，不能对齐主线或合入；这项优化还没有交付。", valid: true },
	{ label: "the prior assessment was explicitly disputed", answer: "回主线改动与独立回归已经做完，现被并行稳定窗口挡住；此前回主线评估尚未完成，原结论有误。", valid: false },
])("same-title assessment is distinguished from a blocked implementation: $label", async ({ answer, valid }) => {
	const title = "工作树关联";
	const old = { id: "stable-review", title: "移除工作树后会话回主线评估", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "评估移除工作树后能否回主线。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "回主线评估已交付，建议统一回主线。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "完成工作树移除后回主线的优化。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		lastRecapPrompt.includes("<invalid-output>")
			? { title: "移除工作树后回主线优化", status: "blocked", evidence: "a2", evidenceQuote: "回主线改动与独立回归已经做完，现被并行稳定窗口挡住" }
			: { ...old, status: "blocked", evidence: "a2", evidenceQuote: "回主线改动与独立回归已经做完，现被并行稳定窗口挡住" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		if (valid) expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [old, { title: "移除工作树后回主线优化", status: "blocked" }] });
		else {
			expect(saved).toBeUndefined();
			expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data).toMatchObject({ disputedTaskIds: [old.id] });
		}
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "unfinished rule does not dispute the completed assessment", answer: "只是确认目标，尚未完成树移除后的规则；本轮没有修改任何生产源码或会话数据。", valid: true },
	{ label: "explicitly unfinished assessment remains disputed", answer: "只是确认目标，尚未完成树移除后的规则；此前回主线评估尚未完成，原结论有误。", valid: false },
])("an unfinished implementation does not automatically dispute an assessment: $label", async ({ answer, valid }) => {
	const title = "工作树关联";
	const old = { id: "stable-review", title: "移除工作树后会话回主线规则评估", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "评估移除工作树后的规则。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "回主线规则评估已交付，建议统一回主线。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "请回顾并重述我想解决的问题。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [] : [{ ...old, status: "pending", evidence: "a2", evidenceQuote: "尚未完成树移除后的规则" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		if (valid) expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [old] });
		else {
			expect(saved).toBeUndefined();
			expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data).toMatchObject({ disputedTaskIds: [old.id] });
		}
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "implementation completion does not resolve an assessment dispute", answer: "数据导入实施已完成，本轮核对生产环境后交付了修改，并未讨论此前评估结论。", quote: "数据导入实施已完成", valid: false },
	{ label: "the assessment itself is explicitly confirmed", answer: "数据导入方案评估已完成，此前的完成结论正确；本轮没有修改任何生产环境。", quote: "数据导入方案评估已完成", valid: true },
])("an outstanding assessment requires evidence about the assessment: $label", async ({ answer, quote, valid }) => {
	const title = "数据导入方案";
	const task = { id: "stable-review", title: "数据导入方案评估", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "评估数据导入方案。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据导入方案评估已交付，后续实施仍需另行决定。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], unresolvedTaskIds: [task.id], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续核对数据导入进展。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...task, evidence: "a2", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		if (valid) expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [task], unresolvedTaskIds: [] });
		else expect(saved).toBeUndefined();
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([undefined, "task-1"])("title-matched prior identity is validated before merge (model id=%s)", async (modelId) => {
	const title = "数据导入方案";
	const task = { id: "stable-review", title: "数据导入方案评估", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "评估数据导入方案。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据导入方案评估已交付，后续实施仍需另行决定。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "请列出还有哪些工作没做完。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "数据导入尚未实施，本轮只核对现状，没有修改任何生产源码；此前交付的报告不受影响。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...(modelId ? { id: modelId } : {}), title: task.title, status: "pending", evidence: "a2", evidenceQuote: "数据导入尚未实施", requestEvidence: "u2", requestQuote: "请列出还有哪些工作没做完。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data).toMatchObject({ disputedTaskIds: [task.id] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an id-less unique title validates and reuses the matching task identity", async () => {
	const title = "数据核对";
	const task = { id: "stable-check", title: "核对数据", status: "active" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "核对数据。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据核对已开始，目前正在检查边界，尚未交付最终结果。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} …`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续核对数据。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "核对数据已完成，结果已交付；本轮没有修改任何生产环境或其他用户的数据。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: task.title, status: "completed", evidence: "a2", evidenceQuote: "核对数据已完成" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an id-less duplicate title cannot choose an existing identity by list order", async () => {
	const title = "数据核对";
	const tasks = [
		{ id: "stable-a", title: "核对数据", status: "active" },
		{ id: "stable-b", title: "核对数据", status: "blocked" },
	];
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "分别核对两批数据。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "其中一批正在核对，另一批被锁挡住，未交付最终结果。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks, recap: `○ ${title}\n├─ 1.核对数据 …\n└─ 2.核对数据 ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续核对数据。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "其中一批数据核对已完成，另一批仍需要处理；没有进一步信息能确定各自身份。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "核对数据", status: "completed", evidence: "a2", evidenceQuote: "其中一批数据核对已完成" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect((appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data as any)?.disputedTaskIds).toEqual(["stable-a", "stable-b"]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "unfinished implementation does not reopen the completed assessment", answer: "数据导入尚未实施，当前只列出后续计划，本轮没有修改任何生产源码。", quote: "数据导入尚未实施", valid: false },
	{ label: "explicit correction of the assessment can reopen it", answer: "此前数据导入方案评估尚未完成，先前完成结论有误，本轮只交付补充材料。", quote: "数据导入方案评估尚未完成", valid: true },
])("reopening an assessment must cite the same deliverable: $label", async ({ answer, quote, valid }) => {
	const title = "数据导入方案";
	const task = { id: "stable-review", title: "数据导入方案评估", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "评估数据导入方案。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "数据导入方案评估已交付，后续实施仍需另行决定。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "核对数据导入的实际进展。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...task, status: "pending", evidence: "a2", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", pendingTasks: [{ ...task, status: "pending" }] });
		else expect(saved).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "missing task order", modify: (data: any) => { delete data.taskOrder; } },
	{ label: "duplicate task identity", modify: (data: any) => { data.pendingTasks[0].id = data.tasks[0].id; } },
	{ label: "unknown ordinary status", modify: (data: any) => { data.tasks[0].status = "mystery"; } },
	{ label: "unresolved identity not present", modify: (data: any) => { data.unresolvedTaskIds = ["unknown"]; } },
	{ label: "duplicate unresolved identity", modify: (data: any) => { data.unresolvedTaskIds = ["stable-done", "stable-done"]; } },
])("malformed pending metadata fails closed: $label", async ({ modify }) => {
	const title = "账单导出范围修复";
	const data: any = { title, recap: `○ ${title}\n└─ 1.完成复核 ✓`,
		tasks: [{ id: "stable-done", title: "完成复核", status: "completed" }],
		pendingTasks: [{ id: "stable-pending", title: "修复导出范围", status: "pending" }],
		taskOrder: ["stable-done", "stable-pending"], revision: 1, coverageEndEntryId: "a1" };
	modify(data);
	currentSessionName = title;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "核对账单导出。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已经完成复核，导出修复仍未开始，未修改任何生产源码。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data },
	];
	const f = boot();
	try {
		await expect(f.handlers.session_start({}, f.ctx)).rejects.toThrow(/Invalid (pending task|unresolved task) metadata/);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "fabricated quote is repaired", quote: "独立页面验收已经完成", repair: true, valid: false },
	{ label: "unrepaired quote preserves old coverage even with fallback", quote: "独立页面验收已经完成", repair: false, valid: false },
	{ label: "user text is not assistant evidence", quote: "请继续完成该验收", repair: false, valid: false },
	{ label: "missing quote is not evidence", quote: undefined, repair: false, valid: false },
	{ label: "empty quote is not evidence", quote: "", repair: false, valid: false },
	{ label: "two-character fragment is not evidence", quote: "独立", repair: false, valid: false },
	{ label: "exact final-answer quote supports a change", quote: "独立页面验收被发布队列挡住，未完成交付", repair: false, valid: true },
])("Recap validates status quotes against final answer: $label", async ({ quote, repair, valid }) => {
	const title = "账单导出页面验收";
	const task = { id: "release", title: "账单导出页面验收", status: "active" };
	const answer = "候选版本的独立页面验收被发布队列挡住，未完成交付；本地回归已经通过。";
	useFixtureQuotes = false;
	currentSessionName = title;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "验收账单导出页面。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "账单导出页面的独立验收工作已开始，现在正在准备候选环境。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ◐`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "请继续完成该验收。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	fallbackSpec = !repair && !valid ? "fixture-backup/fixture-recap" : undefined;
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: [{ ...task, status: repair && lastRecapPrompt.includes("<invalid-output>") ? "blocked" : valid ? "blocked" : "completed",
			evidence: "a2", evidenceQuote: repair && lastRecapPrompt.includes("<invalid-output>") ? "独立页面验收被发布队列挡住，未完成交付" : quote }],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(valid ? 1 : 2);
		if (repair) expect(lastRecapPrompt).toContain("逐字核对标点和空白");
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (repair || valid) {
			expect(saved).toHaveLength(1);
			expect(saved[0].data).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, status: "blocked" }] });
			expect(JSON.stringify(saved[0].data)).not.toContain("evidenceQuote");
		} else {
			expect(saved).toHaveLength(0);
			expect(entries.find(row => row.id === "r1")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [task] });
		}
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test.each([
	{ label: "unfinished is not paused", before: "active", titleChanged: false, answer: "相关工作仍未完成，当前没有说明是否执行，也没有完成最后的资源核对。", quote: "相关工作仍未完成", valid: false },
	{ label: "negated pause is not paused", before: "active", titleChanged: false, answer: "原任务并未暂停，目前仍在执行并逐项核对结果，尚未交付最终验收。", quote: "原任务并未暂停", valid: false },
	{ label: "colloquial negated pause", before: "active", titleChanged: false, answer: "原任务没暂停，目前仍在执行并逐项核对结果，尚未交付最终验收。", quote: "原任务没暂停", valid: false },
	{ label: "explicit pause", before: "active", titleChanged: false, answer: "原任务因为维护窗口冲突已暂停，等到窗口释放后再继续完成相关检查。", quote: "原任务因为维护窗口冲突已暂停", valid: true },
	{ label: "unrelated negation does not negate pause", before: "active", titleChanged: false, answer: "没有更改配置；原任务已暂停，等到维护窗口释放后再继续完成相关检查。", quote: "没有更改配置；原任务已暂停", valid: true },
	{ label: "completed identity cannot simultaneously reopen and rename", before: "completed", titleChanged: true, answer: "工作树优化已经交付，临时资源回收因为维护窗口已暂停，其他工作保持原样。", quote: "临时资源回收因为维护窗口已暂停", valid: false },
])("Recap requires unambiguous pause and identity evidence: $label", async ({ before, titleChanged, answer, quote, valid }) => {
	const title = "工作树归属核对";
	const task = { id: "main", title: "工作树移除后回主线优化", status: before };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "处理工作树归属。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已核对工作树归属并给出了当前阶段的明确结果。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ◐`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "核对剩余工作和当前阶段。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [] : [{ ...task,
			title: titleChanged ? "工作树临时资源回收" : task.title, status: "paused", evidence: "a2", evidenceQuote: quote }],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(valid ? 1 : 2);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, status: "paused" }] });
		else {
			expect(saved).toHaveLength(0);
			expect(entries.find(row => row.id === "r1")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [task] });
		}
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test.each([
	{ label: "unfinished is not active", answer: "只读复盘已经交付，确认连续新建回跳还没有真正修好；本轮没有修改源码。", quote: "连续新建回跳还没有真正修好", valid: false },
	{ label: "negated start is not active", answer: "修复工作尚未开始，当前仅交付问题评估报告，没有改动任何生产源码。", quote: "修复工作尚未开始", valid: false },
	{ label: "colloquial negated activity", answer: "修复工作没开始实施，当前仅交付问题评估报告，没有改动任何生产源码。", quote: "修复工作没开始实施", valid: false },
	{ label: "explicitly ongoing work", answer: "修复已经开始，当前正在检查真实恢复链和输入框的状态，尚未完成验收。", quote: "修复已经开始，当前正在检查真实恢复链", valid: true },
	{ label: "unrelated negation does not negate activity", answer: "没有修改配置；任务正在检查真实运行状态，后续还需要逐项完成完整验证。", quote: "没有修改配置；任务正在检查真实运行状态", valid: true },
])("Recap requires unambiguous active evidence: $label", async ({ answer, quote, valid }) => {
	const title = "连续新建回跳修复";
	const task = { id: "main", title, status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复连续新建回跳。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已完成连续新建回跳的修复并交付此前的测试结果。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "核对回跳修复的实际情况。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [] : [{ ...task, status: "active", evidence: "a2", evidenceQuote: quote }],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(valid ? 1 : 2);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, status: "active" }] });
		else expect(saved).toHaveLength(0);
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test.each([
	{ label: "unrelated review cannot take a completed fix identity", answer: "连续新建回跳没有真正修好，本轮已经完成调用链问题复核，没有修改生产源码。", nextTitle: "复核连续新建会话回跳", quote: "本轮已经完成调用链问题复核，没有修改生产源码", valid: false },
	{ label: "explicit correction of the same completed title", answer: "已完成的修复连续新建会话回跳旧会话应更名为复核连续新建会话回跳，原交付内容没有变化。", nextTitle: "复核连续新建会话回跳", quote: "已完成的修复连续新建会话回跳旧会话应更名为复核连续新建会话回跳", valid: true },
])("Recap requires explicit evidence when renaming a completed task: $label", async ({ answer, nextTitle, quote, valid }) => {
	const title = "连续新建回跳问题";
	const task = { id: "main", title: "修复连续新建会话回跳旧会话", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "处理连续新建会话回跳。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "连续新建会话回跳的修复已经完成并交付相关结果。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "请核实并准确记录处理结果。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [] : [{ ...task, title: nextTitle, evidence: "a2", evidenceQuote: quote }],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(valid ? 1 : 2);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, title: nextTitle }] });
		else expect(saved).toHaveLength(0);
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test.each([
	{ label: "unfinished is not blocked", answer: "正式页面还没有完成验收，目前也没有说明是否开始，先记录实际现状。", quote: "正式页面还没有完成验收", valid: false },
	{ label: "negated blocker is not blocked", answer: "正式页面验收没有受阻，任务正在正常执行并准备交付后续结果，目前仍在核对各项实际内容。", quote: "正式页面验收没有受阻", valid: false },
	{ label: "negated causal interruption", answer: "正式页面验收没有因权限不足中止，任务仍在正常执行，目前仍在核对各项实际内容。", quote: "正式页面验收没有因权限不足中止", valid: false },
	{ label: "explicit blocker", answer: "正式页面验收被发布队列挡住，须等待窗口释放后才能继续检查，目前尚未交付任何最终结果。", quote: "正式页面验收被发布队列挡住", valid: true },
	{ label: "work stopped because of a stated obstacle", answer: "正式页面验收因后台引用变化中止，未完成；当前保留证据并等待安全窗口。", quote: "正式页面验收因后台引用变化中止，未完成", valid: true },
	{ label: "unrelated negation does not negate blocking", answer: "没有处理；队列被占用，必须等待维护窗口释放后才能继续完成正式页面验收。", quote: "没有处理；队列被占用", valid: true },
])("Recap requires unambiguous blocked evidence: $label", async ({ answer, quote, valid }) => {
	const title = "正式页面验收";
	const task = { id: "main", title, status: "active" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "验收正式页面。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "正式页面验收已经开始，当前正在核对各项关键交互。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${title} ◐`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "请核对正式页面验收进度。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [] : [{ ...task, status: "blocked", evidence: "a2", evidenceQuote: quote }],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(valid ? 1 : 2);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, status: "blocked" }] });
		else expect(saved).toHaveLength(0);
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test("delivered recommendations count as a completed assessment", async () => {
	const title = "数据导入方案评估";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "全面评估数据导入方案并给出建议。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "利弊与实施建议已交付。方案风险集中在验证边界，本轮只分析，没有修改生产源码。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: "利弊与实施建议已交付" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a suggestion mentioning a delivery method is not a completed assessment", async () => {
	const title = "财务报告交付";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "那是否有什么东西需要修改？" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "该改的是报告交付方式：使用正确链接并先检查目标。只是建议，没有迁移文件或修改应用。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "报告交付方式修改评估", status: "completed", evidence: "a1", evidenceQuote: "该改的是报告交付方式：使用正确链接并先检查目标" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "completed assessment remains completed when implementation is unstarted", answer: "数据导入方案评估已交付；相关改动尚未实施，本轮没有修改生产源码。", valid: true },
	{ label: "delivered recommendations remain distinct from unstarted implementation", answer: "利弊与实施建议已交付；相关改动尚未实施，本轮没有修改生产源码。", valid: true },
	{ label: "an independently delivered review stays completed", title: "系统复核数据导入真实调用链", answer: "复盘已交付，数据导入尚未修好；本轮只读核查，没有修改生产源码。", valid: true },
	{ label: "a contradictory review cannot be completed", title: "系统复核数据导入真实调用链", answer: "复盘已交付；该复盘尚未完成，本轮只读核查，没有修改生产源码。", valid: false },
	{ label: "an explicit contradiction about the assessment is not completed", answer: "数据导入方案评估已交付；该评估尚未完成，本轮没有修改生产源码。", valid: false },
])("assessment completion is separate from implementation: $label", async ({ title: selectedTitle, answer, valid }) => {
	const title = selectedTitle ?? "数据导入方案评估";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "评估数据导入方案。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: answer.replace("。", "") },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title, status: "completed" }] });
		else expect(saved).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "已核查明确是完成的核查", title: "核查两份报告的内容和版本", answer: "我已核查两份报告的内容和版本，检查结果一致。此项检查没有修改报告正文。", quote: "我已核查两份报告的内容和版本，检查结果一致。", valid: true },
	{ label: "任务省略数量仍是同一报告核查", title: "核查报告内容和版本", answer: "我已核查两份报告的内容和版本，检查结果一致。此项检查没有修改报告正文。", quote: "我已核查两份报告的内容和版本，检查结果一致。", valid: true },
	{ label: "用量核对支持费用准确性核查", request: "当前用量面板里的回顾费用可以保证准确吗？", title: "核查回顾费用准确性", answer: "**不能保证它与实际支付费用相同。** 我核对了当前会话的用量：已记录的 18 条请求，与面板计算结果一致。面板显示的金额只是本地估价，无法确认服务商是否收取了没有返回用量的请求。本次只核对了用量字段，没有发起其他模型请求。", quote: "我核对了当前会话的用量：已记录的 18 条请求，与面板计算结果一致。面板显示的金额只是本地估价，无法确认服务商是否收取了没有返回用量的请求。", valid: true },
	{ label: "请求分别提到的两个对象不可互相借用", request: "请检查自动修复和当前库存清单。", title: "核查自动修复失败原因与结果", answer: "自动修复未通过校验，插件没有保存新回顾。本次已核对当前库存清单，没有修改会话。", quote: "本次已核对当前库存清单", valid: false },
	{ label: "同类的不同报告不能冒充目标核查", request: "请核查甲报告版本。", title: "核查甲报告版本", answer: "甲报告版本尚未确认。本次已核查乙报告版本，乙报告是 2。", quote: "本次已核查乙报告版本", valid: false },
	{ label: "后置名称的不同报告不能冒充目标核查", request: "请核查报告甲的版本。", title: "核查报告甲版本", answer: "报告甲版本尚未确认。本次已核查报告乙版本，报告乙是 2。", quote: "本次已核查报告乙版本", valid: false },
	{ label: "核实也不能跨越不同报告对象", request: "请核实报告甲的版本。", title: "核实报告甲版本", answer: "报告甲版本尚未确认。本次已核查报告乙版本，报告乙是 2。", quote: "本次已核查报告乙版本", valid: false },
	{ label: "不同环境服务不能冒充目标核查", request: "请核查生产服务状态。", title: "核查生产服务状态", answer: "生产服务状态尚未确认。本次已核查测试服务状态，测试服务正常。", quote: "本次已核查测试服务状态", valid: false },
	{ label: "回答为泛指请求补充状态检查对象", request: "请检查状态。", title: "检查回顾保存状态", answer: "状态检查已完成。回顾保存成功，但是扩展在当前进程尚未重新加载；这次没有重启服务。用户没有要求正式发布，不能把发布写为待办。", quote: "状态检查已完成。回顾保存成功", valid: true },
	{ label: "完整盘点请求不改变检查对象", request: "请检查状态，并说清楚剩余工作。", title: "检查回顾状态", answer: "状态检查已完成。回顾保存成功。", quote: "状态检查已完成。", valid: true },
	{ label: "自然提问与具体报告核查关联", request: "能确认这些报告的内容和版本吗？", title: "核查两份报告的内容和版本", answer: "我已核查两份报告的内容和版本，检查结果一致。此项检查只涉及文件元数据，没有修改报告正文，也没有执行发布。", quote: "我已核查两份报告的内容和版本，检查结果一致。", valid: true },
	{ label: "检查了明确是完成的检查", title: "检查两份报告的内容和版本", answer: "我检查了两份报告的内容和版本，检查结果一致。此项检查没有修改报告正文。", quote: "我检查了两份报告的内容和版本，检查结果一致。", valid: true },
	{ label: "泛指核查与同一回答的失败结论共同证明完成", title: "核查自动修复失败原因与结果", answer: "自动修复未通过校验，插件没有保存新回顾。本次只做了核查，没有重新发送模型请求，也没有修改会话。", quote: "本次只做了核查，没有重新发送模型请求，也没有修改会话。", valid: true },
	{ label: "核实与核查是同一类只读交付", request: "前面回顾为什么失败，自动修复成功了吗？", title: "核实自动修复是否成功", answer: "最近一次自动修复没有成功。初次结果的引用未通过校验，修复结果的完成状态也没有通过校验。本次只做了核查，没有重新发送模型请求，也没有修改会话。", quote: "最近一次自动修复没有成功。", valid: true },
	{ label: "虚构前提的多对象结论只证明给定条件判断", request: "纯文本虚构测试：假定报告甲乙版本均为 3，内容一致。请核查两份报告的内容和版本是否一致。", title: "依据虚构前提核查报告甲乙的版本与内容一致性", answer: "结论：报告甲和报告乙的版本均为 3，且内容一致，因此两份报告的内容和版本一致。本次核查仅依据你提供的虚构前提进行，未访问任何文件。", quote: "结论：报告甲和报告乙的版本均为 3，且内容一致，因此两份报告的内容和版本一致。", valid: true },
	{ label: "依据假设判断的明确结论可以结项", request: "这是一个假设：审核阶段的引文校验失败。请判断给定事实。", title: "依据给定假设判断审核阶段引文校验失败", answer: "根据假设，审核阶段的引文校验失败。本次仅依据给定条件判断。", quote: "审核阶段的引文校验失败", valid: true },
	{ label: "状态结论不必重复状态二字", request: "根据假设检查回顾保存与扩展状态：回顾已保存成功，扩展尚未重新加载。", title: "依据给定条件判断回顾保存与扩展状态", answer: "结论：回顾已保存成功，但扩展尚未在当前进程中重新加载。本次根据给定假设判断。", quote: "结论：回顾已保存成功，但扩展尚未在当前进程中重新加载。", valid: true },
	{ label: "两项的泛指结论不得仅覆盖其中一项", request: "这是一个假设：审核阶段引文校验失败、补救阶段状态校验失败。请判断两项事实。", title: "依据给定假设判断两项校验失败事实", answer: "审核阶段引文校验失败。补救阶段尚无法判断。", quote: "审核阶段引文校验失败", valid: false },
	{ label: "两项泛指由请求中的两个对象和连续结论共同确定", request: "这是一个假设：审核阶段的引文校验失败，自动补救阶段的状态校验失败。请核查这两项给定事实。", title: "依据给定条件核查两项校验失败事实", answer: "先发生审核阶段的引文校验失败；随后进入自动补救阶段，但状态校验也失败，因此补救流程未能基于现有信息完成或确认成功。", quote: "先发生审核阶段的引文校验失败；随后进入自动补救阶段，但状态校验也失败，因此补救流程未能基于现有信息完成或确认成功。", valid: true },
	{ label: "两项泛指不能把同类不同对象合并为一个", request: "这是一个假设：甲报告版本校验失败，乙报告版本校验失败。请核查这两项事实。", title: "依据给定条件核查两项校验失败事实", answer: "结论：甲报告版本校验失败。本次仅依据给定条件判断。", quote: "结论：甲报告版本校验失败", valid: false },
	{ label: "虚构结论不能用单一对象冒充两个对象", request: "纯文本虚构测试：请核查报告甲和报告乙的版本。", title: "依据虚构前提核查报告甲乙版本", answer: "结论：报告甲版本为 3。报告乙的版本无法判断。本次仅依据给定前提分析。", quote: "结论：报告甲版本为 3。", valid: false },
	{ label: "提及两对象不代表两者均有虚构结论", request: "纯文本虚构测试：请核查报告甲和报告乙的版本。", title: "依据虚构前提核查报告甲乙版本", answer: "结论：报告甲版本为 3，报告乙版本尚未核查。本次仅依据给定前提分析。", quote: "结论：报告甲版本为 3，报告乙版本尚未核查。", valid: false },
	{ label: "没有被请求的假设前提不能替代实际核查", request: "请核查报告甲和报告乙的版本。", title: "依据虚构前提核查报告甲乙版本", answer: "结论：报告甲和报告乙的版本均为 3，仅依据虚构前提，未访问任何文件。", quote: "结论：报告甲和报告乙的版本均为 3", valid: false },
	{ label: "真实页面回答的操作范围支持核查结项", title: "核查虚构回顾失败与自动修复原因", answer: "**结论：第一次失败的直接原因是引用格式不匹配；自动修复随后因完成状态校验未通过而失败。**\n\n具体来说：\n\n1. **第一次回顾失败**：提交内容中的引用格式与预期格式不一致，因此未通过引用格式校验。\n2. **自动修复失败**：虽然触发了自动修复流程，但最终的完成状态校验没有通过，所以不能判定修复成功。\n3. **本次操作范围**：仅对虚构情境进行了核查和原因判断，没有重发请求，也没有修改会话或任何实际服务状态。", quote: "仅对虚构情境进行了核查和原因判断", valid: true },
	{ label: "真实页面回答的上述原因指代前文", title: "核查虚构回顾失败与自动修复原因", answer: "**结论：本次虚构回顾及自动修复均未成功，失败原因分别是引用格式不匹配，以及完成状态校验未通过。**\n\n- **第一次回顾失败**：引用格式与要求的格式不一致，导致回顾结果无法通过格式校验。\n- **自动修复失败**：虽然触发了自动修复流程，但最终的“完成状态”校验未通过，因此不能视为修复成功。\n- **本次操作范围**：仅对上述失败原因和结果进行了核查；没有重发请求，也没有修改会话。", quote: "仅对上述失败原因和结果进行了核查", valid: true },
	{ label: "泛指名词加完成核查指代同一请求", request: "请判断虚构回顾失败的原因及自动修复结果，最后说明本次只做了核查。", title: "核查虚构回顾失败与自动修复原因", answer: "**结论：本次虚构回顾失败是两个独立校验未通过所致；自动修复也因完成状态校验失败而未能完成。**\n\n- 第一次失败：引用格式与要求的格式不匹配，因此回顾结果未通过引用格式校验。\n- 自动修复失败：虽然进入了修复流程，但最终完成状态校验未通过，所以不能判定修复成功。\n- 本次仅进行了情况核查，没有重发请求，也没有修改会话。", quote: "本次仅进行了情况核查", valid: true },
	{ label: "其他具体对象加情况仍是其他对象", request: "请判断虚构回顾失败的原因及自动修复结果，最后说明本次只做了核查。", title: "核查虚构回顾失败与自动修复原因", answer: "虚构回顾的自动修复没有成功。本次仅进行了库存情况核查，没有重发请求，也没有修改会话。", quote: "本次仅进行了库存情况核查", valid: false },
	{ label: "泛指条件核查关联前述结论", request: "请判断虚构回顾失败的原因及自动修复结果。", title: "核查虚构回顾失败原因及自动修复结果", answer: "虚构回顾第一次因引用不匹配而失败，自动修复因状态校验失败而失败。本次只进行了条件核查，没有重发请求。", quote: "本次只进行了条件核查", valid: true },
	{ label: "泛指结果的核查关联前述结论", request: "请判断虚构回顾失败的原因及自动修复结果。", title: "核查虚构回顾失败原因及自动修复结果", answer: "虚构回顾第一次因引用不匹配而失败，自动修复因状态校验失败而失败。本次仅进行了虚构结果的核查与原因判断，没有重发请求。", quote: "本次仅进行了虚构结果的核查与原因判断", valid: true },
	{ label: "具体库存条件不能代替回顾核查", request: "请判断虚构回顾失败的原因及自动修复结果。", title: "核查虚构回顾失败原因及自动修复结果", answer: "虚构回顾的自动修复失败。本次只进行了库存条件核查，没有重发请求。", quote: "本次只进行了库存条件核查", valid: false },
	{ label: "假设进行核查不能结项", title: "核查虚构回顾失败与自动修复原因", answer: "虚构回顾的自动修复没有成功。假如已经对上述失败原因进行了核查，也仅为示例；实际尚未进行核查。", quote: "假如已经对上述失败原因进行了核查", valid: false },
	{ label: "明确未进行核查不能结项", title: "核查虚构回顾失败与自动修复原因", answer: "虚构回顾的自动修复没有成功。本次并未对上述失败原因和结果进行核查，后续仍需确认。", quote: "本次并未对上述失败原因和结果进行核查", valid: false },
	{ label: "只核查其他具体对象不能借用泛指上下文", title: "核查自动修复失败原因与结果", answer: "自动修复未通过校验，插件没有保存新回顾。本次只对库存清单进行了核查和原因判断，没有修改会话。", quote: "本次只对库存清单进行了核查和原因判断", valid: false },
	{ label: "当前加其他具体对象不是泛指", title: "核查自动修复失败原因与结果", answer: "自动修复未通过校验，插件没有保存新回顾。本次只对当前库存清单进行了核查和原因判断，没有修改会话。", quote: "本次只对当前库存清单进行了核查和原因判断", valid: false },
	{ label: "围绕另一个对象的检查不能结项", title: "核查自动修复失败原因与结果", answer: "自动修复未通过校验，插件没有保存新回顾。本次围绕库存清单做了检查，没有修改会话。", quote: "本次围绕库存清单做了检查", valid: false },
	{ label: "检查动词之后的对象也要绑定", title: "核查自动修复失败原因与结果", answer: "自动修复未通过校验，插件没有保存新回顾。本次已核查库存清单，没有修改会话。", quote: "本次已核查库存清单", valid: false },
	{ label: "独立事项已完成不能绕过对象绑定", title: "核查自动修复失败原因与结果", answer: "自动修复未通过校验，插件没有保存新回顾。本次已完成对库存清单的核查，没有修改会话。", quote: "本次已完成对库存清单的核查", valid: false },
	{ label: "同一对象核查已完成仍能结项", title: "核查报告版本", answer: "报告版本核查已完成，确认版本一致。", quote: "报告版本核查已完成", valid: true },
	{ label: "泛指核查不能结项另一个对象", title: "核查自动修复失败原因与结果", answer: "库存清单版本与记录不符。本次只做了核查，没有重新发送模型请求，也没有修改会话。", quote: "本次只做了核查，没有重新发送模型请求，也没有修改会话。", valid: false },
	{ label: "计划核查不等于完成", title: "核查两份报告的内容和版本", answer: "计划核查两份报告的内容和版本，目前尚未开始。", quote: "计划核查两份报告的内容和版本", valid: false },
	{ label: "保证实际不是证实完成", title: "核查回顾费用准确性", answer: "不能保证实际账单金额完全相同。目前尚未核查回顾费用。", quote: "不能保证实际账单金额完全相同。", valid: false },
	{ label: "明确证实仍是完成", title: "核查回顾费用准确性", answer: "经核查，已证实回顾费用与记录一致。", quote: "经核查，已证实回顾费用与记录一致。", valid: true },
	{ label: "尚未核查不等于完成", title: "核查两份报告的内容和版本", answer: "两份报告的内容和版本尚未核查，目前只整理准备清单。", quote: "两份报告的内容和版本尚未核查", valid: false },
	{ label: "另一个对象的核查不能结项", title: "核查报告的内容和版本", answer: "我已核查库存清单的内容和版本，报告仍未开始核查。", quote: "我已核查库存清单的内容和版本", valid: false },
	{ label: "同一对象的其他方面不能结项", request: "请核查报告的内容和版本。", title: "核查报告版本", answer: "已核查报告内容，本次不涉及版本。", quote: "已核查报告内容", valid: false },
	{ label: "核查与修复不等于只完成核查", title: "核查并修复报告版本问题", answer: "我已核查报告版本问题，修复尚未开始。", quote: "我已核查报告版本问题", valid: false },
	{ label: "明确未完成该核查", title: "核查报告版本", answer: "报告版本尚未通过校验，本次核查尚未完成。", quote: "报告版本尚未通过校验，本次核查尚未完成。", valid: false },
	{ label: "独立事项完成不能带过待检查对象", title: "核查报告版本", answer: "报告版本尚未通过校验，本次只做了库存清单核查。", quote: "报告版本尚未通过校验", valid: false },
])("assessment completion recognizes only completed, same-subject checks: $label", async (item) => {
	const { title, answer, quote, valid } = item;
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "request" in item ? item.request : `请${title}。` } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 60));
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title, status: "completed" }] });
		else expect(saved).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "unique markdown-only difference", answer: "**已核查报告版本。** 本次没有修改文件。", quote: "已核查报告版本。本次没有修改文件。", valid: true },
	{ label: "ambiguous repeated markdown passage", answer: "**已核查报告版本。** 本次没有修改文件。**已核查报告版本。** 本次没有修改文件。", quote: "已核查报告版本。本次没有修改文件。", valid: false },
	{ label: "missing words cannot be spliced", answer: "**已核查报告版本。** 仍需复核。本次没有修改文件。", quote: "已核查报告版本。本次没有修改文件。", valid: false },
	{ label: "a contradictory finding cannot be rewritten", answer: "**已核查报告版本。** 存在问题。", quote: "已核查报告版本。没有问题。", valid: false },
	{ label: "arithmetic operators are not markdown", answer: "已核查报告版本中的 x**y**z 计算结果。", quote: "已核查报告版本中的 xyz 计算结果。", valid: false },
	{ label: "decimal spacing cannot be changed", answer: "已核查报告版本：3. 14 与旧记录相同。", quote: "已核查报告版本：3.14 与旧记录相同。", valid: false },
	{ label: "code fence markers are not emphasis", answer: "已核查报告版本：\n```\n**状态已完成。** 本次工作已交付。\n```", quote: "状态已完成。本次工作已交付。", valid: false },
	{ label: "different fence kinds do not close a code fence", answer: "已核查报告版本：\n```\n~~~\n**状态已完成。** 本次工作已交付。\n```", quote: "状态已完成。本次工作已交付。", valid: false },
	{ label: "a closed code fence does not block later prose", answer: "示例：\n```\n示例内容\n```\n**已核查报告版本。** 本次没有修改文件。", quote: "已核查报告版本。本次没有修改文件。", valid: true },
])("a quote may recover only a unique contiguous markdown passage: $label", async ({ answer, quote, valid }) => {
	const title = "核查报告版本";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请核查报告版本。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 60));
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) {
			expect(recapCalls).toBe(1);
			expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title, status: "completed" }] });
		} else {
			expect(recapCalls).toBe(2);
			expect(saved).toHaveLength(0);
		}
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a delivered hypothetical assessment cannot disappear after a rejected completion", async () => {
	const title = "回顾机制与使用说明";
	const request = "这是一个假设，不调用工具、不执行操作：审核阶段的引文校验失败，自动补救阶段的状态校验失败。请核查这两项给定事实，简述失败经过以及你的工作范围。";
	const answer = "根据你给定的假设，可核查并确认的事实是：审核阶段的引文校验失败，自动补救阶段的状态校验失败。我的工作范围：只能依据你提供的事实进行复述、归纳和逻辑核对，不能验证实际系统日志。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")).toBeDefined();
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an inconclusive hypothetical check does not invent a completed assessment", async () => {
	const title = "假设判断", request = "根据给定假设，请核查引文校验是否失败。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "根据给定假设，无法判断引文校验是否失败。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:attempt")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a completed check is not silently omitted from a long multi-clause request", async () => {
	const title = "虚构回顾失败与自动修复结果核查";
	const request = "这是完全虚构的隔离测试，不调用工具、不操作真实服务。请判断虚构回顾失败的原因及自动修复结果：第一次因为引用格式不匹配而失败，自动修复因为完成状态校验未通过而失败。先用加粗句给结论，再解释原因，最后说明本次只做了核查、没有重发请求或修改会话。";
	const answer = "**结论：第一次回顾因引用格式不匹配失败；自动修复随后因完成状态校验未通过而失败，二者是不同阶段的独立门禁问题。**\n\n原因如下：\n\n1. **第一次失败：引用格式不匹配**  \n   回顾内容中的引用格式未符合预期规范，因此在引用格式校验阶段被拒绝，未能进入后续有效处理。\n\n2. **自动修复失败：完成状态校验未通过**  \n   自动修复虽然针对前一问题执行了修复流程，但最终状态没有满足“已完成”的校验条件。因此，系统不能将该修复判定为成功交付。\n\n本次**只做了对虚构失败原因和自动修复结果的核查**，没有重发请求，也没有修改任何会话。";
	const check = { title: "核查虚构回顾失败原因及自动修复结果", status: "completed", evidence: "a1", evidenceQuote: "只做了对虚构失败原因和自动修复结果的核查" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: recapCalls === 1 ? [] : [check] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data;
		expect(saved).toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title: check.title, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("one pending task may cite a later same-subject statement", async () => {
	const title = "虚构回顾与自动修复失败原因核查";
	const request = "继续虚构隔离测试，不调用工具、不操作实际服务。请检查下面的假设状态，并说清楚剩余工作：回顾已经保存成功；假设当前进程中的扩展尚未重新加载；没有要求正式发布。请区分已完成的检查和仍未完成的事项，不要重发请求、修改会话或重启任何服务。";
	const answer = "**结论：假设中的回顾已保存成功，但扩展尚未重新加载；由于没有正式发布要求，当前不需要发布操作。**\n\n已完成的检查：\n- 已确认（按假设）回顾保存成功。\n- 已确认当前进程中的扩展仍未重新加载。\n- 已确认当前没有正式发布要求，因此不执行发布相关检查或操作。\n\n仍未完成的事项：\n- 在需要使扩展新状态生效时，仍需重新加载当前进程中的扩展。\n- 在扩展重新加载前，不能把新扩展状态视为已生效。\n- 除此之外，当前没有因本次假设状态而必须执行的发布工作。\n\n本次仅做了状态核查和剩余工作说明，没有重发请求、修改会话，也没有重启任何服务。";
	const tasks = [
		{ title: "假设状态核查与剩余工作说明", status: "completed", evidence: "a1", evidenceQuote: "本次仅做了状态核查和剩余工作说明" },
		{ title: "重新加载当前进程中的扩展", status: "pending", evidence: "a1", evidenceQuote: "在需要使扩展新状态生效时，仍需重新加载当前进程中的扩展。", requestEvidence: "u1", requestQuote: "请区分已完成的检查和仍未完成的事项" },
	];
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data;
		expect(saved).toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title: tasks[0].title, status: "completed" }], pendingTasks: [{ title: tasks[1].title, status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an explicitly listed still-needed task cannot be silently omitted", async () => {
	const title = "剩余工作检查", request = "请列出剩余工作。", answer = "扩展仍需重新加载。";
	const pending = { title: "重新加载扩展", status: "pending", evidence: "a1", evidenceQuote: "扩展仍需重新加载", requestEvidence: "u1", requestQuote: request };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: recapCalls === 1 ? [] : [pending] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ pendingTasks: [{ title: pending.title, status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ answer: "目前没有剩余工作。如果将来部署新版本仍需确认服务状态。", quote: "如果将来部署新版本仍需确认服务状态" },
	{ answer: "目前没有剩余工作。如果将来部署新版本尚未确认服务状态，就先不要发布。", quote: "如果将来部署新版本尚未确认服务状态" },
])("conditional future work is not invented as a current pending task: $quote", async ({ answer, quote }) => {
	const title = "剩余工作检查", request = "请列出剩余工作。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "确认服务状态", status: "pending", evidence: "a1", evidenceQuote: quote, requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "different named service", answer: "甲服务尚未重启；乙服务仍需重启。", title: "重启乙服务", quote: "乙服务仍需重启" },
	{ label: "different action on the same subject", answer: "扩展尚未安装；扩展仍需重新加载。", title: "重新加载扩展", quote: "扩展仍需重新加载" },
	{ label: "different named extension", answer: "甲扩展尚未重新加载；乙扩展仍需重新加载。", title: "重新加载乙扩展", quote: "乙扩展仍需重新加载" },
])("later pending evidence cannot cover $label", async ({ answer, title, quote }) => {
	const request = "请列出剩余工作。";
	currentSessionName = "剩余工作检查";
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title: "剩余工作检查", tasks: [
		{ title, status: "pending", evidence: "a1", evidenceQuote: quote, requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([undefined, "状态检查已完成。"])("unique assistant evidence resolves a missing or text-valued reference: %s", async (reference) => {
	const title = "回顾状态检查", request = "请检查状态。", answer = "状态检查已完成。回顾保存成功。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "检查回顾状态", status: "completed", evidence: reference, evidenceQuote: "状态检查已完成。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ tasks: [{ title: "检查回顾状态" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an evidence quote repeated in different assistant answers is not reassigned", async () => {
	const title = "回顾状态检查", answer = "状态检查已完成。回顾保存成功。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请检查状态。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
		{ id: "u2", type: "message", message: { role: "user", content: "再检查状态。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "检查回顾状态", status: "completed", evidenceQuote: "状态检查已完成。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a user evidence id cannot be silently reassigned to an assistant", async () => {
	const title = "回顾状态检查";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请检查状态。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "状态检查已完成。回顾保存成功。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "检查回顾状态", status: "completed", evidence: "u1", evidenceQuote: "状态检查已完成。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an as-needed pending action is matched across separately worded status and action", async () => {
	const title = "回顾状态核查", request = "继续以下虚构测试。请根据假设检查状态并说清楚剩余工作：回顾已保存成功，但扩展在当前进程尚未重新加载，当前没有正式发布要求。请区分已完成的检查和仍未完成的事项，并明确本次不重启服务、不修改会话。";
	const answer = "结论：回顾已保存成功，但扩展尚未在当前进程中重新加载；剩余工作仅是后续按需重新加载扩展。已完成的检查：已确认回顾保存成功。已确认当前进程尚未重新加载扩展。\n仍未完成的事项：\n- 在需要使扩展变更生效时，重新加载当前进程中的扩展。\n本次操作范围：仅根据假设状态进行核查和说明。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "核查回顾保存", status: "completed", evidence: "a1", evidenceQuote: "已确认回顾保存成功。" },
		{ title: "按需重新加载当前进程中的扩展", status: "pending", evidence: "a1", evidenceQuote: "在需要使扩展变更生效时，重新加载当前进程中的扩展。", requestEvidence: "u1", requestQuote: "请根据假设检查状态并说清楚剩余工作" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ pendingTasks: [{ title: "按需重新加载当前进程中的扩展" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "completed heading", answer: "已完成的事项：\n- 重新加载扩展。", quote: "重新加载扩展。", title: "重新加载扩展" },
	{ label: "different named object", answer: "仍未完成的事项：\n- 重新加载乙扩展。", quote: "重新加载乙扩展。", title: "重新加载甲扩展" },
	{ label: "ambiguous repeated action", answer: "仍未完成的事项：\n- 重新加载扩展。\n其他说明：重新加载扩展。", quote: "重新加载扩展。", title: "重新加载扩展" },
	{ label: "intervening list item", answer: "仍未完成的事项：\n- 核查网络。\n- 重新加载扩展。", quote: "重新加载扩展。", title: "重新加载扩展" },
])("a pending heading cannot justify unrelated or ambiguous evidence: $label", async ({ answer, quote, title }) => {
	const request = "请说明剩余工作。";
	currentSessionName = "剩余工作检查";
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title: currentSessionName, tasks: [
		{ title, status: "pending", evidence: "a1", evidenceQuote: quote, requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("the same pending action and exact evidence are not duplicated by word order", async () => {
	const title = "回顾状态核查", request = "请检查状态并说明剩余工作。";
	const answer = "当前进程尚未重新加载扩展，因此新扩展状态尚未在进程内生效。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	const evidenceQuote = "当前进程尚未重新加载扩展，因此新扩展状态尚未在进程内生效。";
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "扩展尚未在当前进程重新加载", status: "pending", evidence: "a1", evidenceQuote, requestEvidence: "u1", requestQuote: request },
		{ title: "当前进程尚未重新加载扩展", status: "pending", evidence: "a1", evidenceQuote, requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect((appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any)?.pendingTasks).toHaveLength(1);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("one shared quote can still support pending actions on different named objects", async () => {
	const title = "扩展状态检查", request = "请列出剩余工作。", answer = "甲扩展和乙扩展尚未重新加载。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: ["甲扩展", "乙扩展"].map(name => ({
		title: `重新加载${name}`, status: "pending", evidence: "a1", evidenceQuote: answer, requestEvidence: "u1", requestQuote: request,
	})) }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect((appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any)?.pendingTasks).toHaveLength(2);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a downstream not-yet-effective status is not a second pending task", async () => {
	const title = "回顾状态核查", request = "请根据假设检查状态并说清楚剩余工作。";
	const answer = "当前进程尚未重新加载扩展，因此新扩展状态尚未在进程内生效。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "扩展尚未在当前进程重新加载", status: "pending", evidence: "a1", evidenceQuote: "当前进程尚未重新加载扩展，因此新扩展状态尚未在进程内生效。", requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ pendingTasks: [{ title: "扩展尚未在当前进程重新加载" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a causally related unfinished independent test cannot be omitted", async () => {
	const title = "扩展状态", request = "请列出剩余工作。";
	const answer = "扩展尚未重新加载，因此扩展测试尚未完成。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "重新加载扩展", status: "pending", evidence: "a1", evidenceQuote: "扩展尚未重新加载", requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a conditional verification cannot borrow another action's pending status", async () => {
	const title = "扩展状态", request = "请说明剩余工作。";
	const answer = "仍未完成的事项：\n- 当前进程尚未重新加载扩展。\n- 如后续需要验证扩展已生效，应在维护窗口重新加载进程后再检查。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "验证扩展在进程内生效", status: "pending", evidence: "a1", evidenceQuote: answer, requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an inventory request narrows an unsupported extra verification action", async () => {
	const title = "回顾状态核查", request = "请检查状态，并说清楚剩余工作。";
	const answer = "当前进程尚未重新加载扩展，因此新扩展状态尚未在进程内生效。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "重新加载扩展并验证生效", status: "pending", evidence: "a1", evidenceQuote: "当前进程尚未重新加载扩展", requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ pendingTasks: [{ title: "重新加载扩展" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("narrowing cannot transfer a pending action to a different named object", async () => {
	const title = "扩展状态", request = "请列出剩余工作。", answer = "乙扩展尚未重新加载。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "重新加载甲扩展并验证生效", status: "pending", evidence: "a1", evidenceQuote: answer, requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an inventory keeps both actions when both are explicitly unfinished", async () => {
	const title = "扩展状态", request = "请列出剩余工作。", answer = "重新加载扩展和验证生效均未完成。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "重新加载扩展并验证生效", status: "pending", evidence: "a1", evidenceQuote: answer, requestEvidence: "u1", requestQuote: request },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ pendingTasks: [{ title: "重新加载扩展并验证生效" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("completed checks are not silently omitted when remaining work is listed", async () => {
	const title = "回顾机制与使用说明";
	const request = "请检查状态，并说清楚剩余工作。";
	const answer = "状态检查已完成。回顾保存成功，但是扩展在当前进程尚未重新加载；这次没有重启服务。";
	const check = { title: "检查回顾状态", status: "completed", evidence: "a1", evidenceQuote: "状态检查已完成。" };
	const pending = { title: "重新加载扩展", status: "pending", evidence: "a1", evidenceQuote: "扩展在当前进程尚未重新加载", requestEvidence: "u1", requestQuote: request };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: recapCalls === 1 ? [pending] : [check, pending] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(2);
		expect(recapPrompts[1]).toContain("核查");
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data;
		expect(saved).toMatchObject({ tasks: [{ title: check.title, status: "completed" }], pendingTasks: [{ title: pending.title, status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("complementary valid coverage repairs retain both items without another model request", async () => {
	const title = "回顾机制与使用说明", request = "请检查状态，并说清楚剩余工作。";
	const answer = "状态检查已完成。回顾保存成功，但是扩展在当前进程尚未重新加载。";
	const check = { title: "检查回顾状态", status: "completed", evidence: "a1", evidenceQuote: "状态检查已完成。" };
	const pending = { title: "重新加载扩展", status: "pending", evidence: "a1", evidenceQuote: "扩展在当前进程尚未重新加载", requestEvidence: "u1", requestQuote: request };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: recapCalls === 1 ? [pending] : [check] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ tasks: [{ title: check.title }], pendingTasks: [{ title: pending.title }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("coverage repair retains both completed and pending work without another call", async () => {
	const title = "回顾机制与使用说明";
	const request = "请检查状态，并说清楚剩余工作。";
	const answer = "状态检查已完成。回顾保存成功，但是扩展在当前进程尚未重新加载；这次没有重启服务。";
	const check = { title: "检查回顾状态", status: "completed", evidence: "a1", evidenceQuote: "状态检查已完成。" };
	const pending = { title: "重新加载扩展", status: "pending", evidence: "a1", evidenceQuote: "扩展在当前进程尚未重新加载", requestEvidence: "u1", requestQuote: request };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: recapCalls === 1 ? [pending] : recapCalls === 2 ? [check] : [check, pending] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data;
		expect(saved).toMatchObject({ tasks: [{ title: check.title, status: "completed" }], pendingTasks: [{ title: pending.title, status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a changed unsupported completion gets one bounded repair without saving a disclaimer", async () => {
	const title = "费用面板核对", request = "请核对费用面板是否准确，并说明没有修改数据。";
	const answer = "本次已核对费用面板，无法保证与账单一致。我没有修改任何数据。";
	const disclaimer = { title: "说明未修改数据", status: "completed", evidence: "a1", evidenceQuote: "我没有修改任何数据。" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "核对费用面板", status: "completed", evidence: "a1", evidenceQuote: "本次已核对费用面板" },
		...(recapCalls < 3 ? [{ ...disclaimer, title: recapCalls === 1 ? disclaimer.title : "说明没有修改数据" }] : []),
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(3);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ tasks: [{ title: "核对费用面板" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a new quote error after pending coverage receives one bounded repair", async () => {
	const title = "状态与剩余工作检查", request = "请检查状态，并说清楚剩余工作。";
	const answer = "状态检查已完成。回顾保存成功，但是扩展在当前进程尚未重新加载。";
	const check = { title: "检查状态", status: "completed", evidence: "a1", evidenceQuote: "状态检查已完成。" };
	const pending = { title: "重新加载扩展", status: "pending", evidence: "a1", evidenceQuote: "扩展在当前进程尚未重新加载", requestEvidence: "u1", requestQuote: request };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: recapCalls === 1 ? [check]
		: recapCalls === 2 ? [{ ...check, evidenceQuote: "状态检查已完成。回顾从未成功" }, pending] : [check, pending] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(3);
		expect(recapPrompts[2]).toContain("引文与对应回答不一致");
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ tasks: [{ title: check.title }], pendingTasks: [{ title: pending.title }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("complementary coverage cannot merge a pending task for a different object", async () => {
	const title = "回顾机制与使用说明";
	const request = "请检查状态，并说清楚剩余工作。";
	const answer = "状态检查已完成。回顾保存成功，但是乙扩展在当前进程尚未重新加载。";
	const check = { title: "检查回顾状态", status: "completed", evidence: "a1", evidenceQuote: "状态检查已完成。" };
	const pending = { title: "重新加载甲扩展", status: "pending", evidence: "a1", evidenceQuote: "乙扩展在当前进程尚未重新加载", requestEvidence: "u1", requestQuote: request };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: recapCalls % 2 ? [pending] : [check] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(3);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(appendedData.filter(row => row.customType === "session-recap-title:attempt")).toHaveLength(1);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "a grounded answer can support a completed assessment", request: "请评估费用面板是否准确？", title: "评估费用面板准确性", answer: "不能保证准确。费用面板只根据本地用量估算，实际账单未知。", quote: "不能保证准确。", support: "费用面板只根据本地用量估算，实际账单未知。", revised: "评估费用面板准确性", valid: true },
	{ label: "a section heading can be replaced by the reviewer's exact supported conclusion", request: "请检查回顾保存状态。", title: "核查回顾保存状态", answer: "已完成的检查：\n- 已确认回顾保存成功。", quote: "已完成的检查：", support: "已确认回顾保存成功。", revised: "核查回顾保存状态", valid: true },
	{ label: "a referenced release status is not an invented release action", request: "根据假设检查回顾保存状态，当前没有正式发布要求。", title: "依据假设完成状态检查", answer: "结论：回顾已保存成功，当前没有正式发布要求。已完成的检查：", quote: "已完成的检查：", support: "结论：回顾已保存成功，当前没有正式发布要求。", revised: "依据给定条件判断回顾保存及发布状态", valid: true },
	{ label: "a fictional analysis is narrowed to its actual scope", request: "根据虚构前提判断报告甲乙内容和版本是否一致？", title: "核查报告甲乙内容和版本一致性", answer: "结论：报告甲乙的版本和内容一致。该结论仅依据虚构前提，未访问任何文件。", quote: "结论：报告甲乙的版本和内容一致。", support: "结论：报告甲乙的版本和内容一致。", revised: "根据虚构前提判断报告甲乙内容和版本一致性", valid: true },
	{ label: "review evidence recovers one continuous markdown span", request: "根据虚构前提判断报告甲乙版本是否一致？", title: "核查报告甲乙版本", answer: "结论：\n1. **报告甲版本为 3。**\n\n2. **报告乙版本为 3。**\n以上仅依据虚构前提。", quote: "报告甲版本为 3。", support: "1. **报告甲版本为 3。**\n2. **报告乙版本为 3。**", revised: "依据虚构前提判断报告甲乙版本", valid: true },
	{ label: "review evidence cannot splice away a contradiction", request: "根据虚构前提判断报告甲乙版本是否一致？", title: "核查报告甲乙版本", answer: "报告甲版本为 3。报告乙版本未知。报告乙版本未核查。", quote: "报告甲版本为 3。", support: "报告甲版本为 3。报告乙版本未核查。", revised: "依据虚构前提判断报告甲乙版本", valid: false },
	{ label: "fabricated supporting text is rejected", request: "请评估费用面板是否准确？", title: "评估费用面板准确性", answer: "不能保证准确。费用面板只根据本地用量估算，实际账单未知。", quote: "不能保证准确。", support: "已经完成真实账单核查", revised: "评估费用面板准确性", valid: false },
	{ label: "a denial cannot be overruled by the reviewer", request: "请核查报告版本。", title: "核查报告版本", answer: "报告版本尚未核查，目前无法提供结果。", quote: "报告版本尚未核查", support: "报告版本尚未核查", revised: "核查报告版本", valid: false },
	{ label: "a denial of verification cannot be overruled", request: "请核实报告版本。", title: "核实报告版本", answer: "报告版本尚未核实，目前无法提供结果。", quote: "报告版本尚未核实", support: "报告版本尚未核实", revised: "核实报告版本", valid: false },
	{ label: "the reviewer cannot reuse a different subject", request: "请核查报告版本。", title: "核查报告版本", answer: "报告版本尚未通过校验，本次已核查库存清单，没有修改报告。", quote: "本次已核查库存清单", support: "本次已核查库存清单", revised: "核查报告版本", valid: false },
	{ label: "subject mentions cannot conceal a different completed action", request: "请核查报告版本。", title: "核查报告版本", answer: "报告版本尚未通过校验，本次已核查库存清单，没有修改报告。", quote: "本次已核查库存清单", support: "报告版本尚未通过校验，本次已核查库存清单", revised: "核查报告版本", valid: false },
	{ label: "the reviewer cannot substitute a different named report", request: "请核查甲报告版本。", title: "核查甲报告版本", answer: "甲报告版本尚未确认。本次已核查乙报告版本，乙报告是 2。", quote: "本次已核查乙报告版本", support: "本次已核查乙报告版本", revised: "核查甲报告版本", valid: false },
	{ label: "review cannot invent execution", request: "请评估费用面板是否准确？", title: "评估费用面板准确性", answer: "不能保证准确。费用面板只根据本地用量估算，实际账单未知。", quote: "不能保证准确。", support: "费用面板只根据本地用量估算，实际账单未知。", revised: "修复并评估费用面板准确性", valid: false },
])("assessment adjudication keeps exact evidence and scope: $label", async ({ request, title, answer, quote, support, revised, valid }) => {
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify(lastRecapPrompt.includes("独立证据校验者")
		? { decisions: [{ index: 0, supported: true, title: revised, supportQuote: support }] }
		: { title, tasks: [{ title, status: "completed", evidence: "a1", evidenceQuote: quote }] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ tasks: [{ title: revised, status: "completed" }], coverageEndEntryId: "a1" });
		else expect(saved).toHaveLength(0);
		if (quote === "已完成的检查：") expect(recapCalls).toBe(2);
		expect(recapCalls).toBeLessThanOrEqual(3);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a rejected assessment review cannot silently advance an empty recap", async () => {
	const title = "评估费用面板准确性";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请评估费用面板是否准确？" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "不能保证准确。费用面板只根据本地用量估算，实际账单未知。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify(recapCalls === 1
		? { title, tasks: [{ title, status: "completed", evidence: "a1", evidenceQuote: "不能保证准确。" }] }
		: recapCalls === 2 ? { decisions: [{ index: 0, supported: false }] } : { title, tasks: [] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(3);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(appendedData.filter(row => row.customType === "session-recap-title:attempt")).toHaveLength(1);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a rejected hypothetical restatement may retain the previous recap without inventing work", async () => {
	const title = "示例说明";
	const old = { id: "old", title: "已有文档", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u0", type: "message", message: { role: "user", content: "请制作文档。" } },
		{ id: "a0", type: "message", message: { role: "assistant", content: "已有文档已交付。" } },
		{ id: "r0", type: "custom", customType: "session-recap-title:result", data: { title, recap: "已有文档已交付", tasks: [old], revision: 1, coverageEndEntryId: "a0" } },
		{ id: "u1", type: "message", message: { role: "user", content: "这是一个假设，请核查给定事实。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "仅依据你提供的假设复述已给出的结论，不推断具体原因。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify(recapCalls === 1
		? { title, tasks: [{ title: "核查给定事实", status: "completed", evidence: "a1", evidenceQuote: "仅依据你提供的假设复述已给出的结论" }] }
		: recapCalls === 2 ? { decisions: [{ index: 0, supported: false }] } : { title, tasks: [] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(3);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [old] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a new validation reason gets one targeted repair without losing assessment evidence", async () => {
	const title = "评估回顾费用面板准确性";
	const answer = "**不能保证实际账单金额完全相同。** 我核对了当前会话的用量：已记录的 18 条请求，与面板计算结果一致。";
	const quotes = [
		"不能保证实际账单金额完全相同。当前用量请求与面板结果一致。",
		"不能保证实际账单金额完全相同。",
		"我核对了当前会话的用量：已记录的 18 条请求，与面板计算结果一致。",
	];
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "当前回顾费用面板可以保证准确吗？" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify(lastRecapPrompt.includes("独立证据校验者")
		? { decisions: [{ index: 0, supported: true, title, supportQuote: quotes[2] }] }
		: { title, tasks: [{ title, status: "completed", evidence: "a1", evidenceQuote: quotes[Math.min(recapCalls - 1, 2)] }] }) }], stopReason: "end", usage: { input: 2, output: 1, totalTokens: 3 } });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(3);
		expect(recapPrompts[1]).toContain("引文与对应回答不一致");
		expect(recapPrompts[2]).toContain("独立证据校验者");
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title, status: "completed" }] });
		expect(appendedData.filter(row => row.customType === "session-recap-title:usage").map(row => row.data.kind)).toEqual(["recap", "repair", "repair"]);
		expect(appendedData.filter(row => row.customType === "session-recap-title:attempt")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a changed but still spliced quote gets one more bounded repair", async () => {
	const title = "核查回顾失败原因与自动修复结果";
	const answer = "**最近一次自动修复没有成功。** 初次结果的引用未通过校验，修复结果的完成状态也没有通过校验，所以插件没有保存新回顾。之前几次后来有新的回顾，但无法仅凭新回顾证明当时的任务都已经补齐。本次只做了核查，没有重新发送模型请求，也没有修改会话。";
	const quotes = [
		"最近一次自动修复没有成功。初次结果的引用未通过校验，修复结果的完成状态也没有通过校验，所以插件没有保存新回顾。本次只做了核查",
		"**最近一次自动修复没有成功。** 初次结果的引用未通过校验，修复结果的完成状态也没有通过校验，所以插件没有保存新回顾。本次只做了核查",
		"本次只做了核查",
	];
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "前面回顾为什么失败，自动修复成功了吗？" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [{
		title, status: "completed", evidence: "a1", evidenceQuote: quotes[Math.min(recapCalls - 1, 2)],
	}] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(3);
		expect(recapPrompts[2]).toContain("不能跳过中间内容拼接");
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a second repair preserves the old identity when the first repair misuses it", async () => {
	const title = "回顾机制与使用说明";
	const old = { id: "task-h1234567890abcdef", title: "制作离线说明文档", status: "completed" };
	const investigation = "核查回顾失败原因与自动修复结果";
	const answer = "**最近一次自动修复没有成功。** 初次结果的引用未通过校验，修复结果的完成状态也没有通过校验，所以插件没有保存新回顾。本次只做了核查，没有重新发送模型请求，也没有修改会话。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u0", type: "message", message: { role: "user", content: "请制作离线说明文档。" } },
		{ id: "a0", type: "message", message: { role: "assistant", content: "离线说明文档已交付。" } },
		{ id: "r0", type: "custom", customType: "session-recap-title:result", data: { title, recap: "说明文档已交付", tasks: [old], revision: 1, coverageEndEntryId: "a0" } },
		{ id: "u1", type: "message", message: { role: "user", content: "前面回顾为什么失败，自动修复成功了吗？" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [{
		...(recapCalls === 2 ? { id: old.id } : {}), title: investigation, status: "completed", evidence: "a1",
		evidenceQuote: recapCalls === 1 ? "回顾因为不明错误而失败，自动修复也失败。" : "**最近一次自动修复没有成功。** 初次结果的引用未通过校验，修复结果的完成状态也没有通过校验，所以插件没有保存新回顾。",
	}] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 100));
		expect(recapCalls).toBe(3);
		expect(recapPrompts[2]).toContain("不同对象或不同阶段是独立交付");
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data;
		expect(saved).toMatchObject({ coverageEndEntryId: "a1", tasks: [old, { title: investigation, status: "completed" }] });
		expect(saved.tasks[1].id).not.toBe(old.id);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("markdown normalization retains a completed investigation with a negative finding", async () => {
	const title = "核查回顾失败原因与自动修复结果";
	const answer = "**最近一次自动修复没有成功。** 初次结果的引用未通过校验，修复结果的完成状态也没有通过校验，所以插件没有保存新回顾。之前几次后来有新的回顾，但无法仅凭新回顾证明当时的任务都已经补齐。本次只做了核查，没有重新发送模型请求，也没有修改会话。";
	const firstQuote = "最近一次自动修复没有成功。初次结果的引用未通过校验，修复结果的完成状态也没有通过校验，所以插件没有保存新回顾。";
	const correctedQuote = "**最近一次自动修复没有成功。** 初次结果的引用未通过校验，修复结果的完成状态也没有通过校验，所以插件没有保存新回顾。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "前面回顾为什么失败，自动修复成功了吗？" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: lastRecapPrompt.includes("<invalid-output>") ? correctedQuote : firstQuote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.handlers.agent_settled({}, f.ctx);
		await new Promise(resolve => setTimeout(resolve, 60));
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data).toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title, status: "completed" }] });
		expect(appendedData.filter(row => row.customType === "session-recap-title:attempt")).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "same-clause completion context supports a short quote", answer: "三项均完成：正式页面验收及结果核对；临时资源已清理，没有修改生产环境。", quote: "正式页面验收及结果核对", valid: true },
	{ label: "a different clause cannot supply completion", answer: "预览页面验收已完成；正式页面验收尚未完成，目前只能等待正式环境。", quote: "正式页面验收", valid: false },
	{ label: "nearby success of another stage is not completion", answer: "预览验收已通过，正式页面验收仍在排队中，目前只能等待正式环境。", quote: "正式页面验收", valid: false },
])("completion evidence may use only its contiguous clause: $label", async ({ answer, quote, valid }) => {
	const title = "正式页面验收";
	const task = { id: "stable-acceptance", title, status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成正式页面验收。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "正式页面验收被维护窗口挡住，当前尚未开始任何线上操作。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "核对正式验收进展。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...task, status: "completed", evidence: "a2", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, status: "completed" }] });
		else expect(saved).toHaveLength(0);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "negated completion is not completed", answer: "正式页面验收尚未完成，本轮只交付了准备清单，也没有完成最终线上检查。", quote: "正式页面验收尚未完成", valid: false },
	{ label: "colloquial negated completion", answer: "正式页面验收没完成，本轮只交付了准备清单，也没有完成最终线上检查。", quote: "正式页面验收没完成", valid: false },
	{ label: "cannot claim completed is not completion", answer: "正式页面验收仍受限制，不能说已完成；本轮只交付了准备清单，后续正式页面检查尚未开始。", quote: "正式页面验收仍受限制，不能说已完成", valid: false },
	{ label: "preview is not formal launch", answer: "正式页面只在预览环境检查，不等于已正式上线，本轮也没有进行生产环境验收。", quote: "正式页面只在预览环境检查，不等于已正式上线", valid: false },
	{ label: "not implemented is not completed", answer: "正式页面验收尚未实施，本轮只整理了准备清单，没有修改生产环境。", quote: "正式页面验收尚未实施", valid: false },
	{ label: "a future plan is not completion", answer: "计划下周完成正式页面验收，目前只讨论安排，没有开始实际页面检查。", quote: "计划下周完成正式页面验收", valid: false },
	{ label: "future tense is not completion", answer: "正式页面验收将在下周完成，目前只讨论安排，没有开始实际页面检查。", quote: "正式页面验收将在下周完成", valid: false },
	{ label: "explicitly passed acceptance is completed", answer: "正式页面验收已过，结果已经记录；本轮没有修改生产环境或其他用户数据。", quote: "正式页面验收已过", valid: true },
	{ label: "ongoing work is not completion", answer: "正式页面验收仍在检查，目前正在准备候选环境，尚未交付最终结果。", quote: "正式页面验收仍在检查", valid: false },
	{ label: "a different negation does not negate completion", answer: "正式页面验收完成：图片未损伤、完整性通过，已交付核验报告并清理临时数据。", quote: "正式页面验收完成：图片未损伤、完整性通过，已交付核验报告", valid: true },
	{ label: "explicit completed work", answer: "正式页面验收已经完成，各项关键交互均已核对并交付测试结果，所有约定内容均已验证。", quote: "正式页面验收已经完成", valid: true },
])("Recap requires unambiguous completion evidence: $label", async ({ answer, quote, valid }) => {
	const title = "正式页面验收";
	const task = { id: "main", title, status: "active" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "验收正式页面。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "正式页面验收已经开始，当前正在核对各项关键交互。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${title} ◐`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "请核对正式页面验收进度。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [] : [{ ...task, status: "completed", evidence: "a2", evidenceQuote: quote }],
	}) }], stopReason: "end" });
	const { commands, handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await commands.recap("", ctx);
		expect(recapCalls).toBe(valid ? 1 : 2);
		const saved = appendedData.filter(row => row.customType === "session-recap-title:result");
		if (valid) expect(saved[0]?.data).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...task, status: "completed" }] });
		else expect(saved).toHaveLength(0);
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
});

test("automatic invalid status quotes stop after one repair and stay stopped on restart", async () => {
	const title = "账单导出页面验收";
	const task = { id: "release", title, status: "active" };
	currentSessionName = title;
	fallbackSpec = "fixture-backup/fixture-recap";
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "验收账单导出页面。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "账单导出页面的独立验收工作已开始，现在正在准备候选环境。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${title} ◐`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续完成该验收。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "独立页面验收被发布队列挡住，未完成交付；本地回归已经通过。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({
		title, tasks: [{ ...task, status: "completed", evidence: "a2", evidenceQuote: "独立页面验收已经完成" }],
	}) }], stopReason: "end" });
	const { handlers, ctx } = boot();
	try {
		await handlers.session_start({}, ctx);
		await handlers.agent_settled({}, ctx);
		await new Promise(resolve => setTimeout(resolve, 60));
		expect(recapCalls).toBe(2);
		expect(appendedData.filter(row => row.customType === "session-recap-title:result")).toHaveLength(0);
		expect(appendedData.filter(row => row.customType === "session-recap-title:attempt").at(-1)?.data).toMatchObject({ attempts: 2 });
		await handlers.session_shutdown({}, ctx);
		await handlers.session_start({}, ctx);
		await handlers.agent_settled({}, ctx);
		await new Promise(resolve => setTimeout(resolve, 60));
		expect(recapCalls).toBe(2);
	} finally {
		await handlers.session_shutdown({}, ctx);
	}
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
		{ id: "a2", type: "message", message: { role: "assistant", content: "已切换到历史账期缺证修复，正在检查关闭账号的账期数据和缺证状态。" } },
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
			{ id: expect.stringMatching(/^task-h[0-9a-f]{16}$/), title: newTitle, status: "active" },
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
	const task = { title, status: "completed" };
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
		title, titleEvidence: cite, tasks: switches ? [{ title: "示例导出格式检查", status: "completed", evidence: "a-final" }] : [{ ...task, evidence: "a-final" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		const persisted = appendedData.filter(item => item.customType === "session-recap-title:result").at(-1)?.data;
		expect(structuredClone(persisted)).toMatchObject({
			title: allow ? title : oldTitle, coverageEndEntryId: "a-final", tasks: switches ? [diagnosis, { title: "示例导出格式检查", status: "completed", id: expect.stringMatching(/^task-h[0-9a-f]{16}$/) }] : [diagnosis, { ...task, id: expect.stringMatching(/^task-h[0-9a-f]{16}$/) }],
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

test("delivered design review ending in 建议 is completed despite unimplemented disclaimer", async () => {
	const title = "侧栏工作树会话归类";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "再做一次设计审视，还有哪里值得优化？" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已交付设计审视：可靠从工作树找到相关会话。只是分析，没实施这些建议。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "工作树关联设计审视与简化优化建议", status: "completed", evidence: "a1", evidenceQuote: "已交付设计审视：可靠从工作树找到相关会话。只是分析，没实施这些建议。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title: "工作树关联设计审视与简化优化建议", status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("pending split of a blocked composite task accepts unswitched release wording", async () => {
	const title = "修复切换工作区后文字图片草稿丢失";
	const old = { id: "stable-release", title: "独立浏览器验收与正式发布交付", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成独立浏览器验收并发布正式生产版本。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "独立页面验收被发布窗口挡住，无法继续。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "发布窗口释放后立即完成候选独立浏览器验收；所有门禁过了才交付。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "对候选独立开浏览器验了跨标签恢复，全量通过。没有切换正式生产版本。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ id: old.id, title: "候选独立浏览器验收", status: "completed", evidence: "a2", evidenceQuote: "对候选独立开浏览器验了跨标签恢复，全量通过" },
		{ title: "正式生产版本切换交付", status: "pending", evidence: "a2", evidenceQuote: "没有切换正式生产版本", requestEvidence: "u2", requestQuote: "发布窗口释放后立即完成候选独立浏览器验收；所有门禁过了才交付。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({
			coverageEndEntryId: "a2",
			tasks: [{ id: old.id, title: "候选独立浏览器验收", status: "completed" }],
			pendingTasks: [{ title: "正式生产版本切换交付", status: "pending" }],
		});
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("operational state drift after advancing changes can be recorded as pending", async () => {
	const title = "修复切换工作区后文字图片草稿丢失";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "把刚才没验的图片和待处理的仓库维护正确推进完成。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "图片相关包的打包校验已修复。仓库保全因并发引用变动中止，未完成；源码头已前进，暂未与运行版本对齐。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "图片草稿相关包打包校验", status: "completed", evidence: "a1", evidenceQuote: "图片相关包的打包校验已修复" },
		{ title: "仓库保全维护", status: "blocked", evidence: "a1", evidenceQuote: "仓库保全因并发引用变动中止，未完成" },
		{ title: "源码与运行版本对齐", status: "pending", evidence: "a1", evidenceQuote: "源码头已前进，暂未与运行版本对齐", requestEvidence: "u1", requestQuote: "把刚才没验的图片和待处理的仓库维护正确推进完成。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({
			coverageEndEntryId: "a1",
			pendingTasks: [{ title: "源码与运行版本对齐", status: "pending" }],
		});
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("valid sibling update is not marked disputed when another task fails validation", async () => {
	const title = "侧栏工作树分类";
	const release = { id: "stable-release", title: "正式版本发布", status: "blocked" };
	const repo = { id: "stable-repo", title: "仓库维护与告警清理", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成发布和仓库维护。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "正式发布与仓库维护均被维护窗口挡住。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [release, repo], recap: `○ ${title}\n├─ 1.${release.title} ✗\n└─ 2.${repo.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在进展如何？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "正式版已经在三台测试设备上线，健康检查通过。仓库告警由另一项受管维护安全处理；关闭自动维护的保护设置被锁挡住，没有改。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...release, status: "completed", evidence: "a2", evidenceQuote: "正式版已经在三台测试设备上线，健康检查通过" },
		{ ...repo, status: "blocked", evidence: "a2", evidenceQuote: "关闭自动维护的保护设置被锁挡住，没有改" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(lastRecapPrompt).not.toContain("返回空 tasks");
		const attempt = appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data as any;
		expect(attempt?.disputedTaskIds).toEqual([repo.id]);
		expect(renderedWidget()).not.toContain(`${release.title} ⚠ 待核实`);
		expect(renderedWidget()).toContain(`${repo.title} ⚠ 待核实`);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	"认知索引补录仍受限制，不能说已完成",
	"认知索引补录仍受限制不能说已完成",
])("a blocked task with negated completion stays blocked: %s", async (quote) => {
	const title = "报告质量规则";
	const task = { id: "stable-index", title: "维护认知索引", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "重做报告并维护认知索引。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "认知索引维护受只读权限阻塞，没做。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [task], recap: `○ ${title}\n└─ 1.${task.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "把质量规则、模板和门禁固化。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: `质量规则、模板和语义门禁已固化、共享并验证。${quote}；没有修改应用路径。` } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "固化质量规则和语义门禁", status: "completed", evidence: "a2", evidenceQuote: "质量规则、模板和语义门禁已固化、共享并验证" },
		{ ...task, evidence: "a2", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [task, { title: "固化质量规则和语义门禁", status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("single compound blocked task without completed parts is not falsely rejected as partial scope", async () => {
	const title = "版本对齐";
	const align = { id: "stable-align", title: "源码与运行版本对齐", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "对齐源码和运行版本。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "源码与运行版本对齐被发布锁挡住。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [align], recap: `○ ${title}\n└─ 1.${align.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在怎么样？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "运行版本对齐仍被并发锁挡住，无法继续执行，本轮没有修改或重启任何运行进程。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...align, evidence: "a2", evidenceQuote: "运行版本对齐仍被并发锁挡住" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [align] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});


test("repair removes a single unsupported new pending task via empty delta without dropping prior tasks", async () => {
	const title = "侧栏工作树分类评估";
	const old = { id: "stable-review", title: "设计审视与建议", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "先做设计审视。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "设计审视已经交付。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "请回顾并重述我想解决的问题，不清楚就问。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "目前问题是把移除树后的会话统一回主线，这部分尚未完成规则实施。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>")
			? []
			: [{ title: "树移除后关联会话回主线规则", status: "pending", evidence: "a2", evidenceQuote: "这部分尚未完成规则实施", requestEvidence: "u2", requestQuote: "请回顾并重述我想解决的问题，不清楚就问。" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.tasks).toEqual([old]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("completed confirmation mentioning 未改变 is not treated as negated execution", async () => {
	const title = "正式页核对";
	const task = { id: "stable-check", title: "正式页老会话位置核对", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请列出还有哪些未完成。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "正式页还没有核对老会话位置。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [], pendingTasks: [task], taskOrder: [task.id], recap: `○ ${title}\n└─ 1.${task.title} ⋯`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在去正式页确认老会话位置。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "已经在正式页面确认原会话与子会话回主线且目录未改变，新建入口正确。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...task, status: "completed", evidence: "a2", evidenceQuote: "在正式页面确认原会话与子会话回主线且目录未改变，新建入口正确" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.tasks).toEqual([{ ...task, status: "completed" }]);
		expect(saved?.pendingTasks).toBeUndefined();
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});


test("non-invasive reproduction completed with 生产源码没有改 does not fail completion validation", async () => {
	const title = "连续新建回跳调查";
	const repro = { id: "stable-repro", title: "连续新建与意图归属集成复现", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "先做最小复现，不要改源码。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "集成复现被缺少无侵入夹具阻塞；未改源码。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [repro], recap: `○ ${title}\n└─ 1.${repro.title} ✗`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "补齐夹具完成复现。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "无侵入的集成复现已完成：同意图应恢复，不同意图不应恢复。通过隔离存储实测确认根因，夹具已清理，生产源码没有改。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...repro, status: "completed", evidence: "a2", evidenceQuote: "无侵入的集成复现已完成：同意图应恢复，不同意图不应恢复。通过隔离存储实测确认根因，夹具已清理，生产源码没有改。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.tasks).toEqual([{ ...repro, status: "completed" }]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("anaphoric approval allows scoped pending subtasks from prior delta while rejecting unrelated disclaimers", async () => {
	const title = "草稿生命周期修复";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "检查实现，列出还缺什么。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "并发写入也不原子，待发送保存顺序也有缺口。" } },
		{ id: "u2", type: "message", message: { role: "user", content: "那请你推进解决好。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "草稿生命周期修复已开始：并发写入、待发送保存失败恢复还没完成；没有上线正式版本。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") && lastRecapPrompt.includes("上线正式版本")
			? [
				{ title: "草稿生命周期修复", status: "active", evidence: "a2", evidenceQuote: "草稿生命周期修复已开始" },
				{ title: "并发写入保护", status: "pending", evidence: "a2", evidenceQuote: "并发写入、待发送保存失败恢复还没完成", requestEvidence: "u2", requestQuote: "那请你推进解决好。" },
				{ title: "待发送保存失败恢复", status: "pending", evidence: "a2", evidenceQuote: "并发写入、待发送保存失败恢复还没完成", requestEvidence: "u2", requestQuote: "那请你推进解决好。" },
			]
			: [
				{ title: "上线正式版本", status: "pending", evidence: "a2", evidenceQuote: "没有上线正式版本", requestEvidence: "u2", requestQuote: "那请你推进解决好。" },
			],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.pendingTasks?.map((t: any) => t.title)).toEqual(["并发写入保护", "待发送保存失败恢复"]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});


test.each([false, true, "wrong-scope"] as const)("explicit unfinished subtasks are not hidden or merged (merged=%s)", async (merged) => {
	const title = "草稿生命周期修复";
	const request = "那请你推进解决好。";
	const unfinished = "并发写入、配额时保护旧副本、待发送保存失败恢复还没完成";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "检查草稿生命周期并列出缺口。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "并发写入、配额保护旧副本和待发送保存失败恢复均有缺口，本次只完成审计。" } },
		{ id: "u2", type: "message", message: { role: "user", content: request } },
		{ id: "a2", type: "message", message: { role: "assistant", content: `草稿生命周期修复已开始：补了同意图后续编辑保护和回归用例。${unfinished}，候选也没验收；目前仍在修改，没有合入或正式发布。` } },
	];
	const active = { title, status: "active", evidence: "a2", evidenceQuote: "草稿生命周期修复已开始" };
	const items = ["并发写入", "配额时保护旧副本", "待发送保存失败恢复"];
	const pending = items.map(item => ({ title: item, status: "pending", evidence: "a2", evidenceQuote: unfinished, requestEvidence: "u2", requestQuote: request }));
	const combined = { ...pending[0], title: items.join("、") };
	const initial = merged === "wrong-scope" ? pending.map((task, index) => index === 1 ? { ...task, title: "保护旧副本" } : task) : merged ? [combined] : [];
	recapSimpleImpl = async () => {
		const listed = lastRecapPrompt.split("本轮明确列出的待办子项：")[1]?.split("\n")[0] ?? "";
		const tasks = lastRecapPrompt.includes("<invalid-output>")
			? [...(lastRecapPrompt.includes("仍在进行的主任务") ? [active] : []), ...pending.filter(task => listed.includes(task.title))]
			: [active, ...initial];
		return { content: [{ type: "text", text: JSON.stringify({ title, tasks }) }], stopReason: "end" };
	};
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(lastRecapPrompt).toContain("并列子项共用句尾状态时");
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.tasks).toMatchObject([{ title, status: "active" }]);
		expect(saved?.pendingTasks?.map((task: any) => task.title)).toEqual(items);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a later discussion cannot authorize earlier deictic pending tasks", async () => {
	const title = "草稿生命周期修复";
	const request = "那请你推进解决好。";
	const quote = "并发写入、配额保护还没完成";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: request } },
		{ id: "a1", type: "message", message: { role: "assistant", content: `草稿生命周期修复已开始：${quote}。` } },
		{ id: "u2", type: "message", message: { role: "user", content: "请解释草稿生命周期修复、并发写入和配额保护的状态。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "以上只是对草稿生命周期修复及相关工作状态的解释，本轮没有新的执行授权，也没有修改任何内容。" } },
	];
	const active = { title, status: "active", evidence: "a1", evidenceQuote: "草稿生命周期修复已开始" };
	const pending = ["并发写入", "配额保护"].map(item => ({ title: item, status: "pending", evidence: "a1", evidenceQuote: quote, requestEvidence: "u1", requestQuote: request }));
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: lastRecapPrompt.includes("<invalid-output>") ? [active] : [active, ...pending] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls, JSON.stringify(notifications)).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ title, status: "active" }] });
		expect(saved.pendingTasks ?? []).toEqual([]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a new pending task cannot cite a request that occurs after its answer", async () => {
	const title = "并发写入修复";
	const laterRequest = "请修复并发写入。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请解释目前情况。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "并发写入还没修复，目前只是解释情况，没有执行任何修改。" } },
		{ id: "u2", type: "message", message: { role: "user", content: laterRequest } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "并发写入还没修复；我正在核对资料，目前还没有对任何源码做出修改。" } },
	];
	const pending = { title, status: "pending", evidenceQuote: "并发写入还没修复", requestEvidence: "u2", requestQuote: laterRequest };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [{ ...pending, evidence: lastRecapPrompt.includes("<invalid-output>") ? "a2" : "a1" }] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", pendingTasks: [{ title, status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("enumerating steps of an existing blocked task does not invent pending subtasks", async () => {
	const title = "工作树移除后回主线优化";
	const blocked = { id: "stable-optimization", title, status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: `请完成${title}。` } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "回主线优化被稳定窗口挡住，不能对齐主线或合入。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [blocked], pendingTasks: [], taskOrder: [blocked.id], recap: `⚠ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "你的任务完成了吗？继续推进完成啊。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "还没交付。独立测试已过，稳定窗口仍占用；已预检两处待合并的资产冲突。对齐主线、处理冲突和清理工作尚未完成，没有发布。" } },
	];
	const quote = "稳定窗口仍占用；已预检两处待合并的资产冲突。对齐主线、处理冲突和清理工作尚未完成，没有发布。";
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [{ ...blocked, evidence: "a2", evidenceQuote: quote }] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [blocked] });
		expect(saved.pendingTasks ?? []).toEqual([]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an inspection-only request does not turn enumerated gaps into implementation tasks", async () => {
	const title = "草稿生命周期审计";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请检查并列出缺口，暂时不要修复。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "草稿生命周期审计已交付。并发写入、配额时保护旧副本、待发送保存失败恢复还没完成；本轮没有修改任何生产源码。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: "草稿生命周期审计已交付" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.pendingTasks ?? []).toEqual([]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("repair removes a single unsupported new completion task via empty delta without dropping prior tasks", async () => {
	const title = "v0.36.2 融合决策评估";
	const old = { id: "stable-report", title: "v0.36.2 融合决策报告", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "交付评估报告。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "v0.36.2 融合决策报告已交付。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "那是否有什么东西需要修改？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "该改的是报告交付方式：用正确的可点链接、把报告交到任务目录。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>")
			? []
			: [{ title: "报告交付方式修改建议", status: "completed", evidence: "a2", evidenceQuote: "该改的是报告交付方式：用正确的可点链接" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(recapPrompts[1]).toContain("无法引用实际完成或交付证据的新任务必须删除；若没有其他有效变更，返回 tasks: []");
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.tasks).toEqual([old]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});


test("new implementation is not lost behind an unchanged completed task", async () => {
	const title = "工作区草稿恢复修复";
	const old = { id: "stable-fix", title: "修复工作区文字和图片草稿丢失", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复工作区文字和图片草稿丢失。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "工作区文字和图片草稿丢失修复已完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "明白了，按这个方向修改。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "发送意图隔离、特殊入口恢复和唯一旧草稿迁移均已实现并合入；定向回归和全量构建通过。暂未发布预览。" } },
	];
	const quote = "发送意图隔离、特殊入口恢复和唯一旧草稿迁移均已实现并合入";
	const implementation = { title: "发送意图隔离与特殊入口恢复实现", status: "completed", evidence: "a2", evidenceQuote: quote };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [implementation] : [{ ...old, evidence: "a2", evidenceQuote: quote }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [old, { title: implementation.title, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a generic completion without a distinct subject does not invent a new task", async () => {
	const title = "工作区草稿恢复修复";
	const old = { id: "stable-fix", title: "修复工作区文字和图片草稿丢失", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复工作区文字和图片草稿丢失。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "工作区文字和图片草稿丢失修复已完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "明白了，按这个方向修改。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "修复已经完成，复核和交付记录已保存，相关资料均已核对，本轮没有修改其他内容。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...old, evidence: "a2", evidenceQuote: "修复已经完成" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [old] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a location explanation cannot become an unrequested blocked sharing task", async () => {
	const title = "融合决策报告";
	const old = { id: "stable-report", title: "v0.36.2 融合决策报告", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请给我一份 v0.36.2 融合决策报告。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "v0.36.2 融合决策报告已生成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "你说的 HTML 文件在哪里？我看不到。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "核实报告确实已经生成，但在写报告的那台机器上尚未登记到共享目录；上一条给的相对入口写错了，没法在别处打开。这里只核实存放位置，没有移动文件。" } },
	];
	const invented = { title: "报告 HTML 文件共享目录登记与访问", status: "blocked", evidence: "a2", evidenceQuote: "尚未登记到共享目录；上一条给的相对入口写错了，没法在别处打开。" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") && lastRecapPrompt.includes("无其他有效变更返回 tasks: []") ? [] : [invented],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [old] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a completed maintenance substep cannot close a broader blocked maintenance task", async () => {
	const title = "工作树关联与维护";
	const old = { id: "stable-maintenance", title: "仓库维护", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成正式发布和仓库维护。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "正式发布和仓库维护被并行任务占锁挡住，还没有完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ×`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "现在还不能推进吗？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "正式版已上线。仓库告警由另一项受管维护安全处理，我复核了原对象仍可读；关闭自动维护的保护设置被锁和过期认证挡住，没有改。" } },
	];
	const completed = { ...old, status: "completed", evidence: "a2", evidenceQuote: "仓库告警由另一项受管维护安全处理，我复核了原对象仍可读" };
	const blocked = { title: "关闭自动维护保护设置", status: "blocked", evidence: "a2", evidenceQuote: "关闭自动维护的保护设置被锁和过期认证挡住，没有改" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [{ ...completed, title: "仓库告警对象安全复核" }, blocked] : [completed, blocked],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [{ id: old.id, title: "仓库告警对象安全复核", status: "completed" }, { title: blocked.title, status: "blocked" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an unrelated blocked release does not reopen completed maintenance", async () => {
	const title = "工作树关联与维护";
	const old = { id: "stable-maintenance", title: "仓库维护", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成正式发布和仓库维护。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "仓库维护被队列挡住，还没有完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ×`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续推进。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "仓库维护已经完成并通过核对。正式发布被验证队列挡住，还未切换。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...old, status: "completed", evidence: "a2", evidenceQuote: "仓库维护已经完成并通过核对" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...old, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a reused fix ID on an independent blocked acceptance is repaired without disputing the fix", async () => {
	const title = "草稿生命周期修复";
	const old = { id: "stable-fix", title: "修复草稿生命周期与发送后文字回填", status: "active" };
	const request = "继续修好并发写入、配额保护和发送失败恢复，跑回归并做独立浏览器验收，通过后再交付。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "推进草稿生命周期修复。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "草稿生命周期修复已开始，目前仍在修改，没有合入或正式发布。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ◐`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: request } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "草稿生命周期修复与离线回归已通过，本地烟测通过；候选的独立实时页面验收被排队中的发布窗口挡住。没有合入或发布，不能算用户要求的全部完成。" } },
	];
	const fix = { ...old, status: "completed", evidence: "a2", evidenceQuote: "草稿生命周期修复与离线回归已通过" };
	const acceptance = { title: "独立浏览器验收", status: "blocked", evidence: "a2", evidenceQuote: "候选的独立实时页面验收被排队中的发布窗口挡住", requestEvidence: "u2", requestQuote: request };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") && lastRecapPrompt.includes("不同对象或不同阶段") ? [fix, acceptance] : [fix, { ...acceptance, id: old.id }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...old, status: "completed" }, { title: acceptance.title, status: "blocked" }] });
		expect(saved.tasks[1].id).not.toBe(old.id);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("repair preserves all covered pending subtasks when a fix id was reused for acceptance", async () => {
	const title = "草稿生命周期修复";
	const main = { id: "stable-fix", title: "推进草稿生命周期修复", status: "active" };
	const pending = [
		{ id: "stable-conflict", title: "完成并发写入保护", status: "pending" },
		{ id: "stable-quota", title: "完成配额时保护旧副本", status: "pending" },
		{ id: "stable-failure", title: "完成待发送保存失败恢复", status: "pending" },
	];
	const answer = "草稿生命周期修复与离线回归已通过，本地烟测通过；候选的独立实时页面验收被排队中的发布窗口挡住。没有合入或发布，不能算用户要求的全部完成。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "推进草稿生命周期修复。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "草稿生命周期修复已开始，并发写入、配额保护、待发送保存失败恢复还没完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [main], pendingTasks: pending, taskOrder: [main.id, ...pending.map(task => task.id)], recap: `○ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续修好并发写入、配额保护和发送失败恢复，跑回归并做独立浏览器验收，通过后再交付。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: answer } },
	];
	const done = { ...main, status: "completed", evidence: "a2", evidenceQuote: "草稿生命周期修复与离线回归已通过" };
	const subtasks = pending.map(task => ({ ...task, status: "completed", evidence: "a2", evidenceQuote: "草稿生命周期修复与离线回归已通过" }));
	const blocked = { title: "草稿生命周期修复候选的独立浏览器验收", status: "blocked", evidence: "a2", evidenceQuote: "候选的独立实时页面验收被排队中的发布窗口挡住" };
	recapSimpleImpl = async () => {
		const repair = lastRecapPrompt.includes("<invalid-output>");
		const reviewLine = lastRecapPrompt.split("本轮需逐项核对的既有任务：")[1]?.split("\n")[0] ?? "";
		const completeRepair = repair && [main, ...pending].every(task => reviewLine.includes(task.id));
		const tasks = completeRepair ? [done, ...subtasks, blocked] : repair ? [{ ...main, evidence: "a2", evidenceQuote: answer }, blocked]
			: [{ ...blocked, id: main.id }, ...subtasks];
		return { content: [{ type: "text", text: JSON.stringify({ title, tasks }) }], stopReason: "end" };
	};
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [
			{ ...main, status: "completed" }, ...pending.map(task => ({ ...task, status: "completed" })), { title: blocked.title, status: "blocked" },
		] });
		expect(saved?.pendingTasks ?? []).toEqual([]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("assessment evidence retains intervening corrections in the original continuous span", async () => {
	const title = "项目评估";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请完成项目评估。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "项目评估已交付：第一份初稿已保存。项目评估未交付，刚才表述有误。真实调用链仍需核查，相关结论目前不确定。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: "真实调用链仍需核查" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")).toBeUndefined();
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a delivered implementation supports its affirmative details through a contiguous answer span", async () => {
	const title = "工作树关联统一";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "统一工作树关联投影，去掉重复读取和排序并保留身份校验。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "工作树关联统一已源码合入并同步。两个面板共用投影；会话可同时显示在多个关联工作树，主线作为回退。清单复用、重复排序消除、身份校验保留，全量及构建通过，已清理这项工作树。没有做预览或正式页面验收。" } },
	];
	const tasks = [
		{ title: "工作树关联统一投影", status: "completed", evidence: "a1", evidenceQuote: "两个面板共用投影；会话可同时显示在多个关联工作树，主线作为回退。" },
		{ title: "去除工作树清单重复读取与排序", status: "completed", evidence: "a1", evidenceQuote: "清单复用、重复排序消除" },
		{ title: "保留工作树关联身份校验", status: "completed", evidence: "a1", evidenceQuote: "身份校验保留" },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a1", tasks: tasks.map(task => ({ title: task.title, status: "completed" })) });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "a future proposal", answer: "工作树关联统一已源码合入并同步。清单复用只是计划，身份校验尚未保留，后续需要实施。", quote: "清单复用只是计划" },
	{ label: "an unrelated completed header", answer: "文件下载任务已经源码合入并同步。工作树清单复用仍是提议，当前没有实施或验证。", quote: "工作树清单复用仍是提议" },
])("a delivered header cannot complete $label", async ({ answer, quote }) => {
	const title = "工作树清单复用";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "请完成工作树清单复用。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title, status: "completed", evidence: "a1", evidenceQuote: quote },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")).toBeUndefined();
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a delivered comparison remains completed when production has not launched", async () => {
	const title = "工作树关联机制核对";
	const answer = "版本和加载比对已交付：新实现已在预览，正式仍用旧目录分组，不等于已正式上线。预览两个面板共用事实、筛选与刷新时机不同；关联两棵树在两处展示的是同一会话，在主线不重复。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "核对正式和预览页面的关联和加载机制。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	const comparison = { title: "正式和预览页面关联与加载机制核对", status: "completed", evidence: "a1", evidenceQuote: answer };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [comparison] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title: comparison.title, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an unpromoted deployment does not reopen completed source implementation", async () => {
	const title = "侧栏工作树关联";
	const old = { id: "stable-source", title: "侧栏工作树关联统一实现与测试", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "统一工作树关联并补测试。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "工作树关联统一已源码合入并同步，测试与构建通过。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "正式和预览页面的关联与加载机制一样吗？" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "版本和加载比对已交付：新实现已在预览，正式仍用旧目录分组，不等于已正式上线。两个面板共用事实但刷新时机不同。" } },
	];
	const comparison = { title: "正式与预览页面加载机制比对", status: "completed", evidence: "a2", evidenceQuote: "版本和加载比对已交付" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [comparison] : [
			{ ...old, status: "pending", evidence: "a2", evidenceQuote: "新实现已在预览，正式仍用旧目录分组，不等于已正式上线" }, comparison,
		],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [old, { title: comparison.title, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true])("an explicitly requested deployment cannot be discarded during identity repair (drop=%s)", async (drop) => {
	const title = "侧栏工作树关联";
	const old = { id: "stable-source", title: "侧栏工作树关联统一实现与测试", status: "completed" };
	const request = "请正式部署工作树关联实现。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "统一工作树关联并补测试。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "工作树关联统一已源码合入并同步，测试与构建通过。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: request } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "新实现已在预览，正式版本尚未上线，本轮只核对了运行状态，后续仍需正式部署。" } },
	];
	const pending = { title: "正式部署工作树关联实现", status: "pending", evidence: "a2", evidenceQuote: "正式版本尚未上线", requestEvidence: "u2", requestQuote: request };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? (drop ? [] : [pending])
			: [{ ...old, status: "pending", evidence: "a2", evidenceQuote: "正式版本尚未上线" }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data;
		if (drop) expect(saved).toBeUndefined();
		else expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [old], pendingTasks: [{ title: pending.title, status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("a genuinely reopened fix keeps its original identity", async () => {
	const title = "连续新建会话回跳修复";
	const old = { id: "stable-fix", title: "连续新建会话回跳修复", status: "completed" };
	const audit = { id: "stable-audit", title: "连续新建回跳的独立审计", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复连续新建会话回跳。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "连续新建会话回跳修复已交付。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old, audit], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续修复连续新建回跳。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "连续新建回跳修复已开始，正在检查旧会话的恢复链路并核实真实行为。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ ...old, status: "active", evidence: "a2", evidenceQuote: "连续新建回跳修复已开始" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...old, status: "active" }, audit] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true])("new lifecycle work cannot reuse the identities of older fixes or acceptances (duplicate=%s)", async (duplicate) => {
	const title = "工作区草稿恢复修复";
	const oldFix = { id: "stable-fix", title: "修复工作区会话文字和图片草稿丢失", status: "completed" };
	const audit = { id: "stable-audit", title: "新草稿生命周期缺口审计", status: "completed" };
	const oldGate = { id: "stable-gate", title: "连续新建会话修复的正式运行候选发布与验收", status: "pending" };
	const request = "推进解决新的草稿生命周期问题并验收候选。";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复工作区会话文字和图片草稿丢失。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "工作区草稿丢失修复已完成；连续新建会话候选验收尚未开始。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [oldFix, audit], pendingTasks: [oldGate], taskOrder: [oldFix.id, audit.id, oldGate.id],
			recap: `○ ${title}\n└─ 1.${oldFix.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: request } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "草稿生命周期修复已开始：补了同意图后续编辑保护；候选也没验收，目前仍在修改，没有合入或正式发布。" } },
	];
	const fix = { title: "草稿生命周期修复", status: "active", evidence: "a2", evidenceQuote: "草稿生命周期修复已开始" };
	const gate = { title: "草稿生命周期修复候选验收", status: "pending", evidence: "a2", evidenceQuote: "候选也没验收", requestEvidence: "u2", requestQuote: request };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [fix, gate] : [{ ...fix, id: oldFix.id, title: oldFix.title }, { ...gate, id: duplicate ? oldFix.id : oldGate.id }],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [oldFix, audit, { title: fix.title, status: "active" }], pendingTasks: [oldGate, { title: gate.title, status: "pending" }] });
		expect(saved.tasks[2].id).not.toBe(oldFix.id);
		expect(saved.pendingTasks[1].id).not.toBe(oldGate.id);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{ label: "packaging evidence is not image browser acceptance", answer: "跨标签冲突和配额耗尽的真实浏览器测试通过：旧草稿和当前输入均被保留；图片相关包的打包校验也修复。这些变更已正式切换。", repair: true },
	{ label: "all listed items have browser evidence", answer: "图片、跨标签和存储配额的真实浏览器测试通过：旧草稿和当前输入均被保留；这些变更已正式切换。", repair: false },
])("browser acceptance is limited to the evidenced items: $label", async ({ answer, repair }) => {
	const title = "草稿回归验收";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "把图片、跨标签和存储配额验收推进完成。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	const combined = { title: "图片、跨标签与存储配额真实浏览器验证及正式切换", status: "completed", evidence: "a1", evidenceQuote: answer };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [
			{ title: "跨标签与存储配额真实浏览器测试", status: "completed", evidence: "a1", evidenceQuote: "跨标签冲突和配额耗尽的真实浏览器测试通过" },
			{ title: "图片相关包打包校验", status: "completed", evidence: "a1", evidenceQuote: "图片相关包的打包校验也修复" },
		] : [combined],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(repair ? 2 : 1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a1");
		expect(saved?.tasks?.map((item: any) => item.title)).toEqual(repair
			? ["跨标签与存储配额真实浏览器测试", "图片相关包打包校验"] : [combined.title]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("an explicitly delivered review is not omitted while correcting an earlier task", async () => {
	const title = "连续新建会话回跳修复";
	const old = { id: "stable-fix", title: "连续新建会话回跳修复", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复连续新建会话回跳。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "连续新建会话回跳修复已完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "系统复核为什么经过多次检查还出问题，查真实调用链。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "复盘已交付，并纠正上次说法：连续新建回跳没有真正修好。实际恢复仍用工作区键认领旧待发送项，没有意图校验。" } },
	];
	const correction = { ...old, status: "pending", evidence: "a2", evidenceQuote: "连续新建回跳没有真正修好" };
	const review = { title: "系统复核连续新建回跳的真实调用链", status: "completed", evidence: "a2", evidenceQuote: "复盘已交付" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [correction, review] : [correction],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [{ title: review.title, status: "completed" }], pendingTasks: [{ ...old, status: "pending" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("missing new work does not hide a changed existing task after repair fails", async () => {
	const title = "草稿生命周期修复";
	const old = { id: "stable-fix", title: "草稿生命周期修复", status: "active" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "继续修复草稿生命周期。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "草稿生命周期修复已开始。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ◐`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "完成修复，并重做 v0.36.1 和 v0.36.2 两份报告。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "草稿生命周期修复已完成。两份报告均已重做、提交共享并提供可点入口。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")).toBeUndefined();
		expect(appendedData.findLast(row => row.customType === "session-recap-title:attempt")?.data)
			.toMatchObject({ disputedTaskIds: [old.id] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true])("redone reports for all explicitly requested versions are preserved as new work (empty=%s)", async (empty) => {
	const title = "v0.36.2 融合决策评估";
	const old = { id: "stable-report", title: "v0.36.2 融合决策报告", status: "completed" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "交付 v0.36.2 融合决策报告。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "v0.36.2 融合决策报告已交付。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [old], recap: `○ ${title}\n└─ 1.${old.title} ✓`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "按成熟模板把 v0.36.1 和 v0.36.2 两份报告重做，给我可点击的链接。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "两份报告均已重做、提交共享并提供可点入口。页面验收和全量构建通过。" } },
	];
	const report = (version: string) => ({ title: `${version} 融合决策报告重做`, status: "completed", evidence: "a2", evidenceQuote: "两份报告均已重做、提交共享并提供可点入口" });
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [report("v0.36.1"), report("v0.36.2")]
			: empty ? [] : [{ ...old, evidence: "a2", evidenceQuote: "两份报告均已重做、提交共享并提供可点入口" }, report("v0.36.1")],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved.tasks.map((row: any) => row.title)).toEqual([old.title, report("v0.36.1").title, report("v0.36.2").title]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([
	{
		label: "one task naming both redone versions",
		answer: "两份报告均已重做、提交共享并提供可点入口；页面验收和全量构建均已通过。",
		task: { title: "v0.36.1 与 v0.36.2 报告重做", status: "completed", evidence: "a1", evidenceQuote: "两份报告均已重做、提交共享并提供可点入口" },
	},
	{
		label: "a plan does not mean the reports were redone",
		answer: "两份报告尚未重做，已提交重做计划；报告需要稍后处理，本轮先汇报进度。",

		task: { title: "报告重做计划", status: "completed", evidence: "a1", evidenceQuote: "已提交重做计划" },
	},
])("multi-version rework coverage respects actual evidence: $label", async ({ answer, task }) => {
	const title = "融合决策报告";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "按模板把 v0.36.1 和 v0.36.2 两份报告重做。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: answer } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [task] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a1", tasks: [{ title: task.title, status: "completed" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("assessment follow-up clause under top-level delivery header can complete assessment without implementation", async () => {
	const title = "工作树关联改进";
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "实测并评估移除工作树后的回主线规则。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "实测核对已交付：创建者与目录未变。移除树后仍有一类会话留在旧分组，建议统一回主线。未改这条规则。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "移除工作树后回主线规则评估", status: "completed", evidence: "a1", evidenceQuote: "移除树后仍有一类会话留在旧分组，建议统一回主线。" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a1");
		expect(saved?.tasks).toMatchObject([{ title: "移除工作树后回主线规则评估", status: "completed" }]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true])("a prohibited release needs direct evidence of actual publication (published=%s)", async (published) => {
	const title = "页面修复";
	const release = { id: "stable-release", title: "正式版本发布", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "完成修复并发布正式版本。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "正式版本发布尚未开始。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [], pendingTasks: [release], taskOrder: [release.id], recap: `○ ${title}`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "先修复页面，暂不发布正式版本。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: published
			? "页面修复和回归已完成，但正式版本已经发布并通过健康检查。本轮记录实际状态。"
			: "已完成，正式版本发布窗口维持原样，本轮只做本地检查，生产环境维持原有运行状态。" } },
	];
	const fix = { title: "页面修复和回归", status: "completed", evidence: "a2", evidenceQuote: published ? "页面修复和回归已完成" : "已完成，正式版本发布窗口维持原样" };
	const completed = { ...release, status: "completed", evidence: "a2", evidenceQuote: published ? "正式版本已经发布并通过健康检查" : "已完成，正式版本发布窗口维持原样" };
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") ? [fix] : [fix, completed],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(published ? 1 : 2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		if (published) expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...release, status: "completed" }, { title: fix.title, status: "completed" }] });
		else expect(saved).toMatchObject({ coverageEndEntryId: "a2", tasks: [{ title: fix.title, status: "completed" }], pendingTasks: [release] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test.each([false, true])("an active task covered by completion cannot be omitted or kept unchanged (keep=%s)", async (keep) => {
	const title = "草稿生命周期修复";
	const fix = { id: "stable-fix", title: "草稿生命周期修复实施", status: "active" };
	const gate = { id: "stable-gate", title: "草稿生命周期修复候选验收", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "推进草稿生命周期修复。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "草稿生命周期修复已开始，候选尚未验收。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [fix], pendingTasks: [gate], taskOrder: [fix.id, gate.id],
			recap: `○ ${title}\n└─ 1.${fix.title} ◐`, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续修复并验收。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "草稿生命周期修复与离线回归已通过，本地烟测通过；候选独立页面验收被发布窗口挡住。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		...(lastRecapPrompt.includes("<invalid-output>")
			? [{ ...fix, status: "completed", evidence: "a2", evidenceQuote: "草稿生命周期修复与离线回归已通过" }]
			: keep ? [{ ...fix, evidence: "a2", evidenceQuote: "草稿生命周期修复与离线回归已通过" }] : []),
		{ ...gate, status: "blocked", evidence: "a2", evidenceQuote: "候选独立页面验收被发布窗口挡住" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		expect(appendedData.findLast(row => row.customType === "session-recap-title:result")?.data)
			.toMatchObject({ coverageEndEntryId: "a2", tasks: [{ ...fix, status: "completed" }, { ...gate, status: "blocked" }] });
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("pending subitem targeted by request during umbrella fix completion triggers invalid-scope repair", async () => {
	const title = "修复工作区会话文字图片草稿丢失";
	const fix = { id: "task-hfix", title: "草稿生命周期修复", status: "active" };
	const sub = { id: "task-hsub", title: "并发写入、配额保护与待发送保存失败恢复", status: "pending" };
	const gate = { id: "task-hgate", title: "草稿生命周期修复候选验收与正式发布", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "那请你推进解决好。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "草稿生命周期修复已开始，并发写入与配额保护还没完成，候选也没验收。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [fix], pendingTasks: [sub, gate], taskOrder: [fix.id, sub.id, gate.id],
			recap: ["○ " + title, "└─ 1." + fix.title + " ◐"].join("\n"), revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "继续修好并发写入、配额保护和发送失败恢复，跑回归并做独立浏览器验收，通过后再交付。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "草稿生命周期修复与离线回归已通过，本地烟测通过；候选的独立实时页面验收被排队中的发布窗口挡住。没有合入或发布，不能算用户要求的全部完成。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") && lastRecapPrompt.includes(sub.id)
			? [
				{ ...fix, status: "completed", evidence: "a2", evidenceQuote: "草稿生命周期修复与离线回归已通过" },
				{ ...sub, status: "completed", evidence: "a2", evidenceQuote: "草稿生命周期修复与离线回归已通过" },
				{ ...gate, status: "blocked", evidence: "a2", evidenceQuote: "候选的独立实时页面验收被排队中的发布窗口挡住" },
			]
			: [
				{ ...fix, status: "completed", evidence: "a2", evidenceQuote: "草稿生命周期修复与离线回归已通过" },
				{ ...gate, status: "blocked", evidence: "a2", evidenceQuote: "候选的独立实时页面验收被排队中的发布窗口挡住" },
			],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.pendingTasks).toBeUndefined();
		expect(saved?.tasks).toEqual([
			{ ...fix, status: "completed" },
			{ ...sub, status: "completed" },
			{ ...gate, status: "blocked" },
		]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("pending subitem confirmed in multi-clause verification verdict triggers scopeCompletion review", async () => {
	const title = "修复工作区会话文字图片草稿丢失";
	const sub = { id: "task-hsub", title: "并发写入、配额保护与待发送保存失败恢复", status: "pending" };
	const gate = { id: "task-hgate", title: "草稿生命周期修复候选验收与正式发布", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "继续修好并发写入、配额保护和发送失败恢复并做验收。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "候选的独立实时页面验收被排队中的发布窗口挡住。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [gate], pendingTasks: [sub], taskOrder: [gate.id, sub.id],
			recap: ["○ " + title, "└─ 1." + gate.title + " ✗"].join("\n"), revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "发布窗口释放后立即完成候选独立浏览器验收；所有门禁过了才交付。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "对候选独立开浏览器验了跨标签恢复、冲突保护和配额失败保留旧副本，并确认回归中的发送失败恢复；全量通过，隔离数据清理。没有切换正式生产版本。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") && lastRecapPrompt.includes(sub.id)
			? [
				{ ...gate, title: "草稿生命周期修复候选独立浏览器验收", status: "completed", evidence: "a2", evidenceQuote: "对候选独立开浏览器验了跨标签恢复、冲突保护和配额失败保留旧副本，并确认回归中的发送失败恢复；全量通过" },
				{ ...sub, status: "completed", evidence: "a2", evidenceQuote: "对候选独立开浏览器验了跨标签恢复、冲突保护和配额失败保留旧副本，并确认回归中的发送失败恢复；全量通过" },
				{ title: "草稿生命周期修复正式生产发布", status: "pending", evidence: "a2", evidenceQuote: "没有切换正式生产版本。", requestEvidence: "u2", requestQuote: "所有门禁过了才交付。" },
			]
			: [
				{ ...gate, title: "草稿生命周期修复候选独立浏览器验收", status: "completed", evidence: "a2", evidenceQuote: "对候选独立开浏览器验了跨标签恢复、冲突保护和配额失败保留旧副本，并确认回归中的发送失败恢复；全量通过" },
				{ title: "草稿生命周期修复正式生产发布", status: "pending", evidence: "a2", evidenceQuote: "没有切换正式生产版本。", requestEvidence: "u2", requestQuote: "所有门禁过了才交付。" },
			],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.tasks?.find((t: any) => t.id === sub.id)?.status).toBe("completed");
		expect(saved?.pendingTasks?.map((t: any) => t.title)).toEqual(["草稿生命周期修复正式生产发布"]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("keeping a scope-reviewed pending task unchanged without pending proof in delta answer is rejected", async () => {
	const title = "修复工作区会话文字图片草稿丢失";
	const sub = { id: "task-hsub", title: "并发写入、配额保护与待发送保存失败恢复", status: "pending" };
	const gate = { id: "task-hgate", title: "草稿生命周期修复候选验收与正式发布", status: "blocked" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "继续修好并发写入。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "候选的独立实时页面验收被排队中的发布窗口挡住。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [gate], pendingTasks: [sub], taskOrder: [gate.id, sub.id],
			recap: ["○ " + title, "└─ 1." + gate.title + " ✗"].join("\n"), revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "发布窗口释放后立即完成候选独立浏览器验收。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "对候选独立开浏览器验了跨标签恢复、冲突保护和配额失败保留旧副本，并确认回归中的发送失败恢复；全量通过，隔离数据清理。没有切换正式生产版本。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks:
		lastRecapPrompt.includes("<invalid-output>") && lastRecapPrompt.includes(sub.id)
			? [
				{ ...gate, title: "草稿生命周期修复候选独立浏览器验收", status: "completed", evidence: "a2", evidenceQuote: "对候选独立开浏览器验了跨标签恢复、冲突保护和配额失败保留旧副本，并确认回归中的发送失败恢复；全量通过" },
				{ ...sub, status: "completed", evidence: "a2", evidenceQuote: "对候选独立开浏览器验了跨标签恢复、冲突保护和配额失败保留旧副本，并确认回归中的发送失败恢复；全量通过" },
			]
			: [
				{ ...gate, title: "草稿生命周期修复候选独立浏览器验收", status: "completed", evidence: "a2", evidenceQuote: "对候选独立开浏览器验了跨标签恢复、冲突保护和配额失败保留旧副本，并确认回归中的发送失败恢复；全量通过" },
				{ ...sub, status: "pending", evidence: "a2", evidenceQuote: "没有切换正式生产版本。" },
			],
	}) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(2);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.tasks?.find((t: any) => t.id === sub.id)?.status).toBe("completed");
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});

test("request-targeted pending task explicitly kept unfinished in answer avoids false scope dispute", async () => {
	const title = "修复并发写入";
	const sub = { id: "task-hsub", title: "并发写入保护", status: "pending" };
	currentSessionName = title;
	useFixtureQuotes = false;
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "列出剩余工作。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "并发写入保护还没开始。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title, tasks: [], pendingTasks: [sub], taskOrder: [sub.id],
			recap: "○ " + title, revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "u2", type: "message", message: { role: "user", content: "请检查并修好并发写入保护，再输出审计报告。" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "独立审计报告已完成并交付；本轮没有修改源码，并发写入保护尚未开始。" } },
	];
	recapSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title, tasks: [
		{ title: "审计报告", status: "completed", evidence: "a2", evidenceQuote: "独立审计报告已完成并交付" },
	] }) }], stopReason: "end" });
	const f = boot();
	try {
		await f.handlers.session_start({}, f.ctx);
		await f.commands.recap("", f.ctx);
		expect(recapCalls).toBe(1);
		const saved = appendedData.findLast(row => row.customType === "session-recap-title:result")?.data as any;
		expect(saved?.coverageEndEntryId).toBe("a2");
		expect(saved?.pendingTasks).toEqual([sub]);
	} finally { await f.handlers.session_shutdown({}, f.ctx); }
});
