import { mock, test, expect } from "bun:test";

mock.module("@earendil-works/pi-ai/compat", () => ({
  completeSimple: async () => { throw new Error("parser test must not call the model"); },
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

const { parseRecapResult, formatTaskFlow, assignTaskIds } = await import("../index.ts");

test("structural failure is rejected without falling back to a saved task flow", () => {
  const previous = assignTaskIds([{ title: "既有任务", status: "active" }], [], true);
  expect(parseRecapResult(JSON.stringify({ title: "新标题任务", tasks: [{ title: "缺状态" }] }), "既有标题", previous)).toBeUndefined();
  expect(parseRecapResult(JSON.stringify({ title: "新标题任务", tasks: [{ id: previous[0].id, title: "既有任务", status: "active" }] }), "既有标题", previous)?.tasks).toEqual([
    { id: previous[0].id, title: "既有任务", status: "active" },
  ]);
});

test("task-flow text remains a deterministic compatibility input", () => {
  const tasks = [
    { title: "既有任务", status: "active" as const },
    { title: "待开始", status: "pending" as const },
  ];
  expect(parseRecapResult(formatTaskFlow("结构化回顾", tasks))).toEqual({
    recap: "○ 结构化回顾\n├─ 1.既有任务 ◐\n└─ 2.待开始 ⋯",
    title: "结构化回顾",
    tasks,
  });
});
