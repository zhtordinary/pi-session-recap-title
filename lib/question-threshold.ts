/**
 * Effective-question counting for automatic recap triggering.
 * Pure module (no imports) so it can be unit-tested with plain node.
 *
 * "Effective" means a non-empty user message that is not a pure continuation
 * ("继续", "接着做", "下一步", ...) — those carry no new task content and would
 * otherwise inflate the question count. This mirrors the Reader's
 * isContinuationPrompt filter so the activity panel count stays in sync with
 * the plugin's trigger.
 */

export const RECAP_QUESTION_THRESHOLD = 1;

const STRIP_PATTERN = /[\s\u3000，。！？、；：,.!?;:'"“”‘’`]+/g;

// Only these complete phrases carry no new task content. A continuation word
// followed by a concrete task remains an effective question.
const PURE_CONTINUATION = new Set([
	"继续", "继续吧", "继续一下", "继续做", "继续处理", "继续分析", "继续往下", "继续下一步",
	"接着", "接着做", "接着处理", "接着往下", "下一步", "好继续", "好的继续", "嗯继续",
]);

// Confirmation phrases may include a short follow-up such as "我看看效果".
// Do not treat bare "好" or "完成" as confirmation prefixes: "好，修复登录"
// and "完成报告" are new tasks, not no-op continuations.
const CONFIRMATION_PREFIX = /^(?:好(?:的)?继续|嗯继续|好了|好了吗|好吧|完成了(?:吗|么|没|没有)?|完成了吗|搞定了(?:吗|么|没|没有)?|搞定了吗|弄好了吗|做好了吗|修好了吗|弄完了|做完了|准备好了吗|可以了吗|还有(?:吗|没|没有|别的吗|其他吗|呢)|然后呢|就这样吗|就这些吗|就这)/;

export function isContinuationPrompt(message: string): boolean {
	const compact = message.trim().replace(STRIP_PATTERN, "");
	if (PURE_CONTINUATION.has(compact)) return true;
	const match = compact.match(CONFIRMATION_PREFIX);
	return Boolean(match && compact.slice(match[0].length).length <= 8);
}

function extractText(content: unknown): string {
	if (typeof content === "string") return content.trim();
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (!part || typeof part !== "object") continue;
		const block = part as { type?: unknown; text?: unknown };
		if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
	}
	return parts.join("\n").trim();
}

export type QuestionEntry = {
	id?: string;
	type: string;
	customType?: string;
	data?: unknown;
	message?: { role?: string; content?: unknown };
};

/** Number of effective user questions since the logical coverage point of the latest recap. */
export function countEffectiveQuestionsSinceRecap(entries: QuestionEntry[]): number {
	let lastRecapIdx = -1;
	let coverageEndIdx = -1;
	for (let i = entries.length - 1; i >= 0; i--) {
		// RECAP_ENTRY = "session-recap-title:result"
		if (entries[i].type !== "custom" || entries[i].customType !== "session-recap-title:result") continue;
		if (lastRecapIdx < 0) lastRecapIdx = i;
		const data = entries[i].data;
		if (data && typeof data === "object") {
			const coverageEndEntryId = (data as { coverageEndEntryId?: unknown }).coverageEndEntryId;
			if (typeof coverageEndEntryId === "string" && coverageEndEntryId) {
				coverageEndIdx = entries.findIndex((entry) => entry.id === coverageEndEntryId);
				if (coverageEndIdx >= 0) break;
			}
		}
		break;
	}
	const startIdx = coverageEndIdx >= 0 ? coverageEndIdx : lastRecapIdx;
	let count = 0;
	for (let i = startIdx + 1; i < entries.length; i++) {
		const entry = entries[i];
		if (entry.type !== "message" || entry.message?.role !== "user") continue;
		const text = extractText(entry.message.content);
		if (text && !isContinuationPrompt(text)) count++;
	}
	return count;
}
