// 使用 Node.js 26 内置 node:sqlite 与 node:tls 提供本机零依赖预览及自有服务器独立运行能力
import http from 'node:http';
import tls from 'node:tls';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import worker, { ensureSchemaAndDefaults, probeAllMonitors } from './src/index.js';

export const MAX_BODY_BYTES = 256 * 1024;

export function createSqliteD1Adapter(dbPath = ':memory:') {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');

  return {
    _raw: sqlite,
    prepare(sql) {
      let bound = [];
      const api = {
        bind(...args) {
          bound = args.map((v) => (v === undefined ? null : v));
          return api;
        },
        async first(colName) {
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...bound) || null;
          if (!row) return null;
          return colName ? row[colName] : row;
        },
        async all() {
          const stmt = sqlite.prepare(sql);
          const results = stmt.all(...bound);
          return { results, success: true };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...bound);
          return {
            success: true,
            meta: {
              changes: Number(info.changes || 0),
              last_row_id: Number(info.lastInsertRowid || 0),
            },
          };
        },
      };
      return api;
    },
  };
}

export async function readBodyLimited(req, maxBytes = MAX_BODY_BYTES) {
  const declaredLen = Number(req.headers?.['content-length']);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    const err = new Error('请求体大小超过 256 KB 限制');
    err.statusCode = 413;
    throw err;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      const err = new Error('请求体大小超过 256 KB 限制');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

export function inspectTlsExpiryDays(targetUrl, timeoutMs = 4000) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      resolve(null);
      return;
    }
    if (parsed.protocol !== 'https:') {
      resolve(null);
      return;
    }
    const port = Number(parsed.port || 443);
    const host = parsed.hostname;
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const socket = tls.connect(
      {
        host,
        port,
        servername: host,
        rejectUnauthorized: false,
        timeout: timeoutMs,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          if (cert && cert.valid_to) {
            const expMs = Date.parse(cert.valid_to);
            if (Number.isFinite(expMs)) {
              finish(Math.max(0, Math.floor((expMs - Date.now()) / 86400000)));
              return;
            }
          }
          finish(null);
        } catch {
          socket.destroy();
          finish(null);
        }
      }
    );

    socket.on('timeout', () => {
      socket.destroy();
      finish(null);
    });
    socket.on('error', () => {
      socket.destroy();
      finish(null);
    });
  });
}

export async function nodeProbeMonitor(monitor) {
  const timeoutMs = Math.max(1000, Math.min(30000, Number(monitor.timeout_ms || 8000)));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const [res, tlsDaysLeft] = await Promise.all([
      fetch(monitor.url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'RuochuStatusMonitor/1.0',
          Accept: 'text/html,application/json,*/*;q=0.8',
        },
        signal: controller.signal,
      }),
      inspectTlsExpiryDays(monitor.url, Math.min(4000, timeoutMs)),
    ]);
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    return {
      ok: true,
      statusCode: res.status,
      latencyMs,
      tlsDaysLeft,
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

export function resolveStartupConfig(envVars = process.env) {
  const port = Number(envVars.PORT || 4180);
  const host = String(envVars.HOST || '127.0.0.1').trim();
  const rawMaster = String(envVars.MASTER_PASSWORD || '').trim();
  const requireMaster = envVars.REQUIRE_MASTER_PASSWORD === '1';
  const isLoopback = host === '127.0.0.1' || host === 'localhost';

  if (requireMaster && !rawMaster) {
    throw new Error('已启用 REQUIRE_MASTER_PASSWORD=1，必须通过环境变量 MASTER_PASSWORD 设置强主密码');
  }
  if (!isLoopback && !rawMaster) {
    throw new Error(`当前监听地址为 ${host}（非本机回环），拒绝使用默认预览口令，请先设置环境变量 MASTER_PASSWORD`);
  }

  return {
    port,
    host,
    masterPassword: rawMaster || 'ruochu-local-preview',
    usingDefaultPassword: !rawMaster,
    dbFile: envVars.DB_FILE || ':memory:',
    siteDomain: envVars.SITE_DOMAIN || `${host}:${port}`,
    ipMode: envVars.IP_MODE || 'local',
    trustForwardedProto: envVars.TRUST_FORWARDED_PROTO || '0',
    enableCron: envVars.ENABLE_CRON === '1',
    cronIntervalSec: Math.max(30, Number(envVars.CRON_INTERVAL_SEC || 120)),
    seedDemo: envVars.SEED_DEMO !== '0' && (!envVars.DB_FILE || envVars.DB_FILE === ':memory:'),
  };
}

export async function seedLocalPreviewHeartbeats(env) {
  await ensureSchemaAndDefaults(env);
  const db = env.DB;
  const now = Date.now();
  const dayKey = new Date(now).toISOString().slice(0, 10);
  const { results: monitors } = await db.prepare(`SELECT * FROM monitors ORDER BY id ASC`).all();

  for (const m of monitors || []) {
    const isOndemand = m.mode === 'ondemand';
    const isGate401 = m.slug === 'home';
    const baseMs = m.slug === 'mail' ? 142 : m.slug === 'drop' ? 96 : 68;
    const tlsDays = 76;

    for (let i = 0; i < 40; i++) {
      const t = now - (39 - i) * 120000;
      if (isOndemand) {
        await db
          .prepare(
            `INSERT INTO heartbeats (monitor_id, checked_at, ok, state, status_code, latency_ms, tls_days_left, error)
             VALUES (?1, ?2, 0, 'sleeping', NULL, NULL, NULL, '按需休眠')`
          )
          .bind(m.id, t)
          .run();
      } else {
        const ms = Math.max(22, Math.round(baseMs + Math.sin(i * 0.45 + m.id) * 18));
        const code = isGate401 ? 401 : 200;
        await db
          .prepare(
            `INSERT INTO heartbeats (monitor_id, checked_at, ok, state, status_code, latency_ms, tls_days_left, error)
             VALUES (?1, ?2, 1, 'up', ?3, ?4, ?5, NULL)`
          )
          .bind(m.id, t, code, ms, tlsDays)
          .run();
      }
    }

    if (isOndemand) {
      await db
        .prepare(
          `UPDATE monitors SET status = 'sleeping', consec_fails = 1, last_code = NULL, last_latency_ms = NULL, last_checked_at = ?1, last_error = '按需休眠' WHERE id = ?2`
        )
        .bind(now, m.id)
        .run();
    } else {
      const lastCode = isGate401 ? 401 : 200;
      await db
        .prepare(
          `UPDATE monitors SET status = 'up', consec_fails = 0, last_code = ?1, last_latency_ms = ?2, tls_days_left = ?3, last_checked_at = ?4, last_error = NULL WHERE id = ?5`
        )
        .bind(lastCode, baseMs, tlsDays, now, m.id)
        .run();
      await db
        .prepare(
          `INSERT OR REPLACE INTO daily_stats (monitor_id, day_key, total_checks, ok_checks, latency_sum_ms, latency_count)
           VALUES (?1, ?2, 40, 40, ?3, 40)`
        )
        .bind(m.id, dayKey, baseMs * 40)
        .run();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let cfg;
  try {
    cfg = resolveStartupConfig(process.env);
  } catch (err) {
    console.error(`[Ruochu Status 启动拒绝] ${err.message}`);
    process.exit(1);
  }

  const db = createSqliteD1Adapter(cfg.dbFile);
  const env = {
    DB: db,
    SITE_DOMAIN: cfg.siteDomain,
    MASTER_PASSWORD: cfg.masterPassword,
    IP_MODE: cfg.ipMode,
    TRUST_FORWARDED_PROTO: cfg.trustForwardedProto,
    probeFn: nodeProbeMonitor,
  };

  if (cfg.seedDemo) {
    await seedLocalPreviewHeartbeats(env);
  } else {
    await ensureSchemaAndDefaults(env);
  }

  if (cfg.enableCron) {
    setTimeout(() => {
      probeAllMonitors(env).catch((e) => console.error('[Ruochu Status 启动首轮巡检异常]', e));
    }, 4000).unref?.();
    setInterval(() => {
      probeAllMonitors(env).catch((e) => console.error('[Ruochu Status 定时巡检异常]', e));
    }, cfg.cronIntervalSec * 1000).unref?.();
  }

  const server = http.createServer(async (req, res) => {
    try {
      const bodyBuf =
        req.method === 'GET' || req.method === 'HEAD'
          ? undefined
          : await readBodyLimited(req, MAX_BODY_BYTES);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
        else if (v !== undefined) headers.set(k, v);
      }
      headers.set('X-Local-Remote-Addr', req.socket?.remoteAddress || '127.0.0.1');

      const url = `http://${req.headers.host || `${cfg.host}:${cfg.port}`}${req.url}`;
      const webReq = new Request(url, {
        method: req.method,
        headers,
        body: bodyBuf,
      });

      const webRes = await worker.fetch(webReq, env);
      res.statusCode = webRes.status;
      webRes.headers.forEach((val, key) => res.setHeader(key, val));
      const arr = Buffer.from(await webRes.arrayBuffer());
      res.end(arr);
    } catch (err) {
      if (err && err.statusCode === 413) {
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Connection', 'close');
        res.end(JSON.stringify({ error: '请求体大小超过 256 KB 限制' }));
        return;
      }
      console.error('[Ruochu Status 内部异常]', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify({ error: '服务器内部错误' }));
    }
  });

  server.requestTimeout = 20000;
  server.headersTimeout = 10000;

  server.listen(cfg.port, cfg.host, () => {
    const pwdHint = cfg.usingDefaultPassword
      ? ` (本机测试默认主密码: ${cfg.masterPassword})`
      : ' (已加载自定义主密码)';
    console.log(`Ruochu Status 服务已启动: http://${cfg.host}:${cfg.port}/${pwdHint}`);
  });
}
