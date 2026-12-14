// Supply literal answer excerpts for test cases that are not testing quote validation.
export function withEvidenceQuotes(response, entries) {
  if (!response || !Array.isArray(response.content)) return response;
  const content = response.content.map(block => {
    if (block?.type !== 'text' || typeof block.text !== 'string') return block;
    let payload;
    try { payload = JSON.parse(block.text); } catch { return block; }
    const tasks = Array.isArray(payload?.tasks) ? payload.tasks : payload?.currentTask ? [payload.currentTask] : [];
    for (const task of tasks) {
      if (!task || typeof task !== 'object' || task.evidenceQuote !== undefined || typeof task.evidence !== 'string') continue;
      const entry = entries.find(item => item.id === task.evidence && item.type === 'message' && item.message?.role === 'assistant');
      const value = entry?.message?.content;
      const text = typeof value === 'string' ? value : Array.isArray(value) ? value.filter(part => part?.type === 'text').map(part => part.text).join('\n') : '';
      const parts = text.trim().split(/[。，；.!?\n]/u).filter(part => Array.from(part.replace(/\s/gu, '')).length >= 4);
      const statusWords = { active: /正在|进行中|已开始|started|actively/iu, completed: /已|完成|通过|delivered|completed/iu, blocked: /阻|挡|限制|锁|权限|blocked/iu, paused: /暂停|暂缓|paused/iu };
      const quote = parts.find(part => statusWords[task.status]?.test(part)) ?? parts[0] ?? text.trim();
      if (quote) task.evidenceQuote = Array.from(quote).slice(0, 500).join('');
    }
    return { ...block, text: JSON.stringify(payload) };
  });
  return { ...response, content };
}
