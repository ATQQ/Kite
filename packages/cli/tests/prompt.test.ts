import { describe, expect, it } from 'bun:test';
import { renderAgentPrompt } from '../src/prompt.js';

describe('agent prompt', () => {
  it('points the agent at the follow-up commands and clarifies built-in MCP', () => {
    const text = renderAgentPrompt(undefined, 'zh');
    expect(text).toContain('kite prompt setup');
    expect(text).toContain('kite prompt deploy');
    expect(text).toContain('kite prompt connect');
    expect(text).toContain('MCP');
  });

  it('prints connect steps with all 8 MCP tools and without a token value', () => {
    for (const lang of ['zh', 'en'] as const) {
      const text = renderAgentPrompt('connect', lang);
      expect(text).toContain('kite workspace init');
      expect(text).toContain('kite connect --agent');
      for (const tool of [
        'task_inbox',
        'task_show',
        'task_create',
        'task_claim',
        'task_update',
        'task_release',
        'project_resolve',
        'workspace_board',
      ]) {
        expect(text).toContain(tool);
      }
      expect(text).not.toContain('wst_');
    }
  });

  it('rejects an unknown topic or language', () => {
    expect(() => renderAgentPrompt('nope', 'zh')).toThrow('Usage: kite prompt');
    expect(() => renderAgentPrompt('setup', 'jp')).toThrow('Unsupported --lang');
  });
});
