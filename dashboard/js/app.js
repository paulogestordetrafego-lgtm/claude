/* Dashboard de campanhas — lê apenas os JSONs já coletados pelo GitHub Actions.
   Nenhuma chamada às APIs da Meta/Google acontece aqui. */

const DATA_URLS = {
  meta: "../data/meta_ads.json",
  google: "../data/google_ads.json",
  historyIndex: "../data/history/index.json",
};
const HISTORY_DAYS = 14;

const state = {
  meta: { updated_at: null, currency: null, campaigns: [] },
  google: { updated_at: null, currency: null, campaigns: [] },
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

/* ---------- utilidades numéricas e de texto ---------- */

const DEFAULT_CURRENCY = "BRL"; // usado quando a API ainda não informou a moeda da conta

function fmtMoney(v, currency = DEFAULT_CURRENCY) {
  if (v == null) return "—";
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(v);
  } catch {
    // código de moeda inesperado/ausente — não quebra a renderização
    return `${currency} ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
}
const fmtInt = (v) => v == null ? "—" : v.toLocaleString("pt-BR");
const fmtPct = (v) => v == null ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";

function sum(arr, key) { return arr.reduce((acc, x) => acc + (Number(x[key]) || 0), 0); }

const ESCAPE_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);
}

/** Moeda da conta dona da campanha (o campo "platform" que combinedCampaigns() injeta em cada linha). */
function currencyFor(platform) {
  return (platform === "meta" ? state.meta.currency : state.google.currency) || DEFAULT_CURRENCY;
}

/** Moeda de uma campanha específica: usa a moeda da própria conta (campo
 * "currency" gravado pelo fetch_meta.py/fetch_google_ads.py) quando
 * disponível — importante quando META_AD_ACCOUNT_ID lista várias contas em
 * moedas diferentes, já que aí currencyFor(platform) sozinho não basta. */
function rowCurrency(row) {
  return row.currency || currencyFor(row.platform);
}

function currenciesDiffer() {
  return Boolean(state.meta.currency && state.google.currency && state.meta.currency !== state.google.currency);
}

/** true quando a própria plataforma já mistura moedas entre suas contas
 * (ex.: META_AD_ACCOUNT_ID com uma conta em USD e outra em BRL) — nesse
 * caso nem currencyFor(platform) tem uma resposta certa para somar tudo. */
function currencyAmbiguous(platform) {
  const s = platform === "meta" ? state.meta : state.google;
  return s.campaigns.length > 0 && !s.currency;
}

/** Precisa quebrar por plataforma em vez de mostrar um total combinado —
 * ou porque Meta e Google divergem, ou porque uma delas já mistura moedas
 * entre suas próprias contas. */
function needsCurrencyBreakdown() {
  return currenciesDiffer() || currencyAmbiguous("meta") || currencyAmbiguous("google");
}

/** Valor agregado (soma de várias campanhas/contas) em uma moeda só faz
 * sentido se todas as contas daquela plataforma comungam da mesma moeda —
 * senão, mostrar um número seria inventar uma soma sem sentido. */
function fmtMoneyMaybeMixed(value, platform) {
  if (currencyAmbiguous(platform)) return "moeda mista";
  return fmtMoney(value, currencyFor(platform));
}

/* ---------- carga de dados ---------- */

async function fetchJson(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Falha ao carregar ${url}: ${res.status}`);
  return res.json();
}

async function loadCurrentData() {
  const [meta, google] = await Promise.all([
    fetchJson(DATA_URLS.meta).catch(() => ({ updated_at: null, currency: null, campaigns: [] })),
    fetchJson(DATA_URLS.google).catch(() => ({ updated_at: null, currency: null, campaigns: [] })),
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
  const clicks = sum(rows, "clicks");
  const impressions = sum(rows, "impressions");
  const conversions = sum(rows, "conversions");
  const ctr = impressions ? (clicks / impressions) * 100 : null;

  const cards = [];

  // Gasto e CPA envolvem dinheiro, então só podem ser somados numa única
  // moeda se todas as contas envolvidas comungarem dela — entre Meta e
  // Google, ou até dentro da própria plataforma quando META_AD_ACCOUNT_ID
  // lista várias contas em moedas diferentes. Fora desse caso, vira um
  // card por plataforma (ou "moeda mista" quando nem isso dá pra somar).
  if (state.platformFilter === "all" && needsCurrencyBreakdown()) {
    const metaLabel = currencyAmbiguous("meta") ? "Gasto Meta" : `Gasto Meta (${state.meta.currency})`;
    const googleLabel = currencyAmbiguous("google") ? "Gasto Google" : `Gasto Google (${state.google.currency})`;
    cards.push({ label: metaLabel, value: fmtMoneyMaybeMixed(sum(state.meta.campaigns, "spend"), "meta") });
    cards.push({ label: googleLabel, value: fmtMoneyMaybeMixed(sum(state.google.campaigns, "spend"), "google") });
  } else if (state.platformFilter !== "all" && currencyAmbiguous(state.platformFilter)) {
    cards.push({ label: "Gasto total (hoje)", value: "moeda mista" });
  } else {
    const spend = sum(rows, "spend");
    const currency = state.platformFilter === "meta" ? currencyFor("meta")
      : state.platformFilter === "google" ? currencyFor("google")
      : (state.meta.currency || state.google.currency || DEFAULT_CURRENCY);
    cards.push({ label: "Gasto total (hoje)", value: fmtMoney(spend, currency) });
  }

  cards.push({ label: "Cliques", value: fmtInt(clicks), sub: `${fmtInt(impressions)} impressões` });
  cards.push({ label: "CTR médio", value: fmtPct(ctr) });
  cards.push({ label: "Conversões (leads/compras)", value: fmtInt(Math.round(conversions)) });

  if (state.platformFilter === "all" && needsCurrencyBreakdown()) {
    const metaSpend = sum(state.meta.campaigns, "spend");
    const metaConv = sum(state.meta.campaigns, "conversions");
    const googleSpend = sum(state.google.campaigns, "spend");
    const googleConv = sum(state.google.campaigns, "conversions");
    const metaLabel = currencyAmbiguous("meta") ? "CPA/CPL Meta" : `CPA/CPL Meta (${state.meta.currency})`;
    const googleLabel = currencyAmbiguous("google") ? "CPA/CPL Google" : `CPA/CPL Google (${state.google.currency})`;
    cards.push({ label: metaLabel, value: fmtMoneyMaybeMixed(metaConv ? metaSpend / metaConv : null, "meta") });
    cards.push({ label: googleLabel, value: fmtMoneyMaybeMixed(googleConv ? googleSpend / googleConv : null, "google") });
  } else if (state.platformFilter !== "all" && currencyAmbiguous(state.platformFilter)) {
    cards.push({ label: "CPA / CPL médio", value: "moeda mista" });
  } else {
    const spend = sum(rows, "spend");
    const currency = state.platformFilter === "meta" ? currencyFor("meta")
      : state.platformFilter === "google" ? currencyFor("google")
      : (state.meta.currency || state.google.currency || DEFAULT_CURRENCY);
    const cpa = conversions ? spend / conversions : null;
    cards.push({ label: "CPA / CPL médio", value: fmtMoney(cpa, currency) });
  }

  const grid = document.getElementById("kpi-grid");
  grid.innerHTML = cards.map((c) => `
    <div class="kpi-card">
      <div class="kpi-label">${escapeHtml(c.label)}</div>
      <div class="kpi-value">${escapeHtml(c.value)}</div>
      ${c.sub ? `<div class="kpi-sub">${escapeHtml(c.sub)}</div>` : ""}
    </div>
  `).join("");

  const warning = document.getElementById("currency-warning");
  if (warning) {
    const ambiguous = state.platformFilter === "all"
      ? (currencyAmbiguous("meta") || currencyAmbiguous("google"))
      : currencyAmbiguous(state.platformFilter);
    const showWarning = (state.platformFilter === "all" && needsCurrencyBreakdown()) || ambiguous;
    warning.hidden = !showWarning;
    if (showWarning) {
      warning.textContent = ambiguous
        ? "⚠ Uma das plataformas tem contas em moedas diferentes entre si — esses totais em dinheiro não são somados."
        : "⚠ Meta e Google usam moedas diferentes — os totais \"combinados\" abaixo são exibidos por plataforma, não somados.";
    }
  }
}

/* ---------- gráficos ---------- */

function destroyChartsWithPrefix(prefix) {
  Object.keys(state.charts)
    .filter((key) => key === prefix || key.startsWith(`${prefix}-`))
    .forEach((key) => {
      state.charts[key].destroy();
      delete state.charts[key];
    });
}

/** Substitui o conteúdo de um chart-wrap por uma mensagem de "sem dados".
 * Sempre reconstrói o wrap do zero (nunca deixa um <canvas> órfão de uma
 * renderização anterior), então uma chamada seguinte sempre encontra o
 * wrap num estado limpo e consegue inserir um <canvas> novo. */
function showEmptyState(wrapId) {
  document.getElementById(wrapId).innerHTML =
    '<div class="empty-state">Sem dados suficientes ainda. Aguarde a próxima coleta do GitHub Actions.</div>';
}

/** Reconstrói o wrap com um único <canvas> novo. */
function singleCanvas(wrapId) {
  const wrap = document.getElementById(wrapId);
  wrap.innerHTML = "<canvas></canvas>";
  return wrap.querySelector("canvas");
}

/** Reconstrói o wrap com dois <canvas> lado a lado, cada um com seu rótulo —
 * usado quando Meta e Google estão em moedas diferentes, para nunca colocar
 * valores de moedas diferentes na mesma escala de um único gráfico. */
function splitCanvases(wrapId, labelA, labelB) {
  const wrap = document.getElementById(wrapId);
  wrap.innerHTML = `
    <div class="split-chart">
      <div class="split-chart-col">
        <div class="split-chart-label">${escapeHtml(labelA)}</div>
        <div class="chart-canvas-holder"><canvas></canvas></div>
      </div>
      <div class="split-chart-col">
        <div class="split-chart-label">${escapeHtml(labelB)}</div>
        <div class="chart-canvas-holder"><canvas></canvas></div>
      </div>
    </div>`;
  const canvases = wrap.querySelectorAll("canvas");
  return [canvases[0], canvases[1]];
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

function drawSpendBarChart(canvas, rows, forcedPlatform) {
  return new Chart(canvas, {
    type: "bar",
    data: {
      labels: rows.map((r) => r.campaign_name || r.campaign_id),
      datasets: [{
        data: rows.map((r) => r.spend),
        backgroundColor: rows.map((r) => platformColor(forcedPlatform || r.platform)),
        borderRadius: 4,
        maxBarThickness: 34,
      }],
    },
    options: baseChartOptions({
      plugins: { tooltip: { callbacks: { label: (c) => fmtMoney(c.parsed.y, rowCurrency(rows[c.dataIndex])) } } },
    }),
  });
}

function renderSpendChart() {
  destroyChartsWithPrefix("spend");

  // Moedas diferentes: nunca misturar barras de USD e BRL num único eixo —
  // vira um mini-gráfico por plataforma, cada um com sua própria escala.
  if (state.platformFilter === "all" && currenciesDiffer()) {
    const metaRows = topN(state.meta.campaigns.filter((c) => c.spend > 0), "spend", 8);
    const googleRows = topN(state.google.campaigns.filter((c) => c.spend > 0), "spend", 8);
    if (!metaRows.length && !googleRows.length) { showEmptyState("wrap-spend"); return; }
    const [canvasA, canvasB] = splitCanvases("wrap-spend", `Meta (${state.meta.currency})`, `Google (${state.google.currency})`);
    state.charts["spend-a"] = drawSpendBarChart(canvasA, metaRows, "meta");
    state.charts["spend-b"] = drawSpendBarChart(canvasB, googleRows, "google");
    return;
  }

  const rows = topN(combinedCampaigns().filter((c) => c.spend > 0), "spend", 12);
  if (!rows.length) { showEmptyState("wrap-spend"); return; }
  state.charts.spend = drawSpendBarChart(singleCanvas("wrap-spend"), rows);
}

function renderCtrChart() {
  destroyChartsWithPrefix("ctr");
  const rows = topN(combinedCampaigns().filter((c) => c.clicks > 0), "clicks", 12);
  if (!rows.length) { showEmptyState("wrap-ctr"); return; }
  state.charts.ctr = new Chart(singleCanvas("wrap-ctr"), {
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

function drawCpaBarChart(canvas, rows, forcedPlatform) {
  return new Chart(canvas, {
    type: "bar",
    data: {
      labels: rows.map((r) => r.campaign_name || r.campaign_id),
      datasets: [{
        data: rows.map((r) => r.cpa),
        backgroundColor: rows.map((r) => platformColor(forcedPlatform || r.platform)),
        borderRadius: 4,
        maxBarThickness: 28,
      }],
    },
    options: baseChartOptions({
      plugins: { tooltip: { callbacks: { label: (c) => fmtMoney(c.parsed.y, rowCurrency(rows[c.dataIndex])) } } },
    }),
  });
}

function renderCpaChart() {
  destroyChartsWithPrefix("cpa");

  if (state.platformFilter === "all" && currenciesDiffer()) {
    const metaRows = topN(state.meta.campaigns.filter((c) => c.cpa != null), "spend", 8)
      .sort((a, b) => (a.cpa || 0) - (b.cpa || 0));
    const googleRows = topN(state.google.campaigns.filter((c) => c.cpa != null), "spend", 8)
      .sort((a, b) => (a.cpa || 0) - (b.cpa || 0));
    if (!metaRows.length && !googleRows.length) { showEmptyState("wrap-cpa"); return; }
    const [canvasA, canvasB] = splitCanvases("wrap-cpa", `Meta (${state.meta.currency})`, `Google (${state.google.currency})`);
    state.charts["cpa-a"] = drawCpaBarChart(canvasA, metaRows, "meta");
    state.charts["cpa-b"] = drawCpaBarChart(canvasB, googleRows, "google");
    return;
  }

  const rows = topN(combinedCampaigns().filter((c) => c.cpa != null), "spend", 12)
    .sort((a, b) => (a.cpa || 0) - (b.cpa || 0));
  if (!rows.length) { showEmptyState("wrap-cpa"); return; }
  state.charts.cpa = drawCpaBarChart(singleCanvas("wrap-cpa"), rows);
}

function drawTrendLineChart(canvas, labels, series, showLegend) {
  return new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: series.map((s) => ({
        label: s.label,
        data: s.data,
        borderColor: s.color,
        backgroundColor: s.color,
        spanGaps: true,
        tension: 0.25,
        pointRadius: 3,
        borderWidth: 2,
      })),
    },
    options: baseChartOptions({
      plugins: {
        legend: { display: showLegend, labels: { color: cssVar("--text-secondary") } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtMoney(c.parsed.y, series[c.datasetIndex].currency)}` } },
      },
    }),
  });
}

function renderTrendChart(history) {
  destroyChartsWithPrefix("trend");
  if (!history.length) { showEmptyState("wrap-trend"); return; }

  const metaColor = cssVar("--series-meta");
  const googleColor = cssVar("--series-google");
  const labels = history.map((d) => d.date.slice(5)); // MM-DD

  // Moedas diferentes: duas linhas em um único eixo Y implicariam que
  // US$ e R$ têm a mesma escala — separa em dois mini-gráficos.
  if (currenciesDiffer()) {
    const [canvasA, canvasB] = splitCanvases("wrap-trend", `Meta (${state.meta.currency})`, `Google (${state.google.currency})`);
    state.charts["trend-a"] = drawTrendLineChart(canvasA, labels,
      [{ label: "Meta", data: history.map((d) => d.metaSpend), color: metaColor, currency: state.meta.currency }], false);
    state.charts["trend-b"] = drawTrendLineChart(canvasB, labels,
      [{ label: "Google", data: history.map((d) => d.googleSpend), color: googleColor, currency: state.google.currency }], false);
  } else {
    state.charts.trend = drawTrendLineChart(singleCanvas("wrap-trend"), labels, [
      { label: "Meta", data: history.map((d) => d.metaSpend), color: metaColor, currency: currencyFor("meta") },
      { label: "Google", data: history.map((d) => d.googleSpend), color: googleColor, currency: currencyFor("google") },
    ], true);
  }

  renderTrendTable(history);
}

function renderTrendTable(history) {
  const table = document.getElementById("trend-table");
  const thead = table.querySelector("thead");
  const tbody = table.querySelector("tbody");
  thead.innerHTML = `<tr><th>Data</th><th>Gasto Meta</th><th>Gasto Google</th></tr>`;
  tbody.innerHTML = history.map((d) => `
    <tr><td>${escapeHtml(d.date)}</td><td>${escapeHtml(fmtMoney(d.metaSpend, currencyFor("meta")))}</td><td>${escapeHtml(fmtMoney(d.googleSpend, currencyFor("google")))}</td></tr>
  `).join("");
}

/* ---------- comparação Meta vs Google ---------- */

function renderCompare() {
  const metaRows = state.meta.campaigns;
  const googleRows = state.google.campaigns;
  const mismatch = needsCurrencyBreakdown();
  const metrics = [
    {
      key: "spend",
      label: mismatch ? "Gasto (moedas diferentes — não comparável por barra)" : "Gasto",
      fmt: (v, platform) => fmtMoneyMaybeMixed(v, platform),
      // com moedas diferentes, o tamanho da barra não representa a mesma unidade — desliga a barra pra não induzir a erro
      skipBar: mismatch,
    },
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
    const metaWidth = m.skipBar ? 100 : (metaVal / max) * 100;
    const googleWidth = m.skipBar ? 100 : (googleVal / max) * 100;
    return `
      <div class="compare-metric">
        <div class="compare-metric-label">${escapeHtml(m.label)}</div>
        <div class="compare-bar-row">
          <span class="dot" style="background:${metaColor}"></span>
          <span class="track"><span class="fill" style="width:${metaWidth}%;background:${metaColor}"></span></span>
          <span class="val">${escapeHtml(m.fmt(metaVal, "meta"))}</span>
        </div>
        <div class="compare-bar-row">
          <span class="dot" style="background:${googleColor}"></span>
          <span class="track"><span class="fill" style="width:${googleWidth}%;background:${googleColor}"></span></span>
          <span class="val">${escapeHtml(m.fmt(googleVal, "google"))}</span>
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
      <td>${escapeHtml(r.campaign_name || r.campaign_id || "—")}</td>
      <td>${escapeHtml(fmtMoney(r.spend, rowCurrency(r)))}</td>
      <td>${escapeHtml(fmtInt(r.impressions))}</td>
      <td>${escapeHtml(fmtInt(r.clicks))}</td>
      <td>${escapeHtml(fmtPct(r.ctr))}</td>
      <td>${escapeHtml(fmtInt(Math.round(r.conversions || 0)))}</td>
      <td>${escapeHtml(fmtMoney(r.cpa, rowCurrency(r)))}</td>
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
