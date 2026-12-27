import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { validateSafeTargetUrl, probeAllMonitors } from '../src/index.js';
import { createSqliteD1Adapter, resolveStartupConfig } from '../local-server.mjs';

function extractCookiePair(res) {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

test('目标地址 SSRF 防护与启动安全门禁：拦截云元数据、本机回环、局域网与 IPv4 映射 IPv6', () => {
  assert.equal(validateSafeTargetUrl('https://ruochu.wiki').ok, true);
  assert.equal(validateSafeTargetUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateSafeTargetUrl('http://127.0.0.1:8080').ok, false);
  assert.equal(validateSafeTargetUrl('http://192.168.1.1').ok, false);
  assert.equal(validateSafeTargetUrl('http://[::ffff:127.0.0.1]/').ok, false);
  assert.equal(validateSafeTargetUrl('javascript:alert(1)').ok, false);

  assert.throws(() => resolveStartupConfig({ HOST: '0.0.0.0' }), /拒绝使用默认预览口令/);
});

test('核心巡检逻辑：主站 401 识别为存活、按需工作站离线记为 sleeping 不报警、常驻服务连续 3 次失败防抖生成故障并在恢复后自动闭环', async () => {
  const db = createSqliteD1Adapter(':memory:');
  let fakeNow = 1_700_000_000_000;
  const mockResponses = new Map();
  const webhookEvents = [];

  const env = {
    DB: db,
    MASTER_PASSWORD: 'status-admin-secret',
    IP_MODE: 'local',
    nowFn: () => fakeNow,
    webhookFn: async (_url, payload) => {
      webhookEvents.push(payload);
    },
    probeFn: async (monitor) => {
      if (mockResponses.has(monitor.slug)) {
        return mockResponses.get(monitor.slug);
      }
      return { ok: true, statusCode: 200, latencyMs: 55, tlsDaysLeft: 80, error: null };
    },
  };

  // 主站返回门禁 401
  mockResponses.set('home', { ok: true, statusCode: 401, latencyMs: 42, tlsDaysLeft: 75, error: null });

  await probeAllMonitors(env);

  let statusRes = await worker.fetch(new Request('https://status.ruochu.wiki/api/status'), env);
  assert.equal(statusRes.status, 200);
  let body = await statusRes.json();

  assert.equal(body.overall.state, 'up');
  const homeMon = body.monitors.find((m) => m.slug === 'home');
  assert.equal(homeMon.status, 'up');
  assert.equal(homeMon.last_code, 401);
  assert.equal(body.incidents.length, 0);

  // 登录管理员并开启 Webhook 告警地址
  const loginRes = await worker.fetch(
    new Request('https://status.ruochu.wiki/api/admin/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Requested-With': 'ruochu-status',
      },
      body: JSON.stringify({ password: 'status-admin-secret' }),
    }),
    env
  );
  assert.equal(loginRes.status, 200);
  const cookie = extractCookiePair(loginRes);

  const saveWebhook = await worker.fetch(
    new Request('https://status.ruochu.wiki/api/admin/settings', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'X-Requested-With': 'ruochu-status',
        Cookie: cookie,
      },
      body: JSON.stringify({
        webhook_url: 'https://hook.ruochu.wiki/api/push/rhk_demo',
        webhook_enabled: true,
      }),
    }),
    env
  );
  assert.equal(saveWebhook.status, 200);

  // 模拟常驻服务 link 故障：前 2 次失败仅进入 degraded 防抖，不生成故障事件；第 3 次正式触发 down + Webhook
  mockResponses.set('link', { ok: true, statusCode: 502, latencyMs: 120, tlsDaysLeft: 75, error: null });

  fakeNow += 60_000;
  await probeAllMonitors(env);
  fakeNow += 60_000;
  await probeAllMonitors(env);

  body = await (await worker.fetch(new Request('https://status.ruochu.wiki/api/status'), env)).json();
  assert.equal(body.monitors.find((m) => m.slug === 'link').status, 'degraded');
  assert.equal(body.incidents.length, 0);
  assert.equal(webhookEvents.length, 0);

  fakeNow += 60_000;
  await probeAllMonitors(env);
  body = await (await worker.fetch(new Request('https://status.ruochu.wiki/api/status'), env)).json();
  assert.equal(body.monitors.find((m) => m.slug === 'link').status, 'down');
  assert.equal(body.overall.state, 'down');
  assert.equal(body.incidents.length, 1);
  assert.equal(body.incidents[0].status, 'open');
  assert.equal(webhookEvents.length, 1);
  assert.equal(webhookEvents[0].event, 'incident.opened');

  // link 恢复 200 后，故障自动标记为 resolved 并推送恢复通知
  mockResponses.set('link', { ok: true, statusCode: 200, latencyMs: 65, tlsDaysLeft: 75, error: null });
  fakeNow += 180_000;
  await probeAllMonitors(env);

  body = await (await worker.fetch(new Request('https://status.ruochu.wiki/api/status'), env)).json();
  assert.equal(body.monitors.find((m) => m.slug === 'link').status, 'up');
  assert.equal(body.overall.state, 'up');
  assert.equal(body.incidents[0].status, 'resolved');
  assert.equal(webhookEvents.length, 2);
  assert.equal(webhookEvents[1].event, 'incident.resolved');
});

test('管理员登录防爆破：连续 5 次错误锁定 15 分钟且 IPv6 /64 防绕过', async () => {
  const db = createSqliteD1Adapter(':memory:');
  let fakeNow = 1_700_000_000_000;
  const env = {
    DB: db,
    MASTER_PASSWORD: 'strong-status-pass',
    IP_MODE: 'cloudflare',
    nowFn: () => fakeNow,
  };

  for (let i = 1; i <= 5; i++) {
    const res = await worker.fetch(
      new Request('https://status.ruochu.wiki/api/admin/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Requested-With': 'ruochu-status',
          'CF-Connecting-IP': `2001:db8:1234:5678::${i}`,
        },
        body: JSON.stringify({ password: 'bad' }),
      }),
      env
    );
    assert.equal(res.status, i < 5 ? 401 : 429);
  }

  const stillLocked = await worker.fetch(
    new Request('https://status.ruochu.wiki/api/admin/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Requested-With': 'ruochu-status',
        'CF-Connecting-IP': '2001:db8:1234:5678::abcd',
      },
      body: JSON.stringify({ password: 'strong-status-pass' }),
    }),
    env
  );
  assert.equal(stillLocked.status, 429);
});

test('按需工作站离线记为 sleeping，不报警', async () => {
  const db = createSqliteD1Adapter(':memory:');
  const env = {
    DB: db,
    MASTER_PASSWORD: 'status-admin-secret',
    IP_MODE: 'local',
    probeFn: async (monitor) => {
      if (monitor.slug === 'bench') {
        return { ok: false, statusCode: null, latencyMs: 120, tlsDaysLeft: null, error: '网络连接失败' };
      }
      return { ok: true, statusCode: 200, latencyMs: 40, tlsDaysLeft: 80, error: null };
    },
  };

  const loginRes = await worker.fetch(
    new Request('https://status.ruochu.wiki/api/admin/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Requested-With': 'ruochu-status',
      },
      body: JSON.stringify({ password: 'status-admin-secret' }),
    }),
    env
  );
  assert.equal(loginRes.status, 200);
  const cookie = extractCookiePair(loginRes);

  const created = await worker.fetch(
    new Request('https://status.ruochu.wiki/api/admin/monitors', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Requested-With': 'ruochu-status',
        Cookie: cookie,
      },
      body: JSON.stringify({
        slug: 'bench',
        name: '按需示例',
        url: 'https://example.com',
        mode: 'ondemand',
        accepted_codes: '200',
      }),
    }),
    env
  );
  assert.equal(created.status, 201);

  await probeAllMonitors(env);
  const body = await (await worker.fetch(new Request('https://status.ruochu.wiki/api/status'), env)).json();
  assert.equal(body.monitors.find((m) => m.slug === 'bench').status, 'sleeping');
  assert.equal(body.incidents.length, 0);
});
