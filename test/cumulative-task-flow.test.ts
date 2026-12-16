import { test, expect } from "bun:test";
import { assignTaskIds, formatTaskFlow, mergeTaskFlow, parseRecapResult } from "../index.ts";

test("accepts one unified task array with all five statuses", () => {
  const result = parseRecapResult(JSON.stringify({
    title: "项目任务流转",
    tasks: [
      { id: "stable-a", title: "进行中", status: "active" },
      { id: "stable-b", title: "已完成", status: "completed" },
      { id: "stable-c", title: "暂停", status: "paused" },
      { id: "stable-d", title: "受阻", status: "blocked" },
      { id: "stable-e", title: "待开始", status: "pending" },
    ],
  }));
  expect(result?.tasks).toHaveLength(5);
  expect(result?.recap).toBe([
    "○ 项目任务流转",
    "├─ 1.进行中 ◐",
    "├─ 2.已完成 ✓",
    "├─ 3.暂停 ○",
    "├─ 4.受阻 ✗",
    "└─ 5.待开始 ⋯",
  ].join("\n"));
});

test("rejects malformed structural responses without semantic heuristics", () => {
  const invalid = [
    [],
    { title: "项目任务流转", tasks: "not an array" },
    { tasks: [{ title: "缺标题", status: "active" }] },
    { title: "项目任务流转", tasks: [{ title: "缺状态" }] },
    { title: "项目任务流转", tasks: [{ title: "非法状态", status: "complete" }] },
    { title: "项目任务流转", tasks: [{ id: "same", title: "一", status: "active" }, { id: "same", title: "二", status: "pending" }] },
    { title: "项目任务流转", tasks: [{ id: "", title: "空 id", status: "active" }] },
    { title: "项目任务流转", tasks: [{ id: "x".repeat(81), title: "超长 id", status: "active" }] },
  ];
  for (const payload of invalid) expect(parseRecapResult(JSON.stringify(payload))).toBeUndefined();
});

test("accepts task-flow text and historical status suffixes", () => {
  const result = parseRecapResult([
    "○ 服务任务流转",
    "├─ 1.修复登录（进行中）",
    "├─ 2.部署任务（已完成）",
    "├─ 3.验证任务（已暂停）",
    "├─ 4.恢复任务（受阻）",
    "└─ 5.补测试 ⋯",
  ].join("\n"));
  expect(result?.tasks).toEqual([
    { title: "修复登录", status: "active" },
    { title: "部署任务", status: "completed" },
    { title: "验证任务", status: "paused" },
    { title: "恢复任务", status: "blocked" },
    { title: "补测试", status: "pending" },
  ]);
});

test("reads historical wrapped task layouts without changing the current result shape", () => {
  const previous = [{ id: "stable-a", title: "检验", status: "active" as const }];
  expect(parseRecapResult(JSON.stringify({ recap: "○ 任务流转回顾\n└─ 1.检验 ✓" }), "任务流转回顾", previous)?.tasks)
    .toEqual([{ title: "检验", status: "completed" }]);
  expect(parseRecapResult(JSON.stringify({ tasks: [], recap: "○ 任务流转回顾\n└─ 1.检验 ✓" }), "任务流转回顾", previous)?.tasks)
    .toEqual([{ title: "检验", status: "completed" }]);
  expect(parseRecapResult(JSON.stringify({ tasks: [], currentTask: { title: "检验", status: "completed" } }), "任务流转回顾", previous)?.tasks)
    .toEqual([{ title: "检验", status: "completed" }]);
});

test("empty task arrays are valid no-op results", () => {
  expect(parseRecapResult(JSON.stringify({ tasks: [] }), "项目任务流转")?.tasks).toEqual([]);
  expect(parseRecapResult(JSON.stringify({ title: "项目任务流转", tasks: [] }) )?.title).toBe("项目任务流转");
});

test("assigns stable IDs only when identity is supplied by the saved flow", () => {
  const first = assignTaskIds([{ id: "task-1", title: "修复消息乱序", status: "active" }]);
  const repeated = assignTaskIds([{ title: "修复消息乱序", status: "completed" }]);
  expect(first[0].id).toMatch(/^task-h[0-9a-f]{16}$/);
  expect(repeated[0].id).toMatch(/^task-h[0-9a-f]{16}$/);
  expect(repeated[0].id).not.toBe(first[0].id);

  const saved = assignTaskIds([{ id: "task-5310349597844962", title: "旧任务", status: "active" }], [], true);
  expect(saved[0].id).toBe("task-5310349597844962");
});

test("merges stable and weak positional identities without duplicating tasks", () => {
  const previous = assignTaskIds([
    { title: "任务 A", status: "active" },
    { title: "任务 B", status: "pending" },
  ]);
  expect(assignTaskIds(mergeTaskFlow(previous, [
    { id: "task-2", title: "任务 B", status: "completed" },
  ]), previous)).toEqual([
    previous[0],
    { ...previous[1], status: "completed" },
  ]);
  expect(assignTaskIds(mergeTaskFlow(previous, [
    { id: previous[0].id, title: "任务 A 已更新", status: "blocked" },
    { title: "新增任务", status: "active" },
  ]), previous)).toEqual([
    { ...previous[0], title: "任务 A 已更新", status: "blocked" },
    previous[1],
    { id: expect.stringMatching(/^task-h[0-9a-f]{16}$/), title: "新增任务", status: "active" },
  ]);
});

test("keeps literal status words in titles when a glyph carries the task status", () => {
  const tasks = ["检查服务（进行中）", "部署任务（已完成）", "恢复任务（阻塞）"].map((title) => ({ title, status: "active" as const }));
  expect(parseRecapResult(formatTaskFlow("服务任务回顾", tasks))?.tasks).toEqual(tasks);
});
