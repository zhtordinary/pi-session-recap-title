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

test("preserves id-less new tasks across successive recaps", () => {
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
		id: expect.stringMatching(/^task-h[0-9a-f]{16}$/),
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
	expect(first[0].id).toMatch(/^task-h[0-9a-f]{16}$/);
	expect(repeated[0].id).toMatch(/^task-h[0-9a-f]{16}$/);
	expect(repeated[0].id).not.toBe(first[0].id);
});

test("existing IDs with numeric hash bytes remain stable after reload and rename", () => {
	const previous = [{ id: "task-h5310349597844962", title: "任务621", status: "active" as const }];
	const reloaded = assignTaskIds(previous, [], true);
	const updated = assignTaskIds(mergeTaskFlow(reloaded, [
		{ id: previous[0].id, title: "任务621已完成", status: "completed" },
	]), reloaded);
	expect(updated).toEqual([{ id: previous[0].id, title: "任务621已完成", status: "completed" }]);
});

test("keeps a legacy numeric-only hash ID through reload and rename", () => {
	const id = "task-5310349597844962";
	for (const title of ["任务621", "任务621已修改"]) {
		const previous = [{ id, title, status: "active" as const }];
		const reloaded = assignTaskIds(previous, [], true);
		expect(reloaded).toEqual(previous);
		const updated = assignTaskIds(mergeTaskFlow(reloaded, [
			{ id, title: "任务621已完成", status: "completed" },
		]), reloaded);
		expect(updated).toEqual([{ id, title: "任务621已完成", status: "completed" }]);
	}
});

test("treats a padded numeric model ID as a weak position unless it is a saved legacy ID", () => {
	const previous = [
		{ id: "stable-a", title: "任务 A", status: "active" as const },
		{ id: "stable-b", title: "任务 B", status: "active" as const },
	];
	const proposed = [{ id: "task-0000000000000002", title: "任务 B 已完成", status: "completed" as const }];
	const saved = assignTaskIds(mergeTaskFlow(previous, proposed), previous);
	expect(saved).toEqual([previous[0], { ...previous[1], title: "任务 B 已完成", status: "completed" }]);
	const first = assignTaskIds([{ id: "task-0000000000000001", title: "首次任务", status: "active" }]);
	expect(first[0].id).toMatch(/^task-h[0-9a-f]{16}$/);
});

test("matches same-title tasks by their explicit weak positions", () => {
	const previous = [
		{ id: "stable-a", title: "同名任务", status: "active" as const },
		{ id: "stable-b", title: "同名任务", status: "active" as const },
	];
	const partial = assignTaskIds(mergeTaskFlow(previous, [
		{ id: "task-2", title: "同名任务", status: "completed" },
	]), previous);
	expect(partial).toEqual([previous[0], { ...previous[1], status: "completed" }]);
	const reordered = assignTaskIds(mergeTaskFlow(previous, [
		{ id: "task-2", title: "同名任务", status: "completed" },
		{ id: "task-1", title: "同名任务", status: "active" },
	]), previous);
	expect(reordered).toEqual([previous[0], { ...previous[1], status: "completed" }]);
});

test("keeps the intended identity after a strong rename creates matching titles", () => {
	const previous = [
		{ id: "stable-a", title: "同名任务", status: "active" as const },
		{ id: "stable-b", title: "其他任务", status: "active" as const },
	];
	const renamed = assignTaskIds(mergeTaskFlow(previous, [
		{ id: "stable-b", title: "同名任务", status: "active" },
	]), previous);
	expect(renamed).toEqual([previous[0], { ...previous[1], title: "同名任务" }]);
	const saved = assignTaskIds(mergeTaskFlow(renamed, [
		{ id: "task-2", title: "同名任务", status: "completed" },
	]), renamed);
	expect(saved).toEqual([renamed[0], { ...renamed[1], status: "completed" }]);
});

test("uses a vacated old title for a task at its explicit weak position", () => {
	const previous = [
		{ id: "stable-a", title: "任务 A", status: "active" as const },
		{ id: "stable-b", title: "任务 B", status: "active" as const },
	];
	const saved = assignTaskIds(mergeTaskFlow(previous, [
		{ id: "stable-a", title: "任务 X", status: "active" },
		{ id: "task-2", title: "任务 A", status: "completed" },
	]), previous);
	expect(saved).toEqual([
		{ id: "stable-a", title: "任务 X", status: "active" },
		{ id: "stable-b", title: "任务 A", status: "completed" },
	]);
});

test("reserves explicit identities when inserting a new task", () => {
	const previous = [
		{ id: "stable-a", title: "任务 A", status: "active" as const },
		{ id: "stable-b", title: "任务 B", status: "completed" as const },
	];
	const tasks = assignTaskIds([
		{ title: "新增任务 C", status: "active" },
		{ id: "stable-a", title: "任务 A", status: "active" },
		{ id: "stable-b", title: "任务 B", status: "completed" },
	], previous);
	expect(tasks).toEqual([
		{ id: expect.stringMatching(/^task-h[0-9a-f]{16}$/), title: "新增任务 C", status: "active" },
		previous[0],
		previous[1],
	]);
});

test("ID-less same-title additions never silently reuse old identities", () => {
	const previous = [
		{ id: "stable-a", title: "同名任务", status: "active" as const },
		{ id: "stable-b", title: "同名任务", status: "completed" as const },
	];
	const tasks = assignTaskIds(previous.map(({ title, status }) => ({ title, status })), previous);
	expect(new Set(tasks.map((task) => task.id)).size).toBe(2);
	for (const task of tasks) {
		expect(task.id).toMatch(/^task-h[0-9a-f]{16}$/);
		expect(previous.some((old) => old.id === task.id)).toBe(false);
	}
});

test("reserves explicit stable IDs before matching id-less titles", () => {
	const previous = [
		{ id: "stable-a", title: "任务 A", status: "active" as const },
		{ id: "stable-b", title: "任务 B", status: "active" as const },
	];
	const tasks = assignTaskIds([
		{ title: "新增任务 C", status: "active" },
		{ id: "stable-a", title: "任务 A", status: "active" },
		{ id: "stable-b", title: "任务 B", status: "active" },
	], previous);
	expect(tasks).toEqual([
		{ id: expect.stringMatching(/^task-h[0-9a-f]{16}$/), title: "新增任务 C", status: "active" },
		previous[0],
		previous[1],
	]);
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

test("matches a reordered weak position instead of the candidate's array index", () => {
	const previous = assignTaskIds([
		{ title: "任务 A", status: "active" },
		{ title: "任务 B", status: "active" },
	]);
	for (const title of ["任务 B", "任务 B 已完成"]) {
		const tasks = assignTaskIds(mergeTaskFlow(previous, [
			{ id: "task-2", title, status: "completed" },
			{ title: "新任务 C", status: "active" },
		]), previous);
		expect(tasks).toEqual([
			previous[0],
			{ id: previous[1].id, title, status: "completed" },
			{ id: expect.stringMatching(/^task-h[0-9a-f]{16}$/), title: "新任务 C", status: "active" },
		]);
	}
});

test("an existing title takes precedence over a conflicting weak position", () => {
	const previous = assignTaskIds([
		{ title: "任务 A", status: "active" },
		{ title: "任务 B", status: "active" },
	]);
	const tasks = assignTaskIds(mergeTaskFlow(previous, [
		{ id: "task-1", title: "任务 B", status: "completed" },
	]), previous);
	expect(tasks).toEqual([previous[0], { ...previous[1], status: "completed" }]);
});

test("a known strong ID takes precedence over a conflicting existing title", () => {
	const previous = [
		{ id: "stable-a", title: "任务 A", status: "active" as const },
		{ id: "stable-b", title: "任务 B", status: "active" as const },
	];
	const tasks = assignTaskIds(mergeTaskFlow(previous, [
		{ id: "stable-b", title: "任务 A", status: "completed" },
	]), previous);
	expect(tasks).toEqual([previous[0], { id: "stable-b", title: "任务 A", status: "completed" }]);
});

test("invalid weak positions do not replace an existing task by array index", () => {
	const previous = assignTaskIds([
		{ title: "任务 A", status: "active" },
		{ title: "任务 B", status: "active" },
	]);
	for (const id of ["task-0", "task-999999999999999999999999"]) {
		const tasks = assignTaskIds(mergeTaskFlow(previous, [
			{ id, title: "新任务 C", status: "active" },
			{ title: "新任务 D", status: "active" },
		]), previous);
		expect(tasks.slice(0, 2)).toEqual(previous);
		expect(tasks.map((task) => task.title)).toEqual(["任务 A", "任务 B", "新任务 C", "新任务 D"]);
	}
});

test("still updates a task when model supplies a strong stable ID", () => {
	const previous = [{ id: "usage-audit", title: "用量审计", status: "active" as const }];
	const merged = mergeTaskFlow(previous, [{ id: "usage-audit", title: "用量审计并完成验证", status: "completed" }]);
	expect(merged).toEqual([{ id: "usage-audit", title: "用量审计并完成验证", status: "completed" }]);
});

test("preserves parenthesized task titles when a status glyph is present", () => {
	const tasks = ["进行中", "已完成", "阻塞", "已暂停", "受阻"].flatMap((suffix) =>
		(["active", "completed", "paused", "blocked"] as const).map((status) => ({
			title: `检查服务（${suffix}）`, status,
		})));
	const rendered = formatTaskFlow("服务任务回顾", tasks);
	expect(parseRecapResult(rendered)?.tasks).toEqual(tasks);
});

test("continues to parse status suffixes from legacy rows without glyphs", () => {
	const result = parseRecapResult([
		"○ 服务任务回顾",
		"├─ 1.修复登录（进行中）",
		"├─ 2.部署任务（已完成）",
		"├─ 3.验证任务（已暂停）",
		"├─ 4.恢复任务（受阻）",
		"└─ 5.检查服务（阻塞）",
	].join("\n"));
	expect(result?.tasks).toEqual([
		{ title: "修复登录", status: "active" },
		{ title: "部署任务", status: "completed" },
		{ title: "验证任务", status: "paused" },
		{ title: "恢复任务", status: "blocked" },
		{ title: "检查服务", status: "blocked" },
	]);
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

test("mixed weak and missing IDs reserve explicit positions without duplicating same-title tasks", () => {
	for (const status of ["active", "paused", "blocked"] as const) {
		const previous = [
			{ id: "stable-a", title: "检验", status },
			{ id: "stable-b", title: "检验", status: "completed" as const },
		];
		for (const proposed of [
			[{ id: "task-1", title: "检验升级", status }, { title: "检验", status: "completed" as const }],
			[{ title: "检验", status: "completed" as const }, { id: "task-1", title: "检验升级", status }],
		]) {
			expect(assignTaskIds(mergeTaskFlow(previous, proposed), previous)).toEqual([
				{ ...previous[0], title: "检验升级" }, previous[1],
			]);
		}
	}
});

test("a new ID-less title never borrows an unrelated old ID by array index", () => {
	const previous = [{ id: "stable-a", title: "旧任务", status: "active" as const }];
	const [added] = assignTaskIds([{ title: "新任务", status: "active" }], previous);
	expect(added.id).toMatch(/^task-h[0-9a-f]{16}/);
	expect(added.id).not.toBe(previous[0].id);
});

test("a previously unknown stable ID remains a distinct task even with a repeated title", () => {
	const previous = [{ id: "stable-a", title: "检验", status: "active" as const }];
	const added = { id: "stable-b", title: "检验", status: "completed" as const };
	expect(assignTaskIds(mergeTaskFlow(previous, [added]), previous)).toEqual([previous[0], added]);
});

test("valid wrapped task text is parsed before a fallback baseline", () => {
	const previous = [{ id: "stable-a", title: "检验", status: "active" as const }];
	for (const payload of [
		{ recap: "○ 任务流转回顾\n└─ 1.检验 ✓" },
		{ tasks: [], recap: "○ 任务流转回顾\n└─ 1.检验 ✓" },
		{ tasks: [], currentTask: { title: "检验", status: "completed" } },
	]) {
		const result = parseRecapResult(JSON.stringify(payload), "任务流转回顾", previous);
		expect(result?.tasks).toEqual([{ title: "检验", status: "completed" }]);
	}
});

test("invalid or partial model responses do not silently become the prior baseline", () => {
	const previous = [{ id: "stable-a", title: "检验", status: "active" as const }];
	const invalid = [
		{},
		{ title: "任务流转回顾" },
		{ tasks: "not an array" },
		{ tasks: [], currentTask: {} },
		{ tasks: [], recap: "格式错误的任务树" },
		{ tasks: [{ title: "检验", status: "compeleted" }] },
		{ tasks: [{ title: "检验" }] },
		{ tasks: [{ title: "检验", status: "active" }, {}] },
		{ tasks: [{ id: "stable-a", title: "检验", status: "active" }, { id: "stable-a", title: "部署", status: "active" }] },
	];
	for (const payload of invalid) expect(parseRecapResult(JSON.stringify(payload), "任务流转回顾", previous)).toBeUndefined();
	for (const text of [
		"○ 任务流转回顾\n├─ 1.检验 ◐\n└─ 2)部署 ✓",
		"○ 任务流转回顾\n├─ 1.检验 ◐\n└─ 2. ✓",
	]) expect(parseRecapResult(text, "任务流转回顾", previous)).toBeUndefined();
	const noOp = parseRecapResult(JSON.stringify({ tasks: [] }), "任务流转回顾", previous);
	expect(noOp?.tasks).toEqual(previous);
});
