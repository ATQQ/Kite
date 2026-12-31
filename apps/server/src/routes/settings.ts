import { Elysia, t } from 'elysia';
import { db } from '../db/index.js';
import fs from 'node:fs/promises';
import { writeAudit, diffFields } from '../lib/audit.js';
import { sendTestWebhook } from '../lib/webhook.js';
import {
  getAdminTokenEnvPath,
  syncAdminTokenEnvCache,
  verifyAdminToken,
  verifyAdminTokenValue,
  validateAdminTokenStrength,
  validateDeployTokenStrength,
  loginGuard,
  loginFailure,
  loginSuccess,
  pickClientKey,
} from '../lib/auth.js';

const serverStartTime = Date.now();

let serverVersion = process.env.KITE_SERVER_VERSION;
if (!serverVersion) {
  try {
    const pkg = JSON.parse(await fs.readFile(new URL('../../package.json', import.meta.url), 'utf-8'));
    serverVersion = pkg.version;
  } catch {
    serverVersion = '0.0.0';
  }
}

export const settingsRoutes = new Elysia()
  .get('/api/settings', async ({ headers, set }) => {
    if (!verifyAdminToken(headers)) { set.status = 401; return { error: 'Unauthorized' }; }
    const all = await db.settings.getAll();
    return all;
  })
  .put('/api/settings', async ({ headers, body, set }) => {
    if (!verifyAdminToken(headers)) { set.status = 401; return { error: 'Unauthorized' }; }
    const allowed = ['webhook_url', 'webhook_events', 'default_deploy_path', 'max_upload_size', 'global_deploy_token', 'artifact_keep_n', 'deployment_stuck_threshold_min'];
    const beforeAll = await db.settings.getAll();
    const entries: Record<string, string> = {};
    for (const [key, value] of Object.entries(body)) {
      if (allowed.includes(key)) {
        entries[key] = String(value);
      }
    }
    if (Object.prototype.hasOwnProperty.call(entries, 'global_deploy_token')) {
      const result = validateDeployTokenStrength(entries.global_deploy_token);
      if (!result.ok) {
        set.status = 400;
        return { error: `global_deploy_token 强度不足：${result.reason}` };
      }
    }
    if (Object.prototype.hasOwnProperty.call(entries, 'deployment_stuck_threshold_min')) {
      const n = Number(entries.deployment_stuck_threshold_min);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 1440) {
        set.status = 400;
        return { error: 'deployment_stuck_threshold_min 必须为 1~1440 之间的整数（分钟）' };
      }
      entries.deployment_stuck_threshold_min = String(n);
    }
    await db.settings.setMany(entries);
    const afterAll = await db.settings.getAll();
    const changedKeys = Object.keys(entries);
    const diff = diffFields(beforeAll as any, afterAll as any, changedKeys);
    if (Object.keys(diff.after).length > 0) {
      await writeAudit({ headers }, {
        action: 'settings.update',
        targetType: 'settings',
        before: diff.before,
        after: diff.after,
        summary: `更新系统设置：${Object.keys(diff.after).join(', ')}`,
      });
    }
    return { success: true, message: 'Settings updated' };
  }, {
    body: t.Object({
      webhook_url: t.Optional(t.String()),
      webhook_events: t.Optional(t.String()),
      default_deploy_path: t.Optional(t.String()),
      max_upload_size: t.Optional(t.String()),
      global_deploy_token: t.Optional(t.String()),
      artifact_keep_n: t.Optional(t.String()),
      deployment_stuck_threshold_min: t.Optional(t.String()),
    })
  })
  .post('/api/settings/token', async ({ headers, body, set }) => {
    if (!verifyAdminToken(headers)) { set.status = 401; return { error: 'Unauthorized' }; }
    const clientKey = pickClientKey(headers as Record<string, string | undefined>);
    const guard = await loginGuard(clientKey);
    if (guard.locked) {
      const retrySec = Math.ceil(guard.retryAfterMs / 1000);
      set.status = 429;
      if (!set.headers) set.headers = {};
      set.headers['Retry-After'] = String(retrySec);
      return { error: `Too many attempts, please retry after ${retrySec}s` };
    }
    const { oldToken, newToken } = body;
    if (!verifyAdminTokenValue(oldToken)) {
      loginFailure(clientKey);
      await writeAudit({ headers }, {
        action: 'admin_token.change',
        targetType: 'admin_token',
        summary: '修改 Admin Token 失败（旧 Token 不正确）',
        status: 'failed',
        errorMessage: '旧 Token 不正确',
      });
      set.status = 400;
      return { error: '旧 Token 不正确' };
    }
    loginSuccess(clientKey);
    const strength = validateAdminTokenStrength(newToken);
    if (!strength.ok) {
      set.status = 400;
      return { error: `新 Token 强度不足：${strength.reason}` };
    }
    // Update .env.local
    const envPath = getAdminTokenEnvPath();
    let envContent = '';
    let existed = true;
    try {
      envContent = await fs.readFile(envPath, 'utf-8');
    } catch {
      envContent = '';
      existed = false;
    }
    const rawLines = envContent ? envContent.split(/\r?\n/) : [];
    while (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop();
    const filtered = rawLines.filter((line) => !/^\s*(?:export\s+)?ADMIN_TOKEN\s*=/.test(line));
    filtered.push(`ADMIN_TOKEN=${newToken}`);
    await fs.writeFile(envPath, `${filtered.join('\n')}\n`, existed ? undefined : { mode: 0o600 });
    // Update runtime env & cache
    syncAdminTokenEnvCache(newToken, envPath);
    await writeAudit({ headers }, {
      action: 'admin_token.change',
      targetType: 'admin_token',
      before: { adminToken: '****' },
      after: { adminToken: '****' },
      summary: '修改 Admin Token',
    });
    return { success: true, message: 'Token 已更新，下次登录请使用新 Token' };
  }, {
    body: t.Object({
      oldToken: t.String(),
      newToken: t.String(),
    })
  })
  .get('/api/settings/status', async ({ headers, set }) => {
    if (!verifyAdminToken(headers)) { set.status = 401; return { error: 'Unauthorized' }; }
    const projects = await db.projects.findAll();
    const deployments = await db.deployments.findAll();
    const successCount = deployments.filter(d => d.status === 'success').length;
    const failedCount = deployments.filter(d => d.status === 'failed').length;
    const uptimeMs = Date.now() - serverStartTime;
    const uptimeHours = Math.floor(uptimeMs / 3600000);
    const uptimeMinutes = Math.floor((uptimeMs % 3600000) / 60000);
    return {
      version: serverVersion,
      uptime: uptimeHours > 0 ? `${uptimeHours}h ${uptimeMinutes}m` : `${uptimeMinutes}m`,
      projectCount: projects.length,
      deploymentCount: deployments.length,
      successCount,
      failedCount,
      successRate: deployments.length > 0 ? Math.round((successCount / deployments.length) * 100) : 0,
    };
  })
  .post('/api/settings/webhook-test', async ({ headers, set }) => {
    if (!verifyAdminToken(headers)) { set.status = 401; return { error: 'Unauthorized' }; }
    const result = await sendTestWebhook();
    if (result.skipped === 'no_url') {
      set.status = 400;
      return { success: false, error: 'webhook_url 未配置，请先在设置中保存 Webhook URL' };
    }
    return {
      success: result.success,
      statusCode: result.statusCode,
      durationMs: result.durationMs,
      attempts: result.attempts,
      error: result.error,
    };
  });
