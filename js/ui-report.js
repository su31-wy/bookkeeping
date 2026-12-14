/**
 * 月报（ui-report.js）
 * 只读：#report-month（input[type="month"]）与 #report-root（内容容器）。
 * 依赖：store.summarize / store.categoryBreakdown、ui-common 的 esc / fmtMoney / monthStr。
 * 口径见 CONTRACT：净支出 = 毛支出 − 退款；净收入 = 毛收入 − 退款；分类占比按退款前毛支出。
 */

import { summarize, categoryBreakdown, summarizeDay, summarizeYear, listByMonth, getBudgets, tagBreakdown, CATEGORIES } from "./store.js?v=20261214-3";
import { esc, fmtMoney, monthStr, todayStr, showToast } from "./ui-common.js?v=20261214-3";

const CARD_GRID = "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px";
const NUM = "font-variant-numeric:tabular-nums";

let renderSeq = 0;
let currentReport = null;

function isMonth(v) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || "").trim());
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function money(cents) {
  const n = num(cents);
  return n < 0 ? "-" + fmtMoney(-n) : fmtMoney(n);
}

function signedMoney(cents) {
  const n = num(cents);
  return n > 0 ? "+" + fmtMoney(n) : money(n);
}

function sharePercent(share) {
  // store 返回 0~1 的小数；这里同时兼容 0~100 的写法
  const n = num(share);
  const value = n > 0 && n <= 1 ? n * 100 : n;
  return Math.min(100, Math.max(0, value));
}

function pct(share) {
  return (Math.round(sharePercent(share) * 10) / 10).toFixed(1) + "%";
}

function ensureMonth() {
  const el = document.getElementById("report-month");
  const fallback = monthStr();
  if (!el) return fallback;
  const current = String(el.value || "").trim();
  if (isMonth(current)) return current;
  el.value = fallback;
  const after = String(el.value || "").trim();
  return isMonth(after) ? after : fallback;
}

function normalizeSum(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  return {
    grossExpenseCents: num(o.grossExpenseCents),
    refundCents: num(o.refundCents),
    netExpenseCents: num(o.netExpenseCents),
    grossIncomeCents: num(o.grossIncomeCents),
    netIncomeCents: num(o.netIncomeCents),
    balanceCents: num(o.balanceCents),
    count: num(o.count),
    maxSingleCents: num(o.maxSingleCents),
    refundCount: num(o.refundCount),
  };
}

function placeholder(text, sub) {
  return (
    '<div style="padding:40px 8px;text-align:center">' +
    '<div style="font-size:15px;color:var(--c-sub)">' + esc(text) + "</div>" +
    '<div style="margin-top:6px;font-size:12px;color:var(--c-hint)">' + esc(sub) + "</div>" +
    "</div>"
  );
}

function card(label, value, muted) {
  return (
    '<div style="padding:12px 14px;background:var(--c-surface);border-radius:12px;min-width:0">' +
    '<div style="font-size:12px;color:var(--c-sub)">' + esc(label) + "</div>" +
    '<div style="margin-top:4px;font-size:20px;font-weight:600;line-height:1.2;' +
    NUM + ";overflow-wrap:anywhere;" + (muted ? "color:var(--c-sub);" : "") + '">' +
    esc(value) +
    "</div></div>"
  );
}

function statsHtml(s, today) {
  const refundNote =
    s.refundCents > 0
      ? '<div style="margin-top:4px;font-size:12px;color:var(--c-hint)">' +
        "退款已从净支出中扣除，计入退款发生月</div>"
      : "";
  const dayNote = today
    ? '<div style="margin-top:4px;font-size:12px;color:var(--c-hint)">' +
      "当日支出为今天（" + esc(today.date) + "）的净支出，已扣退款</div>"
    : '<div style="margin-top:4px;font-size:12px;color:var(--c-hint)">当日支出仅在本月显示</div>';
  return (
    '<div style="' + CARD_GRID + '">' +
    card("净支出", money(s.netExpenseCents)) +
    card("净收入", signedMoney(s.netIncomeCents), true) +
    card("结余", signedMoney(s.balanceCents)) +
    card("当日支出", today ? money(today.netExpenseCents) : "—", !today) +
    "</div>" +
    '<div style="margin-top:10px;font-size:12px;color:var(--c-hint);' + NUM + '">' +
    "毛支出 " + esc(fmtMoney(s.grossExpenseCents)) +
    " · 退款 " + esc(fmtMoney(s.refundCents)) +
    " · 毛收入 " + esc(fmtMoney(s.grossIncomeCents)) +
    "</div>" +
    '<div style="margin-top:4px;font-size:12px;color:var(--c-hint);' + NUM + '">' +
    "共 " + esc(String(s.count)) + " 笔" +
    " · 单笔最大 " + esc(fmtMoney(s.maxSingleCents)) +
    " · 退款 " + esc(String(s.refundCount)) + " 笔" +
    "</div>" +
    dayNote +
    refundNote
  );
}

function catRow(entry, budgetCents) {
  const width = sharePercent(entry.share).toFixed(2);
  const budget = num(budgetCents);
  let budgetHtml = "";
  if (budget > 0) {
    const remaining = budget - num(entry.amountCents);
    budgetHtml =
      '<div style="margin-top:3px;font-size:11px;color:' +
      (remaining < 0 ? "var(--c-danger)" : "var(--c-hint)") +
      ';font-variant-numeric:tabular-nums">' +
      "预算 " + esc(fmtMoney(budget)) +
      " · " + (remaining < 0 ? "超支 " : "剩余 ") + esc(fmtMoney(Math.abs(remaining))) +
      "</div>";
  }
  return (
    '<div style="margin-bottom:14px">' +
    '<div style="display:flex;justify-content:space-between;gap:12px;font-size:14px;line-height:1.4">' +
    '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
    esc(entry.name) +
    "</span>" +
    '<span style="flex:none;' + NUM + '">' + esc(fmtMoney(entry.amountCents)) + "</span>" +
    "</div>" +
    '<div style="height:8px;margin:6px 0 4px;border-radius:4px;background:var(--c-surface);overflow:hidden">' +
    '<div style="height:100%;width:' + width + "%;border-radius:4px;background:var(--c-text)\"></div>" +
    "</div>" +
    '<div style="font-size:12px;color:var(--c-hint);' + NUM + '">' +
    esc(pct(entry.share)) + " · " + esc(String(entry.count)) + " 笔" +
    "</div>" +
    budgetHtml +
    "</div>"
  );
}

function categoriesHtml(rawRows, budgets) {
  const budgetMap = budgets && typeof budgets === "object" ? budgets : {};
  const rows = (Array.isArray(rawRows) ? rawRows : [])
    .map((r) => {
      const o = r && typeof r === "object" ? r : {};
      return {
        catL1: String(o.catL1 || ""),
        name: String(o.name || o.catL1 || "未分类"),
        amountCents: num(o.amountCents),
        count: num(o.count),
        share: num(o.share),
      };
    })
    .sort((a, b) => b.amountCents - a.amountCents);

  const head =
    '<div style="font-size:16px;font-weight:600">分类占比</div>' +
    '<div style="margin:2px 0 14px;font-size:12px;color:var(--c-hint)">' +
    "占比按退款前毛支出</div>";

  if (!rows.length) {
    return (
      '<div style="margin-top:24px">' + head +
      '<div style="padding:16px 0;font-size:13px;color:var(--c-hint)">本月没有支出记录</div>' +
      "</div>"
    );
  }
  return (
    '<div style="margin-top:24px">' + head +
    rows.map((row) => catRow(row, budgetMap[row.catL1])).join("") +
    "</div>"
  );
}

function categoryLabel(l1, l2) {
  const cat = CATEGORIES[l1];
  if (!cat) return l1 || "未分类";
  const child = l2 && cat.children ? cat.children[l2] : "";
  return child ? cat.name + " · " + child : cat.name;
}

function toolbarHtml() {
  return (
    '<div class="report-tools">' +
    '<button type="button" data-report-export>导出 Markdown</button>' +
    '<button type="button" data-report-print>打印 / PDF</button>' +
    "</div>"
  );
}

function txRows(records) {
  return records
    .map((record) => {
      const income = record.type === "income";
      const amount = (income ? "+" : "-") + fmtMoney(record.amountCents);
      const payee = String(record.payee || "").trim();
      const note = String(record.note || "").trim();
      const name = payee || categoryLabel(record.catL1, record.catL2);
      return (
        "<tr>" +
        "<td>" + esc(record.date) + "</td>" +
        "<td>" + esc(categoryLabel(record.catL1, record.catL2)) + "</td>" +
        '<td><span class="tx-name">' + esc(name) + "</span>" +
        (note ? '<span class="tx-note">' + esc(note) + "</span>" : "") +
        "</td>" +
        '<td class="tx-amount' + (income ? " income" : "") + '">' + esc(amount) + "</td>" +
        "</tr>"
      );
    })
    .join("");
}

function transactionsHtml(records) {
  if (!records.length) return "";
  return (
    '<details class="report-tx" open>' +
    "<summary>逐笔清单（" + records.length + " 笔）</summary>" +
    '<div class="table-scroll"><table class="tx-table">' +
    "<thead><tr><th>日期</th><th>分类</th><th>去向 / 备注</th><th>金额</th></tr></thead>" +
    "<tbody>" + txRows(records) + "</tbody>" +
    "</table></div></details>"
  );
}

function mdCell(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function buildMarkdown(month, s, cats, records, tags = []) {
  const lines = [];
  lines.push("# 消费清单 " + month, "");
  lines.push("- 净支出：" + money(s.netExpenseCents));
  lines.push("- 净收入：" + signedMoney(s.netIncomeCents));
  lines.push("- 结余：" + signedMoney(s.balanceCents));
  lines.push("- 毛支出：" + money(s.grossExpenseCents));
  lines.push("- 退款：" + money(s.refundCents));
  lines.push("- 毛收入：" + money(s.grossIncomeCents));
  lines.push("- 笔数：" + s.count + " 笔；退款 " + s.refundCount + " 笔；单笔最大 " + money(s.maxSingleCents));
  lines.push("");
  lines.push("## 分类占比（按退款前毛支出）", "");
  lines.push("| 分类 | 金额 | 占比 | 笔数 |");
  lines.push("| --- | ---: | ---: | ---: |");
  for (const row of cats) {
    lines.push("| " + mdCell(row.name) + " | " + money(row.amountCents) + " | " + pct(row.share) + " | " + row.count + " |");
  }
  lines.push("");
  if (tags.length) {
    lines.push("## 标签汇总", "", "| 标签 | 金额 | 笔数 |", "| --- | ---: | ---: |");
    for (const row of tags) {
      lines.push("| #" + mdCell(row.tag) + " | " + money(row.amountCents) + " | " + row.count + " |");
    }
    lines.push("");
  }
  lines.push("## 逐笔清单", "");
  lines.push("| 日期 | 分类 | 去向 / 备注 | 金额 |");
  lines.push("| --- | --- | --- | ---: |");
  for (const record of records) {
    const income = record.type === "income";
    const amount = (income ? "+" : "-") + money(record.amountCents).replace("¥", "¥");
    const payee = String(record.payee || "").trim();
    const note = String(record.note || "").trim();
    const name = payee || categoryLabel(record.catL1, record.catL2);
    const text = note ? name + "（" + note + "）" : name;
    lines.push(
      "| " + mdCell(record.date) + " | " + mdCell(categoryLabel(record.catL1, record.catL2)) +
      " | " + mdCell(text) + " | " + mdCell(amount) + " |"
    );
  }
  lines.push("");
  return lines.join("\n");
}

async function exportMarkdown() {
  if (!currentReport) {
    showToast("没有可导出的月报");
    return;
  }
  const { month, sum, cats, records, tags } = currentReport;
  const text = buildMarkdown(month, sum, cats, records, tags);
  const filename = "消费清单-" + month + ".md";
  const file =
    typeof File === "function"
      ? new File([text], filename, { type: "text/markdown" })
      : null;

  if (typeof window.showSaveFilePicker === "function") {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: "Markdown", accept: { "text/markdown": [".md"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      showToast("已保存到你选择的位置");
      return;
    } catch (err) {
      if (err && err.name === "AbortError") {
        showToast("已取消导出");
        return;
      }
    }
  }

  if (file && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "消费清单", text: "可存储到文件或发送" });
        showToast("已打开分享面板");
        return;
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        showToast("已取消导出");
        return;
      }
    }
  }

  const blob = new Blob([text], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast("已导出到浏览器默认下载目录：" + filename);
}

function annualHtml(data) {
  if (!data || !Array.isArray(data.months)) return "";
  const max = Math.max(1, ...data.months.map((month) => Math.max(0, num(month.netExpenseCents))));
  const rows = data.months
    .map((month) => {
      const value = num(month.netExpenseCents);
      const width = value > 0 ? (value / max) * 100 : 0;
      const label = Number(String(month.month).slice(5, 7)) + "月";
      return (
        '<div class="annual-row">' +
        '<span class="annual-month">' + esc(label) + "</span>" +
        '<span class="annual-track"><i style="width:' + width.toFixed(2) + '%"></i></span>' +
        '<span class="annual-value">' + esc(money(value)) + "</span>" +
        "</div>"
      );
    })
    .join("");
  const t = data.totals || {};
  return (
    '<details class="annual" open>' +
    "<summary>" + esc(String(data.year)) + " 年度总览</summary>" +
    '<div class="annual-total">' +
    "全年净支出 " + esc(money(t.netExpenseCents)) +
    " · 净收入 " + esc(money(t.netIncomeCents)) +
    " · 结余 " + esc(money(t.balanceCents)) +
    "</div>" +
    '<div class="annual-rows">' + rows + "</div>" +
    "</details>"
  );
}

function tagsHtml(rows) {
  if (!Array.isArray(rows) || !rows.length) return "";
  const body = rows
    .map(
      (row) =>
        '<div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid var(--c-line);font-size:13px">' +
        "<span>#" + esc(row.tag) + "</span>" +
        '<span class="' + NUM + '">' + esc(fmtMoney(row.amountCents)) + " · " + esc(String(row.count)) + " 笔</span>" +
        "</div>"
    )
    .join("");
  return (
    '<div style="margin-top:24px">' +
    '<div style="font-size:16px;font-weight:600">标签汇总</div>' +
    '<div style="margin:2px 0 8px;font-size:12px;color:var(--c-hint)">按支出标签；一条记录有多个标签时分别计入</div>' +
    body +
    "</div>"
  );
}

async function render() {
  const root = document.getElementById("report-root");
  if (!root) return;

  const seq = ++renderSeq;
  const month = ensureMonth();
  let sum = null;
  let rows = [];
  let records = [];
  let year = null;
  let budgets = {};
  let tags = [];
  let today = null;

  try {
    const isCurrent = month === monthStr();
    const result = await Promise.all([
      summarize(month),
      categoryBreakdown(month),
      listByMonth(month),
      summarizeYear(month.slice(0, 4)),
      getBudgets(),
      tagBreakdown(month),
      isCurrent ? summarizeDay(todayStr()) : Promise.resolve(null),
    ]);
    sum = result[0];
    rows = result[1];
    records = Array.isArray(result[2]) ? result[2] : [];
    year = result[3];
    budgets = result[4] || {};
    tags = result[5] || [];
    today = result[6];
  } catch (err) {
    if (seq === renderSeq) {
      root.innerHTML = placeholder("月报加载失败，请稍后重试", "数据仍保存在本机浏览器中");
    }
    return;
  }

  if (seq !== renderSeq) return;

  const s = normalizeSum(sum);
  if (s.count === 0) {
    currentReport = null;
    root.innerHTML = placeholder("本月还没有记录", "记一笔后这里会显示净支出、退款与分类占比");
    return;
  }

  currentReport = { month, sum: s, cats: rows, records, tags };
  root.innerHTML =
    toolbarHtml() +
    statsHtml(s, today) +
    categoriesHtml(rows, budgets) +
    tagsHtml(tags) +
    transactionsHtml(records) +
    annualHtml(year);
}

export function init() {
  const monthEl = document.getElementById("report-month");
  if (monthEl) {
    ensureMonth();
    monthEl.addEventListener("change", () => {
      void render();
    });
  }
  document.addEventListener("categories:changed", () => {
    void render();
  });
  const reportRoot = document.getElementById("report-root");
  if (reportRoot) {
    reportRoot.addEventListener("click", (event) => {
      if (event.target.closest("[data-report-export]")) {
        void exportMarkdown();
        return;
      }
      if (event.target.closest("[data-report-print]")) {
        window.print();
      }
    });
  }
  void render();
}

export function refresh() {
  void render();
}
