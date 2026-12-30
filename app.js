"use strict";

const main = document.querySelector("#main");
const rail = document.querySelector("#rail");
const modal = document.querySelector("#modal");
const drawer = document.querySelector("#drawer");
const toast = document.querySelector("#toast");
const menu = document.querySelector("#menu");
const uiVersion = document.querySelector('meta[name="ledger-ui-version"]')?.content;
const publicView = Boolean(window.githubLedger);
const iconCodes = {
  home: "\uE80F", mail: "\uE715", globe: "\uE774", settings: "\uE713", sync: "\uE72C",
  search: "\uE721", add: "\uE710", document: "\uE8A5", clock: "\uE823", tasks: "\uE9D5",
  download: "\uE896", close: "\uE711", menu: "\uE700", link: "\uE71B", edit: "\uE70F",
};
const views = { overview: "投稿总览", works: "稿件时间线", journals: "期刊指标", mail: "邮件动态", platforms: "投稿平台", settings: "设置与备份" };
const viewIcons = { overview: "home", works: "document", journals: "tasks", mail: "mail", platforms: "globe", settings: "settings" };
const sources = { screenshot: "截图", dashboard: "出版社页面", mail: "本地邮件", publication: "发表记录",
  manual: "手动记录", local_manuscript: "本机稿件", local_thread: "本机 Codex 聊天" };
const platformTones = { springer: "blue", elsevier: "amber", wiley: "green", frontiers: "violet" };
const edgeSettingsPage = "edge://settings/profiles";
const tableFilter = { query: "", platform: "", status: "", tab: "all", sort: "recent", page: 1 };
const mailFilter = { query: "", category: "", type: "", tab: "all", order: "date", page: 1 };
const mailTypes = {
  attention: ["待处理", "indigo"], rejected: ["已拒稿", "rose"], transfer: ["需转投", "violet"],
  transfer_advice: ["转投建议", "violet"], authorship: ["署名确认", "blue"],
  materials: ["补材料", "amber"], revision: ["返修", "amber"], approval: ["确认稿件", "blue"],
  production: ["校样与出版", "green"], author_action: ["其他待操作", "amber"],
};
const workFilter = { query: "", page: 1, view: "chart", scope: "", sort: "recent", range: "60", zoom: 0, history: false };
const workExpansion = new Map();
const workZoomLevels = [1, 1.25, 1.5, 2, 2.5, 3, 4, 6, 8, 12];
const workChartPadding = 15;
const chartDayMs = 86400000;
const journalFilter = { query: "", sort: "jif-desc", activity: "", author: "", page: 1 };
let state;
let toastTimer;
let portalRows = [];
let scanInProgress = false;
let loadVersion = 0;
let connectionStatus = "online";
let connectionDetail = "";
let reconnectTimer;
let activeWorkChart;
let workFullscreen = false;
let workNativeFullscreen = false;
const actionsRequiringWindows = new Set([
  "scan", "new", "new-from-mail", "edit", "edit-authorship", "progress", "portal-import", "custom-platform",
  "ignore-mail", "restore-mail", "orcid", "portal-login-method", "portal-login-queue",
]);

function escape(value = "") {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function icon(name) {
  return `<span class="icon" aria-hidden="true">${iconCodes[name] || ""}</span>`;
}

function external(url) {
  try {
    return new URL(url).protocol === "https:" ? escape(url) : "";
  } catch {
    return "";
  }
}

function button(label, action, { style = "", glyph = "", id = "", value = "", type = "button", disabled = false } = {}) {
  if (publicView && actionsRequiringWindows.has(action)) return "";
  disabled ||= Boolean(state?.online && !state.online.connected && actionsRequiringWindows.has(action));
  return `<button type="${type}" class="button ${style}" data-action="${action}"${id ? ` data-id="${escape(id)}"` : ""}${value ? ` data-value="${escape(value)}"` : ""}${disabled ? " disabled" : ""}>${glyph ? icon(glyph) : ""}${escape(label)}</button>`;
}

function link(label, url, { glyph = "", style = "", local = false } = {}) {
  if (local && publicView) return "";
  const destination = local ? escape(url) : external(url);
  if (!destination) return "";
  return `<a class="button ${style}" href="${destination}"${local ? "" : ' target="_blank" rel="noopener noreferrer"'}>${glyph ? icon(glyph) : ""}${escape(label)}</a>`;
}

function selectOptions(items, selected, first) {
  const options = first ? [["", first], ...items] : items;
  return options.map(([key, label]) =>
    `<option value="${escape(key)}"${String(key) === String(selected) ? " selected" : ""}>${escape(label)}</option>`
  ).join("");
}

function pill(status, original = "") {
  const value = state.statuses[status] || state.statuses.unknown;
  const group = state.status_groups[value.group];
  const phase = group || value;
  return `<span class="status tone-${value.tone}"${original ? ` title="${escape(original)}"` : ""}><i aria-hidden="true"></i>
    <span>${escape(phase.label)}<small lang="en">${escape(phase.label_en)}</small>
    ${group ? `<small class="status-detail">${escape(statusText(status))}</small>` : ""}</span></span>`;
}

function recordStatus(row) {
  if (!row.later_publication) return pill(row.status, row.status_label);
  return `<span class="status tone-neutral" title="${escape(statusText(row.status))}"><i aria-hidden="true"></i>
    <span>前次投稿 · 同稿已发表<small lang="en">Prior Submission · Published Elsewhere</small></span></span>`;
}

function statusText(status) {
  const value = state.statuses[status] || state.statuses.unknown;
  return [value.label, value.label_en].filter(Boolean).join(" / ");
}

function timelineStatus(event) {
  if (!event.status) return `<strong>${escape(event.label)}</strong>`;
  return `${pill(event.status, event.label)} <span class="fine">${escape(event.label)}</span>`;
}

function localDay(value) {
  if (!value) return "";
  return value.slice(0, 10);
}

function localMoment(value) {
  if (!value) return "";
  return `${value.slice(0, 10)} ${value.slice(11, 16)}`;
}

function relativeDate(value) {
  if (!value) return "";
  if (/^updated today$/i.test(value)) return "截图当天";
  if (/^updated yesterday$/i.test(value)) return "截图前一天";
  const match = value.match(/^updated (\d+) (day|week|month)s? ago$/i);
  return match ? `截图前 ${match[1]} ${{ day: "天", week: "周", month: "个月" }[match[2].toLowerCase()]}` : value;
}

function eventMoment(event) {
  if (event.event_date && localDay(event.mail_time) === event.event_date) {
    return localMoment(event.mail_time);
  }
  return event.event_date || relativeDate(event.relative) || "日期待补充";
}

function pendingMail() { return state.mail.filter(item => item.state === "pending"); }
function isClosed(row) { return state.statuses[row.status].closed || Boolean(row.later_publication); }
function isActive(row) { return !isClosed(row) && row.status !== "draft"; }
function needsAction(row) {
  return isActive(row) && (["author_action", "returned_to_author", "revision", "transfer_pending"].includes(row.status) || row.deadline || row.next_action);
}
function view() { return Object.hasOwn(views, location.hash.slice(1)) ? location.hash.slice(1) : "overview"; }
function platformEntries() { return Object.entries(state.platforms).map(([key, value]) => [key, value.name]); }
function statusEntries() { return Object.keys(state.statuses).map(key => [key, statusText(key)]); }

function statusFilterOptions() {
  const selected = tableFilter.status;
  const groups = Object.entries(state.status_groups).map(([id, group]) => {
    const name = `${group.label} / ${group.label_en}`;
    return `<optgroup label="${escape(name)}">${selectOptions(
      [[`group:${id}`, name + "（全部）"], ...group.statuses.map(key => [key, statusText(key)])], selected
    )}</optgroup>`;
  });
  const others = statusEntries().filter(([key]) => !state.statuses[key].group);
  return `${selectOptions([], selected, "全部阶段")}${groups.join("")}
    ${selectOptions([...others, ["historical", "前次投稿 · 同稿已发表"]], selected)}`;
}

function matchesStatusFilter(row) {
  const filter = tableFilter.status;
  if (!filter) return true;
  if (filter === "historical") return Boolean(row.later_publication);
  if (filter.startsWith("group:")) return state.statuses[row.status].group === filter.slice(6);
  return row.status === filter;
}

function getRecord(id) { return state.submissions.find(row => row.id === Number(id)); }

function journalKey(value) {
  return value.normalize("NFKC").toLowerCase().replaceAll("&", " and ")
    .match(/[\p{L}\p{N}]+/gu)?.join(" ") || "";
}

function journalData(journal) {
  return state.journal_metrics?.journals?.[journalKey(journal)];
}

function impactFactor(journal) {
  const value = journalData(journal)?.jif;
  if (value === undefined || value === null || String(value).trim() === "") return -1;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : -1;
}

function isticQuartiles(item) {
  const istic = item?.istic;
  if (!istic) return [];
  if (Array.isArray(istic.quartiles) && istic.quartiles.length) return istic.quartiles;
  return [...new Set((istic.categories || []).map(category => category.quartile).filter(Boolean))]
    .sort((a, b) => String(a).localeCompare(String(b)));
}

function isticSummary(item) {
  const istic = item?.istic;
  if (!istic) return "待核实";
  const quartiles = isticQuartiles(item);
  return quartiles.length ? quartiles.join(" / ") : (istic.note || "未收录");
}

function isticDetailText(item) {
  const istic = item?.istic;
  if (!istic) return "";
  const categories = istic.categories || [];
  if (!categories.length) return istic.note || "2025 中信所分区表未收录";
  return categories.map(category => `${category.category}：${category.quartile}`).join("；");
}

function journalSummary(journal) {
  const item = journalData(journal);
  if (!item?.jif) {
    return item?.note ? button("指标核查记录", "journal-detail", { value: journalKey(journal), style: "indicator-link" })
      : journal ? '<span class="secondary-line">指标待核实</span>' : "";
  }
  const text = [
    `JIF ${item.jif}`,
    item.jcr_quartiles?.length ? `JCR ${item.jcr_quartiles.join("/")}` : "",
    item.cas?.division ? `中科院 ${item.cas.division} 区` : "",
  ].filter(Boolean).join(" · ");
  return button(text, "journal-detail", { value: journalKey(journal), style: "indicator-link" });
}

function verifiedThisRound(recordId) {
  const latest = state.submission_checks?.[recordId]?.portal;
  return latest?.outcome === "verified" && (!state.portal_audit || latest.checked_at >= state.portal_audit.checked_at);
}

function checkSummary(recordId) {
  const checks = state.submission_checks?.[recordId];
  const row = getRecord(recordId);
  if (row?.portal_check_stopped_at) return "已停止官网核查";
  if (row?.author_access.result === "reopened") return "Edge 已重开核实";
  if (verifiedThisRound(recordId)) return "本轮官网已核对";
  if (checks?.portal?.outcome === "verified") return "官网曾核对";
  if (checks?.portal?.outcome === "absent") return "作者页面未列出";
  if (checks?.portal?.outcome === "auth") return "官网暂不可用";
  if (checks?.mail?.outcome === "verified") return "本地来信已核对";
  return "官网待核对";
}

function groupWorks() {
  const groups = new Map();
  for (const attempt of state.submissions) {
    if (!groups.has(attempt.work_key)) groups.set(attempt.work_key, []);
    groups.get(attempt.work_key).push(attempt);
  }
  return [...groups.entries()].map(([key, attempts]) => {
    attempts.sort((a, b) =>
      (b.status_on || b.corroborated_on || b.submitted_on).localeCompare(a.status_on || a.corroborated_on || a.submitted_on)
      || b.id - a.id);
    return { key, attempts, latest: attempts.find(attempt => attempt.status === "published") || attempts[0] };
  }).sort((a, b) =>
    (b.latest.status_on || b.latest.corroborated_on || b.latest.submitted_on)
      .localeCompare(a.latest.status_on || a.latest.corroborated_on || a.latest.submitted_on)
    || b.latest.id - a.latest.id);
}

function connectionError(message, cause) {
  const error = new Error(message);
  error.connectionIssue = true;
  error.cause = cause;
  return error;
}

async function fetchWithTimeout(url, options = {}, timeout = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === "AbortError") throw connectionError("本机台账响应超时。", error);
    if (error instanceof TypeError) throw connectionError("无法连接本机台账服务。", error);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function api(path, data, { timeout } = {}) {
  if (window.githubLedger) return await window.githubLedger.api(path, data);
  const options = data === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  };
  const requestTimeout = timeout ?? (data === undefined ? 20_000 : 90_000);
  let response;
  try {
    response = await fetchWithTimeout(path, options, requestTimeout);
  } catch (error) {
    if (error?.connectionIssue && !publicView) {
      connectionStatus = "offline";
      connectionDetail = error.message || "无法连接本机台账服务。";
      renderRuntimeStatus();
      scheduleReconnect();
    }
    throw error;
  }
  let result = await response.json().catch(() => ({ error: "请重新登录并刷新台账。" }));
  const until = Date.now() + 300_000;
  while (response.status === 202 && result.job_id && Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, 1800));
    try {
      response = await fetchWithTimeout(`/api/jobs/${encodeURIComponent(result.job_id)}`, {}, 20_000);
    } catch (error) {
      if (error?.connectionIssue && !publicView) {
        connectionStatus = "offline";
        connectionDetail = error.message || "无法连接本机台账服务。";
        renderRuntimeStatus();
        scheduleReconnect();
      }
      throw error;
    }
    result = await response.json().catch(() => ({ error: "请重新登录并刷新台账。" }));
  }
  if (response.status === 202) throw new Error("本机操作未及时返回。可以刷新台账核对结果。");
  if (!response.ok || result.error) throw new Error(result.error || "请求暂时无法完成。");
  return result;
}

function scheduleReconnect() {
  if (publicView || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    load({ background: true }).catch(error => {
      if (!state) showLoadError(error);
    });
  }, 4000);
}

async function load({ background = false } = {}) {
  const version = ++loadVersion;
  let next;
  try {
    next = await api("/api/state");
  } catch (error) {
    if (version !== loadVersion) return;
    const wasOnline = connectionStatus === "online";
    connectionStatus = error?.connectionIssue ? "offline" : "error";
    connectionDetail = error?.message || "无法读取投稿台账。";
    renderRuntimeStatus();
    scheduleReconnect();
    if (background && state && wasOnline) notify("本机台账连接中断，正在自动重连。", true);
    if (!background) throw error;
    return;
  }
  if (version !== loadVersion) return;
  const recovered = connectionStatus !== "online";
  connectionStatus = "online";
  connectionDetail = "";
  if (uiVersion && next.ui_version && next.ui_version !== uiVersion && !modal.open && !drawer.open && !scanInProgress &&
      !document.activeElement?.matches("input, select, textarea")) {
    window.location.reload();
    return;
  }
  state = next;
  render();
  if (recovered && !publicView) notify("已恢复与本机台账服务的连接。");
}

function renderRuntimeStatus() {
  const runtimeLabel = document.querySelector("#runtime-label");
  if (!runtimeLabel) return;
  const pill = runtimeLabel.parentElement;
  let text = "本机运行";
  let offline = false;
  let title = "";
  if (publicView) {
    text = "GitHub · 在线版";
  } else if (connectionStatus === "offline") {
    text = "本机服务离线 · 正在重连";
    offline = true;
    title = connectionDetail;
  } else if (connectionStatus === "error") {
    text = "台账读取异常 · 正在重试";
    offline = true;
    title = connectionDetail;
  } else if (state?.online) {
    text = state.online.connected ? "在线 · 本机已连接" : "在线 · 最近同步";
    offline = !state.online.connected;
    title = `最近同步 ${localMoment(state.online.synced_at)}（香港时间）`;
  }
  runtimeLabel.textContent = text;
  pill.classList.toggle("is-offline", offline);
  pill.title = title;
}

function showLoadError(error) {
  const message = error?.message || "无法读取投稿台账。";
  const hint = error?.connectionIssue
    ? "正在自动重连；若持续无法打开，请双击 F:\\Vote_Monitor\\Open-Submission-Ledger.cmd 修复并启动本地服务。"
    : "可以稍后重试；若持续出现，请查看 F:\\Vote_Monitor\\data\\watchdog.log 和 server.log。";
  main.innerHTML = `<div class="panel empty"><p>${escape(message)}</p>
    <p class="fine">${escape(hint)}</p>
    <button type="button" class="button" id="reload">立即重试</button></div>`;
  document.querySelector("#reload")?.addEventListener("click", () => window.location.reload());
}

function navigate(target) {
  if (view() === target) render();
  else location.hash = target;
}

function notify(message, error = false) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle("is-error", error);
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
}

function setMenu(open) {
  rail.classList.toggle("is-open", open);
  menu.setAttribute("aria-expanded", String(open));
  menu.setAttribute("aria-label", open ? "关闭导航" : "打开导航");
}

function renderRail() {
  const count = pendingMail().length;
  rail.innerHTML = `
    <a class="brand" href="#overview">
      <span class="brand-symbol" aria-hidden="true"><i></i><i></i><i></i></span>
      <span><strong>稿件台账</strong><small>Submission Ledger</small></span>
    </a>
    <nav class="nav">
      <div class="nav-title">工作区</div>
      ${Object.entries(views).map(([key, label]) => `
        <a href="#${key}"${key === view() ? ' aria-current="page"' : ""}>${icon(viewIcons[key])}${label}
          ${key === "mail" && count ? `<span class="nav-count" aria-label="${count} 封待核对邮件">${count}</span>` : ""}
        </a>`).join("")}
    </nav>
    ${`<div class="rail-footer">
      <a href="${external(state.orcid.url)}" target="_blank" rel="noopener noreferrer">
        <span class="orcid-icon" aria-hidden="true">iD</span>
        <span><strong>ORCID</strong><small>${escape(state.orcid.id)}</small></span>
      </a>
    </div>`}`;
  document.querySelector("#breadcrumb").textContent = views[view()];
  const date = document.querySelector("#today");
  date.dateTime = state.today;
  date.textContent = new Intl.DateTimeFormat("zh-CN", {
    month: "long", day: "numeric", weekday: "short", timeZone: "Asia/Hong_Kong",
  }).format(new Date(state.today + "T00:00:00+08:00"));
}

function heading(title, description, actions = "") {
  return `<div class="page-heading">
    <div><h1>${title}</h1>${description ? `<p>${escape(description)}</p>` : ""}</div>
    <div class="button-row">${actions}</div>
  </div>`;
}

function metric(label, number, detail, glyph, tone, action, value = "") {
  return `<button type="button" class="metric panel" data-action="${action}" data-value="${value}">
    <span class="metric-label">${label}</span><span class="metric-value mono">${number}</span>
    <span class="metric-detail">${detail}</span><span class="metric-icon tone-${tone}">${icon(glyph)}</span>
  </button>`;
}

function overview() {
  const active = state.submissions.filter(isActive);
  const actionable = state.submissions.filter(needsAction);
  const pending = pendingMail();
  const journals = new Set(state.submissions.map(row => row.journal).filter(Boolean)).size;
  const platforms = new Set(state.submissions.map(row => row.platform)).size;
  const portalVerified = state.portal_audit?.count ?? state.submissions.filter(row => verifiedThisRound(row.id)).length;
  const portalScope = state.portal_audit?.scope_count ?? state.submissions.length;
  const stages = Object.entries(state.status_groups).map(([id, group]) =>
    [group.label, group.tone || "neutral", state.submissions.filter(row => state.statuses[row.status].group === id).length]);
  const ungrouped = state.submissions.filter(row => !state.statuses[row.status].group).length;
  if (ungrouped) stages.push(["未分组", "neutral", ungrouped]);
  const recent = pending.find(item => item.kind === "action" || item.kind === "decision") || pending[0];
  const checked = state.scan?.checked_at;
  return `
    ${heading("投稿总览", `${journals} 本期刊 · ${platforms} 个投稿平台`,
      button("检查邮件", "scan", { glyph: "sync", disabled: scanInProgress }) +
      button("新增投稿", "new", { glyph: "add", style: "primary" }))}
    <div class="metrics">
      ${metric("全部投稿", state.submissions.length, `${new Set(state.submissions.map(row => row.work_key)).size} 组稿件`, "document", "indigo", "filter", "all")}
      ${metric("在途投稿", active.length, "初筛、编辑及审稿中", "clock", "blue", "filter", "active")}
      ${metric("作者待办", actionable.length, "返修、补件与自设待办", "tasks", "amber", "filter", "action")}
      ${metric("待核对邮件", pending.length, state.scan?.stores ? `来自 ${state.scan.stores} 份本地缓存` : "来自 MailMaster 本地缓存", "mail", "violet", "show-mail")}
    </div>
    <div class="insights">
      <section class="panel insight" aria-labelledby="stage-heading">
        <div class="insight-header"><h2 id="stage-heading">阶段分布</h2><span class="fine">${state.submissions.length} 条投稿 · 在途 ${active.length} 条</span></div>
        <div class="stage-bar" role="img" aria-label="${stages.map(([name, , count]) => `${name} ${count}`).join("，")}">
          ${stages.filter(([, , count]) => count).map(([name, tone, count]) =>
            `<span class="stage-segment tone-${tone}" style="--count:${count}" title="${name} ${count}"></span>`).join("")}
        </div>
        <div class="stage-legend">${stages.map(([name, tone, count]) =>
          `<span class="tone-${tone}"><i aria-hidden="true"></i>${name}<strong>${count}</strong></span>`).join("")}</div>
      </section>
      <section class="panel insight" aria-labelledby="latest-heading">
        <div class="insight-header"><h2 id="latest-heading">${views.mail}</h2>
          ${checked ? `<time datetime="${escape(checked)}">检查于 ${escape(localMoment(checked).slice(5))}</time>` : ""}
        </div>
        <div class="latest-mail">
          ${recent ? `<button class="text-button latest-subject" data-action="mail-detail" data-id="${recent.id}" title="${escape(recent.subject)}">${escape(recent.subject)}</button>
              <span class="fine">${escape(localDay(recent.sent_at))} · ${recent.kind === "decision" ? "编辑决定" : recent.kind === "action" ? "需核对操作" : "投稿通知"}</span>`
            : `<p class="fine">${checked ? "当前没有待核对的投稿邮件。" : "可从本机缓存查找投稿通知和编辑决定。"}</p>`}
        </div>
      </section>
    </div>
    <section class="panel table-panel" aria-labelledby="records-heading">
      <div class="panel-title"><div><h2 id="records-heading">投稿记录</h2>
        <p class="fine">本轮官网已核对 ${portalVerified} / ${portalScope}</p></div>
        ${link("导出 CSV", "/api/export.csv", { local: true, glyph: "download", style: "small" })}
      </div>
      <div class="table-filters">
        <label class="search">${icon("search")}<input id="submission-search" type="search" aria-label="搜索投稿" placeholder="搜索题名、期刊或稿号" value="${escape(tableFilter.query)}"></label>
        <select id="platform-filter" aria-label="筛选投稿平台">${selectOptions(platformEntries(), tableFilter.platform, "全部平台")}</select>
        <select id="status-filter" aria-label="筛选主阶段或子状态">${statusFilterOptions()}</select>
        <select id="sort-filter" aria-label="排序">${selectOptions([["recent", "最新记录"], ["submitted", "投稿日期"], ["title", "题名排序"], ["jif", "IF 从高到低"]], tableFilter.sort)}</select>
      </div>
      <div id="record-tabs" class="tabs" aria-label="投稿范围"></div>
      <div id="submission-results"></div>
    </section>`;
}

function mayMatch(haystack, input) {
  const terms = input.trim().toLowerCase().split(/\s+/);
  const text = haystack.filter(Boolean).join(" ").toLowerCase();
  return terms.every(term => text.includes(term));
}

function tab(label, count, active, action, value) {
  return `<button class="tab" type="button" aria-pressed="${active}" data-action="${action}" data-value="${value}">${label} <small>${count}</small></button>`;
}

function pager(total, page, pageSize, action, unit) {
  const pages = Math.ceil(total / pageSize);
  return `<div class="pager"><span>${total ? `显示 ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} / ${total} ${unit}` : `共 0 ${unit}`}</span>
    ${pages > 1 ? `<div class="button-row">
      ${button("上一页", action, { value: page - 1 || "0", disabled: page === 1 })}
      <span class="mono">${page} / ${pages}</span>
      ${button("下一页", action, { value: page + 1, disabled: page === pages })}
    </div>` : ""}</div>`;
}

function submissionRow(row) {
  const stageDate = row.status_on || row.corroborated_on;
  const dateText = stageDate || relativeDate(row.status_relative) || "—";
  return `<tr>
    <td><button class="row-title" data-action="record" data-id="${row.id}" title="${escape(row.title)}">${escape(row.title)}</button>
        ${row.manuscript_no ? `<span class="secondary-line mono">${escape(row.manuscript_no)}</span>` : ""}</td>
    <td class="authorship-column"><span class="authorship-tag ${row.authorship?.roles.length ? "" : "is-pending"}">${escape(row.authorship?.label || "待核实")}</span></td>
    <td class="journal-column">${escape(row.journal || "期刊待补充")}<span class="secondary-line">${escape(state.platforms[row.platform].name)}</span>
      ${journalSummary(row.journal)}</td>
    <td class="status-column">${recordStatus(row)}<span class="secondary-line">${checkSummary(row.id)}</span></td>
    <td class="date-cell submitted-column">${escape(row.submitted_on || "—")}</td>
    <td class="updated-column"><span class="${stageDate ? "date-cell" : "fine"}" title="${escape(row.status_relative || sources[row.status_source])}">${escape(dateText)}</span></td>
  </tr>`;
}

function renderTable() {
  const portalCheckIds = new Set(state.portal_check_ids);
  const { all, active, closed, action, unverified } = {
    all: state.submissions,
    active: state.submissions.filter(isActive),
    closed: state.submissions.filter(isClosed),
    action: state.submissions.filter(needsAction),
    unverified: state.submissions.filter(row => portalCheckIds.has(row.id) && !verifiedThisRound(row.id)),
  };
  const tabs = [["all", "全部", all], ["active", "在途", active], ["closed", "已结束或归档", closed],
    ["action", "待办", action]];
  tabs.push(["unverified", "本轮官网待核对", unverified]);
  document.querySelector("#record-tabs").innerHTML = tabs.map(([key, label, rows]) =>
    tab(label, rows.length, tableFilter.tab === key, "filter", key)).join("");
  const selected = tabs.find(([key]) => key === tableFilter.tab)[2];
  const rows = selected.filter(row =>
    (!tableFilter.platform || tableFilter.platform === row.platform) &&
    matchesStatusFilter(row) &&
    mayMatch([row.title, row.journal, row.manuscript_no, row.authorship?.label, statusText(row.status), row.status_label,
      row.later_publication && "前次投稿 同稿已发表", state.status_groups[state.statuses[row.status].group]?.label,
      state.platforms[row.platform].name], tableFilter.query));
  rows.sort((a, b) => {
    if (tableFilter.sort === "title") return a.title.localeCompare(b.title);
    const impactOrder = tableFilter.sort === "jif" ? impactFactor(b.journal) - impactFactor(a.journal) : 0;
    const date = row => tableFilter.sort === "submitted" ? row.submitted_on :
      row.status_on || row.corroborated_on || row.submitted_on ||
        (row.status_source === "manual" || state.local_check_sources?.[row.status_source] ? localDay(row.status_observed) : "");
    return impactOrder || date(b).localeCompare(date(a)) || a.id - b.id;
  });
  const size = 10;
  tableFilter.page = Math.min(tableFilter.page, Math.max(1, Math.ceil(rows.length / size)));
  const slice = rows.slice((tableFilter.page - 1) * size, tableFilter.page * size);
  document.querySelector("#submission-results").innerHTML = `
    ${rows.length ? `<div class="table-scroll"><table class="submissions-table" aria-label="投稿记录">
      <colgroup><col style="width:32%"><col style="width:10%"><col style="width:20%"><col style="width:18%"><col style="width:10%"><col style="width:10%"></colgroup>
      <thead><tr><th scope="col">稿件题名</th><th scope="col">作者身份</th><th scope="col">期刊 / 平台</th><th scope="col">当前状态</th><th scope="col">投稿日期</th><th scope="col">最新记录</th></tr></thead>
      <tbody>${slice.map(submissionRow).join("")}</tbody></table></div>`
      : '<div class="empty">当前筛选下没有投稿记录。</div>'}
    ${pager(rows.length, tableFilter.page, size, "record-page", "条")}`;
}

function mailView() {
  const scan = state.scan;
  const audit = state.mail_audit?.latest;
  return `
    ${heading(views.mail, "MailMaster 本地缓存",
      button("立即检查", "scan", { glyph: "sync", style: "primary", disabled: scanInProgress }))}
    <div class="panel mail-meta">
      <span class="mail-glyph tone-green">${icon("mail")}</span>
      <div><strong>${scan?.stores ? `已读取 ${scan.stores} 份邮箱缓存` : "等待首次检查"}</strong>
        <p class="fine">${scan?.checked_at ? `上次成功检查 ${escape(localMoment(scan.checked_at))}（香港时间）` : "检查后会在这里列出来信。"}${scan?.screened ? ` · 扫描 ${scan.screened.toLocaleString("zh-CN")} 条缓存记录` : ""}</p>
        ${scan?.auto_applied || scan?.corrected ? `<p class="fine">本次自动补入 ${scan.auto_applied} 封 · 修正 ${scan.corrected} 条历史判读</p>` : ""}
        ${scan?.unavailable_stores ? `<p class="error-line">${scan.unavailable_stores} 份缓存暂时无法读取。</p>` : ""}
        ${scan?.error ? `<p class="error-line">${escape(scan.error)}</p>` : ""}
      </div>
      ${state.schedule ? `<span class="fine">${escape(state.schedule.label)}</span>` : ""}
    </div>
    ${recentMailWindow(scan?.recent)}
    ${audit ? `<div class="callout mail-audit"><strong>全量邮件复核</strong> · ${escape(localMoment(audit.checked_at))}
      · 核对 ${audit.messages.toLocaleString("zh-CN")} 条缓存记录
      ${audit.reviewed !== undefined ? ` · 复核 ${audit.reviewed} 封已归档邮件 · 校正分类 ${audit.reclassified} 封 · 合并副本 ${audit.deduplicated} 封
        ${audit.history_only ? ` · ${audit.history_only} 封保留历史证据` : ""}
        ${audit.discrepancies ? ` · ${audit.discrepancies} 封需进一步核对` : ""}` : ""}
      ${audit.events ? ` · 补入 ${audit.events} 封` : ""}${audit.submissions ? ` · 补建 ${audit.submissions} 次投稿` : ""}</div>`
      : state.mail_audit?.new ? `<div class="callout mail-audit"><strong>历史补检</strong> · 恢复 ${state.mail_audit.new} 封投稿相关来信${state.mail_audit.duplicates ? ` · 识别 ${state.mail_audit.duplicates} 封转发副本` : ""}</div>` : ""}
    <section class="panel table-panel" aria-label="投稿邮件">
      <div class="table-filters mail-controls">
        <label class="search">${icon("search")}<input id="mail-search" type="search" aria-label="搜索邮件" placeholder="搜索主题、期刊或稿号" value="${escape(mailFilter.query)}"></label>
        <select id="mail-category" aria-label="筛选邮件">${selectOptions(
          [["action", "决定与操作"], ["linked", "已关联稿件"], ["unlinked", "待匹配稿件"]], mailFilter.category, "全部来信"
        )}</select>
        <select id="mail-order" aria-label="邮件排序">${selectOptions([["date", "按来信日期"], ["found", "按发现顺序"]], mailFilter.order)}</select>
      </div>
      <div id="mail-tabs" class="tabs" aria-label="邮件范围"></div>
      <div id="mail-types" class="mail-type-filters" role="group" aria-label="按处理事项筛选"></div>
      <div id="mail-results"></div>
    </section>`;
}

function recentMailWindow(window) {
  if (!window?.accounts?.length) return "";
  const review = state.recent_mail_review;
  return `<section class="panel mail-window" aria-labelledby="mail-window-heading">
    <div class="panel-title"><div><h2 id="mail-window-heading">最近 72 小时</h2>
      <p class="fine">${escape(localMoment(window.from))} 至 ${escape(localMoment(window.to))} · 香港时间 · 已同步至本机的邮件</p></div></div>
    <dl class="mail-window-accounts">${window.accounts.map(account => `<div>
      <dt>${escape(account.label)}</dt>
      <dd>${account.unavailable ? "暂时无法读取" : `${account.total} 条缓存记录 · ${account.candidates} 条投稿相关线索`}</dd>
      ${account.mode === "snapshot" ? '<dd class="fine">从已校验的本机缓存快照读取</dd>' : ""}
      ${account.index_only ? `<dd class="fine">邮件索引另有 ${account.index_only} 条，其中识别到 ${account.index_candidates ?? 0} 条投稿来信</dd>` : ""}
      ${account.folders ? `<dd class="fine">${Object.entries(account.folders).map(([folder, count]) => `${escape(folder)} ${count}`).join(" · ")}</dd>` : ""}
    </div>`).join("")}</dl>
    ${window.index_leads?.length ? `<div class="mail-window-finding"><strong>待核实索引来信</strong><ul>${window.index_leads.map(item =>
      `<li>${escape(item.account)} · ${escape(item.subject)}</li>`).join("")}</ul></div>` : ""}
    ${review?.submission_id ? `<div class="mail-window-finding">
      ${button(review.label, "record", { id: review.submission_id, style: "small", glyph: "document" })}
      <span class="fine">${escape(review.note)}</span></div>` : ""}
  </section>`;
}

function mailType(item) {
  if (["rejected", "revision"].includes(item.suggested_status)) return item.suggested_status;
  if (item.event_label?.includes("转投建议")) return "transfer_advice";
  if (item.action_type && mailTypes[item.action_type]) return item.action_type;
  if (item.event_label === "转入期刊待完成提交") return "transfer";
  return item.kind === "action" ? "author_action" : "";
}

function mailNeedsTransfer(item, row, attempts) {
  if (row.later_publication || !["rejected", "transfer_pending"].includes(row.status)) return false;
  const decision = row.status_on || localDay(item.sent_at);
  return !(attempts.get(row.work_key) || []).some(other => other.id !== row.id && (
    ["accepted", "published", "transferred"].includes(other.status) ||
    (isActive(other) && other.status !== "unknown") ||
    (other.submitted_on && (other.submitted_on > decision ||
      (other.submitted_on === decision && other.id > row.id)))
  ));
}

function mailClassification(item, row, attempts) {
  const type = mailType(item);
  const tags = new Set(type ? [type] : []);
  if (item.state === "dismissed" || !type) return { type, tags };
  const needsTransfer = row && ["rejected", "transfer"].includes(type) && mailNeedsTransfer(item, row, attempts);
  if (needsTransfer) tags.add("transfer");
  const authorStatus = ["author_action", "returned_to_author", "revision", "transfer_pending"];
  const sameOrLater = row && (!row.status_on || localDay(item.sent_at) >= row.status_on);
  const pendingAction = row && !row.later_publication && (
    (type === "production" && row.status === "accepted") ||
    (["materials", "revision", "author_action", "transfer"].includes(type) &&
      sameOrLater && authorStatus.includes(row.status)) ||
    (type === "approval" && sameOrLater && ["draft", "author_action"].includes(row.status))
  );
  if (type === "transfer" && !needsTransfer && !pendingAction && row) tags.delete("transfer");
  if (needsTransfer || pendingAction || (!row && item.state === "pending" && !["rejected", "transfer_advice"].includes(type))) {
    tags.add("attention");
  }
  return { type, tags };
}

function mailRow(item, row, classification) {
  const { type, tags } = classification;
  const followup = type || item.kind === "decision";
  const match = item.work_key ? "稿件来信" : row?.journal || item.journal || state.platforms[item.platform]?.name || "期刊待核对";
  const review = state.mail_reviews?.[item.id];
  const details = [
    type === "rejected" && tags.has("transfer") ? "台账未记录该稿后续投稿" : item.action_detail,
    item.state === "pending" ? item.review_reason : "",
    item.auto_applied ? (item.work_key ? "已归入稿件整条时间线" : "已自动入时间线") : "",
  ].filter(Boolean);
  const showTag = type && !["rejected", "revision"].includes(type);
  return `<li class="mail-item">
    <span class="mail-glyph tone-${followup ? "amber" : "indigo"}">${icon("mail")}</span>
    <div><div class="mail-subject"><button type="button" class="text-button" data-action="mail-detail" data-id="${item.id}">${escape(item.subject)}</button></div>
      <div class="mail-info">${[match, item.domain, item.manuscript_no, item.folder !== "收件箱" && item.folder].filter(Boolean).map(escape).join(" · ")}</div>
      ${details.length ? `<div class="fine">${escape(details.join(" · "))}</div>` : ""}
      ${review ? `<div class="fine">${escape(review.label)}</div>` : ""}
    </div>
    <div class="mail-right">
      ${showTag ? `<span class="mail-type-label tone-${mailTypes[type][1]}">${escape(type === "transfer" ? "转投相关" : mailTypes[type][0])}</span>` : ""}
      ${item.suggested_status ? pill(item.suggested_status) : !showTag ? `<span class="fine">${escape(item.event_label || (followup ? "待核对决定" : "投稿通知"))}</span>` : ""}
      <time class="fine mono" datetime="${escape(item.sent_at)}">${escape(localDay(item.sent_at))}</time>
    </div>
  </li>`;
}

function renderMail() {
  const inTab = (item, key) => key === "all" ? item.state !== "dismissed" : item.state === key;
  const tabs = [["all", "全部"], ["pending", "待核对"], ["applied", "已入时间线"], ["dismissed", "已忽略"]];
  const mailTabs = document.querySelector("#mail-tabs");
  if (mailTabs) {
    mailTabs.innerHTML = tabs.map(([key, label]) =>
      tab(label, state.mail.filter(item => inTab(item, key)).length, mailFilter.tab === key, "mail-tab", key)).join("");
  }
  const attempts = new Map();
  for (const row of state.submissions) {
    if (!attempts.has(row.work_key)) attempts.set(row.work_key, []);
    attempts.get(row.work_key).push(row);
  }
  const records = new Map(state.submissions.map(row => [row.id, row]));
  const scoped = state.mail.filter(item => inTab(item, mailFilter.tab))
    .filter(item => (!mailFilter.category ||
      (mailFilter.category === "linked" && (item.submission_id || item.work_key)) ||
      (mailFilter.category === "unlinked" && !item.submission_id && !item.work_key) ||
      (mailFilter.category === "action" && ["decision", "action"].includes(item.kind))))
    .filter(item => mayMatch([item.subject, item.journal, item.domain, item.manuscript_no, item.title, item.action_detail], mailFilter.query))
    .map(item => {
      const row = records.get(item.submission_id);
      return { item, row, classification: mailClassification(item, row, attempts) };
    });
  const choices = [["", ["全部类型", "neutral"]], ...Object.entries(mailTypes)];
  document.querySelector("#mail-types").innerHTML = choices.map(([key, [label, tone]]) => {
    const count = key ? scoped.filter(({ classification }) => classification.tags.has(key)).length : scoped.length;
    return `<button class="mail-type-button tone-${tone}" type="button" aria-pressed="${mailFilter.type === key}"
      data-action="mail-type" data-value="${key}">${label}<span>${count}</span></button>`;
  }).join("");
  const rows = scoped.filter(({ classification }) => !mailFilter.type || classification.tags.has(mailFilter.type));
  if (mailFilter.order === "found") rows.sort((a, b) => b.item.id - a.item.id);
  const size = 12;
  mailFilter.page = Math.min(mailFilter.page, Math.max(1, Math.ceil(rows.length / size)));
  const slice = rows.slice((mailFilter.page - 1) * size, mailFilter.page * size);
  document.querySelector("#mail-results").innerHTML = `
    ${slice.length ? `<ul class="mail-list">${slice.map(({ item, row, classification }) => mailRow(item, row, classification)).join("")}</ul>`
      : '<div class="empty">当前筛选下没有邮件。</div>'}
    ${pager(rows.length, mailFilter.page, size, "mail-page", "封")}`;
}

function portalLoginTag(label, tone) {
  return `<span class="portal-login-tag tone-${tone}"><i aria-hidden="true"></i>${escape(label)}</span>`;
}

function portalSubmissionTag(route) {
  const active = route.active_ids.length;
  const unconfirmed = route.unconfirmed_ids.length;
  if (!active && !unconfirmed) return '<span class="portal-submission-tag tone-neutral">无在投</span>';
  const label = [active && `在投 ${active}`, unconfirmed && `待核对 ${unconfirmed}`].filter(Boolean).join(" · ");
  return button(label, "portal-submissions", {
    value: route.site, style: `portal-submission-tag tone-${active ? "indigo" : "neutral"}`,
  });
}

function platformLoginDetails(login, key, expanded) {
  if (!login.routes.length) return "";
  const withActive = login.routes.filter(route => route.active_ids.length).length;
  return `<details class="platform-logins" data-platform="${escape(key)}"${expanded ? " open" : ""}>
    <summary>作者入口（${login.routes.length}）<span>${withActive} 个有在投 · ${login.signed_in} 个会话可用</span></summary>
    <ul>${login.routes.map(route => `<li>
      <div class="portal-login-row">
        <a class="text-button" href="${external(route.entry_url)}" target="_blank" rel="noopener noreferrer">${escape(route.label)} ${icon("link")}</a>
        <div class="portal-route-actions">
          ${portalSubmissionTag(route)}
          ${portalLoginTag(route.status_label, route.tone)}
          ${route.credential_check ? portalLoginTag(verifiedLoginTag(route.credential_check), "green")
            : route.login_preference.identity_checked_at ? portalLoginTag("账号已核对", "blue") : ""}
          ${button("登录方式", "portal-login-method", { value: route.site, style: "small portal-method-button" })}
        </div>
      </div>
      ${route.checked_at ? `<p class="fine"><time datetime="${escape(route.checked_at)}">${escape(localMoment(route.checked_at))}</time>${route.note ? " · " + escape(route.note) : ""}</p>` : ""}
    </li>`).join("")}</ul>
  </details>`;
}

function verifiedLoginTag(credential) {
  if (credential.method === "orcid") return "ORCID 已实登";
  return credential.storage === "edge" ? "Edge 凭据已实登" : "凭据已核验并保存";
}

function platformCard([key, platform], expanded) {
  const rows = state.submissions.filter(row => row.platform === key);
  const messages = state.mail.filter(mail => mail.platform === key).length;
  const login = state.platform_logins?.[key] || { label: "待核验", tone: "neutral", routes: [] };
  return `<article class="panel platform-card">
    <div class="platform-heading">
      <span class="platform-mark tone-${platformTones[key] || "neutral"}">${escape(platform.initials)}</span>
      <div class="platform-name"><h2>${escape(platform.name)}</h2><p class="fine">${escape(platform.system || "自填期刊入口")}</p></div>
      ${portalLoginTag(login.label, login.tone)}
    </div>
    <div class="platform-stats"><strong>${rows.length}</strong> 条投稿 · <strong>${rows.filter(isActive).length}</strong> 条在途 · <strong>${messages}</strong> 封来信</div>
    ${platformLoginDetails(login, key, expanded)}
    <div class="button-row">
      ${link(platform.entry || "打开投稿平台", platform.url, { glyph: "link", style: "small" })}
      ${button("导入页面状态", "portal-import", { value: key, style: "small primary" })}
      ${platform.custom ? button("编辑入口", "custom-platform", { value: key, style: "small" }) : ""}
      ${platform.help ? `<a class="text-button" href="${external(platform.help)}" target="_blank" rel="noopener noreferrer">官方说明</a>` : ""}
    </div>
  </article>`;
}

function platforms() {
  const entries = Object.entries(state.platforms).filter(([key]) => key !== "other" ||
    state.submissions.some(row => row.platform === key) || state.mail.some(item => item.platform === key));
  const expanded = new Set(Array.from(main.querySelectorAll(".platform-logins[open]"), element => element.dataset.platform));
  const checkedAt = Object.values(state.platform_logins || {}).map(item => item.checked_at).sort().at(-1);
  const works = state.orcid.works || [];
  const audit = state.portal_audit;
  const waiting = pendingPortalRoutes().length;
  const unverified = state.online ? 0 : pendingPortalRoutes("credentials").length;
  const accessCounts = Object.entries(state.author_access_labels).map(([key, label]) =>
    [label, state.submissions.filter(row => row.author_access.result === key).length]).filter(([, count]) => count);
  return `
    ${heading("投稿平台", checkedAt
      ? `最近一次 Edge 核验 ${localMoment(checkedAt)}（香港时间） · 展开作者入口查看在投稿件和登录方式。`
      : "展开作者入口查看在投稿件和登录方式。",
      (waiting ? button(`待登录入口（${waiting}）`, "portal-login-queue", { glyph: "link" }) : "") +
      (unverified ? button(`登录方式待核验（${unverified}）`, "portal-login-queue", { value: "credentials" }) : "") +
      button("添加平台", "custom-platform", { glyph: "add", style: "primary" }))}
    <div class="platform-grid">${entries.map(entry => platformCard(entry, expanded.has(entry[0]))).join("")}</div>
    <section class="panel orcid-panel" aria-labelledby="author-access-heading">
      <div class="panel-title"><div><h2 id="author-access-heading">作者入口与登录核验</h2>
        <p class="fine">${state.submissions.length} 条投稿的入口与账号记录可在各自详情中查看。</p></div></div>
      <dl class="mail-window-accounts">${accessCounts.map(([label, count]) => `<div>
        <dt>${escape(label)}</dt><dd>${count} 条</dd></div>`).join("")}</dl>
    </section>
    ${audit?.pages?.length ? `<section class="panel orcid-panel" aria-labelledby="portal-audit-heading">
      <div class="panel-title"><div><h2 id="portal-audit-heading">最近一轮官网核对</h2>
        <p class="fine">${escape(localMoment(audit.checked_at))} · ${audit.count} 条投稿</p></div></div>
      <dl class="mail-window-accounts">${audit.pages.map(page => `<div>
        <dt>${escape(page.name)}</dt>
        <dd>${page.count ? `已核对 ${page.count} 条` : "本轮待核对"}</dd>
        ${page.note ? `<dd class="fine">${escape(page.note)}</dd>` : ""}
      </div>`).join("")}</dl>
    </section>` : ""}
    <section class="panel orcid-panel" aria-labelledby="orcid-heading">
      <div class="panel-title"><div><h2 id="orcid-heading">ORCID 公开作品</h2>
        <p class="fine">${escape(state.orcid.id)}${state.orcid.synced_at ? ` · 已同步 ${escape(localMoment(state.orcid.synced_at))}` : ""}</p></div>
        <div class="button-row">${link("打开 ORCID", state.orcid.url, { style: "small" })}${button("刷新作品", "orcid", { glyph: "sync", style: "small" })}</div>
      </div>
      ${works.length ? works.map(work => `<div class="orcid-work">
        <h3>${escape(work.title)}</h3>
        <p class="fine">${[work.journal, work.year].filter(Boolean).map(escape).join(" · ")}
          ${work.doi ? ` <a class="text-button" href="${external("https://doi.org/" + work.doi)}" target="_blank" rel="noopener noreferrer">DOI</a>` : ""}</p>
      </div>`).join("") : '<p class="fine">可以从公开 ORCID 记录同步作品信息。</p>'}
    </section>`;
}

function worksView() {
  const chart = workFilter.view === "chart";
  return `${heading("稿件时间线", `${groupWorks().length} 篇稿件 · ${state.submissions.length} 次投稿`,
      button("新增投稿", "new", { glyph: "add", style: "primary" }))}
    <section class="panel table-panel work-panel" aria-label="稿件时间线浏览">
      <div class="work-toolbar">
        <h2 class="work-fullscreen-title">稿件时间线</h2>
        <div class="work-view-switch" role="group" aria-label="稿件时间线视图">
          <button class="button small" type="button" aria-pressed="${chart}" data-action="work-view" data-value="chart">时间图</button>
          <button class="button small" type="button" aria-pressed="${!chart}" data-action="work-view" data-value="list">列表</button>
        </div>
        <div class="work-controls">
          <label class="search">${icon("search")}<input id="work-search" type="search" aria-label="搜索稿件"
            placeholder="搜索题名、期刊或稿号" value="${escape(workFilter.query)}"></label>
          <select id="work-scope" aria-label="筛选稿件状态">${selectOptions(
            [["active", "在途"], ["review", "审稿中"], ["action", "待办"], ["closed", "已结束或归档"]],
            workFilter.scope, "全部稿件"
          )}</select>
          <select id="work-sort" aria-label="稿件排序" title="按每篇稿件首行的期刊 IF 排序，缺值排在最后">${selectOptions(
            [["recent", "最近进展"], ["submitted", "最近投稿"], ["deadline", "最近截止"], ["title", "题名排序"], ["jif", "IF 从高到低"]],
            workFilter.sort
          )}</select>
        </div>
      </div>
      ${chart ? `<div class="work-chart-tools">
        <div class="work-chart-options">
          <label>日期范围 <select id="work-range">${selectOptions(
            [["30", "近 30 天"], ["60", "近 60 天"], ["90", "近 90 天"], ["180", "近 180 天"], ["365", "近一年"], ["all", "全部日期"]],
            workFilter.range
          )}</select></label>
          <label class="work-history-option"><input id="work-history-all" type="checkbox"${workFilter.history ? " checked" : ""}> 展开历次投稿</label>
        </div>
        <div class="work-chart-options">
          <div class="work-zoom" role="group" aria-label="时间图缩放">
            <button type="button" class="button small" data-action="work-zoom-step" data-value="-1" aria-label="缩小时间图">−</button>
            <input type="range" id="work-zoom" min="0" max="${workZoomLevels.length - 1}" step="1" value="${workFilter.zoom}" aria-label="时间图缩放">
            <button type="button" class="button small" data-action="work-zoom-step" data-value="1" aria-label="放大时间图">＋</button>
            <output for="work-zoom" id="work-zoom-value"></output>
          </div>
          ${button("适应范围", "work-fit", { style: "small" })}
          ${button("定位今天", "work-today", { style: "small" })}
          <button type="button" class="button small work-fullscreen-toggle" data-action="work-fullscreen"
            aria-pressed="${workFullscreen}">${workFullscreen ? "退出全屏" : "全屏展示"}</button>
        </div>
      </div>` : ""}
      ${chart ? workChartView() : '<div id="work-results"></div>'}
    </section>`;
}

function workChartView() {
  return `<div id="work-chart-scroll" class="work-chart-scroll" role="region" aria-label="投稿日期时间图" tabindex="0">
    <div class="work-chart-sheet" id="work-chart-sheet">
      <div class="work-chart-grid" id="work-chart-grid" aria-hidden="true"></div>
      <div class="work-chart-row work-chart-axis">
        <div class="work-chart-label work-chart-head-label"><strong>稿件 / 期刊</strong><span>状态</span><span>IF</span></div>
        <div class="work-chart-lane" id="work-chart-dates"></div>
      </div>
      <div id="work-chart-lanes"></div>
    </div>
  </div>
  <div class="work-chart-legend fine">
    <span class="work-chart-count" id="work-chart-count" aria-live="polite"></span>
    ${[["editorial", "投稿与编辑处理"], ["review", "审稿中"], ["author", "作者处理"], ["success", "已完成（接收/发表）"],
      ["rejected", "拒稿"], ["transfer", "转投"]].map(([category, label]) =>
        `<span class="chart-category-${category}"><i aria-hidden="true"></i>${label}</span>`).join("")}
    <span><i class="chart-legend-observed" aria-hidden="true"></i> 仅知核验日</span>
    <span><b class="chart-legend-gap" aria-hidden="true"></b> 阶段切换日期待核对</span>
    <span><b class="chart-legend-followup" aria-hidden="true"></b> 结案后记录</span>
    <span><b class="chart-legend-prior" aria-hidden="true"></b> 前次投稿</span>
    <span><i class="chart-legend-mail" aria-hidden="true"></i> 稿件来信</span>
    <span><b class="chart-legend-deadline" aria-hidden="true"></b> 截止日期</span>
    <span><b class="chart-legend-today" aria-hidden="true"></b> 今天</span>
  </div>`;
}

function workMatchesQuery(attempt) {
  return mayMatch([attempt.title, attempt.journal, attempt.manuscript_no, state.platforms[attempt.platform].name], workFilter.query);
}

function filteredWorks() {
  const groups = [];
  for (const group of groupWorks()) {
    if (!workMatchesScope(group)) continue;
    const matched = group.attempts.filter(workMatchesQuery);
    if (!matched.length) continue;
    const filtered = matched.filter(workAttemptMatchesScope);
    const candidates = filtered.length ? filtered : matched;
    const lead = candidates.find(row => row.status === "published") || candidates.find(isActive) || candidates[0];
    groups.push({ ...group, lead });
  }
  if (workFilter.sort === "title") groups.sort((a, b) => a.latest.title.localeCompare(b.latest.title));
  if (workFilter.sort === "submitted") {
    const latest = group => group.attempts.map(attempt => attempt.submitted_on).sort().at(-1);
    groups.sort((a, b) => latest(b).localeCompare(latest(a)));
  }
  if (workFilter.sort === "deadline") {
    const due = group => group.attempts.filter(isActive).map(attempt => attempt.deadline).filter(Boolean).sort()[0] || "9999";
    groups.sort((a, b) => due(a).localeCompare(due(b)));
  }
  if (workFilter.sort === "jif") {
    groups.sort((a, b) => impactFactor(b.lead.journal) - impactFactor(a.lead.journal));
  }
  return groups;
}

function workMatchesScope(group) {
  if (workFilter.scope === "closed") return group.attempts.every(isClosed);
  return group.attempts.some(workAttemptMatchesScope);
}

function workAttemptMatchesScope(row) {
  if (workFilter.scope === "active") return isActive(row);
  if (workFilter.scope === "review") return isActive(row) && state.statuses[row.status].group === "review";
  if (workFilter.scope === "action") return needsAction(row);
  return true;
}

function chartDay(date) { return Date.parse(`${date}T00:00:00Z`) / chartDayMs; }
function chartDate(day) { return new Date(day * chartDayMs).toISOString().slice(0, 10); }

function workChartCategory(status) {
  const group = state.statuses[status]?.group;
  if (status === "accepted" || status === "published" || status === "completed") return "success";
  if (status === "transfer_pending" || status === "transferred") return "transfer";
  if (status === "rejected") return "rejected";
  if (group === "editorial" || group === "review" || group === "author") return group;
  return "neutral";
}

function workPhaseKey(status) {
  return state.statuses[status]?.group === "review" ? "review" : status;
}

function workChartScale(attempts, tracks, viewport, mailDays) {
  const today = chartDay(state.today);
  const dated = [...attempts.flatMap(row => tracks.get(row.id).nodes.map(node => node.day)), ...mailDays];
  const due = attempts.filter(isActive).map(row => chartDay(row.deadline)).filter(Number.isFinite);
  const first = Math.min(today, ...dated);
  const start = workFilter.range === "all" ? first - 2 : today - Number(workFilter.range) + 1;
  const end = Math.max(today + 5, ...due, ...dated);
  const width = Math.round(viewport * workZoomLevels[workFilter.zoom]);
  const pixelsPerDay = (width - workChartPadding * 2) / (end - start);
  const x = day => workChartPadding + (day - start) * pixelsPerDay;
  const dayAt = pixel => start + (pixel - workChartPadding) / pixelsPerDay;
  return { today, start, end, x, dayAt, pixelsPerDay, viewport, width };
}

function workChartCalendar(scale) {
  const { start, end, today, x, pixelsPerDay, width } = scale;
  const months = [];
  const month = new Date(start * chartDayMs);
  month.setUTCDate(1);
  const monthStep = Math.max(1, Math.ceil(62 / (pixelsPerDay * 30)));
  let lastYear;
  while (month.getTime() / chartDayMs <= end) {
    const from = Math.max(start, month.getTime() / chartDayMs);
    const year = month.getUTCFullYear();
    const number = month.getUTCMonth() + 1;
    month.setUTCMonth(number);
    const to = Math.min(end, month.getTime() / chartDayMs);
    if (to <= from) continue;
    const label = months.length % monthStep === 0 && width - x(from) >= 58
      ? `${year === lastYear ? "" : year + " 年 "}${number} 月` : "";
    if (label) lastYear = year;
    months.push({ left: x(from), width: x(to) - x(from), label, stripe: number % 2 === 0 });
  }

  const days = [];
  const todayX = x(today);
  const step = pixelsPerDay >= 32 ? 1 : pixelsPerDay >= 15 ? 3 : pixelsPerDay >= 5.5 ? 7 : pixelsPerDay >= 2.75 ? 14 : 0;
  if (step) {
    // 1970-01-01 was Thursday. Keep weekly ticks on Mondays.
    const offset = step % 7 === 0 ? ((7 - (start + 3) % 7) % 7) : 0;
    for (let day = start + offset; day <= end; day += step) {
      const left = x(day);
      const date = chartDate(day);
      const label = Math.abs(left - todayX) >= 31 && width - left >= 24 ? date.slice(5).replace("-", "/") : "";
      days.push({ left, date, label });
    }
  }
  return { months, days, todayX };
}

function workPhaseForDay(events, currentId) {
  const isStage = event => event.status && event.status !== "unknown" && event.status !== "draft";
  return events.find(event => event.id === currentId && event.status !== "unknown")
    || events.findLast(event => event.official_history && isStage(event))
    || events.findLast(event => !event.observed && state.statuses[event.status]?.closed)
    || events.findLast(event => !event.observed && isStage(event))
    || events.findLast(isStage)
    || events.findLast(event => event.status === "draft");
}

function observationDay(event) {
  return !event.event_date && event.status && event.status !== "unknown" ? localDay(event.observed_at) : "";
}

function workAttemptTimeline(row, points) {
  const byDay = new Map();
  const addPoint = (day, point) => {
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(point);
  };
  for (const point of points) {
    const checked = observationDay(point);
    const day = chartDay(point.event_date || checked);
    if (Number.isFinite(day)) addPoint(day, { ...point, observed: Boolean(checked) });
  }
  const submitted = chartDay(row.submitted_on);
  if (Number.isFinite(submitted)) {
    const submissionDay = byDay.get(submitted) || [];
    if (!submissionDay.some(event => event.status === "submitted" && !event.observed)) {
      addPoint(submitted, { label: "投稿日期", status: "submitted", synthetic: true });
    }
  }
  const current = { id: row.current_event_id, status: row.status, label: row.status_label || state.statuses[row.status].label };
  const dated = chartDay(row.status_on);
  const isObservation = !Number.isFinite(dated);
  const currentDay = isObservation ? chartDay(localDay(row.status_observed)) : dated;
  if (Number.isFinite(currentDay) && current.status !== "unknown" &&
      !byDay.get(currentDay)?.some(event => event.id === current.id)) {
    addPoint(currentDay, { ...current, observed: isObservation });
  }

  const nodes = [...byDay].sort(([a], [b]) => a - b).map(([day, events]) => ({
    day, events, phase: workPhaseForDay(events, current.id),
  }));
  const currentKey = workPhaseKey(current.status);
  const stages = [];
  for (const node of nodes) {
    if (!node.phase) continue;
    const previous = stages.at(-1);
    const { status, id, observed, source, official_history: officialHistory } = node.phase;
    const key = workPhaseKey(status);
    const prior = previous?.status;
    const afterCurrent = current.status !== "unknown" && node.day > currentDay && key !== currentKey;
    const lateReceipt = previous && id !== current.id && !officialHistory &&
      ((status === "submitted" && !["draft", "submitted"].includes(prior)) ||
       (status === "draft" && prior !== "draft"));
    const unconfirmedDraftReceipt = current.status === "draft" && !row.submitted_on &&
      status === "submitted" && source === "mail" && !officialHistory;
    if (afterCurrent || lateReceipt || unconfirmedDraftReceipt) {
      node.phase = undefined;
      continue;
    }
    if (previous?.key === key) previous.lastDay = node.day;
    else stages.push({ day: node.day, lastDay: node.day, status, key, observed, id });
  }

  const latest = stages.at(-1);
  const ongoing = isActive(row) && row.status !== "unknown" && latest?.key === currentKey ? latest : null;
  return { nodes, stages, ongoing };
}

function workPhaseIntervals({ nodes, stages, ongoing }, today) {
  const intervals = [];
  for (const [i, stage] of stages.entries()) {
    const next = stages[i + 1];
    const publication = stage.status === "accepted" && next?.status === "published";
    const closed = state.statuses[stage.status].closed && !publication;
    const datedTransition = next && !next.observed && next.status !== "draft" && !closed;
    if (!closed) {
      const end = stage === ongoing ? today : datedTransition ? next.day : stage.lastDay;
      if (end > stage.day) intervals.push({ from: stage.day, to: end, stage });
    }
    if (closed) {
      const followup = next?.day ?? nodes.at(-1).day;
      if (followup > stage.day) intervals.push({ from: stage.day, to: followup, stage, followup: true });
    } else if (next && !datedTransition && next.day > stage.lastDay) {
      intervals.push({ from: stage.lastDay, to: next.day, stage, next });
    }
  }
  return intervals;
}

function chartSegment(scale, from, to) {
  const start = Math.max(scale.start, from);
  const end = Math.min(scale.end, to);
  if (end <= start) return null;
  const left = Math.round(scale.x(start));
  const width = Math.round(scale.x(end)) - left;
  return width > 0 ? { width, style: `left:${left}px;width:${width}px` } : null;
}

function workAttemptMarks(row, track, scale) {
  const { nodes, stages, ongoing } = track;
  const bands = workPhaseIntervals(track, scale.today).map(({ from, to, stage, next, followup }) => {
    const segment = chartSegment(scale, from, to);
    if (!segment) return "";
    const { width, style } = segment;
    if (followup) {
      const label = `${chartDate(from)} 至 ${chartDate(to)} · 结案后记录`;
      return `<button type="button" class="chart-gap chart-followup" style="${style}" data-action="work-chart-followup"
        data-id="${row.id}" data-value="${chartDate(from)}" data-end="${chartDate(to)}"
        aria-label="${escape(label)}" title="${escape(label)}"></button>`;
    }
    if (next) {
      const label = `${chartDate(from)} 至 ${chartDate(to)} · ${state.statuses[stage.status].label} → ${state.statuses[next.status].label} · 阶段切换日期待核对`;
      return `<button type="button" class="chart-gap" style="${style}" data-action="work-chart-interval"
        data-id="${row.id}" data-value="${chartDate(from)}" data-end="${chartDate(to)}"
        aria-label="${escape(label)}" title="${escape(label)}">${width >= 124 ? "切换日期待核对" : ""}</button>`;
    }
    const label = stage.key === "review" ? "审稿中" : state.statuses[stage.status].label;
    return `<span class="chart-stage chart-category-${workChartCategory(stage.status)}${stage.observed ? " chart-stage-observed" : ""}"
      aria-hidden="true" style="${style}">${width >= 80 ? escape(label) : ""}</span>`;
  }).join("");
  const continuation = ongoing && ongoing.day <= scale.today ? `<i class="chart-running chart-category-${workChartCategory(ongoing.status)}"
    aria-hidden="true" style="left:${scale.x(scale.today)}px"></i>` : "";
  const visible = nodes.filter(node => node.day >= scale.start && node.day <= scale.end);
  const clusters = [];
  for (const node of visible) {
    const cluster = clusters.at(-1);
    if (cluster && scale.x(node.day) - scale.x(cluster[0].day) < 23) cluster.push(node);
    else clusters.push([node]);
  }
  const marks = clusters.map(cluster => {
    const from = chartDate(cluster[0].day);
    const to = chartDate(cluster.at(-1).day);
    const anchor = cluster.find(node => node.phase?.id === row.current_event_id)
      || cluster.findLast(node => node.phase) || cluster.at(-1);
    const events = cluster.flatMap(node => node.events);
    const observed = anchor.phase?.observed;
    const labels = [...new Set(events.map(event => event.observed ? `核验 · ${event.label}` : event.label))].join("、");
    const bundled = events.length > 1;
    const dateLabel = from === to ? from : `${from} 至 ${to}`;
    const markLabel = `${dateLabel} · ${bundled ? events.length + " 条记录 · " : ""}${labels}`;
    return `<button type="button" class="chart-node chart-category-${workChartCategory(anchor.phase?.status)}${anchor.phase ? "" : " chart-note"}${bundled ? " chart-bundle" : ""}${observed ? " chart-observed-node" : ""}"
      style="left:${scale.x(anchor.day)}px" data-action="work-chart-event" data-id="${row.id}" data-value="${from}" data-end="${to}"
      aria-label="${escape(`${row.journal || "期刊待补充"} · ${markLabel}`)}"
      title="${escape(markLabel)}">${bundled ? `<span aria-hidden="true">${events.length}</span>` : ""}</button>`;
  }).join("");
  const due = isActive(row) && chartDay(row.deadline);
  const deadline = due && due >= scale.start && due <= scale.end ? `<button type="button" class="chart-deadline"
    style="left:${scale.x(due)}px" data-action="work-chart-deadline" data-id="${row.id}"
    title="截止日期 ${escape(row.deadline)}" aria-label="截止日期 ${escape(row.deadline)}"></button>` : "";
  const past = !bands && !continuation && !visible.some(node => node.phase) && stages.findLast(stage => stage.day < scale.start);
  const previousStatus = past ? `<button type="button" class="chart-history-marker" data-action="work-chart-event"
    data-id="${row.id}" data-value="${chartDate(past.day)}"
    title="${chartDate(past.day)}${past.observed ? " · 核验日期" : ""}">区间前 · ${chartDate(past.day).slice(5)} ${escape(state.statuses[past.status].label)}</button>` : "";
  return bands + continuation + marks + deadline + previousStatus || '<span class="chart-no-events">区间内暂无已定日节点</span>';
}

function workPriorPreview(past, tracks, scale) {
  const lanes = past.map(row => {
    const track = tracks.get(row.id);
    const intervals = workPhaseIntervals(track, scale.today).map(({ from, to, next, followup }) => {
      const segment = chartSegment(scale, from, to);
      return segment ? `<i class="chart-preview-span${next || followup ? " chart-preview-range" : ""}" style="${segment.style}"></i>` : "";
    }).join("");
    const points = track.nodes.filter(node => node.day >= scale.start && node.day <= scale.end)
      .map(node => `<i class="chart-preview-point" style="left:${Math.round(scale.x(node.day))}px"></i>`).join("");
    return intervals || points ? `<div>${intervals}${points}</div>` : "";
  }).join("");
  return lanes ? `<div class="chart-preview-lanes" aria-hidden="true">${lanes}</div>` : "";
}

function workHistoryExpanded(group) {
  return workExpansion.get(group.key) ?? workFilter.history;
}

function workChartLane(row, group, track, scale, preview = "", workMail = []) {
  const mainAttempt = row.id === group.lead.id;
  const journal = row.journal || "期刊待补充";
  const impact = impactFactor(row.journal);
  const status = state.statuses[row.status];
  const hasHistory = mainAttempt && group.attempts.length > 1;
  const prior = Boolean(row.later_publication);
  const byDate = new Map();
  for (const event of workMail) {
    const day = chartDay(event.event_date);
    if (day < scale.start || day > scale.end) continue;
    if (!byDate.has(day)) byDate.set(day, new Set());
    byDate.get(day).add(event.label);
  }
  const mailMarks = [...byDate].map(([day, labels]) => {
    const title = `${chartDate(day)} · 稿件来信 · ${[...labels].join("、")}`;
    return `<button type="button" class="chart-work-mail" style="left:${scale.x(day)}px"
      data-action="work-chart-mail" data-value="${escape(group.key)}" data-date="${chartDate(day)}"
      title="${escape(title)}" aria-label="${escape(title)}">${icon("mail")}</button>`;
  }).join("");
  return `<div class="work-chart-row${mainAttempt ? "" : " work-chart-history-row"}" data-work-record="${row.id}">
    <div class="work-chart-label">
      ${hasHistory ? `<button class="work-chart-expand" type="button" id="work-expand-${group.key}" data-action="work-history"
        data-value="${group.key}" aria-expanded="${workHistoryExpanded(group)}" aria-controls="work-history-${group.key}"
        aria-label="历次投稿（${group.attempts.length} 次）" title="历次投稿（${group.attempts.length} 次）">
        <i aria-hidden="true"></i><span aria-hidden="true">${group.attempts.length}</span></button>` : ""}
      <div class="work-chart-identity">
        ${mainAttempt ? `<button type="button" class="text-button work-chart-title" id="work-title-${group.key}" data-action="work-timeline"
          data-value="${group.key}" title="${escape(group.latest.title)}" lang="en">${escape(group.latest.title)}</button>` : ""}
        <div class="work-chart-meta">
          <button type="button" class="text-button work-chart-journal" data-action="record" data-id="${row.id}"
            title="${escape(journal)}">${escape(journal)}</button>
          ${row.manuscript_no ? `<span class="work-chart-number mono" title="稿号 ${escape(row.manuscript_no)}">${escape(row.manuscript_no)}</span>` : ""}
          ${!row.submitted_on && status.closed ? '<span class="work-chart-undated">投稿日待核对</span>' : ""}
        </div>
      </div>
      <span class="work-chart-status chart-category-${prior ? "neutral" : workChartCategory(row.status)}"
        title="${escape(prior ? "前次投稿 · 同稿已发表" : statusText(row.status))}">
        <span>${prior ? "前次投稿" : escape(status.label)}</span><small lang="en">${prior ? "Published Elsewhere" : escape(status.label_en)}</small>
      </span>
      <span class="work-chart-impact mono" title="${impact < 0 ? "影响因子待核实" : `影响因子 ${impact}`}">${impact < 0 ? "—" : impact}</span>
    </div>
    <div class="work-chart-lane">${workAttemptMarks(row, track, scale)}${preview}${mailMarks}</div>
  </div>`;
}

function workPlotWidth(scroll) {
  return Math.max(40, scroll.clientWidth - scroll.querySelector(".work-chart-head-label").offsetWidth);
}

function workChartPosition() {
  if (!activeWorkChart?.scroll.isConnected) return null;
  const { scroll, scale } = activeWorkChart;
  const top = scroll.scrollTop + scroll.querySelector(".work-chart-axis").offsetHeight;
  const first = [...scroll.querySelectorAll("[data-work-record]")].find(row => row.offsetTop + row.offsetHeight > top);
  return {
    day: scale.dayAt(scroll.scrollLeft + scale.viewport / 2),
    y: scroll.scrollTop, row: first?.dataset.workRecord, offset: first ? top - first.offsetTop : 0,
  };
}

function renderWorkChart(groups, scroll, anchor, resetRows) {
  const points = new Map();
  const workMail = new Map();
  for (const point of state.timeline_points || []) {
    const list = point.work_key ? workMail : points;
    const key = point.work_key || point.submission_id;
    if (!list.has(key)) list.set(key, []);
    list.get(key).push(point);
  }
  const attempts = groups.flatMap(group => group.attempts);
  const tracks = new Map(attempts.map(row => [row.id, workAttemptTimeline(row, points.get(row.id) || [])]));
  const mailDays = groups.flatMap(group => (workMail.get(group.key) || []).map(event => chartDay(event.event_date))).filter(Number.isFinite);
  const scale = workChartScale(attempts, tracks, workPlotWidth(scroll), mailDays);
  const { months, days, todayX } = workChartCalendar(scale);
  const monthBands = months.map(month => `<span class="chart-month${month.stripe ? " chart-striped" : ""}"
    style="left:${month.left}px;width:${month.width}px"></span>`).join("");
  const gridlines = days.map(day => `<i class="chart-gridline" style="left:${day.left}px"></i>`).join("")
    + `<i class="chart-gridline chart-today-line" style="left:${todayX}px"></i>`;
  document.querySelector("#work-chart-sheet").style.setProperty("--work-plot-width", scale.width + "px");
  document.querySelector("#work-chart-grid").innerHTML = monthBands + gridlines;
  document.querySelector("#work-chart-dates").innerHTML = monthBands + gridlines
    + months.filter(month => month.label).map(month => `<span class="chart-month-label"
      style="left:${month.left}px">${escape(month.label)}</span>`).join("")
    + days.filter(day => day.label).map(day => `<time class="chart-tick" datetime="${day.date}"
      style="left:${day.left}px">${day.label}</time>`).join("")
    + `<time class="chart-today-label" datetime="${state.today}" style="left:${todayX}px">今天</time>`;
  document.querySelector("#work-chart-lanes").innerHTML = groups.map(group => {
    const past = group.attempts.filter(row => row.id !== group.lead.id).sort((a, b) =>
      (a.submitted_on || a.status_on || "9999").localeCompare(b.submitted_on || b.status_on || "9999") || a.id - b.id);
    const expanded = workHistoryExpanded(group);
    return `<div class="work-chart-group" role="group" aria-labelledby="work-title-${group.key}">
      ${workChartLane(group.lead, group, tracks.get(group.lead.id), scale,
        expanded ? "" : workPriorPreview(past, tracks, scale), workMail.get(group.key))}
      ${past.length ? `<div id="work-history-${group.key}"${expanded ? "" : " hidden"}>
        ${expanded ? past.map(row => workChartLane(row, group, tracks.get(row.id), scale)).join("") : ""}</div>` : ""}
    </div>`;
  }).join("") || '<div class="empty work-chart-empty">当前筛选下没有稿件。</div>';
  document.querySelector("#work-chart-count").textContent =
    `显示 ${groups.length} 篇 · ${groups.reduce((count, group) => count + group.attempts.length, 0)} 次投稿`;
  activeWorkChart = { scroll, scale };
  const retained = anchor?.row && scroll.querySelector(`[data-work-record="${anchor.row}"]`);
  const axisHeight = scroll.querySelector(".work-chart-axis").offsetHeight;
  scroll.scrollTop = resetRows ? 0 : retained
    ? retained.offsetTop - axisHeight + Math.min(anchor.offset, retained.offsetHeight - 1) : anchor?.y || 0;
  if (Number.isFinite(anchor?.day)) scroll.scrollLeft = scale.x(anchor.day) - scale.viewport / 2;
  else locateWorkToday();
  updateWorkZoomControls();
}

function locateWorkToday() {
  if (!activeWorkChart?.scroll.isConnected) return;
  const { scroll, scale } = activeWorkChart;
  scroll.scrollLeft = scale.x(scale.today) - scale.viewport * .72;
}

function setWorkFullscreen(active) {
  if (workFullscreen === active) return;
  const anchor = workChartPosition();
  workFullscreen = active;
  document.body.classList.toggle("work-fullscreen", active);
  const control = main.querySelector('[data-action="work-fullscreen"]');
  if (control) {
    control.textContent = active ? "退出全屏" : "全屏展示";
    control.setAttribute("aria-pressed", String(active));
    renderWorks({ anchor });
  }
}

async function leaveWorkFullscreen() {
  const exitNative = workNativeFullscreen && document.fullscreenElement === document.documentElement;
  workNativeFullscreen = false;
  setWorkFullscreen(false);
  if (exitNative) await document.exitFullscreen().catch(() => {});
}

async function toggleWorkFullscreen() {
  if (workFullscreen) return leaveWorkFullscreen();
  setWorkFullscreen(true);
  if (document.fullscreenEnabled && !document.fullscreenElement) {
    try {
      await document.documentElement.requestFullscreen();
      workNativeFullscreen = true;
      if (!workFullscreen) await leaveWorkFullscreen();
    } catch {
      // The chart can still fill the browser viewport.
    }
  }
}

function updateWorkZoomControls() {
  const slider = document.querySelector("#work-zoom");
  const percent = Math.round(workZoomLevels[workFilter.zoom] * 100) + "%";
  slider.value = workFilter.zoom;
  slider.setAttribute("aria-valuetext", percent);
  document.querySelector("#work-zoom-value").value = percent;
  document.querySelector('[data-action="work-zoom-step"][data-value="-1"]').disabled = workFilter.zoom === 0;
  document.querySelector('[data-action="work-zoom-step"][data-value="1"]').disabled = workFilter.zoom === workZoomLevels.length - 1;
}

function setWorkZoom(zoom) {
  const next = Math.max(0, Math.min(workZoomLevels.length - 1, zoom));
  if (next !== workFilter.zoom) {
    workFilter.zoom = next;
    renderWorks();
  }
}

function renderWorks({ anchor = workChartPosition(), resetRows = false } = {}) {
  const groups = filteredWorks();
  const scroll = document.querySelector("#work-chart-scroll");
  if (scroll) {
    renderWorkChart(groups, scroll, anchor, resetRows);
    return;
  }
  const container = document.querySelector("#work-results");
  const pageSize = 12;
  workFilter.page = Math.min(workFilter.page, Math.max(1, Math.ceil(groups.length / pageSize)));
  const page = groups.slice((workFilter.page - 1) * pageSize, workFilter.page * pageSize);
  container.innerHTML = `
    ${page.length ? `<ul class="work-list">${page.map(group => {
      const impact = impactFactor(group.lead.journal);
      const journals = [group.lead, ...group.attempts].map(row => row.journal || state.platforms[row.platform].name);
      return `
      <li class="work-item">
        <span class="mail-glyph tone-indigo">${icon("document")}</span>
        <div><button class="text-button work-title" data-action="work-timeline" data-value="${group.key}">${escape(group.latest.title)}</button>
          <p class="fine">${escape([...new Set(journals)].join(" · "))}</p>
        </div>
        <span class="work-count"><strong>IF ${impact >= 0 ? impact : "—"}</strong>
          ${group.attempts.length} 次投稿</span>
      </li>`;
    }).join("")}</ul>` : '<div class="empty">当前筛选下没有稿件。</div>'}
    ${pager(groups.length, workFilter.page, pageSize, "work-page", "篇")}`;
}

function rosterAuthorLabel(author) { return author.name || author.original; }

function rosterAuthorMarks(author) {
  return `${author.co_first ? "†" : ""}${author.corresponding ? "*" : ""}`;
}

function journalAuthorOptions() {
  const authors = new Map();
  for (const row of state.submissions) {
    for (const author of row.author_roster?.authors || []) {
      if (!authors.has(author.id)) authors.set(author.id, new Set());
      authors.get(author.id).add(rosterAuthorLabel(author));
    }
  }
  return [...authors].map(([id, names]) => [id, [...names].join(" / ")])
    .sort((a, b) => a[1].localeCompare(b[1], "zh-CN") || a[0].localeCompare(b[0]));
}

function matchesJournalAuthor(row) {
  return !journalFilter.author || row.author_roster?.authors.some(author => author.id === journalFilter.author);
}

function selectJournalAuthor(author) {
  journalFilter.author = author;
  journalFilter.page = 1;
  document.querySelector("#journal-author").value = author;
  if (author) {
    journalFilter.query = "";
    journalFilter.activity = "";
    document.querySelector("#journal-search").value = "";
    document.querySelector("#journal-activity").value = "";
  }
  renderJournals();
}

function journalRosterItem(row) {
  const roster = row.author_roster;
  const authors = roster?.authors || [];
  const names = authors.map(author => {
    const label = rosterAuthorLabel(author);
    const marks = rosterAuthorMarks(author);
    const role = [author.co_first && "共一", author.corresponding && "通讯"].filter(Boolean).join("、");
    return `<button type="button" class="journal-author-name" data-action="journal-author" data-value="${escape(author.id)}"
      aria-pressed="${journalFilter.author === author.id}" title="${escape([author.original, role].filter(Boolean).join(" · "))}">
      ${escape(label)}${marks ? `<sup>${escape(marks)}</sup>` : ""}</button>`;
  }).join("");
  const hints = [roster && (!roster.complete || !roster.roles_verified) && "署名细节待核",
    authors.some(author => !author.name) && "部分中文名待核"].filter(Boolean);
  const label = journalFilter.author ? row.title : row.manuscript_no || row.title;
  return `<div class="journal-roster-item">
    <div class="journal-roster-record">${button(label, "record", { id: row.id, style: "journal-roster-title" })}
      <span class="fine">${escape(state.statuses[row.status].label)}</span></div>
    ${names ? `<div class="journal-author-list">${names}${hints.length ? `<span class="fine">${hints.join(" · ")}</span>` : ""}</div>` : '<span class="fine">作者名单待核实</span>'}
  </div>`;
}

function journalRoster({ attempts, active }) {
  const isRejected = row => row.status === "rejected" || (row.status === "transferred" && row.rejected_on != null);
  const effectiveDate = row => row.rejected_on || row.status_on || row.corroborated_on || row.submitted_on || (row.status_observed || "").slice(0, 10);
  const byRecency = (a, b) => effectiveDate(b).localeCompare(effectiveDate(a)) || b.id - a.id;
  const rejected = attempts.filter(isRejected).sort(byRecency);
  const other = attempts.filter(row => !active.includes(row) && !isRejected(row)).sort(byRecency);
  const lead = active.length ? active : [rejected[0] || other[0]].filter(Boolean);
  const history = rejected.filter(row => !lead.includes(row));
  const details = (label, rows) => rows.length ? `<details class="journal-roster-history"${journalFilter.author ? " open" : ""}>
    <summary>${label}（${rows.length}）</summary>${rows.map(journalRosterItem).join("")}</details>` : "";
  return lead.map(journalRosterItem).join("") + details("拒稿作者名单", history)
    + (journalFilter.author ? details("其他关联投稿", other.filter(row => !lead.includes(row))) : "");
}

function journalTimelineRows(item) {
  const timeline = item?.timeline;
  if (!timeline || timeline.published === false) return [];
  return [
    ["首次决定", timeline.first_decision],
    ["外审后决定", timeline.decision_after_review],
    ["接收", timeline.acceptance],
    ["见刊", timeline.publication],
  ].filter(([, value]) => value != null);
}

function journalTimeline(item, activeCount) {
  const timeline = item?.timeline;
  if (!timeline) return `<span class="fine">${activeCount ? "待核实" : "—"}</span>`;
  if (timeline.published === false) return `<span class="fine" title="${escape(timeline.note || "")}">官方未公布</span>`;
  const rows = journalTimelineRows(item);
  if (!rows.length) return '<span class="fine">官方未公布</span>';
  return `<ul class="journal-timeline">${rows.map(([label, value]) =>
    `<li><span>${label}</span><b>${value} 天</b></li>`).join("")}</ul>`;
}

function journalsView() {
  const data = state.journal_metrics;
  const known = journalRows();
  const measured = known.filter(entry => entry.impact >= 0).length;
  const timed = known.filter(entry => entry.item?.timeline?.published).length;
  const active = known.filter(entry => entry.active.length).length;
  return `
    ${heading("期刊指标", `${measured} / ${known.length} 本已记录指标 · ${timed} 本已核投稿时效 · ${active} 本有在投${known.length && state.submissions.some(row => !row.journal) ? " · 有投稿的期刊待确认" : ""}`)}
    <section class="panel table-panel" aria-label="期刊指标列表">
      <div class="panel-title"><div>
        <h2>影响因子、分区与投稿时效</h2>
        ${data?.jcr_year ? `<p class="fine">${data.jcr_year} 年 JIF（${data.jcr_release} 年发布） · JCR 学科分区 · 中科院 ${data.cas_year} 升级版 · 中信所 ${data.istic_year || 2025} 分区（自科版） · 最右栏为投稿时效</p>` : ""}
      </div></div>
      <div class="table-filters">
        <label class="search">${icon("search")}<input id="journal-search" type="search" aria-label="搜索期刊指标"
          placeholder="搜索期刊、ISSN、分区或学科" value="${escape(journalFilter.query)}"></label>
        <select id="journal-author" aria-label="按作者筛选投稿">${selectOptions(
          journalAuthorOptions(), journalFilter.author, "全部作者"
        )}</select>
        <select id="journal-activity" aria-label="筛选在投期刊">${selectOptions(
          [["active", "仅有在投"]], journalFilter.activity, "全部期刊"
        )}</select>
        <select id="journal-sort" aria-label="期刊指标排序">${selectOptions([
          ["jif-desc", "IF 从高到低"], ["jif-asc", "IF 从低到高"], ["title", "期刊名称"],
        ], journalFilter.sort)}</select>
      </div>
      <div class="journal-roster-legend fine"><span>† 共一　* 通讯</span><span id="journal-author-results" role="status"></span></div>
      <div id="journal-results"></div>
    </section>`;
}

function journalRows(includeUnassigned = false) {
  const entries = new Map();
  for (const attempt of state.submissions) {
    if (!attempt.journal && !includeUnassigned) continue;
    const key = journalKey(attempt.journal);
    if (!entries.has(key)) entries.set(key, {
      key, title: attempt.journal || "期刊待确认", item: journalData(attempt.journal),
      impact: impactFactor(attempt.journal), attempts: [], active: [], unconfirmed: 0,
    });
    const entry = entries.get(key);
    entry.attempts.push(attempt);
    if (!isActive(attempt)) continue;
    if (attempt.status === "unknown") entry.unconfirmed++;
    else entry.active.push(attempt);
  }
  return [...entries.values()];
}

function renderJournals() {
  const data = state.journal_metrics || {};
  const rows = journalRows(Boolean(journalFilter.author))
    .map(entry => journalFilter.author ? { ...entry,
      attempts: entry.attempts.filter(matchesJournalAuthor),
      active: entry.active.filter(matchesJournalAuthor),
      unconfirmed: entry.attempts.filter(row => row.status === "unknown" && isActive(row) && matchesJournalAuthor(row)).length,
    } : entry)
    .filter(entry => entry.attempts.length)
    .filter(entry => !journalFilter.activity || entry.active.length)
    .filter(({ title, item }) => mayMatch([
      title, item?.issn, item?.eissn, item?.cas?.major,
      item?.cas?.division ? `${item.cas.division}区` : "",
      item?.istic?.note || "",
      ...isticQuartiles(item),
      ...(item?.istic?.categories?.flatMap(category => [category.category, category.quartile]) || []),
      ...(item?.jcr_categories?.flatMap(category => [category.category, category.quartile]) || []),
    ], journalFilter.query))
    .sort((a, b) => {
      const byTitle = () => a.title.localeCompare(b.title, "en");
      if (journalFilter.sort === "title") return byTitle();
      if (a.impact < 0 || b.impact < 0) return b.impact - a.impact || byTitle();
      const delta = journalFilter.sort === "jif-asc" ? a.impact - b.impact : b.impact - a.impact;
      return delta || byTitle();
    });
  const pageSize = 14;
  journalFilter.page = Math.min(journalFilter.page, Math.max(1, Math.ceil(rows.length / pageSize)));
  const page = rows.slice((journalFilter.page - 1) * pageSize, journalFilter.page * pageSize);
  const byImpact = journalFilter.sort !== "title";
  const ascending = journalFilter.sort === "jif-asc";
  const impactSortAction = byImpact && !ascending ? "IF 从低到高" : "IF 从高到低";
  const matched = rows.flatMap(row => row.attempts);
  document.querySelector("#journal-author-results").textContent = journalFilter.author
    ? `${new Set(matched.map(row => row.work_key)).size} 篇关联稿件 · ${matched.length} 次投稿` : "";
  document.querySelector("#journal-results").innerHTML = `
    ${page.length ? `<div class="table-scroll"><table class="journal-table">
      <colgroup><col style="width:19%"><col style="width:9%"><col style="width:7%"><col style="width:6%"><col style="width:13%"><col style="width:8%"><col style="width:24%"><col style="width:14%"></colgroup>
      <thead><tr><th scope="col"${journalFilter.sort === "title" ? ' aria-sort="ascending"' : ""}>期刊</th>
      <th scope="col">在投</th><th scope="col"${byImpact ? ` aria-sort="${ascending ? "ascending" : "descending"}"` : ""}>
        <button type="button" class="button journal-sort-heading" data-action="sort-journal-impact"
          aria-label="JIF ${escape(data.jcr_year)}，切换为${impactSortAction}" title="切换为${impactSortAction}">
          JIF ${escape(data.jcr_year)}${byImpact ? `<span aria-hidden="true"> ${ascending ? "↑" : "↓"}</span>` : ""}</button></th>
      <th scope="col">JCR 分区</th><th scope="col">中科院大类</th><th scope="col">中信所分区</th><th scope="col">作者名单</th>
      <th scope="col">期刊指标<span class="fine"> 中位天数</span></th></tr></thead>
      <tbody>${page.map(entry => {
        const { key, title, item, impact, active, unconfirmed } = entry;
        return `<tr>
        <td>${impact >= 0 || item?.note ? button(title, "journal-detail", { value: key, style: "indicator-link journal-name" }) : escape(title)}
          ${item?.issn ? `<span class="secondary-line mono">${escape(item.issn)}</span>` : ""}</td>
        <td class="journal-active-cell">${active.length ? `<div class="journal-active-stack">
            ${button(`在投 ${active.length}`, "journal-active", { value: key, style: "portal-submission-tag tone-indigo" })}
            ${[...new Set(active.map(row => (row.submitted_on || "").slice(0, 10)).filter(Boolean))]
              .map(date => `<span class="portal-submission-tag tone-indigo journal-active-date" title="投稿时间">${escape(date)}</span>`).join("")}
          </div>`
          : unconfirmed ? '<span class="portal-submission-tag tone-neutral">状态待核对</span>' : '<span class="fine" title="无在投">—</span>'}</td>
        <td class="mono"><strong>${escape(impact < 0 ? (item?.note ? "未查到" : "待核实") : item.jif)}</strong></td>
        <td>${escape(item?.jcr_quartiles?.join(" / ") || (item?.note ? "未查到" : "待核实"))}</td>
        <td>${escape(item?.cas?.division ? `${item.cas.major} ${item.cas.division} 区${item.cas.top ? " · Top" : ""}` : (item?.note ? "未查到" : "待核实"))}</td>
        <td title="${escape(isticDetailText(item))}">${escape(isticSummary(item))}</td>
        <td class="journal-roster-cell">${journalRoster(entry)}</td>
        <td class="journal-timeline-cell">${journalTimeline(item, active.length)}</td>
      </tr>`; }).join("")}</tbody></table></div>` : '<div class="empty">当前筛选下没有期刊。</div>'}
    ${pager(rows.length, journalFilter.page, pageSize, "journal-page", "本")}`;
}

function settings() {
  const online = state.online;
  return `
    ${heading("设置与备份", "本机邮件来源、检查频率和台账备份。")}
    <div class="settings-grid">
      ${state.github_view ? `<section class="panel settings-card">
        <h2>GitHub 公开版</h2>
        <p>其他设备可以直接查看已同步的投稿状态、稿件时间线和邮件摘要。</p>
        <div class="button-row">
          ${link("打开 GitHub 公开版", state.github_view.url, { glyph: "link" })}
        </div>
      </section>` : ""}
      ${online ? `<section class="panel settings-card">
        <h2>在线同步</h2>
        <p>最近同步 ${escape(localMoment(online.synced_at))}（香港时间）</p>
        <p class="fine">${online.connected ? "Windows 已连接，可以保存修改和检查邮件。"
          : "可以查看最近同步的内容。Windows 连接后可继续保存修改和检查邮件。"}</p>
      </section>` : ""}
      <section class="panel settings-card">
        <h2>本地邮件来源</h2>
        <code>${escape(state.scan?.root || "D:\\MailMasterData")}</code>
        <p>台账只读检查 MailMaster 已同步的邮件。与投稿相关的日期、主题和建议记录保存在本机。</p>
        <p class="fine">${state.schedule ? escape(state.schedule.label) : "可使用网页上的即时检查。"}
          ${state.scan?.checked_at ? ` · 上次检查 ${escape(localMoment(state.scan.checked_at))}` : ""}</p>
        ${button("立即检查", "scan", { glyph: "sync", disabled: scanInProgress })}
      </section>
      <section class="panel settings-card">
        <h2>导出和备份</h2>
        <p>${online ? "CSV 可在 Excel 中查看。SQLite 备份和署名原件可在本机版下载。"
          : "CSV 可在 Excel 中查看。SQLite 备份包含投稿、时间线、邮件核对记录和 ORCID 作品。"}</p>
        <div class="button-row">
          ${link("导出 CSV", "/api/export.csv", { local: true, glyph: "download" })}
          ${online ? "" : link("下载数据库备份", "/api/backup.sqlite3", { local: true, glyph: "download" })}
        </div>
      </section>
    </div>`;
}

function render() {
  if (!state) return;
  renderRuntimeStatus();
  const focus = document.activeElement;
  const searchId = ["submission-search", "mail-search", "work-search", "journal-search"].includes(focus?.id) ? focus.id : "";
  renderRail();
  const selected = view();
  const workPosition = workChartPosition();
  workChartResize.disconnect();
  main.classList.toggle("work-chart-page", selected === "works" && workFilter.view === "chart");
  main.innerHTML = { overview, works: worksView, journals: journalsView, mail: mailView, platforms, settings }[selected]();
  if (selected === "overview") renderTable();
  if (selected === "mail") renderMail();
  if (selected === "works") {
    renderWorks({ anchor: workPosition });
    const scroll = main.querySelector("#work-chart-scroll");
    if (scroll) workChartResize.observe(scroll);
  }
  if (selected === "journals") renderJournals();
  if (searchId) document.getElementById(searchId)?.focus();
}

function dialogHead(label, identifier, target) {
  return `<header class="dialog-head"><h2 id="${identifier}">${label}</h2>
    <button type="button" class="button icon-button" data-action="close-${target}" aria-label="关闭">${icon("close")}</button></header>`;
}

function showModal(label, content, wide = false) {
  modal.classList.toggle("wide", wide);
  modal.innerHTML = dialogHead(label, "modal-heading", "modal") + `<div class="dialog-body">${content}</div>`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}

function fact(label, value) {
  return `<div><dt>${label}</dt><dd>${escape(value || "—")}</dd></div>`;
}

function timelineSection(item) {
  const timeline = item.timeline;
  if (!timeline) return "";
  if (timeline.published === false) {
    return `<section class="detail-section"><h3>投稿时效</h3>
      <p class="fine">${escape(timeline.note || "出版商未公开决策时效")}</p></section>`;
  }
  const rows = journalTimelineRows(item);
  const links = [timeline.source ? link("期刊时效页面", timeline.source, { glyph: "link", style: "small" }) : ""].join("");
  return `<section class="detail-section"><h3>投稿时效（${escape(String(timeline.year || ""))} 年中位天数）</h3>
    <dl class="facts">${rows.map(([label, value]) => fact(label, `${value} 天`)).join("")}</dl>
    <p class="fine">${escape(timeline.publisher || "")} 官网公布值，仅保留与投稿时间线相关的指标。</p>
    ${links ? `<div class="button-row">${links}</div>` : ""}
  </section>`;
}

function showJournal(key) {
  const data = state.journal_metrics;
  const item = data?.journals?.[key];
  if (!item) return;
  const title = `<h3 class="detail-title">${escape(item.title)}</h3>
    <p class="detail-journal">${escape([item.issn && "ISSN " + item.issn, item.eissn && "eISSN " + item.eissn, item.edition].filter(Boolean).join(" · "))}</p>`;
  if (!item.jif) {
    if (item.note) showModal("期刊指标", `${title}
      <section class="detail-section"><h3>核查记录</h3><p>${escape(item.note)}</p></section>
      <div class="button-row">
        ${link("期刊官网", item.journal_url, { glyph: "link", style: "small" })}
        ${link("JCR 公开报告", item.sources?.jcr || data.sources.jcr_report, { glyph: "link", style: "small" })}
      </div>`);
    return;
  }
  const report = item.sources?.jif || data.sources.jcr_report + (item.jcr_page ? "#page=" + item.jcr_page : "");
  const major = item.cas;
  const jcrRows = (item.jcr_categories || []).map(category => `<li>
    <span>${escape(category.category)}</span>
    <span class="mono">${escape([category.quartile, category.rank].filter(Boolean).join(" · "))}</span></li>`).join("");
  const casRows = (major?.minor || []).map(category => `<li>
    <span>${escape(category.category)}</span>
    <span>${escape(category.division ? `${category.division} 区${category.rank ? " · " + category.rank : ""}` : "")}</span></li>`).join("");
  const istic = item.istic;
  const isticRows = (istic?.categories || []).map(category => `<li>
    <span>${escape(category.category)}</span>
    <span class="mono">${escape(category.quartile)}</span></li>`).join("");
  const isticQuartileText = isticQuartiles(item).join(" / ");
  showModal("期刊指标", `${title}
    <section class="detail-section"><h3>JCR ${escape(data.jcr_year)}</h3>
      <dl class="facts">
        ${fact("期刊影响因子", item.jif)}
        ${fact("影响因子来源日期", item.jif_reloaded ? data.jcr_reload : `${data.jcr_release} 年 6 月发布`)}
      </dl>
      ${jcrRows ? `<ul class="indicator-categories">${jcrRows}</ul><p class="fine">学科分区和排名为 6 月版。</p>` : ""}
    </section>
    ${timelineSection(item)}
    <section class="detail-section"><h3>中科院 ${escape(data.cas_year)} 升级版</h3>
      ${major?.division ? `<p>${escape(`${major.major} ${major.division} 区${major.rank ? " · " + major.rank : ""}${major.top ? " · Top" : ""}`)}</p>`
        : '<p class="fine">大类分区待核实。</p>'}
      ${casRows ? `<ul class="indicator-categories">${casRows}</ul>` : ""}
    </section>
    <section class="detail-section"><h3>中信所 ${escape(data.istic_year || 2025)} 分区（自科版）</h3>
      ${isticQuartileText ? `<p>${escape(isticQuartileText)}</p>` : `<p class="fine">${escape(istic?.note || "2025 中信所分区表未收录")}</p>`}
      ${isticRows ? `<ul class="indicator-categories">${isticRows}</ul>` : ""}
      <p class="fine">按《${escape(data.istic_table || "2025期刊引证报告自科版数据表-中信所期刊分区表")}》学科分类列示；同一期刊不同学科分类的分区可能不同。</p>
    </section>
    <div class="button-row">
      ${link("JCR 公开报告", report, { glyph: "link", style: "small" })}
      ${link("Clarivate 更正", data.sources.jcr_reload, { glyph: "link", style: "small" })}
      ${link("JCR 学科数据", item.sources?.jcr, { glyph: "link", style: "small" })}
      ${link("中科院分区来源", item.sources?.cas || data.sources.public_export, { glyph: "link", style: "small" })}
    </div>`, true);
}

function showJournalActive(key = "") {
  const entry = journalRows(Boolean(journalFilter.author)).find(item => item.key === key);
  if (!entry) return;
  showModal("期刊在投稿件", `<h3 class="detail-title">${escape(entry.title)}</h3>
    <div class="related-list">${entry.active.filter(matchesJournalAuthor).map(row => `<div class="work-attempt">
      <button type="button" class="text-button" data-action="view-from-portal" data-id="${row.id}">${escape(row.title)}</button>
      <p class="fine">${[row.manuscript_no, statusText(row.status), row.submitted_on].filter(Boolean).map(escape).join(" · ")}</p>
    </div>`).join("")}</div>`);
}

function recordChecks(id) {
  const checks = state.submission_checks?.[id] || {};
  const stoppedAt = getRecord(id)?.portal_check_stopped_at;
  const labels = { portal: "出版社页面", mail: "本地邮件" };
  const entries = Object.entries(labels).flatMap(([key, source]) => {
    const check = checks[key];
    if (!check) return [];
    return [`<div>
      <div class="button-row"><strong>${source} · ${escape(check.label)}</strong>
        <time class="fine" datetime="${escape(check.checked_at)}">${escape(localMoment(check.checked_at).trim())}</time></div>
      ${check.note ? `<p class="fine">${escape(check.note)}</p>` : ""}
      ${link("打开核对页面", check.url, { glyph: "link", style: "small" })}
    </div>`];
  });
  const local = (state.local_submission_checks?.[id] || []).map(check => `<div>
    <div class="button-row"><strong>${escape(sources[check.source])} · ${escape(check.label)}</strong>
      <time class="fine" datetime="${escape(check.checked_at)}">${escape(localMoment(check.checked_at))}</time></div>
    <p class="fine evidence-reference">${escape(check.reference)}</p>
    ${check.note ? `<p class="fine">${escape(check.note)}</p>` : ""}
  </div>`);
  return `<section class="detail-section"><h3>核实来源</h3>
    <div class="record-checks">
      ${stoppedAt ? `<p class="fine">已停止官网核查 · ${escape(localMoment(stoppedAt).trim())}</p>`
        : checks.portal ? "" : '<p class="fine">出版社页面待核对。</p>'}
      ${entries.join("")}
      ${local.join("")}
    </div></section>`;
}

function recordPortal(row) {
  const platform = state.platforms[row.platform];
  if (row.portal_url) return link("打开投稿系统", row.portal_url, { glyph: "link" });
  if (row.author_access.entry_url) return link("打开作者入口", row.author_access.entry_url, { glyph: "link" });
  if (row.platform === "elsevier") return link("投稿系统说明", platform.help, { glyph: "link" });
  return link("打开投稿平台", platform.url, { glyph: "link" });
}

function publicationDetails(row) {
  const publication = row.later_publication || row.publication;
  if (!publication) return "";
  return `<section class="detail-section"><h3>发表记录</h3>
    <p>${escape(publication.journal)} · ${escape(publication.date)}</p>
    ${row.later_publication ? `<p class="fine">本次投稿结果为 ${escape(statusText(row.status))}。</p>` : ""}
    ${row.publication?.authorship?.note ? `<p class="fine">发表版署名 · ${escape(row.publication.authorship.note)}</p>` : ""}
    <div class="button-row detail-actions">
      ${row.later_publication ? button("查看发表档案", "record", { id: publication.id, style: "small" }) : ""}
      ${link("查看文章 DOI", publication.url, { glyph: "link", style: "small" })}
    </div></section>`;
}

function authorAccountDetails(row) {
  const access = row.author_access;
  const route = Object.values(state.platform_logins).flatMap(platform => platform.routes).find(item =>
    access.entry_url && (item.entry_url === access.entry_url || item.site === access.entry_url.replace(/\/$/, "")));
  const identity = route?.credential_check?.username || route?.login_preference?.account_identifier;
  return `<section class="detail-section"><h3>作者入口与账号</h3>
    <dl class="facts">
      ${fact("核验结果", access.label)}
      ${fact("最近核验", localMoment(access.checked_at).trim() || "待核验")}
      ${fact("账号显示名", access.account_name || "待核实")}
      ${state.online ? "" : fact("账号标识", identity || access.account_identifier || "待核实")}
      ${fact("登录凭据", state.online ? "在本机 Edge 查看" : route?.credential_check?.method === "orcid" ? "已通过 ORCID 实登"
        : route?.credential_check?.storage === "edge" ? "已用 Edge 保存的密码实登"
        : route?.credential_check ? "已保存到 Windows 凭据" : "待独立核验")}
    </dl>
    ${access.note ? `<p class="fine">${escape(access.note)}</p>` : ""}
    <div class="button-row detail-actions">
      ${link("打开作者入口", access.entry_url, { glyph: "link", style: "small" })}
      ${route ? button("登录方式", "portal-login-method", { value: route.site, style: "small" }) : ""}
      ${state.online ? "" : button("编辑账号与入口", "edit-author-access", { id: row.id, style: "small" })}
    </div></section>`;
}

async function showRecord(id) {
  const row = getRecord(id);
  if (!row) return;
  const platform = state.platforms[row.platform];
  const related = state.submissions.filter(other => row.work_key === other.work_key && row.id !== other.id);
  const provenance = row.status_on || relativeDate(row.status_relative);
  drawer.innerHTML = dialogHead("投稿详情", "drawer-heading", "drawer") + `
    <div class="dialog-body">
      <div class="button-row">${recordStatus(row)}<span class="fine">${escape(platform.name)}</span></div>
      <h2 class="detail-title" lang="en">${escape(row.title)}</h2>
      <p class="detail-journal">${escape(row.journal || "期刊待补充")}${row.manuscript_no ? ` · ${escape(row.manuscript_no)}` : ""}</p>
      ${journalSummary(row.journal)}
      <div class="button-row detail-actions">
        ${button("记录进展", "progress", { id: row.id, glyph: "add", style: "primary" })}
        ${button("编辑资料", "edit", { id: row.id, glyph: "edit" })}
        ${button("整篇稿件时间线", "work-timeline", { value: row.work_key, glyph: "clock" })}
        ${link("下载独立档案", `/api/submissions/${row.id}/archive.md`, { local: true, glyph: "download" })}
        ${recordPortal(row)}
      </div>
      <section class="detail-section"><h3>投稿信息</h3>
        <dl class="facts">
          ${fact("作者身份", `${state.authorship_author || "Zhi Chen"} · ${row.authorship?.label || "待核实"}`)}
          ${fact("投稿日期", row.submitted_on)}
          ${fact("平台状态日期", provenance)}
          ${fact("状态原文", row.status_label)}
          ${fact("投稿人", row.owner)}
          ${fact("文章类型", row.article_type)}
          ${fact("截止日期", row.deadline)}
          ${row.corroborated_on && !row.status_on ? fact("来信佐证日期", row.corroborated_on) : ""}
          ${row.next_action ? fact("下一步", row.next_action) : ""}
        </dl>
        ${row.author_roster ? `<div class="detail-byline">
          <strong>作者名单</strong> ${escape(row.author_roster.authors.map(author => rosterAuthorLabel(author) + rosterAuthorMarks(author)).join("、") || "待核实")}
          <p class="fine">${escape(row.author_roster.source)}</p>
          ${row.author_roster.note ? `<p class="fine">${escape(row.author_roster.note)}</p>` : ""}
        </div>` : ""}
        ${`<div class="button-row detail-actions">
          ${button("编辑作者身份", "edit-authorship", { id: row.id, style: "small" })}
          ${row.authorship_document
            ? (state.online ? '<span class="fine">署名件已在本机归档</span>' :
              link(row.authorship_document.label, `/api/submissions/${row.id}/authorship-document`,
                { local: true, glyph: "download", style: "small" }))
            : '<span class="fine">署名件待归档</span>'}
        </div>`}
        ${row.notes ? `<p class="note-text" style="margin-top:10px">${escape(row.notes)}</p>` : ""}
      </section>
      ${publicationDetails(row)}
      ${authorAccountDetails(row) + recordChecks(row.id)}
      ${related.length ? `<section class="detail-section"><h3>同稿其他投稿</h3>
        <div class="related-list">${related.map(other => `<div class="button-row">
          <button type="button" class="text-button" data-action="record" data-id="${other.id}">${escape(other.journal || state.platforms[other.platform].name)}</button>
          ${recordStatus(other)}</div>`).join("")}</div>
      </section>` : ""}
      <section class="detail-section"><h3>投稿时间线</h3><div id="timeline" class="fine">读取时间线…</div></section>
    </div>`;
  if (!drawer.open) drawer.showModal();
  drawer.scrollTop = 0;
  const track = drawer.querySelector("#timeline");
  try {
    const list = await api(`/api/submissions/${row.id}/events`);
    if (!track.isConnected || !drawer.open) return;
    track.innerHTML = `<ol class="timeline">${list.map(event => {
      const time = eventMoment(event);
      return `<li>${timelineStatus(event)}
        <div class="fine">${escape(time)} · ${escape(sources[event.source] || event.source)}</div>
        ${event.note ? `<div class="note-text">${escape(event.note)}</div>` : ""}</li>`;
    }).join("")}</ol>`;
  } catch (error) {
    if (track.isConnected && drawer.open) track.textContent = error.message;
  }
}

async function showWorkTimeline(key, focus = null) {
  const group = groupWorks().find(item => item.key === key);
  if (!group) return;
  drawer.innerHTML = dialogHead("稿件时间线", "drawer-heading", "drawer") + `
    <div class="dialog-body">
      <h2 class="detail-title" lang="en">${escape(group.latest.title)}</h2>
      <p class="detail-journal">${group.attempts.length} 次投稿</p>
      <div id="work-track" role="status" class="fine">读取稿件时间线…</div>
    </div>`;
  if (!drawer.open) drawer.showModal();
  drawer.scrollTop = 0;
  const track = drawer.querySelector("#work-track");
  try {
    const { attempts, events } = await api(`/api/works/${key}/timeline`);
    if (!track.isConnected || !drawer.open) return;
    const records = new Map(attempts.map(item => [item.id, item]));
    const dated = events.filter(event => event.event_date);
    const undated = events.filter(event => !event.event_date);
    const list = items => `<ol class="timeline">${items.map(event => {
      const attempt = records.get(event.submission_id);
      const checked = observationDay(event);
      return `<li>${timelineStatus(event)}
        <div class="fine">${escape(checked ? `${checked} 核验 · 状态变更日期待核对` : eventMoment(event))} · ${escape(sources[event.source] || event.source)}</div>
        <div class="fine">${escape(attempt ? attempt.journal || state.platforms[attempt.platform].name : "稿件来信")}${attempt?.manuscript_no ? ` · ${escape(attempt.manuscript_no)}` : ""}</div>
        ${event.note ? `<div class="note-text">${escape(event.note)}</div>` : ""}</li>`;
    }).join("")}</ol>`;
    track.removeAttribute("role");
    track.classList.remove("fine");
    const selected = focus ? records.get(focus.id) : null;
    const lastDate = focus?.end || focus?.date;
    const selectedEvents = selected || focus?.workMail ? events.filter(event => {
      const day = event.event_date || observationDay(event);
      return event.submission_id === (selected?.id ?? null) && day >= focus.date && day <= lastDate;
    }) : [];
    const selectedDate = focus && (focus.date === lastDate ? lastDate : `${focus.date} 至 ${lastDate}`);
    const onlyObservations = selectedEvents.length && selectedEvents.every(event => !event.event_date);
    const focusLabel = focus?.workMail ? "稿件来信" : focus?.deadline ? "截止日期" : focus?.interval ? "阶段切换日期待核对" : focus?.followup ? "结案后记录"
      : onlyObservations ? "核验日期" : "选中日期";
    track.innerHTML = `
      ${selected || focus?.workMail ? `<section class="detail-section chart-selected-event">
        <h3>${focusLabel} · ${escape(selectedDate)}</h3>
        ${selected ? `<p class="fine">${escape(selected.journal || state.platforms[selected.platform].name)}
          ${selected.manuscript_no ? ` · ${escape(selected.manuscript_no)}` : ""}</p>` : ""}
        ${focus.interval ? '<p class="fine">两端有记录。中间各阶段的具体起止日期待核对。</p>' : ""}
        ${selectedEvents.length ? list(selectedEvents)
          : `<p class="fine">${focus.deadline ? "本次投稿的截止日期" : "台账记录的投稿日期"}。</p>`}
      </section>` : ""}
      <section class="detail-section"><h3>投稿与改投</h3>
        <div class="related-list">${attempts.map(attempt => `<div class="work-attempt">
          <div class="button-row"><button class="text-button" type="button" data-action="record" data-id="${attempt.id}">
            ${escape(attempt.journal || state.platforms[attempt.platform].name)}</button>${recordStatus(getRecord(attempt.id) || attempt)}</div>
          <div class="fine">${escape(state.platforms[attempt.platform].name)}${attempt.manuscript_no ? ` · ${escape(attempt.manuscript_no)}` : ""}
            ${attempt.submitted_on ? ` · ${escape(attempt.submitted_on)}` : ""}</div>
          ${attempt.title !== group.latest.title ? `<div class="fine">${escape(attempt.title)}</div>` : ""}
        </div>`).join("")}</div>
      </section>
      ${dated.length ? `<section class="detail-section"><h3>按日期排列</h3>${list(dated)}</section>` : ""}
      ${undated.length ? `<section class="detail-section"><h3>日期待核对</h3>${list(undated)}</section>` : ""}`;
  } catch (error) {
    if (track.isConnected && drawer.open) track.textContent = error.message;
  }
}

function input(label, name, value = "", { required = false, type = "text", placeholder = "", max = 500 } = {}) {
  return `<label class="field"><span>${label}</span>
    <input type="${type}" name="${name}" value="${escape(value)}" maxlength="${max}"${required ? " required" : ""}
      ${placeholder ? `placeholder="${escape(placeholder)}"` : ""}></label>`;
}

function showAuthorAccountForm(row) {
  const access = row.author_access;
  showModal("编辑账号与入口", `
    <form id="author-access-form" class="fields" autocomplete="off">
      <input type="hidden" name="submission_id" value="${row.id}">
      ${input("作者入口", "entry_url", access.entry_url, { type: "url", max: 1800 })}
      ${input("账号显示名", "account_name", access.account_name, { max: 150 })}
      ${input("账号标识", "account_identifier", access.account_identifier, { max: 250 })}
      <p class="fine">密码可在 Edge 密码管理器中管理。修改入口或账号后，台账标记为待核验。</p>
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">${button("取消", "close-modal")}
        ${button("保存", "", { type: "submit", style: "primary" })}</footer>
    </form>`);
}

function getPortalRoute(site) {
  return Object.values(state.platform_logins).flatMap(item => item.routes).find(route => route.site === site);
}

function pendingPortalRoutes(mode = "session") {
  const routes = Object.values(state.platform_logins).flatMap(item => item.routes);
  const portalCheckIds = new Set(state.portal_check_ids);
  return [...new Map(routes.map(route => [route.site, route])).values()]
    .filter(route => mode === "credentials" ? !route.credential_check : route.outcome !== "signed_in")
    .filter(route => {
      const activeIds = [...route.active_ids, ...route.unconfirmed_ids];
      return !activeIds.length || activeIds.some(id => portalCheckIds.has(id));
    })
    .sort((a, b) => b.active_ids.length - a.active_ids.length ||
      Number(Boolean(b.edge_export_account)) - Number(Boolean(a.edge_export_account)) ||
      a.label.localeCompare(b.label));
}

function showPortalLoginQueue(mode) {
  const routes = pendingPortalRoutes(mode);
  showModal(mode === "credentials" ? "登录方式待核验" : "待登录入口", `
    <div class="related-list">${routes.map(route => `<div class="work-attempt">
      <div><strong>${escape(route.label)}</strong> ${portalLoginTag(route.status_label, route.tone)}</div>
      <p class="fine">${route.active_ids.length ? `${route.active_ids.length} 篇在投` : "无在投"}
        ${route.edge_export_account ? " · Edge 导出中有匹配账号" : ""}</p>
      ${route.note ? `<p class="fine">${escape(route.note)}</p>` : ""}
      <div class="button-row">
        ${state.online ? link("打开作者入口", route.entry_url, { style: "small primary", glyph: "link" })
          : button("在 Edge 打开", "portal-open-edge", { value: route.site, style: "small primary", glyph: "link" })}
        ${button("登录方式", "portal-login-method", { value: route.site, style: "small" })}
      </div>
    </div>`).join("")}</div>
    <p class="error-line" data-error role="alert" hidden></p>`, true);
}

function showPortalSubmissions(site) {
  const route = getPortalRoute(site);
  if (!route) return;
  const sections = [["在投稿件", route.active_ids], ["状态待核对", route.unconfirmed_ids]];
  showModal("入口对应稿件", `
    <h3 class="detail-title">${escape(route.label)}</h3>
    ${sections.filter(([, ids]) => ids.length).map(([label, ids]) => `
      <section class="detail-section"><h3>${label}（${ids.length}）</h3>
        <div class="related-list">${ids.map(getRecord).filter(Boolean).map(row => `<div class="work-attempt">
          <button type="button" class="text-button" data-action="view-from-portal" data-id="${row.id}">${escape(row.title)}</button>
          <p class="fine">${[row.journal, row.manuscript_no, statusText(row.status)].filter(Boolean).map(escape).join(" · ")}</p>
        </div>`).join("")}</div>
      </section>`).join("")}
    <div class="button-row">${link("打开作者入口", route.entry_url, { glyph: "link", style: "small" })}</div>`);
}

function showPortalLoginMethod(site) {
  const route = getPortalRoute(site);
  if (!route) return;
  if (state.online) {
    showModal("登录方式", `
      <h3 class="detail-title">${escape(route.label)}</h3>
      <div class="button-row">${portalLoginTag(route.status_label, route.tone)}
        ${link("打开作者入口", route.entry_url, { glyph: "link", style: "small primary" })}</div>
      ${route.note ? `<p class="fine">${escape(route.note)}</p>` : ""}
      <p>在本机 Edge 可查看已保存的账号。支持 ORCID 的期刊可从期刊入口登录。</p>`);
    return;
  }
  const recorded = route.login_preference;
  const credential = route.credential_check;
  const checkedAccount = credential?.username || (recorded.identity_checked_at ? recorded.account_identifier : "");
  const knownAccounts = checkedAccount ? [] : route.account_identifiers;
  const account = checkedAccount || recorded.account_identifier || "";
  const candidates = [...new Set([route.edge_export_account, ...knownAccounts].filter(Boolean))]
    .filter(value => !checkedAccount && value.toLowerCase() !== account.toLowerCase());
  const identityLabel = {
    edge_sign_in: "Edge 账号已实登",
    orcid_sign_in: "ORCID 已实登",
    profile_email: "账号已在官方资料中核对",
    user_confirmed: "账号由用户确认",
  }[recorded.identity_evidence] || "账号已核对";
  const credentialLabel = credential && ({
    csv_password_login: "导出密码已实登并保存",
    shared_ejms_sign_in: "已用同一 EJMS 账号进入作者档案",
    shared_elsevier_sign_in: "已用同一 Elsevier 账号进入作者清单",
    shared_frontiers_sign_in: "已用同一 Frontiers 账号进入逐稿 Review Forum",
    shared_springer_sign_in: "已用同一 Springer Nature 账号进入稿件详情",
    shared_wiley_sign_in: "已用同一 Wiley 账号进入 Wiley 投稿平台",
    edge_password_login: "已用 Edge 保存的密码实登",
    edge_two_step_and_unique_export_match: "邮箱和密码已实登，唯一匹配的导出项已保存",
    orcid_sign_in: "已通过 ORCID 实登作者入口",
    author_record_identity: "账号取自作者入口记录（站点当前未响应）",
  }[credential.evidence] || "Edge 登录已核验，唯一匹配的导出项已保存");
  const hostname = credential?.signin_host || new URL(route.entry_url).hostname;
  showModal("登录方式", `
    <form id="portal-login-method-form" class="fields" autocomplete="off">
      <input type="hidden" name="entry_url" value="${escape(route.entry_url)}">
      <div><h3 class="detail-title">${escape(route.label)}</h3>
        <div class="button-row">
          ${portalLoginTag(route.status_label, route.tone)}
          ${route.checked_at ? `<time class="fine" datetime="${escape(route.checked_at)}">${escape(localMoment(route.checked_at))}</time>` : ""}
          ${button("在 Edge 打开", "portal-open-edge", { value: route.site, glyph: "link", style: "small primary" })}
          ${link("在当前浏览器打开", route.entry_url, { style: "small" })}
        </div>
        <p class="fine">Edge 会使用已登录的会话，或在期刊登录页提供已保存账号的自动填充。</p>
      </div>
      ${route.note ? `<p class="fine">${escape(route.note)}</p>` : ""}
      ${picker("常用登录方式", "method", Object.entries(state.portal_login_methods), recorded.method || "", "待记录")}
      ${credential ? `<div class="portal-verified-credential">
        <p class="fine"><strong>${escape(credentialLabel)}</strong> · ${escape(credential.username)}
          · ${escape(localMoment(credential.checked_at))}</p>
        ${credential.storage === "edge" ? "" : button("在 Windows 查看密码", "view-portal-credential", { value: route.site, style: "small" })}
      </div>` : ""}
      <section class="portal-account-guide" data-portal-account>
        <div class="portal-account-field">
          ${input("登录账号", "account_identifier", account, { max: 250, placeholder: "用户名或邮箱" })}
          ${button("复制账号", "copy-portal-account", { style: "small", disabled: !account })}
        </div>
        ${!checkedAccount && route.edge_export_account ? `<p class="fine">Edge 导出匹配账号 · ${escape(route.edge_export_account)} · 待实登核验</p>` : ""}
        ${candidates.length ? `<details class="portal-known-accounts"><summary class="fine">候选账号（待核实）</summary>
          <div class="button-row">${candidates.map(value => button(value, "select-portal-account", { value, style: "small" })).join("")}</div>
        </details>` : ""}
        ${!credential && recorded.identity_checked_at ? `<div class="portal-verified-credential">
          <strong>${escape(identityLabel)}</strong>
          <p class="fine">核验于 ${escape(localMoment(recorded.identity_checked_at))} · 密码待独立核验</p>
        </div>` : ""}
        <details class="portal-edge-help">
          <summary>在 Edge 查看密码</summary>
          <p class="fine">在 Edge 打开「设置 → 密码和自动填充 → Microsoft 密码管理器」，搜索 <strong>${escape(hostname)}</strong> 或登录账号。</p>
          <div class="button-row">
            ${button("复制 Edge 设置地址", "copy-portal-value", { value: edgeSettingsPage, style: "small" })}
            <code class="fine">${edgeSettingsPage}</code>
          </div>
        </details>
      </section>
      <section class="portal-orcid-guide" data-portal-orcid>
        <div class="button-row"><strong>ORCID</strong><code>${escape(state.orcid.id)}</code>
          ${button("复制 ORCID", "copy-portal-value", { value: state.orcid.id, style: "small" })}</div>
        <p class="fine">在支持 ORCID 的期刊入口选择「Login using ORCID」，再从期刊页面继续登录。</p>
      </section>
      <p class="fine" data-copy-message role="status" hidden>已复制到剪贴板。</p>
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">${button("关闭", "close-modal")}
        ${button("保存登录方式", "", { type: "submit", style: "primary" })}</footer>
    </form>`);
  updatePortalLoginForm(modal.querySelector("#portal-login-method-form"));
}

function updatePortalLoginForm(form) {
  const method = form.elements.method.value;
  form.querySelector("[data-portal-account]").hidden = method === "orcid";
  form.querySelector("[data-portal-orcid]").hidden = method === "account";
  form.querySelector('[data-action="copy-portal-account"]').disabled = !form.elements.account_identifier.value.trim();
}

async function copyPortalValue(value) {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    modal.querySelector("[data-copy-message]").hidden = false;
  } catch {
    displayError(modal, new Error("可选中内容后手动复制。"));
  }
}

function showAuthorshipForm(row) {
  const access = row.authorship;
  const latest = (state.local_submission_checks[row.id] || []).find(check => check.label.startsWith("作者身份"));
  showModal("编辑作者身份", `
    <form id="authorship-form" class="fields">
      <input type="hidden" name="submission_id" value="${row.id}">
      <p class="fine">${escape(state.authorship_author)} · ${escape(row.title)}</p>
      <div class="button-row">${Object.entries(state.author_roles).map(([key, label]) =>
        `<label class="check-label"><input type="checkbox" name="roles" value="${escape(key)}"${access.roles.includes(key) ? " checked" : ""}>${escape(label)}</label>`
      ).join("")}</div>
      ${picker("核实来源", "source", Object.entries(state.local_check_sources), latest?.source || "local_manuscript", "", true)}
      ${input("本机稿件路径或 Codex 聊天标题", "reference", latest?.reference, { required: true, max: 1800 })}
      ${area("核实依据", "note", latest?.note, "例如题名页署名顺序、共一脚注或通讯作者声明")}
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">${button("取消", "close-modal")}
        ${button("保存", "", { type: "submit", style: "primary" })}</footer>
    </form>`);
}

function picker(label, name, options, selected, placeholder = "", required = false) {
  return `<label class="field"><span>${label}</span><select name="${name}"${required ? " required" : ""}>${selectOptions(options, selected, placeholder)}</select></label>`;
}

function area(label, name, value = "", placeholder = "", rows = 3, maximum = 4000) {
  return `<label class="field"><span>${label}</span><textarea name="${name}" rows="${rows}" maxlength="${maximum}"
    ${placeholder ? `placeholder="${escape(placeholder)}"` : ""}>${escape(value)}</textarea></label>`;
}

function showPlatformForm(key) {
  const platform = key ? state.platforms[key] : {};
  showModal(key ? "编辑平台入口" : "添加投稿平台", `
    <form id="platform-form" class="fields">
      ${key ? `<input type="hidden" name="key" value="${escape(key)}">` : ""}
      ${input("平台名称", "name", platform.name, { required: true, max: 100 })}
      ${input("投稿系统或说明", "system", platform.system, { max: 160 })}
      ${input("作者入口", "url", platform.url, { type: "url", placeholder: "https://", max: 1800 })}
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">${button("取消", "close-modal")}${button("保存平台", "", { type: "submit", style: "primary" })}</footer>
    </form>`);
}

function recordChoices(excludeId = null) {
  return state.submissions.filter(row => row.id !== excludeId)
    .map(row => [row.id, `${row.journal || state.platforms[row.platform].name} · ${row.title}`]);
}

function showRecordForm(row, mail = null) {
  const isEditing = Boolean(row);
  const info = row || {
    title: mail?.title || "", journal: mail?.journal || "", platform: mail?.platform || "springer",
    manuscript_no: mail?.manuscript_no || "", status: mail?.suggested_status || "submitted",
    status_on: mail ? localDay(mail.sent_at) : "",
    submitted_on: mail?.suggested_status === "submitted" ? localDay(mail.sent_at) : "",
    deadline: mail?.deadline || "",
  };
  const relations = recordChoices(info.id);
  if (isEditing) relations.unshift(["separate", "将这次投稿分为独立稿件"]);
  showModal(isEditing ? "编辑投稿资料" : "新增投稿", `
    <form id="record-form" class="fields">
      ${isEditing ? `<input type="hidden" name="id" value="${row.id}">` : ""}
      ${mail ? `<input type="hidden" name="mail_id" value="${mail.id}"><div class="callout">${escape(mail.subject)}</div>` : ""}
      ${input("稿件题名", "title", info.title, { required: true })}
      <div class="field-grid">
        ${input("期刊", "journal", info.journal)}
        ${picker("投稿平台", "platform", platformEntries(), info.platform, "", true)}
        ${input("稿号", "manuscript_no", info.manuscript_no)}
        ${input("投稿日期", "submitted_on", info.submitted_on, { type: "date" })}
        ${isEditing ? "" : picker("当前状态", "status", statusEntries(), info.status)}
        ${isEditing ? "" : input("状态日期", "status_on", info.status_on, { type: "date" })}
        ${input("投稿人", "owner", info.owner)}
        ${input("文章类型", "article_type", info.article_type)}
      </div>
      ${picker("关联到同一稿件", "related_id", relations, "",
        isEditing ? "保留现有关联" : "按相同题名关联")}
      ${input("投稿系统链接", "portal_url", info.portal_url, { type: "url", placeholder: "https://", max: 1800 })}
      <div class="field-grid">
        ${input("截止日期", "deadline", info.deadline, { type: "date" })}
        ${input("下一步", "next_action", info.next_action)}
      </div>
      ${area("备注", "notes", info.notes)}
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">${button("取消", "close-modal")}${button("保存投稿", "", { type: "submit", style: "primary" })}</footer>
    </form>`);
}

function showProgress(row) {
  showModal("记录投稿进展", `
    <form id="progress-form" class="fields">
      <input type="hidden" name="submission_id" value="${row.id}">
      <p class="fine">${escape(row.journal || state.platforms[row.platform].name)} · ${escape(row.title)}</p>
      <div class="field-grid">
        ${picker("状态", "status", statusEntries(), "", "仅添加备注")}
        ${input("日期", "event_date", state.today, { type: "date" })}
      </div>
      <label class="check-label"><input type="checkbox" name="make_current" checked>设为当前状态</label>
      ${input("更新截止日期", "deadline", "", { type: "date" })}
      ${picker("进展来源", "source", [["manual", "手动记录"], ...Object.entries(state.local_check_sources || {})], "manual")}
      ${input("本机核实出处", "source_reference", "", { max: 1800, placeholder: "选择本机来源时，填写稿件路径或聊天标题" })}
      ${area("备注", "note", "", "例如编辑决定、返修说明或后续动作")}
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">${button("取消", "close-modal")}${button("保存进展", "", { type: "submit", style: "primary" })}</footer>
    </form>`);
}

function showMail(id) {
  const item = state.mail.find(mail => mail.id === Number(id));
  if (!item) return;
  const linked = item.submission_id ? getRecord(item.submission_id) : null;
  const pending = item.state === "pending";
  const type = mailType(item);
  const issue = state.mail_audit?.latest?.issues?.find(issue => issue.id === item.id);
  if (publicView) {
    const review = state.mail_reviews?.[item.id];
    showModal("投稿邮件", `<div class="fields">
      <h3 lang="en">${escape(item.subject)}</h3>
      <dl class="facts">
        ${fact("邮件日期", localMoment(item.sent_at))}
        ${fact("发件域名", item.domain)}
        ${item.folder ? fact("缓存文件夹", item.folder) : ""}
        ${item.evidence ? fact("日期和内容来源", item.evidence) : ""}
        ${fact("识别到的期刊", item.journal)}
        ${fact("识别到的稿号", item.manuscript_no)}
        ${item.deadline ? fact("识别到的截止日期", item.deadline) : ""}
        ${type ? fact("处理事项", mailTypes[type][0]) : ""}
        ${item.action_detail ? fact("邮件要求", item.action_detail) : ""}
      </dl>
      ${item.title ? `<div class="callout">${escape(item.title)}</div>` : ""}
      ${issue ? `<p class="callout">最近复核 · ${escape(issue.reason)}</p>` : ""}
      ${review ? `<section class="callout">
        <strong>${escape(review.label)}</strong>
        <p>${escape(review.note)}</p>
        <time class="fine" datetime="${escape(review.checked_at)}">${escape(localMoment(review.checked_at))}</time></section>` : ""}
      ${item.suggested_status ? `<div class="button-row"><span class="fine">邮件建议状态</span>${pill(item.suggested_status)}</div>` : ""}
      ${item.match_reason ? `<p class="fine">匹配依据 · ${escape(item.match_reason)}</p>` : ""}
      ${item.review_reason ? `<p class="callout">待核对原因 · ${escape(item.review_reason)}</p>` : ""}
      ${pending ? '<p class="fine">这封来信等待在本机版关联投稿或确认入时间线。</p>' : `<p class="fine">${item.state === "applied"
        ? `${item.work_key ? "已归入整篇稿件的时间线" : item.auto_applied ? "已自动加入投稿时间线" : "已加入投稿时间线"}`
        : "这封来信已忽略。"}</p>`}
      <footer class="dialog-footer">
        ${button("复制主题", "copy-subject", { id: item.id, style: "ghost" })}
        ${linked ? button("查看投稿", "view-from-mail", { id: linked.id, style: "primary" })
          : item.work_key ? button("查看稿件时间线", "work-from-mail", { value: item.work_key, style: "primary" })
            : ""}
      </footer></div>`);
    return;
  }
  showModal("核对投稿邮件", `
    <form id="mail-form" class="fields">
      <input type="hidden" name="id" value="${item.id}">
      <h3 lang="en">${escape(item.subject)}</h3>
      <dl class="facts">
        ${fact("邮件日期", localMoment(item.sent_at))}
        ${fact("发件域名", item.domain)}
        ${item.folder ? fact("缓存文件夹", item.folder) : ""}
        ${item.evidence ? fact("日期和内容来源", item.evidence) : ""}
        ${fact("识别到的期刊", item.journal)}
        ${fact("识别到的稿号", item.manuscript_no)}
        ${item.deadline ? fact("识别到的截止日期", item.deadline) : ""}
        ${type ? fact("处理事项", mailTypes[type][0]) : ""}
        ${item.action_detail ? fact("邮件要求", item.action_detail) : ""}
      </dl>
      ${item.title ? `<div class="callout">${escape(item.title)}</div>` : ""}
      ${issue ? `<p class="callout">最近复核 · ${escape(issue.reason)}</p>` : ""}
      ${state.mail_reviews?.[item.id] ? `<section class="callout">
        <strong>${escape(state.mail_reviews[item.id].label)}</strong>
        <p>${escape(state.mail_reviews[item.id].note)}</p>
        <time class="fine" datetime="${escape(state.mail_reviews[item.id].checked_at)}">${escape(localMoment(state.mail_reviews[item.id].checked_at))}</time></section>` : ""}
      ${item.suggested_status ? `<div class="button-row"><span class="fine">邮件建议状态</span>${pill(item.suggested_status)}</div>` : ""}
      ${pending ? `
        ${picker("关联投稿", "submission_id", recordChoices(), linked?.id || "", "选择要关联的投稿", true)}
        ${item.match_reason ? `<p class="fine">匹配依据 · ${escape(item.match_reason)}</p>` : ""}
        ${item.review_reason ? `<p class="callout">待核对原因 · ${escape(item.review_reason)}</p>` : ""}
        ${item.suggested_status ? '<label class="check-label"><input type="checkbox" name="use_status" checked>采用邮件建议状态</label>' : ""}
        <p class="fine">确认后会把邮件主题、日期和来源加入时间线。早于当前状态的来信会作为历史记录保存。</p>
      ` : `<p class="fine">${item.state === "applied"
        ? `${item.work_key ? "已归入整篇稿件的时间线" : item.auto_applied ? "已自动加入投稿时间线" : "已加入投稿时间线"}${item.match_reason ? ` · ${escape(item.match_reason)}` : ""}`
        : "这封来信已忽略。"}</p>`}
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">
        ${button("复制主题", "copy-subject", { id: item.id, style: "ghost" })}
        ${pending ? button("忽略", "ignore-mail", { id: item.id, style: "ghost" }) : ""}
        ${pending ? button("作为新投稿录入", "new-from-mail", { id: item.id }) : ""}
        ${pending ? button("确认入时间线", "", { type: "submit", style: "primary" }) : ""}
        ${!pending && linked ? button("查看投稿", "view-from-mail", { id: linked.id, style: "primary" }) : ""}
        ${!pending && item.work_key ? button("查看稿件时间线", "work-from-mail", { value: item.work_key, style: "primary" }) : ""}
        ${item.state === "dismissed" ? button("恢复待核对", "restore-mail", { id: item.id }) : ""}
      </footer>
    </form>`);
}

function showImport(platform) {
  showModal("导入出版社状态", `
    <form id="portal-form" class="fields">
      ${picker("投稿平台", "platform", platformEntries(), platform, "", true)}
      <p class="fine">在出版社登录后，复制投稿列表或卡片的可见文字，再粘贴到这里。预览会显示识别出的题名、期刊和状态。</p>
      ${area("页面内容", "text", "", "粘贴投稿列表、表格或单条投稿卡片", 7, 100000)}
      <p class="fine">也可以用制表符分隔每列，依次填写题名、期刊、状态、稿号、投稿日期和状态日期。日期使用 YYYY-MM-DD。</p>
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">${button("取消", "close-modal")}${button("预览导入", "", { type: "submit", style: "primary" })}</footer>
    </form>`, true);
}

function showPortalPreview(rows) {
  portalRows = rows;
  const expected = rows[0]?.expected_total;
  showModal("核对导入结果", `
    <form id="portal-apply-form" class="fields">
      <p class="fine">识别到 ${rows.length} 条记录。已匹配的投稿已勾选，新增投稿可逐条勾选。</p>
      ${expected > rows.length ? `<div class="callout">页面标出 ${expected} 条投稿，目前识别 ${rows.length} 条。可从完整列表补交其余记录。</div>` : ""}
      <div class="preview-list">${rows.map((row, index) => `<label class="preview-entry">
        <input type="checkbox" name="row" value="${index}"${row.match_id ? " checked" : ""}>
        <div><strong>${escape(row.title)}</strong>
          <span class="fine">${escape(row.journal || "期刊待补充")} · ${row.match_id ? `匹配依据：${escape(row.match_reason)}` : "新增投稿"}</span>
          <div class="button-row" style="margin-top:5px">${row.current_status ? pill(row.current_status) : ""}
            ${row.current_status && row.current_status !== row.status ? '<span class="fine">页面显示</span>' : ""}
            ${row.current_status !== row.status ? pill(row.status, row.label) : ""}
            <span class="fine">${escape(row.event_date || relativeDate(row.relative) || row.label)}</span>
          </div>
        </div>
      </label>`).join("")}</div>
      <p class="error-line" data-error role="alert" hidden></p>
      <footer class="dialog-footer">${button("返回", "portal-import", { value: rows[0]?.platform })}
        ${button("确认导入", "", { type: "submit", style: "primary" })}</footer>
    </form>`, true);
}

function displayError(context, error) {
  const line = context?.querySelector("[data-error]");
  if (line) {
    line.hidden = false;
    line.textContent = error.message;
  } else {
    notify(error.message, true);
  }
}

async function scanNow() {
  if (scanInProgress) return;
  scanInProgress = true;
  render();
  try {
    const report = await api("/api/mail/scan", {});
    await load();
    const changes = [
      report.auto_applied ? `自动补入 ${report.auto_applied} 封` : "",
      report.corrected ? `修正 ${report.corrected} 条历史判读` : "",
      report.new ? `发现 ${report.new} 封来信` : "",
    ].filter(Boolean);
    notify(changes.length ? changes.join(" · ") : "检查完成，邮件时间线没有变化。");
  } catch (error) {
    await load().catch(() => {});
    notify(error.message, true);
  } finally {
    scanInProgress = false;
    render();
  }
}

async function changeMailState(buttonElement, id, restore) {
  buttonElement.disabled = true;
  try {
    await api("/api/mail/resolve", { id, dismiss: !restore, restore });
    modal.close();
    await load();
    notify(restore ? "已恢复为待核对。" : "已移到已忽略。");
  } catch (error) {
    displayError(modal, error);
  } finally {
    buttonElement.disabled = false;
  }
}

document.addEventListener("click", async event => {
  const target = event.target.closest("[data-action]");
  if (!target || !state) return;
  const { action, id, value } = target.dataset;
  switch (action) {
    case "scan": await scanNow(); break;
    case "new": showRecordForm(); break;
    case "show-mail": navigate("mail"); break;
    case "record": await showRecord(id); break;
    case "journal-detail": showJournal(value); break;
    case "journal-active": showJournalActive(value); break;
    case "journal-author":
      selectJournalAuthor(journalFilter.author === value ? "" : value);
      document.querySelector("#journal-author").focus();
      break;
    case "sort-journal-impact": {
      journalFilter.sort = journalFilter.sort === "jif-desc" ? "jif-asc" : "jif-desc";
      journalFilter.page = 1;
      document.querySelector("#journal-sort").value = journalFilter.sort;
      renderJournals();
      main.querySelector('[data-action="sort-journal-impact"]').focus({ preventScroll: true });
      break;
    }
    case "work-timeline": await showWorkTimeline(value); break;
    case "work-chart-mail": await showWorkTimeline(value, { date: target.dataset.date, workMail: true }); break;
    case "work-chart-event":
    case "work-chart-interval":
    case "work-chart-followup":
    case "work-chart-deadline": {
      const row = getRecord(id);
      if (row) await showWorkTimeline(row.work_key, {
        id: row.id, date: value || row.deadline, end: target.dataset.end,
        interval: action === "work-chart-interval",
        followup: action === "work-chart-followup",
        deadline: action === "work-chart-deadline",
      });
      break;
    }
    case "work-view":
      if (value === "list" && workFullscreen) await leaveWorkFullscreen();
      workFilter.view = value;
      render();
      main.querySelector('[data-action="work-view"][aria-pressed="true"]')?.focus();
      break;
    case "work-history": {
      const group = groupWorks().find(group => group.key === value);
      if (!group) break;
      workExpansion.set(group.key, !workHistoryExpanded(group));
      renderWorks();
      document.getElementById(target.id)?.focus({ preventScroll: true });
      break;
    }
    case "work-zoom-step": setWorkZoom(workFilter.zoom + Number(value)); break;
    case "work-fit": setWorkZoom(0); break;
    case "work-today": locateWorkToday(); break;
    case "work-fullscreen": await toggleWorkFullscreen(); break;
    case "custom-platform": showPlatformForm(value); break;
    case "edit": showRecordForm(getRecord(id)); break;
    case "edit-author-access": showAuthorAccountForm(getRecord(id)); break;
    case "edit-authorship": showAuthorshipForm(getRecord(id)); break;
    case "progress": showProgress(getRecord(id)); break;
    case "close-modal": modal.close(); break;
    case "close-drawer": drawer.close(); break;
    case "mail-detail": showMail(id); break;
    case "portal-import": showImport(value); break;
    case "portal-submissions": showPortalSubmissions(value); break;
    case "portal-login-method": showPortalLoginMethod(value); break;
    case "portal-login-queue": showPortalLoginQueue(value); break;
    case "portal-open-edge": {
      const route = getPortalRoute(value);
      if (!route) break;
      target.disabled = true;
      try {
        await api("/api/portal/open-edge", { entry_url: route.entry_url });
        notify("已在 Edge 打开作者入口。");
      } catch (error) {
        displayError(modal, error);
      } finally {
        target.disabled = false;
      }
      break;
    }
    case "view-portal-credential": {
      const route = getPortalRoute(value);
      if (!route) break;
      target.disabled = true;
      try {
        await api("/api/portal/view-credential", { entry_url: route.entry_url });
      } catch (error) {
        displayError(modal, error);
      } finally {
        target.disabled = false;
      }
      break;
    }
    case "copy-portal-value": await copyPortalValue(value); break;
    case "copy-portal-account":
      await copyPortalValue(target.form.elements.account_identifier.value.trim());
      break;
    case "select-portal-account":
      target.form.elements.account_identifier.value = value;
      updatePortalLoginForm(target.form);
      target.form.elements.account_identifier.focus();
      break;
    case "new-from-mail": showRecordForm(null, state.mail.find(item => item.id === Number(id))); break;
    case "view-from-portal":
    case "view-from-mail": modal.close(); await showRecord(id); break;
    case "work-from-mail": modal.close(); await showWorkTimeline(value); break;
    case "ignore-mail": await changeMailState(target, id, false); break;
    case "restore-mail": await changeMailState(target, id, true); break;
    case "copy-subject":
      try {
        await navigator.clipboard.writeText(state.mail.find(item => item.id === Number(id)).subject);
        target.textContent = "已复制";
      } catch {
        displayError(modal, new Error("可选中主题文字后手动复制。"));
      }
      break;
    case "filter":
      tableFilter.tab = value;
      tableFilter.page = 1;
      if (target.classList.contains("metric")) {
        tableFilter.query = tableFilter.status = tableFilter.platform = "";
        if (view() === "overview") {
          render();
          document.querySelector("#records-heading").scrollIntoView({ block: "nearest" });
        } else navigate("overview");
      } else {
        renderTable();
        document.querySelector("#record-tabs .tab[aria-pressed='true']").focus();
      }
      break;
    case "record-page": tableFilter.page = Number(value); renderTable(); break;
    case "work-page": workFilter.page = Number(value); renderWorks(); break;
    case "journal-page": journalFilter.page = Number(value); renderJournals(); break;
    case "mail-tab":
      mailFilter.tab = value;
      mailFilter.page = 1;
      renderMail();
      document.querySelector("#mail-tabs .tab[aria-pressed='true']").focus();
      break;
    case "mail-type":
      mailFilter.type = value;
      mailFilter.page = 1;
      renderMail();
      document.querySelector("#mail-types button[aria-pressed='true']").focus();
      break;
    case "mail-page": mailFilter.page = Number(value); renderMail(); break;
    case "orcid":
      target.disabled = true;
      try {
        const result = await api("/api/orcid/sync", {});
        await load();
        notify(`已同步 ${result.works.length} 条 ORCID 公开作品。`);
      } catch (error) {
        notify(error.message, true);
      } finally {
        target.disabled = false;
      }
      break;
  }
});

function refreshPortalLoginControls(event) {
  const { form, name } = event.target;
  if (form?.id === "portal-login-method-form" && (name === "method" || name === "account_identifier")) {
    updatePortalLoginForm(form);
  }
}
modal.addEventListener("input", refreshPortalLoginControls);
modal.addEventListener("change", refreshPortalLoginControls);

document.addEventListener("submit", async event => {
  const form = event.target;
  const formId = form.getAttribute("id");
  if (!["record-form", "progress-form", "mail-form", "portal-form", "portal-apply-form", "platform-form",
        "author-access-form", "authorship-form", "portal-login-method-form"].includes(formId)) return;
  event.preventDefault();
  const values = new FormData(form);
  const data = Object.fromEntries(values);
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  form.querySelector("[data-error]").hidden = true;
  try {
    if (formId === "platform-form") {
      await api("/api/platforms", data);
      modal.close();
      await load();
      notify("已保存投稿平台。");
    } else if (formId === "portal-login-method-form") {
      await api("/api/portal/login-preference", data);
      modal.close();
      await load();
      notify("已保存登录方式。");
    } else if (formId === "author-access-form") {
      const saved = await api("/api/author-access", data);
      modal.close();
      await load();
      await showRecord(saved.id);
    } else if (formId === "authorship-form") {
      data.roles = values.getAll("roles");
      const saved = await api("/api/authorship", data);
      modal.close();
      await load();
      await showRecord(saved.id);
    } else if (formId === "record-form") {
      const saved = await api("/api/submissions", data);
      modal.close();
      await load();
      await showRecord(saved.id);
    } else if (formId === "progress-form") {
      data.make_current = values.has("make_current");
      const result = await api("/api/events", data);
      modal.close();
      await load();
      await showRecord(result.id);
    } else if (formId === "mail-form") {
      data.use_status = values.has("use_status");
      const result = await api("/api/mail/resolve", data);
      modal.close();
      await load();
      notify(result.promoted ? "已记录来信并更新当前状态。" : "来信已加入投稿时间线。");
    } else if (formId === "portal-form") {
      const rows = await api("/api/portal/preview", data);
      if (!rows.length) throw new Error("未识别到投稿记录。可复制包含题名、期刊和状态的区域，或使用下方的制表符格式。");
      showPortalPreview(rows);
    } else {
      const rows = values.getAll("row").map(index => portalRows[Number(index)]);
      const result = await api("/api/portal/apply", { rows });
      modal.close();
      await load();
      notify(`录入 ${result.imported} 条状态，新增 ${result.created} 条投稿，跳过 ${result.unchanged} 条重复记录。`);
    }
  } catch (error) {
    if (form.isConnected && modal.open) displayError(form, error);
    else notify(error.message, true);
  } finally {
    submit.disabled = false;
  }
});

main.addEventListener("input", event => {
  const { id, value } = event.target;
  if (id === "submission-search") {
    tableFilter.query = value;
    tableFilter.page = 1;
    renderTable();
  } else if (id === "mail-search") {
    mailFilter.query = value;
    mailFilter.page = 1;
    renderMail();
  } else if (id === "work-search") {
    workFilter.query = value;
    workFilter.page = 1;
    renderWorks({ resetRows: true });
  } else if (id === "work-zoom") {
    setWorkZoom(Number(value));
  } else if (id === "journal-search") {
    journalFilter.query = value;
    journalFilter.page = 1;
    renderJournals();
  }
});

main.addEventListener("change", event => {
  const { id, value } = event.target;
  const filters = { "platform-filter": "platform", "status-filter": "status", "sort-filter": "sort" };
  if (Object.hasOwn(filters, id)) {
    tableFilter[filters[id]] = value;
    tableFilter.page = 1;
    renderTable();
  } else if (id === "mail-category") {
    mailFilter.category = value;
    mailFilter.page = 1;
    renderMail();
  } else if (id === "mail-order") {
    mailFilter.order = value;
    mailFilter.page = 1;
    renderMail();
  } else if (id === "journal-author") {
    selectJournalAuthor(value);
  } else if (id === "journal-sort" || id === "journal-activity") {
    journalFilter[id.slice(8)] = value;
    journalFilter.page = 1;
    renderJournals();
  } else if (id === "work-scope" || id === "work-sort") {
    workFilter[id.slice(5)] = value;
    workFilter.page = 1;
    renderWorks({ resetRows: true });
  } else if (id === "work-range") {
    workFilter.range = value;
    workFilter.zoom = 0;
    renderWorks({ anchor: { ...workChartPosition(), day: null } });
  } else if (id === "work-history-all") {
    workFilter.history = event.target.checked;
    workExpansion.clear();
    renderWorks();
  }
});

const workChartResize = new ResizeObserver(([entry]) => {
  const scroll = entry?.target;
  if (scroll && activeWorkChart?.scroll === scroll && workPlotWidth(scroll) !== activeWorkChart.scale.viewport) {
    renderWorks();
  }
});

window.addEventListener("hashchange", () => {
  if (view() !== "works" && workFullscreen) void leaveWorkFullscreen();
  setMenu(false);
  render();
  window.scrollTo(0, 0);
});
document.addEventListener("fullscreenchange", () => {
  if (workNativeFullscreen && !document.fullscreenElement) void leaveWorkFullscreen();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && workFullscreen && !event.defaultPrevented && !drawer.open && !modal.open) {
    event.preventDefault();
    void leaveWorkFullscreen();
  }
});
menu.innerHTML = icon("menu");
menu.addEventListener("click", () => setMenu(!rail.classList.contains("is-open")));
load().catch(error => {
  renderRuntimeStatus();
  showLoadError(error);
});
function refreshWhenIdle(allowButtonFocus = false) {
  if (connectionStatus !== "online") {
    scheduleReconnect();
    return;
  }
  const focused = document.activeElement;
  const busyControl = allowButtonFocus ? "input, select, textarea" : "input, select, textarea, button, a";
  if (!document.hidden && !modal.open && !drawer.open && !scanInProgress &&
      !focused?.matches(busyControl)) load({ background: true }).catch(() => {});
}
document.addEventListener("visibilitychange", () => refreshWhenIdle(true));
setInterval(refreshWhenIdle, 120_000);
