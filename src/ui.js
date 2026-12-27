function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderDashboardHtml({ siteDomain = 'status.ruochu.wiki', nonce = '' } = {}) {
  const safeDomain = esc(siteDomain);
  const safeNonce = esc(nonce);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>服务状态与延迟监控 — ${safeDomain}</title>
  <style>
    [hidden] { display: none !important; }
    :root {
      --bg: #080d18;
      --bg-card: #101827;
      --bg-elev: #162136;
      --bg-input: #0b1220;
      --border: #1e2d45;
      --border-hi: #304769;
      --text: #e6eef9;
      --text-dim: #94a3b8;
      --text-muted: #64748b;
      --up: #34d399;
      --up-bg: rgba(52, 211, 153, 0.12);
      --slow: #fbbf24;
      --slow-bg: rgba(251, 191, 36, 0.13);
      --down: #fb7185;
      --down-bg: rgba(251, 113, 133, 0.14);
      --sleep: #60a5fa;
      --sleep-bg: rgba(96, 165, 250, 0.13);
      --accent: #38bdf8;
      --radius: 12px;
      --font-sans: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
      --font-mono: ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      max-width: 100%;
      overflow-x: hidden;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.55;
    }
    .wrap {
      max-width: 1120px;
      margin: 0 auto;
      padding: 20px 16px 48px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 18px;
      padding-bottom: 14px;
      border-bottom: 1px solid var(--border);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .brand-dot {
      width: 11px;
      height: 11px;
      border-radius: 50%;
      background: var(--up);
      box-shadow: 0 0 12px var(--up);
      flex-shrink: 0;
    }
    .brand-dot.degraded { background: var(--slow); box-shadow: 0 0 12px var(--slow); }
    .brand-dot.down { background: var(--down); box-shadow: 0 0 12px var(--down); }
    .brand-title {
      font-size: 18px;
      font-weight: 700;
      letter-spacing: 0.2px;
      margin: 0;
    }
    .brand-sub {
      font-size: 12px;
      color: var(--text-dim);
      font-family: var(--font-mono);
    }
    .top-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .btn {
      appearance: none;
      border: 1px solid var(--border-hi);
      background: var(--bg-elev);
      color: var(--text);
      padding: 7px 13px;
      border-radius: 8px;
      font-size: 13px;
      font-family: inherit;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: border-color 0.15s, background 0.15s;
    }
    .btn:hover { border-color: var(--accent); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary {
      background: linear-gradient(135deg, #0284c7, #0ea5e9);
      border-color: #38bdf8;
      color: #fff;
      font-weight: 600;
    }
    .btn-danger {
      border-color: rgba(251, 113, 133, 0.45);
      color: #fda4af;
    }
    .btn-sm { padding: 4px 9px; font-size: 12px; }

    .hero-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      padding: 18px 20px;
      border-radius: var(--radius);
      background: var(--bg-card);
      border: 1px solid var(--border);
      margin-bottom: 18px;
    }
    .hero-banner.up { border-left: 4px solid var(--up); }
    .hero-banner.degraded { border-left: 4px solid var(--slow); }
    .hero-banner.down { border-left: 4px solid var(--down); }
    .hero-headline {
      font-size: 17px;
      font-weight: 700;
      margin: 0 0 4px;
    }
    .hero-meta {
      font-size: 12.5px;
      color: var(--text-dim);
    }
    .kpi-row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
      width: 100%;
      margin-top: 8px;
    }
    .kpi-box {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 10px 12px;
    }
    .kpi-label { font-size: 12px; color: var(--text-dim); }
    .kpi-val {
      font-size: 18px;
      font-weight: 700;
      font-family: var(--font-mono);
      margin-top: 2px;
    }

    .section-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      margin: 22px 0 10px;
    }
    .section-title {
      font-size: 15px;
      font-weight: 700;
      margin: 0;
    }
    .section-note {
      font-size: 12px;
      color: var(--text-dim);
    }

    .monitor-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .m-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px 16px;
    }
    .m-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .m-title-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      min-width: 0;
    }
    .m-name {
      font-weight: 700;
      font-size: 15px;
      color: var(--text);
      text-decoration: none;
    }
    .m-name:hover { color: var(--accent); }
    .m-url {
      font-size: 12px;
      color: var(--text-muted);
      font-family: var(--font-mono);
      word-break: break-all;
    }
    .m-badges {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .badge.up { background: var(--up-bg); color: var(--up); border: 1px solid rgba(52,211,153,0.3); }
    .badge.degraded { background: var(--slow-bg); color: var(--slow); border: 1px solid rgba(251,191,36,0.35); }
    .badge.down { background: var(--down-bg); color: var(--down); border: 1px solid rgba(251,113,133,0.35); }
    .badge.sleeping { background: var(--sleep-bg); color: var(--sleep); border: 1px solid rgba(96,165,250,0.35); }
    .badge.unknown, .badge.paused {
      background: rgba(148, 163, 184, 0.12);
      color: var(--text-dim);
      border: 1px solid rgba(148, 163, 184, 0.25);
    }
    .meta-pill {
      font-size: 12px;
      font-family: var(--font-mono);
      color: var(--text-dim);
      background: var(--bg-elev);
      border: 1px solid var(--border);
      padding: 2px 8px;
      border-radius: 6px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .meta-pill.warn { color: var(--slow); border-color: rgba(251,191,36,0.4); }

    .m-visuals {
      display: grid;
      grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr);
      gap: 14px;
      align-items: center;
    }
    .hb-bars {
      display: grid;
      grid-template-columns: repeat(60, minmax(2px, 1fr));
      gap: 2px;
      height: 26px;
      align-items: stretch;
    }
    .hb-slot {
      border-radius: 2px;
      background: #1d293d;
      transition: transform 0.12s, opacity 0.12s;
    }
    .hb-slot:hover { transform: scaleY(1.14); opacity: 0.9; }
    .hb-slot.up { background: var(--up); }
    .hb-slot.slow, .hb-slot.retry { background: var(--slow); }
    .hb-slot.down { background: var(--down); }
    .hb-slot.sleeping { background: #3b82f6; opacity: 0.55; }
    .hb-caption {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: var(--text-muted);
      margin-top: 4px;
    }
    .spark-box {
      background: var(--bg-input);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 6px 10px;
      height: 46px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .spark-svg {
      width: 100%;
      height: 32px;
      overflow: visible;
    }
    .spark-empty {
      font-size: 11.5px;
      color: var(--text-muted);
      width: 100%;
      text-align: center;
    }

    .inc-card, .admin-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
      margin-top: 12px;
    }
    .inc-item {
      padding: 10px 0;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .inc-item:last-child { border-bottom: none; padding-bottom: 0; }
    .form-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      gap: 10px;
      margin-top: 10px;
    }
    .field label {
      display: block;
      font-size: 12px;
      color: var(--text-dim);
      margin-bottom: 4px;
    }
    .input, .select {
      width: 100%;
      background: var(--bg-input);
      border: 1px solid var(--border-hi);
      color: var(--text);
      padding: 7px 10px;
      border-radius: 7px;
      font-size: 13px;
      font-family: inherit;
    }
    .admin-table-wrap {
      width: 100%;
      overflow-x: auto;
      margin-top: 12px;
    }
    table.admin-table {
      width: 100%;
      min-width: 640px;
      border-collapse: collapse;
      font-size: 13px;
    }
    .admin-table th, .admin-table td {
      text-align: left;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }
    .admin-table th { color: var(--text-dim); font-weight: 600; }
    .toast {
      position: fixed;
      right: 16px;
      bottom: 16px;
      background: #1e293b;
      border: 1px solid var(--accent);
      color: var(--text);
      padding: 9px 14px;
      border-radius: 9px;
      font-size: 13px;
      z-index: 50;
      box-shadow: 0 10px 26px rgba(0,0,0,0.45);
    }

    @media (max-width: 760px) {
      .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .m-visuals { grid-template-columns: 1fr; }
      .hb-bars { gap: 1.5px; height: 22px; }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <div class="brand">
        <span id="brandDot" class="brand-dot"></span>
        <div>
          <h1 class="brand-title">若初服务状态与响应延迟看板</h1>
          <div class="brand-sub">${safeDomain} · 区分常驻云端服务与按需开启工作站</div>
        </div>
      </div>
      <div class="top-actions">
        <button type="button" id="btnRefresh" class="btn">刷新状态</button>
        <button type="button" id="btnToggleAdmin" class="btn">管理配置</button>
        <button type="button" id="btnProbeAll" class="btn btn-primary" hidden>立即巡检全部</button>
        <button type="button" id="btnLogout" class="btn" hidden>退出管理</button>
      </div>
    </header>

    <section id="heroBanner" class="hero-banner up">
      <div style="width:100%">
        <h2 id="heroHeadline" class="hero-headline">正在加载服务监控状态…</h2>
        <div id="heroMeta" class="hero-meta">自动识别邀请码门禁（HTTP 401）为正常存活；本地工作站关机时记为按需休眠，不误报故障</div>
        <div class="kpi-row">
          <div class="kpi-box">
            <div class="kpi-label">常驻云端在线</div>
            <div id="kpiAlways" class="kpi-val">-- / --</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">30 天综合可用率</div>
            <div id="kpiUptime" class="kpi-val">--%</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">常驻平均响应延迟</div>
            <div id="kpiLatency" class="kpi-val">-- ms</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-label">按需工作站唤醒数</div>
            <div id="kpiOndemand" class="kpi-val">-- / --</div>
          </div>
        </div>
      </div>
    </section>

    <section id="adminDrawer" class="admin-card" hidden>
      <div id="adminLoginBox">
        <h3 style="margin:0 0 8px;font-size:15px">管理员验证</h3>
        <form id="loginForm" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <input type="password" id="adminPwdInput" class="input" style="max-width:260px" placeholder="输入管理员主密码" required />
          <button type="submit" id="btnLoginSubmit" class="btn btn-primary">验证登录</button>
          <span id="loginErrMsg" style="color:var(--down);font-size:12.5px" hidden></span>
        </form>
      </div>

      <div id="adminControlBox" hidden>
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <h3 style="margin:0;font-size:15px">监控项与告警设置（连续 3 次失败防抖）</h3>
          <span style="font-size:12px;color:var(--text-dim)">支持 HTTP 状态码白名单（如 200,401）</span>
        </div>

        <form id="addMonitorForm" class="form-grid">
          <div class="field">
            <label>服务名称</label>
            <input id="mName" class="input" placeholder="例如：数字逻辑波形台" required />
          </div>
          <div class="field">
            <label>简称标识 (slug)</label>
            <input id="mSlug" class="input" placeholder="例如：logic" required />
          </div>
          <div class="field">
            <label>探测地址 (HTTPS/HTTP)</label>
            <input id="mUrl" class="input" placeholder="https://logic.ruochu.wiki" required />
          </div>
          <div class="field">
            <label>运行模式</label>
            <select id="mMode" class="select">
              <option value="always">常驻云端 (24/7)</option>
              <option value="ondemand">按需开启工作站 (离线记为休眠)</option>
            </select>
          </div>
          <div class="field">
            <label>视为健康的状态码</label>
            <input id="mCodes" class="input" value="200" placeholder="200,401" required />
          </div>
          <div class="field" style="display:flex;align-items:flex-end">
            <button type="submit" class="btn btn-primary" style="width:100%">新增监控服务</button>
          </div>
        </form>

        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead>
              <tr>
                <th>名称</th>
                <th>简称</th>
                <th>模式</th>
                <th>健康状态码</th>
                <th>当前状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody id="adminMonitorTbody"></tbody>
          </table>
        </div>

        <form id="webhookForm" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <span style="font-size:12.5px;color:var(--text-dim);white-space:nowrap">故障恢复通知地址 (Webhook)：</span>
          <input id="webhookUrlInput" class="input" style="max-width:380px" placeholder="https://hook.ruochu.wiki/api/push/..." />
          <label style="font-size:12.5px;display:inline-flex;align-items:center;gap:4px;white-space:nowrap">
            <input type="checkbox" id="webhookEnabledChk" checked /> 启用推送
          </label>
          <button type="submit" class="btn btn-sm">保存告警配置</button>
        </form>
      </div>
    </section>

    <div class="section-head">
      <h2 class="section-title">常驻云端服务（24 小时在线）</h2>
      <span class="section-note">最近 60 次巡检心跳与响应延迟折线</span>
    </div>
    <div id="alwaysList" class="monitor-list"></div>

    <div class="section-head">
      <h2 class="section-title">按需开启工作站（笔记本本地算力与远程开发）</h2>
      <span class="section-note">未开机时显示“按需休眠”，不计入故障停机</span>
    </div>
    <div id="ondemandList" class="monitor-list"></div>

    <div class="section-head">
      <h2 class="section-title">近期异常与恢复时间线</h2>
      <span class="section-note">仅常驻服务连续失败达到阈值时记录事件</span>
    </div>
    <section id="incidentBox" class="inc-card"></section>
  </div>

  <div id="toast" class="toast" hidden></div>

  <script nonce="${safeNonce}">
    (() => {
      const $ = (id) => document.getElementById(id);
      const state = { authed: false, statusData: null, adminOverview: null };

      function escHtml(s) {
        return String(s ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      let toastTimer = null;
      function showToast(msg) {
        const el = $('toast');
        el.textContent = msg;
        el.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
      }

      async function apiFetch(url, opts = {}) {
        const headers = Object.assign({ 'X-Requested-With': 'ruochu-status' }, opts.headers || {});
        if (opts.body && !headers['Content-Type']) {
          headers['Content-Type'] = 'application/json';
        }
        const res = await fetch(url, Object.assign({}, opts, { headers }));
        let data = null;
        try { data = await res.json(); } catch { data = null; }
        return { ok: res.ok, status: res.status, data };
      }

      function statusLabel(st) {
        switch (st) {
          case 'up': return '运行正常';
          case 'degraded': return '响应偏慢';
          case 'down': return '服务异常';
          case 'sleeping': return '按需休眠';
          case 'paused': return '已暂停';
          default: return '待巡检';
        }
      }

      function formatTime(ts) {
        if (!ts) return '尚未巡检';
        const d = new Date(ts);
        return d.toLocaleString('zh-CN', { hour12: false });
      }

      function renderSparklineSvg(points) {
        if (!Array.isArray(points) || points.length < 2) {
          return '<div class="spark-empty">暂无延迟曲线数据</div>';
        }
        const w = 180;
        const h = 30;
        const min = Math.min(...points);
        const max = Math.max(...points);
        const span = Math.max(1, max - min);
        const coords = points.map((v, idx) => {
          const x = ((idx / (points.length - 1)) * w).toFixed(1);
          const y = (h - 3 - ((v - min) / span) * (h - 6)).toFixed(1);
          return x + ',' + y;
        });
        const latest = points[points.length - 1];
        return (
          '<svg class="spark-svg" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-label="延迟趋势线">' +
            '<polyline fill="none" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="' + coords.join(' ') + '" />' +
          '</svg>' +
          '<span style="font-family:var(--font-mono);font-size:11.5px;color:var(--text-dim);white-space:nowrap">' + latest + 'ms</span>'
        );
      }

      function renderMonitorCard(m) {
        const hbs = Array.isArray(m.heartbeats) ? m.heartbeats : [];
        const padCount = Math.max(0, 60 - hbs.length);
        const slots = [];
        for (let i = 0; i < padCount; i++) {
          slots.push('<span class="hb-slot" title="暂无历史记录"></span>');
        }
        for (const h of hbs) {
          const tip = formatTime(h.t) + ' · ' + (h.code ? ('HTTP ' + h.code) : statusLabel(h.state)) + (h.ms !== null ? (' · ' + h.ms + ' ms') : '');
          slots.push('<span class="hb-slot ' + escHtml(h.state || 'unknown') + '" title="' + escHtml(tip) + '"></span>');
        }

        const codeNote = m.last_code === 401 && String(m.accepted_codes).includes('401')
          ? 'HTTP 401 (门禁正常)'
          : (m.last_code ? ('HTTP ' + m.last_code) : null);

        const pills = [];
        if (codeNote) pills.push('<span class="meta-pill">' + escHtml(codeNote) + '</span>');
        if (m.last_latency_ms !== null && m.status !== 'sleeping') {
          pills.push('<span class="meta-pill">' + m.last_latency_ms + ' ms</span>');
        }
        if (m.tls_days_left !== null) {
          const warnCls = m.tls_days_left <= 14 ? ' warn' : '';
          pills.push('<span class="meta-pill' + warnCls + '">证书剩余 ' + m.tls_days_left + ' 天</span>');
        }
        if (m.uptime_30d_pct !== null && m.mode === 'always') {
          pills.push('<span class="meta-pill">可用率 ' + m.uptime_30d_pct.toFixed(2) + '%</span>');
        }

        return (
          '<article class="m-card">' +
            '<div class="m-top">' +
              '<div class="m-title-group">' +
                '<a class="m-name" href="' + escHtml(m.url) + '" target="_blank" rel="noopener noreferrer">' + escHtml(m.name) + '</a>' +
                '<span class="m-url">' + escHtml(m.url) + '</span>' +
              '</div>' +
              '<div class="m-badges">' +
                pills.join('') +
                '<span class="badge ' + escHtml(m.status) + '">' + statusLabel(m.status) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="m-visuals">' +
              '<div>' +
                '<div class="hb-bars">' + slots.join('') + '</div>' +
                '<div class="hb-caption"><span>较早巡检</span><span>最近巡检：' + escHtml(formatTime(m.last_checked_at)) + '</span></div>' +
              '</div>' +
              '<div class="spark-box">' + renderSparklineSvg(m.sparkline) + '</div>' +
            '</div>' +
          '</article>'
        );
      }

      function renderPublicStatus(payload) {
        state.statusData = payload;
        const ov = payload.overall || {};
        const st = ov.state || 'unknown';
        $('brandDot').className = 'brand-dot ' + (st === 'degraded' || st === 'down' ? st : '');
        $('heroBanner').className = 'hero-banner ' + (st === 'degraded' || st === 'down' ? st : 'up');
        $('heroHeadline').textContent = ov.headline || '监控数据已更新';
        $('heroMeta').textContent = '最近刷新：' + formatTime(payload.generated_at) + ' · 主站 401 门禁自动识别为健康存活';

        $('kpiAlways').textContent = (ov.always_up ?? 0) + ' / ' + (ov.always_total ?? 0);
        $('kpiUptime').textContent = ov.uptime_30d_pct !== null && ov.uptime_30d_pct !== undefined ? (ov.uptime_30d_pct.toFixed(2) + '%') : '--%';
        $('kpiLatency').textContent = ov.avg_latency_ms !== null && ov.avg_latency_ms !== undefined ? (ov.avg_latency_ms + ' ms') : '-- ms';
        $('kpiOndemand').textContent = (ov.ondemand_up ?? 0) + ' / ' + (ov.ondemand_total ?? 0);

        const monitors = payload.monitors || [];
        const always = monitors.filter((m) => m.mode === 'always');
        const ondemand = monitors.filter((m) => m.mode !== 'always');

        $('alwaysList').innerHTML = always.length
          ? always.map(renderMonitorCard).join('')
          : '<div class="inc-card" style="color:var(--text-dim)">暂无常驻服务监控项</div>';

        $('ondemandList').innerHTML = ondemand.length
          ? ondemand.map(renderMonitorCard).join('')
          : '<div class="inc-card" style="color:var(--text-dim)">暂无按需开启工作站监控项</div>';

        const incs = payload.incidents || [];
        if (!incs.length) {
          $('incidentBox').innerHTML = '<div style="color:var(--text-dim)">近期无常驻服务故障停机事件，所有防抖巡检均平稳通过。</div>';
        } else {
          $('incidentBox').innerHTML = incs.map((inc) => {
            const isOpen = inc.status === 'open';
            const badge = isOpen
              ? '<span class="badge down">故障处理中</span>'
              : '<span class="badge up">已恢复</span>';
            return (
              '<div class="inc-item">' +
                '<div>' +
                  '<strong>' + escHtml(inc.monitor_name) + '</strong> · ' + escHtml(inc.summary) +
                  '<div style="font-size:12px;color:var(--text-muted);margin-top:2px">发生时间：' + escHtml(formatTime(inc.started_at)) +
                  (inc.resolved_at ? (' · 恢复时间：' + escHtml(formatTime(inc.resolved_at))) : '') + '</div>' +
                '</div>' +
                '<div>' + badge + '</div>' +
              '</div>'
            );
          }).join('');
        }
      }

      async function loadPublicStatus() {
        const res = await apiFetch('/api/status');
        if (res.ok && res.data) renderPublicStatus(res.data);
      }

      function syncAuthUi() {
        $('btnProbeAll').hidden = !state.authed;
        $('btnLogout').hidden = !state.authed;
        $('adminLoginBox').hidden = state.authed;
        $('adminControlBox').hidden = !state.authed;
      }

      async function loadAdminOverview() {
        if (!state.authed) return;
        const res = await apiFetch('/api/admin/overview');
        if (!res.ok) {
          state.authed = false;
          syncAuthUi();
          return;
        }
        state.adminOverview = res.data;
        $('webhookUrlInput').value = res.data.settings?.webhook_url || '';
        $('webhookEnabledChk').checked = res.data.settings?.webhook_enabled !== false;

        const rows = res.data.monitors || [];
        $('adminMonitorTbody').innerHTML = rows.map((m) => {
          const isEnabled = Number(m.enabled) === 1;
          return (
            '<tr>' +
              '<td>' + escHtml(m.name) + '</td>' +
              '<td style="font-family:var(--font-mono)">' + escHtml(m.slug) + '</td>' +
              '<td>' + (m.mode === 'ondemand' ? '按需工作站' : '常驻云端') + '</td>' +
              '<td style="font-family:var(--font-mono)">' + escHtml(m.accepted_codes) + '</td>' +
              '<td><span class="badge ' + escHtml(isEnabled ? m.status : 'paused') + '">' + statusLabel(isEnabled ? m.status : 'paused') + '</span></td>' +
              '<td style="display:flex;gap:6px">' +
                '<button type="button" class="btn btn-sm act-probe" data-id="' + m.id + '">单测</button>' +
                '<button type="button" class="btn btn-sm act-toggle" data-id="' + m.id + '" data-enabled="' + (isEnabled ? '1' : '0') + '">' + (isEnabled ? '暂停' : '启用') + '</button>' +
                '<button type="button" class="btn btn-sm btn-danger act-del" data-id="' + m.id + '" data-name="' + escHtml(m.name) + '">删除</button>' +
              '</td>' +
            '</tr>'
          );
        }).join('');

        $('adminMonitorTbody').querySelectorAll('.act-probe').forEach((btn) => {
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            const id = Number(btn.getAttribute('data-id'));
            const r = await apiFetch('/api/admin/probe', { method: 'POST', body: JSON.stringify({ monitor_id: id }) });
            btn.disabled = false;
            showToast(r.ok ? '单点即时巡检已完成' : (r.data?.error || '巡检失败'));
            await Promise.all([loadPublicStatus(), loadAdminOverview()]);
          });
        });

        $('adminMonitorTbody').querySelectorAll('.act-toggle').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = Number(btn.getAttribute('data-id'));
            const nowEnabled = btn.getAttribute('data-enabled') === '1';
            const r = await apiFetch('/api/admin/monitors/' + id, {
              method: 'PUT',
              body: JSON.stringify({ enabled: !nowEnabled }),
            });
            showToast(r.ok ? (!nowEnabled ? '已恢复启用监控' : '已暂停该项监控') : (r.data?.error || '操作失败'));
            await Promise.all([loadPublicStatus(), loadAdminOverview()]);
          });
        });

        $('adminMonitorTbody').querySelectorAll('.act-del').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = Number(btn.getAttribute('data-id'));
            const name = btn.getAttribute('data-name');
            if (!window.confirm('确认删除监控项「' + name + '」及其历史心跳数据？')) return;
            const r = await apiFetch('/api/admin/monitors/' + id, { method: 'DELETE' });
            showToast(r.ok ? '已删除监控项' : (r.data?.error || '删除失败'));
            await Promise.all([loadPublicStatus(), loadAdminOverview()]);
          });
        });
      }

      $('btnRefresh').addEventListener('click', async () => {
        await loadPublicStatus();
        if (state.authed) await loadAdminOverview();
        showToast('状态数据已刷新');
      });

      $('btnToggleAdmin').addEventListener('click', () => {
        const drawer = $('adminDrawer');
        drawer.hidden = !drawer.hidden;
      });

      $('loginForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errEl = $('loginErrMsg');
        errEl.hidden = true;
        $('btnLoginSubmit').disabled = true;
        const r = await apiFetch('/api/admin/login', {
          method: 'POST',
          body: JSON.stringify({ password: $('adminPwdInput').value }),
        });
        $('btnLoginSubmit').disabled = false;
        if (!r.ok) {
          errEl.textContent = r.data?.error || '登录验证失败';
          errEl.hidden = false;
          return;
        }
        $('adminPwdInput').value = '';
        state.authed = true;
        syncAuthUi();
        showToast('已进入管理员配置模式');
        await loadAdminOverview();
      });

      $('btnLogout').addEventListener('click', async () => {
        await apiFetch('/api/admin/logout', { method: 'POST' });
        state.authed = false;
        syncAuthUi();
        showToast('已退出管理员会话');
      });

      $('btnProbeAll').addEventListener('click', async () => {
        const btn = $('btnProbeAll');
        btn.disabled = true;
        btn.textContent = '巡检探测中…';
        const r = await apiFetch('/api/admin/probe', { method: 'POST', body: JSON.stringify({}) });
        btn.disabled = false;
        btn.textContent = '立即巡检全部';
        showToast(r.ok ? ('已完成 ' + (r.data?.probed_count || 0) + ' 项即时巡检') : (r.data?.error || '巡检失败'));
        await Promise.all([loadPublicStatus(), loadAdminOverview()]);
      });

      $('addMonitorForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const payload = {
          name: $('mName').value.trim(),
          slug: $('mSlug').value.trim(),
          url: $('mUrl').value.trim(),
          mode: $('mMode').value,
          accepted_codes: $('mCodes').value.trim(),
        };
        const r = await apiFetch('/api/admin/monitors', { method: 'POST', body: JSON.stringify(payload) });
        if (!r.ok) {
          showToast(r.data?.error || '新增监控项失败');
          return;
        }
        $('addMonitorForm').reset();
        $('mCodes').value = '200';
        showToast('监控项已添加');
        await Promise.all([loadPublicStatus(), loadAdminOverview()]);
      });

      $('webhookForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const r = await apiFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            webhook_url: $('webhookUrlInput').value.trim(),
            webhook_enabled: $('webhookEnabledChk').checked,
          }),
        });
        showToast(r.ok ? '告警通知配置已保存' : (r.data?.error || '保存失败'));
      });

      (async () => {
        await loadPublicStatus();
        const sess = await apiFetch('/api/admin/session');
        if (sess.ok && sess.data?.authenticated) {
          state.authed = true;
          syncAuthUi();
          await loadAdminOverview();
        }
        setInterval(() => {
          if (!document.hidden) loadPublicStatus();
        }, 30000);
      })();
    })();
  </script>
</body>
</html>`;
}
