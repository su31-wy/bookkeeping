// 记账表单：金额 → 类型 → 两级分类 → 日期/去向/备注
// 只依赖 CONTRACT 里的 store API 与 ui-common。
import * as store from "./store.js?v=20261214-3";
import { esc, todayStr, fmtMoney, monthStr, showToast } from "./ui-common.js?v=20261214-3";

const L1_ORDER = ["daily", "ent", "ai", "other", "income"];
const L1_GLYPH = { daily: "日", ent: "娱", ai: "AI", other: "其", income: "收" };
const MAX_INT_DIGITS = 8;

const state = {
  type: "expense",
  catL1: "",
  catL2: "",
  editingId: null,
  channel: "微信",
  saving: false,
};

let el = {};

function byId(id) {
  return document.getElementById(id);
}

function categories() {
  return store.CATEGORIES || {};
}

function catOf(l1) {
  return categories()[l1] || null;
}

/* ---------------- 渲染 ---------------- */

function renderType() {
  if (!el.type) return;
  const income = state.type === "income";
  el.type.querySelectorAll("[data-type]").forEach((btn) => {
    const on = btn.dataset.type === state.type;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  if (el.amountField) el.amountField.classList.toggle("income", income);
  if (el.sign) el.sign.textContent = income ? "+" : "¥";
}

function renderL1() {
  if (!el.l1) return;
  const cats = categories();
  el.l1.innerHTML = L1_ORDER.filter((key) => cats[key])
    .map((key) => {
      const cat = cats[key];
      const active = state.catL1 === key;
      const glyph = L1_GLYPH[key] || String(cat.name || "?").slice(0, 1);
      return (
        `<button type="button" class="cat-item${active ? " active" : ""}" data-l1="${esc(key)}"` +
        ` aria-pressed="${active ? "true" : "false"}">` +
        `<span class="glyph" aria-hidden="true">${esc(glyph)}</span>` +
        `<span class="label">${esc(cat.name)}</span>` +
        `</button>`
      );
    })
    .join("");
}

function renderL2() {
  if (!el.l2) return;
  const cat = catOf(state.catL1);
  if (!cat) {
    el.l2.classList.add("is-empty");
    el.l2.innerHTML = '<span class="cat2-empty">先选一级分类，再选二级分类</span>';
    return;
  }
  el.l2.classList.remove("is-empty");
  const children = cat.children || {};
  const chips = Object.keys(children).map((key) => {
    const active = state.catL2 === key;
    return (
      `<button type="button" class="cat2${active ? " active" : ""}" data-l2="${esc(key)}"` +
      ` aria-pressed="${active ? "true" : "false"}">${esc(children[key])}</button>`
    );
  });
  const noL2 = state.catL2 === "";
  chips.push(
    `<button type="button" class="cat2${noL2 ? " active" : ""}" data-l2=""` +
    ` aria-pressed="${noL2 ? "true" : "false"}">不细分</button>`
  );
  el.l2.innerHTML = chips.join("");
}

function renderPicked() {
  if (!el.picked) return;
  const cat = catOf(state.catL1);
  if (!cat) {
    el.picked.textContent = "未选择";
    el.picked.classList.remove("has");
    return;
  }
  const child = state.catL2 && cat.children ? cat.children[state.catL2] : "";
  el.picked.textContent = child ? `${cat.name} · ${child}` : cat.name;
  el.picked.classList.add("has");
}

function renderAll() {
  renderType();
  renderL1();
  renderL2();
  renderPicked();
}

/* ---------------- 状态修改 ---------------- */

function setType(next) {
  const type = next === "income" ? "income" : "expense";
  state.type = type;
  if (type === "income") {
    // 收入只能挂在 income 一级分类下
    if (state.catL1 !== "income") {
      state.catL1 = "income";
      state.catL2 = "";
    }
  } else if (state.catL1 === "income") {
    state.catL1 = "";
    state.catL2 = "";
  }
  renderAll();
}

function selectL1(key) {
  const cat = catOf(key);
  if (!cat) return;
  state.catL1 = key;
  state.catL2 = "";
  // 分类自带收支属性：点哪个一级分类就切到对应类型
  if (cat.type === "income" || cat.type === "expense") state.type = cat.type;
  renderAll();
}

function selectL2(key) {
  state.catL2 = key || "";
  renderL2();
  renderPicked();
}

/* ---------------- 金额 ---------------- */

function sanitizeAmount(value) {
  let raw = String(value ?? "").replace(/[^\d.]/g, "");
  if (!raw) return "";
  const dot = raw.indexOf(".");
  if (dot !== -1) {
    raw = raw.slice(0, dot + 1) + raw.slice(dot + 1).replace(/\./g, "").slice(0, 2);
  }
  let intPart = raw.split(".")[0] || "";
  const hasDot = raw.includes(".");
  const decPart = hasDot ? raw.split(".")[1] || "" : "";
  intPart = intPart.replace(/^0+(?=\d)/, "").slice(0, MAX_INT_DIGITS) || (raw.startsWith(".") ? "0" : intPart);
  if (intPart === "") intPart = "0";
  return hasDot ? `${intPart}.${decPart}` : intPart;
}

function parseAmountCents(value) {
  const raw = String(value ?? "").replace(/[^\d.]/g, "");
  if (!raw || raw === ".") return NaN;
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

function formatCentsInput(cents) {
  const n = Math.max(0, Math.round(Number(cents) || 0));
  return (n / 100).toFixed(2);
}

function parseTags(value) {
  const seen = new Set();
  const result = [];
  for (const raw of String(value || "").split(/[,，\s]+/)) {
    const tag = raw.trim().slice(0, 12);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
    if (result.length >= 10) break;
  }
  return result;
}

function formatTags(tags) {
  return Array.isArray(tags) ? tags.join(" ") : "";
}

function focusAmount(select) {
  if (!el.amount) return;
  try {
    el.amount.focus({ preventScroll: false });
    if (select) el.amount.select();
  } catch (err) {
    el.amount.focus();
    if (select) el.amount.select();
  }
}

/* ---------------- 首页本月概览 ---------------- */

function signedMoney(cents) {
  const n = Number(cents) || 0;
  return n < 0 ? "-" + fmtMoney(-n) : fmtMoney(n);
}

async function loadHomeSummary() {
  const expense = byId("home-expense");
  const income = byId("home-income");
  const balance = byId("home-balance");
  if (!expense || !income || !balance) return;
  try {
    const sum = await store.summarize(monthStr());
    expense.textContent = signedMoney(sum.netExpenseCents);
    income.textContent = signedMoney(sum.netIncomeCents);
    balance.textContent = signedMoney(sum.balanceCents);
  } catch (err) {
    console.warn("[record] 读取首页概览失败", err);
    expense.textContent = "—";
    income.textContent = "—";
    balance.textContent = "—";
  }
}

/* ---------------- 快捷模板 ---------------- */

let templateCache = [];
let templateRenderSeq = 0;

function templateChip(tpl) {
  const cat = catOf(tpl.catL1);
  const child = cat && tpl.catL2 && cat.children ? cat.children[tpl.catL2] : "";
  const hint = [cat ? cat.name : "", child].filter(Boolean).join(" · ");
  return (
    `<button type="button" class="tpl-chip" data-tpl="${esc(tpl.id)}"` +
    ` aria-label="用模板 ${esc(tpl.label)} 选择分类">` +
    `<span class="tpl-chip-main">` +
    `<span class="tpl-chip-label">${esc(tpl.label)}</span>` +
    `</span>` +
    (hint ? `<span class="tpl-chip-hint">${esc(hint)}</span>` : "") +
    `</button>`
  );
}

async function renderTemplates() {
  const bar = el.templateBar;
  if (!bar) return;
  const seq = ++templateRenderSeq;
  if (state.editingId) {
    bar.hidden = true;
    return;
  }
  let list = [];
  try {
    if (typeof store.listTemplates === "function") list = await store.listTemplates();
  } catch (err) {
    console.warn("[record] 读取快捷模板失败", err);
  }
  if (seq !== templateRenderSeq) return;
  templateCache = Array.isArray(list) ? list.filter((tpl) => tpl && tpl.id) : [];
  if (!templateCache.length) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  bar.hidden = false;
  bar.innerHTML = templateCache.map(templateChip).join("");
}

function applyTemplate(tplId) {
  const key = String(tplId ?? "");
  const tpl = templateCache.find((item) => String(item.id) === key);
  if (!tpl) return;
  const cat = catOf(tpl.catL1);
  if (!cat) {
    showToast("模板分类已失效");
    return;
  }
  state.type = cat.type === "income" ? "income" : "expense";
  state.catL1 = tpl.catL1;
  state.catL2 = cat.children && tpl.catL2 && cat.children[tpl.catL2] ? tpl.catL2 : "";
  renderAll();
  focusAmount(false);
  const child = state.catL2 && cat.children ? cat.children[state.catL2] : "";
  showToast("已选：" + cat.name + (child ? " · " + child : ""));
}


/* ---------------- 表单复位 ---------------- */

function resetForm({ keepType = true, keepCat = true } = {}) {
  state.editingId = null;
  state.channel = "微信";
  if (!keepType) state.type = "expense";
  if (!keepCat) {
    state.catL1 = "";
    state.catL2 = "";
  }
  if (el.amount) el.amount.value = "";
  if (el.payee) el.payee.value = "";
  if (el.note) el.note.value = "";
  if (el.tags) el.tags.value = "";
  if (el.date) el.date.value = todayStr();
  if (el.title) el.title.textContent = "记一笔";
  if (el.save) {
    el.save.textContent = "保存";
    el.save.disabled = false;
  }
  if (el.cancel) el.cancel.hidden = true;
  renderAll();
  void renderTemplates();
}

/* ---------------- 保存 ---------------- */

async function onSubmit(event) {
  event.preventDefault();
  if (state.saving) return;

  const cents = parseAmountCents(el.amount ? el.amount.value : "");
  if (!Number.isFinite(cents) || cents <= 0) {
    showToast("请输入大于 0 的金额");
    focusAmount(true);
    return;
  }
  if (!state.catL1 || !catOf(state.catL1)) {
    showToast("请选择分类");
    return;
  }

  const date = (el.date && el.date.value) || todayStr();
  const payload = {
    date,
    month: date.slice(0, 7),
    type: state.type,
    amountCents: cents,
    catL1: state.catL1,
    catL2: state.catL2 || "",
    payee: el.payee ? el.payee.value.trim() : "",
    channel: state.channel || "微信",
    note: el.note ? el.note.value.trim() : "",
    tags: parseTags(el.tags ? el.tags.value : ""),
  };
  const editingId = state.editingId;

  state.saving = true;
  if (el.save) {
    el.save.disabled = true;
    el.save.textContent = "保存中…";
  }

  try {
    if (editingId) {
      await store.updateRecord(editingId, payload);
    } else {
      await store.addRecord(payload);
    }
    resetForm({ keepType: true, keepCat: false });
    showToast(editingId ? "已修改" : "已记录");
    focusAmount(true);
    document.dispatchEvent(new CustomEvent("records:changed"));
  } catch (err) {
    console.error("[record] 保存失败", err);
    showToast("保存失败，请重试");
  } finally {
    state.saving = false;
    if (el.save) {
      el.save.disabled = false;
      el.save.textContent = state.editingId ? "保存修改" : "保存";
    }
  }
}

/* ---------------- 对外 ---------------- */

export function init() {
  const form = byId("record-form");
  if (!form) {
    console.error("[record] 缺少 #record-form");
    return;
  }
  el = {
    form,
    amountField: byId("amount-field"),
    sign: byId("record-sign"),
    amount: byId("record-amount"),
    type: byId("record-type"),
    l1: byId("cat-l1"),
    l2: byId("cat-l2"),
    picked: byId("cat-picked"),
    date: byId("record-date"),
    payee: byId("record-payee"),
    note: byId("record-note"),
    tags: byId("record-tags"),
    title: byId("record-title"),
    save: byId("record-save"),
    cancel: byId("record-cancel"),
    templateBar: byId("template-bar"),
  };
  if (!el.amount || !el.type || !el.l1 || !el.l2 || !el.date || !el.save) {
    console.error("[record] 记账表单 DOM 不完整");
    return;
  }

  el.type.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-type]");
    if (!btn) return;
    setType(btn.dataset.type);
  });
  el.l1.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-l1]");
    if (!btn) return;
    selectL1(btn.dataset.l1);
  });
  el.l2.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-l2]");
    if (!btn) return;
    selectL2(btn.dataset.l2);
  });
  el.amount.addEventListener("input", () => {
    el.amount.value = sanitizeAmount(el.amount.value);
  });
  form.addEventListener("submit", onSubmit);
  if (el.cancel) {
    el.cancel.addEventListener("click", () => {
      resetForm({ keepType: false, keepCat: false });
      focusAmount(true);
    });
  }

  // 快捷模板：点 chip 只选择分类，金额仍手动输入
  if (el.templateBar) {
    el.templateBar.addEventListener("click", (event) => {
      const chip = event.target.closest("[data-tpl]");
      if (!chip) return;
      applyTemplate(chip.dataset.tpl);
    });
  }
  document.addEventListener("templates:changed", () => {
    void renderTemplates();
  });
  document.addEventListener("categories:changed", () => {
    if (state.catL1 && !catOf(state.catL1)) {
      state.catL1 = "";
      state.catL2 = "";
    } else if (state.catL1 && state.catL2) {
      const cat = catOf(state.catL1);
      if (!cat || !cat.children || !cat.children[state.catL2]) state.catL2 = "";
    }
    renderAll();
    void renderTemplates();
  });

  resetForm({ keepType: false, keepCat: false });
  void loadHomeSummary();
  void renderTemplates();
  document.addEventListener("records:changed", () => {
    void loadHomeSummary();
  });
  setTimeout(() => focusAmount(false), 60);
}

export function refresh() {
  if (!el.form) return;
  if (el.date && !el.date.value) el.date.value = todayStr();
  renderAll();
  void loadHomeSummary();
  void renderTemplates();
  const view = byId("view-record");
  if (view && view.classList.contains("active")) focusAmount(false);
}

export function loadForEdit(record) {
  if (!record || !record.id) return;
  const cats = categories();
  const type = record.type === "income" ? "income" : "expense";

  let l1 = record.catL1 && cats[record.catL1] ? record.catL1 : "";
  if (l1 && cats[l1].type !== type) l1 = "";
  if (!l1 && type === "income") l1 = "income";

  const cat = l1 ? cats[l1] : null;
  const l2 = cat && record.catL2 && cat.children && cat.children[record.catL2] ? record.catL2 : "";

  state.editingId = record.id;
  state.type = type;
  state.channel = record.channel || "微信";
  state.catL1 = l1;
  state.catL2 = l2;

  if (el.amount) el.amount.value = formatCentsInput(record.amountCents);
  if (el.date) el.date.value = record.date || todayStr();
  if (el.payee) el.payee.value = record.payee || "";
  if (el.note) el.note.value = record.note || "";
  if (el.tags) el.tags.value = formatTags(record.tags);
  if (el.title) el.title.textContent = "修改记录";
  if (el.save) {
    el.save.textContent = "保存修改";
    el.save.disabled = false;
  }
  if (el.cancel) el.cancel.hidden = false;

  renderAll();
  void renderTemplates();
  requestAnimationFrame(() => focusAmount(true));
}
