// 明细：按月拉取，按日分组 + 小计；每行「⋯」菜单 = 修改 / 撤销（3 秒恢复）
import * as store from "./store.js?v=20261214-3";
import { esc, fmtMoney, monthStr, showToast } from "./ui-common.js?v=20261214-3";

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

let el = {};
let cache = [];
let openId = null;
let seq = 0;
let ready = false;
const filters = { l1: "", type: "", keyword: "" };

function byId(id) {
  return document.getElementById(id);
}

function categories() {
  return store.CATEGORIES || {};
}

/* ---------------- 格式化 ---------------- */

function parseDate(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ""));
  if (!match) return null;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function dayLabel(dateStr) {
  const d = parseDate(dateStr);
  if (!d) return String(dateStr || "");
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today - target) / 86400000);
  if (diff === 0) return "今天";
  if (diff === 1) return "昨天";
  const year = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}年` : "";
  return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()]}`;
}

function monthLabel(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ""));
  if (!match) return "";
  return `${Number(match[1])}年${Number(match[2])}月`;
}

/* ---------------- 渲染 ---------------- */

function groupByDay(records) {
  const groups = new Map();
  for (const record of records) {
    const key = record.date || "";
    let group = groups.get(key);
    if (!group) {
      group = { date: key, expense: 0, income: 0, items: [] };
      groups.set(key, group);
    }
    group.items.push(record);
    if (record.type === "income") group.income += Number(record.amountCents) || 0;
    else group.expense += Number(record.amountCents) || 0;
  }
  return Array.from(groups.values());
}

function rowHtml(record) {
  const cats = categories();
  const cat = cats[record.catL1];
  const l1Name = (cat && cat.name) || record.catL1 || "未分类";
  const l2Name = record.catL2 && cat && cat.children ? cat.children[record.catL2] || "" : "";
  const payee = String(record.payee || "").trim();
  const title = payee || l2Name || l1Name;
  const catText = l2Name ? `${l1Name} · ${l2Name}` : l1Name;
  const note = String(record.note || "").trim();
  const sub = note ? `${catText} · ${note}` : catText;
  const tags = Array.isArray(record.tags)
    ? record.tags.map((tag) => String(tag || "").trim()).filter(Boolean)
    : [];
  const tagHtml = tags.length
    ? '<div class="rec-tags">' +
      tags.map((tag) => "<span>#" + esc(tag) + "</span>").join("") +
      "</div>"
    : "";
  const income = record.type === "income";
  const amountText = `${income ? "+" : "-"}${fmtMoney(record.amountCents)}`;
  const id = esc(record.id);
  return (
    `<div class="rec-row" data-id="${id}">` +
    `<div class="rec-main">` +
    `<div class="rec-title">${esc(title)}</div>` +
    `<div class="rec-sub">${esc(sub)}</div>` +
    tagHtml +
    `</div>` +
    `<div class="rec-amount${income ? " income" : ""}">${esc(amountText)}</div>` +
    `<button type="button" class="row-more" data-more="${id}" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false">⋯</button>` +
    `<div class="rec-menu" role="menu">` +
    `<button type="button" role="menuitem" data-action="edit" data-id="${id}">修改</button>` +
    `<button type="button" role="menuitem" class="danger" data-action="undo" data-id="${id}">撤销</button>` +
    `</div>` +
    `</div>`
  );
}

function dayHtml(group) {
  const sums = [];
  if (group.expense) sums.push(`<span class="day-sum">-${fmtMoney(group.expense)}</span>`);
  if (group.income) sums.push(`<span class="day-sum income">+${fmtMoney(group.income)}</span>`);
  return (
    `<div class="day-group">` +
    `<div class="day-head">` +
    `<span class="day-date">${esc(dayLabel(group.date))}</span>` +
    `<span class="day-sums">${sums.join("")}</span>` +
    `</div>` +
    group.items.map(rowHtml).join("") +
    `</div>`
  );
}

function updateTotal(records) {
  if (!el.total) return;
  if (!records.length) {
    el.total.textContent = "";
    return;
  }
  let expense = 0;
  let income = 0;
  for (const record of records) {
    if (record.type === "income") income += Number(record.amountCents) || 0;
    else expense += Number(record.amountCents) || 0;
  }
  el.total.innerHTML =
    `支出 -${fmtMoney(expense)}` +
    (income ? ` · 收入 <span class="income">+${fmtMoney(income)}</span>` : "");
}

function hasActiveFilters() {
  return !!(filters.l1 || filters.type || filters.keyword);
}

function applyFilters(records) {
  const kw = filters.keyword.toLowerCase();
  return records.filter((record) => {
    if (filters.l1 && record.catL1 !== filters.l1) return false;
    if (filters.type && record.type !== filters.type) return false;
    if (kw) {
      const tags = Array.isArray(record.tags) ? record.tags.join(" ") : "";
      const hay = (String(record.payee || "") + " " + String(record.note || "") + " " + tags).toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

function readFilters() {
  filters.l1 = el.l1 ? el.l1.value : "";
  filters.type = el.type ? el.type.value : "";
  filters.keyword = el.keyword ? String(el.keyword.value || "").trim() : "";
}

function populateFilterL1() {
  const sel = el.l1;
  if (!sel) return;
  const cats = categories();
  const keys = Object.keys(cats);
  // 字典异常时保留 HTML 里的静态选项，避免下拉变空
  if (!keys.length) return;
  sel.innerHTML =
    '<option value="">全部分类</option>' +
    keys
      .map((key) => '<option value="' + esc(key) + '">' + esc(cats[key].name) + "</option>")
      .join("");
}

function render(records, month, failed, active) {
  if (!el.root) return;
  if (failed) {
    el.root.innerHTML = '<div class="empty">读取失败，请刷新重试</div>';
    updateTotal([]);
    return;
  }
  if (!records.length) {
    el.root.innerHTML = active
      ? '<div class="empty">没有符合条件的记录<span class="empty-sub">试试清除筛选</span></div>'
      : '<div class="empty">' + esc(monthLabel(month)) + '还没有记录' +
        '<span class="empty-sub">去「记账」记第一笔</span></div>';
    updateTotal([]);
    return;
  }
  el.root.innerHTML = groupByDay(records).map(dayHtml).join("");
  updateTotal(records);
}

function renderFiltered(month) {
  if (hasActiveFilters() && el.panel) el.panel.open = true;
  render(applyFilters(cache), month, false, hasActiveFilters());
}

/* ---------------- 菜单 ---------------- */

function findRow(id) {
  if (!el.root) return null;
  const rows = el.root.querySelectorAll(".rec-row");
  for (const row of rows) {
    if (row.dataset.id === id) return row;
  }
  return null;
}

function setOpen(row, open) {
  if (!row) return;
  row.classList.toggle("menu-open", open);
  const btn = row.querySelector("[data-more]");
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function closeMenu() {
  if (!el.root) return;
  el.root.querySelectorAll(".rec-row.menu-open").forEach((row) => setOpen(row, false));
  openId = null;
}

function toggleMenu(id) {
  if (!el.root) return;
  el.root.querySelectorAll(".rec-row.menu-open").forEach((row) => {
    if (row.dataset.id !== id) setOpen(row, false);
  });
  const row = findRow(id);
  if (!row) return;
  const open = !row.classList.contains("menu-open");
  setOpen(row, open);
  openId = open ? id : null;
  if (!open) return;
  // 菜单贴近屏幕底部时向上展开
  const menu = row.querySelector(".rec-menu");
  if (menu) {
    row.classList.remove("menu-up");
    const rect = menu.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 12) row.classList.add("menu-up");
  }
}

/* ---------------- 动作 ---------------- */

function emitEdit(record) {
  document.dispatchEvent(new CustomEvent("record:edit", { detail: record }));
}

function notifyChanged() {
  document.dispatchEvent(new CustomEvent("records:changed"));
}

function undo(record) {
  closeMenu();
  store
    .softRemove(record.id)
    .then(() => {
      fetchAndRender();
      notifyChanged();
      showToast(
        "已撤销",
        "恢复",
        () => {
          store
            .restoreRecord(record.id)
            .then(() => {
              fetchAndRender();
              notifyChanged();
            })
            .catch((err) => {
              console.error("[list] 恢复失败", err);
              showToast("恢复失败");
            });
        },
        3000
      );
    })
    .catch((err) => {
      console.error("[list] 撤销失败", err);
      showToast("撤销失败");
    });
}

function onClick(event) {
  const more = event.target.closest("[data-more]");
  if (more) {
    event.preventDefault();
    event.stopPropagation();
    toggleMenu(more.dataset.more);
    return;
  }
  const action = event.target.closest("[data-action]");
  if (action) {
    event.preventDefault();
    event.stopPropagation();
    const record = cache.find((item) => item.id === action.dataset.id);
    if (!record) return;
    if (action.dataset.action === "edit") {
      closeMenu();
      emitEdit(record);
    } else if (action.dataset.action === "undo") {
      undo(record);
    }
    return;
  }
  const row = event.target.closest(".rec-row");
  if (row) {
    const record = cache.find((item) => item.id === row.dataset.id);
    if (record) {
      closeMenu();
      emitEdit(record);
    }
  }
}

function onDocClick(event) {
  if (!openId) return;
  if (event.target.closest(".rec-menu") || event.target.closest("[data-more]")) return;
  closeMenu();
}

function applyFilterNow() {
  readFilters();
  closeMenu();
  renderFiltered(el.month.value || monthStr());
}

function resetFilterControls() {
  if (el.l1) {
    el.l1.value = "";
    el.l1.selectedIndex = 0;
  }
  if (el.type) {
    el.type.value = "";
    el.type.selectedIndex = 0;
  }
  if (el.keyword) el.keyword.value = "";
  readFilters();
}

function clearFilters() {
  resetFilterControls();
  closeMenu();
  renderFiltered(el.month.value || monthStr());
}

/* ---------------- 对外 ---------------- */

function fetchAndRender() {
  if (!el.root) return;
  const month = el.month.value || monthStr();
  el.month.value = month;
  const mySeq = ++seq;
  closeMenu();
  Promise.resolve()
    .then(() => store.listByMonth(month))
    .then((records) => {
      if (mySeq !== seq) return;
      cache = Array.isArray(records) ? records : [];
      renderFiltered(month);
    })
    .catch((err) => {
      if (mySeq !== seq) return;
      console.error("[list] 读取明细失败", err);
      cache = [];
      render([], month, true, false);
    });
}

export function init() {
  if (ready) {
    fetchAndRender();
    return;
  }
  const month = byId("list-month");
  const root = byId("list-root");
  if (!month || !root) {
    console.error("[list] 缺少 #list-month / #list-root");
    return;
  }
  el = {
    month,
    root,
    total: byId("list-total"),
    l1: byId("filter-l1"),
    type: byId("filter-type"),
    keyword: byId("filter-keyword"),
    apply: byId("filter-apply"),
    clear: byId("filter-clear"),
    panel: byId("filter-panel"),
  };
  if (!el.month.value) el.month.value = monthStr();
  populateFilterL1();
  resetFilterControls();

  el.month.addEventListener("change", () => {
    resetFilterControls();
    closeMenu();
    fetchAndRender();
  });
  if (el.apply) el.apply.addEventListener("click", applyFilterNow);
  if (el.keyword) {
    el.keyword.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      applyFilterNow();
    });
  }
  if (el.clear) el.clear.addEventListener("click", clearFilters);
  document.addEventListener("categories:changed", () => {
    populateFilterL1();
    if (el.l1) {
      const has = Array.from(el.l1.options).some((opt) => opt.value === filters.l1);
      if (has) el.l1.value = filters.l1;
      else {
        filters.l1 = "";
        el.l1.value = "";
      }
    }
    renderFiltered(el.month.value || monthStr());
  });
  el.root.addEventListener("click", onClick);
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
  });
  window.addEventListener("scroll", closeMenu, { passive: true });
  ready = true;
  fetchAndRender();
}

export function refresh() {
  resetFilterControls();
  fetchAndRender();
}
