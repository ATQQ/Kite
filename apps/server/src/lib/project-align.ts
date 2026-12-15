import { randomUUID } from 'node:crypto';
import { db } from '../db/index.js';
import { normalizeRepoKey } from './repo-key.js';

export async function alignProject(input: {
  repoKey: string;
  name?: string | null;
  deployPath?: string | null;
}) {
  const repoKey = normalizeRepoKey(input.repoKey);
  if (!repoKey) {
    const error = new Error('无法识别 git remote') as Error & { status?: number };
    error.status = 400;
    throw error;
  }
  const existing = await db.projects.findByRepoKey(repoKey);
  if (existing) return { project: existing, created: false, repoKey };

  const all = await db.projects.findAll();
  const baseName = (input.name || repoKey.split('/').pop() || 'repo').trim() || 'repo';
  let name = baseName;
  if (all.some((project) => project.name === name)) {
    name = `${baseName}-${repoKey.slice(-6).replace(/[^a-z0-9]/g, '') || 'repo'}`;
  }
  let deployPath = (input.deployPath || '').trim() || `repo:${repoKey}`;
  if (all.some((project) => project.deployPath === deployPath)) {
    deployPath = `repo:${repoKey}`;
  }
  const project = await db.projects.create({
    id: `proj_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
    name,
    description: `Aligned from ${repoKey}`,
    deployPath,
    token: `kt_${randomUUID().replace(/-/g, '')}`,
    repoKey,
  });
  return { project, created: true, repoKey };
}
