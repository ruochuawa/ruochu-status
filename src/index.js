import { renderDashboardHtml } from './ui.js';

const MAX_BODY_BYTES = 256 * 1024;
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = 'ruochu_status_session';

export const DEFAULT_MONITORS = [
  {
    slug: 'home',
    name: '个人主页与三维展厅',
    url: 'https://ruochu.wiki',
    mode: 'always',
    accepted_codes: '200,401',
    sort_order: 10,
  },
  {
    slug: 'lab',
    name: '通信与信号交互实验室',
    url: 'https://lab.ruochu.wiki',
    mode: 'always',
    accepted_codes: '200',
    sort_order: 40,
  },
  {
    slug: 'link',
    name: '短链与零知识密信',
    url: 'https://link.ruochu.wiki',
    mode: 'always',
    accepted_codes: '200',
    sort_order: 50,
  },
  {
    slug: 'rf',
    name: '射频阻抗匹配实验室',
    url: 'https://rf.ruochu.wiki',
    mode: 'always',
    accepted_codes: '200',
    sort_order: 55,
  },
  {
    slug: 'logic',
    name: '数字逻辑与协议分析台',
    url: 'https://logic.ruochu.wiki',
    mode: 'always',
    accepted_codes: '200',
    sort_order: 56,
  },
  {
    slug: 'hook',
    name: '硬件遥测与推送中枢',
    url: 'https://hook.ruochu.wiki',
    mode: 'always',
    accepted_codes: '200',
    sort_order: 57,
  },
];

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS monitors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'always',
    accepted_codes TEXT NOT NULL DEFAULT '200',
    timeout_ms INTEGER NOT NULL DEFAULT 8000,
    slow_ms INTEGER NOT NULL DEFAULT 1500,
    fail_threshold INTEGER NOT NULL DEFAULT 3,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 100,
    status TEXT NOT NULL DEFAULT 'unknown',
    consec_fails INTEGER NOT NULL DEFAULT 0,
    last_code INTEGER,
    last_latency_ms INTEGER,
    tls_days_left INTEGER,
    last_checked_at INTEGER,
    last_error TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS heartbeats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    monitor_id INTEGER NOT NULL,
    checked_at INTEGER NOT NULL,
    ok INTEGER NOT NULL,
    state TEXT NOT NULL,
    status_code INTEGER,
    latency_ms INTEGER,
    tls_days_left INTEGER,
    error TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_heartbeats_monitor_time ON heartbeats (monitor_id, checked_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS daily_stats (
    monitor_id INTEGER NOT NULL,
    day_key TEXT NOT NULL,
    total_checks INTEGER NOT NULL DEFAULT 0,
    ok_checks INTEGER NOT NULL DEFAULT 0,
    latency_sum_ms INTEGER NOT NULL DEFAULT 0,
    latency_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (monitor_id, day_key)
  )`,
  `CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    monitor_id INTEGER NOT NULL,
    monitor_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    started_at INTEGER NOT NULL,
    resolved_at INTEGER,
    duration_sec INTEGER,
    summary TEXT NOT NULL,
    last_error TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_incidents_started ON incidents (started_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS login_attempts (
    ip_key TEXT PRIMARY KEY,
    fails INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
];

const initializedDbs = new WeakSet();

function getNow(env) {
  return typeof env?.nowFn === 'function' ? Number(env.nowFn()) : Date.now();
}

function getDayKey(tsMs) {
  return new Date(tsMs).toISOString().slice(0, 10);
}

export async function ensureSchemaAndDefaults(env) {
  const db = env.DB;
  if (!db) throw new Error('未绑定数据库实例 (DB)');
  if (initializedDbs.has(db)) return;

  for (const sql of SCHEMA_STATEMENTS) {
    await db.prepare(sql).run();
  }

  if (env.AUTO_SEED_TARGETS !== '0') {
    const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM monitors').first();
    const cnt = Number(countRow?.cnt || 0);
    if (cnt === 0) {
      const now = getNow(env);
      const slowDefault = Math.max(200, Number(env.SLOW_THRESHOLD_MS || 1500));
      for (const item of DEFAULT_MONITORS) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO monitors
              (slug, name, url, mode, accepted_codes, timeout_ms, slow_ms, fail_threshold, enabled, sort_order, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 8000, ?6, 3, 1, ?7, 'unknown', ?8)`
          )
          .bind(item.slug, item.name, item.url, item.mode, item.accepted_codes, slowDefault, item.sort_order, now)
          .run();
      }
    }
  }

  initializedDbs.add(db);
}

function randomHex(byteLen = 32) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    out += buf[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function sha256Bytes(input) {
  const data = new TextEncoder().encode(String(input));
  const hash = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(hash);
}

async function sha256Hex(input) {
  const bytes = await sha256Bytes(input);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function timingSafePasswordEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = ha.length ^ hb.length;
  for (let i = 0; i < ha.length && i < hb.length; i++) {
    diff |= ha[i] ^ hb[i];
  }
  return diff === 0;
}

export function parseIpv6Groups(raw) {
  let addr = String(raw || '').trim().toLowerCase();
  if (addr.startsWith('[') && addr.endsWith(']')) addr = addr.slice(1, -1);
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);
  if (!addr || !addr.includes(':')) return null;

  // Handle trailing dotted IPv4 inside IPv6 (e.g. ::ffff:127.0.0.1)
  const lastColon = addr.lastIndexOf(':');
  const tail = addr.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4Octets(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dblParts = addr.split('::');
  if (dblParts.length > 2) return null;

  const left = dblParts[0] ? dblParts[0].split(':') : [];
  const right = dblParts.length === 2 && dblParts[1] ? dblParts[1].split(':') : [];

  if (dblParts.length === 1 && left.length !== 8) return null;
  if (dblParts.length === 2 && left.length + right.length > 7) return null;

  const missing = 8 - (left.length + right.length);
  const full = [...left, ...Array(dblParts.length === 2 ? missing : 0).fill('0'), ...right];
  if (full.length !== 8) return null;

  const groups = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function parseIpv4Octets(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const octets = [];
  for (let i = 1; i <= 4; i++) {
    const part = m[i];
    if (part.length > 1 && part.startsWith('0')) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets;
}

function checkIpv4Safety(octets, allowLocal) {
  const [a, b] = octets;
  // Always disallow cloud metadata link-local, 0.0.0.0/8, and multicast/reserved
  if (a === 169 && b === 254) {
    return { ok: false, error: '禁止访问云元数据与链路本地地址 (169.254.0.0/16)' };
  }
  if (a === 0 || a >= 224) {
    return { ok: false, error: '禁止访问保留或组播地址段' };
  }
  if (!allowLocal) {
    if (a === 127) return { ok: false, error: '禁止探测本机回环地址 (127.0.0.0/8)' };
    if (a === 10) return { ok: false, error: '禁止探测内网私有地址 (10.0.0.0/8)' };
    if (a === 172 && b >= 16 && b <= 31) return { ok: false, error: '禁止探测内网私有地址 (172.16.0.0/12)' };
    if (a === 192 && b === 168) return { ok: false, error: '禁止探测内网私有地址 (192.168.0.0/16)' };
    if (a === 100 && b >= 64 && b <= 127) return { ok: false, error: '禁止探测运营商级内网地址 (100.64.0.0/10)' };
    if (a === 192 && b === 0) return { ok: false, error: '禁止探测保留地址段 (192.0.0.0/16)' };
    if (a === 198 && (b === 18 || b === 19)) return { ok: false, error: '禁止探测基准测试保留网段 (198.18.0.0/15)' };
  }
  return { ok: true };
}

export function validateSafeTargetUrl(rawUrl, allowLocal = false) {
  const str = String(rawUrl || '').trim();
  if (!str) return { ok: false, error: '地址不能为空' };
  if (str.length > 1024) return { ok: false, error: '地址长度不能超过 1024 个字符' };

  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    return { ok: false, error: '地址格式无效，请输入完整的 http:// 或 https:// 网址' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: '仅允许 http:// 或 https:// 协议地址' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: '地址中不允许包含凭据信息' };
  }

  let host = parsed.hostname.toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host) return { ok: false, error: '地址缺少有效主机名' };

  // IPv6 check
  if (host.startsWith('[') && host.endsWith(']')) {
    const groups = parseIpv6Groups(host);
    if (!groups) return { ok: false, error: 'IPv6 地址格式无效' };
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
    const isAllZero = groups.every((g) => g === 0);
    if (isAllZero) return { ok: false, error: '禁止访问未指定地址 (::)' };
    if ((g0 & 0xffc0) === 0xfe80) return { ok: false, error: '禁止访问链路本地 IPv6 地址 (fe80::/10)' };
    if ((g0 & 0xff00) === 0xff00) return { ok: false, error: '禁止访问组播 IPv6 地址' };

    // Embedded IPv4 in ::ffff:0:0/96, ::/96, or 64:ff9b::/96
    const isV4Mapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0);
    const isNat64 = g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
    if (isV4Mapped || isNat64) {
      const v4Check = checkIpv4Safety([(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff], allowLocal);
      if (!v4Check.ok) return v4Check;
    }

    if (!allowLocal) {
      const isLoopback = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1;
      if (isLoopback) return { ok: false, error: '禁止探测本机回环地址 (::1)' };
      if ((g0 & 0xfe00) === 0xfc00) return { ok: false, error: '禁止探测内网唯一本地地址 (fc00::/7)' };
      if (g0 === 0x2001 && g1 === 0x0db8) return { ok: false, error: '禁止探测文档示例保留地址 (2001:db8::/32)' };
    }
    return { ok: true, url: parsed.toString() };
  }

  // IPv4 check
  const v4 = parseIpv4Octets(host);
  if (v4) {
    const check = checkIpv4Safety(v4, allowLocal);
    if (!check.ok) return check;
    return { ok: true, url: parsed.toString() };
  }

  // Block weird numeric/hex hostnames that failed strict dotted-decimal IPv4
  const labels = host.split('.');
  const lastLabel = labels[labels.length - 1];
  if (/^\d+$/.test(lastLabel) || /^0x[0-9a-f]+$/i.test(lastLabel)) {
    return { ok: false, error: '禁止使用非标准数值编码的 IP 地址' };
  }

  // Always block cloud metadata hostnames
  if (host === 'metadata.google.internal' || host === 'metadata' || host === 'instance-data') {
    return { ok: false, error: '禁止访问云主机内部元数据域名' };
  }

  if (!allowLocal) {
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa') ||
      host.endsWith('.lan') ||
      host.endsWith('.intranet') ||
      labels.length < 2
    ) {
      return { ok: false, error: '禁止探测本机或局域网内部域名' };
    }
  }

  return { ok: true, url: parsed.toString() };
}

export function getClientRateKey(request, env) {
  const mode = String(env?.IP_MODE || 'local').toLowerCase();
  let rawIp = '';
  if (mode === 'cloudflare') {
    rawIp = request.headers.get('CF-Connecting-IP') || '';
  } else if (mode === 'caddy') {
    const xff = request.headers.get('X-Forwarded-For') || '';
    if (xff) {
      const hops = xff
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      rawIp = hops[hops.length - 1] || '';
    }
    if (!rawIp) rawIp = request.headers.get('X-Real-IP') || '';
  } else {
    rawIp = request.headers.get('X-Local-Remote-Addr') || '127.0.0.1';
  }

  let ip = String(rawIp || '0.0.0.0').trim();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  const mappedMatch = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(ip);
  if (mappedMatch) {
    const v4 = parseIpv4Octets(mappedMatch[1]);
    if (v4) return `v4:${v4.join('.')}`;
  }

  const v4 = parseIpv4Octets(ip);
  if (v4) return `v4:${v4.join('.')}`;

  const v6 = parseIpv6Groups(ip);
  if (v6) {
    const prefix = v6
      .slice(0, 4)
      .map((g) => g.toString(16).padStart(4, '0'))
      .join(':');
    return `v6:${prefix}/64`;
  }

  return `raw:${ip.slice(0, 64)}`;
}

export function parseAcceptedCodes(raw) {
  const parts = String(raw || '')
    .split(/[\s,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const set = new Set();
  for (const p of parts) {
    if (!/^\d{3}$/.test(p)) return null;
    const code = Number(p);
    if (code < 100 || code > 599) return null;
    set.add(code);
  }
  return Array.from(set);
}

function formatDurationChinese(sec) {
  const s = Math.max(1, Math.round(Number(sec || 0)));
  if (s < 60) return `${s} 秒`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

async function defaultFetchProbe(monitor) {
  const timeoutMs = Math.max(1000, Math.min(30000, Number(monitor.timeout_ms || 8000)));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(monitor.url, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'RuochuStatusMonitor/1.0',
        Accept: 'text/html,application/json,*/*;q=0.8',
      },
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    return {
      ok: true,
      statusCode: res.status,
      latencyMs,
      tlsDaysLeft: null,
      error: null,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    const isAbort = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      ok: false,
      statusCode: null,
      latencyMs,
      tlsDaysLeft: null,
      error: isAbort ? '探测超时' : '网络连接失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getWebhookConfig(db) {
  const { results } = await db
    .prepare(`SELECT key, value FROM settings WHERE key IN ('webhook_url', 'webhook_enabled')`)
    .all();
  let webhookUrl = '';
  let webhookEnabled = true;
  for (const r of results || []) {
    if (r.key === 'webhook_url') webhookUrl = r.value || '';
    if (r.key === 'webhook_enabled') webhookEnabled = r.value !== '0';
  }
  return { webhookUrl: webhookUrl.trim(), webhookEnabled };
}

async function dispatchWebhookIfConfigured(env, payload) {
  try {
    const { webhookUrl, webhookEnabled } = await getWebhookConfig(env.DB);
    if (!webhookEnabled || !webhookUrl) return false;
    const allowLocal = env.ALLOW_LOCAL_TARGETS === '1';
    const check = validateSafeTargetUrl(webhookUrl, allowLocal);
    if (!check.ok) return false;

    if (typeof env.webhookFn === 'function') {
      await env.webhookFn(webhookUrl, payload);
      return true;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      await fetch(webhookUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'User-Agent': 'RuochuStatusWebhook/1.0',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    return true;
  } catch {
    return false;
  }
}

export async function probeSingleMonitor(monitor, env) {
  const db = env.DB;
  const now = getNow(env);
  const allowLocal = env.ALLOW_LOCAL_TARGETS === '1';

  const urlCheck = validateSafeTargetUrl(monitor.url, allowLocal);
  let rawResult;
  if (!urlCheck.ok) {
    rawResult = {
      ok: false,
      statusCode: null,
      latencyMs: null,
      tlsDaysLeft: null,
      error: urlCheck.error,
    };
  } else if (typeof env.probeFn === 'function') {
    rawResult = await env.probeFn(monitor, env);
  } else {
    rawResult = await defaultFetchProbe(monitor);
  }

  const statusCode =
    rawResult && rawResult.statusCode !== undefined && rawResult.statusCode !== null
      ? Number(rawResult.statusCode)
      : null;
  const latencyMs =
    rawResult && rawResult.latencyMs !== undefined && rawResult.latencyMs !== null
      ? Math.max(0, Math.round(Number(rawResult.latencyMs)))
      : null;
  const tlsDaysLeft =
    rawResult && rawResult.tlsDaysLeft !== undefined && rawResult.tlsDaysLeft !== null
      ? Math.floor(Number(rawResult.tlsDaysLeft))
      : monitor.tls_days_left ?? null;

  const acceptedList = parseAcceptedCodes(monitor.accepted_codes) || [200];
  const acceptedSet = new Set(acceptedList);
  const isAccepted = Boolean(rawResult?.ok && statusCode !== null && acceptedSet.has(statusCode));

  const slowMs = Math.max(100, Number(monitor.slow_ms || 1500));
  const failThreshold = Math.max(1, Number(monitor.fail_threshold || 3));
  const isOnDemand = monitor.mode === 'ondemand';

  let nextStatus = 'up';
  let hbState = 'up';
  let hbOk = 1;
  let nextConsecFails = 0;
  let failureReason = null;

  if (isAccepted) {
    nextConsecFails = 0;
    const isSlow = latencyMs !== null && latencyMs >= slowMs;
    nextStatus = isSlow ? 'degraded' : 'up';
    hbState = isSlow ? 'slow' : 'up';
    hbOk = 1;

    // Resolve open incident if any exists
    if (!isOnDemand) {
      const openInc = await db
        .prepare(`SELECT id, started_at FROM incidents WHERE monitor_id = ?1 AND status = 'open' ORDER BY id DESC LIMIT 1`)
        .bind(monitor.id)
        .first();
      if (openInc) {
        const durationSec = Math.max(1, Math.floor((now - Number(openInc.started_at)) / 1000));
        const humanDur = formatDurationChinese(durationSec);
        const summary = `服务已恢复正常，历时 ${humanDur}`;
        await db
          .prepare(
            `UPDATE incidents
             SET status = 'resolved', resolved_at = ?1, duration_sec = ?2, summary = ?3
             WHERE id = ?4`
          )
          .bind(now, durationSec, summary, openInc.id)
          .run();

        await dispatchWebhookIfConfigured(env, {
          event: 'incident.resolved',
          service: {
            id: monitor.id,
            slug: monitor.slug,
            name: monitor.name,
            url: monitor.url,
            mode: monitor.mode,
          },
          status: nextStatus,
          status_code: statusCode,
          latency_ms: latencyMs,
          duration_sec: durationSec,
          summary,
          timestamp: now,
        });
      }
    }
  } else {
    nextConsecFails = Number(monitor.consec_fails || 0) + 1;
    failureReason = statusCode !== null ? `HTTP ${statusCode}` : String(rawResult?.error || '连接超时或无响应');
    hbOk = 0;

    if (isOnDemand) {
      // On-demand local workstation services enter calm 'sleeping' state without outage incidents or webhook alerts
      nextStatus = 'sleeping';
      hbState = 'sleeping';
    } else if (nextConsecFails < failThreshold) {
      // 3-strike debounce: transient failure marks amber retry/degraded without firing false-positive outage alerts
      nextStatus = monitor.status === 'down' ? 'down' : 'degraded';
      hbState = 'retry';
    } else {
      nextStatus = 'down';
      hbState = 'down';

      const openInc = await db
        .prepare(`SELECT id FROM incidents WHERE monitor_id = ?1 AND status = 'open' ORDER BY id DESC LIMIT 1`)
        .bind(monitor.id)
        .first();

      if (!openInc) {
        const summary = `服务连续 ${nextConsecFails} 次探测失败，进入异常状态（${failureReason}）`;
        await db
          .prepare(
            `INSERT INTO incidents (monitor_id, monitor_name, status, started_at, summary, last_error)
             VALUES (?1, ?2, 'open', ?3, ?4, ?5)`
          )
          .bind(monitor.id, monitor.name, now, summary, failureReason)
          .run();

        await dispatchWebhookIfConfigured(env, {
          event: 'incident.opened',
          service: {
            id: monitor.id,
            slug: monitor.slug,
            name: monitor.name,
            url: monitor.url,
            mode: monitor.mode,
          },
          status: 'down',
          consecutive_failures: nextConsecFails,
          status_code: statusCode,
          error: failureReason,
          summary,
          timestamp: now,
        });
      } else {
        await db
          .prepare(`UPDATE incidents SET last_error = ?1 WHERE id = ?2`)
          .bind(failureReason, openInc.id)
          .run();
      }
    }
  }

  await db
    .prepare(
      `UPDATE monitors
       SET status = ?1,
           consec_fails = ?2,
           last_code = ?3,
           last_latency_ms = ?4,
           tls_days_left = ?5,
           last_checked_at = ?6,
           last_error = ?7
       WHERE id = ?8`
    )
    .bind(
      nextStatus,
      nextConsecFails,
      statusCode,
      isAccepted ? latencyMs : latencyMs,
      tlsDaysLeft,
      now,
      failureReason,
      monitor.id
    )
    .run();

  await db
    .prepare(
      `INSERT INTO heartbeats (monitor_id, checked_at, ok, state, status_code, latency_ms, tls_days_left, error)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
    )
    .bind(
      monitor.id,
      now,
      hbOk,
      hbState,
      statusCode,
      isAccepted ? latencyMs : null,
      tlsDaysLeft,
      failureReason
    )
    .run();

  const dayKey = getDayKey(now);
  const latAdd = isAccepted && latencyMs !== null ? latencyMs : 0;
  const latCnt = isAccepted && latencyMs !== null ? 1 : 0;
  await db
    .prepare(
      `INSERT INTO daily_stats (monitor_id, day_key, total_checks, ok_checks, latency_sum_ms, latency_count)
       VALUES (?1, ?2, 1, ?3, ?4, ?5)
       ON CONFLICT(monitor_id, day_key) DO UPDATE SET
         total_checks = daily_stats.total_checks + 1,
         ok_checks = daily_stats.ok_checks + ?3,
         latency_sum_ms = daily_stats.latency_sum_ms + ?4,
         latency_count = daily_stats.latency_count + ?5`
    )
    .bind(monitor.id, dayKey, hbOk, latAdd, latCnt)
    .run();

  // Keep heartbeats bounded per monitor (retain latest 120 rows)
  await db
    .prepare(
      `DELETE FROM heartbeats
       WHERE monitor_id = ?1
         AND id NOT IN (
           SELECT id FROM heartbeats WHERE monitor_id = ?1 ORDER BY checked_at DESC, id DESC LIMIT 120
         )`
    )
    .bind(monitor.id)
    .run();

  return {
    id: monitor.id,
    slug: monitor.slug,
    status: nextStatus,
    statusCode,
    latencyMs: isAccepted ? latencyMs : null,
    tlsDaysLeft,
    consecFails: nextConsecFails,
  };
}

export async function probeAllMonitors(env, onlyMonitorId = null) {
  await ensureSchemaAndDefaults(env);
  const db = env.DB;

  let query = `SELECT * FROM monitors WHERE enabled = 1 ORDER BY sort_order ASC, id ASC`;
  let stmt = db.prepare(query);
  if (onlyMonitorId !== null) {
    stmt = db.prepare(`SELECT * FROM monitors WHERE id = ?1`);
    stmt = stmt.bind(Number(onlyMonitorId));
  }
  const { results } = await stmt.all();
  const monitors = results || [];

  const outcomes = [];
  for (const m of monitors) {
    const res = await probeSingleMonitor(m, env);
    outcomes.push(res);
  }

  // Prune expired sessions and stale login lockouts occasionally
  const now = getNow(env);
  await db.prepare(`DELETE FROM sessions WHERE expires_at <= ?1`).bind(now).run();
  await db
    .prepare(`DELETE FROM login_attempts WHERE locked_until <= ?1 AND (?1 - updated_at) > ?2`)
    .bind(now, LOGIN_LOCK_MS)
    .run();

  return outcomes;
}

async function buildPublicStatusPayload(env) {
  await ensureSchemaAndDefaults(env);
  const db = env.DB;
  const now = getNow(env);
  const cutoffDay = getDayKey(now - 29 * 86400000);

  const [monitorsRes, statsRes, incidentsRes] = await Promise.all([
    db.prepare(`SELECT * FROM monitors ORDER BY CASE WHEN mode = 'always' THEN 0 ELSE 1 END, sort_order ASC, id ASC`).all(),
    db
      .prepare(
        `SELECT monitor_id,
                SUM(total_checks) AS total_checks,
                SUM(ok_checks) AS ok_checks,
                SUM(latency_sum_ms) AS latency_sum_ms,
                SUM(latency_count) AS latency_count
         FROM daily_stats
         WHERE day_key >= ?1
         GROUP BY monitor_id`
      )
      .bind(cutoffDay)
      .all(),
    db
      .prepare(
        `SELECT id, monitor_id, monitor_name, status, started_at, resolved_at, duration_sec, summary
         FROM incidents
         ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, started_at DESC, id DESC
         LIMIT 30`
      )
      .all(),
  ]);

  const statsMap = new Map();
  for (const row of statsRes.results || []) {
    statsMap.set(Number(row.monitor_id), row);
  }

  const publicMonitors = [];
  let alwaysTotal = 0;
  let alwaysUp = 0;
  let alwaysDown = 0;
  let alwaysDegraded = 0;
  let alwaysChecked = 0;
  let alwaysChecksSum = 0;
  let alwaysOkSum = 0;
  let alwaysLatList = [];

  let ondemandTotal = 0;
  let ondemandUp = 0;

  for (const m of monitorsRes.results || []) {
    const hbRes = await db
      .prepare(
        `SELECT checked_at, ok, state, status_code, latency_ms
         FROM heartbeats
         WHERE monitor_id = ?1
         ORDER BY checked_at DESC, id DESC
         LIMIT 60`
      )
      .bind(m.id)
      .all();

    const heartbeats = (hbRes.results || []).reverse().map((h) => ({
      t: Number(h.checked_at),
      ok: Number(h.ok) === 1,
      state: h.state,
      code: h.status_code !== null ? Number(h.status_code) : null,
      ms: h.latency_ms !== null ? Number(h.latency_ms) : null,
    }));

    const sparkline = heartbeats
      .filter((h) => h.ms !== null && h.ms >= 0)
      .map((h) => h.ms);

    const st = statsMap.get(Number(m.id));
    const totalChecks = Number(st?.total_checks || 0);
    const okChecks = Number(st?.ok_checks || 0);
    const uptimePct =
      totalChecks > 0 ? Number(((okChecks / totalChecks) * 100).toFixed(2)) : null;

    const effectiveStatus = Number(m.enabled) === 0 ? 'paused' : m.status;

    if (Number(m.enabled) === 1) {
      if (m.mode === 'always') {
        alwaysTotal++;
        if (effectiveStatus === 'up') alwaysUp++;
        else if (effectiveStatus === 'down') alwaysDown++;
        else if (effectiveStatus === 'degraded') alwaysDegraded++;

        if (effectiveStatus !== 'unknown') alwaysChecked++;
        alwaysChecksSum += totalChecks;
        alwaysOkSum += okChecks;
        if (m.last_latency_ms !== null && (effectiveStatus === 'up' || effectiveStatus === 'degraded')) {
          alwaysLatList.push(Number(m.last_latency_ms));
        }
      } else {
        ondemandTotal++;
        if (effectiveStatus === 'up' || effectiveStatus === 'degraded') {
          ondemandUp++;
        }
      }
    }

    publicMonitors.push({
      id: Number(m.id),
      slug: m.slug,
      name: m.name,
      url: m.url,
      mode: m.mode,
      accepted_codes: m.accepted_codes,
      slow_ms: Number(m.slow_ms),
      enabled: Number(m.enabled) === 1,
      status: effectiveStatus,
      last_code: m.last_code !== null ? Number(m.last_code) : null,
      last_latency_ms: m.last_latency_ms !== null ? Number(m.last_latency_ms) : null,
      tls_days_left: m.tls_days_left !== null ? Number(m.tls_days_left) : null,
      last_checked_at: m.last_checked_at !== null ? Number(m.last_checked_at) : null,
      uptime_30d_pct: uptimePct,
      heartbeats,
      sparkline,
    });
  }

  let overallState = 'up';
  let headline = '所有常驻云端服务运行正常';
  if (alwaysTotal === 0 || alwaysChecked === 0) {
    overallState = 'unknown';
    headline = '正在等待云端服务首次巡检数据';
  } else if (alwaysDown > 0) {
    overallState = 'down';
    headline =
      alwaysDown === alwaysTotal
        ? '常驻云端服务当前无法访问'
        : `部分常驻服务响应异常（${alwaysDown} 项故障）`;
  } else if (alwaysDegraded > 0) {
    overallState = 'degraded';
    headline = `部分常驻服务响应偏慢或存在波动`;
  }

  const overallUptimePct =
    alwaysChecksSum > 0 ? Number(((alwaysOkSum / alwaysChecksSum) * 100).toFixed(2)) : null;
  const avgLatencyMs =
    alwaysLatList.length > 0
      ? Math.round(alwaysLatList.reduce((acc, v) => acc + v, 0) / alwaysLatList.length)
      : null;

  return {
    generated_at: now,
    overall: {
      state: overallState,
      headline,
      uptime_30d_pct: overallUptimePct,
      avg_latency_ms: avgLatencyMs,
      always_up: alwaysUp + alwaysDegraded,
      always_total: alwaysTotal,
      ondemand_up: ondemandUp,
      ondemand_total: ondemandTotal,
    },
    monitors: publicMonitors,
    incidents: (incidentsRes.results || []).map((inc) => ({
      id: Number(inc.id),
      monitor_id: Number(inc.monitor_id),
      monitor_name: inc.monitor_name,
      status: inc.status,
      started_at: Number(inc.started_at),
      resolved_at: inc.resolved_at !== null ? Number(inc.resolved_at) : null,
      duration_sec: inc.duration_sec !== null ? Number(inc.duration_sec) : null,
      summary: inc.summary,
    })),
  };
}

function buildSecurityHeaders(extra = {}, cspNonce = null) {
  const scriptSrc = cspNonce ? `'self' 'nonce-${cspNonce}'` : `'self'`;
  return {
    'Content-Security-Policy': `default-src 'none'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    ...extra,
  };
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: buildSecurityHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    }),
  });
}

function parseCookies(headerVal) {
  const out = {};
  if (!headerVal) return out;
  for (const part of headerVal.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

async function verifyAdminSession(request, env) {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken || !/^[0-9a-f]{64}$/.test(rawToken)) return null;
  const tokenHash = await sha256Hex(rawToken);
  const now = getNow(env);
  const row = await env.DB.prepare(
    `SELECT token_hash FROM sessions WHERE token_hash = ?1 AND expires_at > ?2`
  )
    .bind(tokenHash, now)
    .first();
  return row ? tokenHash : null;
}

function requireCsrfHeader(request) {
  return request.headers.get('X-Requested-With') === 'ruochu-status';
}

async function readJsonBodyLimited(request) {
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: '请求体大小超过 256 KB 限制' };
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: '请求体大小超过 256 KB 限制' };
  }
  if (buf.byteLength === 0) {
    return { ok: true, data: {} };
  }
  try {
    const text = new TextDecoder().decode(buf);
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: '无效的 JSON 请求格式' };
  }
}

async function handleAdminLogin(request, env, reqUrl) {
  if (!requireCsrfHeader(request)) {
    return jsonResponse({ error: '缺少安全校验请求头' }, 403);
  }
  const masterPassword = String(env.MASTER_PASSWORD || '');
  if (!masterPassword) {
    return jsonResponse({ error: '服务端尚未配置管理员主密码' }, 503);
  }

  const parsed = await readJsonBodyLimited(request);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);

  const ipKey = getClientRateKey(request, env);
  const now = getNow(env);

  // Single atomic upsert + returning statement prevents concurrent brute-force races
  const attemptRow = await env.DB.prepare(
    `INSERT INTO login_attempts (ip_key, fails, locked_until, updated_at)
     VALUES (?1, 1, 0, ?2)
     ON CONFLICT(ip_key) DO UPDATE SET
       fails = CASE
         WHEN login_attempts.locked_until > ?2 THEN login_attempts.fails + 1
         WHEN login_attempts.locked_until > 0 AND login_attempts.locked_until <= ?2 THEN 1
         WHEN (?2 - login_attempts.updated_at) > ?3 THEN 1
         ELSE login_attempts.fails + 1
       END,
       locked_until = CASE
         WHEN login_attempts.locked_until > ?2 THEN login_attempts.locked_until
         WHEN login_attempts.locked_until > 0 AND login_attempts.locked_until <= ?2 THEN 0
         WHEN (?2 - login_attempts.updated_at) > ?3 THEN 0
         WHEN (login_attempts.fails + 1) >= ?4 THEN (?2 + ?3)
         ELSE 0
       END,
       updated_at = CASE
         WHEN login_attempts.locked_until > ?2 THEN login_attempts.updated_at
         ELSE ?2
       END
     RETURNING fails, locked_until`
  )
    .bind(ipKey, now, LOGIN_LOCK_MS, LOGIN_MAX_FAILS)
    .first();

  const fails = Number(attemptRow?.fails || 1);
  const lockedUntil = Number(attemptRow?.locked_until || 0);

  // Already locked prior to this attempt (fails > 5)
  if (fails > LOGIN_MAX_FAILS && lockedUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((lockedUntil - now) / 1000));
    return jsonResponse(
      {
        error: `登录失败次数过多，当前网络已被锁定 15 分钟（请于 ${Math.ceil(retryAfterSec / 60)} 分钟后重试）`,
        locked: true,
        retry_after_sec: retryAfterSec,
      },
      429,
      { 'Retry-After': String(retryAfterSec) }
    );
  }

  const inputPassword = String(parsed.data?.password || '');
  const matched = await timingSafePasswordEqual(inputPassword, masterPassword);

  if (!matched) {
    if (fails >= LOGIN_MAX_FAILS && lockedUntil > now) {
      const retryAfterSec = Math.max(1, Math.ceil((lockedUntil - now) / 1000));
      return jsonResponse(
        {
          error: '连续 5 次密码错误，当前网络已锁定 15 分钟',
          locked: true,
          retry_after_sec: retryAfterSec,
        },
        429,
        { 'Retry-After': String(retryAfterSec) }
      );
    }
    const remaining = Math.max(0, LOGIN_MAX_FAILS - fails);
    return jsonResponse(
      {
        error: `主密码错误，还可尝试 ${remaining} 次`,
        remaining,
      },
      401
    );
  }

  // Successful login resets lockout state for this IP / IPv6 /64 subnet
  await env.DB.prepare(`DELETE FROM login_attempts WHERE ip_key = ?1`).bind(ipKey).run();

  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?1, ?2, ?3)`
  )
    .bind(tokenHash, now, now + SESSION_TTL_MS)
    .run();

  const isHttps =
    reqUrl.protocol === 'https:' ||
    (env.TRUST_FORWARDED_PROTO === '1' &&
      (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase() === 'https');
  const secureFlag = isHttps ? '; Secure' : '';
  const cookie = `${SESSION_COOKIE_NAME}=${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secureFlag}`;

  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
}

async function handleAdminLogout(request, env, reqUrl) {
  if (!requireCsrfHeader(request)) {
    return jsonResponse({ error: '缺少安全校验请求头' }, 403);
  }
  const tokenHash = await verifyAdminSession(request, env);
  if (tokenHash) {
    await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?1`).bind(tokenHash).run();
  }
  const isHttps =
    reqUrl.protocol === 'https:' ||
    (env.TRUST_FORWARDED_PROTO === '1' &&
      (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase() === 'https');
  const secureFlag = isHttps ? '; Secure' : '';
  const cookie = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
}

function sanitizeMonitorInput(body, env) {
  const name = String(body?.name || '').trim();
  if (!name || name.length > 80) {
    return { ok: false, error: '服务名称长度需在 1 到 80 个字符之间' };
  }

  const slug = String(body?.slug || '')
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(slug)) {
    return { ok: false, error: '标识简称仅限小写字母、数字、连字符或下划线（1-40 位）' };
  }

  const allowLocal = env.ALLOW_LOCAL_TARGETS === '1';
  const urlCheck = validateSafeTargetUrl(body?.url, allowLocal);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }

  const mode = body?.mode === 'ondemand' ? 'ondemand' : 'always';
  const codes = parseAcceptedCodes(body?.accepted_codes ?? '200');
  if (!codes) {
    return { ok: false, error: '请填写有效的三位 HTTP 状态码（多个以逗号分隔，例如 200,401）' };
  }

  const slowMs = Math.max(100, Math.min(30000, Math.round(Number(body?.slow_ms || 1500))));
  const timeoutMs = Math.max(1000, Math.min(30000, Math.round(Number(body?.timeout_ms || 8000))));
  const failThreshold = Math.max(1, Math.min(10, Math.round(Number(body?.fail_threshold || 3))));
  const sortOrder = Math.max(0, Math.min(9999, Math.round(Number(body?.sort_order ?? 100))));
  const enabled = body?.enabled === false || body?.enabled === 0 ? 0 : 1;

  return {
    ok: true,
    value: {
      name,
      slug,
      url: urlCheck.url,
      mode,
      accepted_codes: codes.join(','),
      slow_ms: slowMs,
      timeout_ms: timeoutMs,
      fail_threshold: failThreshold,
      sort_order: sortOrder,
      enabled,
    },
  };
}

export default {
  async fetch(request, env) {
    await ensureSchemaAndDefaults(env);
    const reqUrl = new URL(request.url);
    const path = reqUrl.pathname;
    const method = request.method.toUpperCase();

    if (method === 'GET' && path === '/') {
      const nonce = randomHex(16);
      const html = renderDashboardHtml({
        siteDomain: env.SITE_DOMAIN || 'status.ruochu.wiki',
        nonce,
      });
      return new Response(html, {
        status: 200,
        headers: buildSecurityHeaders(
          {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          },
          nonce
        ),
      });
    }

    if (method === 'GET' && path === '/api/health') {
      return jsonResponse({ ok: true, service: 'ruochu-status' });
    }

    if (method === 'GET' && path === '/api/status') {
      const payload = await buildPublicStatusPayload(env);
      return jsonResponse(payload);
    }

    if (method === 'GET' && path === '/api/admin/session') {
      const sessionHash = await verifyAdminSession(request, env);
      return jsonResponse({ authenticated: Boolean(sessionHash) });
    }

    if (method === 'POST' && path === '/api/admin/login') {
      return handleAdminLogin(request, env, reqUrl);
    }

    if (method === 'POST' && path === '/api/admin/logout') {
      return handleAdminLogout(request, env, reqUrl);
    }

    if (path.startsWith('/api/admin/')) {
      const sessionHash = await verifyAdminSession(request, env);
      if (!sessionHash) {
        return jsonResponse({ error: '未登录或管理员会话已过期' }, 401);
      }

      if (method !== 'GET' && !requireCsrfHeader(request)) {
        return jsonResponse({ error: '缺少安全校验请求头' }, 403);
      }

      if (method === 'GET' && path === '/api/admin/overview') {
        const [{ results: monitors }, webhookCfg] = await Promise.all([
          env.DB.prepare(`SELECT * FROM monitors ORDER BY sort_order ASC, id ASC`).all(),
          getWebhookConfig(env.DB),
        ]);
        return jsonResponse({
          monitors: monitors || [],
          settings: {
            webhook_url: webhookCfg.webhookUrl,
            webhook_enabled: webhookCfg.webhookEnabled,
          },
        });
      }

      if (method === 'PUT' && path === '/api/admin/settings') {
        const parsed = await readJsonBodyLimited(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);

        const rawWebhook = String(parsed.data?.webhook_url || '').trim();
        const webhookEnabled = parsed.data?.webhook_enabled !== false;

        let normalizedUrl = '';
        if (rawWebhook) {
          const allowLocal = env.ALLOW_LOCAL_TARGETS === '1';
          const check = validateSafeTargetUrl(rawWebhook, allowLocal);
          if (!check.ok) {
            return jsonResponse({ error: `告警通知地址无效：${check.error}` }, 400);
          }
          normalizedUrl = check.url;
        }

        const now = getNow(env);
        await env.DB.prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES ('webhook_url', ?1, ?2)
           ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = ?2`
        )
          .bind(normalizedUrl, now)
          .run();

        await env.DB.prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES ('webhook_enabled', ?1, ?2)
           ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = ?2`
        )
          .bind(webhookEnabled ? '1' : '0', now)
          .run();

        return jsonResponse({
          ok: true,
          settings: { webhook_url: normalizedUrl, webhook_enabled: webhookEnabled },
        });
      }

      if (method === 'POST' && path === '/api/admin/monitors') {
        const parsed = await readJsonBodyLimited(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);

        const clean = sanitizeMonitorInput(parsed.data, env);
        if (!clean.ok) return jsonResponse({ error: clean.error }, 400);

        const v = clean.value;
        const exists = await env.DB.prepare(`SELECT id FROM monitors WHERE slug = ?1`).bind(v.slug).first();
        if (exists) {
          return jsonResponse({ error: `标识简称 "${v.slug}" 已存在，请更换其他简称` }, 409);
        }

        const now = getNow(env);
        const res = await env.DB.prepare(
          `INSERT INTO monitors
            (slug, name, url, mode, accepted_codes, timeout_ms, slow_ms, fail_threshold, enabled, sort_order, status, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
        )
          .bind(
            v.slug,
            v.name,
            v.url,
            v.mode,
            v.accepted_codes,
            v.timeout_ms,
            v.slow_ms,
            v.fail_threshold,
            v.enabled,
            v.sort_order,
            v.enabled ? 'unknown' : 'paused',
            now
          )
          .run();

        return jsonResponse({ ok: true, id: res.meta?.last_row_id || null }, 201);
      }

      const monitorMatch = /^\/api\/admin\/monitors\/(\d+)$/.exec(path);
      if (monitorMatch) {
        const id = Number(monitorMatch[1]);
        const existing = await env.DB.prepare(`SELECT * FROM monitors WHERE id = ?1`).bind(id).first();
        if (!existing) {
          return jsonResponse({ error: '未找到对应的监控服务' }, 404);
        }

        if (method === 'PUT') {
          const parsed = await readJsonBodyLimited(request);
          if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);

          const merged = {
            name: parsed.data?.name ?? existing.name,
            slug: parsed.data?.slug ?? existing.slug,
            url: parsed.data?.url ?? existing.url,
            mode: parsed.data?.mode ?? existing.mode,
            accepted_codes: parsed.data?.accepted_codes ?? existing.accepted_codes,
            slow_ms: parsed.data?.slow_ms ?? existing.slow_ms,
            timeout_ms: parsed.data?.timeout_ms ?? existing.timeout_ms,
            fail_threshold: parsed.data?.fail_threshold ?? existing.fail_threshold,
            sort_order: parsed.data?.sort_order ?? existing.sort_order,
            enabled:
              parsed.data?.enabled !== undefined ? parsed.data.enabled : Number(existing.enabled) === 1,
          };

          const clean = sanitizeMonitorInput(merged, env);
          if (!clean.ok) return jsonResponse({ error: clean.error }, 400);
          const v = clean.value;

          const slugClash = await env.DB.prepare(`SELECT id FROM monitors WHERE slug = ?1 AND id != ?2`)
            .bind(v.slug, id)
            .first();
          if (slugClash) {
            return jsonResponse({ error: `标识简称 "${v.slug}" 已被其他监控项占用` }, 409);
          }

          let nextStatus = existing.status;
          if (!v.enabled) {
            nextStatus = 'paused';
          } else if (existing.status === 'paused') {
            nextStatus = 'unknown';
          }

          await env.DB.prepare(
            `UPDATE monitors
             SET slug = ?1, name = ?2, url = ?3, mode = ?4, accepted_codes = ?5,
                 timeout_ms = ?6, slow_ms = ?7, fail_threshold = ?8, enabled = ?9,
                 sort_order = ?10, status = ?11
             WHERE id = ?12`
          )
            .bind(
              v.slug,
              v.name,
              v.url,
              v.mode,
              v.accepted_codes,
              v.timeout_ms,
              v.slow_ms,
              v.fail_threshold,
              v.enabled,
              v.sort_order,
              nextStatus,
              id
            )
            .run();

          return jsonResponse({ ok: true });
        }

        if (method === 'DELETE') {
          await env.DB.prepare(`DELETE FROM heartbeats WHERE monitor_id = ?1`).bind(id).run();
          await env.DB.prepare(`DELETE FROM daily_stats WHERE monitor_id = ?1`).bind(id).run();
          await env.DB.prepare(`DELETE FROM incidents WHERE monitor_id = ?1`).bind(id).run();
          await env.DB.prepare(`DELETE FROM monitors WHERE id = ?1`).bind(id).run();
          return jsonResponse({ ok: true });
        }
      }

      if (method === 'POST' && path === '/api/admin/probe') {
        const parsed = await readJsonBodyLimited(request);
        if (!parsed.ok) return jsonResponse({ error: parsed.error }, parsed.status);
        const onlyId =
          parsed.data?.monitor_id !== undefined && parsed.data?.monitor_id !== null
            ? Number(parsed.data.monitor_id)
            : null;
        const results = await probeAllMonitors(env, onlyId);
        return jsonResponse({ ok: true, probed_count: results.length, results });
      }
    }

    return jsonResponse({ error: '未找到请求的接口路径' }, 404);
  },

  async scheduled(_event, env, ctx) {
    const task = probeAllMonitors(env);
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  },
};
