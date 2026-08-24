/* Dashboard de campanhas — lê apenas os JSONs já coletados pelo GitHub Actions.
   Nenhuma chamada às APIs da Meta/Google acontece aqui. */

const DATA_URLS = {
  meta: "../data/meta_ads.json",
  google: "../data/google_ads.json",
  historyIndex: "../data/history/index.json",
};
const HISTORY_DAYS = 14;

const state = {
  meta: { updated_at: null, campaigns: [] },
  google: { updated_at: null, campaigns: [] },
  platformFilter: "all",
  sort: { key: "spend", dir: "desc" },
  charts: {},
};

/* ---------- tema ---------- */

function initTheme() {
  const saved = localStorage.getItem("dashboard-theme");
  if (saved) document.documentElement.setAttribute("data-theme", saved);
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") ||
      (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("dashboard-theme", next);
    renderAll(); // recria os charts com as cores do novo tema
  });
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/* ---------- utilidades numéricas ---------- */

const fmtMoney = (v) => v == null ? "—" : "R$ " + v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (v) => v == null ? "—" : v.toLocaleString("pt-BR");
const fmtPct = (v) => v == null ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";

function sum(arr, key) { return arr.reduce((acc, x) => acc + (Number(x[key]) || 0), 0); }

/* ---------- carga de dados ---------- */

async function fetchJson(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Falha ao carregar ${url}: ${res.status}`);
  return res.json();
}

async function loadCurrentData() {
  const [meta, google] = await Promise.all([
    fetchJson(DATA_URLS.meta).catch(() => ({ updated_at: null, campaigns: [] })),
    fetchJson(DATA_URLS.google).catch(() => ({ updated_at: null, campaigns: [] })),
  ]);
  state.meta = meta;
  state.google = google;
}

async function loadHistory() {
  let index;
  try {
    index = await fetchJson(DATA_URLS.historyIndex);
  } catch {
    return [];
  }
  const dates = (index.dates || []).slice(-HISTORY_DAYS);
  const days = await Promise.all(dates.map(async (date) => {
    try {
      const day = await fetchJson(`../data/history/${date}.json`);
      const lastOf = (snapshots) => (snapshots && snapshots.length) ? snapshots[snapshots.length - 1] : null;
      const metaSnap = lastOf(day.meta);
      const googleSnap = lastOf(day.google);
      return {
        date,
        metaSpend: metaSnap ? sum(metaSnap.campaigns, "spend") : null,
        googleSpend: googleSnap ? sum(googleSnap.campaigns, "spend") : null,
      };
    } catch {
      return { date, metaSpend: null, googleSpend: null };
    }
  }));
  return days;
}

/* ---------- combinação de dados ---------- */

function combinedCampaigns() {
  const meta = state.meta.campaigns.map((c) => ({ ...c, platform: "meta" }));
  const google = state.google.campaigns.map((c) => ({ ...c, platform: "google" }));
  const all = [...meta, ...google];
  if (state.platformFilter === "all") return all;
  return all.filter((c) => c.platform === state.platformFilter);
}

/* ---------- KPIs ---------- */

function renderKpis() {
  const rows = combinedCampaigns();
  const spend = sum(rows, "spend");
  const clicks = sum(rows, "clicks");
  const impressions = sum(rows, "impressions");
  const conversions = sum(rows, "conversions");
  const ctr = impressions ? (clicks / impressions) * 100 : null;
  const cpa = conversions ? spend / conversions : null;

  const cards = [
    { label: "Gasto total (hoje)", value: fmtMoney(spend) },
    { label: "Cliques", value: fmtInt(clicks), sub: `${fmtInt(impressions)} impressões` },
    { label: "CTR médio", value: fmtPct(ctr) },
    { label: "Conversões (leads/compras)", value: fmtInt(Math.round(conversions)) },
    { label: "CPA / CPL médio", value: fmtMoney(cpa) },
  ];

  const grid = document.getElementById("kpi-grid");
  grid.innerHTML = cards.map((c) => `
    <div class="kpi-card">
      <div class="kpi-label">${c.label}</div>
      <div class="kpi-value">${c.value}</div>
      ${c.sub ? `<div class="kpi-sub">${c.sub}</div>` : ""}
    </div>
  `).join("");
}

/* ---------- gráficos ---------- */

function destroyChart(id) {
  if (state.charts[id]) {
    state.charts[id].destroy();
    delete state.charts[id];
  }
}

function baseChartOptions(extra = {}) {
  const grid = cssVar("--gridline");
  const muted = cssVar("--text-muted");
  const text = cssVar("--text-secondary");
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "nearest", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: cssVar("--surface-1"),
        titleColor: cssVar("--text-primary"),
        bodyColor: cssVar("--text-secondary"),
        borderColor: cssVar("--border"),
        borderWidth: 1,
        padding: 10,
      },
      ...extra.plugins,
    },
    scales: {
      x: { grid: { color: grid, display: false }, ticks: { color: muted, autoSkip: false, maxRotation: 40, minRotation: 0 } },
      y: { grid: { color: grid }, ticks: { color: text }, beginAtZero: true },
      ...extra.scales,
    },
  };
}

function topN(rows, key, n) {
  return [...rows].sort((a, b) => (b[key] || 0) - (a[key] || 0)).slice(0, n);
}

function platformColor(platform) {
  return platform === "meta" ? cssVar("--series-meta") : cssVar("--series-google");
}

function renderSpendChart() {
  const rows = topN(combinedCampaigns().filter((c) => c.spend > 0), "spend", 12);
  destroyChart("spend");
  const ctx = document.getElementById("chart-spend");
  if (!rows.length) { emptyCanvas(ctx); return; }
  state.charts.spend = new Chart(ctx, {
    type: "bar",
    data: {
      labels: rows.map((r) => r.campaign_name || r.campaign_id),
      datasets: [{
        data: rows.map((r) => r.spend),
        backgroundColor: rows.map((r) => platformColor(r.platform)),
        borderRadius: 4,
        maxBarThickness: 34,
      }],
    },
    options: baseChartOptions({
      plugins: { tooltip: { callbacks: { label: (c) => fmtMoney(c.parsed.y) } } },
    }),
  });
}

function renderCtrChart() {
  const rows = topN(combinedCampaigns().filter((c) => c.clicks > 0), "clicks", 12);
  destroyChart("ctr");
  const ctx = document.getElementById("chart-ctr");
  if (!rows.length) { emptyCanvas(ctx); return; }
  state.charts.ctr = new Chart(ctx, {
    type: "bar",
    data: {
      labels: rows.map((r) => r.campaign_name || r.campaign_id),
      datasets: [{
        data: rows.map((r) => r.ctr),
        backgroundColor: rows.map((r) => platformColor(r.platform)),
        borderRadius: 4,
        maxBarThickness: 28,
      }],
    },
    options: baseChartOptions({
      plugins: { tooltip: { callbacks: { label: (c) => fmtPct(c.parsed.y) } } },
    }),
  });
}

function renderCpaChart() {
  const rows = topN(combinedCampaigns().filter((c) => c.cpa != null), "spend", 12)
    .sort((a, b) => (a.cpa || 0) - (b.cpa || 0));
  destroyChart("cpa");
  const ctx = document.getElementById("chart-cpa");
  if (!rows.length) { emptyCanvas(ctx); return; }
  state.charts.cpa = new Chart(ctx, {
    type: "bar",
    data: {
      labels: rows.map((r) => r.campaign_name || r.campaign_id),
      datasets: [{
        data: rows.map((r) => r.cpa),
        backgroundColor: rows.map((r) => platformColor(r.platform)),
        borderRadius: 4,
        maxBarThickness: 28,
      }],
    },
    options: baseChartOptions({
      plugins: { tooltip: { callbacks: { label: (c) => fmtMoney(c.parsed.y) } } },
    }),
  });
}

function renderTrendChart(history) {
  destroyChart("trend");
  const ctx = document.getElementById("chart-trend");
  if (!history.length) { emptyCanvas(ctx); return; }
  const metaColor = cssVar("--series-meta");
  const googleColor = cssVar("--series-google");
  state.charts.trend = new Chart(ctx, {
    type: "line",
    data: {
      labels: history.map((d) => d.date.slice(5)), // MM-DD
      datasets: [
        {
          label: "Meta",
          data: history.map((d) => d.metaSpend),
          borderColor: metaColor,
          backgroundColor: metaColor,
          spanGaps: true,
          tension: 0.25,
          pointRadius: 3,
          borderWidth: 2,
        },
        {
          label: "Google",
          data: history.map((d) => d.googleSpend),
          borderColor: googleColor,
          backgroundColor: googleColor,
          spanGaps: true,
          tension: 0.25,
          pointRadius: 3,
          borderWidth: 2,
        },
      ],
    },
    options: baseChartOptions({
      plugins: {
        legend: { display: true, labels: { color: cssVar("--text-secondary") } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtMoney(c.parsed.y)}` } },
      },
    }),
  });

  renderTrendTable(history);
}

function renderTrendTable(history) {
  const table = document.getElementById("trend-table");
  const thead = table.querySelector("thead");
  const tbody = table.querySelector("tbody");
  thead.innerHTML = `<tr><th>Data</th><th>Gasto Meta</th><th>Gasto Google</th></tr>`;
  tbody.innerHTML = history.map((d) => `
    <tr><td>${d.date}</td><td>${fmtMoney(d.metaSpend)}</td><td>${fmtMoney(d.googleSpend)}</td></tr>
  `).join("");
}

function emptyCanvas(canvas) {
  const wrap = canvas.closest(".chart-wrap");
  wrap.innerHTML = `<div class="empty-state">Sem dados suficientes ainda. Aguarde a próxima coleta do GitHub Actions.</div>`;
}

/* ---------- comparação Meta vs Google ---------- */

function renderCompare() {
  const metaRows = state.meta.campaigns;
  const googleRows = state.google.campaigns;
  const metrics = [
    { key: "spend", label: "Gasto", fmt: fmtMoney },
    { key: "clicks", label: "Cliques", fmt: fmtInt },
    { key: "conversions", label: "Conversões", fmt: (v) => fmtInt(Math.round(v)) },
    { key: "impressions", label: "Impressões", fmt: fmtInt },
  ];

  const metaColor = cssVar("--series-meta");
  const googleColor = cssVar("--series-google");

  const html = metrics.map((m) => {
    const metaVal = sum(metaRows, m.key);
    const googleVal = sum(googleRows, m.key);
    const max = Math.max(metaVal, googleVal, 1);
    return `
      <div class="compare-metric">
        <div class="compare-metric-label">${m.label}</div>
        <div class="compare-bar-row">
          <span class="dot" style="background:${metaColor}"></span>
          <span class="track"><span class="fill" style="width:${(metaVal / max) * 100}%;background:${metaColor}"></span></span>
          <span class="val">${m.fmt(metaVal)}</span>
        </div>
        <div class="compare-bar-row">
          <span class="dot" style="background:${googleColor}"></span>
          <span class="track"><span class="fill" style="width:${(googleVal / max) * 100}%;background:${googleColor}"></span></span>
          <span class="val">${m.fmt(googleVal)}</span>
        </div>
      </div>
    `;
  }).join("");

  document.getElementById("compare-grid").innerHTML = html;
}

/* ---------- tabela de campanhas ---------- */

function renderTable() {
  const rows = [...combinedCampaigns()].sort((a, b) => {
    const { key, dir } = state.sort;
    const av = a[key], bv = b[key];
    const mul = dir === "asc" ? 1 : -1;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === "string") return av.localeCompare(bv) * mul;
    return (av - bv) * mul;
  });

  document.getElementById("table-count").textContent = `${rows.length} campanhas`;

  const tbody = document.querySelector("#campaigns-table tbody");
  tbody.innerHTML = rows.map((r) => `
    <tr>
      <td><span class="badge badge-${r.platform}">${r.platform === "meta" ? "Meta" : "Google"}</span></td>
      <td>${r.campaign_name || r.campaign_id || "—"}</td>
      <td>${fmtMoney(r.spend)}</td>
      <td>${fmtInt(r.impressions)}</td>
      <td>${fmtInt(r.clicks)}</td>
      <td>${fmtPct(r.ctr)}</td>
      <td>${fmtInt(Math.round(r.conversions || 0))}</td>
      <td>${fmtMoney(r.cpa)}</td>
    </tr>
  `).join("") || `<tr><td colspan="8" class="empty-state">Sem campanhas para este filtro.</td></tr>`;
}

function initTableSort() {
  document.querySelectorAll("#campaigns-table th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (state.sort.key === key) {
        state.sort.dir = state.sort.dir === "asc" ? "desc" : "asc";
      } else {
        state.sort = { key, dir: "desc" };
      }
      renderTable();
    });
  });
}

/* ---------- filtro de plataforma ---------- */

function initPlatformFilter() {
  document.querySelectorAll("#platform-filter .segmented-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#platform-filter .segmented-btn").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      state.platformFilter = btn.dataset.platform;
      renderKpis();
      renderSpendChart();
      renderCtrChart();
      renderCpaChart();
      renderTable();
    });
  });
}

/* ---------- cabeçalho: horário da última coleta ---------- */

function renderUpdatedAt() {
  const dates = [state.meta.updated_at, state.google.updated_at].filter(Boolean).map((d) => new Date(d));
  const el = document.getElementById("updated-at");
  if (!dates.length) {
    el.textContent = "Ainda sem dados coletados — rode o workflow do GitHub Actions.";
    return;
  }
  const latest = new Date(Math.max(...dates.map((d) => d.getTime())));
  el.textContent = "Última coleta: " + latest.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/* ---------- toggle da tabela de tendência ---------- */

function initTrendTableToggle() {
  document.getElementById("trend-table-toggle").addEventListener("click", () => {
    const wrap = document.getElementById("trend-table-wrap");
    wrap.hidden = !wrap.hidden;
  });
}

/* ---------- boot ---------- */

let historyCache = null;

async function renderAll() {
  renderUpdatedAt();
  renderKpis();
  renderSpendChart();
  renderCtrChart();
  renderCpaChart();
  renderCompare();
  renderTable();
  if (historyCache) renderTrendChart(historyCache);
}

async function init() {
  initTheme();
  initPlatformFilter();
  initTableSort();
  initTrendTableToggle();

  await loadCurrentData();
  renderAll();

  historyCache = await loadHistory();
  if (historyCache) renderTrendChart(historyCache);
}

init();
