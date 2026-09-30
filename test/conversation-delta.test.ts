import { test, expect } from "bun:test";
import { buildConversationDelta, buildFirstAnswerTitleSource } from "../index.ts";

const message = (id, role, content, extra = {}) => ({
	id,
	type: "message",
	message: { role, content, ...extra },
});

test("Recap delta keeps each user prompt and final visible answer only", () => {
	const entries = [
		message("covered", "assistant", "上一次 Recap 已覆盖的旧回答"),
		message("u1", "user", "第一个问题"),
		message("a1", "assistant", [
			{ type: "thinking", text: "隐藏思考内容" },
			{ type: "text", text: "中间回答内容" },
			{ type: "toolCall", name: "hidden_tool", arguments: { secret: "隐藏工具参数" } },
		]),
		message("tool-1", "toolResult", "隐藏工具结果", { toolName: "hidden_tool" }),
		message("a2", "assistant", "第一个问题的最终回答"),
		message("u2", "user", "第二个问题"),
		message("a3", "assistant", "第二个问题的中间回答"),
		message("a4", "assistant", "第二个问题的最终回答"),
	];
	const delta = buildConversationDelta(entries, {
		recap: "○ 项目：旧任务\n• 任务流转：\n└─ 1.旧任务",
		coverageEndEntryId: "covered",
	});

	expect(delta).toContain("第一个问题");
	expect(delta).toContain("第一个问题的最终回答");
	expect(delta).toContain("第二个问题");
	expect(delta).toContain("第二个问题的最终回答");
	expect(delta).not.toContain("上一次 Recap 已覆盖的旧回答");
	expect(delta).not.toContain("隐藏思考内容");
	expect(delta).not.toContain("中间回答内容");
	expect(delta).not.toContain("隐藏工具参数");
	expect(delta).not.toContain("隐藏工具结果");
});

test("Recap delta carries only compaction summaries after coverage", () => {
	const delta = buildConversationDelta([
		{ id: "old-summary", type: "compaction", summary: "旧摘要，不应重复" },
		message("covered", "assistant", "上一版 Recap 已覆盖的回答"),
		{ id: "new-summary", type: "compaction", summary: "新压缩摘要，应携带" },
		message("u1", "user", "当前问题"),
		message("a1", "assistant", "当前最终回答"),
	], {
		recap: "○ 项目：旧任务\n• 任务流转：\n└─ 1.旧任务",
		coverageEndEntryId: "covered",
	});

	expect(delta).not.toContain("旧摘要，不应重复");
	expect(delta).toContain("新压缩摘要，应携带");
	expect(delta).toContain("当前问题");
	expect(delta).toContain("当前最终回答");
});

test("First-title source keeps the first prompt and final visible answer only", () => {
	const source = buildFirstAnswerTitleSource([
		message("u1", "user", "修复首个问题"),
		message("a1", "assistant", [
			{ type: "thinking", text: "隐藏思考" },
			{ type: "text", text: "中间回答" },
			{ type: "toolCall", name: "read", arguments: { path: "秘密文件" } },
		]),
		message("r1", "toolResult", "工具结果"),
		message("a2", "assistant", "最终回答已完成并验证正常"),
		message("u2", "user", "后续问题"),
		message("a3", "assistant", "后续回答"),
	]);
	expect(source?.split("\n")).toEqual([
		"User: 修复首个问题",
		"Assistant: 最终回答已完成并验证正常",
	]);
});

test("First-title source survives an aborted first answer followed by pure continuation", () => {
	const source = buildFirstAnswerTitleSource([
		message("u1", "user", "修复隐藏项目中的会话问题"),
		message("a1", "assistant", "首轮回答被中断", { stopReason: "aborted" }),
		message("u2", "user", "继续"),
		message("a2", "assistant", "问题已经修复并完成验证"),
	]);
	expect(source?.split("\n")).toEqual([
		"User: 修复隐藏项目中的会话问题",
		"Assistant: 问题已经修复并完成验证",
	]);
});

test("First-title source skips a pure continuation prompt", () => {
	expect(buildFirstAnswerTitleSource([
		message("u1", "user", "继续"),
		message("a1", "assistant", "已完成后续处理并给出结果"),
	])).toBeUndefined();
});
