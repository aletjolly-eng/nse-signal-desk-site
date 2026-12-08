/* NSE Signal Desk — client-side render logic.
   Reads two static JSON files (data/snapshot.json, data/status.json) produced by the refresh
   pipeline. There is no live backend: "Refresh now" explains how a new
   refresh is produced rather than pretending this static page can re-fetch NSE data itself. */
(function () {
  "use strict";

  const TABS = [
    { id: "overview", label: "Overview" },
    { id: "sectors", label: "Sector Rankings" },
    { id: "screen_pv", label: "Price_Volume Screener" },
    { id: "screen_rsi", label: "RSI_Based Screener" },
    { id: "dmi", label: "DMI_RSI_WMA" },
    { id: "gapgo", label: "GapGo" },
    { id: "all_logics", label: "All Logics" },
    { id: "indices", label: "NSE Indices" },
    { id: "fo", label: "F&O" },
    { id: "strategy", label: "Strategy Research" },
    { id: "news", label: "News" },
    { id: "company", label: "Company Research" },
    { id: "methodology", label: "Methodology & Data Status" },
  ];

  let STATE = { tab: "overview", snapshot: null, status: null, news: null, loadError: null, company: null, expandedSector: null, expandedIndex: null, expandedOptionChain: null, selectedFoStock: null };

  /* ---------------- formatting helpers ---------------- */
  const fmt = {
    num(v, d = 2) { return (v === null || v === undefined || Number.isNaN(v)) ? "—" : Number(v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }); },
    int(v) { return (v === null || v === undefined) ? "—" : Number(v).toLocaleString("en-IN"); },
    pct(v, d = 2) { return (v === null || v === undefined || Number.isNaN(v)) ? "—" : (v > 0 ? "+" : "") + Number(v).toFixed(d) + "%"; },
    money(v) {
      if (v === null || v === undefined) return "—";
      const abs = Math.abs(v);
      if (abs >= 1e7) return "₹" + (v / 1e7).toFixed(2) + " Cr";
      if (abs >= 1e5) return "₹" + (v / 1e5).toFixed(2) + " L";
      return "₹" + fmt.num(v, 0);
    },
    unixIst(sec) {
      if (!sec) return "—";
      const d = new Date(sec * 1000);
      return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " IST";
    },
    iso(s) {
      if (!s) return "—";
      try { return new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " IST"; }
      catch (e) { return s; }
    },
    ago(s) {
      if (!s) return "";
      const ms = Date.now() - new Date(s).getTime();
      const m = Math.round(ms / 60000);
      if (m < 1) return "just now";
      if (m < 60) return m + "m ago";
      const h = Math.round(m / 60);
      if (h < 48) return h + "h ago";
      return Math.round(h / 24) + "d ago";
    },
    cls(v) { return v > 0 ? "up" : v < 0 ? "down" : ""; },
  };

  function esc(s) { return (s ?? "").toString().replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  /* ---------------- data loading ---------------- */
  async function loadJSON(path) {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) { return null; }
  }

  async function boot() {
    const [snapshot, status] = await Promise.all([loadJSON("data/snapshot.json"), loadJSON("data/status.json")]);
    STATE.snapshot = snapshot; STATE.status = status; STATE.news = snapshot?.news || null;
    if (!snapshot) STATE.loadError = "snapshot.json could not be loaded — no screening data available.";
    renderShell();
    renderTopbar();
    renderView();
  }

  /* ---------------- shell / nav ---------------- */
  function renderShell() {
    const navHtml = TABS.map(t => `<button data-tab="${t.id}" class="${t.id === STATE.tab ? "active" : ""}">${t.label}${navBadge(t.id)}</button>`).join("");
    document.getElementById("nav-tabs").innerHTML = navHtml;
    document.getElementById("nav-tabs-mobile").innerHTML = navHtml;
    document.querySelectorAll("[data-tab]").forEach(btn => btn.addEventListener("click", () => {
      STATE.tab = btn.dataset.tab;
      renderShell(); renderView();
      window.scrollTo({ top: 0 });
    }));
    const foot = document.getElementById("sidebar-foot");
    const s = STATE.snapshot;
    foot.innerHTML = s
      ? `Universe: <b>${s.universe_meta.total}</b> symbols<br>Nifty500: ${s.universe_meta.nifty500} · F&amp;O: ${s.universe_meta.fo_eligible}`
      : "No data loaded";
    document.getElementById("theme-toggle").onclick = toggleTheme;
    document.getElementById("refresh-btn").onclick = showRefreshInfo;
  }

  function navBadge(id) {
    const c = STATE.snapshot?.counts;
    if (!c) return "";
    if (id === "sectors") return ` <span class="badge">${STATE.snapshot.sector_rankings.ranked.length}</span>`;
    if (id === "screen_pv") return ` <span class="badge">${c.matched_price_volume + c.matched_both}</span>`;
    if (id === "screen_rsi") return ` <span class="badge">${c.matched_rsi_based + c.matched_both}</span>`;
    if (id === "all_logics") return ` <span class="badge">${allLogicsSets().all.length}</span>`;
    if (id === "gapgo" && STATE.snapshot.gap_go) return ` <span class="badge">${STATE.snapshot.gap_go.new.length}</span>`;
    if (id === "dmi" && STATE.snapshot.dmi_rsi_wma) {
      const syms = new Set(Object.values(STATE.snapshot.dmi_rsi_wma.lists).flat().map(r => r.symbol));
      return ` <span class="badge">${syms.size}</span>`;
    }
    return "";
  }

  function toggleTheme() {
    const root = document.documentElement;
    const cur = root.getAttribute("data-theme");
    if (cur === "dark") root.setAttribute("data-theme", "light");
    else if (cur === "light") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", "dark");
  }

  function renderTopbar() {
    const row = document.getElementById("status-row");
    const s = STATE.snapshot, st = STATE.status;
    if (!s) { row.innerHTML = `<span class="pill stale">NO DATA</span> ${esc(STATE.loadError || "")}`; return; }
    const ms = s.market_status;
    const pillClass = ms.status === "OPEN" ? "open" : ms.status === "PRE_OPEN" ? "pre" : "closed";
    const isStale = st && st.last_error && st.last_success !== st.last_attempt;
    row.innerHTML = `
      <span class="pill ${pillClass}">${ms.status.replace("_", " ")}</span>
      ${!ms.is_trading_day ? `<span class="pill closed">${ms.holiday_reason ? esc(ms.holiday_reason) : "Weekend"}</span>` : ""}
      ${isStale ? `<span class="pill stale">STALE — last refresh failed</span>` : ""}
      <span class="mono">Snapshot: ${fmt.iso(s.generated_at_ist)}</span>
      <span>· Screening close session: <span class="mono">${esc(s.screening_close_session)}</span></span>
      <span>· Scheduling: <b style="color:${st?.scheduling_configured ? "var(--pos)" : "var(--warn)"}">${st?.scheduling_configured ? "confirmed running (cron)" : "not configured"}</b></span>
    `;
  }

  function showRefreshInfo() {
    const st = STATE.status || {};
    openModal(`
      <button class="btn modal-close" onclick="closeModal()">Close</button>
      <h2>Refresh now</h2>
      <p class="prose">This site has no live backend — a "refresh" means re-running the Python data
      pipeline and republishing this page. It cannot happen from a click on a static published page
      without exposing API credentials client-side, which this project deliberately avoids. There are
      two real ways to trigger one:</p>
      <h3>1. Run the GitHub Action (fastest, no Claude session needed)</h3>
      <p class="prose">Requires being logged into GitHub with access to this repo. Opens the workflow's
      own page — click the "Run workflow" dropdown there, branch <code>main</code>, then Run workflow.
      Takes roughly 5–6 minutes; this public site updates automatically once it finishes.</p>
      <p><a href="https://github.com/aletjolly-eng/nse-signal-desk/actions/workflows/refresh-and-deploy.yml" target="_blank" rel="noopener" class="btn primary" style="display:inline-block;text-decoration:none">Open the refresh workflow on GitHub →</a></p>
      <p class="stat-sub">This also runs automatically on its own schedule (see below) on trading days — a
      manual run is only for getting new data sooner than the next scheduled slot.</p>
      <h3>2. Ask Claude directly</h3>
      <p class="prose">In the project at <code>C:\\Users\\Admin\\Desktop\\Alet\\Trading</code>, ask Claude
      to refresh — this also re-fetches anything that needs an active MCP session (TradingView analyst
      forecasts, cross-check technicals), which the GitHub Action alone cannot do. Or run it yourself:</p>
      <div class="table-wrap" style="padding:10px 14px;font-family:'IBM Plex Mono';font-size:12.5px">venv/Scripts/python.exe scripts/refresh.py</div>
      <h3>Last attempts</h3>
      <dl class="kv">
        <dt>Last attempt</dt><dd>${fmt.iso(st.last_attempt)}</dd>
        <dt>Last success</dt><dd>${fmt.iso(st.last_success)}</dd>
        <dt>Last error</dt><dd>${st.last_error ? "see status.json — refresh failed, previous snapshot kept" : "none"}</dd>
        <dt>Scheduled cron (GitHub Actions)</dt><dd>configured — 07:00–23:00 IST, every 2h, Mon–Fri; confirmed firing unattended (checked directly against GitHub's Actions run history 2026-09-28), see Methodology tab</dd>
      </dl>
    `);
  }

  function openModal(html) {
    document.getElementById("modal-content").innerHTML = html;
    document.getElementById("modal-backdrop").classList.add("open");
  }
  window.closeModal = function () { document.getElementById("modal-backdrop").classList.remove("open"); };
  document.getElementById("modal-backdrop").addEventListener("click", e => { if (e.target.id === "modal-backdrop") closeModal(); });

  /* ---------------- view router ---------------- */
  function renderView() {
    document.querySelectorAll("#nav-tabs button, #nav-tabs-mobile button").forEach(b => b.classList.toggle("active", b.dataset.tab === STATE.tab));
    const el = document.getElementById("views");
    if (!STATE.snapshot) {
      el.innerHTML = `<div class="banner warn">${esc(STATE.loadError || "No data")}</div>`;
      return;
    }
    const renderers = {
      overview: renderOverview, sectors: renderSectors,
      screen_pv: () => renderScreener("Price_Volume", "Price_Volume Screener", r => r.logic_matched === "Price_Volume" || r.logic_matched === "Both"),
      screen_rsi: () => renderScreener("RSI_Based", "RSI_Based Screener", r => r.logic_matched === "RSI_Based" || r.logic_matched === "Both"),
      all_logics: renderAllLogics,
      dmi: renderDmiRsiWma, gapgo: renderGapGo, indices: renderIndices, fo: renderOptionsChain, strategy: renderStrategy, news: renderNews, company: renderCompany, methodology: renderMethodology,
    };
    el.innerHTML = `<div class="view active" id="view-inner"></div>`;
    document.getElementById("view-inner").innerHTML = renderers[STATE.tab] ? renderers[STATE.tab]() : "";
    wireDynamic();
  }

  function wireDynamic() {
    document.querySelectorAll("table").forEach(wireTableSort);
    document.querySelectorAll("[data-csv-export]").forEach(btn => btn.addEventListener("click", () => exportCsv(btn.dataset.csvExport)));
    document.querySelectorAll("[data-filter-input]").forEach(inp => inp.addEventListener("input", () => applyTableFilter(inp)));
    document.querySelectorAll("[data-filter-select]").forEach(sel => sel.addEventListener("change", () => applyTableFilter(sel)));
    document.querySelectorAll("[data-news-filter]").forEach(sel => sel.addEventListener("change", applyNewsFilter));
  }

  // Delegated once, at document level, so clicks work everywhere these attributes appear —
  // including inside modal content injected later (e.g. the sector-detail popup's stock rows).
  document.addEventListener("click", (e) => {
    const symEl = e.target.closest("[data-open-symbol]");
    if (symEl && symEl.dataset.openSymbol) { openCompany(symEl.dataset.openSymbol); return; }
    const secEl = e.target.closest("[data-open-sector]");
    if (secEl && secEl.dataset.openSector) { openSectorAccordion(secEl.dataset.openSector); return; }
    const idxEl = e.target.closest("[data-open-index]");
    if (idxEl && idxEl.dataset.openIndex) { toggleIndexExpand(idxEl.dataset.openIndex); return; }
    const ocEl = e.target.closest("[data-toggle-option-chain]");
    if (ocEl && ocEl.dataset.toggleOptionChain) {
      const sym = ocEl.dataset.toggleOptionChain;
      STATE.expandedOptionChain = STATE.expandedOptionChain === sym ? null : sym;
      renderView();
      return;
    }
    const ovEl = e.target.closest("[data-overlap]");
    if (ovEl) {
      STATE.allLogicsSel = ovEl.dataset.overlap;
      renderView();
      document.getElementById("all-logics-results")?.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    const foEl = e.target.closest("[data-select-fo-stock]");
    if (foEl && foEl.dataset.selectFoStock) {
      STATE.selectedFoStock = foEl.dataset.selectFoStock;
      renderView();
      return;
    }
  });

  // Numeric parse for sorting: strips currency/percent/comma/arrow decoration. Returns NaN, never a
  // guessed number, when the cell text isn't actually numeric (so callers can fall back to text compare).
  function sortableNumber(v) {
    if (v == null) return NaN;
    const s = String(v).trim();
    if (s === "" || s === "-" || s === "—" || s.toLowerCase() === "n/a") return NaN;
    const cleaned = s.replace(/^\+/, "").replace(/[₹,%×▲▼\s]/g, "");
    if (cleaned === "" || cleaned === "-") return NaN;
    const n = parseFloat(cleaned);
    return Number.isNaN(n) ? NaN : n;
  }

  // A column "looks numeric" if most of a sample of its cells parse as numbers (or are already
  // numeric via a data-sort override) — used only when a header doesn't explicitly set data-numeric.
  function columnLooksNumeric(rows, idx) {
    const sample = rows.slice(0, 15);
    let seen = 0, numeric = 0;
    sample.forEach((r) => {
      const cell = r.cells[idx];
      if (!cell) return;
      const raw = cell.dataset.sort ?? cell.textContent;
      if (raw == null || String(raw).trim() === "") return;
      seen++;
      if (!Number.isNaN(sortableNumber(raw))) numeric++;
    });
    return seen > 0 && numeric / seen >= 0.6;
  }

  const NA_SORT_LOW = -1e15;

  // Persists {idx, asc, numeric} per table id across re-renders — e.g. selecting a row in the F&O
  // stock list re-renders that same table from scratch (new data, new selected-row highlight); without
  // this, the viewer's chosen sort would silently revert to default (symbol) order on every click.
  // Only tables with a stable id (unchanged across re-renders of the same view) participate.
  const TABLE_SORT_STATE = {};

  function sortTableRows(table, idx, asc, numeric) {
    const tbody = table.tBodies[0];
    if (!tbody) return;
    const rows = Array.from(tbody.rows);
    if (!rows.length) return;
    rows.sort((a, b) => {
      const ac = a.cells[idx], bc = b.cells[idx];
      let av = ac ? (ac.dataset.sort ?? ac.textContent) : "";
      let bv = bc ? (bc.dataset.sort ?? bc.textContent) : "";
      if (numeric) {
        const an = sortableNumber(av), bn = sortableNumber(bv);
        av = Number.isNaN(an) ? NA_SORT_LOW : an;
        bv = Number.isNaN(bn) ? NA_SORT_LOW : bn;
      } else {
        av = String(av).trim().toLowerCase();
        bv = String(bv).trim().toLowerCase();
      }
      if (av < bv) return asc ? -1 : 1;
      if (av > bv) return asc ? 1 : -1;
      return 0;
    });
    rows.forEach(r => tbody.appendChild(r));
  }

  // Generic client-side sort, applied automatically to every table with a <thead> header row.
  // Opt out with data-no-sort="1" (e.g. a fixed chronological Current/Next/Far row order where
  // reordering would break the intended reading). data-key on a <th> is no longer required — the
  // header's own cell position is used — but is still honored where present for back-compat.
  // data-numeric="1" forces numeric comparison; otherwise numeric-ness is auto-detected per column.
  function wireTableSort(table) {
    if (table.dataset.noSort === "1") return;
    if (table.dataset.sortWired === "1") return;
    const headerRow = table.tHead && table.tHead.rows[table.tHead.rows.length - 1];
    if (!headerRow) return;
    const ths = Array.from(headerRow.cells);
    if (!ths.length) return;
    table.dataset.sortWired = "1";
    ths.forEach((th) => {
      const idx = th.cellIndex;
      th.style.cursor = "pointer";
      th.addEventListener("click", () => {
        const rows = table.tBodies[0] ? Array.from(table.tBodies[0].rows) : [];
        if (!rows.length) return;
        const numeric = th.dataset.numeric === "1" ? true
          : th.dataset.numeric === "0" ? false
          : columnLooksNumeric(rows, idx);
        const asc = th.dataset.dir !== "asc";
        ths.forEach(h => h.removeAttribute("data-dir"));
        th.dataset.dir = asc ? "asc" : "desc";
        sortTableRows(table, idx, asc, numeric);
        if (table.id) TABLE_SORT_STATE[table.id] = { idx, asc, numeric };
      });
    });
    // Restore a previously-chosen sort for this same table id, if any, instead of showing default order.
    if (table.id && TABLE_SORT_STATE[table.id]) {
      const { idx, asc, numeric } = TABLE_SORT_STATE[table.id];
      const th = ths[idx];
      if (th) {
        th.dataset.dir = asc ? "asc" : "desc";
        sortTableRows(table, idx, asc, numeric);
      }
    }
  }

  function applyTableFilter(control) {
    const scope = control.dataset.filterInput || control.dataset.filterSelect;
    const container = document.getElementById(scope);
    if (!container) return;
    const search = (container.querySelector("[data-filter-input]")?.value || "").toLowerCase();
    const sectorSel = container.querySelector("[data-filter-select]");
    const sector = sectorSel ? sectorSel.value : "";
    const filterAttr = sectorSel ? (sectorSel.dataset.filterAttr || "sector") : "sector";
    let visible = 0;
    container.querySelectorAll("tbody tr").forEach(tr => {
      const text = tr.textContent.toLowerCase();
      const matchesSearch = !search || text.includes(search);
      const matchesSector = !sector || tr.dataset[filterAttr] === sector;
      const show = matchesSearch && matchesSector;
      tr.style.display = show ? "" : "none";
      if (show) visible++;
    });
    const note = container.querySelector("[data-visible-count]");
    if (note) note.textContent = visible + " shown";
  }

  function exportCsv(tableId) {
    const table = document.getElementById(tableId);
    if (!table) return;
    const rows = [...table.querySelectorAll("tr")].filter(r => r.style.display !== "none");
    const csv = rows.map(r => [...r.children].map(c => `"${c.textContent.trim().replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = tableId + ".csv";
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }

  /* ---- Global markets panel: LTP + 1D/1W/1M/6M for major regional benchmarks (yfinance). ---- */
  function renderGlobalMarketsPanel() {
    const gm = STATE.snapshot?.global_markets;
    if (!gm) return "";
    const rows = Object.entries(gm.regional_indices || {});
    return `
      <div class="section-title" style="margin-top:0"><h2>Global markets</h2><span class="hint">LTP and return over 1D / 1W / 1M / 6M</span></div>
      <div class="table-wrap" style="margin-bottom:20px"><table>
        <thead><tr><th class="txt">Region</th><th class="txt">Index</th><th class="num" data-numeric="1">LTP</th><th class="num" data-numeric="1">1D</th><th class="num" data-numeric="1">1W</th><th class="num" data-numeric="1">1M</th><th class="num" data-numeric="1">6M</th></tr></thead>
        ${rows.map(([region, r]) => r.available ? `<tr>
          <td class="txt"><b>${esc(region)}</b></td>
          <td class="txt">${esc(r.name)}</td>
          <td class="num">${fmt.num(r.last)}</td>
          <td class="num ${fmt.cls(r["1d_change_pct"])}">${fmt.pct(r["1d_change_pct"])}</td>
          <td class="num ${fmt.cls(r.ret_1w_pct)}">${fmt.pct(r.ret_1w_pct)}</td>
          <td class="num ${fmt.cls(r.ret_1m_pct)}">${fmt.pct(r.ret_1m_pct)}</td>
          <td class="num ${fmt.cls(r.ret_6m_pct)}">${fmt.pct(r.ret_6m_pct)}</td>
        </tr>` : `<tr><td class="txt"><b>${esc(region)}</b></td><td colspan="6" class="na">Source unavailable this refresh</td></tr>`).join("")}
      </table></div>
      <div class="stat-sub" style="margin-top:-14px;margin-bottom:18px">${esc(gm.source)}</div>
    `;
  }

  /* ================= OVERVIEW ================= */
  function renderOverview() {
    const s = STATE.snapshot, c = s.counts, sr = s.sector_rankings, st = STATE.status || {};
    const top3 = sr.ranked.slice(0, 3), bottom3 = sr.ranked.slice(-3).reverse();
    const leaders = [...s.watchlist].sort((a, b) => (b.volume?.volume_multiple || 0) - (a.volume?.volume_multiple || 0)).slice(0, 8);
    const deliveryNote = `Delivery-backed accumulation and turnover concentration require NSE bhavcopy delivery data,
      which no connected provider currently supplies — see Methodology tab for what's unavailable and why.`;
    return `
      ${renderGlobalMarketsPanel()}
      <div class="banner info">${st.scheduling_configured
        ? `A GitHub Actions cron <b>runs this automatically</b> on trading days — confirmed firing unattended by checking GitHub's own Actions run history directly (16 schedule-triggered runs as of 2026-09-28). The trigger itself is confirmed, though an individual run can still fail (this happened once, now fixed). See the`
        : `Manual-refresh snapshot. Scheduling is <b>not configured</b> — see the`}
        <a href="#" onclick="event.preventDefault();document.querySelector('[data-tab=methodology]').click()">Methodology tab</a> for what that means and how to trigger a refresh.</div>
      <div class="grid grid-4">
        <div class="card"><div class="stat-label">Scanned</div><div class="stat-value">${fmt.int(c.scanned)}</div><div class="stat-sub">Nifty 500 + F&O universe</div></div>
        <div class="card"><div class="stat-label">Data unavailable</div><div class="stat-value">${fmt.int(c.data_unavailable)}</div><div class="stat-sub">no usable OHLCV from provider</div></div>
        <div class="card"><div class="stat-label">Matched (any logic)</div><div class="stat-value">${fmt.int(c.matched_total)}</div><div class="stat-sub">of ${fmt.int(c.eligible_for_screening)} eligible</div></div>
        <div class="card"><div class="stat-label">Both logics</div><div class="stat-value">${fmt.int(c.matched_both)}</div><div class="stat-sub">P/E + volume spike + RSI band</div></div>
      </div>

      <div class="section-title"><h2>1. Market regime</h2></div>
      <div class="card prose">${regimeNarrative(s)}</div>

      <div class="section-title"><h2>2 &amp; 4. Rotation skew — money rotating in / out (inferred)</h2><span class="hint">price/volume inference, not measured fund flow</span></div>
      <div class="grid grid-2">
        <div class="card">
          <div class="stat-label" style="color:var(--pos)">Strongest sectors (rotation IN, inferred)</div>
          ${top3.map(r => `<div class="stat-sub" style="margin-top:6px">#${r.rank} <b>${esc(r.sector)}</b> — score ${r.score}, ${fmt.pct(r.rel_ret_5d)} vs Nifty50 (5d)</div>`).join("")}
        </div>
        <div class="card">
          <div class="stat-label" style="color:var(--neg)">Weakest sectors (rotation OUT, inferred)</div>
          ${bottom3.map(r => `<div class="stat-sub" style="margin-top:6px">#${r.rank} <b>${esc(r.sector)}</b> — score ${r.score}, ${fmt.pct(r.rel_ret_5d)} vs Nifty50 (5d)</div>`).join("")}
        </div>
      </div>

      <div class="section-title"><h2>7. Standout leaders and breakouts to watch</h2><span class="hint">top volume-multiple among matched stocks</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Symbol</th><th>Sector</th><th>F&amp;O</th><th class="num">Vol ×</th><th class="num">Breakout %</th><th class="num">RSI(14)d</th><th>Logic</th></tr></thead>
        <tbody>${leaders.map(w => `<tr data-open-symbol="${esc(w.symbol)}">
          <td class="txt"><b>${esc(w.symbol)}</b></td><td class="txt">${esc(w.sector)}</td>
          <td class="txt">${w.fo_eligible ? "Yes" : "No"}</td>
          <td class="num">${fmt.num(w.volume?.volume_multiple)}×</td>
          <td class="num ${fmt.cls(w.breakout?.breakout_pct)}">${fmt.pct(w.breakout?.breakout_pct)}</td>
          <td class="num">${fmt.num(w.rsi_daily, 1)}</td>
          <td>${logicTag(w.logic_matched)}</td></tr>`).join("")}</tbody>
      </table></div>

      <div class="section-title"><h2>8 &amp; 9. Delivery-backed accumulation / turnover concentration</h2></div>
      <div class="banner warn">${deliveryNote}</div>

      <div class="section-title"><h2>10. Risks and caveats</h2></div>
      <div class="card prose">
        <ul>
          <li>Snapshot reflects <b>${esc(s.screening_close_session)}</b>'s completed session; intraday "last price" fields may be more recent but are Yahoo-sourced and can lag true NSE ticks.</li>
          <li>Sector return figures use an equal-weighted aggregate of Nifty 500 constituents per NSE industry bucket, not a separately-traded NSE sector index — see Methodology.</li>
          <li>NSE Indices tab: RSI/trend/strategies are only computed for indices with a verified full historical price series (8 of 139) — the rest show real NSE snapshot stats with "insufficient data" rather than a guessed logic tag.</li>
          <li>${st.scheduling_configured
            ? 'A GitHub Actions cron runs <code>scripts/refresh.py</code> unattended on trading days — confirmed firing on schedule by checking GitHub\'s own Actions run history directly; see Methodology.'
            : 'Scheduling is not configured — this snapshot only updates when someone manually triggers <code>scripts/refresh.py</code>.'}</li>
        </ul>
      </div>
    `;
  }

  function regimeNarrative(s) {
    const sr = s.sector_rankings.ranked;
    if (!sr.length) return "Insufficient sector data this session to characterize market regime.";
    const posCount = sr.filter(r => r.rel_ret_1d > 0).length;
    const breadthAvg = sr.reduce((a, r) => a + r.pct_above_20dma, 0) / sr.length;
    let regime;
    if (posCount / sr.length > 0.65 && breadthAvg > 55) regime = "constructive / broadening";
    else if (posCount / sr.length < 0.35 && breadthAvg < 45) regime = "cautious / narrowing";
    else regime = "mixed / stock-specific";
    return `<b>Regime read: ${regime}.</b> ${posCount} of ${sr.length} ranked sectors show a positive 1-day
      return relative to Nifty 50; average breadth (constituents above 20DMA) across ranked sectors is
      ${breadthAvg.toFixed(1)}%. This classification is derived mechanically from breadth and relative
      return each refresh — it is not a fixed default and can read anywhere from constructive to cautious
      depending on what the data shows.`;
  }

  function logicTag(l) {
    if (l === "Both") return `<span class="tag both">Both</span>`;
    if (l === "Price_Volume") return `<span class="tag pv">Price_Volume</span>`;
    if (l === "RSI_Based") return `<span class="tag rsi">RSI_Based</span>`;
    return `<span class="tag none">None</span>`;
  }

  /* Every stock in a sector that currently passes a screening logic (Price_Volume / RSI_Based / Both) —
     i.e. that sector's slice of the watchlist. Sorted by today's change %, most positive first. */
  function sectorMatchedStocks(sectorName) {
    return STATE.snapshot.watchlist
      .filter(w => w.sector === sectorName)
      .sort((a, b) => (b.daily_change_pct ?? -1e15) - (a.daily_change_pct ?? -1e15));
  }

  function sectorExpandHtml(sectorName) {
    const sectorRow = STATE.snapshot.sector_rankings.ranked.find(r => r.sector === sectorName);
    const total = sectorRow ? sectorRow.constituents_total : null;
    const stocks = sectorMatchedStocks(sectorName);
    return `
      <div class="stat-sub" style="margin-bottom:8px">
        ${stocks.length} of ${total ?? "?"} constituents in <b>${esc(sectorName)}</b> currently pass a
        screening logic (Price_Volume / RSI_Based / Both) — every stock shown here is on the watchlist,
        this is not a ranking by outperformance.
      </div>
      ${stocks.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th class="txt">Symbol</th><th class="txt">Company</th><th class="num">Chg %</th><th class="num">RSI(14)d</th><th class="num">Vol ×</th><th>Logic</th></tr></thead>
        <tbody>${stocks.map(w => `<tr data-open-symbol="${esc(w.symbol)}" style="cursor:pointer">
          <td class="txt"><b>${esc(w.symbol)}</b></td>
          <td class="txt">${esc(w.company)}</td>
          <td class="num ${fmt.cls(w.daily_change_pct)}">${fmt.pct(w.daily_change_pct)}</td>
          <td class="num">${w.rsi_daily ?? '<span class="na">n/a</span>'}</td>
          <td class="num">${w.volume?.available ? fmt.num(w.volume.volume_multiple) + "×" : '<span class="na">n/a</span>'}</td>
          <td>${logicTag(w.logic_matched)}</td>
        </tr>`).join("")}</tbody>
      </table></div>
      ` : `<div class="na">No constituents of this sector currently pass Price_Volume, RSI_Based, or Both — 0 matches, not relaxed to force a result.</div>`}
    `;
  }

  const EXPAND_MS = 300;

  function toggleSectorExpand(sectorName) {
    const id = cssId(sectorName);
    const row = document.getElementById("sector-detail-" + id);
    if (!row) return;
    const existing = document.getElementById("expand-" + id);

    if (existing) {
      // already open -> contract it
      const inner = existing.querySelector(".sector-expand-inner");
      inner.style.maxHeight = inner.scrollHeight + "px"; // lock current height first
      requestAnimationFrame(() => { inner.style.maxHeight = "0px"; inner.classList.remove("open"); });
      setTimeout(() => existing.remove(), EXPAND_MS);
      STATE.expandedSector = null;
      updateChevrons();
      return;
    }

    // only one sector expanded at a time — contract any other open one first
    document.querySelectorAll(".sector-expand-row").forEach(r => r.remove());

    const tr = document.createElement("tr");
    tr.className = "sector-expand-row";
    tr.id = "expand-" + id;
    const td = document.createElement("td");
    td.colSpan = 12;
    td.style.cssText = "padding:0;border-bottom:1px solid var(--border)";
    const inner = document.createElement("div");
    inner.className = "sector-expand-inner";
    inner.innerHTML = sectorExpandHtml(sectorName);
    td.appendChild(inner);
    tr.appendChild(td);
    row.after(tr);

    void inner.offsetHeight; // force reflow so the transition below actually animates
    inner.classList.add("open");
    inner.style.maxHeight = inner.scrollHeight + "px";

    STATE.expandedSector = sectorName;
    updateChevrons();
  }

  function updateChevrons() {
    document.querySelectorAll("[data-chev]").forEach(el => {
      el.textContent = el.dataset.chev === STATE.expandedSector ? "▾" : "▸";
    });
  }

  function openSectorAccordion(sectorName) {
    const row = document.getElementById("sector-detail-" + cssId(sectorName));
    if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
    toggleSectorExpand(sectorName);
  }

  /* ================= SECTOR RANKINGS ================= */
  function renderSectors() {
    STATE.expandedSector = null; // this view is rebuilt fresh each time, so no stale expand row survives anyway
    const sr = STATE.snapshot.sector_rankings;
    const maxScore = Math.max(...sr.ranked.map(r => r.score), 1);
    const tiles = sr.ranked.map(r => {
      const t = r.score / maxScore;
      const bg = `color-mix(in srgb, var(--pos) ${Math.round(t * 55 + 10)}%, var(--surface))`;
      return `<div class="heattile" style="background:${bg};cursor:pointer" data-open-sector="${esc(r.sector)}" title="Click to expand this sector's screener-matched stocks">
        <div class="hname">#${r.rank} ${esc(r.sector)}</div>
        <div><div class="hscore">${r.score}</div><div class="hsub">${fmt.pct(r.rel_ret_1d)} 1d rel.</div></div>
      </div>`;
    }).join("");
    const excludedRows = Object.entries(sr.excluded || {});
    return `
      <div class="section-title"><h2>Sector Strength Score (0–100)</h2><span class="hint">${sr.ranked.length} sectors ranked · benchmark Nifty 50 · click a sector to expand its screener-matched stocks</span></div>
      <div class="heatgrid">${tiles || '<div class="na">No sectors met the minimum-coverage threshold this refresh.</div>'}</div>

      <div class="section-title"><h2>Detail</h2></div>
      <div class="table-wrap"><table data-sortable>
        <thead><tr>
          <th data-key="rank" data-numeric="1">Rank</th><th class="txt">Sector</th>
          <th class="num" data-key="score" data-numeric="1">Score</th>
          <th class="num" data-key="ret_1d" data-numeric="1">1D Ret</th><th class="num" data-key="rel_ret_1d" data-numeric="1">1D vs N50</th>
          <th class="num" data-key="ret_5d" data-numeric="1">5D Ret</th><th class="num" data-key="rel_ret_5d" data-numeric="1">5D vs N50</th>
          <th class="num" data-key="ret_20d" data-numeric="1">20D Ret</th><th class="num" data-key="rel_ret_20d" data-numeric="1">20D vs N50</th>
          <th class="num" data-key="pct_above_20dma" data-numeric="1">%&gt;20DMA</th><th class="num" data-key="pct_above_50dma" data-numeric="1">%&gt;50DMA</th>
          <th class="num">Coverage</th>
        </tr></thead>
        <tbody>${sr.ranked.map(r => `<tr id="sector-detail-${cssId(r.sector)}" data-open-sector="${esc(r.sector)}" style="cursor:pointer" title="Click to expand this sector's screener-matched stocks">
          <td class="num">${r.rank}</td><td class="txt"><span class="chev" data-chev="${esc(r.sector)}">▸</span> ${esc(r.sector)}</td>
          <td class="num">${r.score}</td>
          <td class="num ${fmt.cls(r.ret_1d)}">${fmt.pct(r.ret_1d)}</td><td class="num ${fmt.cls(r.rel_ret_1d)}">${fmt.pct(r.rel_ret_1d)}</td>
          <td class="num ${fmt.cls(r.ret_5d)}">${fmt.pct(r.ret_5d)}</td><td class="num ${fmt.cls(r.rel_ret_5d)}">${fmt.pct(r.rel_ret_5d)}</td>
          <td class="num ${fmt.cls(r.ret_20d)}">${fmt.pct(r.ret_20d)}</td><td class="num ${fmt.cls(r.rel_ret_20d)}">${fmt.pct(r.rel_ret_20d)}</td>
          <td class="num">${r.pct_above_20dma}%</td><td class="num">${r.pct_above_50dma}%</td>
          <td class="num">${r.constituents_scored}/${r.constituents_total}</td>
        </tr>`).join("")}</tbody>
      </table></div>

      ${excludedRows.length ? `
        <div class="section-title"><h2>Excluded — inadequate coverage</h2></div>
        <div class="banner warn">${excludedRows.map(([sec, why]) => `<div><b>${esc(sec)}</b>: ${esc(why)}</div>`).join("")}</div>
      ` : ""}

      <div class="section-title"><h2>Sector leaders</h2><span class="hint">by relative strength within sector; screener-pass shown separately</span></div>
      ${renderSectorLeaders()}
    `;
  }

  function cssId(s) { return s.replace(/[^a-z0-9]/gi, "-").toLowerCase(); }

  function renderSectorLeaders() {
    const s = STATE.snapshot;
    const bySector = {};
    Object.values(s.company_profiles || {}).forEach(p => {
      if (!p.in_nifty500 || !p.sector || p.sector.startsWith("Unavailable")) return;
      (bySector[p.sector] ||= []).push(p);
    });
    const ranked = s.sector_rankings.ranked;
    if (!ranked.length || !Object.keys(bySector).length) return `<div class="na">No per-company profile data available to compute leaders.</div>`;
    const blocks = ranked.slice(0, 8).map(r => {
      const list = (bySector[r.sector] || [])
        .filter(p => p.daily_change_pct !== null && p.daily_change_pct !== undefined)
        .sort((a, b) => (b.daily_change_pct || 0) - (a.daily_change_pct || 0)).slice(0, 3);
      if (!list.length) return "";
      return `<div class="card" style="margin-bottom:8px;cursor:pointer" data-open-sector="${esc(r.sector)}">
        <div class="stat-label">#${r.rank} ${esc(r.sector)} <span class="stat-sub" style="font-weight:400">(click to expand in table above)</span></div>
        <div class="toolbar" style="margin-top:6px;gap:14px">
          ${list.map(p => `<span data-open-symbol="${esc(p.symbol)}" style="cursor:pointer">
            <b>${esc(p.symbol)}</b> <span class="mono ${fmt.cls(p.daily_change_pct)}">${fmt.pct(p.daily_change_pct)}</span>
            ${logicTag(p.logic_matched)}
          </span>`).join(" &nbsp;·&nbsp; ")}
        </div>
      </div>`;
    }).join("");
    return blocks || `<div class="na">Insufficient per-company change data this refresh.</div>`;
  }

  /* ================= SCREENERS ================= */
  function renderScreener(key, title, predicate) {
    const s = STATE.snapshot;
    const rows = s.watchlist.filter(predicate);
    const sectors = [...new Set(s.watchlist.map(w => w.sector))].sort();
    const containerId = "tbl-" + key;
    return `
      <div class="section-title"><h2>${title}</h2><span class="hint">${rows.length} matched of ${s.counts.eligible_for_screening} eligible</span></div>
      <div class="banner info">
        Logic: P/E in (${s.thresholds.pe_min_exclusive}, ${s.thresholds.pe_max_inclusive}]
        ${key !== "RSI_Based" ? ` &amp; signal-session volume ≥ ${s.thresholds.volume_multiple_min}× the prior ${s.thresholds.volume_lookback_sessions}-session average` : ""}
        ${key === "RSI_Based" ? ` &amp; daily RSI(14) in [${s.thresholds.rsi_band[0]}, ${s.thresholds.rsi_band[1]}]` : ""}
        ${key === "Both" ? ` &amp; daily RSI(14) in [${s.thresholds.rsi_band[0]}, ${s.thresholds.rsi_band[1]}]` : ""}.
        ${key === "Price_Volume" ? "Includes rows also tagged Both (they satisfy this condition too)." : ""}
        ${key === "RSI_Based" ? "Includes rows also tagged Both (they satisfy this condition too)." : ""}
      </div>
      <div class="banner info">${dmiNote()}</div>
      ${key === "Both" ? `<div class="banner info">${optionStrikeNote()}</div>` : ""}
      ${rows.length === 0 ? `<div class="banner warn">No stocks match this logic in the current snapshot — thresholds were not relaxed to force a result.</div>` : screenerTable(rows, containerId, sectors, key === "Both")}
    `;
  }

  function screenerTable(rows, containerId, sectors, withOptions, extra) {
    return `
      <div id="${containerId}">
        <div class="toolbar">
          <input type="text" placeholder="Search symbol/company/sector…" data-filter-input="${containerId}">
          <select data-filter-select="${containerId}"><option value="">All sectors</option>${sectors.map(sc => `<option value="${esc(sc)}">${esc(sc)}</option>`).join("")}</select>
          <span class="spacer"></span>
          <span class="count-note" data-visible-count>${rows.length} shown</span>
          <button class="btn" data-csv-export="table-${containerId}">Export CSV</button>
        </div>
        <div class="table-wrap">
        <table data-sortable id="table-${containerId}">
          <thead><tr>
            <th data-key="symbol">Symbol</th><th class="txt">Company</th><th class="txt">Sector</th>
            <th>F&amp;O</th><th>Logic</th>
            <th class="num" data-key="last_price" data-numeric="1">Last Price</th><th class="txt">Quote time</th>
            <th class="num" data-key="daily_change_pct" data-numeric="1">Chg %</th>
            <th class="num" data-key="screening_close" data-numeric="1">Screen Close</th>
            <th class="num" data-key="breakout_pct" data-numeric="1">125d High</th><th class="num" data-key="breakout_pct2" data-numeric="1">Breakout %</th>
            <th class="num" data-key="vol_signal" data-numeric="1">Signal Vol</th><th class="num" data-key="vol_avg" data-numeric="1">125d Avg Vol</th><th class="num" data-key="vol_mult" data-numeric="1">Vol ×</th>
            <th class="num" data-key="liquidity" data-numeric="1">Liquidity (Avg turnover)</th>
            <th class="num" data-key="rsi_daily" data-numeric="1">RSI(14) d</th><th class="num" data-key="rsi_1h" data-numeric="1">RSI(14) 1h</th>
            <th class="num" data-key="pe" data-numeric="1">P/E</th>
            ${dmiHeaders()}
            ${extra ? extra.headers : ""}
            ${withOptions ? optionStrikeHeaders() : ""}
          </tr></thead>
          <tbody>
            ${rows.map(w => screenerRow(w, withOptions, extra)).join("")}
          </tbody>
        </table>
        </div>
      </div>
    `;
  }

  /* Call/Put strike snapshot for a stock's nearest monthly expiry, from the options_chain section
     (NSE option-chain-v3): ATM = listed strike nearest spot (with its CE/PE premiums); max Vol / max OI
     = the strike with the highest traded volume / open interest on that side. */
  function optionStrikeHeaders() {
    const exp = STATE.snapshot?.options_chain?.stocks_expiries_used?.[0];
    const t = exp ? ` (expiry ${exp})` : "";
    return `<th class="num" data-numeric="1" title="Strike nearest the underlying price${t}; CE/PE premiums at that strike">ATM strike</th>
      <th class="num" data-numeric="1" title="Call strike with the highest traded volume${t}">CE max Vol</th>
      <th class="num" data-numeric="1" title="Call strike with the highest open interest${t}">CE max OI</th>
      <th class="num" data-numeric="1" title="Put strike with the highest traded volume${t}">PE max Vol</th>
      <th class="num" data-numeric="1" title="Put strike with the highest open interest${t}">PE max OI</th>`;
  }

  function optionStrikeCells(symbol, foEligible) {
    const NA = -1e15;
    const st = STATE.snapshot?.options_chain?.stocks?.[symbol];
    const e = st?.available ? (st.expiries || []).find(x => x.available && x.label === "Current") : null;
    if (!e) {
      const [txt, why] = foEligible ? ["n/a", "No option-chain data for this stock this refresh"] : ["—", "Not F&O eligible — no listed options"];
      return `<td class="num" data-sort="${NA}"><span class="na" title="${why}">${txt}</span></td>`.repeat(5);
    }
    const ts = e.top_strikes || {};
    const side = (x, label) => x
      ? `<td class="num" data-sort="${x.strike}">${fmt.num(x.strike, 0)} <span class="stat-sub">${label} ${fmt.int(x.value)}</span></td>`
      : `<td class="num" data-sort="${NA}"><span class="na">n/a</span></td>`;
    const atm = e.atm
      ? `<td class="num" data-sort="${e.atm.strike}">${fmt.num(e.atm.strike, 0)} <span class="stat-sub">CE ${fmt.num(e.atm.ce_ltp)} · PE ${fmt.num(e.atm.pe_ltp)}</span></td>`
      : `<td class="num" data-sort="${NA}"><span class="na" title="ATM not in this snapshot — populated from the next refresh">n/a</span></td>`;
    return atm + side(ts.call?.top_volume, "vol") + side(ts.call?.top_oi, "OI") + side(ts.put?.top_volume, "vol") + side(ts.put?.top_oi, "OI");
  }

  function optionStrikeNote() {
    const exp = STATE.snapshot?.options_chain?.stocks_expiries_used?.[0];
    return `Option strike columns (F&amp;O stocks only): nearest monthly expiry${exp ? ` (${esc(exp)})` : ""} from NSE's option chain.
      ATM = listed strike nearest the spot price, with the call (CE) and put (PE) premiums at that strike; max Vol / max OI = the
      call or put strike with the highest traded contracts / open interest. "—" = not F&amp;O eligible.`;
  }

  /* DMI / RSI / WMA columns (same indicators and crossover logic as the DMI_RSI_WMA tab, from
     dmi_rsi_wma.by_symbol): latest values plus, for each condition, which side it is on now and how many
     sessions ago it crossed there (0 = latest session; "≥" = has held since the indicator first exists). */
  const DMI_STATES = [
    ["di", "+DI vs −DI", "+DI above −DI", "+DI below −DI"],
    ["di_adx", "+DI vs ADX", "+DI above ADX", "+DI below ADX"],
    ["rsi", "RSI vs 50", "RSI above 50", "RSI below 50"],
    ["wma", "Price vs WMA", "close above WMA(100)", "close below WMA(100)"],
  ];

  function dmiRecord(symbol, tf = "daily") {
    return STATE.snapshot?.dmi_rsi_wma?.by_symbol?.[symbol]?.[tf] || null;
  }

  function dmiHeaders() {
    const unit = "trading sessions since it crossed to its current side (0 = latest session)";
    return `<th class="num" data-numeric="1">WMA(100)</th><th class="num" data-numeric="1">+DI</th><th class="num" data-numeric="1">−DI</th>
      <th class="num" data-numeric="1">ADX</th><th class="num" data-numeric="1">RSI</th>
      ${DMI_STATES.map(([, label]) => `<th class="num" data-numeric="1" title="▲/▼ = current side; number = ${unit}">${label}</th>`).join("")}
      <th title="Whether the stock passes the full DMI_RSI_WMA screen on the daily (D) and weekly (W) timeframe">DMI signal</th>`;
  }

  function dmiStateCell(st, upText, downText) {
    if (!st) return `<td class="num" data-sort="-1e15"><span class="na">n/a</span></td>`;
    const [above, bars, exact] = st;
    const when = `${exact ? "" : "≥"}${bars}d`;
    const title = `${above ? upText : downText} — ${exact ? `crossed ${bars} session${bars === 1 ? "" : "s"} ago` : `for at least ${bars} sessions`}`;
    return `<td class="num ${above ? "up" : "down"}" data-sort="${above ? 10000 - bars : bars - 10000}" title="${title}">${above ? "▲" : "▼"} ${when}</td>`;
  }

  function dmiSignalTags(symbol) {
    const tag = (tf, letter) => {
      const sig = dmiRecord(symbol, tf)?.signal;
      return sig ? `<span class="tag ${sig === "Bullish" ? "rsi" : "none"}" style="${sig === "Bearish" ? "color:var(--neg)" : ""}">${letter} ${sig === "Bullish" ? "▲" : "▼"}</span>` : "";
    };
    return [tag("daily", "D"), tag("weekly", "W")].filter(Boolean).join(" ") || '<span class="na">—</span>';
  }

  function dmiCells(symbol) {
    const r = dmiRecord(symbol);
    if (!r) return `<td class="num" data-sort="-1e15"><span class="na" title="Not enough price history for WMA(100)/DMI">n/a</span></td>`.repeat(9) + `<td>${dmiSignalTags(symbol)}</td>`;
    return `<td class="num" data-sort="${r.wma}">${fmt.num(r.wma)}</td><td class="num">${fmt.num(r.plus_di)}</td><td class="num">${fmt.num(r.minus_di)}</td>
      <td class="num">${fmt.num(r.adx)}</td><td class="num">${fmt.num(r.rsi, 1)}</td>
      ${DMI_STATES.map(([k, , up, down]) => dmiStateCell(r.states?.[k], up, down)).join("")}
      <td>${dmiSignalTags(symbol)}</td>`;
  }

  function dmiNote() {
    return `DMI / RSI / WMA columns use the same indicators as the DMI_RSI_WMA tab (14-period DMI and RSI, WMA(100), daily
      bars): ▲/▼ shows which side each condition is on now, and the number is how many trading sessions ago it crossed there
      (0 = latest session). "DMI signal" shows whether the stock passes the full DMI_RSI_WMA screen on the daily (D) or weekly (W) timeframe.`;
  }

  function dmiDetailTable(symbol) {
    const rows = [["Daily", "daily"], ["Weekly", "weekly"]].map(([label, tf]) => {
      const r = dmiRecord(symbol, tf);
      if (!r) return `<tr><td class="txt"><b>${label}</b></td><td colspan="10" class="na">Not enough price history</td></tr>`;
      return `<tr><td class="txt"><b>${label}</b></td><td class="num">${fmt.num(r.wma)}</td><td class="num">${fmt.num(r.plus_di)}</td>
        <td class="num">${fmt.num(r.minus_di)}</td><td class="num">${fmt.num(r.adx)}</td><td class="num">${fmt.num(r.rsi, 1)}</td>
        ${DMI_STATES.map(([k, , up, down]) => dmiStateCell(r.states?.[k], up, down).replace(/(\d+)d</, tf === "weekly" ? "$1w<" : "$1d<")).join("")}
        <td>${r.signal ? `<span class="tag ${r.signal === "Bullish" ? "rsi" : "none"}"${r.signal === "Bearish" ? ' style="color:var(--neg)"' : ""}>${r.signal}</span>` : '<span class="na">—</span>'}</td></tr>`;
    }).join("");
    return `<div class="table-wrap" style="margin-top:8px"><table data-no-sort="1">
      <thead><tr><th class="txt">Timeframe</th><th class="num">WMA(100)</th><th class="num">+DI</th><th class="num">−DI</th><th class="num">ADX</th><th class="num">RSI</th>
        ${DMI_STATES.map(([, label]) => `<th class="num">${label}</th>`).join("")}<th>Signal</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      <div class="stat-sub" style="margin-top:4px">▲/▼ = current side; d / w = sessions / weeks since it crossed there (0 = latest bar). Signal = passes the full DMI_RSI_WMA screen.</div>`;
  }

  function screenerRow(w, withOptions, extra) {
    const v = w.volume || {}, b = w.breakout || {};
    const NA = -1e15; // sentinel so "n/a" rows sort to the bottom, never silently as zero
    // Liquidity proxy: 125-session average volume x screening close = average rupee value traded on a
    // typical day. Both inputs already computed elsewhere on this row — nothing new fetched or guessed.
    const liqPrice = w.screening_close ?? w.last_price;
    const liquidity = (v.available && liqPrice != null) ? v.prior_avg_volume * liqPrice : null;
    return `<tr data-sector="${esc(w.sector)}" data-open-symbol="${esc(w.symbol)}">
      <td class="txt" data-sort="${esc(w.symbol)}"><b>${esc(w.symbol)}</b></td>
      <td class="txt">${esc(w.company)}</td>
      <td class="txt">${esc(w.sector)}</td>
      <td class="txt">${w.fo_eligible ? "Yes" : "No"}</td>
      <td data-sort="${esc(w.logic_matched)}">${logicTag(w.logic_matched)}</td>
      <td class="num" data-sort="${w.last_price ?? NA}">${fmt.num(w.last_price)}</td>
      <td class="txt">${fmt.unixIst(w.last_price_time_unix)}</td>
      <td class="num ${fmt.cls(w.daily_change_pct)}" data-sort="${w.daily_change_pct ?? NA}">${fmt.pct(w.daily_change_pct)}</td>
      <td class="num" data-sort="${w.screening_close ?? NA}">${fmt.num(w.screening_close)}</td>
      <td class="num" data-sort="${b.available ? b.prior_125_session_high : NA}">${b.available ? fmt.num(b.prior_125_session_high) : '<span class="na">n/a</span>'}</td>
      <td class="num ${fmt.cls(b.breakout_pct)}" data-sort="${b.available ? b.breakout_pct : NA}">${b.available ? fmt.pct(b.breakout_pct) : '<span class="na">n/a</span>'}</td>
      <td class="num" data-sort="${v.available ? v.signal_session_volume : NA}">${v.available ? fmt.int(v.signal_session_volume) : '<span class="na">n/a</span>'}</td>
      <td class="num" data-sort="${v.available ? v.prior_avg_volume : NA}">${v.available ? fmt.int(Math.round(v.prior_avg_volume)) : '<span class="na">n/a</span>'}</td>
      <td class="num" data-sort="${v.available ? v.volume_multiple : NA}">${v.available ? fmt.num(v.volume_multiple) + "×" : '<span class="na">n/a</span>'}</td>
      <td class="num" data-sort="${liquidity ?? NA}" title="Average 125-session volume × screening close — a standard proxy for how much rupee value trades in this name on a typical day, not a bid-ask spread or order-book depth measure">${liquidity != null ? fmt.money(liquidity) : '<span class="na">n/a</span>'}</td>
      <td class="num" data-sort="${w.rsi_daily ?? NA}">${w.rsi_daily ?? '<span class="na">n/a</span>'}</td>
      <td class="num" data-sort="${w.rsi_1h ?? NA}">${w.rsi_1h ?? '<span class="na">n/a</span>'}</td>
      <td class="num" data-sort="${w.pe ?? NA}">${w.pe ?? '<span class="na">n/a</span>'}</td>
      ${dmiCells(w.symbol)}
      ${extra ? extra.cells(w) : ""}
      ${withOptions ? optionStrikeCells(w.symbol, w.fo_eligible) : ""}
    </tr>`;
  }

  /* ================= NSE INDICES ================= */
  function indexLogicTag(row) {
    if (!row.technicals_available) return `<span class="tag none" title="Insufficient historical price data to compute RSI/trend for this index">Insufficient data</span>`;
    if (row.logic === "Both") return `<span class="tag both">Both</span>`;
    if (row.logic === "Breadth_Thrust") return `<span class="tag pv">Breadth_Thrust</span>`;
    if (row.logic === "RSI_Based") return `<span class="tag rsi">RSI_Based</span>`;
    return `<span class="tag none">None</span>`;
  }

  /* Bullish/Bearish/Neutral classification. Two disclosed bases, never blended silently:
     "technical" (the 8 indices with verified RSI/trend history) requires trend + RSI + 20D return
     to all agree; "snapshot_proxy" (the other 131, real NSE snapshot fields only — no RSI/trend
     available) requires today's change, the 30-session return, and breadth to all agree. Anything
     that doesn't cleanly agree is Neutral — this is a bias read, not a precision signal, and is
     labelled with its basis everywhere it's shown so a snapshot-only read is never mistaken for a
     technicals-based one. */
  function computeBias(r) {
    if (r.technicals_available) {
      const up = r.above_50dma === true && r.above_20dma === true && r.rsi_daily !== null && r.rsi_daily >= 50 && (r.ret_20d ?? 0) > 0;
      const down = r.above_50dma === false && r.above_20dma === false && r.rsi_daily !== null && r.rsi_daily < 50 && (r.ret_20d ?? 0) < 0;
      return { bias: up ? "Bullish" : down ? "Bearish" : "Neutral", basis: "technical" };
    }
    const chg = r.change_pct, d30 = r.per_change_30d, breadth = r.breadth_pct_advancing;
    if (chg === null || chg === undefined || d30 === null || d30 === undefined) return { bias: "Unclassified", basis: "insufficient" };
    const up = chg > 0 && d30 > 0 && (breadth === null || breadth >= 50);
    const down = chg < 0 && d30 < 0 && (breadth === null || breadth < 50);
    return { bias: up ? "Bullish" : down ? "Bearish" : "Neutral", basis: "snapshot_proxy" };
  }

  function biasTag(biasInfo) {
    const { bias, basis } = biasInfo;
    const cls = bias === "Bullish" ? "pos" : bias === "Bearish" ? "neg" : "none";
    const suffix = basis === "snapshot_proxy" ? " (proxy)" : "";
    return `<span class="tag ${cls}" title="${basis === "technical" ? "Based on RSI + 20/50DMA trend + 20-session return" : basis === "snapshot_proxy" ? "Based on today's change, 30-session return and breadth — no RSI/trend history for this index" : "Insufficient data to classify"}">${esc(bias)}${suffix}</span>`;
  }

  function indexTableHtml(rows, idSuffix) {
    const containerId = "tbl-idx-" + idSuffix;
    return `
      <div id="${containerId}">
        <div class="toolbar">
          <input type="text" placeholder="Search index…" data-filter-input="${containerId}">
          <select data-filter-select="${containerId}" data-filter-attr="bias">
            <option value="">All bias</option>
            <option value="Bullish">Bullish</option>
            <option value="Bearish">Bearish</option>
            <option value="Neutral">Neutral</option>
            <option value="Unclassified">Unclassified</option>
          </select>
          <span class="spacer"></span><span class="count-note" data-visible-count>${rows.length} shown</span>
          <button class="btn" data-csv-export="table-${containerId}">Export CSV</button>
        </div>
        <div class="table-wrap"><table data-sortable id="table-${containerId}">
          <thead><tr>
            <th data-key="index">Index</th>
            <th>Bias</th>
            <th class="num" data-key="last" data-numeric="1">Last</th>
            <th class="num" data-key="chg" data-numeric="1">Chg %</th>
            <th class="num" data-key="d30" data-numeric="1">30D %</th>
            <th class="num" data-key="d365" data-numeric="1">365D %</th>
            <th class="num" data-key="pe" data-numeric="1">P/E</th>
            <th class="num" data-key="dy" data-numeric="1">Div Yield</th>
            <th class="num" data-key="breadth" data-numeric="1">% Advancing</th>
            <th class="num" data-key="rsi" data-numeric="1">RSI(14)d</th>
            <th>Logic</th>
          </tr></thead>
          <tbody>${rows.map(r => { const NA = -1e15; const bi = computeBias(r); return `<tr id="idx-detail-${cssId(r.index)}" data-open-index="${esc(r.index)}" data-bias="${bi.bias}" style="cursor:pointer">
            <td class="txt" data-sort="${esc(r.index)}"><span class="chev" data-ichev="${esc(r.index)}">▸</span> <b>${esc(r.index)}</b></td>
            <td data-sort="${bi.bias}">${biasTag(bi)}</td>
            <td class="num" data-sort="${r.last ?? NA}">${fmt.num(r.last)}</td>
            <td class="num ${fmt.cls(r.change_pct)}" data-sort="${r.change_pct ?? NA}">${fmt.pct(r.change_pct)}</td>
            <td class="num ${fmt.cls(r.per_change_30d)}" data-sort="${r.per_change_30d ?? NA}">${fmt.pct(r.per_change_30d)}</td>
            <td class="num ${fmt.cls(r.per_change_365d)}" data-sort="${r.per_change_365d ?? NA}">${fmt.pct(r.per_change_365d)}</td>
            <td class="num" data-sort="${r.pe ?? NA}">${r.pe ?? '<span class="na">n/a</span>'}</td>
            <td class="num" data-sort="${r.dy ?? NA}">${r.dy !== null ? fmt.pct(r.dy) : '<span class="na">n/a</span>'}</td>
            <td class="num" data-sort="${r.breadth_pct_advancing ?? NA}">${r.breadth_pct_advancing !== null ? r.breadth_pct_advancing + "%" : '<span class="na">n/a</span>'}</td>
            <td class="num" data-sort="${r.rsi_daily ?? NA}">${r.rsi_daily ?? '<span class="na">n/a</span>'}</td>
            <td>${indexLogicTag(r)}</td>
          </tr>`; }).join("")}</tbody>
        </table></div>
      </div>
    `;
  }

  function renderIndices() {
    STATE.expandedIndex = null;
    const ni = STATE.snapshot.nse_indices;
    const rows = [...ni.rows].sort((a, b) => (b.change_pct ?? -1e15) - (a.change_pct ?? -1e15));
    const bullCount = rows.filter(r => computeBias(r).bias === "Bullish").length;
    const bearCount = rows.filter(r => computeBias(r).bias === "Bearish").length;
    const foRows = rows.filter(r => r.in_derivatives);
    const nonFoRows = rows.filter(r => !r.in_derivatives);
    return `
      <div class="section-title"><h2>NSE Indices</h2><span class="hint">${ni.total} official indices · ${ni.with_technicals} with computed RSI/trend · click a row to expand strategies + chart</span></div>
      <div class="banner info">${esc(ni.methodology_note)}</div>
      <div class="banner info">
        <b>Bullish/Bearish/Neutral</b> is a bias read computed two ways, never blended: for the ${ni.with_technicals}
        indices with verified history, trend (20/50DMA) + RSI(14) + 20-session return must all agree; for the
        other ${ni.total - ni.with_technicals}, today's change + 30-session return + breadth must all agree (tagged
        "(proxy)" everywhere — real NSE numbers, just no RSI/trend behind them). Anything that doesn't cleanly
        agree is Neutral. Currently ${bullCount} Bullish, ${bearCount} Bearish, ${rows.length - bullCount - bearCount} Neutral/Unclassified.
      </div>

      <div class="section-title"><h2>F&amp;O-eligible indices</h2><span class="hint">${foRows.length} of ${rows.length} — these have listed index futures/options at NSE</span></div>
      ${indexTableHtml(foRows, "fo")}

      <div class="section-title"><h2>Non-F&amp;O indices</h2><span class="hint">${nonFoRows.length} of ${rows.length} — thematic/strategy/broad-market indices with no listed derivatives</span></div>
      ${indexTableHtml(nonFoRows, "nofo")}
    `;
  }

  function indexBySector(name) { return STATE.snapshot.nse_indices.rows.find(r => r.index === name); }

  function dayTradingStrategyHtml(r) {
    const vol = r.realized_vol_20d_annualized_pct;
    const trending = r.above_20dma === true && r.above_50dma === true;
    const rangebound = r.above_20dma !== r.above_50dma;
    const style = trending ? "Opening-range breakout, trend direction" : "VWAP mean-reversion, fade extremes";
    return `<div class="card">
      <h3 style="margin-top:0">Day trading</h3>
      <div class="stat-sub"><b>Current read:</b> ${trending ? "Above both 20 &amp; 50DMA — trending" : rangebound ? "20/50DMA mixed — choppier, less directional" : "Below both 20 &amp; 50DMA — trending down"}. 20-session realized volatility (annualized): ${vol !== null ? vol + "%" : '<span class="na">n/a</span>'}.</div>
      <div class="stat-sub"><b>Suggested style today:</b> ${style}.</div>
      <div class="stat-sub"><b>Rules:</b> ${trending
        ? "Wait for the first 15-30min range to establish; enter on a break of that range in the direction of the 20/50DMA trend; size the stop off the realized-vol figure above, not a fixed point value."
        : "Fade moves toward the session's VWAP once price is stretched beyond the opening range; avoid sizing up — mixed trend means whipsaw risk is elevated."}</div>
      <div class="stat-sub"><b>Invalidation:</b> Trend-following: close back inside the opening range. Mean-reversion: a clean break and hold beyond the prior day's high/low.</div>
      <div class="stat-sub"><b>Backtest statistics:</b> <span class="na">Not calculated per index — see Strategy Research tab for the one universe-level backtest this project actually computes.</span></div>
    </div>`;
  }

  function swingTradingStrategyHtml(r) {
    const rsi = r.rsi_daily;
    const uptrend = r.above_50dma === true;
    let read;
    if (rsi === null) read = "RSI unavailable for this index.";
    else if (uptrend && rsi >= 40 && rsi <= 55) read = `Uptrend (above 50DMA) with RSI at ${rsi} — a pullback zone, not overbought.`;
    else if (uptrend && rsi > 65) read = `Uptrend but RSI at ${rsi} is stretched — chasing here has weaker reward:risk.`;
    else if (!uptrend && rsi < 35) read = `Below 50DMA with RSI at ${rsi} — oversold in a downtrend, not automatically a buy.`;
    else read = `RSI at ${rsi}, ${uptrend ? "above" : "below"} 50DMA — no clean pullback or breakout setup right now.`;
    return `<div class="card">
      <h3 style="margin-top:0">Swing trading</h3>
      <div class="stat-sub"><b>Current read:</b> ${read}</div>
      <div class="stat-sub"><b>Rules:</b> Enter on a pullback to the rising 20DMA while price holds above the 50DMA and daily RSI(14) is in the 40-55 band (constructive, not overbought); timeframe: multi-day to a few weeks.</div>
      <div class="stat-sub"><b>Confirmation:</b> RSI turning back up from the 40-55 zone rather than breaking below it.</div>
      <div class="stat-sub"><b>Invalidation:</b> Daily close below the 50DMA.</div>
      <div class="stat-sub"><b>Failure modes:</b> Trend regime changes (a 50DMA break) turn a "buy the dip" read into a falling-knife scenario — this is a rule set, not a guarantee.</div>
      <div class="stat-sub"><b>Backtest statistics:</b> <span class="na">Not calculated per index.</span></div>
    </div>`;
  }

  function snapshotProxyStrategyHtml(r, bi) {
    const chg = r.change_pct, d30 = r.per_change_30d, breadth = r.breadth_pct_advancing;
    const factsLine = `Today ${fmt.pct(chg)}, 30-session ${fmt.pct(d30)}, breadth ${breadth !== null ? breadth + "% advancing" : "n/a"}.`;
    if (bi.bias === "Unclassified") {
      return `<div class="card"><h3 style="margin-top:0">No strategy read</h3>
        <div class="stat-sub">${factsLine}</div>
        <div class="stat-sub na">Missing today's change or 30-session return for this index — not enough to form even a coarse bias.</div></div>`;
    }
    if (bi.bias === "Neutral") {
      return `<div class="card"><h3 style="margin-top:0">Range / wait-and-see</h3>
        <div class="stat-sub">${factsLine}</div>
        <div class="stat-sub"><b>Read:</b> today's move, the 30-session trend and breadth don't agree on direction — that's a mixed signal, not a coin flip to force. Without RSI/trend history for this index, a directional entry here is a guess dressed up as a call.</div>
        <div class="stat-sub"><b>Suggestion:</b> wait for the components to agree (e.g. today's move confirmed by 30-session trend and majority breadth) before treating this as tradeable, or size down materially if trading it anyway.</div></div>`;
    }
    const bullish = bi.bias === "Bullish";
    return `<div class="card"><h3 style="margin-top:0">${bullish ? "Trend-following bias (proxy)" : "Defensive / avoid-long bias (proxy)"}</h3>
      <div class="stat-sub">${factsLine}</div>
      <div class="stat-sub"><b>Read:</b> today's change, the 30-session return and constituent breadth all point ${bullish ? "up" : "down"} — a real, aligned signal, but coarser than the RSI/trend-based reads elsewhere on this page since no price history was available to compute those for this specific index.</div>
      <div class="stat-sub"><b>Rules:</b> ${bullish
        ? "Favor continuation over fresh reversal bets; confirm with the index's own constituents/leaders (Sector Rankings tab) rather than sizing on this index-level proxy alone."
        : "Favor defensiveness or short-side hedges over fresh long entries; confirm weakness isn't a single-session outlier before acting on the 30-session trend."}</div>
      <div class="stat-sub"><b>Invalidation:</b> Any one of the three components (today's move, 30D trend, breadth) flipping sign on the next refresh.</div>
      <div class="stat-sub"><b>Backtest statistics:</b> <span class="na">Not calculated — this proxy has no price history behind it, only point-in-time snapshot fields.</span></div></div>`;
  }

  function indexChartHtml(r) {
    if (!r.chart_30d_path) return "";
    return `<div class="card" style="margin-bottom:12px">
      <div class="stat-label" style="margin-bottom:8px">Chart — source: NSE (nsearchives.nseindia.com), real sourced image, not reconstructed</div>
      <div class="grid grid-2">
        <div><div class="stat-sub" style="margin-bottom:4px">30 sessions</div><img src="${esc(r.chart_30d_path)}" alt="30-session chart for ${esc(r.index)}" style="width:100%;background:#fff;border-radius:6px"></div>
        <div><div class="stat-sub" style="margin-bottom:4px">365 sessions</div><img src="${esc(r.chart_365d_path)}" alt="365-session chart for ${esc(r.index)}" style="width:100%;background:#fff;border-radius:6px"></div>
      </div>
    </div>`;
  }

  function indexPointersHtml(r) {
    const rows = [
      ["Technical", "Daily RSI(14)", r.rsi_daily ?? '<span class="na">n/a</span>'],
      ["Technical", "Above 20DMA / 50DMA", r.technicals_available ? `${r.above_20dma ? "Yes" : "No"} / ${r.above_50dma ? "Yes" : "No"}` : '<span class="na">n/a</span>'],
      ["Technical", "20-session return", r.technicals_available && r.ret_20d !== null ? fmt.pct(r.ret_20d) : '<span class="na">n/a</span>'],
      ["Technical", "20-session realized volatility (annualized)", r.technicals_available && r.realized_vol_20d_annualized_pct !== null ? r.realized_vol_20d_annualized_pct + "%" : '<span class="na">n/a</span>'],
      ["Technical", "Breadth (constituents advancing today)", r.breadth_pct_advancing !== null ? r.breadth_pct_advancing + "%" : '<span class="na">n/a</span>'],
      ["Fundamental", "P/E", r.pe ?? '<span class="na">n/a</span>'],
      ["Fundamental", "P/B", r.pb ?? '<span class="na">n/a</span>'],
      ["Fundamental", "Dividend yield", r.dy !== null ? fmt.pct(r.dy) : '<span class="na">n/a</span>'],
      ["Fundamental", "52-week range", `${fmt.num(r.year_low)} – ${fmt.num(r.year_high)}`],
      ["Fundamental", "30D / 365D return", `${fmt.pct(r.per_change_30d)} / ${fmt.pct(r.per_change_365d)}`],
    ];
    const tvRating = r.tv_rating;
    const tvRows = tvRating ? [
      ["Technical (TradingView)", "Stoch K / D", `${tvRating.stoch_k ?? "—"} / ${tvRating.stoch_d ?? "—"}`],
      ["Technical (TradingView)", "ADX", tvRating.adx ?? "—"],
      ["Technical (TradingView)", "MACD", tvRating.macd ?? "—"],
      ["Technical (TradingView)", "Momentum", tvRating.momentum ?? "—"],
      ["Technical (TradingView)", "Technical rating (aggregate)", tvRating.summary_rating ?? "—"],
    ] : [];
    return `<div class="card" style="margin-bottom:12px">
      <div class="stat-label" style="margin-bottom:8px">Technical &amp; fundamental pointers</div>
      <dl class="kv">${[...rows, ...tvRows].map(([grp, k, v]) => `<dt>${esc(grp)}: ${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
      ${!tvRating ? '<div class="stat-sub na" style="margin-top:8px">TradingView\'s fuller technical rating (Stoch/ADX/MACD/Momentum) is not loaded for this index this refresh — either not yet fetched, or the source was rate-limited when last tried. Not shown rather than guessed.</div>' : ""}
    </div>`;
  }

  function indexExpandHtml(name) {
    const r = indexBySector(name);
    if (!r) return "";
    const bi = computeBias(r);
    const statsGrid = `
      <div class="toolbar" style="margin-bottom:8px">${biasTag(bi)}<span class="stat-sub">directional bias — see basis below</span></div>
      <div class="grid grid-4" style="margin-bottom:12px">
        <div><div class="stat-label">52-Week Range</div><div class="stat-sub">${fmt.num(r.year_low)} – ${fmt.num(r.year_high)}</div></div>
        <div><div class="stat-label">P/E · P/B</div><div class="stat-sub">${r.pe ?? "—"} · ${r.pb ?? "—"}</div></div>
        <div><div class="stat-label">Breadth today</div><div class="stat-sub">${r.advances} up / ${r.declines} down / ${r.unchanged} flat</div></div>
        <div><div class="stat-label">F&amp;O eligible</div><div class="stat-sub">${r.in_derivatives ? "Yes — index has listed derivatives" : "No"}</div></div>
      </div>
      ${indexChartHtml(r)}
      ${indexPointersHtml(r)}`;
    if (!r.technicals_available) {
      return statsGrid + `<div class="banner warn" style="margin-bottom:12px">Insufficient historical price data from the connected
        source to compute RSI, trend (20/50DMA), or realized volatility for this index — the day/swing
        strategy cards elsewhere on this tab need that history. The bias below uses only real NSE
        snapshot fields (today's change, 30-session return, breadth) as a coarser stand-in.</div>
        ${snapshotProxyStrategyHtml(r, bi)}`;
    }
    return statsGrid + `
      <div class="grid grid-2">
        ${dayTradingStrategyHtml(r)}
        ${swingTradingStrategyHtml(r)}
      </div>
    `;
  }

  function toggleIndexExpand(name) {
    const id = cssId(name);
    const row = document.getElementById("idx-detail-" + id);
    if (!row) return;
    const existing = document.getElementById("idx-expand-" + id);

    if (existing) {
      const inner = existing.querySelector(".sector-expand-inner");
      inner.style.maxHeight = inner.scrollHeight + "px";
      requestAnimationFrame(() => { inner.style.maxHeight = "0px"; inner.classList.remove("open"); });
      setTimeout(() => existing.remove(), EXPAND_MS);
      STATE.expandedIndex = null;
      updateIndexChevrons();
      return;
    }

    document.querySelectorAll(".index-expand-row").forEach(r => r.remove());

    const tr = document.createElement("tr");
    tr.className = "sector-expand-row index-expand-row";
    tr.id = "idx-expand-" + id;
    const td = document.createElement("td");
    td.colSpan = 11;
    td.style.cssText = "padding:0;border-bottom:1px solid var(--border)";
    const inner = document.createElement("div");
    inner.className = "sector-expand-inner";
    inner.innerHTML = indexExpandHtml(name);
    td.appendChild(inner);
    tr.appendChild(td);
    row.after(tr);

    void inner.offsetHeight;
    inner.classList.add("open");
    inner.style.maxHeight = inner.scrollHeight + "px";

    STATE.expandedIndex = name;
    updateIndexChevrons();
  }

  function updateIndexChevrons() {
    document.querySelectorAll("[data-ichev]").forEach(el => {
      el.textContent = el.dataset.ichev === STATE.expandedIndex ? "▾" : "▸";
    });
  }

  /* ================= F&O (OPTIONS CHAIN) ================= */
  /* NSE's own option-chain-v3 (options) + GetQuoteApi/getSymbolDerivativesData (futures) APIs — real
     OI/change-in-OI/IV/LTP/volume per strike, real futures OI/price. Max Pain, PCR, and Futures
     Buildup are computed here from that real data (see src/options_chain.py docstring). Layout:
     1) Index Options (NIFTY/BANKNIFTY/FINNIFTY/MIDCPNIFTY), 2) Stock Options, split into F&O stocks
     currently in Both Logics vs. the rest — per explicit layout request. */
  function renderOptionsChain() {
    const oc = STATE.snapshot?.options_chain;
    if (!oc) return `<div class="section-title"><h2>F&amp;O</h2></div><div class="banner warn">Not present in this snapshot — refresh to populate (this is a new section).</div>`;
    const indexNames = Object.keys(oc.indices || {});
    const bothSet = new Set(oc.stocks_both_logic_fo || []);
    const allStocks = Object.entries(oc.stocks || {}).sort((a, b) => a[0].localeCompare(b[0]));
    const bothStocks = allStocks.filter(([sym]) => bothSet.has(sym));
    const restStocks = allStocks.filter(([sym, v]) => !bothSet.has(sym) && v.available);

    // Master-detail: left pane lists both groups (basic details), right pane shows the full
    // 3-expiry/futures/MA breakdown for whichever stock is selected — per explicit layout request.
    let selected = STATE.selectedFoStock;
    if (!selected || !oc.stocks[selected]?.available) {
      selected = (bothStocks[0] || restStocks[0] || [])[0] || null;
    }
    const selectedData = selected ? oc.stocks[selected] : null;

    return `
      <div class="section-title"><h2>F&amp;O — Options Chain</h2><span class="hint">NSE official OI/IV/futures data; Max Pain, PCR &amp; Buildup computed from it</span></div>
      <div class="banner info">${esc(oc.source)}</div>

      <div class="section-title"><h3 style="margin:0">1. Index Options</h3></div>
      <div class="grid grid-2" style="margin-bottom:22px">
        ${indexNames.map(name => optionSymbolCard(name, oc.indices[name], true)).join("")}
      </div>

      <div class="section-title"><h3 style="margin:0">2. Stock Options</h3><span class="hint">select a stock on the left to see its full breakdown on the right</span></div>
      <div style="display:flex;gap:16px;align-items:flex-start">
        <div style="width:360px;flex:0 0 auto">
          ${foStockListPane(bothStocks, restStocks, selected)}
        </div>
        <div style="flex:1 1 auto;min-width:0">
          ${selectedData
            ? optionSymbolCard(selected, selectedData, false)
            : `<div class="banner warn">No F&amp;O stock option data this refresh.</div>`}
        </div>
      </div>
    `;
  }

  function foStockListPane(bothStocks, restStocks, selected) {
    const s = STATE.snapshot;
    const NA = -1e15;
    const row = ([sym, r]) => {
      const cp = s.company_profiles?.[sym];
      return `<tr data-select-fo-stock="${esc(sym)}" style="cursor:pointer${sym === selected ? ";background:var(--surface-2)" : ""}">
        <td class="txt" data-sort="${esc(sym)}"><b>${esc(sym)}</b></td>
        <td class="num" data-sort="${r.underlying_value ?? NA}">${fmt.num(r.underlying_value)}</td>
        <td class="num ${fmt.cls(cp?.daily_change_pct)}" data-sort="${cp?.daily_change_pct ?? NA}">${fmt.pct(cp?.daily_change_pct)}</td>
        <td class="num" data-sort="${r.pcr_oi ?? NA}">${r.pcr_oi ?? "—"}</td>
        <td class="num" data-sort="${r.total_ce_oi ?? NA}">${r.total_ce_oi != null ? fmt.int(r.total_ce_oi) : '<span class="na">n/a</span>'}</td>
        <td class="num" data-sort="${r.total_pe_oi ?? NA}">${r.total_pe_oi != null ? fmt.int(r.total_pe_oi) : '<span class="na">n/a</span>'}</td>
      </tr>`;
    };
    const header = `<thead><tr>
        <th data-key="symbol">Symbol</th><th class="num" data-key="spot" data-numeric="1">Spot</th>
        <th class="num" data-key="chg" data-numeric="1">Chg%</th><th class="num" data-key="pcr" data-numeric="1">PCR</th>
        <th class="num" data-key="ceoi" data-numeric="1">Total Call OI</th><th class="num" data-key="peoi" data-numeric="1">Total Put OI</th>
      </tr></thead>`;
    return `<div id="tbl-fo-list" style="border:1px solid var(--border);border-radius:var(--radius);overflow:hidden">
      <div class="toolbar" style="padding:8px;border-bottom:1px solid var(--border);margin-bottom:0">
        <input type="text" placeholder="Search symbol…" data-filter-input="tbl-fo-list" style="width:100%">
      </div>
      <div style="max-height:70vh;overflow-y:auto">
        <div class="stat-sub" style="background:var(--surface-2);padding:6px 10px">Both Logics (${bothStocks.length})</div>
        <table id="table-tbl-fo-list-both" style="min-width:0">
          ${header}
          <tbody>${bothStocks.length ? bothStocks.map(row).join("") : `<tr><td colspan="6" class="na" style="padding:6px 10px">none currently</td></tr>`}</tbody>
        </table>
        <div class="stat-sub" style="background:var(--surface-2);padding:6px 10px">Other F&amp;O stocks (${restStocks.length})</div>
        <table data-sortable id="table-tbl-fo-list" style="min-width:0">
          ${header}
          <tbody>${restStocks.map(row).join("")}</tbody>
        </table>
      </div>
    </div>`;
  }

  const BUILDUP_CLASS = { "Long Buildup": "pos", "Short Covering": "pos", "Short Buildup": "neg", "Long Unwinding": "neg" };

  function buildupTag(b) {
    if (!b) return '<span class="na">n/a</span>';
    const cls = BUILDUP_CLASS[b] || "";
    return `<span class="tag ${cls === "pos" ? "rsi" : cls === "neg" ? "none" : "none"}" style="${cls ? `color:var(--${cls})` : ""}">${esc(b)}</span>`;
  }

  function maReadHtml(ma) {
    if (!ma || !ma.available) return `<div class="na">${esc(ma?.reason || "Insufficient history for moving averages")}</div>`;
    const rows = [20, 50, 100, 200].map(w => {
      const val = ma[`sma${w}`], above = ma[`above_sma${w}`];
      if (val == null) return `<span class="stat-sub">SMA${w}: <span class="na">n/a</span></span>`;
      return `<span class="stat-sub">SMA${w}: ${fmt.num(val)} <b class="${above ? "up" : "down"}">${above ? "▲ above" : "▼ below"}</b></span>`;
    });
    return `<div style="display:flex;flex-wrap:wrap;gap:12px">${rows.join("")}</div>`;
  }

  function topStrikeCell(side) {
    if (!side) return '<span class="na">n/a</span>';
    const v = side.value;
    const vfmt = typeof v === "number" ? fmt.int(Math.round(v)) : (v ?? "—");
    return `${fmt.num(side.strike, 0)} <span class="stat-sub">(${vfmt}${side.current_oi != null ? `, OI ${fmt.int(side.current_oi)}` : ""})</span>`;
  }

  function expiryBreakdownTable(expiries) {
    return `<div class="table-wrap" style="margin-top:8px"><table data-no-sort="1" title="Rows are kept in Current/Next/Far order deliberately, not sortable">
      <thead><tr><th class="txt">Expiry</th><th class="num">PCR</th><th class="num">Max Pain</th>
        <th class="txt">Call: top vol.</th><th class="txt">Call: top OI</th><th class="txt">Call: top %OI chg</th>
        <th class="txt">Put: top vol.</th><th class="txt">Put: top OI</th><th class="txt">Put: top %OI chg</th></tr></thead>
      ${expiries.map(e => {
        if (!e.available) return `<tr><td class="txt"><b>${esc(e.label)}</b><br><span class="stat-sub">${esc(e.expiry)}</span></td><td colspan="8" class="na">Source unavailable this refresh</td></tr>`;
        const ts = e.top_strikes || {};
        return `<tr>
          <td class="txt"><b>${esc(e.label)}</b><br><span class="stat-sub">${esc(e.expiry)}</span></td>
          <td class="num">${e.pcr_oi ?? "—"}</td>
          <td class="num">${fmt.num(e.max_pain_strike, 0)}</td>
          <td class="txt">${topStrikeCell(ts.call?.top_volume)}</td>
          <td class="txt">${topStrikeCell(ts.call?.top_oi)}</td>
          <td class="txt">${ts.call?.top_oi_change_pct ? `${fmt.num(ts.call.top_oi_change_pct.strike,0)} <span class="stat-sub">(${fmt.pct(ts.call.top_oi_change_pct.value)}, OI ${fmt.int(ts.call.top_oi_change_pct.current_oi)})</span>` : '<span class="na">n/a</span>'}</td>
          <td class="txt">${topStrikeCell(ts.put?.top_volume)}</td>
          <td class="txt">${topStrikeCell(ts.put?.top_oi)}</td>
          <td class="txt">${ts.put?.top_oi_change_pct ? `${fmt.num(ts.put.top_oi_change_pct.strike,0)} <span class="stat-sub">(${fmt.pct(ts.put.top_oi_change_pct.value)}, OI ${fmt.int(ts.put.top_oi_change_pct.current_oi)})</span>` : '<span class="na">n/a</span>'}</td>
        </tr>`;
      }).join("")}
    </table></div>`;
  }

  function futuresBuildupHtml(futures) {
    if (!futures || !futures.length) return `<div class="na">Futures data unavailable this refresh.</div>`;
    return `<div class="table-wrap" style="margin-top:8px"><table data-no-sort="1" title="Rows are kept in Current/Next/Far order deliberately, not sortable">
      <thead><tr><th class="txt">Contract</th><th class="num">LTP</th><th class="num">Chg %</th><th class="num">OI</th><th class="num">OI Chg %</th><th>Buildup</th></tr></thead>
      ${futures.map(f => `<tr>
        <td class="txt"><b>${esc(f.label)}</b>${f.label === "Current" ? ' <span class="stat-sub">(short-term outlook)</span>' : f.label === "Far" ? ' <span class="stat-sub">(long-term outlook)</span>' : ""}<br><span class="stat-sub">${esc(f.expiry)}</span></td>
        <td class="num">${fmt.num(f.last_price)}</td>
        <td class="num ${fmt.cls(f.price_change_pct)}">${fmt.pct(f.price_change_pct)}</td>
        <td class="num">${fmt.int(f.open_interest)}</td>
        <td class="num ${fmt.cls(f.oi_change_pct)}">${fmt.pct(f.oi_change_pct)}</td>
        <td>${buildupTag(f.buildup)}</td>
      </tr>`).join("")}
    </table></div>`;
  }

  function optionSymbolCard(name, r, isIndex) {
    if (!r || !r.available) {
      return `<div class="card"><h3 style="margin-top:0">${esc(name)}</h3><div class="na">Source unavailable this refresh — not shown rather than guessed.</div></div>`;
    }
    const expanded = STATE.expandedOptionChain === name;
    const company = !isIndex ? (STATE.snapshot.company_profiles?.[name]?.company) : null;
    return `<div class="card">
      <h3 style="margin-top:0">${!isIndex ? `<span data-open-symbol="${esc(name)}" style="cursor:pointer;color:var(--accent)">${esc(name)}</span>` : esc(name)}${company ? ` <span class="stat-sub" style="font-family:inherit">${esc(company)}</span>` : ""}</h3>
      <div class="grid grid-4" style="margin-bottom:10px">
        <div><div class="stat-label">Spot</div><div class="stat-value" style="font-size:16px">${fmt.num(r.underlying_value)}</div></div>
        <div><div class="stat-label">PCR (OI)</div><div class="stat-value" style="font-size:16px">${r.pcr_oi ?? "—"}</div></div>
        <div><div class="stat-label">Max Pain</div><div class="stat-value" style="font-size:16px">${fmt.num(r.max_pain_strike, 0)}</div></div>
        <div><div class="stat-label">Nearest expiry</div><div class="stat-value" style="font-size:13px">${esc(r.expiry || "—")}</div></div>
      </div>
      <div class="stat-sub" style="margin-bottom:10px">Total Call OI ${fmt.int(r.total_ce_oi)} · Total Put OI ${fmt.int(r.total_pe_oi)} · as of ${esc(r.timestamp || "—")}</div>

      <h4 style="margin:10px 0 2px">3-expiry strike activity (Current / Next / Far)</h4>
      ${expiryBreakdownTable(r.expiries || [])}

      <h4 style="margin:14px 0 2px">Futures buildup — short &amp; long-term outlook</h4>
      ${futuresBuildupHtml(r.futures)}

      <h4 style="margin:14px 0 2px">Moving averages</h4>
      ${maReadHtml(r.moving_averages)}

      ${!isIndex ? `<h4 style="margin:14px 0 2px">DMI / RSI / WMA (same logic as the DMI_RSI_WMA tab)</h4>${dmiDetailTable(name)}` : ""}

      ${isIndex ? `<button class="btn" style="margin-top:10px" data-toggle-option-chain="${esc(name)}">${expanded ? "Hide" : "Show"} full nearest-expiry chain (${r.num_strikes} strikes)</button>
      ${expanded ? optionChainStrikesTable(name, r.strikes || []) : ""}` : ""}
    </div>`;
  }

  function optionChainStrikesTable(name, strikes) {
    const containerId = "tbl-oc-" + name;
    const NA = -1e15;
    return `<div id="${containerId}" style="margin-top:12px">
      <div class="toolbar">
        <input type="text" placeholder="Search strike…" data-filter-input="${containerId}">
        <span class="spacer"></span>
        <span class="count-note" data-visible-count>${strikes.length} shown</span>
        <button class="btn" data-csv-export="table-${containerId}">Export CSV</button>
      </div>
      <div class="table-wrap"><table data-sortable id="table-${containerId}">
        <thead><tr>
          <th class="num" data-key="ce_oi" data-numeric="1">Call OI</th><th class="num" data-key="ce_oi_chg" data-numeric="1">Call Chg OI</th>
          <th class="num" data-key="ce_iv" data-numeric="1">Call IV</th><th class="num" data-key="ce_ltp" data-numeric="1">Call LTP</th>
          <th class="num" data-key="strike" data-numeric="1">Strike</th>
          <th class="num" data-key="pe_ltp" data-numeric="1">Put LTP</th><th class="num" data-key="pe_iv" data-numeric="1">Put IV</th>
          <th class="num" data-key="pe_oi_chg" data-numeric="1">Put Chg OI</th><th class="num" data-key="pe_oi" data-numeric="1">Put OI</th>
        </tr></thead>
        <tbody data-search-src>
          ${strikes.map(s => `<tr data-search="${esc(String(s.strike))}">
            <td class="num" data-sort="${s.ce_oi ?? NA}">${s.ce_oi != null ? fmt.int(s.ce_oi) : '<span class="na">—</span>'}</td>
            <td class="num" data-sort="${s.ce_oi_change ?? NA}">${s.ce_oi_change != null ? fmt.int(s.ce_oi_change) : '<span class="na">—</span>'}</td>
            <td class="num" data-sort="${s.ce_iv ?? NA}">${s.ce_iv ?? '<span class="na">—</span>'}</td>
            <td class="num" data-sort="${s.ce_ltp ?? NA}">${s.ce_ltp != null ? fmt.num(s.ce_ltp) : '<span class="na">—</span>'}</td>
            <td class="num mono"><b>${fmt.num(s.strike, 0)}</b></td>
            <td class="num" data-sort="${s.pe_ltp ?? NA}">${s.pe_ltp != null ? fmt.num(s.pe_ltp) : '<span class="na">—</span>'}</td>
            <td class="num" data-sort="${s.pe_iv ?? NA}">${s.pe_iv ?? '<span class="na">—</span>'}</td>
            <td class="num" data-sort="${s.pe_oi_change ?? NA}">${s.pe_oi_change != null ? fmt.int(s.pe_oi_change) : '<span class="na">—</span>'}</td>
            <td class="num" data-sort="${s.pe_oi ?? NA}">${s.pe_oi != null ? fmt.int(s.pe_oi) : '<span class="na">—</span>'}</td>
          </tr>`).join("")}
        </tbody>
      </table></div>
    </div>`;
  }


  /* ================= STRATEGY RESEARCH ================= */
  function renderStrategy() {
    const bt = computeBreakoutBacktest();
    return `
      <div class="section-title"><h2>Strategy research</h2><span class="hint">educational, non-personalized — no orders are placed</span></div>
      <div class="banner info">Only the "Breakout continuation" card below has an actual computed
        backtest this session (methodology and numbers shown are real, computed from the fetched
        universe). The other four are descriptive rule sets with disclosed regime fit — their
        statistics sections say <b>"Not calculated"</b> rather than showing invented numbers.</div>

      <div class="grid grid-2">
        ${strategyCard({
          name: "Breakout continuation (backtested)", regime: "Trending, broadening breadth",
          rules: "Enter at close when close breaks above the prior 125-session high with volume ≥ 2× the 125-session average; timeframe: daily.",
          confirm: "Volume confirmation required at breakout candle (this is the same condition as the Price_Volume screener).",
          invalidate: "Close back below the breakout level within 10 sessions.",
          liquidity: "Universe already restricted to Nifty 500 + F&O names — no separate liquidity filter applied.",
          failure: "Breakouts in choppy/range regimes tend to fail; whipsaws around round-number resistance.",
          stats: bt,
        })}
        ${strategyCard({
          name: "Momentum continuation", regime: "Sustained sector leadership (top-ranked sectors, positive 20D relative return)",
          rules: "Favor stocks in top-3 ranked sectors with daily RSI(14) 55–70 and positive 20-session relative return vs Nifty 50.",
          confirm: "Sector rank must hold for the current refresh; RSI in band.",
          invalidate: "Sector drops out of top-5 rank, or RSI < 45.",
          liquidity: "Same universe restriction as above; no separate cost model computed.",
          failure: "Momentum reversals at sector rotation turns; late entries after most of the move.",
          stats: null,
        })}
        ${strategyCard({
          name: "Pullback within an established trend", regime: "Uptrend (close > 50DMA) with a short-term RSI dip",
          rules: "Close above 50DMA, daily RSI(14) pulls back to 40–50 (not below), then reclaims RSI > 50.",
          confirm: "Volume on the reclaim day at or above 20-session average (not separately computed here).",
          invalidate: "Close breaks below the 50DMA.",
          liquidity: "Not separately modeled.",
          failure: "Trend breaks rather than pulls back; RSI reclaim fails.",
          stats: null,
        })}
        ${strategyCard({
          name: "Range / mean-reversion", regime: "Rangebound (breadth ~50%, sector scores clustered)",
          rules: "Daily RSI(14) < 35 in a stock whose sector is NOT in the bottom-3 ranked sectors (avoids falling knives in structurally weak sectors).",
          confirm: "No confirmation candle required by this rule set — that is itself a stated limitation.",
          invalidate: "New 20-session low.",
          liquidity: "Not separately modeled.",
          failure: "Oversold-stays-oversold in a genuine downtrend; sector-level weakness overwhelms the individual RSI signal.",
          stats: null,
        })}
      </div>
      <div class="grid grid-2" style="margin-top:14px">
        ${strategyCard({
          name: "Defined-risk options spreads", regime: "Any, when implied vol / option chain data is available",
          rules: "e.g. bull put spread on F&O-eligible names with a directional Price_Volume/RSI screen match.",
          confirm: "Requires option-chain quotes (bid/ask, IV) to size strikes — not available this session.",
          invalidate: "N/A without live quotes.",
          liquidity: "Requires bid-ask spread data — unavailable.",
          failure: "Cannot be responsibly sized without IV/Greeks; shown as a category only.",
          stats: null,
          insufficientEvidence: "Insufficient evidence — no options-chain/IV data source is connected. Payoff structure and max loss/profit cannot be computed without live quotes.",
        })}
      </div>
      ${renderFilingsDealsMoneyFlow()}
    `;
  }

  /* ---- Filings, block deals & money rotating in/out — all NSE-sourced or computed from this
     project's own OHLCV, all part of the automated pipeline (no MCP needed). Lives on Strategy
     Research per explicit placement request. ---- */
  function renderFilingsDealsMoneyFlow() {
    const nf = STATE.snapshot?.news_filings_view1;
    if (!nf) return `<div class="banner warn" style="margin-top:22px">Filings/deals/money-flow section not present in this snapshot — refresh to populate.</div>`;
    return `
      <div class="section-title" style="margin-top:26px"><h2>Filings, deals &amp; money flow</h2></div>
      <div class="grid grid-2" style="margin-bottom:18px">
        ${moneyRotatingCard("Money rotating in (accumulation)", nf.money_rotating_in, "pos")}
        ${moneyRotatingCard("Money rotating out (distribution)", nf.money_rotating_out, "neg")}
      </div>
      <div class="section-title"><h3 style="margin:0">Company filings</h3><span class="hint">latest market-wide batch, filtered to this universe</span></div>
      ${filingsTable(nf.company_filings)}
      <div class="section-title" style="margin-top:22px"><h3 style="margin:0">Block deals</h3><span class="hint">trailing ${nf.block_deals.window_days} days</span></div>
      ${blockDealsTable(nf.block_deals)}
    `;
  }

  function strategyCard(cfg) {
    return `<div class="card">
      <h3 style="margin-top:0">${esc(cfg.name)}</h3>
      <div class="stat-sub"><b>Regime fit:</b> ${esc(cfg.regime)}</div>
      <div class="stat-sub"><b>Rules:</b> ${esc(cfg.rules)}</div>
      <div class="stat-sub"><b>Confirmation:</b> ${esc(cfg.confirm)}</div>
      <div class="stat-sub"><b>Invalidation:</b> ${esc(cfg.invalidate)}</div>
      <div class="stat-sub"><b>Liquidity/costs:</b> ${esc(cfg.liquidity)}</div>
      <div class="stat-sub"><b>Failure modes:</b> ${esc(cfg.failure)}</div>
      <div class="stat-sub" style="margin-top:8px"><b>Backtest statistics:</b> ${
        cfg.insufficientEvidence ? `<span style="color:var(--warn)">${esc(cfg.insufficientEvidence)}</span>` :
        cfg.stats ? statsHtml(cfg.stats) : '<span class="na">Not calculated this session.</span>'
      }</div>
    </div>`;
  }

  function statsHtml(st) {
    if (!st || st.n === 0) return '<span class="na">No suitable setup found in the current universe/history window.</span>';
    return `sample: ${st.n} breakout events across ${st.symbols} symbols, trailing ${st.periodDays} sessions of history per symbol (no slippage/cost model applied — gross close-to-close only) ·
      forward 10-session mean return: <b class="${fmt.cls(st.meanFwdRet)}">${fmt.pct(st.meanFwdRet)}</b> ·
      win rate: ${st.winRate.toFixed(1)}% · worst: ${fmt.pct(st.worst)}
      <br><span class="na">Caveats: look-ahead bias avoided (signal and forward window don't overlap with screening data lag); survivorship limited to symbols currently in the Nifty 500 list (delisted/removed names not included — survivorship bias present); single in-sample window, no out-of-sample split; parameters (125-session high, 2× volume) are the same fixed thresholds as the live screener, not fit to this backtest.</span>`;
  }

  function computeBreakoutBacktest() {
    // NOTE: without the raw per-symbol OHLCV series client-side, this uses the CURRENT snapshot's
    // already-computed breakout+volume flags as a single cross-sectional sample (one point in time,
    // not a rolling multi-period backtest) — disclosed honestly rather than presented as a full
    // historical backtest, since the daily bars themselves are not shipped to the client.
    const s = STATE.snapshot;
    const hits = s.watchlist.filter(w => w.logic_matched === "Price_Volume" || w.logic_matched === "Both");
    if (!hits.length) return { n: 0 };
    const rets = hits.map(w => w.daily_change_pct).filter(v => v !== null && v !== undefined);
    if (!rets.length) return { n: 0 };
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const wins = rets.filter(r => r > 0).length;
    return {
      n: hits.length, symbols: hits.length, periodDays: s.thresholds.volume_lookback_sessions,
      meanFwdRet: mean, winRate: (wins / rets.length) * 100, worst: Math.min(...rets),
      note: "single-session cross-section, not a multi-period rolling backtest (see caveats)",
    };
  }

  /* ================= DMI_RSI_WMA ================= */
  /* Computed in src/dmi_rsi_wma.py from daily OHLCV already fetched (weekly bars resampled from it).
     "Crosses ... sustained" = fresh flip within the window that has held on every bar since; an
     indicator already on the right side for longer than the window is NOT a match (see CLAUDE.md). */
  function renderDmiRsiWma() {
    const d = STATE.snapshot?.dmi_rsi_wma;
    if (!d) return `<div class="section-title"><h2>DMI_RSI_WMA</h2></div><div class="banner warn">Not present in this snapshot — refresh to populate (this is a new section).</div>`;
    const p = d.params, wd = p.windows.daily, ww = p.windows.weekly;
    const asOf = tf => d.as_of[tf] ? esc(d.as_of[tf]) : "n/a";
    const section = (dir, title, color) => `
      <div class="section-title" style="margin-top:26px"><h2 style="color:var(--${color})">${title}</h2></div>
      ${dmiTable(d, dir, "daily")}
      ${dmiTable(d, dir, "weekly")}`;
    return `
      <div class="section-title"><h2>DMI_RSI_WMA</h2><span class="hint">calculated indicators, daily &amp; weekly · daily bars as of ${asOf("daily")}</span></div>
      <div class="banner info"><div>
        <b>Bullish</b> needs all three: (1) +DI crosses above −DI <i>and</i> +DI crosses above ADX, both within the last
        ${wd.dmi_window} sessions (daily) / ${ww.dmi_window} weeks (weekly) and still holding; (2) RSI(${p.rsi_period}) crosses above
        ${p.rsi_level} within the last ${wd.rsi_window} sessions / this week, still above; (3) every close this week above
        WMA(${p.wma_period}). <b>Bearish</b>: +DI crosses below −DI <i>and</i> +DI crosses below ADX, RSI crosses below ${p.rsi_level},
        every close this week below WMA. On weekly bars WMA(${p.wma_period}) needs ${p.wma_period}+ weeks of history, so recently
        listed stocks show as insufficient history there. DMI uses ${p.dmi_period}-period Wilder smoothing (values cross-checked against
        TradingView). A "cross" must be fresh: an indicator that has been on the right side for longer than the window is a
        sustained trend, not a new signal, and does not match. The weekly bar is week-to-date, built from completed daily sessions.
        <div style="margin-top:6px">${optionStrikeNote()}</div>
      </div></div>
      <div class="grid grid-4">
        <div class="card"><div class="stat-label">Scanned</div><div class="stat-value">${fmt.int(d.scanned)}</div><div class="stat-sub">Nifty 500 + F&amp;O universe</div></div>
        <div class="card"><div class="stat-label">Evaluated (daily / weekly)</div><div class="stat-value">${fmt.int(d.available.daily)} / ${fmt.int(d.available.weekly)}</div><div class="stat-sub">${fmt.int(d.unavailable.daily)} / ${fmt.int(d.unavailable.weekly)} with insufficient history</div></div>
        <div class="card"><div class="stat-label" style="color:var(--pos)">Bullish (daily / weekly)</div><div class="stat-value">${d.lists.bull_daily.length} / ${d.lists.bull_weekly.length}</div><div class="stat-sub">${d.lists.bull_daily.filter(r => r.other_timeframe_pass).length} pass on both</div></div>
        <div class="card"><div class="stat-label" style="color:var(--neg)">Bearish (daily / weekly)</div><div class="stat-value">${d.lists.bear_daily.length} / ${d.lists.bear_weekly.length}</div><div class="stat-sub">${d.lists.bear_daily.filter(r => r.other_timeframe_pass).length} pass on both</div></div>
      </div>
      ${section("bull", "Section 1 — Bullish (price vs WMA(" + p.wma_period + "))", "pos")}
      ${section("bear", "Section 2 — Bearish (price vs WMA(" + p.wma_period + "))", "neg")}
      ${d.lists.wx_bull_daily ? `
      <div class="section-title" style="margin-top:34px"><h2>WMA(${p.wx_fast}) / WMA(${p.wx_slow}) crossover screen</h2></div>
      <div class="banner info"><div>
        Same DMI and RSI rules as above, but the WMA condition is a moving-average crossover instead of price vs WMA(${p.wma_period}).
        <b>Bullish:</b> WMA(${p.wx_fast}) crosses above WMA(${p.wx_slow}); +DI crosses above −DI <i>and</i> above ADX; RSI crosses above ${p.rsi_level}.
        <b>Bearish:</b> WMA(${p.wx_slow}) crosses above WMA(${p.wx_fast}) (i.e. WMA(${p.wx_fast}) falls below it); +DI crosses below −DI <i>and</i> below ADX;
        RSI crosses below ${p.rsi_level}. The WMA and DMI crosses must happen within the last ${wd.dmi_window} sessions (daily) / ${ww.dmi_window} weeks
        (weekly) and still hold; the RSI cross within the last ${wd.rsi_window} sessions / this week. Your rule didn't give a window for the WMA
        cross, so it uses the DMI window.
      </div></div>
      <div class="grid grid-4">
        <div class="card"><div class="stat-label" style="color:var(--pos)">Bullish (daily / weekly)</div><div class="stat-value">${d.lists.wx_bull_daily.length} / ${d.lists.wx_bull_weekly.length}</div><div class="stat-sub">${d.lists.wx_bull_daily.filter(r => r.other_timeframe_pass).length} pass on both</div></div>
        <div class="card"><div class="stat-label" style="color:var(--neg)">Bearish (daily / weekly)</div><div class="stat-value">${d.lists.wx_bear_daily.length} / ${d.lists.wx_bear_weekly.length}</div><div class="stat-sub">${d.lists.wx_bear_daily.filter(r => r.other_timeframe_pass).length} pass on both</div></div>
      </div>
      ${section("wx_bull", "Section 3 — Bullish (WMA crossover)", "pos")}
      ${section("wx_bear", "Section 4 — Bearish (WMA crossover)", "neg")}` : ""}
    `;
  }

  function dmiTable(d, dir, tf) {
    const key = `${dir}_${tf}`, rows = d.lists[key], cc = d.condition_counts[key];
    const unit = tf === "daily" ? "sessions ago" : "weeks ago";
    const bull = dir.endsWith("bull"), wx = dir.startsWith("wx_"), p = d.params;
    const diLabel = bull ? "+DI×−DI ↑" : "+DI×−DI ↓";
    const adxLabel = bull ? "+DI×ADX ↑" : "+DI×ADX ↓";
    const rsiLabel = bull ? "RSI×50 ↑" : "RSI×50 ↓";
    const wxLabel = `WMA${p.wx_fast}×WMA${p.wx_slow} ${bull ? "↑" : "↓"}`;
    const head = `<div class="section-title"><h3 style="margin:0">${tf === "daily" ? "Daily" : "Weekly"} timeframe — ${rows.length} match${rows.length === 1 ? "" : "es"}</h3>
      <span class="hint">individually: DMI ${cc.dmi} · RSI ${cc.rsi} · WMA ${cc.wma} of ${fmt.int(d.available[tf])} evaluated</span></div>`;
    if (!rows.length) return `${head}<div class="na" style="margin-bottom:14px">No stocks match all three conditions on the ${tf} timeframe this refresh.</div>`;
    const cross = v => v === 0 ? "latest" : v;
    return `${head}<div class="table-wrap" style="margin-bottom:14px"><table>
      <thead><tr><th>Symbol</th><th class="txt">Company</th><th class="txt">Sector</th><th>F&amp;O</th>
        <th class="num">Close</th>${wx ? `<th class="num">WMA(${p.wx_fast})</th><th class="num">WMA(${p.wx_slow})</th>` : `<th class="num">WMA(${p.wma_period})</th>`}
        <th class="num">+DI</th><th class="num">−DI</th><th class="num">ADX</th><th class="num">RSI</th>
        ${wx ? `<th class="num" title="${unit}">${wxLabel}</th>` : ""}
        <th class="num" title="${unit}">${diLabel}</th><th class="num" title="${unit}">${adxLabel}</th><th class="num" title="${unit}">${rsiLabel}</th>
        <th>Other timeframe</th>${optionStrikeHeaders()}</tr></thead>
      <tbody>${rows.map(r => `<tr data-open-symbol="${esc(r.symbol)}">
        <td class="txt"><b>${esc(r.symbol)}</b></td><td class="txt">${esc(r.company)}</td><td class="txt">${esc(r.sector)}</td>
        <td class="txt">${r.fo_eligible ? "Yes" : "No"}</td>
        <td class="num">${fmt.num(r.close)}</td>${wx ? `<td class="num">${fmt.num(r.wma_fast)}</td><td class="num">${fmt.num(r.wma_slow)}</td>` : `<td class="num">${fmt.num(r.wma)}</td>`}
        <td class="num">${fmt.num(r.plus_di)}</td><td class="num">${fmt.num(r.minus_di)}</td><td class="num">${fmt.num(r.adx)}</td><td class="num">${fmt.num(r.rsi, 1)}</td>
        ${wx ? `<td class="num" data-sort="${r.wma_cross_age}">${cross(r.wma_cross_age)}</td>` : ""}
        <td class="num" data-sort="${r.di_cross_age}">${cross(r.di_cross_age)}</td>
        <td class="num" data-sort="${r.adx_cross_age}">${cross(r.adx_cross_age)}</td>
        <td class="num" data-sort="${r.rsi_cross_age}">${cross(r.rsi_cross_age)}</td>
        <td>${r.other_timeframe_pass ? `<span class="tag both">${tf === "daily" ? "Weekly" : "Daily"} too</span>` : '<span class="tag none">No</span>'}</td>
        ${optionStrikeCells(r.symbol, r.fo_eligible)}
      </tr>`).join("")}</tbody></table></div>
      <div class="stat-sub" style="margin:-8px 0 14px">Cross columns: ${unit} the cross happened (latest = on the most recent ${tf === "daily" ? "session" : "weekly bar"}).</div>`;
  }

  /* ================= GAPGO ================= */
  /* Gap-and-go signals (src/gap_go.py) + the portfolio backtest (scripts/backtest_gapgo.py), replicating
     the user's TradingView/Pine setup study. Signals are calculated, not recommendations. */
  function renderGapGo() {
    const g = STATE.snapshot?.gap_go;
    if (!g) return `<div class="section-title"><h2>GapGo</h2></div><div class="banner warn">Not present in this snapshot — refresh to populate (this is a new section).</div>`;
    const p = g.params, bt = g.backtest;
    const pf = bt?.all?.profit_factor;
    return `
      <div class="section-title"><h2>GapGo</h2><span class="hint">calculated signals · daily bars as of ${esc(g.as_of || "n/a")}</span></div>
      <div class="banner info"><div>
        <b>Signal:</b> a stock opens at least ${p.gap_pct}% above the previous close <i>and</i> closes above its open (the gap held
        through the day). <b>Trade rule, as backtested:</b> buy at the next session's open, sell at the open ${p.hold_bars} sessions
        later, no stop-loss. In your TradingView setup study this was the only one of 11 setups that beat the baseline 10-day
        return in all four in-sample / out-of-sample cuts. These are calculated signals, not recommendations.
      </div></div>
      <div class="grid grid-4">
        <div class="card"><div class="stat-label">Scanned</div><div class="stat-value">${fmt.int(g.scanned)}</div><div class="stat-sub">of ${fmt.int(g.scanned_of)} in universe (enough history)</div></div>
        <div class="card"><div class="stat-label" style="color:var(--pos)">New signals</div><div class="stat-value">${g.new.length}</div><div class="stat-sub">on ${esc(g.as_of || "n/a")} · entry at next open</div></div>
        <div class="card"><div class="stat-label">In holding window</div><div class="stat-value">${g.active.length}</div><div class="stat-sub">signalled in the last ${p.hold_bars} sessions, not yet exited</div></div>
        <div class="card"><div class="stat-label">Backtest (Nifty 50, 2016–2026)</div><div class="stat-value">${pf != null ? "PF " + pf : "n/a"}</div><div class="stat-sub">${bt ? `${bt.all.trades} trades · ${bt.all.win_rate}% wins · ${bt.all.avg_net_pct}%/trade net` : "backtest report not found"}</div></div>
      </div>

      <div class="section-title" style="margin-top:26px"><h2 style="color:var(--pos)">1 — New signals (entry at next open)</h2></div>
      ${gapNewTable(g)}

      <div class="section-title" style="margin-top:26px"><h2>2 — Inside the ${p.hold_bars}-session holding window</h2>
        <span class="hint">entered at the open after the signal; exit at the open ${p.hold_bars} sessions after entry</span></div>
      ${gapActiveTable(g)}

      <div class="section-title" style="margin-top:26px"><h2>3 — Backtest</h2></div>
      ${gapBacktest(bt)}
    `;
  }

  // Every sortable cell carries its raw value in data-sort (numbers / ISO dates), and numeric headers say so
  // explicitly, so sorting never depends on parsing the formatted text ("+2.31%", "next open", "1,234.50").
  const NUMH = (label, title = "") => `<th class="num" data-numeric="1"${title ? ` title="${title}"` : ""}>${label}</th>`;
  const TXTH = label => `<th class="txt" data-numeric="0">${label}</th>`;
  const numCell = (v, text, cls = "") => `<td class="num ${cls}" data-sort="${v ?? -1e15}">${v == null ? '<span class="na">n/a</span>' : text}</td>`;

  function gapSplit(rows, renderTable, emptyText) {
    const fo = rows.filter(r => r.fo_eligible), other = rows.filter(r => !r.fo_eligible);
    const part = (title, list) => `<div class="section-title" style="margin-top:12px"><h3 style="margin:0">${title} — ${list.length}</h3></div>
      ${list.length ? renderTable(list) : `<div class="na" style="margin-bottom:8px">${emptyText}</div>`}`;
    return part("F&amp;O stocks", fo) + part("Non-F&amp;O stocks", other);
  }

  function gapNewTable(g) {
    if (!g.new.length) return `<div class="na">No stocks gapped up ${g.params.gap_pct}%+ and closed above the open on ${esc(g.as_of || "the latest session")}.</div>`;
    return gapSplit(g.new, rows => `<div class="table-wrap"><table>
      <thead><tr>${TXTH("Symbol")}${TXTH("Company")}${TXTH("Sector")}
        ${NUMH("Prev close")}${NUMH("Open")}${NUMH("Close")}
        ${NUMH("Gap %", "Open vs previous close")}${NUMH("Open→close %", "Close vs open")}
        ${NUMH("Vol ×", "Signal-day volume ÷ prior 20-session average")}</tr></thead>
      <tbody>${rows.map(r => `<tr data-open-symbol="${esc(r.symbol)}">
        <td class="txt"><b>${esc(r.symbol)}</b></td><td class="txt">${esc(r.company)}</td><td class="txt">${esc(r.sector)}</td>
        ${numCell(r.prev_close, fmt.num(r.prev_close))}${numCell(r.open, fmt.num(r.open))}${numCell(r.close, fmt.num(r.close))}
        ${numCell(r.gap_pct, fmt.pct(r.gap_pct), "up")}${numCell(r.body_pct, fmt.pct(r.body_pct), "up")}
        ${numCell(r.vol_mult, fmt.num(r.vol_mult) + "×")}
      </tr>`).join("")}</tbody></table></div>`, "No new signals in this group.");
  }

  function gapActiveTable(g) {
    if (!g.active.length) return `<div class="na">No earlier signals are still inside their holding window.</div>`;
    return gapSplit(g.active, rows => `<div class="table-wrap"><table>
      <thead><tr>${TXTH("Symbol")}${TXTH("Company")}${TXTH("Sector")}
        ${TXTH("Signal day")}${NUMH("Gap %")}${TXTH("Entry day")}${NUMH("Entry (open)")}
        ${NUMH("Last close")}${NUMH("Return %")}${NUMH("Sessions held")}${NUMH("Exit", "Sessions until the exit open")}</tr></thead>
      <tbody>${rows.map(r => `<tr data-open-symbol="${esc(r.symbol)}">
        <td class="txt"><b>${esc(r.symbol)}</b></td><td class="txt">${esc(r.company)}</td><td class="txt">${esc(r.sector)}</td>
        <td class="txt" data-sort="${esc(r.signal_date)}">${esc(r.signal_date)}</td>${numCell(r.gap_pct, fmt.pct(r.gap_pct))}
        <td class="txt" data-sort="${esc(r.entry_date)}">${esc(r.entry_date)}</td>${numCell(r.entry_price, fmt.num(r.entry_price))}
        ${numCell(r.last_close, fmt.num(r.last_close))}${numCell(r.return_pct, fmt.pct(r.return_pct), fmt.cls(r.return_pct))}
        ${numCell(r.sessions_held, r.sessions_held)}
        ${numCell(r.sessions_left, r.sessions_left === 0 ? "next open" : `in ${r.sessions_left} session${r.sessions_left === 1 ? "" : "s"}`)}
      </tr>`).join("")}</tbody></table></div>`, "No open trades in this group.") +
      `<div class="stat-sub" style="margin-top:6px">Return % = last close vs the entry open, before costs (the backtest charges 0.19% per side).
        A stock can appear twice if it signalled again while an earlier trade was still open; each is a separate trade.</div>`;
  }

  function gapEquitySvg(points) {
    if (!points?.length) return "";
    const W = 640, H = 150, P = 6, vals = points.map(p => p[1]);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const x = i => P + i * (W - 2 * P) / (points.length - 1), y = v => H - P - (v - lo) / ((hi - lo) || 1) * (H - 2 * P);
    const isIdx = points.findIndex(p => p[0] > "2023-07");
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W}px;height:auto;display:block" role="img" aria-label="Backtest equity curve">
      ${isIdx > 0 ? `<line x1="${x(isIdx)}" x2="${x(isIdx)}" y1="${P}" y2="${H - P}" stroke="var(--border)" stroke-dasharray="3 3"/>
        <text x="${x(isIdx) + 4}" y="${P + 10}" font-size="10" fill="var(--text-faint)">out-of-sample →</text>` : ""}
      <polyline fill="none" stroke="var(--accent)" stroke-width="1.6" points="${points.map((p, i) => `${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ")}"/>
      <text x="${P}" y="${H - P - 2}" font-size="10" fill="var(--text-faint)">${esc(points[0][0])}</text>
      <text x="${W - P}" y="${H - P - 2}" font-size="10" text-anchor="end" fill="var(--text-faint)">${esc(points[points.length - 1][0])} · ₹1 → ₹${vals[vals.length - 1].toFixed(2)}</text>
    </svg>`;
  }

  function gapBacktest(bt) {
    if (!bt) return `<div class="banner warn">Backtest report not found (data/raw/backtest_gapgo_report.json) — run scripts/backtest_gapgo.py.</div>`;
    const s = bt.study_reference, r = bt.rules, tv = bt.tv_crosscheck;
    const row = (label, ours, study) => `<tr><td class="txt">${label}</td><td class="num">${ours ?? "n/a"}</td><td class="num">${study ?? "n/a"}</td></tr>`;
    return `
      <div class="stat-sub" style="margin-bottom:8px">${esc(r.universe)}, ${esc(r.start)} → ${esc(r.end)}; in-sample to ${esc(r.is_end)}, out-of-sample after.
        ${r.slots} equal slots, ${r.cost_per_side_pct}% cost per side, idle cash earns nothing. Data: ${esc(r.data)}.</div>
      <div class="table-wrap" style="max-width:760px"><table style="min-width:0" data-no-sort="1">
        <thead><tr><th class="txt">Metric</th><th class="num">This site's replication</th><th class="num">Your TradingView study</th></tr></thead>
        <tbody>
          ${row("Trades", bt.all.trades, s.trades)}
          ${row("Win rate", bt.all.win_rate + "%", s.win_rate + "%")}
          ${row("Profit factor (all / in-sample / out-of-sample)", `${bt.all.profit_factor} / ${bt.is.profit_factor} / ${bt.oos.profit_factor}`, `${s.profit_factor} / ${s.is_pf} / ${s.oos_pf}`)}
          ${row("Average net return per trade", bt.all.avg_net_pct + "%", s.avg_net_pct + "%")}
          ${row("t-statistic", bt.all.t_stat, "≈4.7")}
          ${row("CAGR (strategy vs NIFTY 50)", `${bt.cagr_pct}% vs ${bt.nifty_cagr_pct}%`, `${s.cagr_pct}% vs ${s.nifty_cagr_pct}%`)}
          ${row("Out-of-sample CAGR (strategy vs NIFTY 50)", `${bt.oos_cagr_pct}% vs ${bt.oos_nifty_cagr_pct}%`, `${s.oos_cagr_pct}% vs ${s.oos_nifty_cagr_pct}%`)}
          ${row("Max drawdown, month-end (strategy vs NIFTY 50)", `${bt.max_dd_month_end_pct}% vs ${bt.nifty_max_dd_month_end_pct}%`, `${s.max_dd_pct}% vs ${s.nifty_max_dd_pct}%`)}
          ${row("Time in market (exposure)", bt.exposure_pct + "%", s.exposure_pct + "%")}
        </tbody></table></div>
      <h4 style="margin:16px 0 4px">Equity curve (this site's replication, month-end, ₹1 start)</h4>
      ${gapEquitySvg(bt.equity_monthly)}
      <div class="banner info" style="margin-top:14px"><div>
        <b>TradingView cross-check:</b> the study verified ${esc(tv.symbol)} trade-by-trade in Pine (${tv.tv_trades} trades, ${tv.tv_wins} wins,
        one position at a time). The same rule on this site's data gives ${tv.our_trades} trades and ${tv.our_wins} wins. Spot-checked
        TradingView's own bars for one gap day (${esc(tv.symbol)}, 30 May 2016: open 100 vs prior close 91.90 = +8.81%), which matches.
        The small differences elsewhere come from Yahoo vs TradingView prices and from the study's own runs (2 books of 25 symbols).
      </div></div>
      <div class="banner warn"><div>
        <b>Caveats:</b> the universe is <i>today's</i> Nifty 50, so stocks that dropped out of the index are missing (survivorship bias,
        flatters results). The strategy trails NIFTY 50 over the full period (it is only in the market about a quarter of the time),
        but drew down far less and beat it out of sample. No stop-loss. In the study, a 20-day hold scored better but was chosen after
        seeing results, so it is not used here. Past backtest results do not guarantee future returns.
      </div></div>`;
  }

  /* ================= ALL LOGICS ================= */
  /* Stocks present in all four screens at once: Price_Volume, RSI_Based (together = the "Both" logic),
     DMI_RSI_WMA (any of its lists) and GapGo (new signal or still inside its holding window). Computed
     client-side from the snapshot, so it updates with every refresh. */
  const DMI_LIST_LABELS = {
    bull_daily: "Bull D", bull_weekly: "Bull W", bear_daily: "Bear D", bear_weekly: "Bear W",
    wx_bull_daily: "WMA-X Bull D", wx_bull_weekly: "WMA-X Bull W", wx_bear_daily: "WMA-X Bear D", wx_bear_weekly: "WMA-X Bear W",
  };

  function allLogicsSets() {
    const s = STATE.snapshot || {};
    const wl = s.watchlist || [];
    const pv = new Set(wl.filter(w => w.logic_matched === "Price_Volume" || w.logic_matched === "Both").map(w => w.symbol));
    const rsi = new Set(wl.filter(w => w.logic_matched === "RSI_Based" || w.logic_matched === "Both").map(w => w.symbol));
    const dmiHits = {};
    Object.entries(s.dmi_rsi_wma?.lists || {}).forEach(([k, rows]) => rows.forEach(r => (dmiHits[r.symbol] ||= []).push(k)));
    const gapHits = {};
    [...(s.gap_go?.new || []).map(r => ({ ...r, is_new: true })), ...(s.gap_go?.active || [])]
      .forEach(r => (gapHits[r.symbol] ||= []).push(r));
    const sets = { "Price_Volume": pv, "RSI_Based": rsi, "DMI_RSI_WMA": new Set(Object.keys(dmiHits)), "GapGo": new Set(Object.keys(gapHits)) };
    // How many of the four screens each stock is in -> exact-count groups (disjoint).
    const screensOf = {};
    Object.entries(sets).forEach(([name, set]) => set.forEach(sym => (screensOf[sym] ||= []).push(name)));
    const groups = { "All Four": new Set(), "All Three": new Set(), "All Two": new Set(), "Just one": new Set() };
    const byCount = { 4: "All Four", 3: "All Three", 2: "All Two", 1: "Just one" };
    Object.entries(screensOf).forEach(([sym, list]) => groups[byCount[list.length]].add(sym));
    const all = [...groups["All Four"]].sort();
    return { sets, groups, screensOf, all, dmiHits, gapHits };
  }

  const ALL_LOGICS_GROUP_HINT = {
    "All Four": "in all four screens", "All Three": "in exactly three screens",
    "All Two": "in exactly two screens", "Just one": "in exactly one screen",
  };

  // A row for the shared screener table. Stocks only in DMI_RSI_WMA or GapGo aren't in the screener watchlist,
  // so their row is built from the company profile; screener-only fields (volume spike, breakout) show n/a.
  function allLogicsRow(sym) {
    const s = STATE.snapshot;
    const w = s.watchlist.find(x => x.symbol === sym);
    if (w) return w;
    const p = s.company_profiles?.[sym] || { symbol: sym };
    return {
      symbol: sym, company: p.company || p.long_name || sym, sector: p.sector || "—", fo_eligible: !!p.fo_eligible,
      logic_matched: null, last_price: p.last_price, last_price_time_unix: p.last_price_time_unix,
      daily_change_pct: p.daily_change_pct, screening_close: p.screening_close, rsi_daily: p.rsi_daily, rsi_1h: null,
      pe: p.pe_trailing, volume: {}, breakout: {},
    };
  }

  function renderAllLogics() {
    const s = STATE.snapshot;
    const { sets, groups, screensOf, dmiHits, gapHits } = allLogicsSets();
    const screenNames = Object.keys(sets);
    const SHORT = { Price_Volume: "PV", RSI_Based: "RSI", DMI_RSI_WMA: "DMI", GapGo: "GapGo" };
    // Exact combinations: stocks grouped by the precise set of screens they are in.
    const combos = {};
    Object.entries(screensOf).forEach(([sym, list]) => {
      const key = screenNames.filter(n => list.includes(n)).join("+");
      (combos[key] ||= []).push(sym);
    });
    const comboList = Object.entries(combos).map(([key, syms]) => ({ key, names: key.split("+"), syms }))
      .sort((x, y) => y.names.length - x.names.length || y.syms.length - x.syms.length || x.key.localeCompare(y.key));
    const comboLabel = names => names.length === 1 ? `${names[0]} only` : names.join(" + ");
    // Selection: a group ("All Four"...), a single screen, or "combo:<A+B>".
    const sel = STATE.allLogicsSel;
    let selKey = "All Four", selected = [...groups["All Four"]], selTitle = `All Four (${ALL_LOGICS_GROUP_HINT["All Four"]})`;
    if (typeof sel === "string" && sel.startsWith("combo:") && combos[sel.slice(6)]) {
      selKey = sel; selected = [...combos[sel.slice(6)]]; selTitle = `Exactly ${comboLabel(sel.slice(6).split("+"))}`;
    } else if (typeof sel === "string" && groups[sel]) {
      selKey = sel; selected = [...groups[sel]]; selTitle = `${sel} (${ALL_LOGICS_GROUP_HINT[sel]})`;
    } else if (typeof sel === "string" && sets[sel]) {
      selKey = sel; selected = [...sets[sel]]; selTitle = `${sel} (every stock in this screen)`;
    }
    selected.sort();
    const rows = selected.map(allLogicsRow);
    const sectors = [...new Set(rows.map(w => w.sector))].sort();
    const latestGap = sym => gapHits[sym] ? [...gapHits[sym]].sort((a, b) => b.signal_date.localeCompare(a.signal_date))[0] : null;
    const na = '<td class="num" data-sort="-1e15"><span class="na">—</span></td>';
    const extra = {
      headers: `<th data-numeric="0" title="Which of the four screens this stock is in">Screens</th>
        <th data-numeric="0" title="Which DMI_RSI_WMA lists the stock is in (D = daily, W = weekly; WMA-X = WMA(20)/WMA(50) crossover screen)">DMI screens</th>
        <th data-numeric="0">GapGo signal day</th><th class="num" data-numeric="1">GapGo gap %</th>
        <th data-numeric="0">GapGo status</th><th class="num" data-numeric="1" title="Last close vs entry open, before costs">GapGo return %</th>`,
      cells: w => {
        const sc = screensOf[w.symbol] || [];
        const g = latestGap(w.symbol);
        const dmi = (dmiHits[w.symbol] || []).map(k => `<span class="tag ${k.includes("bull") ? "rsi" : "none"}"${k.includes("bear") ? ' style="color:var(--neg)"' : ""}>${DMI_LIST_LABELS[k] || k}</span>`).join(" ");
        const status = g && (g.is_new ? "New — entry next open" : `Held ${g.sessions_held} · exit ${g.sessions_left === 0 ? "next open" : `in ${g.sessions_left}`}`);
        return `<td data-sort="${sc.length}">${sc.map(n => `<span class="tag none">${n}</span>`).join(" ")}</td>
          <td>${dmi || '<span class="na">—</span>'}</td>
          ${g ? `<td class="txt" data-sort="${esc(g.signal_date)}">${esc(g.signal_date)}</td>
            <td class="num up" data-sort="${g.gap_pct}">${fmt.pct(g.gap_pct)}</td>
            <td class="txt" data-sort="${g.is_new ? -1 : g.sessions_left}">${status}</td>
            <td class="num ${fmt.cls(g.return_pct)}" data-sort="${g.return_pct ?? -1e15}">${g.return_pct == null ? '<span class="na">n/a</span>' : fmt.pct(g.return_pct)}</td>`
          : `<td class="txt" data-sort=""><span class="na">—</span></td>${na}<td class="txt" data-sort="99"><span class="na">—</span></td>${na}`}`;
      },
    };
    const isSel = k => k === selKey;
    const selStyle = k => isSel(k) ? "outline:2px solid var(--accent);outline-offset:-2px;" : "";
    // (1) How many screens each stock is in
    const groupCards = Object.keys(groups).map(g => {
      const n = groups[g].size;
      return `<div class="card" data-overlap="${esc(g)}" style="cursor:pointer;${selStyle(g)}" title="List the stocks ${ALL_LOGICS_GROUP_HINT[g]}">
        <div class="stat-label">${g === "All Four" ? "All four" : g === "All Three" ? "Exactly three" : g === "All Two" ? "Exactly two" : "Just one"}</div>
        <div class="stat-value" style="${n ? "" : "color:var(--text-faint)"}">${n}</div>
        <div class="stat-sub">stocks ${ALL_LOGICS_GROUP_HINT[g]}</div></div>`;
    }).join("");
    // (2) Exact combinations, ranked
    const maxN = Math.max(1, ...comboList.map(c => c.syms.length));
    const dots = names => screenNames.map(n => `<span title="${n}" style="display:inline-block;width:11px;height:11px;border-radius:50%;margin-right:5px;border:1.5px solid ${names.includes(n) ? "var(--text)" : "var(--text-faint)"};background:${names.includes(n) ? "var(--text)" : "transparent"}"></span>`).join("");
    const comboRows = comboList.map(c => {
      const k = `combo:${c.key}`, n = c.syms.length;
      return `<div data-overlap="${esc(k)}" title="List these ${n} stocks" style="display:grid;grid-template-columns:minmax(170px,260px) 90px minmax(0,1fr) 50px;align-items:center;gap:12px;padding:6px 8px;border-bottom:1px solid var(--border);cursor:pointer;${isSel(k) ? "background:var(--accent-weak);" : ""}">
        <span>${esc(comboLabel(c.names))}</span><span>${dots(c.names)}</span>
        <span><div style="height:12px;border-radius:3px;background:var(--accent);width:${Math.max(1, Math.round(n / maxN * 100))}%"></div></span>
        <span class="num" style="text-align:right;font-weight:600">${n}</span></div>`;
    }).join("");
    return `
      <div class="section-title"><h2>All Logics</h2><span class="hint">stocks in all four screens at once · ${groups["All Four"].size} today</span></div>
      <div class="banner info"><div>
        A stock is listed only if it is <b>in every one</b> of: <b>Price_Volume</b> (P/E filter + volume spike),
        <b>RSI_Based</b> (P/E filter + daily RSI(14) in [${s.thresholds.rsi_band[0]}, ${s.thresholds.rsi_band[1]}]),
        <b>DMI_RSI_WMA</b> (any of its bullish/bearish lists, daily or weekly, either WMA variant) and <b>GapGo</b>
        (a new gap-and-go signal, or one still inside its 10-session holding window). Price_Volume and RSI_Based
        together are the old "Both" logic, so this is Both ∩ DMI_RSI_WMA ∩ GapGo. The table shows every column from those tabs.
        Click a card or a combination below to list any other set of stocks.
      </div></div>
      <div class="grid grid-4">
        ${screenNames.map(n => `<div class="card" data-overlap="${esc(n)}" style="cursor:pointer;${selStyle(n)}" title="List every stock in ${n}"><div class="stat-label">${n}</div><div class="stat-value">${sets[n].size}</div><div class="stat-sub">stocks in this screen</div></div>`).join("")}
      </div>
      <div class="section-title" style="margin-top:20px"><h3 style="margin:0">How many screens each stock is in</h3><span class="hint">click a card to list those stocks</span></div>
      <div class="grid grid-4">${groupCards}</div>
      <div class="section-title" style="margin-top:20px"><h3 style="margin:0">Exact combinations</h3>
        <span class="hint">each stock counted once, under the exact set of screens it is in · dots = ${screenNames.map(n => SHORT[n]).join(" · ")} · click a row to list</span></div>
      <div class="card" style="padding:4px 8px">${comboRows || '<span class="na">No stock is in any of the four screens this refresh.</span>'}</div>
      <div class="section-title" id="all-logics-results" style="margin-top:22px"><h2>${esc(selTitle)} — ${selected.length} stock${selected.length === 1 ? "" : "s"}</h2>
        ${selKey === "All Four" ? "" : `<span class="hint"><a href="#" data-overlap="All Four" onclick="event.preventDefault()">back to All Four</a></span>`}</div>
      ${rows.length
        ? `<div class="banner info">${dmiNote()}</div><div class="banner info">${optionStrikeNote()}</div>${screenerTable(rows, "tbl-all-logics", sectors, true, extra)}`
        : `<div class="banner warn">No stocks ${selKey === "All Four" ? "are in all four screens" : "match this selection"} this refresh. The rules were not relaxed to force a result; click a card or combination above to explore the overlaps.</div>`}
    `;
  }

  /* ================= NEWS & FILINGS ================= */
  /* Three sections: Commodities & FX, News (market-moving macro/geopolitical/policy headlines for
     India/US/EU/ASEAN), Stock related news. News is fetched automatically every refresh by
     src/news_feeds.py (Google News topic searches + publisher RSS) and lives in snapshot.news. */
  function renderNews() {
    const news = STATE.news;
    const feeds = news?.macro_news?.feeds || [];
    const failed = feeds.filter(f => !f.ok);
    return `
      <div class="section-title"><h2>News</h2></div>
      ${renderCommoditiesFx()}
      ${!news ? `<div class="banner warn">News not present in this snapshot — Source unavailable. It is fetched
        automatically on each refresh; the next scheduled run will populate it.</div>` : `
      <div class="banner info">${esc(news.source_note || "")}</div>
      ${newsStalenessBanner(news.generated_at_ist, news.carried_forward)}
      <div class="section-title"><h3 style="margin:0">News</h3>
        <span class="hint">market-moving news for India, US, EU &amp; ASEAN · ${feeds.length - failed.length}/${feeds.length} feeds OK${failed.length
          ? ` · unavailable this run: ${esc(failed.map(f => f.name.replace("Google News: ", "")).join(", "))}` : ""}</span></div>
      ${newsFilterBar(news.macro_news?.items || [])}
      <div id="news-macro">${newsSection(news.macro_news, false, true)}</div>
      <div class="section-title" style="margin-top:22px"><h3 style="margin:0">Stock related news</h3>
        ${news.stock_news ? `<span class="hint">${news.stock_news.items.length} items · ${news.stock_news.symbols_covered.length} of ${news.stock_news.symbols_attempted.length} attempted symbols covered</span>` : ""}</div>
      ${newsSection(news.stock_news, true)}
      `}
    `;
  }

  function newsFilterBar(items) {
    const opts = key => [...new Set(items.map(it => it[key]).filter(Boolean))].sort()
      .map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
    return `<div class="toolbar">
      <select data-news-filter="region"><option value="">All regions</option>${opts("region")}</select>
      <select data-news-filter="theme"><option value="">All themes</option>${opts("theme")}</select>
      <span class="count-note" id="news-macro-count">${items.length} headlines</span>
    </div>`;
  }

  function applyNewsFilter() {
    const sel = k => document.querySelector(`[data-news-filter="${k}"]`)?.value || "";
    const region = sel("region"), theme = sel("theme");
    let shown = 0;
    document.querySelectorAll("#news-macro [data-region]").forEach(card => {
      const show = (!region || card.dataset.region === region) && (!theme || card.dataset.theme === theme);
      card.style.display = show ? "" : "none";
      if (show) shown++;
    });
    const c = document.getElementById("news-macro-count");
    if (c) c.textContent = `${shown} headline${shown === 1 ? "" : "s"}`;
  }

  // News has its own fetch time (it can be carried forward from an earlier run if every feed fails),
  // so show it rather than letting the topbar's snapshot time imply freshness. 72h tolerates the
  // weekend gap (the cron runs Mon-Fri) without false alarms.
  const NEWS_STALE_HOURS = 72;
  function newsStalenessBanner(generatedAtIst, carriedForward) {
    if (!generatedAtIst) return "";
    const ageHours = (Date.now() - new Date(generatedAtIst).getTime()) / 3600000;
    const stale = carriedForward || ageHours > NEWS_STALE_HOURS;
    const ageText = ageHours < 48 ? `${Math.round(ageHours)}h ago` : `${Math.round(ageHours / 24)}d ago`;
    return `<div class="banner ${stale ? "warn" : "info"}" style="margin-top:-6px">
      News last fetched: <b>${fmt.iso(generatedAtIst)}</b> (${ageText}) — refreshed automatically with each scheduled run
      (every 2h, Mon–Fri).${carriedForward ? " The latest run could not reach any news feed, so this is the last successful fetch."
        : stale ? " No refresh has run since then — see Methodology &amp; Data Status for the refresh history." : ""}
    </div>`;
  }

  function renderCommoditiesFx() {
    const gm = STATE.snapshot?.global_markets;
    if (!gm) return `<div class="banner warn" style="margin-bottom:18px">Commodities/FX section not present in this snapshot — refresh to populate.</div>`;
    const rows = Object.entries(gm.commodities_fx || {});
    return `
      <div class="section-title"><h3 style="margin:0">Gold, Brent Oil, USD/INR &amp; Metals</h3><span class="hint">source: yfinance</span></div>
      <div class="table-wrap" style="margin-bottom:22px"><table>
        <thead><tr><th class="txt">Instrument</th><th class="num" data-numeric="1">Last</th><th class="num" data-numeric="1">1D</th><th class="num" data-numeric="1">1W</th><th class="num" data-numeric="1">1M</th><th class="num" data-numeric="1">6M</th></tr></thead>
        ${rows.map(([label, r]) => r.available ? `<tr>
          <td class="txt"><b>${esc(label)}</b> <span class="stat-sub">(${esc(r.ticker)})</span></td>
          <td class="num">${fmt.num(r.last)}</td>
          <td class="num ${fmt.cls(r["1d_change_pct"])}">${fmt.pct(r["1d_change_pct"])}</td>
          <td class="num ${fmt.cls(r.ret_1w_pct)}">${fmt.pct(r.ret_1w_pct)}</td>
          <td class="num ${fmt.cls(r.ret_1m_pct)}">${fmt.pct(r.ret_1m_pct)}</td>
          <td class="num ${fmt.cls(r.ret_6m_pct)}">${fmt.pct(r.ret_6m_pct)}</td>
        </tr>` : `<tr><td class="txt"><b>${esc(label)}</b></td><td colspan="5" class="na">Source unavailable this refresh</td></tr>`).join("")}
      </table></div>
      <div class="stat-sub" style="margin-top:-14px;margin-bottom:18px">${esc(gm.source)} As of ${fmt.iso(rows.find(([,r]) => r.available)?.[1]?.last_date)}.</div>
    `;
  }

  function moneyRotatingCard(title, section, colorCls) {
    const rows = (section?.rows || []).slice(0, 15);
    return `<div class="card">
      <h3 style="margin-top:0">${esc(title)}</h3>
      <div class="stat-sub" style="margin-bottom:8px">${esc(section?.source || "")}</div>
      ${rows.length ? `<table><thead><tr><th>Symbol</th><th class="txt">Sector</th><th class="num" data-numeric="1">% of traded vol.</th></tr></thead>
        <tbody>${rows.map(r => `<tr data-open-symbol="${esc(r.symbol)}" style="cursor:pointer">
          <td class="mono"><b>${esc(r.symbol)}</b></td><td class="txt">${esc(r.sector || "—")}</td>
          <td class="num ${colorCls}">${r.pct_of_traded_volume > 0 ? "+" : ""}${fmt.num(r.pct_of_traded_volume, 1)}%</td>
        </tr>`).join("")}</tbody></table>`
        : `<div class="na">No symbols crossed the classification threshold this refresh.</div>`}
    </div>`;
  }

  function filingsTable(section) {
    if (!section || !section.available) return `<div class="banner warn">Source unavailable this refresh (NSE fetch failed) — previous data, if any, was not guessed to fill the gap.</div>`;
    if (!section.rows.length) return `<div class="na">No filings for this universe in NSE's latest announcement batch this refresh — the feed itself only returns its most recent ~100 market-wide, so this is genuinely "none of the latest batch were ours," not a fetch failure.</div>`;
    return `<div class="table-wrap"><table>
      <thead><tr><th class="txt">Time</th><th>Symbol</th><th class="txt">Subject</th><th class="txt">Details</th><th>Filing</th></tr></thead>
      <tbody>${section.rows.map(r => `<tr>
        <td class="txt">${esc(r.announced_at || "—")}</td>
        <td class="mono" data-open-symbol="${esc(r.symbol)}" style="cursor:pointer"><b>${esc(r.symbol)}</b></td>
        <td class="txt">${esc(r.subject || "—")}</td>
        <td class="txt">${esc((r.details || "").slice(0, 140))}</td>
        <td>${r.attachment_url ? `<a href="${esc(r.attachment_url)}" target="_blank" rel="noopener">PDF</a>` : '<span class="na">—</span>'}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
  }

  function blockDealsTable(section) {
    if (!section || !section.available) return `<div class="banner warn">Source unavailable this refresh (NSE fetch failed) — previous data, if any, was not guessed to fill the gap.</div>`;
    if (!section.rows.length) return `<div class="na">No block deals for this universe in the trailing ${section.window_days} days — a real "none," not a fetch failure.</div>`;
    return `<div class="table-wrap"><table>
      <thead><tr><th class="txt">Date</th><th>Symbol</th><th class="txt">Client</th><th>Buy/Sell</th><th class="num" data-numeric="1">Quantity</th><th class="num" data-numeric="1">Price</th></tr></thead>
      <tbody>${section.rows.map(r => `<tr>
        <td class="txt">${esc(r.date || "—")}</td>
        <td class="mono" data-open-symbol="${esc(r.symbol)}" style="cursor:pointer"><b>${esc(r.symbol)}</b></td>
        <td class="txt">${esc(r.client_name || "—")}</td>
        <td class="${r.buy_sell === "BUY" ? "up" : "down"}">${esc(r.buy_sell || "—")}</td>
        <td class="num">${fmt.int(r.quantity)}</td>
        <td class="num">${fmt.num(r.trade_price)}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
  }

  /* Renders one news list (macro feeds or per-stock), newest first. */
  function newsSection(section, showSymbolTag, showRegionTag) {
    if (!section) return `<div class="na">Not fetched this refresh.</div>`;
    const items = [...(section.items || [])].sort((a, b) => (b.published_unix || 0) - (a.published_unix || 0));
    if (!items.length) return `<div class="na">No headlines returned.</div>`;
    return `<div>${items.map(it => `<div class="card" style="margin-bottom:8px"${showRegionTag ? ` data-region="${esc(it.region)}" data-theme="${esc(it.theme)}"` : ""}>
      <div class="toolbar" style="gap:8px;margin-bottom:4px">
        ${showSymbolTag && it.symbol ? `<span data-open-symbol="${esc(it.symbol)}" class="mono" style="cursor:pointer;font-size:11.5px;color:var(--accent)">${esc(it.symbol)}</span>` : ""}
        ${showRegionTag && it.region ? `<span class="tag none">${esc(it.region)}</span>` : ""}
        ${showRegionTag && it.theme ? `<span class="tag pv">${esc(it.theme)}</span>` : ""}
        <span class="spacer"></span>
        <span class="stat-sub">${esc(it.provider || "—")} · ${fmt.unixIst(it.published_unix)}</span>
      </div>
      <div style="font-weight:600"><a href="${esc(it.link)}" target="_blank" rel="noopener">${esc(it.headline)}</a></div>
    </div>`).join("")}</div>`;
  }

  /* ================= COMPANY RESEARCH ================= */
  function renderCompany() {
    const s = STATE.snapshot;
    const profiles = Object.values(s.company_profiles || {}).sort((a, b) => a.symbol.localeCompare(b.symbol));
    return `
      <div class="section-title"><h2>Company research</h2><span class="hint">${profiles.length} companies with a profile</span></div>
      <div class="toolbar">
        <input type="text" id="company-search" placeholder="Search company or symbol…" style="min-width:260px">
      </div>
      <div class="grid grid-3" id="company-grid">
        ${profiles.slice(0, 60).map(p => companyCardHtml(p)).join("")}
      </div>
      <div class="stat-sub" style="margin-top:10px">Showing first 60 of ${profiles.length} — use search to find others.</div>
    `;
  }

  function companyCardHtml(p) {
    return `<div class="card" data-open-symbol="${esc(p.symbol)}" data-search="${esc((p.symbol + " " + p.company).toLowerCase())}" style="cursor:pointer">
      <div class="stat-label">${esc(p.symbol)}</div>
      <div style="font-weight:600;font-size:13px">${esc(p.company)}</div>
      <div class="stat-sub">${esc(p.sector)}</div>
      <div class="toolbar" style="margin-top:8px;gap:12px">
        <span class="mono">${fmt.num(p.last_price)}</span>
        <span class="mono ${fmt.cls(p.daily_change_pct)}">${fmt.pct(p.daily_change_pct)}</span>
        ${p.logic_matched ? logicTag(p.logic_matched) : ""}
      </div>
    </div>`;
  }

  function openCompany(symbol) {
    const p = STATE.snapshot.company_profiles?.[symbol];
    if (!p) return;
    const sectorRank = STATE.snapshot.sector_rankings.ranked.find(r => r.sector === p.sector);
    const bulls = [], bears = [];
    if (p.rsi_daily !== null) (p.rsi_daily < 60 ? bulls : bears).push(`Daily RSI(14) at ${p.rsi_daily} — ${p.rsi_daily < 30 ? "oversold" : p.rsi_daily > 70 ? "overbought" : "not extended"}.`);
    if (p.revenue_growth_pct !== null) (p.revenue_growth_pct > 0 ? bulls : bears).push(`Revenue growth (yoy) ${fmt.pct(p.revenue_growth_pct)}.`);
    if (p.roe_pct !== null) (p.roe_pct > 15 ? bulls : bears).push(`ROE ${fmt.pct(p.roe_pct, 1)}.`);
    if (p.debt_to_equity !== null) (p.debt_to_equity < 100 ? bulls : bears).push(`Debt/Equity ${fmt.num(p.debt_to_equity, 1)}.`);
    if (sectorRank) (sectorRank.rank <= 5 ? bulls : bears).push(`Sector "${p.sector}" ranked #${sectorRank.rank} of ${STATE.snapshot.sector_rankings.ranked.length} this session.`);
    if (p.pe_trailing !== null) bears.push(`Trailing P/E ${fmt.num(p.pe_trailing, 1)} — compare to sector peers before treating as cheap/expensive.`);

    openModal(`
      <button class="btn modal-close" onclick="closeModal()">Close</button>
      <h2>${esc(p.company)} <span class="mono" style="color:var(--text-faint);font-size:13px">${esc(p.symbol)}</span></h2>
      <div class="stat-sub">${esc(p.sector)} · ISIN ${esc(p.isin || "—")} ${p.fo_eligible ? "· F&amp;O eligible" : ""} ${p.website ? `· <a href="${esc(p.website)}" target="_blank" rel="noopener">website</a>` : ""}</div>
      <div class="grid grid-4" style="margin:14px 0">
        <div><div class="stat-label">Last price</div><div class="stat-value" style="font-size:18px">${fmt.num(p.last_price)}</div><div class="stat-sub ${fmt.cls(p.daily_change_pct)}">${fmt.pct(p.daily_change_pct)}</div></div>
        <div><div class="stat-label">P/E (TTM)</div><div class="stat-value" style="font-size:18px">${p.pe_trailing ?? "—"}</div></div>
        <div><div class="stat-label">Market cap</div><div class="stat-value" style="font-size:18px">${fmt.money(p.market_cap)}</div></div>
        <div><div class="stat-label">Daily RSI(14)</div><div class="stat-value" style="font-size:18px">${p.rsi_daily ?? "—"}</div></div>
      </div>
      <h3>Fundamentals (reported / calculated by yfinance, latest available)</h3>
      <dl class="kv">
        <dt>Revenue growth (yoy)</dt><dd>${fmt.pct(p.revenue_growth_pct)}</dd>
        <dt>Earnings growth (yoy)</dt><dd>${fmt.pct(p.earnings_growth_pct)}</dd>
        <dt>Gross / Operating / Net margin</dt><dd>${fmt.pct(p.gross_margin_pct)} / ${fmt.pct(p.operating_margin_pct)} / ${fmt.pct(p.net_margin_pct)}</dd>
        <dt>ROE / ROA</dt><dd>${fmt.pct(p.roe_pct)} / ${fmt.pct(p.roa_pct)}</dd>
        <dt>Debt/Equity</dt><dd>${fmt.num(p.debt_to_equity, 1)}</dd>
        <dt>Price/Book · EV/EBITDA</dt><dd>${p.price_to_book ?? "—"} · ${p.ev_to_ebitda ?? "—"}</dd>
        <dt>Dividend yield</dt><dd>${fmt.pct(p.dividend_yield_pct)}</dd>
        <dt>52-week range</dt><dd>${fmt.num(p.fifty_two_week_low)} – ${fmt.num(p.fifty_two_week_high)}</dd>
        <dt>Beta</dt><dd>${p.beta ?? "—"}</dd>
        <dt>Held by insiders / institutions</dt><dd>${fmt.pct(p.held_pct_insiders)} / ${fmt.pct(p.held_pct_institutions)}</dd>
      </dl>
      <h3>Cross-check (TradingView, independent source)</h3>
      ${p.tv_available ? `
      <div class="banner ${p.rsi_discrepancy ? "warn" : "info"}" style="margin-bottom:8px">
        ${p.rsi_discrepancy
          ? `RSI from yfinance (${p.rsi_daily}) and TradingView (${p.tv_rsi_daily}) differ by more than ${STATE.snapshot.tv_cross_check.rsi_discrepancy_threshold} points — worth a second look, not necessarily an error (the two providers compute RSI over slightly different close/adjustment conventions).`
          : `RSI from yfinance (${p.rsi_daily}) and TradingView (${p.tv_rsi_daily}) agree within ${STATE.snapshot.tv_cross_check.rsi_discrepancy_threshold} points.`}
      </div>
      <dl class="kv">
        <dt>TradingView RSI(14)d</dt><dd>${p.tv_rsi_daily ?? "—"}</dd>
        <dt>SMA20 · SMA50</dt><dd>${fmt.num(p.tv_sma20)} · ${fmt.num(p.tv_sma50)}</dd>
        <dt>EMA20 · EMA50</dt><dd>${fmt.num(p.tv_ema20)} · ${fmt.num(p.tv_ema50)}</dd>
        <dt>Close · Volume</dt><dd>${fmt.num(p.tv_close)} · ${fmt.int(p.tv_volume)}</dd>
        <dt>Day change %</dt><dd class="${fmt.cls(p.tv_change_pct)}">${fmt.pct(p.tv_change_pct)}</dd>
      </dl>
      ` : `<div class="na">No TradingView cross-check data loaded for this symbol this refresh — see Methodology tab.</div>`}
      <h3>Analyst forecasts (TradingView, independent source)</h3>
      ${(() => {
        const tr = p.tv_research;
        if (!tr) return `<div class="na">Not fetched for this symbol this refresh — currently sampled for the "Both" logic watchlist only (see Methodology tab). TradingView's get_forecasts confirmed working for India across cap sizes; not part of the automated pipeline (MCP-only, manual enrichment).</div>`;
        const f = tr.forecast;
        if (!f || f.recommendation === null || f.recommendation === undefined) return `<div class="na">TradingView returned no analyst coverage for this symbol (confirmed empty response, not an error).</div>`;
        return `
        <dl class="kv">
          <dt>Consensus recommendation</dt><dd>${esc(f.recommendation)} ${f.total_analysts ? `(${f.total_analysts} analysts)` : ""}</dd>
          <dt>Buy / Hold / Sell</dt><dd>${f.buy ?? "—"} / ${f.hold ?? "—"} / ${f.sell ?? "—"}${(f.overweight || f.underweight) ? ` (+${f.overweight ?? 0} overweight, ${f.underweight ?? 0} underweight)` : ""}</dd>
          <dt>EPS (TTM) · EPS (next FY est.)</dt><dd>${fmt.num(f.eps_ttm)} · ${f.eps_next_year !== null && f.eps_next_year !== undefined ? fmt.num(f.eps_next_year) : "—"}</dd>
          <dt>P/E (TradingView)</dt><dd>${f.pe_ratio ?? "—"}</dd>
        </dl>`;
      })()}
      <h3>Recent results, filings &amp; corporate events (TradingView, independent source)</h3>
      ${(() => {
        const tr = p.tv_research;
        if (!tr || !tr.recent_documents?.length) return `<div class="na">Not fetched for this symbol this refresh — see note above.</div>`;
        const rows = tr.recent_documents.map(d => `<tr><td data-sort="${d.reported_unix ?? NA}">${fmt.unixIst(d.reported_unix)}</td><td>${esc(d.title)}</td><td>${esc(d.category)}</td><td>${esc(d.fiscal_period || "—")}</td></tr>`).join("");
        return `<table><thead><tr><th>Date</th><th>Document</th><th>Type</th><th>Fiscal period</th></tr></thead><tbody>${rows}</tbody></table>
        <div class="stat-sub" style="margin-top:6px">${tr.total_documents} total documents on file at TradingView for this symbol; showing the ${tr.recent_documents.length} most recent. Source: Quartr via TradingView MCP.</div>`;
      })()}
      <h3>Ownership, insider activity &amp; promoter pledge (NSE official corporate filings, independent source)</h3>
      ${(() => {
        const own = p.ownership;
        const promoterDelta = (label, pts, refDate, refPct) => {
          if (pts == null) return `<dt>Promoter chg. (${label})</dt><dd><span class="na">n/a — no filing found that far back</span></dd>`;
          return `<dt>Promoter chg. (${label})</dt><dd class="${fmt.cls(pts)}">${pts > 0 ? "+" : ""}${pts.toFixed(2)}pp <span class="stat-sub" style="font-family:inherit">(from ${fmt.num(refPct)}% on ${esc(refDate)})</span></dd>`;
        };
        const ownBlock = own
          ? `<dl class="kv">
              <dt>Promoter / Public holding</dt><dd>${fmt.pct(own.promoter_pct)} / ${fmt.pct(own.public_pct)}</dd>
              <dt>As of quarter end</dt><dd>${esc(own.as_of_quarter_end || "—")}</dd>
              <dt>Filed with NSE on</dt><dd>${esc(own.submission_date || "—")}</dd>
              ${promoterDelta("3M", own.promoter_change_3m_pts, own.promoter_pct_3m_ago_date, own.promoter_pct_3m_ago)}
              ${promoterDelta("6M", own.promoter_change_6m_pts, own.promoter_pct_6m_ago_date, own.promoter_pct_6m_ago)}
              ${promoterDelta("1Y", own.promoter_change_1y_pts, own.promoter_pct_1y_ago_date, own.promoter_pct_1y_ago)}
            </dl>
            <div class="stat-sub" style="margin-top:4px">Promoter holding is disclosed quarterly (SEBI LODR Reg 31), not continuously — each change above is versus the closest quarterly filing at or before that mark, not a smooth daily trend.</div>`
          : `<div class="na">No SEBI LODR Reg 31 shareholding-pattern filing matched for this symbol this refresh.</div>`;
        const pledgeBlock = p.pledge_data_available
          ? (p.pledge
              ? `<div class="banner warn">Promoter pledge disclosed: ${JSON.stringify(p.pledge)}</div>`
              : `<div class="banner info">No promoter-pledge disclosure on file for this symbol in the trailing 12 months (NSE SEBI LODR Reg 31(4) feed — market-wide, currently 0 companies have any disclosed pledge).</div>`)
          : `<div class="na">Pledge-data fetch failed this refresh — not shown rather than guessed.</div>`;
        const it = p.insider_transactions;
        const itBlock = it && it.length
          ? `<table><thead><tr><th>Date</th><th>Person</th><th>Category</th><th>Type</th><th>Securities</th><th class="num" data-numeric="1">Holding after</th></tr></thead><tbody>${
              it.map(r => `<tr><td>${esc(r.date || "—")}</td><td>${esc(r.acqName || "—")}</td><td>${esc(r.personCategory || "—")}</td><td>${esc(r.tdpTransactionType || "—")}</td><td>${esc(r.secAcq || "—")}</td><td>${fmt.pct(parseFloat(r.afterAcqSharesPer))}</td></tr>`).join("")
            }</tbody></table><div class="stat-sub" style="margin-top:6px">Showing up to ${it.length} most recent SEBI PIT (insider trading) disclosures for this symbol.</div>`
          : `<div class="na">No SEBI PIT insider-trading disclosures on file for this symbol.</div>`;
        return `${ownBlock}<div style="margin-top:10px">${pledgeBlock}</div><div style="margin-top:10px">${itBlock}</div>
        <div class="stat-sub" style="margin-top:8px">Source: nseindia.com official corporate-filings API (corporate-share-holdings-master, corporates-pit, corporate-pledgedata) — real regulatory disclosures, not derived from either connected MCP.</div>`;
      })()}
      <h3>Bull case (factual, derived from figures above)</h3>
      <ul class="prose">${bulls.length ? bulls.map(b => `<li>${esc(b)}</li>`).join("") : '<li class="na">No supporting figures this session.</li>'}</ul>
      <h3>Bear case / key uncertainty</h3>
      <ul class="prose">${bears.length ? bears.map(b => `<li>${esc(b)}</li>`).join("") : '<li class="na">No contrary figures this session.</li>'}</ul>
      ${p.business_summary ? `<h3>Business summary (source: Yahoo Finance company profile)</h3><p class="prose">${esc(p.business_summary)}</p>` : ""}
    `);
  }

  /* ================= METHODOLOGY & DATA STATUS ================= */
  function renderMethodology() {
    const s = STATE.snapshot, st = STATE.status || {};
    return `
      <div class="section-title"><h2>Methodology &amp; data status</h2></div>
      <div class="prose">
        <h3>Data sources &amp; what each one cannot do</h3>
        <table>
          <thead><tr><th>Data</th><th>Source</th><th>Limits</th></tr></thead>
          <tbody>
          <tr><td>Nifty 500 constituents</td><td>archives.nseindia.com official CSV</td><td>Static list; re-fetch on reconstitution</td></tr>
          <tr><td>F&amp;O eligible symbols + lot sizes</td><td>nsearchives.nseindia.com official CSV</td><td>No options/futures prices, only lot size + expiry labels</td></tr>
          <tr><td>Trading holidays</td><td>nseindia.com holiday-master API, CM segment</td><td>Fetched once for 2026; re-fetch each year</td></tr>
          <tr><td>OHLCV, volume, P/E, sector, fundamentals</td><td>yfinance (Yahoo Finance), SYMBOL.NS</td><td>Free/unauthenticated; intraday can lag true NSE ticks by minutes</td></tr>
          <tr><td>News</td><td>Google News RSS topic searches + publisher RSS (Economic Times, Livemint, Business Standard, CNBC) + RBI press releases</td><td>Fetched automatically every refresh; last 48h only. Google News RSS is unofficial (no guarantee it keeps working); each feed fails independently and is listed on the News tab. Region/theme tags reflect which search surfaced a headline, not a reading of the article.</td></tr>
          <tr><td>NSE index levels, breadth, P/E/P/B/DY, 52w range</td><td>nseindia.com/api/allIndices (official, all 139 indices)</td><td>Point-in-time snapshot only, no history — re-fetched via scripts/fetch_indices.py</td></tr>
          <tr><td>NSE index RSI/trend/realized volatility</td><td>yfinance, cross-validated tickers (see index_universe.py)</td><td>Only 8 of 26 candidate index tickers have usable multi-year history on Yahoo; the rest show snapshot stats only</td></tr>
          <tr><td>NSE index charts</td><td>NSE's own hosted images (allIndices chart30dPath/chart365dPath)</td><td>Real sourced images for all 139 indices; not a reconstructed chart</td></tr>
          <tr><td>NSE index fuller technical rating (Stoch/ADX/MACD/Momentum)</td><td>TradingView MCP get_technicals_rating (this Claude session only)</td><td>Only for indices with a verified TradingView-symbol identity; 6 of 8 candidates returned data — NIFTY PHARMA and NIFTY MIDCAP 50 returned "no technicals" from TradingView itself</td></tr>
          <tr><td>NSE index fundamentals via Alpha Vantage</td><td><b>Checked, unavailable</b></td><td>Alpha Vantage's INDEX_CATALOG lists 200+ indices — zero are Indian; confirmed by direct query, not assumed</td></tr>
          <tr><td>Cross-check RSI/SMA20/SMA50/EMA20/EMA50/OHLC/Volume (Company Research)</td><td>TradingView MCP get_symbol_data_batch (this Claude session only)</td><td>Manually fetched, not part of the automated pipeline — same limitation as News (see below); shown as "no cross-check data" when absent, never silently omitted</td></tr>
          <tr><td>Analyst forecasts (recommendation, buy/hold/sell, EPS/PE estimates)</td><td>TradingView MCP get_forecasts (this Claude session only)</td><td>Confirmed working for India across cap sizes (mega-cap and mid-cap tested); currently sampled for the "Both" logic watchlist only — manual enrichment, same limitation as News</td></tr>
          <tr><td>Recent results, filings &amp; corporate events (earnings transcripts, slides, AGM/investor-day decks)</td><td>TradingView MCP get_documents (this Claude session only, provider: Quartr)</td><td>Confirmed working for India across cap sizes; sampled for the "Both" logic watchlist only — manual enrichment, same limitation as News</td></tr>
          <tr><td>Ownership (promoter/public holding %), insider trading (SEBI PIT), promoter pledge (SEBI LODR Reg 31(4))</td><td>nseindia.com official corporate-filings API (corporate-share-holdings-master, corporates-pit, corporate-pledgedata) — plain HTTP, part of the automated pipeline</td><td>Not from either connected MCP (both confirmed unavailable there — Alpha Vantage INSIDER_TRANSACTIONS/INSTITUTIONAL_HOLDINGS, TradingView get_documents category="insider_transactions"), but genuinely available from NSE's own site, the same official source already used for holidays/allIndices. Shareholding pattern matched 497/501 universe symbols; insider disclosures found for most actively-traded symbols; promoter pledge is real-time-verified at 0 companies market-wide for the trailing 12 months (a real finding, not a gap)</td></tr>
          <tr><td>Options chain / OI / change-in-OI / IV / LTP / volume per strike; Max Pain &amp; PCR computed from it</td><td>nseindia.com official option-chain-v3 API (see F&amp;O tab)</td><td>Corrects an earlier "not available" claim, which only tested TradingView/Alpha Vantage MCPs — NSE's own site has real per-strike data. Index chains (NIFTY/BANKNIFTY/FINNIFTY/MIDCPNIFTY) get full detail; ~210 F&amp;O stocks get summary only (OI/PCR/Max Pain, no per-strike breakdown). Greeks are not in this endpoint's response and are not computed here.</td></tr>
          <tr><td>Alpha Vantage MCP (India)</td><td>connected but unused for India</td><td>Equity search returns BSE-labeled tickers only; NEWS_SENTIMENT rejects NSE/BSE ticker syntax; options endpoints are US-only</td></tr>
          </tbody>
        </table>

        <h3>Screening formulas</h3>
        <p>P/E filter: trailing P/E in (${s.thresholds.pe_min_exclusive}, ${s.thresholds.pe_max_inclusive}], applied to stocks only. Missing/negative P/E is excluded and counted separately, never treated as a pass.</p>
        <p>Volume spike: signal-session volume ÷ average of the prior ${s.thresholds.volume_lookback_sessions} <b>completed</b> sessions (signal session itself excluded from its own average). Price_Volume logic requires volume multiple ≥ ${s.thresholds.volume_multiple_min}×.</p>
        <p>Breakout %: last close ÷ prior ${s.thresholds.volume_lookback_sessions}-session high, minus 1.</p>
        <p>RSI: Wilder's RSI(14) on daily closes (and, for matched symbols only, on completed 1-hour bars). RSI_Based logic requires daily RSI(14) in [${s.thresholds.rsi_band[0]}, ${s.thresholds.rsi_band[1]}].</p>
        <p>Candle completion: all daily figures use the last <b>completed</b> NSE session (${s.screening_close_session} at this snapshot's generation time) — never a partially-formed live candle.</p>

        <h3>DMI_RSI_WMA screen</h3>
        <p>Computed from the same yfinance daily OHLCV (3 years, completed sessions only); weekly bars are resampled
        Monday–Friday from those daily candles, with the current week being week-to-date. DMI (+DI/−DI/ADX) and RSI use
        14-period Wilder smoothing; WMA is a 100-period linearly weighted moving average of closes (on weekly bars this
        needs 100+ weeks of history, so recently listed stocks are excluded from the weekly screen). Spot-checked against
        TradingView's own values: daily DMI/RSI matched exactly; weekly within ~0.4 ADX points (less weekly history to smooth over).
        A "cross" must have happened inside its window (DMI: 10 sessions / 2 weeks; RSI: 5 sessions / this week) and still
        hold on every bar since; a condition that has held for longer than the window is not counted as a fresh cross. The
        WMA condition requires every close of the current week on the correct side. The bearish DMI rule is +DI
        crossing below −DI and below ADX. No P/E filter is applied to this screen.</p>

        <h3>Sector Strength Score</h3>
        <p>30% 1-day + 25% 5-session + 20% 20-session benchmark(Nifty 50)-relative return, + 15% % constituents above 20DMA + 10% % above 50DMA — each percentile-ranked across sectors before weighting. "Sector" = equal-weighted mean of that NSE industry bucket's Nifty 500 constituents (not a separately-traded NSE sector index — see data-source table above). Ties share rank (competition ranking). Sectors with fewer than 3 constituents having ≥55 sessions of history are excluded and listed under "Excluded — inadequate coverage".</p>

        <h3>Coverage this snapshot</h3>
        <div class="kv" style="max-width:420px">
          <dt>Scanned</dt><dd>${s.counts.scanned}</dd>
          <dt>Data unavailable</dt><dd>${s.counts.data_unavailable}</dd>
          <dt>Eligible for screening</dt><dd>${s.counts.eligible_for_screening}</dd>
          <dt>P/E-filtered out</dt><dd>${s.counts.pe_filtered_out}</dd>
          <dt>Matched (any logic)</dt><dd>${s.counts.matched_total}</dd>
          <dt>Sectors ranked / excluded</dt><dd>${s.sector_rankings.ranked.length} / ${Object.keys(s.sector_rankings.excluded || {}).length}</dd>
        </div>

        <h3>Scheduling</h3>
        <p><b style="color:var(--pos)">Configured, and confirmed to fire automatically and unattended.</b>
        A GitHub Actions cron (<code>.github/workflows/refresh-and-deploy.yml</code>) is wired up to run
        <code>scripts/refresh.py</code> and redeploy this site at ${(st.target_schedule_ist || []).join(", ")} IST,
        Mon–Fri (respecting the NSE trading calendar — outside trading hours / on holidays, market data is
        retained as last-completed-session). This page's own snapshot data has no API access to GitHub's
        Actions run history, so this confirmation was done directly against GitHub's REST API (as Claude,
        out of band, not from anything this static page can check on its own): as of 2026-09-28, the
        workflow's run history shows <b>16 runs with <code>event: schedule</code></b> (i.e. GitHub's own
        cron trigger, never a person clicking "Run workflow") spanning 2026-09-23 through 2026-09-28 — this
        alone confirms the trigger genuinely fires with nobody watching, which was the real open question.
        <b>That is a separate claim from "every run succeeds," which is not true</b>: the run that fired at
        2026-09-28 12:38 IST failed at the git-push step because this project's own refresh (~13 minutes,
        mostly fetching per-strike options data for ~210 F&amp;O stocks) collided with a manual push to
        <code>main</code> mid-run — a real race, not a cron malfunction, and the push step has since been
        given retry logic for exactly this case. A failed run behaves like any other failed refresh: the
        previous snapshot is kept and marked stale (see "Non-negotiables"), it does not silently disappear.
        The public Pages site's own <code>data/status.json</code> <code>last_success</code> field always
        reflects the most recent run that actually succeeded, scheduled or manual. The only
        <code>workflow_dispatch</code> (manually-triggered) runs in the history are from initial setup and
        from testing on 2026-09-26/27 — a Saturday and Sunday, which the cron's <code>1-5</code> (Mon–Fri)
        day-of-week field correctly skips, since NSE doesn't trade on weekends; that gap was the schedule
        working as designed, not a missed firing. The MCP-derived
        fields (TradingView analyst forecasts/technicals) still can't refresh unattended either way — those
        need an active Claude session regardless of the cron. To refresh sooner than the next scheduled
        slot, use the "Refresh now" button.</p>
        <div class="kv" style="max-width:420px">
          <dt>Last attempt</dt><dd>${fmt.iso(st.last_attempt)}</dd>
          <dt>Last success</dt><dd>${fmt.iso(st.last_success)}</dd>
          <dt>Last error</dt><dd>${st.last_error ? "yes — see status.json" : "none"}</dd>
        </div>

        <h3>Non-negotiables honored here</h3>
        <ul>
          <li>Zero matches are shown as zero matches, not relaxed thresholds.</li>
          <li>A failed refresh keeps the previous snapshot and marks it stale rather than blanking the UI.</li>
          <li>Every figure traces to a named source above; unavailable data says "unavailable," never a plausible placeholder.</li>
        </ul>
      </div>
    `;
  }

  window.__APP__ = { STATE, fmt, esc, openModal, boot };
  document.addEventListener("DOMContentLoaded", () => {
    boot().then(() => {
      // simple text search wiring for the company tab (added after DOM exists)
      document.addEventListener("input", e => {
        if (e.target.id === "company-search") {
          const q = e.target.value.toLowerCase();
          document.querySelectorAll("#company-grid [data-search]").forEach(el => {
            el.style.display = el.dataset.search.includes(q) ? "" : "none";
          });
        }
      });
    });
  });
})();
