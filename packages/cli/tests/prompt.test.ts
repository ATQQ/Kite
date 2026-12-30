import { describe, expect, it } from 'bun:test';
import { renderAgentPrompt } from '../src/prompt.js';

describe('agent prompt', () => {
  it('points the agent at the follow-up commands', () => {
    const text = renderAgentPrompt(undefined, 'zh');
    expect(text).toContain('kite prompt setup');
    expect(text).toContain('kite prompt deploy');
    expect(text).toContain('kite prompt connect');
  });

  it('prints connect steps without a token value', () => {
    const text = renderAgentPrompt('connect', 'zh');
    expect(text).toContain('kite workspace init');
    expect(text).toContain('kite connect --agent');
    expect(text).not.toContain('wst_');
  });

  it('rejects an unknown topic', () => {
    expect(() => renderAgentPrompt('nope', 'zh')).toThrow('Usage: kite prompt');
  });
});
