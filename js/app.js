// 应用外壳：导航、启动、跨模块事件
// 只依赖 CONTRACT 规定的 DOM 与模块导出。
import { showToast } from "./ui-common.js?v=20261214-3";

const VIEW_NAMES = ["record", "list", "report", "settings"];
const VIEW_TITLES = { record: "记账", list: "明细", report: "报表", settings: "设置" };

const modules = {};
let currentView = "record";
let settingsBtn = null;
let titleEl = null;

function byId(id) {
  return document.getElementById(id);
}

/* ---------------- 视图切换 ---------------- */

async function refreshView(name) {
  const mod = modules[name];
  if (!mod || typeof mod.refresh !== "function") return;
  try {
    await mod.refresh();
  } catch (err) {
    console.error(`[app] ${name}.refresh 失败`, err);
  }
}

async function showView(name) {
  const view = VIEW_NAMES.includes(name) ? name : "record";
  currentView = view;

  VIEW_NAMES.forEach((key) => {
    const section = byId("view-" + key);
    if (section) section.classList.toggle("active", key === view);
  });

  document.querySelectorAll(".tabbar button[data-view]").forEach((btn) => {
    const on = btn.dataset.view === view;
    btn.classList.toggle("active", on);
    if (on) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });

  if (titleEl) titleEl.textContent = VIEW_TITLES[view] || "记账";
  if (settingsBtn) {
    const inSettings = view === "settings";
    settingsBtn.textContent = inSettings ? "完成" : "设置";
    settingsBtn.setAttribute("aria-label", inSettings ? "返回记账" : "打开设置");
  }

  await refreshView(view);
  try {
    window.scrollTo(0, 0);
  } catch (err) {
    /* 忽略滚动失败 */
  }
}

/* ---------------- 模块加载 ---------------- */

function markUnavailable(name) {
  const section = byId("view-" + name);
  if (!section || section.querySelector(".module-error")) return;
  const hint = document.createElement("p");
  hint.className = "empty module-error";
  hint.textContent = "该页暂时不可用";
  section.appendChild(hint);
}

async function loadModule(name, path) {
  try {
    const mod = await import(path);
    modules[name] = mod;
    if (typeof mod.init === "function") await mod.init();
    return true;
  } catch (err) {
    console.error(`[app] 模块 ${name}（${path}）加载失败`, err);
    markUnavailable(name);
    return false;
  }
}

/* ---------------- 事件 ---------------- */

function bindChrome() {
  settingsBtn = byId("open-settings");
  titleEl = byId("app-title");

  document.querySelectorAll(".tabbar button[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      showView(btn.dataset.view);
    });
  });

  if (settingsBtn) {
    settingsBtn.addEventListener("click", () => {
      showView(currentView === "settings" ? "record" : "settings");
    });
  }
}

let changePending = false;

function onRecordsChanged() {
  if (changePending) return;
  changePending = true;
  Promise.resolve().then(async () => {
    changePending = false;
    for (const name of VIEW_NAMES) {
      // 当前页由触发方自己刷新，避免重复渲染
      if (name === currentView || name === "settings") continue;
      await refreshView(name);
    }
  });
}

function bindEvents() {
  document.addEventListener("record:edit", (event) => {
    const record = event.detail;
    if (!record) return;
    const mod = modules.record;
    if (!mod || typeof mod.loadForEdit !== "function") {
      showToast("编辑功能暂不可用");
      return;
    }
    try {
      mod.loadForEdit(record);
      showView("record");
    } catch (err) {
      console.error("[app] 载入记录失败", err);
      showToast("载入失败");
    }
  });

  document.addEventListener("records:changed", onRecordsChanged);
}

/* ---------------- 启动 ---------------- */

async function boot() {
  bindChrome();
  bindEvents();
  await showView("record");

  try {
    const db = await import("./db.js?v=20261214-3");
    const store = await import("./store.js?v=20261214-3");
    await db.initDB();
    await store.initCategories();
  } catch (err) {
    console.error("[app] 数据库/分类初始化失败", err);
    showToast("数据存储不可用");
  }

  await Promise.all([
    loadModule("record", "./ui-record.js?v=20261214-3"),
    loadModule("list", "./ui-list.js?v=20261214-3"),
    loadModule("report", "./ui-report.js?v=20261214-3"),
    loadModule("settings", "./ui-settings.js?v=20261214-3"),
  ]);

  await refreshView(currentView);
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.warn("[app] Service Worker 注册失败", err);
    });
  });
}

boot().catch((err) => {
  console.error("[app] 启动失败", err);
  const active = document.querySelector(".view.active");
  if (!active) {
    const views = byId("views");
    if (views) {
      views.innerHTML =
        '<p class="empty">页面加载失败，请刷新重试</p>';
    }
  }
  showToast("页面加载失败");
});
