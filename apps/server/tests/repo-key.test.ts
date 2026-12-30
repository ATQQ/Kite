import { describe, expect, it } from 'bun:test';
import { normalizeRepoKey } from '../src/lib/repo-key.js';

describe('normalizeRepoKey', () => {
  it('treats ssh and https as the same repository', () => {
    expect(normalizeRepoKey('git@github.com:Acme/Demo.git')).toBe('github.com/acme/demo');
    expect(normalizeRepoKey('https://www.github.com/acme/demo')).toBe('github.com/acme/demo');
  });
});
