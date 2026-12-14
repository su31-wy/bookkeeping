/**
 * 设置（ui-settings.js）
 * 只读：#settings-root（内容容器）。
 * 依赖：store.exportAll / importAll / clearAll / summarize；ui-common 的 showToast / todayStr / monthStr。
 */

import { summarize, exportAll, importAll, clearAll } from "./store.js?v=20261214-3";
import * as store from "./store.js?v=20261214-3";
import { showToast, todayStr, monthStr, esc } from "./ui-common.js?v=20261214-3";

const BTN =
  "display:block;width:100%;height:44px;padding:0 14px;border:1px solid var(--c-line);" +
  "border-radius:12px;background:var(--c-surface);font-size:15px;color:var(--c-text)";

let busy = false;

function errText(err) {
  return err && err.message ? err.message : "未知错误";
}

function setDisabled(root, disabled) {
  root.querySelectorAll("[data-act]").forEach((btn) => {
    btn.disabled = disabled;
  });
}

function setStat(root, key, text) {
  const el = root.querySelector('[data-stat="' + key + '"]');
  if (el) el.textContent = text;
}

function build(root) {
  root.innerHTML =
    '<section style="border:1px solid var(--c-line);border-radius:12px;padding:4px 16px">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:11px 0">' +
    '<span style="font-size:14px;color:var(--c-sub)">总记录数</span>' +
    '<span data-stat="total" style="font-size:14px;font-weight:600;font-variant-numeric:tabular-nums">—</span>' +
    "</div>" +
    '<div style="height:1px;background:var(--c-line)"></div>' +
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:11px 0">' +
    '<span style="font-size:14px;color:var(--c-sub)">本月记录数<span data-stat="month-label" style="color:var(--c-hint)"></span></span>' +
    '<span data-stat="month" style="font-size:14px;font-weight:600;font-variant-numeric:tabular-nums">—</span>' +
    "</div></section>" +
    '<section style="margin-top:16px;display:flex;align-items:center;justify-content:space-between;gap:12px">' +
    '<h2 style="margin:0;font-size:15px;font-weight:600">外观</h2>' +
    '<select data-theme style="border:1px solid var(--c-line);border-radius:8px;background:var(--c-surface);padding:8px 10px;font-size:14px">' +
    '<option value="auto">跟随系统</option>' +
    '<option value="light">浅色</option>' +
    '<option value="dark">深色</option>' +
    "</select>" +
    "</section>" +
    '<section style="margin-top:24px">' +
    '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 8px">' +
    '<h2 style="margin:0;font-size:15px;font-weight:600">分类管理</h2>' +
    '<span style="font-size:12px;color:var(--c-hint)">一级固定，二级可增删改名</span>' +
    "</div>" +
    '<div data-cat-list style="border:1px solid var(--c-line);border-radius:12px;padding:0 14px"></div>' +
    '<form data-cat-form autocomplete="off" novalidate style="margin-top:12px;display:flex;flex-direction:column;gap:10px;border:1px solid var(--c-line);border-radius:12px;padding:6px 14px 14px">' +
    '<div class="field"><label for="cat-add-l1">一级</label>' +
    '<select id="cat-add-l1" data-cat-add-l1 style="flex:1;min-width:0;border:0;background:transparent;font-size:16px;padding:6px 0"></select></div>' +
    '<div class="field"><label for="cat-add-name">新二级</label>' +
    '<input id="cat-add-name" data-cat-add-name type="text" maxlength="20" placeholder="如 咖啡"></div>' +
    '<button type="submit" data-cat-add-btn class="btn primary" style="flex:none;width:100%;margin-top:4px">添加二级分类</button>' +
    "</form>" +
    '<p style="margin-top:10px;font-size:12px;line-height:1.6;color:var(--c-hint)">' +
    "改名只改显示名，历史账目和模板会跟着变；被账目或模板引用的二级分类不能删除。" +
    "</p>" +
    "</section>" +
    '<section style="margin-top:24px">' +
    '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 8px">' +
    '<h2 style="margin:0;font-size:15px;font-weight:600">月度预算</h2>' +
    '<span style="font-size:12px;color:var(--c-hint)">留空表示不设</span>' +
    "</div>" +
    '<div data-budget-list style="border:1px solid var(--c-line);border-radius:12px;padding:0 14px"></div>' +
    '<button type="button" data-budget-save class="btn primary" style="width:100%;margin-top:10px">保存预算</button>' +
    '<p style="margin-top:10px;font-size:12px;line-height:1.6;color:var(--c-hint)">' +
    "预算只提示，不阻止记账；按一级分类的毛支出计算。" +
    "</p>" +
    "</section>" +
    '<div style="margin-top:20px;display:flex;flex-direction:column;gap:10px">' +
    '<button type="button" data-act="export" style="' + BTN + '">导出 JSON 备份</button>' +
    '<button type="button" data-act="import" style="' + BTN + '">导入 JSON 备份</button>' +
    '<div class="field" style="border:0;padding:2px 0"><label for="import-mode">导入方式</label>' +
    '<select id="import-mode" data-import-mode style="flex:1;min-width:0;border:1px solid var(--c-line);border-radius:8px;background:var(--c-surface);padding:8px 10px;font-size:14px">' +
    '<option value="merge">合并（相同 id 跳过，新增追加）</option>' +
    '<option value="overwrite">覆盖（先清空当前记录）</option>' +
    "</select></div>" +
    '<button type="button" data-act="clear" style="' + BTN +
    ";color:var(--c-danger)\">清空全部记录</button>" +
    '<input type="file" accept=".json,application/json" hidden data-import-file>' +
    "</div>" +
    '<p style="margin-top:16px;font-size:12px;line-height:1.6;color:var(--c-hint)">' +
    "数据只保存在本机浏览器，不上传服务器。导出的 JSON 可用于换设备或长期备份；导出时会优先让你选择保存位置，不支持时会下载到浏览器默认目录。导入会覆盖当前数据。" +
    "</p>" +
    '<section style="margin-top:24px">' +
    '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 8px">' +
    '<h2 style="margin:0;font-size:15px;font-weight:600">快捷模板</h2>' +
    '<span style="font-size:12px;color:var(--c-hint)">点一下只选分类</span>' +
    "</div>" +
    '<div data-tpl-list style="border:1px solid var(--c-line);border-radius:12px;padding:0 14px"></div>' +
    '<form data-tpl-form autocomplete="off" novalidate style="margin-top:12px;display:flex;flex-direction:column;gap:10px;border:1px solid var(--c-line);border-radius:12px;padding:6px 14px 14px">' +
    '<div class="field"><label for="tpl-name">名称</label>' +
    '<select id="tpl-name" data-tpl-name style="flex:1;min-width:0;border:0;background:transparent;font-size:16px;padding:6px 0"></select></div>' +
    '<div data-tpl-custom hidden>' +
    '<div class="field"><label for="tpl-custom-name">自定义</label>' +
    '<input id="tpl-custom-name" data-tpl-custom-name type="text" maxlength="20" placeholder="新名称"></div>' +
    '<div class="field"><label for="tpl-l1">一级</label>' +
    '<select id="tpl-l1" data-tpl-l1 style="flex:1;min-width:0;border:0;background:transparent;font-size:16px;padding:6px 0"></select></div>' +
    '<div class="field"><label for="tpl-l2">二级</label>' +
    '<select id="tpl-l2" data-tpl-l2 style="flex:1;min-width:0;border:0;background:transparent;font-size:16px;padding:6px 0"></select></div>' +
    "</div>" +
    '<button type="submit" data-tpl-add class="btn primary" style="flex:none;width:100%;margin-top:4px">添加模板</button>' +
    "</form>" +
    '<p style="margin-top:10px;font-size:12px;line-height:1.6;color:var(--c-hint)">' +
    "模板只保存名称和分类；记账页点一下只选择分类，金额和收支仍手动输入。" +
    "</p>" +
    "</section>";

  const fileInput = root.querySelector("[data-import-file]");
  root.querySelector('[data-act="export"]').addEventListener("click", () => {
    void doExport(root);
  });
  root.querySelector('[data-act="import"]').addEventListener("click", () => {
    if (!busy && fileInput) fileInput.click();
  });
  fileInput.addEventListener("change", (event) => {
    void doImport(root, event.target);
  });
  root.querySelector('[data-act="clear"]').addEventListener("click", () => {
    void doClear(root);
  });

  bindTemplates(root);
  bindCategories(root);
  bindTheme(root);
  bindBudget(root);
}

function ensureBuilt() {
  const root = document.getElementById("settings-root");
  if (!root) return null;
  if (
    !root.querySelector('[data-stat="total"]') ||
    !root.querySelector("[data-cat-list]") ||
    !root.querySelector("[data-budget-list]")
  ) {
    build(root);
  }
  return root;
}

async function updateStats(root) {
  setStat(root, "month-label", "（" + monthStr() + "）");
  try {
    const result = await Promise.all([exportAll(), summarize(monthStr())]);
    const backup = result[0];
    const sum = result[1];
    const records = backup && Array.isArray(backup.records) ? backup.records : [];
    setStat(root, "total", records.length + " 条");
    setStat(root, "month", (sum ? Number(sum.count) || 0 : 0) + " 条");
  } catch (err) {
    setStat(root, "total", "—");
    setStat(root, "month", "—");
  }
}

async function withBusy(root, task) {
  if (busy) return;
  busy = true;
  setDisabled(root, true);
  try {
    await task();
  } finally {
    busy = false;
    setDisabled(root, false);
  }
}

function backupFilename() {
  return "记账备份-" + todayStr() + ".json";
}

function makeShareFile(json, filename) {
  if (typeof File !== "function") return null;
  try {
    return new File([json], filename, { type: "application/json" });
  } catch (_err) {
    return null;
  }
}

function fallbackDownload(json, filename) {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function saveBackup(backup) {
  const json = JSON.stringify(backup, null, 2);
  const filename = backupFilename();

  // 1) 桌面 Chrome/Edge：系统文件选择器，自选目录和文件名
  if (typeof window.showSaveFilePicker === "function") {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: "JSON 备份", accept: { "application/json": [".json"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      showToast("已保存到你选择的位置");
      return;
    } catch (err) {
      if (err && err.name === "AbortError") {
        showToast("已取消导出");
        return;
      }
      // 浏览器拒绝或环境不支持，继续尝试分享面板
    }
  }

  // 2) iOS/Android：系统分享面板，可“存储到文件”并自选文件夹
  const file = makeShareFile(json, filename);
  if (file && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: "记账备份",
          text: "选择「存储到文件」可以自选保存位置",
        });
        showToast("已打开分享面板，可自选保存位置");
        return;
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        showToast("已取消导出");
        return;
      }
      // 分享失败则退回下载
    }
  }

  // 3) 兜底：浏览器默认下载目录
  fallbackDownload(json, filename);
  showToast("已导出到浏览器默认下载目录：" + filename);
}

async function doExport(root) {
  await withBusy(root, async () => {
    try {
      const backup = await exportAll();
      await saveBackup(backup);
    } catch (err) {
      showToast("导出失败：" + errText(err));
    }
  });
}

function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("读取文件失败"));
    reader.readAsText(file, "utf-8");
  });
}

async function doImport(root, input) {
  const file = input && input.files && input.files[0];
  if (!file) return;
  input.value = "";
  if (busy) return;

  let backup = null;
  try {
    const text = await readFileText(file);
    backup = JSON.parse(text);
  } catch (err) {
    showToast("文件不是有效的 JSON");
    return;
  }

  if (!backup || typeof backup !== "object" || !Array.isArray(backup.records)) {
    showToast("备份格式不正确：缺少 records 列表");
    return;
  }
  if (Number(backup.schemaVersion) !== 1) {
    showToast("备份版本不支持（v" + String(backup.schemaVersion ?? "?") + "），需要 v1");
    return;
  }

  const modeEl = root.querySelector("[data-import-mode]");
  const mode = modeEl && modeEl.value === "overwrite" ? "overwrite" : "merge";
  const tip =
    mode === "overwrite"
      ? "覆盖导入：会先清空当前记录，再用备份替换。确定？"
      : "合并导入：相同 id 跳过，新记录追加。确定？";
  if (!confirm(tip)) return;

  await withBusy(root, async () => {
    try {
      const res = await importAll(backup, mode);
      const imported = res && Number.isFinite(Number(res.imported)) ? Number(res.imported) : backup.records.length;
      const skipped = res && Number.isFinite(Number(res.skipped)) ? Number(res.skipped) : 0;
      showToast("已导入 " + imported + " 条" + (skipped > 0 ? "，跳过 " + skipped + " 条" : "") + "，正在刷新…");
      setTimeout(() => location.reload(), 500);
    } catch (err) {
      showToast("导入失败：" + errText(err));
    }
  });
}

async function doClear(root) {
  if (busy) return;
  if (!confirm("确定清空全部记录？")) return;

  await withBusy(root, async () => {
    try {
      await clearAll();
      showToast("已清空全部记录，正在刷新…");
      setTimeout(() => location.reload(), 500);
    } catch (err) {
      showToast("清空失败：" + errText(err));
    }
  });
}

/* ------------------------------------------------------------------ */
/* 快捷模板（P4 增量）                                                  */
/* ------------------------------------------------------------------ */

let templateCache = [];
let templateBusy = false;

function categories() {
  return store.CATEGORIES || {};
}

function catName(l1, l2) {
  const cat = categories()[l1];
  if (!cat) return "分类已失效";
  const child = l2 && cat.children ? cat.children[l2] : "";
  return child ? cat.name + " · " + child : cat.name;
}

function fillNameSelect(form) {
  const sel = form.querySelector("[data-tpl-name]");
  if (!sel) return;
  const cats = categories();
  const keep = sel.value;
  const groups = Object.keys(cats)
    .map((key) => {
      const cat = cats[key];
      const children = cat.children || {};
      const options = Object.keys(children)
        .map(
          (l2) =>
            '<option value="' + esc(key + "|" + l2) + '">' + esc(children[l2]) + "</option>"
        )
        .join("");
      return '<optgroup label="' + esc(cat.name) + '">' + options + "</optgroup>";
    })
    .join("");
  sel.innerHTML = groups + '<option value="__custom__">自定义…</option>';
  if (Array.from(sel.options).some((opt) => opt.value === keep)) sel.value = keep;
}

function fillCustomL1(form) {
  const l1El = form.querySelector("[data-tpl-l1]");
  if (!l1El) return;
  const cats = categories();
  const keep = l1El.value;
  l1El.innerHTML = Object.keys(cats)
    .map((key) => '<option value="' + esc(key) + '">' + esc(cats[key].name) + "</option>")
    .join("");
  if (Array.from(l1El.options).some((opt) => opt.value === keep)) l1El.value = keep;
  fillCustomL2(form);
}

function fillCustomL2(form) {
  const l1El = form.querySelector("[data-tpl-l1]");
  const l2El = form.querySelector("[data-tpl-l2]");
  if (!l1El || !l2El) return;
  const cat = categories()[l1El.value];
  const children = cat && cat.children ? cat.children : null;
  if (!children) {
    l2El.innerHTML = '<option value="">不细分</option>';
    l2El.disabled = true;
    return;
  }
  l2El.disabled = false;
  const keep = l2El.value;
  l2El.innerHTML =
    '<option value="">不细分</option>' +
    Object.keys(children)
      .map((key) => '<option value="' + esc(key) + '">' + esc(children[key]) + "</option>")
      .join("");
  if (Array.from(l2El.options).some((opt) => opt.value === keep)) l2El.value = keep;
}

function toggleCustom(form) {
  const nameEl = form.querySelector("[data-tpl-name]");
  const box = form.querySelector("[data-tpl-custom]");
  if (!nameEl || !box) return;
  box.hidden = nameEl.value !== "__custom__";
}

function renderTemplateRows(root) {
  const listEl = root.querySelector("[data-tpl-list]");
  if (!listEl) return;
  if (!templateCache.length) {
    listEl.innerHTML =
      '<p style="margin:0;padding:14px 0;font-size:13px;line-height:1.6;color:var(--c-hint)">' +
      "还没有模板。在下面添加后，记账页顶部会出现快捷入口。" +
      "</p>";
    return;
  }
  listEl.innerHTML = templateCache
    .map((tpl, index) => {
      const last = index === templateCache.length - 1;
      const sub = catName(tpl.catL1, tpl.catL2) + (tpl.payee ? " · " + tpl.payee : "");
      return (
        '<div style="display:flex;align-items:center;gap:10px;padding:11px 0' +
        (last ? "" : ";border-bottom:1px solid var(--c-line)") +
        '">' +
        '<div style="flex:1;min-width:0">' +
        '<div style="font-size:15px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
        esc(tpl.label) +
        "</div>" +
        '<div style="margin-top:2px;font-size:12px;color:var(--c-hint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
        esc(sub) +
        "</div>" +
        "</div>" +
        '<button type="button" data-tpl-del="' +
        esc(tpl.id) +
        '" aria-label="删除模板 ' +
        esc(tpl.label) +
        '" style="flex:none;height:44px;min-width:44px;padding:0 12px;border:1px solid var(--c-line);' +
        'border-radius:10px;background:var(--c-bg);color:var(--c-danger);font-size:14px">删除</button>' +
        "</div>"
      );
    })
    .join("");
}

async function loadTemplates(root) {
  if (typeof store.listTemplates === "function") {
    try {
      const list = await store.listTemplates();
      templateCache = Array.isArray(list) ? list.filter((tpl) => tpl && tpl.id) : [];
    } catch (err) {
      console.warn("[settings] 读取快捷模板失败", err);
      templateCache = [];
    }
  } else {
    templateCache = [];
  }
  renderTemplateRows(root);
}

async function onSubmitTemplate(root, form) {
  if (templateBusy) return;
  const nameEl = form.querySelector("[data-tpl-name]");
  const customNameEl = form.querySelector("[data-tpl-custom-name]");
  const customL1El = form.querySelector("[data-tpl-l1]");
  const customL2El = form.querySelector("[data-tpl-l2]");

  if (!nameEl || !nameEl.value) {
    showToast("请选择模板名称");
    return;
  }

  const cats = categories();
  let label = "";
  let catL1 = "";
  let catL2 = "";

  if (nameEl.value === "__custom__") {
    label = String(customNameEl ? customNameEl.value : "").trim();
    if (!label) {
      showToast("请填写自定义名称");
      if (customNameEl) customNameEl.focus();
      return;
    }
    catL1 = customL1El ? customL1El.value : "";
    if (!cats[catL1]) {
      showToast("请选择一级分类");
      return;
    }
    catL2 = customL2El ? customL2El.value : "";
    if (catL2 && !(cats[catL1].children && cats[catL1].children[catL2])) {
      showToast("二级分类不合法，请重新选择");
      return;
    }
  } else {
    const parts = String(nameEl.value).split("|");
    catL1 = parts[0] || "";
    catL2 = parts[1] || "";
    const cat = cats[catL1];
    if (!cat) {
      showToast("分类已失效，请重新选择");
      return;
    }
    if (catL2 && !(cat.children && cat.children[catL2])) {
      showToast("二级分类不合法，请重新选择");
      return;
    }
    label = catL2 && cat.children ? cat.children[catL2] : cat.name;
  }

  if (typeof store.addTemplate !== "function") {
    showToast("模板功能暂不可用");
    return;
  }

  templateBusy = true;
  const btn = form.querySelector("[data-tpl-add]");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "添加中…";
  }
  try {
    await store.addTemplate({ label, catL1, catL2 });
    form.reset();
    fillNameSelect(form);
    fillCustomL1(form);
    toggleCustom(form);
    await loadTemplates(root);
    showToast("已添加模板");
    document.dispatchEvent(new CustomEvent("templates:changed"));
  } catch (err) {
    console.error("[settings] 添加模板失败", err);
    showToast("添加失败：" + errText(err));
  } finally {
    templateBusy = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = "添加模板";
    }
  }
}

async function onDeleteTemplate(root, id) {
  const key = String(id ?? "");
  if (!key || templateBusy) return;
  if (typeof store.removeTemplate !== "function") {
    showToast("模板功能暂不可用");
    return;
  }
  templateBusy = true;
  try {
    await store.removeTemplate(key);
    await loadTemplates(root);
    showToast("已删除模板");
    document.dispatchEvent(new CustomEvent("templates:changed"));
  } catch (err) {
    console.error("[settings] 删除模板失败", err);
    showToast("删除失败：" + errText(err));
  } finally {
    templateBusy = false;
  }
}

const BUDGET_KEYS = ["daily", "ent", "ai", "other"];

function parseBudgetInput(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return 0;
  const n = Number(raw.replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n) || n < 0) throw new Error("预算金额不正确");
  return Math.round(n * 100);
}

async function renderBudgets(root) {
  const listEl = root.querySelector("[data-budget-list]");
  if (!listEl) return;
  let budgets = {};
  try {
    budgets = await store.getBudgets();
  } catch (err) {
    console.warn("[settings] 读取预算失败", err);
    budgets = {};
  }
  const cats = categories();
  listEl.innerHTML = BUDGET_KEYS.map((key) => {
    const name = (cats[key] && cats[key].name) || key;
    const cents = Number(budgets[key]) || 0;
    const value = cents > 0 ? (cents / 100).toFixed(2) : "";
    return (
      '<div class="field" style="border:0;padding:9px 0">' +
      '<label for="budget-' + esc(key) + '">' + esc(name) + "</label>" +
      '<input id="budget-' + esc(key) + '" data-budget="' + esc(key) + '" type="text" inputmode="decimal" placeholder="不限" value="' + esc(value) + '" style="text-align:right;font-variant-numeric:tabular-nums">' +
      "</div>"
    );
  }).join("");
}

async function saveBudgets(root) {
  const inputs = Array.from(root.querySelectorAll("[data-budget]"));
  const payload = {};
  try {
    for (const input of inputs) {
      payload[input.dataset.budget] = parseBudgetInput(input.value);
    }
  } catch (err) {
    showToast(errText(err));
    return;
  }
  try {
    await store.setBudgets(payload);
    await renderBudgets(root);
    showToast("预算已保存");
  } catch (err) {
    console.error("[settings] 保存预算失败", err);
    showToast(errText(err));
  }
}

function bindBudget(root) {
  const btn = root.querySelector("[data-budget-save]");
  if (btn) {
    btn.addEventListener("click", () => {
      void saveBudgets(root);
    });
  }
  void renderBudgets(root);
}

const THEME_KEY = "bookkeeping-theme";

function applyTheme(value) {
  const theme = value === "light" || value === "dark" ? value : "auto";
  const dark =
    theme === "dark" ||
    (theme === "auto" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch (_err) {
    /* 忽略隐私模式限制 */
  }
}

function syncTheme(root) {
  const sel = root.querySelector("[data-theme]");
  if (!sel) return;
  let stored = "auto";
  try {
    stored = localStorage.getItem(THEME_KEY) || "auto";
  } catch (_err) {
    stored = "auto";
  }
  sel.value = stored;
}

function bindTheme(root) {
  const sel = root.querySelector("[data-theme]");
  if (!sel) return;
  syncTheme(root);
  sel.addEventListener("change", () => {
    applyTheme(sel.value);
  });
}

const CAT_BTN =
  "height:44px;min-width:44px;padding:0 10px;border:1px solid var(--c-line);" +
  "border-radius:8px;background:var(--c-bg);color:var(--c-sub);font-size:13px";

function renderCategoryManager(root) {
  if (!root) return;
  const listEl = root.querySelector("[data-cat-list]");
  const addL1 = root.querySelector("[data-cat-add-l1]");
  const cats = categories();

  if (addL1) {
    const keep = addL1.value;
    addL1.innerHTML = Object.keys(cats)
      .map((key) => '<option value="' + esc(key) + '">' + esc(cats[key].name) + "</option>")
      .join("");
    if (cats[keep]) addL1.value = keep;
  }

  if (!listEl) return;
  listEl.innerHTML = Object.keys(cats)
    .map((l1) => {
      const cat = cats[l1];
      const children = cat.children || {};
      const keys = Object.keys(children);
      const rows = keys.length
        ? keys
            .map(
              (l2, index) =>
                '<div style="display:flex;align-items:center;gap:8px;padding:8px 0' +
                (index === keys.length - 1 ? "" : ";border-bottom:1px solid var(--c-line)") +
                '">' +
                '<span style="flex:1;min-width:0;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
                esc(children[l2]) +
                "</span>" +
                '<button type="button" data-cat-rename-l2="' +
                esc(l1 + "|" + l2) +
                '" style="' +
                CAT_BTN +
                '">改名</button>' +
                '<button type="button" data-cat-del-l2="' +
                esc(l1 + "|" + l2) +
                '" style="' +
                CAT_BTN +
                ';color:var(--c-danger)">删除</button>' +
                "</div>"
            )
            .join("")
        : '<p style="margin:0;padding:10px 0;font-size:13px;color:var(--c-hint)">暂无二级分类</p>';
      return (
        '<div style="padding:10px 0;border-bottom:1px solid var(--c-line)">' +
        '<div style="display:flex;align-items:center;gap:8px;padding:2px 0 6px">' +
        '<span style="flex:1;min-width:0;font-size:15px;font-weight:600">' +
        esc(cat.name) +
        "</span>" +
        '<button type="button" data-cat-rename-l1="' +
        esc(l1) +
        '" style="' +
        CAT_BTN +
        '">改名</button>' +
        "</div>" +
        rows +
        "</div>"
      );
    })
    .join("");
}

async function afterCategoryChange(root, message) {
  renderCategoryManager(root);
  void renderBudgets(root);
  const tplForm = root.querySelector("[data-tpl-form]");
  if (tplForm) {
    fillNameSelect(tplForm);
    fillCustomL1(tplForm);
    toggleCustom(tplForm);
  }
  await loadTemplates(root);
  document.dispatchEvent(new CustomEvent("categories:changed"));
  if (message) showToast(message);
}

async function onRenameCategory(root, l1, l2) {
  const cat = categories()[l1];
  if (!cat) return;
  const current = l2 ? (cat.children && cat.children[l2]) : cat.name;
  if (!current) return;
  const next = prompt(l2 ? "二级分类名称" : "一级分类名称", current);
  if (next === null) return;
  try {
    await store.renameCategory(l1, l2 || "", next);
    await afterCategoryChange(root, "已改名");
  } catch (err) {
    showToast(errText(err));
  }
}

async function onDeleteCategory(root, l1, l2) {
  const cat = categories()[l1];
  const name = cat && cat.children ? cat.children[l2] : "";
  if (!name) return;
  if (!confirm("删除二级分类「" + name + "」？")) return;
  try {
    await store.removeSubcategory(l1, l2);
    await afterCategoryChange(root, "已删除");
  } catch (err) {
    showToast(errText(err));
  }
}

async function onAddCategory(root, form) {
  const l1El = form.querySelector("[data-cat-add-l1]");
  const nameEl = form.querySelector("[data-cat-add-name]");
  const l1 = l1El ? l1El.value : "";
  const name = nameEl ? String(nameEl.value || "").trim() : "";
  if (!l1) {
    showToast("请选择一级分类");
    return;
  }
  if (!name) {
    showToast("请填写二级分类名称");
    if (nameEl) nameEl.focus();
    return;
  }

  const btn = form.querySelector("[data-cat-add-btn]");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "添加中…";
  }
  try {
    await store.addSubcategory(l1, name);
    if (nameEl) nameEl.value = "";
    await afterCategoryChange(root, "已添加");
  } catch (err) {
    showToast(errText(err));
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "添加二级分类";
    }
  }
}

function bindCategories(root) {
  const listEl = root.querySelector("[data-cat-list]");
  if (listEl) {
    listEl.addEventListener("click", (event) => {
      const renameL1 = event.target.closest("[data-cat-rename-l1]");
      if (renameL1) {
        void onRenameCategory(root, renameL1.dataset.catRenameL1, "");
        return;
      }
      const renameL2 = event.target.closest("[data-cat-rename-l2]");
      if (renameL2) {
        const parts = String(renameL2.dataset.catRenameL2 || "").split("|");
        void onRenameCategory(root, parts[0], parts[1]);
        return;
      }
      const delL2 = event.target.closest("[data-cat-del-l2]");
      if (delL2) {
        const parts = String(delL2.dataset.catDelL2 || "").split("|");
        void onDeleteCategory(root, parts[0], parts[1]);
      }
    });
  }

  const form = root.querySelector("[data-cat-form]");
  if (form) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void onAddCategory(root, form);
    });
  }

  renderCategoryManager(root);
}

function bindTemplates(root) {
  const form = root.querySelector("[data-tpl-form]");
  const listEl = root.querySelector("[data-tpl-list]");

  if (form) {
    fillNameSelect(form);
    fillCustomL1(form);
    toggleCustom(form);
    const nameEl = form.querySelector("[data-tpl-name]");
    if (nameEl) {
      nameEl.addEventListener("change", () => {
        toggleCustom(form);
      });
    }
    const l1El = form.querySelector("[data-tpl-l1]");
    if (l1El) {
      l1El.addEventListener("change", () => {
        fillCustomL2(form);
      });
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void onSubmitTemplate(root, form);
    });
  }

  if (listEl) {
    listEl.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-tpl-del]");
      if (!btn) return;
      void onDeleteTemplate(root, btn.dataset.tplDel);
    });
  }

  void loadTemplates(root);
}

export function init() {
  const root = ensureBuilt();
  if (!root) return;
  syncTheme(root);
  renderCategoryManager(root);
  void renderBudgets(root);
  void updateStats(root);
  void loadTemplates(root);
}

export function refresh() {
  const root = ensureBuilt();
  if (!root) return;
  syncTheme(root);
  renderCategoryManager(root);
  void renderBudgets(root);
  const tplForm = root.querySelector("[data-tpl-form]");
  if (tplForm) {
    fillNameSelect(tplForm);
    fillCustomL1(tplForm);
    toggleCustom(tplForm);
  }
  void updateStats(root);
  void loadTemplates(root);
}
