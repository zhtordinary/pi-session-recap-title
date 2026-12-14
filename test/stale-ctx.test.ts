/**
 * Behavioral test for session-recap-title stale-ctx fix.
 * Runs the real factory with mocked AI calls + a fake ctx that can go "stale"
 * (sessionManager throws the same error pi throws after reload).
 * Run: bun test test/stale-ctx.test.ts
 */
import { mock, test, expect, afterAll } from "bun:test";
import fs from "node:fs";
import { Buffer } from "node:buffer";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withEvidenceQuotes } from "./evidence-quote-fixture.mjs";

// captureAnchor needs a real session file for snapshotSessionFile (statSync).
const TEST_ROOT = fs.mkdtempSync(join(tmpdir(), "recap-stale-ctx-"));
const SESSION_FILE = join(TEST_ROOT, "fake-session.json");
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = TEST_ROOT;
fs.writeFileSync(SESSION_FILE, "");
afterAll(() => {
	if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
	fs.rmSync(TEST_ROOT, { recursive: true });
});

const STALE_ERR = new Error(
	"This extension ctx is stale after session replacement or reload. Do not use a captured pi or command ctx.",
);

// --- mocked @earendil-works/pi-ai/compat ------------------------------
let completeSimpleImpl: (prompt?: string) => Promise<unknown>;
let lastPrompt = "";
let lastRecapPrompt = "";
let lastRecapOptions: { cacheRetention?: string; sessionId?: string } = {};
mock.module("@earendil-works/pi-ai/compat", () => ({
	completeSimple: (_model: unknown, opts: { messages?: Array<{ content?: Array<{ text?: string }> }> }, options?: { cacheRetention?: string; sessionId?: string }) => {
		const prompt = opts?.messages?.[0]?.content?.[0]?.text ?? "";
		if (prompt.includes("<conversation-delta>")) {
			lastRecapPrompt = prompt;
			lastRecapOptions = options ?? {};
		} else {
			lastPrompt = prompt;
		}
		return completeSimpleImpl(prompt).then(response => prompt.includes("<conversation-delta>") ? withEvidenceQuotes(response, entries) : response);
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

const { default: factory, assignTaskIds, formatTaskFlow, parseRecapResult } = await import("../index.ts");

// --- fake building blocks ---------------------------------------------
const TEST_MODEL = { provider: "anthropic", id: "claude-sonnet-4-6", reasoning: true, contextWindow: 128000, maxTokens: 8192 };

let entries: Array<{
	id: string;
	type: string;
	timestamp?: string;
	customType?: string;
	data?: unknown;
	message?: { role: string; content: unknown };
}> = [
	{
		id: "e1",
		type: "message",
		timestamp: new Date().toISOString(),
		message: { role: "user", content: "请帮我修复一个扩展的 stale ctx bug" },
	},
	{
		id: "e2",
		type: "message",
		timestamp: new Date().toISOString(),
		message: {
			role: "assistant",
			content: [
				{
					type: "text",
					text:
						"Work has started: I am actively analyzing the timer cleanup logic of this extension and tracking captured contexts after async boundaries, while checking that existing features remain intact.",
				},
			],
		},
	},
];

function makeCtx(stale: { get: () => boolean }) {
	const sessionManager = {
		getSessionId: () => {
			if (stale.get()) throw STALE_ERR;
			return "session-1";
		},
		getSessionFile: () => {
			if (stale.get()) throw STALE_ERR;
			return SESSION_FILE;
		},
		getBranch: () => {
			if (stale.get()) throw STALE_ERR;
			return entries;
		},
	};
	return {
		hasUI: true,
		mode: "rpc",
		model: TEST_MODEL,
		sessionManager,
		modelRegistry: {
			find: (provider: string, id: string) => provider === TEST_MODEL.provider && id === TEST_MODEL.id ? TEST_MODEL : undefined,
			getApiKeyAndHeaders: async () => {
				if (stale.get()) throw STALE_ERR;
				return { ok: true, apiKey: "k", headers: {}, env: {} };
			},
		},
		ui: {
			notify: (m: string) => notifications.push(m),
			setWidget: () => {},
			setStatus: () => {},
			editor: (title: string, prefill: string, options?: { signal?: AbortSignal }) => editorImpl(title, prefill, options),
			confirm: (title: string, message: string) => confirmImpl(title, message),
		},
	};
}

const GOOD_TITLE = "修复会话回顾扩展 stale ctx 问题";
const goodRecap = (evidence: string) => JSON.stringify({ title: GOOD_TITLE, tasks: [{ title: "修复 stale ctx", status: "active", evidence }] });
const GOOD_RECAP = goodRecap("e2");

function createPi() {
	const handlers: Record<string, (event: unknown, ctx: unknown) => Promise<void>> = {};
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const appended: Array<{ customType: string; data: unknown }> = [];
	return {
		registerFlag: () => {},
		getFlag: () => "",
		on: (name: string, h: (event: unknown, ctx: unknown) => Promise<void>) => {
			handlers[name] = h;
		},
		appendEntry: (customType: string, data: unknown) => appended.push({ customType, data }),
		registerCommand: (name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) => {
			commands[name] = def.handler;
		},
		setSessionName: (n: string) => (sessionName = n),
		getSessionName: () => sessionName,
		handlers,
		commands,
		appended,
	};
}

let notifications: string[] = [];
let sessionName: string | undefined;
let editorResult: string | undefined;
let confirmImpl: (title: string, message: string) => Promise<boolean> = async () => false;
let editorImpl: (title: string, prefill: string, options?: { signal?: AbortSignal }) => Promise<string | undefined> = async (_title, prefill) => editorResult ?? prefill;
const errorLogs: string[] = [];

function boot(stale: { get: () => boolean }) {
	notifications = [];
	sessionName = undefined;
	editorResult = undefined;
	confirmImpl = async () => false;
	lastRecapPrompt = "";
	lastRecapOptions = {};
	editorImpl = async (_title, prefill) => editorResult ?? prefill;
	const pi = createPi();
	const ctx = makeCtx(stale);
	factory(pi);
	// simulate session_start (startup) so runtimeActive is set
	pi.handlers["session_start"]({ reason: "startup" }, ctx);
	return { pi, ctx };
}

// --- tests -------------------------------------------------------------

test("正常 /recap 生成回顾与标题（功能未破坏）", async () => {
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: GOOD_RECAP }],
		stopReason: "end",
		usage: { input_tokens: 10, output_tokens: 20 },
	});
	const stale = { get: () => false };
	const { pi } = boot(stale);
	await pi.commands["recap"]("", makeCtx(stale));
	expect(sessionName).toBe(GOOD_TITLE); // AI title applied
	expect(lastRecapPrompt).toContain("用户能凭标题在会话列表定位这条会话");
	expect(lastRecapPrompt).toContain("已有 title 仍能定位主目标时必须逐字保留");
	expect(lastRecapPrompt).toContain("用户提问可能包含错别字，如发现请直接纠正");
	expect(lastRecapOptions.cacheRetention).toBe("short");
	expect(lastRecapOptions.sessionId).toMatch(/^recap-[0-9a-f]{58}$/);
	const recapEntry = pi.appended.find((e) => e.customType === "session-recap-title:result");
	expect(recapEntry).toBeDefined();
	expect((recapEntry?.data as { recap?: string }).recap).toBe("○ 修复会话回顾扩展 stale ctx 问题\n└─ 1.修复 stale ctx ◐");
	expect((recapEntry?.data as { recap?: string }).recap).not.toContain("大背景");
	expect((recapEntry?.data as { recap?: string }).recap).not.toContain("下一步");
	expect(notifications.some((n) => n.includes("回顾已生成"))).toBe(true);
});

test("long CJK titles are capped at 24 title units", () => {
	const longTitle = "项目功能回顾：检查新建会话归属与拖放范围并验证跨设备同步状态";
	const result = parseRecapResult(JSON.stringify({
		title: longTitle,
		tasks: [{ title: "检查功能", status: "active" }],
	}));
	expect(result?.title).toBe(Array.from(longTitle).slice(0, 24).join(""));
});

test("mixed CJK titles count Latin words as one length unit", () => {
	const result = parseRecapResult(JSON.stringify({
		title: "Pi-Web Reader：检查会话归属与拖放范围并验证跨设备同步 status safely across devices",
		tasks: [{ title: "检查功能", status: "active" }],
	}));
	expect(result?.title).toBe("Pi-Web Reader：检查会话归属与拖放范围并验证跨设备同步 status safely");
});

test("space-separated titles are capped at 12 words", () => {
	const result = parseRecapResult(JSON.stringify({
		title: "Reader project: fix recap title length handling across all sessions and devices safely",
		tasks: [{ title: "检查功能", status: "active" }],
	}));
	expect(result?.title).toBe("Reader project fix recap title length handling across all sessions and devices");
});

test("Recap task glyphs align with rpiv-todo", () => {
	const result = parseRecapResult(JSON.stringify({
		title: "项目：统一状态符号",
		tasks: [
			{ title: "等待处理", status: "paused" },
			{ title: "执行中", status: "active" },
			{ title: "已完成", status: "completed" },
			{ title: "受阻", status: "blocked" },
		],
	}));
	expect(result?.recap).toBe("○ 项目：统一状态符号\n├─ 1.等待处理 ○\n├─ 2.执行中 ◐\n├─ 3.已完成 ✓\n└─ 4.受阻 ✗");

	const reparsed = parseRecapResult(JSON.stringify({ recap: result?.recap }));
	expect(reparsed?.tasks?.map(({ status }) => status)).toEqual(["paused", "active", "completed", "blocked"]);
});

test("next recap receives previous task flow and only new conversation delta", async () => {
	entries = [
		{ id: "u1", type: "message", timestamp: new Date().toISOString(), message: { role: "user", content: "初始任务" } },
		{ id: "a1", type: "message", timestamp: new Date().toISOString(), message: { role: "assistant", content: "已完成初始任务，继续保留任务流转。" } },
		{
			id: "r1",
			type: "custom",
			customType: "session-recap-title:result",
			data: {
				recap: "○ 项目功能：初始任务\n• 任务流转：\n└─ 1.初始任务",
				title: "项目功能：初始任务",
				tasks: [{ id: "task-1", title: "初始任务", status: "active" }],
				revision: 1,
				coverageEndEntryId: "a1",
			},
		},
		{ id: "u2", type: "message", timestamp: new Date().toISOString(), message: { role: "user", content: "新增任务证据" } },
		{ id: "a2", type: "message", timestamp: new Date().toISOString(), message: { role: "assistant", content: "新增任务已经开始，正在处理新增任务证据并验证当前实现，随后检查数据是否正确保存并确认后续任务流转没有遗漏。" } },
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title: "项目功能：初始任务", tasks: [
			{ title: "新增任务", status: "active", evidence: "a2" },
		] }) }],
		stopReason: "end",
		usage: { input_tokens: 10, output_tokens: 20 },
	});
	const stale = { get: () => false };
	const { pi } = boot(stale);
	await pi.commands["recap"]("", makeCtx(stale));
	expect(lastRecapPrompt).toContain("<previous-recap>");
	expect(lastRecapPrompt).toContain("初始任务");
	const delta = lastRecapPrompt.split("<conversation-delta>\n")[1]?.split("\n</conversation-delta>")[0];
	expect(delta).toContain("新增任务证据");
	expect(delta).not.toContain("已完成初始任务");
	expect(lastRecapPrompt).toContain("已完成初始任务");
	const recapEntry = pi.appended.find((entry) => entry.customType === "session-recap-title:result");
	expect((recapEntry?.data as { revision?: number }).revision).toBe(2);
	expect((recapEntry?.data as { recap?: string }).recap).toContain("├─ 1.初始任务");
	expect((recapEntry?.data as { recap?: string }).recap).toContain("└─ 2.新增任务");
	expect((recapEntry?.data as { coverageEndEntryId?: string }).coverageEndEntryId).toBe("a2");
});

test("/retitle command is no longer registered", async () => {
	entries = [];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	expect(pi.commands["retitle"]).toBeUndefined();
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("/recap-view appends a revision without moving coverage", async () => {
	const covered = { id: "e2", type: "message", timestamp: new Date().toISOString(), message: { role: "assistant", content: "已完成第一阶段" } };
	entries = [
		{ id: "e1", type: "message", timestamp: new Date().toISOString(), message: { role: "user", content: "第一阶段" } },
		covered,
		{
			id: "r1",
			type: "custom",
			customType: "session-recap-title:result",
			data: {
				recap: "○ Reader 项目：全局 Recap",
				title: "Reader 项目：全局 Recap",
				revision: 1,
				coverageEndEntryId: "e2",
				stateKey: "state-1",
			},
		},
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	editorResult = "○ Reader 项目：编辑任务流转\n• 任务流转：\n└─ 1.补充编辑节点";
	expect(pi.commands["recap-edit"]).toBeUndefined();
	await pi.commands["recap-view"]("", makeCtx(stale));
	const resultEntries = pi.appended.filter((entry) => entry.customType === "session-recap-title:result");
	expect(resultEntries).toHaveLength(1);
	const data = resultEntries[0].data as { revision?: number; coverageEndEntryId?: string; recap?: string };
	expect(data.revision).toBe(2);
	expect(data.coverageEndEntryId).toBe("e2");
	expect(data.recap).toContain("补充编辑节点");
});

test("/recap-view preserves same-title task IDs when only the heading changes", async () => {
	const tasks = [
		{ id: "stable-a", title: "同名任务", status: "active" },
		{ id: "stable-b", title: "同名任务", status: "completed" },
	];
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "处理同名任务" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "任务已经处理并核对。" } },
		{
			id: "r1", type: "custom", customType: "session-recap-title:result",
			data: {
				title: "原会话回顾", tasks, revision: 1, coverageEndEntryId: "e2",
				recap: "○ 原会话回顾\n├─ 1.同名任务 ◐\n└─ 2.同名任务 ✓",
			},
		},
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	editorImpl = async (_title, prefill) => prefill.replace("○ 原会话回顾", "○ 更新会话回顾");
	await pi.commands["recap-view"]("", makeCtx(stale));
	const saved = pi.appended.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data;
	expect(saved).toMatchObject({ title: "更新会话回顾", tasks });
});

type SavedTask = { id: string; title: string; status: "active" | "completed" | "paused" | "blocked" | "pending" };

async function saveEditedTaskFlow(tasks: SavedTask[], editedTasks: SavedTask[]) {
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "处理任务" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "已经核对任务状态。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title: "会话任务回顾", tasks, recap: formatTaskFlow("会话任务回顾", tasks), revision: 1, coverageEndEntryId: "e2",
		} },
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	const normalized = assignTaskIds(tasks, [], true);
	const used = new Set<number>();
	const edited = editedTasks.map((task) => {
		let index = tasks.findIndex((old, i) => !used.has(i) && old.id === task.id && old.status === task.status);
		if (index < 0) index = tasks.findIndex((old, i) => !used.has(i) && old.id === task.id);
		if (index < 0) return { ...task, id: undefined };
		used.add(index);
		return { ...task, id: normalized[index].id };
	});
	editorResult = taggedFlow("更新任务回顾", edited);
	await pi.commands["recap-view"]("", makeCtx(stale));
	const saved = pi.appended.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data as { tasks?: SavedTask[] };
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
	return saved?.tasks;
}

test("/recap-view retains pending task identity when editing it to active", async () => {
	const ordinary = { id: "done", title: "独立复核", status: "completed" };
	const pending = { id: "task-5310349597844962", title: "修复真实调用链", status: "pending" };
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复真实调用链。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "独立复核完成，真实调用链尚未修好。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title: "真实调用链修复", recap: "○ 真实调用链修复\n└─ 1.独立复核 ✓", tasks: [ordinary], pendingTasks: [pending], taskOrder: [pending.id, ordinary.id], revision: 1, coverageEndEntryId: "a1",
		} },
	];
	const stale = { get: () => false };
	const { pi, ctx } = boot(stale);
	let prefill = "";
	editorImpl = async (_title, text) => { prefill = text; return text.replace("修复真实调用链 ⋯", "修复真实调用链 ◐"); };
	await pi.commands["recap-view"]("", ctx);
	const saved = pi.appended.filter(entry => entry.customType === "session-recap-title:result").at(-1)?.data as any;
	expect(prefill).toContain(`修复真实调用链 ⋯ ${identityMarker(pending.id)}`);
	expect(saved.tasks).toEqual([{ ...pending, status: "active" }, ordinary]);
	expect(saved.pendingTasks).toBeUndefined();
	expect(saved.coverageEndEntryId).toBe("a1");
	await pi.handlers.session_shutdown({}, ctx);
});

test.each([false, true])("manual edit preserves only unchanged outstanding identities (changed=%s)", async (changed) => {
	const task = { id: "stable-main", title: "修复真实调用链", status: "completed" };
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复真实调用链。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "此前报告称修复完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title: "真实调用链修复", recap: "○ 真实调用链修复\n└─ 1.修复真实调用链 ✓", tasks: [task], revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "attempt", type: "custom", customType: "session-recap-title:attempt", data: { stateKey: "old", attempts: 2, disputedTaskIds: [task.id] } },
	];
	const stale = { get: () => false };
	const { pi, ctx } = boot(stale);
	let prefill = "";
	editorImpl = async (_title, text) => { prefill = text; return changed ? text.replace("修复真实调用链 ✓", "修复真实调用链 ⋯") : text.replace("○ 真实调用链修复", "○ 调整后的调用链修复"); };
	await pi.commands["recap-view"]("", ctx);
	const saved = pi.appended.filter(entry => entry.customType === "session-recap-title:result").at(-1)?.data as any;
	expect(prefill).toContain(`修复真实调用链 ✓ ⚠ 待核实 ${identityMarker(task.id)}`);
	expect(saved.recap).not.toContain("⚠ 待核实");
	if (changed) {
		expect(saved.pendingTasks).toEqual([{ ...task, status: "pending" }]);
		expect(saved.unresolvedTaskIds).toEqual([]);
	} else expect(saved.unresolvedTaskIds).toEqual([task.id]);
	expect(saved.coverageEndEntryId).toBe("a1");
	await pi.handlers.session_shutdown({}, ctx);
});

test("viewing an unresolved recap without edits does not write or call the model", async () => {
	const task = { id: "stable-main", title: "修复真实调用链", status: "completed" };
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复真实调用链。" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "此前报告称修复完成。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title: "真实调用链修复", recap: "○ 真实调用链修复\n└─ 1.修复真实调用链 ✓", tasks: [task], revision: 1, coverageEndEntryId: "a1",
		} },
		{ id: "attempt", type: "custom", customType: "session-recap-title:attempt", data: { stateKey: "old", attempts: 2, disputedTaskIds: [task.id] } },
	];
	const stale = { get: () => false };
	const { pi, ctx } = boot(stale);
	let prefill = "", calls = 0;
	completeSimpleImpl = async () => { calls++; throw new Error("unexpected model call"); };
	editorImpl = async (_title, text) => { prefill = text; return text; };
	await pi.commands["recap-view"]("", ctx);
	expect(prefill).toContain(`修复真实调用链 ✓ ⚠ 待核实 ${identityMarker(task.id)}`);
	expect(pi.appended.filter(entry => entry.customType === "session-recap-title:result")).toHaveLength(0);
	expect(calls).toBe(0);
	await pi.handlers.session_shutdown({}, ctx);
});

test("/recap-view keeps literal status suffixes while another field changes", async () => {
	const tasks: SavedTask[] = [
		{ id: "stable-a", title: "修复登录（进行中）", status: "completed" },
		{ id: "stable-b", title: "检查服务（已完成）", status: "active" },
		{ id: "stable-c", title: "恢复任务（阻塞）", status: "paused" },
	];
	expect(await saveEditedTaskFlow(tasks, tasks)).toEqual(tasks);
});

test("/recap-view retains IDs when renaming either repeated title", async () => {
	for (const secondStatus of ["active", "completed"] as const) {
		const tasks: SavedTask[] = [
			{ id: "stable-a", title: "同名任务", status: "active" },
			{ id: "stable-b", title: "同名任务", status: secondStatus },
		];
		for (const index of [0, 1]) {
			const edited = tasks.map((task, i) => i === index ? { ...task, title: "同名任务已修改" } : task);
			expect(await saveEditedTaskFlow(tasks, edited)).toEqual(edited);
		}
	}
});

test("/recap-view preserves repeated identities across insertion and rename", async () => {
	for (const secondStatus of ["active", "completed"] as const) {
		const tasks: SavedTask[] = [
			{ id: "stable-a", title: "同名任务", status: "active" },
			{ id: "stable-b", title: "同名任务", status: secondStatus },
		];
		const added: SavedTask = { id: "ignored", title: "新增任务", status: "paused" };
		const renamed = { ...tasks[0], title: "同名任务已修改" };
		for (const edited of [
			[added, tasks[0], tasks[1]],
			[added, renamed, tasks[1]],
			[renamed, added, tasks[1]],
		]) {
			const saved = await saveEditedTaskFlow(tasks, edited);
			expect(saved).toEqual(edited.map((task) => task === added
				? { ...task, id: expect.stringMatching(/^task-h[0-9a-f]{16}$/) }
				: task));
		}
	}
});

test("/recap-view aligns repeated titles through every single rename and insertion position", async () => {
	for (const count of [2, 3, 4]) {
		const tasks: SavedTask[] = Array.from({ length: count }, (_, index) => ({
			id: `stable-${index}`, title: "同名任务", status: "active" as const,
		}));
		for (let rename = 0; rename < count; rename++) {
			for (let insert = 0; insert <= count; insert++) {
				const added: SavedTask = { id: "ignored", title: "新增任务", status: "paused" };
				const edited = tasks.map((task, index) => index === rename ? { ...task, title: "同名任务已修改" } : task);
				edited.splice(insert, 0, added);
				expect(await saveEditedTaskFlow(tasks, edited)).toEqual(edited.map((task) => task === added
					? { ...task, id: expect.stringMatching(/^task-h[0-9a-f]{16}$/) }
					: task));
			}
		}
	}
});

test("/recap-view aligns repeated and unique tasks across reorder and status edits", async () => {
	const tasks: SavedTask[] = [
		{ id: "stable-a", title: "同名任务", status: "active" },
		{ id: "stable-b", title: "同名任务", status: "active" },
		{ id: "stable-c", title: "独立任务", status: "blocked" },
	];
	const edited: SavedTask[] = [
		tasks[2],
		{ ...tasks[0], status: "completed" },
		{ ...tasks[1], title: "同名任务已修改" },
	];
	expect(await saveEditedTaskFlow(tasks, edited)).toEqual(edited);
});

test("/recap-view preserves legacy numeric IDs while resolving a repeated title", async () => {
	const tasks: SavedTask[] = [
		{ id: "task-5310349597844962", title: "同名任务", status: "active" },
		{ id: "stable-b", title: "同名任务", status: "completed" },
	];
	const edited = [{ ...tasks[0], title: "同名任务已修改" }, tasks[1]];
	expect(await saveEditedTaskFlow(tasks, edited)).toEqual(edited);
});

test("/recap-view preserves the matching repeated task after a deletion", async () => {
	const tasks: SavedTask[] = [
		{ id: "stable-a", title: "同名任务", status: "active" },
		{ id: "stable-b", title: "同名任务", status: "completed" },
	];
	expect(await saveEditedTaskFlow(tasks, [tasks[1]])).toEqual([tasks[1]]);
});

test("/recap-view keeps normalized IDs unique when old tasks contain a duplicate ID", async () => {
	const tasks: SavedTask[] = [
		{ id: "stable-a", title: "同名任务", status: "active" },
		{ id: "stable-a", title: "同名任务", status: "completed" },
	];
	const saved = await saveEditedTaskFlow(tasks, tasks);
	expect(saved).toEqual([
		tasks[0],
		{ ...tasks[1], id: expect.stringMatching(/^task-h[0-9a-f]{16}$/) },
	]);
});

test("/recap-view handles literal suffixes with repeated identities, insertion and rename", async () => {
	const tasks: SavedTask[] = [
		{ id: "stable-a", title: "同名任务（进行中）", status: "active" },
		{ id: "stable-b", title: "同名任务（进行中）", status: "completed" },
	];
	const edited: SavedTask[] = [
		{ id: "ignored", title: "新增任务", status: "paused" },
		{ ...tasks[0], title: "同名任务（进行中）已修改" },
		tasks[1],
	];
	expect(await saveEditedTaskFlow(tasks, edited)).toEqual([
		{ ...edited[0], id: expect.stringMatching(/^task-h[0-9a-f]{16}$/) },
		edited[1], edited[2],
	]);
});

test("/recap-view reload retains IDs after a combined edit", async () => {
	const original: SavedTask[] = [
		{ id: "task-5310349597844962", title: "同名任务（进行中）", status: "active" },
		{ id: "stable-b", title: "同名任务（进行中）", status: "completed" },
	];
	const first = await saveEditedTaskFlow(original, [
		{ id: "ignored", title: "新增任务", status: "paused" },
		{ ...original[0], title: "同名任务（进行中）已修改" }, original[1],
	]);
	expect(first).toHaveLength(3);
	const reloaded = first as SavedTask[];
	const next = reloaded.map((task, index) => index === 2 ? { ...task, status: "blocked" as const } : task);
	expect(await saveEditedTaskFlow(reloaded, next)).toEqual(next);
});

test("/recap-view preserves legacy IDs and literal suffixes after an empty coverage marker", async () => {
	const tasks: SavedTask[] = [
		{ id: "task-5310349597844962", title: "同名任务（进行中）", status: "active" },
		{ id: "stable-b", title: "同名任务（进行中）", status: "completed" },
	];
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "处理任务" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "已核对任务。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title: "会话任务回顾", tasks, recap: formatTaskFlow("会话任务回顾", tasks), revision: 1, coverageEndEntryId: "e1",
		} },
		{ id: "r2", type: "custom", customType: "session-recap-title:result", data: {
			title: "会话任务回顾", tasks, recap: "", revision: 2, parentRevision: 1, coverageEndEntryId: "e2",
		} },
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	const edited = [{ ...tasks[0], title: "同名任务（进行中）已修改" }, tasks[1]];
	editorResult = taggedFlow("更新任务回顾", edited);
	await pi.commands["recap-view"]("", makeCtx(stale));
	const saved = pi.appended.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data;
	expect(saved).toMatchObject({ tasks: edited, revision: 3, parentRevision: 2, coverageEndEntryId: "e2" });
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("manual /recap editing preserves literal suffixes and repeated task IDs", async () => {
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "处理同名任务" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "第一个同名任务正在处理，第二个同名任务已经完成；已核对保存的状态和身份。" } },
	];
	const tasks: SavedTask[] = [
		{ id: "stable-a", title: "同名任务（进行中）", status: "active" },
		{ id: "stable-b", title: "同名任务（进行中）", status: "completed" },
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: JSON.stringify({ title: "会话任务回顾", tasks: tasks.map(({ title, status }) => ({ title, status, evidence: "e2" })) }) }], stopReason: "end",
	});
	const stale = { get: () => false };
	const { pi } = boot(stale);
	editorImpl = async () => {
		const saved = (pi.appended.find((entry) => entry.customType === "session-recap-title:result")?.data as { tasks: SavedTask[] }).tasks;
		expect(new Set(saved.map(task => task.id)).size).toBe(2);
		return taggedFlow("更新任务回顾", [
			{ title: "新增任务", status: "paused" },
			{ ...saved[0], title: "同名任务（进行中）已修改" }, saved[1],
		]);
	};
	await pi.commands["recap"]("", makeCtx(stale));
	const results = pi.appended.filter((entry) => entry.customType === "session-recap-title:result");
	expect(results).toHaveLength(2);
	const saved = (results[0].data as { tasks: SavedTask[] }).tasks;
	expect((results[1].data as { tasks?: SavedTask[] }).tasks).toEqual([
		{ id: expect.stringMatching(/^task-h[0-9a-f]{16}$/), title: "新增任务", status: "paused" },
		{ ...saved[0], title: "同名任务（进行中）已修改" }, saved[1],
	]);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("/recap-view reserves existing IDs when inserting a task before them", async () => {
	const tasks = [
		{ id: "stable-a", title: "任务 A", status: "active" },
		{ id: "stable-b", title: "任务 B", status: "completed" },
	];
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "处理两个任务" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "两个任务的状态已经核对。" } },
		{
			id: "r1", type: "custom", customType: "session-recap-title:result",
			data: {
				title: "会话任务回顾", tasks, revision: 1, coverageEndEntryId: "e2",
				recap: "○ 会话任务回顾\n├─ 1.任务 A ◐\n└─ 2.任务 B ✓",
			},
		},
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	editorResult = `○ 会话任务回顾\n├─ 1.新增任务 C ◐\n├─ 2.任务 A ◐ ${identityMarker("stable-a")}\n└─ 3.任务 B ✓ ${identityMarker("stable-b")}`;
	await pi.commands["recap-view"]("", makeCtx(stale));
	const saved = pi.appended.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data;
	expect(saved).toMatchObject({ tasks: [
		{ id: expect.stringMatching(/^task-h[0-9a-f]{16}$/), title: "新增任务 C", status: "active" },
		tasks[0], tasks[1],
	] });
});

test("/recap-view honors explicit task deletion", async () => {
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "第一阶段" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "已完成第一阶段并确认结果正常。" } },
		{
			id: "r1",
			type: "custom",
			customType: "session-recap-title:result",
			data: {
				recap: "○ Reader 项目：全局 Recap\n• 任务流转：\n├─ 1.旧任务 ◐\n└─ 2.过时任务 ◐",
				title: "Reader 项目：全局 Recap",
				tasks: [
					{ id: "task-1", title: "旧任务", status: "active" },
					{ id: "task-2", title: "过时任务", status: "active" },
				],
				revision: 1,
				coverageEndEntryId: "e2",
				stateKey: "state-1",
			},
		},
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	editorImpl = async (_title, prefill) => prefill.split("\n").slice(0, 2).join("\n")
		.replace("○ Reader 项目：全局 Recap", "○ Reader 项目：编辑任务流转")
		.replace("├─ 1.旧任务", "└─ 1.保留任务");
	await pi.commands["recap-view"]("", makeCtx(stale));
	const resultEntries = pi.appended.filter((entry) => entry.customType === "session-recap-title:result");
	expect(resultEntries).toHaveLength(1);
	const data = resultEntries[0].data as { tasks?: Array<{ title?: string }> };
	expect(data.tasks?.map((task) => task.title)).toEqual(["保留任务"]);
});

test("invalid recap editor result reports that it was not saved", async () => {
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "第一阶段" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "已完成第一阶段并确认结果正常。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: { recap: "○ 项目：第一阶段\\n• 任务流转：\\n└─ 1.任务 ◐", title: "项目：第一阶段", tasks: [{ id: "task-1", title: "任务", status: "active" }], coverageEndEntryId: "e2" } },
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	editorResult = "not a recap";
	await pi.commands["recap-view"]("", makeCtx(stale));
	expect(pi.appended.some((entry) => entry.customType === "session-recap-title:result")).toBe(false);
	expect(notifications.some((message) => message.includes("格式无效，未保存"))).toBe(true);
});

test("stale recap editor result is not appended after new input", async () => {
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "第一阶段" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "已完成第一阶段并确认结果正常。" } },
		{
			id: "r1",
			type: "custom",
			customType: "session-recap-title:result",
			data: {
				recap: "○ Reader 项目：全局 Recap\n• 任务流转：\n└─ 1.旧任务 ◐",
				title: "Reader 项目：全局 Recap",
				tasks: [{ id: "task-1", title: "旧任务", status: "active" }],
				revision: 1,
				coverageEndEntryId: "e2",
			},
		},
	];
	const stale = { get: () => false };
	const { pi, ctx } = boot(stale);
	const editorOpened = new Promise<void>((resolve) => {
		editorImpl = async (_title, _prefill, options) => {
			resolve();
			return await new Promise<string | undefined>((finish) => {
				options?.signal?.addEventListener("abort", () => finish(undefined), { once: true });
			});
		};
	});
	const editing = pi.commands["recap-view"]("", ctx);
	await editorOpened;
	entries.push({ id: "u2", type: "message", message: { role: "user", content: "新问题" } });
	await pi.handlers["input"]({}, ctx);
	await editing;
	expect(pi.appended.some((entry) => entry.customType === "session-recap-title:result")).toBe(false);
});

test("手动 Recap 可在没有新有效问题时给未命名会话起标题", async () => {
	entries = [
		{
			id: "u1",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "user", content: [{ type: "text", text: "继续" }] },
		},
		{
			id: "a1",
			type: "message",
			timestamp: new Date().toISOString(),
			// Meaningful activity (>=30 chars) so captureAnchor succeeds — the
			// gate under test is the effective-question count, not activity.
			message: { role: "assistant", content: "已经继续处理这个任务并检查了相关代码，正在定位问题；修复、测试与最终验收尚未完成。" },
		},
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: goodRecap("a1") }],
		stopReason: "end",
		usage: { input_tokens: 10, output_tokens: 20 },
	});
	const stale = { get: () => false };
	const { pi } = boot(stale);
	await pi.commands["recap"]("", makeCtx(stale));
	expect(sessionName).toBe(GOOD_TITLE);
	expect(notifications.some((n) => n.includes(`回顾已生成：${GOOD_TITLE}`))).toBe(true);
	const recapEntry = pi.appended.find((e) => e.customType === "session-recap-title:result");
	expect(recapEntry).toBeDefined();
	expect(((recapEntry as { data: { title?: string } }).data?.title ?? "")).toBe(GOOD_TITLE);
});

test("生成期间 ctx 变 stale：/recap 静默返回，不抛异常、不记失败、不重试", async () => {
	const flag = { v: false };
	const stale = { get: () => flag.v };
	completeSimpleImpl = async () => {
		flag.v = true; // session replaced while the model call is in flight
		throw STALE_ERR;
	};
	errorLogs.length = 0;
	const origError = console.error;
	console.error = (...a) => errorLogs.push(a.join(" "));
	const { pi } = boot(stale);
	// drop the factory's own "loaded" log captured by the patch
	errorLogs.length = 0;
	await expect(pi.commands["recap"]("", makeCtx(stale))).resolves.toBeUndefined();
	console.error = origError;
	// no failure/attempt entry, no error log, no re-scheduled retry
	expect(pi.appended.filter((e) => e.customType === "session-recap-title:attempt")).toHaveLength(0);
	expect(errorLogs).toHaveLength(0);
});

test("手动模型失败不消耗自动重试预算但仍提示", async () => {
	const stale = { get: () => false };
	completeSimpleImpl = async () => {
		throw new Error("Endpoint is unavailable.");
	};
	errorLogs.length = 0;
	const origError = console.error;
	console.error = (...a) => errorLogs.push(a.join(" "));
	const { pi } = boot(stale);
	await pi.commands["recap"]("", makeCtx(stale));
	console.error = origError;
	expect(errorLogs.some((l) => l.includes("failed: Endpoint is unavailable"))).toBe(true);
	expect(pi.appended.some((e) => e.customType === "session-recap-title:attempt")).toBe(false);
});

test("手动 /recap 无可回顾内容时提示准确文案", async () => {
	entries = [];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: GOOD_RECAP }],
		stopReason: "end",
		usage: { input_tokens: 10, output_tokens: 20 },
	});
	const stale = { get: () => false };
	const { pi } = boot(stale);
	await pi.commands["recap"]("", makeCtx(stale));
	expect(notifications.some((n) => n.includes("还没有可回顾的内容"))).toBe(true);
	expect(notifications.some((n) => n.includes("内容已变化"))).toBe(false);
});

test("手动 /recap 失败：不承诺也不调度自动重试", async () => {
	entries = [
		{
			id: "u1",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "user", content: [{ type: "text", text: "修复右键菜单" }] },
		},
		{
			id: "a1",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "assistant", content: "好的，我先查看相关代码并定位问题，然后修改并验证结果，确保一切正常后再提交。" },
		},
	];
	completeSimpleImpl = async () => {
		throw new Error("Endpoint is unavailable.");
	};
	const stale = { get: () => false };
	const { pi } = boot(stale);
	await pi.commands["recap"]("", makeCtx(stale));
	expect(notifications.some((n) => n.includes("回顾生成失败"))).toBe(true);
	expect(notifications.some((n) => n.includes("自动重试"))).toBe(false);
});

test("首次标题请求期间 ctx 变 stale：下一个 settled 回合重试", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "修复右键菜单" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "已完成首轮修复，并确认结果正常。" } },
	];
	const flag = { v: false };
	const stale = { get: () => flag.v };
	completeSimpleImpl = async () => {
		flag.v = true; // ctx 在标题调用期间变 stale
		return { content: [{ type: "text", text: GOOD_TITLE }], stopReason: "end", usage: { input_tokens: 5, output_tokens: 8 } };
	};
	const { pi } = boot(stale);
	// 首轮回答已完成，但标题调用返回时 ctx 已死，静默放弃且不计失败。
	await pi.handlers["agent_settled"]({ type: "agent_settled" }, makeCtx(stale));
	await new Promise((r) => setTimeout(r, 100));
	expect(sessionName).toBeUndefined();
	// 恢复后下一个 settled 回合必须复用首轮问答重试。
	const live = { get: () => false };
	await pi.handlers["agent_settled"]({ type: "agent_settled" }, makeCtx(live));
	await new Promise((r) => setTimeout(r, 100));
	expect(sessionName).toBe(GOOD_TITLE);
	expect(lastPrompt).toContain("修复右键菜单");
	expect(lastPrompt).toContain("已完成首轮修复");
});


test("多个有效问题仍能生成自动 recap", async () => {
	entries = [
		{
			id: "u1",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "user", content: "请分析第一个具体任务并给出可执行方案" },
		},
		{
			id: "a1",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "assistant", content: "我已经完成第一个任务的分析，并整理了足够的执行证据和后续处理信息。" },
		},
		{
			id: "u2",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "user", content: "请继续分析第二个具体任务的影响范围" },
		},
		{
			id: "a2",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "assistant", content: "第二个任务已经完成影响范围分析，并确认了需要保留的兼容边界和验证步骤。" },
		},
		{
			id: "u3",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "user", content: "请验证第三个具体任务并汇总结果" },
		},
		{
			id: "a3",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "assistant", content: "第三个任务已经完成验证，当前正在整理最终回顾和汇总结果，尚未完成后续核对。" },
		},
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: goodRecap("a3") }],
		stopReason: "end",
		usage: { input_tokens: 10, output_tokens: 20 },
	});
	const stale = { get: () => false };
	const { pi } = boot(stale);
	pi.appended.length = 0;
	await pi.handlers["agent_settled"]({ type: "agent_settled" }, makeCtx(stale));
	await new Promise((r) => setTimeout(r, 300));
	expect(pi.appended.some((e) => e.customType === "session-recap-title:result")).toBe(true);
	expect(notifications.some((n) => n.includes("回顾已生成"))).toBe(true);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});


test("一个有效问题即使最终回答很短也触发自动 recap", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "短问题一" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "好" } },
	];
	completeSimpleImpl = async (prompt = "") => ({
		content: [{ type: "text", text: prompt.includes("<conversation-delta>") ? '{"title":"","tasks":[]}' : GOOD_TITLE }],
		stopReason: "end",
	});
	const stale = { get: () => false };
	const { pi } = boot(stale);
	pi.appended.length = 0;
	await pi.handlers["agent_settled"]({ type: "agent_settled" }, makeCtx(stale));
	await new Promise((r) => setTimeout(r, 300));
	expect(pi.appended.some((e) => e.customType === "session-recap-title:result")).toBe(true);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("没有可确认任务时自动 recap 静默标记覆盖点", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "你好" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "你好！有什么我可以帮你的？随时告诉我你想处理的任务。" } },
	];
	completeSimpleImpl = async (prompt = "") => prompt.includes("<conversation-delta>")
		? {
			content: [{ type: "text", text: JSON.stringify({ title: "", tasks: [] }) }],
			stopReason: "end",
			usage: { input_tokens: 10, output_tokens: 5 },
		}
		: {
			content: [{ type: "text", text: GOOD_TITLE }],
			stopReason: "end",
			usage: { input_tokens: 5, output_tokens: 8 },
		};
	const stale = { get: () => false };
	const { pi } = boot(stale);
	pi.appended.length = 0;
	await pi.handlers["agent_settled"]({ type: "agent_settled" }, makeCtx(stale));
	await new Promise((r) => setTimeout(r, 300));

	const marker = pi.appended.find((entry) => entry.customType === "session-recap-title:result");
	expect(marker).toBeDefined();
	expect((marker?.data as { recap?: string }).recap).toBe("");
	expect((marker?.data as { tasks?: unknown[] }).tasks).toEqual([]);
	expect(pi.appended.some((entry) => entry.customType === "session-recap-title:attempt")).toBe(false);
	expect(notifications.some((message) => message.includes("回顾生成失败"))).toBe(false);
	expect(notifications.some((message) => message.includes("回顾已生成"))).toBe(false);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("一个有效问题立即创建自动 recap anchor", async () => {
	entries = [
		{
			id: "u1",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "user", content: "请解释一下这个具体任务的当前状态" },
		},
		{
			id: "a1",
			type: "message",
			timestamp: new Date().toISOString(),
			message: { role: "assistant", content: "当前任务已经完成初步检查，正在继续验证具体内容，后续还需要核对最终结果。" },
		},
	];
	completeSimpleImpl = async () => ({
		content: [{ type: "text", text: goodRecap("a1") }],
		stopReason: "end",
		usage: { input_tokens: 10, output_tokens: 20 },
	});
	const stale = { get: () => false };
	const { pi } = boot(stale);
	pi.appended.length = 0;
	await pi.handlers["agent_settled"]({ type: "agent_settled" }, makeCtx(stale));
	await new Promise((r) => setTimeout(r, 100));
	expect(pi.appended.some((e) => e.customType === "session-recap-title:result")).toBe(true);
	expect(pi.appended.some((e) => e.customType === "session-recap-title:anchor")).toBe(true);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("有效问题触发时不因首个标题请求占用锁而丢失", async () => {
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "首个问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "首轮回答已经完成，并有足够的具体结果可供标题使用。" } },
	];
	let calls = 0;
	let releaseTitle!: (value: unknown) => void;
	completeSimpleImpl = async () => {
		calls++;
		if (calls === 1) {
			return await new Promise((resolve) => {
				releaseTitle = resolve;
			});
		}
		return {
			content: [{ type: "text", text: goodRecap("a3") }],
			stopReason: "end",
			usage: { input_tokens: 10, output_tokens: 20 },
		};
	};
	const stale = { get: () => false };
	const { pi } = boot(stale);
	await pi.handlers["agent_settled"]({ type: "agent_settled" }, makeCtx(stale));
	await new Promise((r) => setTimeout(r, 0));
	expect(calls).toBe(1);
	entries = [
		{ id: "u1", type: "message", message: { role: "user", content: "第一个有效问题" } },
		{ id: "a1", type: "message", message: { role: "assistant", content: "第一个问题已经完成分析，并有足够的具体结果可以继续处理。" } },
		{ id: "u2", type: "message", message: { role: "user", content: "第二个有效问题" } },
		{ id: "a2", type: "message", message: { role: "assistant", content: "第二个问题已经完成分析，并确认了相关影响范围和处理边界。" } },
		{ id: "u3", type: "message", message: { role: "user", content: "第三个有效问题" } },
		{ id: "a3", type: "message", message: { role: "assistant", content: "第三个问题已经完成验证，当前正在整理最终回顾和汇总结果，后续还需要核对。" } },
	];
	await pi.handlers["agent_settled"]({ type: "agent_settled" }, makeCtx(stale));
	expect(pi.appended.some((e) => e.customType === "session-recap-title:anchor")).toBe(true);
	expect(pi.appended.some((e) => e.customType === "session-recap-title:result")).toBe(false);
	releaseTitle({
		content: [{ type: "text", text: GOOD_TITLE }],
		stopReason: "end",
		usage: { input_tokens: 10, output_tokens: 20 },
	});
	await new Promise((r) => setTimeout(r, 300));
	expect(pi.appended.some((e) => e.customType === "session-recap-title:result")).toBe(true);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

function identityMarker(id: string): string {
	return `⟦id:${Buffer.from(id).toString("base64url")}⟧`;
}

function taggedFlow(title: string, tasks: Array<Omit<SavedTask, "id"> & { id?: string }>): string {
	return formatTaskFlow(title, tasks).split("\n").map((line, index) => {
		const id = tasks[index - 1]?.id;
		return id ? `${line} ${identityMarker(id)}` : line;
	}).join("\n");
}

const identityTasks: SavedTask[] = [
	{ id: "a", title: "A", status: "active" },
	{ id: "b", title: "A", status: "completed" },
	{ id: "c", title: "B", status: "paused" },
	{ id: "d", title: "B", status: "blocked" },
];

function identityBaseline() {
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "处理任务" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "已核对所有任务并完成对应状态的检查、记录和后续结果确认，准备进入下一阶段。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: {
			title: "任务流转回顾", tasks: identityTasks, recap: formatTaskFlow("任务流转回顾", identityTasks), revision: 1, coverageEndEntryId: "e2",
		} },
	];
}

test.each(["recap-view", "recap"])("/%s preserves marked IDs through reorder, deletion, reload and subsequent model update", async (command: string) => {
	identityBaseline();
	const stale = { get: () => false };
	const { pi } = boot(stale);
	let calls = 0;
	completeSimpleImpl = async () => { calls++; throw new Error("covered history must not start generation"); };
	let editorPrefill = "";
	editorImpl = async (_title, prefill) => {
		editorPrefill = prefill;
		return taggedFlow("任务流转回顾", [identityTasks[2], identityTasks[0]]);
	};
	await pi.commands[command]("", makeCtx(stale));
	expect(calls).toBe(0);
	for (const task of identityTasks) expect(editorPrefill).toContain(identityMarker(task.id));
	const results = pi.appended.filter((entry) => entry.customType === "session-recap-title:result");
	const saved = results.at(-1)?.data as { tasks: SavedTask[]; recap: string };
	expect(saved.tasks).toEqual([identityTasks[2], identityTasks[0]]);
	entries.push({ id: "r2", type: "custom", customType: "session-recap-title:result", data: saved });
	entries.push({ id: "e3", type: "message", message: { role: "user", content: "完成 A" } });
	entries.push({ id: "e4", type: "message", message: { role: "assistant", content: "已经完成 A 并检查了相关结果和最终状态，确认所有具体验证步骤均已通过。" } });
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
	const next = boot(stale);
	completeSimpleImpl = async () => ({ content: [{ type: "text", text: JSON.stringify({ title: "任务流转回顾", tasks: [{ id: "a", title: "A 已完成", status: "completed", evidence: "e4" }] }) }], stopReason: "end" });
	await next.pi.commands.recap("", makeCtx(stale));
	const updated = next.pi.appended.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data as { tasks: SavedTask[] };
	expect(updated.tasks).toEqual([identityTasks[2], { id: "a", title: "A 已完成", status: "completed" }]);
	await next.pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("every nonempty reorder and deletion retains the selected marked identities", async () => {
	const visit = async (remaining: SavedTask[], selected: SavedTask[]): Promise<void> => {
		if (selected.length) expect(await saveEditedTaskFlow(identityTasks, selected)).toEqual(selected);
		for (let index = 0; index < remaining.length; index++) {
			await visit(remaining.filter((_task, i) => i !== index), [...selected, remaining[index]]);
		}
	};
	await visit(identityTasks, []);
});

test.each([false, true])("deletion combined with unmarked additions requires confirmation (%s)", async (approved: boolean) => {
	identityBaseline();
	const stale = { get: () => false };
	const { pi } = boot(stale);
	let prompt = "";
	confirmImpl = async (_title, message) => { prompt = message; return approved; };
	editorResult = taggedFlow("任务流转回顾", [identityTasks[0], identityTasks[2], identityTasks[3], { title: "新增任务", status: "active" }]);
	await pi.commands["recap-view"]("", makeCtx(stale));
	const results = pi.appended.filter((entry) => entry.customType === "session-recap-title:result");
	expect(prompt).toContain("删除 1 个原任务");
	expect(prompt).toContain("新增 1 个无标记任务");
	expect(results).toHaveLength(approved ? 1 : 0);
	if (approved) {
		const tasks = (results[0].data as { tasks: SavedTask[] }).tasks;
		expect(tasks.slice(0, 3)).toEqual([identityTasks[0], identityTasks[2], identityTasks[3]]);
		expect(tasks[3].id).toMatch(/^task-h[0-9a-f]{16}$/);
		expect(identityTasks.some((task) => task.id === tasks[3].id)).toBe(false);
	}
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test.each([
	"○ 任务流转回顾\n├─ 3.B ○\n└─ 1.A ◐",
	`○ 任务流转回顾\n├─ 1.A ◐ ${identityMarker("a")}\n└─ 2)部署 ✓ ${identityMarker("b")}`,
	`○ 任务流转回顾\n├─ 1.A ◐ ${identityMarker("a")}\n└─ 2.A ✓ ${identityMarker("a")}`,
	`○ 任务流转回顾\n└─ 1.A ◐ ${identityMarker("unknown")}`,
	`○ 任务流转回顾\n└─ 1.A ${identityMarker("a")} ◐ ${identityMarker("a")}`,
])("/recap-view rejects edits with missing, malformed, duplicate or unknown identities", async (edited: string) => {
	identityBaseline();
	const stale = { get: () => false };
	const { pi } = boot(stale);
	editorImpl = async () => edited;
	await pi.commands["recap-view"]("", makeCtx(stale));
	expect(pi.appended.filter((entry) => entry.customType === "session-recap-title:result")).toHaveLength(0);
	expect(notifications.some((message) => message.includes("未保存"))).toBe(true);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("marked legacy and Unicode IDs survive a reorder and a status change", async () => {
	const tasks: SavedTask[] = [
		{ id: "task-5310349597844962", title: "同名任务", status: "active" },
		{ id: "历史:任务 🧪", title: "同名任务", status: "paused" },
	];
	const edited: SavedTask[] = [{ ...tasks[1], status: "completed" }, { ...tasks[0], title: "已改名" }];
	expect(await saveEditedTaskFlow(tasks, edited)).toEqual(edited);
});

test("large marked task lists retain every identity without sequence alignment", async () => {
	const tasks: SavedTask[] = Array.from({ length: 2000 }, (_, index) => ({ id: `stable-${index}`, title: `${"共同前缀".repeat(20)}${index}`, status: "active" }));
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "处理任务" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "已核对任务。" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: { title: "任务流转回顾", tasks, recap: formatTaskFlow("任务流转回顾", tasks), coverageEndEntryId: "e2" } },
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	const edited = tasks.toReversed().map((task) => ({ ...task, title: `${task.title}改` }));
	editorResult = taggedFlow("任务流转回顾", edited);
	await pi.commands["recap-view"]("", makeCtx(stale));
	const saved = pi.appended.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data as { tasks: SavedTask[] };
	expect(saved.tasks).toEqual(edited);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("an invalid model response and invalid repair cannot advance coverage", async () => {
	identityBaseline();
	entries.push({ id: "e3", type: "message", message: { role: "user", content: "更新任务状态" } });
	entries.push({ id: "e4", type: "message", message: { role: "assistant", content: "已检查任务状态并确认全部变更等待回顾记录，所有验证证据和结果已经完整整理。" } });
	let calls = 0;
	completeSimpleImpl = async () => { calls++; return { content: [{ type: "text", text: "{}" }], stopReason: "end" }; };
	const stale = { get: () => false };
	const { pi } = boot(stale);
	await pi.commands.recap("", makeCtx(stale));
	expect(calls).toBe(2);
	expect(pi.appended.filter((entry) => entry.customType === "session-recap-title:result")).toHaveLength(0);
	expect(notifications.some((message) => message.includes("回顾生成失败"))).toBe(true);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("a valid repair advances coverage only after validating the repaired result", async () => {
	identityBaseline();
	entries.push({ id: "e3", type: "message", message: { role: "user", content: "完成 A" } });
	entries.push({ id: "e4", type: "message", message: { role: "assistant", content: "已经完成 A 并核对所有必要的检查记录，结果可靠并可以进入下一阶段。" } });
	let calls = 0;
	completeSimpleImpl = async () => {
		calls++;
		const payload = calls === 1 ? { tasks: [{ id: "a", title: "A", status: "compeleted", evidence: "e4" }] }
			: { tasks: [{ id: "a", title: "A 已完成", status: "completed", evidence: "e4" }] };
		return { content: [{ type: "text", text: JSON.stringify(payload) }], stopReason: "end" };
	};
	const stale = { get: () => false };
	const { pi } = boot(stale);
	await pi.commands.recap("", makeCtx(stale));
	const saved = pi.appended.filter((entry) => entry.customType === "session-recap-title:result").at(-1)?.data as { tasks: SavedTask[]; coverageEndEntryId: string };
	expect(calls).toBe(2);
	expect(saved.coverageEndEntryId).toBe("e4");
	expect(saved.tasks).toEqual([{ ...identityTasks[0], title: "A 已完成", status: "completed" }, ...identityTasks.slice(1)]);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});

test("an empty coverage marker alone is not an editable recap", async () => {
	entries = [
		{ id: "e1", type: "message", message: { role: "user", content: "你好" } },
		{ id: "e2", type: "message", message: { role: "assistant", content: "你好，有什么可以帮助你的？" } },
		{ id: "r1", type: "custom", customType: "session-recap-title:result", data: { recap: "", tasks: [], coverageEndEntryId: "e2" } },
	];
	const stale = { get: () => false };
	const { pi } = boot(stale);
	let opened = false;
	editorImpl = async () => { opened = true; return undefined; };
	await pi.commands["recap-view"]("", makeCtx(stale));
	expect(opened).toBe(false);
	expect(notifications.some((message) => message.includes("No saved recap"))).toBe(true);
	await pi.handlers["session_shutdown"]({}, makeCtx(stale));
});
