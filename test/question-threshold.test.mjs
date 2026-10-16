/**
 * Effective-question threshold tests.
 * Run: node --test test/question-threshold.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
	countEffectiveQuestionsSinceRecap,
	isContinuationPrompt,
	RECAP_QUESTION_THRESHOLD,
} from "../lib/question-threshold.ts";

const user = (content) => ({ type: "message", message: { role: "user", content } });
const assistant = () => ({ type: "message", message: { role: "assistant", content: "ok" } });
const recap = () => ({ type: "custom", customType: "session-recap-title:result", data: { recap: "x" } });

test("isContinuationPrompt skips pure continuations", () => {
	const skipped = ["继续", "继续吧", "继续一下", "继续做", "继续处理", "继续分析", "继续往下", "继续下一步", "接着", "接着做", "接着处理", "接着往下", "下一步", "好继续", "好的继续", "嗯继续", "继续。", "好，继续！", "“继续”", "继 续", "好了", "好了吗", "好了没有", "好吧", "完成了吗", "完成了", "搞定了吗", "搞定了", "弄好了吗", "做好了吗", "修好了吗", "做完了", "还有吗", "还有没有", "还有别的吗", "然后呢", "就这样吗", "就这些吗", "就这", "修好了吗，我看看效果", "好了，开始吧", "准备好了吗", "可以了吗", "好的，继续检查数据库", "弄好了吗，那我看一下代码", "好了吗？"];
	for (const prompt of skipped) assert.equal(isContinuationPrompt(prompt), true, prompt);
	const kept = ["继续分析第三章", "接着把这个 bug 修掉", "继续处理刚才的错误", "好，帮我分析一下这个项目的架构", "好，修复登录", "完成报告", "修好了吗？把报错文件路径发我", "代码写好了吗，把测试也跑一遍", "下一步怎么做"];
	for (const prompt of kept) assert.equal(isContinuationPrompt(prompt), false, prompt);
});

test("counts effective questions since the last recap only", () => {
	const entries = [user("问题一"), assistant(), user("继续"), user("问题二"), recap(), user("问题三"), user("继续吧"), assistant()];
	assert.equal(countEffectiveQuestionsSinceRecap(entries), 1);
});

test("counts from the start when no recap exists yet", () => {
	const entries = [user("问题一"), user("继续"), user("问题二"), assistant()];
	assert.equal(countEffectiveQuestionsSinceRecap(entries), 2);
});

test("editing recap keeps original coverage boundary", () => {
	const covered = { ...user("问题二"), id: "u2" };
	const entries = [
		user("问题一"),
		covered,
		{ type: "custom", customType: "session-recap-title:result", id: "r1", data: { recap: "v1", coverageEndEntryId: covered.id } },
		user("问题三"),
		{ type: "custom", customType: "session-recap-title:result", id: "r2", data: { recap: "edited", coverageEndEntryId: covered.id } },
		user("问题四"),
	];
	// Hand-edited revision is not a new logical recap boundary.
	assert.equal(countEffectiveQuestionsSinceRecap(entries), 2);
});

test("empty no-task coverage marker resets the effective-question count", () => {
	const covered = { ...assistant(), id: "a1" };
	const entries = [
		user("你好"),
		covered,
		{ type: "custom", customType: "session-recap-title:result", data: { recap: "", coverageEndEntryId: covered.id } },
	];
	assert.equal(countEffectiveQuestionsSinceRecap(entries), 0);
});

test("ignores empty and non-user entries", () => {
	const entries = [user(""), user("问题一"), assistant(), assistant(), user("  ")];
	assert.equal(countEffectiveQuestionsSinceRecap(entries), 1);
});

test("threshold is 1 effective question", () => {
	assert.equal(RECAP_QUESTION_THRESHOLD, 1);
});
