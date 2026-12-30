import { randomUUID } from 'node:crypto';
import { db } from '../db/index.js';
import { normalizeRepoKey } from './repo-key.js';

async function defaultAlignDeployPath(projectId: string, taken: string[]) {
  const settings = await db.settings.getAll();
  const base = String(settings.default_deploy_path || '.deployments').trim().replace(/\/+$/, '') || '.deployments';
  let deployPath = `${base}/${projectId}`;
  if (taken.includes(deployPath)) deployPath = `${base}/${projectId}-${randomUUID().replace(/-/g, '').slice(0, 6)}`;
  return deployPath;
}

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
  const id = `proj_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const project = await db.projects.create({
    id,
    name,
    description: `Aligned from ${repoKey}`,
    deployPath: await defaultAlignDeployPath(id, all.map((item) => item.deployPath)),
    token: `kt_${randomUUID().replace(/-/g, '')}`,
    repoKey,
  });
  return { project, created: true, repoKey };
}
