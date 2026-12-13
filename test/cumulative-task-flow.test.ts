import { mock, test, expect } from "bun:test";

mock.module("@earendil-works/pi-ai/compat", () => ({
	completeSimple: async () => {
		throw new Error("completeSimple should not run in parser tests");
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

const { assignTaskIds, formatTaskFlow, mergeTaskFlow, parseRecapResult } = await import("../index.ts");

const EXAMPLE_RECAPS = [
	{
		title: "AI Hub三页面统计审计：完成差异对比与只读修改方案",
		tasks: [{ id: "task-1", title: "AI Hub三页面统计审计：完成差异对比与只读修改方案", status: "active" }],
	},
	{
		title: "AI Hub统计审计：评审整改方案并确认混合修复方向",
		tasks: [{ title: "AI Hub统计审计：评审整改方案并确认混合修复方向", status: "active" }],
	},
	{
		title: "AI Hub三页面统计审计：对比差异并修正各页逻辑",
		tasks: [{ title: "AI Hub三页面统计审计：对比差异并修正各页逻辑", status: "active" }],
	},
];

test("replays the supplied session without letting repeated task-1 erase history", () => {
	let tasks: Array<{ id?: string; title: string; status: "active" | "completed" | "paused" | "blocked" }> = [];
	const snapshots = EXAMPLE_RECAPS.map((payload) => {
		const result = parseRecapResult(JSON.stringify(payload));
		expect(result).toBeDefined();
		tasks = assignTaskIds(mergeTaskFlow(tasks, result?.tasks ?? []), tasks);
		return {
			title: result?.title,
			recap: formatTaskFlow(result?.title ?? "", tasks),
		};
	});

	expect(snapshots.map(({ title }) => title)).toEqual(EXAMPLE_RECAPS.map(({ title }) => title));
	expect(tasks.map(({ id, title }) => ({ id, title }))).toEqual(EXAMPLE_RECAPS.map(({ title }) => ({
		id: expect.stringMatching(/^task-[0-9a-f]{16}$/),
		title,
	})));
	expect(snapshots[2].recap).toBe([
		`○ ${EXAMPLE_RECAPS[2].title}`,
		`├─ 1.${EXAMPLE_RECAPS[0].title} ◐`,
		`├─ 2.${EXAMPLE_RECAPS[1].title} ◐`,
		`└─ 3.${EXAMPLE_RECAPS[2].title} ◐`,
	].join("\n"));
});

test("assigns stable non-positional IDs to new tasks", () => {
	const first = assignTaskIds([{ id: "task-1", title: "修复消息乱序", status: "active" }]);
	const repeated = assignTaskIds([{ title: "修复消息乱序", status: "completed" }]);
	expect(first[0].id).toMatch(/^task-[0-9a-f]{16}$/);
	expect(repeated[0].id).toBe(first[0].id);
});

test("maps a weak model ID to the canonical task at the same position", () => {
	const previous = assignTaskIds([{ id: "task-1", title: "修复消息乱序", status: "active" }]);
	const merged = mergeTaskFlow(previous, [{ id: "task-1", title: "修复恢复后消息乱序", status: "completed" }]);
	expect(merged).toEqual([{ id: previous[0].id, title: "修复恢复后消息乱序", status: "completed" }]);
});

test("maps a weak positional ID in a partial task list without appending a duplicate", () => {
	const previous = assignTaskIds([
		{ title: "修复消息乱序", status: "active" },
		{ title: "补充恢复验证", status: "active" },
	]);
	const merged = mergeTaskFlow(previous, [
		{ id: "task-2", title: "补充恢复验证并完成", status: "completed" },
	]);
	expect(merged).toEqual([
		previous[0],
		{ id: previous[1].id, title: "补充恢复验证并完成", status: "completed" },
	]);
});

test("still updates a task when model supplies a strong stable ID", () => {
	const previous = [{ id: "usage-audit", title: "用量审计", status: "active" as const }];
	const merged = mergeTaskFlow(previous, [{ id: "usage-audit", title: "用量审计并完成验证", status: "completed" }]);
	expect(merged).toEqual([{ id: "usage-audit", title: "用量审计并完成验证", status: "completed" }]);
});

test("keeps a recap title unless a supported change is explicit", () => {
	const previous = "完成 Reader 适配";
	const title = "Reader 与官方 Pi Web 融合差异核对";
	const tasks = [{ title: "核对融合差异", status: "completed" }];
	for (const titleChange of [undefined, "status", "clarify"]) {
		const result = parseRecapResult(JSON.stringify({ title, tasks, titleChange }), previous);
		expect(result?.title).toBe(titleChange === "clarify" ? title : previous);
		expect(result?.tasks).toEqual(tasks);
	}
	expect(parseRecapResult(`○ ${title}\n└─ 1.核对融合差异 ✓`, previous)?.title).toBe(previous);
});

test("accepts a structurally valid task-flow response without JSON wrapping", () => {
	const result = parseRecapResult([
		"○ 回顾任务：修复输出兼容",
		"• 任务流转：",
		"└─ 1.补齐 Recap 输出校验 ◐",
	].join("\n"));

	expect(result).toEqual({
		recap: "○ 回顾任务：修复输出兼容\n└─ 1.补齐 Recap 输出校验 ◐",
		title: "回顾任务：修复输出兼容",
		tasks: [{ title: "补齐 Recap 输出校验", status: "active" }],
	});
});
