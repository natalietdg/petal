// The Agents tree on a temp subagents folder: who launched whom (meta.json parentAgentId), each agent's tokens, its report.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { finalReport, listAgents } from '../src/main/agents';
import { menuRows, menuTree } from '../src/renderer/agents-menu-rows';
import type { AgentSummary } from '../src/main/agents';
import type { TranscriptEntry } from '../src/main/transcript-entry';
import { removeTempDirs, tempDir, writeJsonl } from './helpers';

afterEach(removeTempDirs);

const usage = { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 50_000, output_tokens: 200 };
const prompt = (text: string): TranscriptEntry => ({ type: 'user', isSidechain: true, timestamp: new Date(Date.now() - 60_000).toISOString(), message: { role: 'user', content: text } });
const step = (id: string): TranscriptEntry => ({ type: 'assistant', isSidechain: true, message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: '/r/a.ts' } }], usage } as TranscriptEntry['message'] });
const done = (text: string): TranscriptEntry => ({ type: 'assistant', isSidechain: true, message: { id: 'm-done', role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage } as TranscriptEntry['message'] });

function agent(dir: string, id: string, entries: TranscriptEntry[], meta: Record<string, unknown>): void {
  writeJsonl(path.join(dir, `agent-${id}.jsonl`), entries);
  fs.writeFileSync(path.join(dir, `agent-${id}.meta.json`), JSON.stringify(meta));
}

describe('agents tree', () => {
  it('reads the parent from meta.json, counts each log’s own tokens once per message, and finds the final report', async () => {
    const dir = tempDir();
    agent(dir, 'lead', [prompt('Refactor'), step('t1'), step('t1'), done('## Done\n\nThree modules moved.')], { description: 'Refactor modules', spawnDepth: 1 });
    agent(dir, 'helper', [prompt('Inventory'), step('t2')], { description: 'Inventory calls', parentAgentId: 'lead', spawnDepth: 2 });
    const { agents } = await listAgents(dir);
    const byId = new Map(agents.map((a) => [a.id, a]));
    expect(byId.get('helper')).toMatchObject({ parentId: 'lead', tokens: 1210 });
    expect(byId.get('lead')?.parentId).toBeUndefined();
    expect(byId.get('lead')?.tokens).toBe(2420); // m-t1 repeated counts once, plus m-done
    expect(finalReport(path.join(dir, 'agent-lead.jsonl'))).toBe('## Done\n\nThree modules moved.');
    expect(finalReport(path.join(dir, 'agent-helper.jsonl'))).toBeNull();
  });

  it('puts children under their parent, each level running first, and a missing parent at the top', () => {
    const a = (id: string, status: AgentSummary['status'], startedAt: number, parentId?: string): AgentSummary =>
      ({ id, task: id, status, startedAt, updatedAt: startedAt, toolCalls: 0, step: '', ...(parentId ? { parentId } : {}) });
    const list = [a('p1', 'finished', 1), a('c1', 'finished', 2, 'p1'), a('c2', 'running', 3, 'p1'), a('g1', 'finished', 4, 'c1'), a('p2', 'running', 5), a('lost', 'finished', 6, 'gone'), a('self', 'finished', 0, 'self')];
    expect(menuTree(list).map(({ agent, depth }) => `${agent.id}:${depth}`)).toEqual(['p2:0', 'lost:0', 'p1:0', 'c2:1', 'c1:1', 'g1:2', 'self:0']);
    const rows = menuRows([{ ...list[0], tokens: 12_345 }], 10, () => 'T');
    expect(rows[0]).toMatchObject({ depth: 0, tokens: '12k tokens' });
  });
});
