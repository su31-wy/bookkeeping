/**
 * js/store.js — 业务/统计层（原生 ES module，零依赖）
 *
 * 只做数据组装与口径计算，不碰 DOM。
 * 口径：只统计未删除记录；金额全程整数分。
 */

import * as db from "./db.js?v=20261214-3";

/* ------------------------------------------------------------------ */
/* 分类字典（key 不可改；中文名可改）                                     */
/* ------------------------------------------------------------------ */

const DEFAULT_CATEGORIES = {
  daily: { name: "日常开销", type: "expense", children: {
    food: "饮食", fruit: "水果", grocery: "日用百货", utility: "水电燃气",
    phone: "话费网费", rent: "房租", transport: "交通", personal: "理发美容"
  }},
  ent: { name: "娱乐", type: "expense", children: {
    game_topup: "游戏充值", game_buy: "购买游戏", mahjong: "麻将馆",
    travel: "旅游", media: "影音会员", leisure: "休闲娱乐"
  }},
  ai: { name: "AI", type: "expense", children: {
    proxy: "网络代理", api: "API 充值", sub: "AI 订阅",
    cloud: "云服务器/算力", course: "学习课程"
  }},
  other: { name: "其他", type: "expense", children: {
    medical: "医药费", repair: "维修费", social: "人情往来",
    shopping: "购物", misc: "杂项"
  }},
  income: { name: "收入", type: "income", children: {
    salary: "工资", parttime: "兼职", redpacket: "红包",
    refund: "退款", other_income: "其他收入"
  }}
};

function cloneCategories(source) {
  return JSON.parse(JSON.stringify(source));
}

/** 可变分类字典：启动时用 initCategories() 从 IndexedDB 载入 */
export let CATEGORIES = cloneCategories(DEFAULT_CATEGORIES);

/* ------------------------------------------------------------------ */
/* 内部工具                                                             */
/* ------------------------------------------------------------------ */

const MONTH_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function currentDate() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 归一化月份入参；非法时退回当前月 */
function normalizeMonth(month) {
  const key = typeof month === "string" ? month.slice(0, 7) : "";
  return MONTH_RE.test(key) ? key : currentMonth();
}

function toCents(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.round(num) : 0;
}

function categoryName(catL1) {
  const entry = CATEGORIES[catL1];
  return entry && entry.name ? entry.name : String(catL1 || "未分类");
}

function asText(value) {
  return typeof value === "string" ? value : "";
}

/** 分类字典决定收支方向：income 下只能记收入，其余只能记支出 */
function resolveType(input) {
  const catL1 = asText(input.catL1);
  const known = CATEGORIES[catL1];
  if (known) return known.type;
  return input.type;
}

/* ------------------------------------------------------------------ */
/* 分类配置                                                             */
/* ------------------------------------------------------------------ */

let categoriesReady = false;
let categorySeq = null;

function isValidCategories(value) {
  if (!value || typeof value !== "object") return false;
  return ["daily", "ent", "ai", "other", "income"].every((key) => {
    const cat = value[key];
    return (
      cat &&
      typeof cat.name === "string" &&
      (cat.type === "expense" || cat.type === "income") &&
      cat.children &&
      typeof cat.children === "object"
    );
  });
}

/** 启动时调用：从 IndexedDB 载入分类；没有则写入默认分类 */
export async function initCategories() {
  if (categoriesReady) return CATEGORIES;
  try {
    const stored = await db.getMeta("categories");
    if (isValidCategories(stored)) {
      CATEGORIES = stored;
    } else {
      CATEGORIES = cloneCategories(DEFAULT_CATEGORIES);
      await db.setMeta("categories", CATEGORIES);
    }
  } catch (err) {
    if (typeof console !== "undefined") console.warn("[store] 读取分类配置失败，使用默认分类：", err);
    CATEGORIES = cloneCategories(DEFAULT_CATEGORIES);
  }
  categoriesReady = true;
  return CATEGORIES;
}

async function persistCategories() {
  await db.setMeta("categories", CATEGORIES);
}

function normalizeCategoryName(name) {
  const text = String(name ?? "").trim();
  if (!text) throw new Error("名称不能为空");
  if (text.length > 20) throw new Error("名称不能超过 20 个字");
  return text;
}

function assertL1(l1) {
  const cat = CATEGORIES[l1];
  if (!cat) throw new Error("一级分类不存在");
  return cat;
}

/** 改名：l2 为空改一级，否则改二级；只改显示名，key 不变 */
export async function renameCategory(l1, l2, name) {
  const cat = assertL1(l1);
  const next = normalizeCategoryName(name);

  if (!l2) {
    const dup = Object.keys(CATEGORIES).some(
      (key) => key !== l1 && CATEGORIES[key].name === next
    );
    if (dup) throw new Error("已有一级分类叫这个名字");
    cat.name = next;
  } else {
    if (!cat.children || !Object.prototype.hasOwnProperty.call(cat.children, l2)) {
      throw new Error("二级分类不存在");
    }
    const dup = Object.keys(cat.children).some(
      (key) => key !== l2 && cat.children[key] === next
    );
    if (dup) throw new Error("同一级分类下已有这个名称");
    cat.children[l2] = next;
  }

  await persistCategories();
  return CATEGORIES;
}

async function getCategorySeq() {
  if (categorySeq !== null) return categorySeq;
  let seq = 0;
  try {
    const stored = Number(await db.getMeta("categorySeq"));
    if (Number.isFinite(stored) && stored > 0) seq = Math.floor(stored);
  } catch (_err) {
    /* 忽略，按现有 key 推导 */
  }
  for (const cat of Object.values(CATEGORIES)) {
    const children = cat && cat.children ? cat.children : {};
    for (const key of Object.keys(children)) {
      const match = /^custom_(\d+)$/.exec(key);
      if (match) seq = Math.max(seq, Number(match[1]));
    }
  }
  categorySeq = seq;
  return seq;
}

async function nextCategoryKey() {
  let seq = await getCategorySeq();
  let key = "";
  do {
    seq += 1;
    key = "custom_" + seq;
  } while (
    Object.values(CATEGORIES).some(
      (cat) => cat && cat.children && Object.prototype.hasOwnProperty.call(cat.children, key)
    )
  );
  categorySeq = seq;
  await db.setMeta("categorySeq", seq);
  return key;
}

/** 新增二级分类，key 为 custom_N，删除后不复用 */
export async function addSubcategory(l1, name) {
  const cat = assertL1(l1);
  const next = normalizeCategoryName(name);
  if (!cat.children) cat.children = {};
  const dup = Object.keys(cat.children).some((key) => cat.children[key] === next);
  if (dup) throw new Error("同一级分类下已有这个名称");

  const key = await nextCategoryKey();
  cat.children[key] = next;
  await persistCategories();
  return key;
}

/** 统计分类被多少条记录（含软删除）和多少个模板引用 */
export async function countCategoryUsage(l1, l2) {
  const records = await db.getAllRaw();
  const recordCount = records.filter(
    (row) => row.catL1 === l1 && (!l2 || row.catL2 === l2)
  ).length;
  const templates = await db.listTemplates();
  const templateCount = templates.filter(
    (tpl) => tpl.catL1 === l1 && (!l2 || tpl.catL2 === l2)
  ).length;
  return { records: recordCount, templates: templateCount };
}

/** 删除二级分类：有记录或模板引用时抛错，不做物理删除 */
export async function removeSubcategory(l1, l2) {
  const cat = assertL1(l1);
  if (!l2 || !cat.children || !Object.prototype.hasOwnProperty.call(cat.children, l2)) {
    throw new Error("二级分类不存在");
  }
  const usage = await countCategoryUsage(l1, l2);
  if (usage.records > 0 || usage.templates > 0) {
    const err = new Error(
      "该分类还在使用：" + usage.records + " 条记录、" + usage.templates + " 个模板，不能删除"
    );
    err.records = usage.records;
    err.templates = usage.templates;
    throw err;
  }
  delete cat.children[l2];
  await persistCategories();
  return true;
}

/* ------------------------------------------------------------------ */
/* 查询与统计                                                           */
/* ------------------------------------------------------------------ */

/** 列表：某月未删除记录（date desc、createdAt desc） */
export async function listByMonth(month) {
  return db.getByMonth(normalizeMonth(month));
}

/**
 * 月报汇总。
 * @param {string} month "YYYY-MM"
 */
export async function summarize(month) {
  const rows = await db.getByMonth(normalizeMonth(month));

  let grossExpenseCents = 0;
  let refundCents = 0;
  let grossIncomeCents = 0;
  let maxSingleCents = 0;
  let refundCount = 0;

  for (const record of rows) {
    const amount = toCents(record.amountCents);
    if (record.type === "expense") {
      grossExpenseCents += amount;
      if (amount > maxSingleCents) maxSingleCents = amount;
    } else if (record.type === "income") {
      grossIncomeCents += amount;
      if (record.catL2 === "refund") {
        refundCents += amount;
        refundCount += 1;
      }
    }
  }

  const netExpenseCents = grossExpenseCents - refundCents; // 允许为负
  const netIncomeCents = grossIncomeCents - refundCents;
  const balanceCents = netIncomeCents - netExpenseCents;

  return {
    grossExpenseCents,
    refundCents,
    netExpenseCents,
    grossIncomeCents,
    netIncomeCents,
    balanceCents,
    count: rows.length,
    maxSingleCents,
    refundCount,
  };
}

/**
 * 年度总览：12 个月的净支出/净收入/结余 + 全年合计。
 * @param {string|number} year
 */
export async function summarizeYear(year) {
  const y = /^\d{4}$/.test(String(year)) ? String(year) : String(new Date().getFullYear());
  const records = await db.getAll();
  const months = Array.from({ length: 12 }, (_, index) => `${y}-${pad2(index + 1)}`);
  const buckets = new Map(
    months.map((month) => [month, {
      month,
      grossExpenseCents: 0,
      refundCents: 0,
      grossIncomeCents: 0,
      count: 0,
    }])
  );

  for (const record of records) {
    const bucket = buckets.get(record.month);
    if (!bucket) continue;
    bucket.count += 1;
    const amount = toCents(record.amountCents);
    if (record.type === "expense") {
      bucket.grossExpenseCents += amount;
    } else if (record.type === "income") {
      bucket.grossIncomeCents += amount;
      if (record.catL2 === "refund") bucket.refundCents += amount;
    }
  }

  const resultMonths = months.map((month) => {
    const bucket = buckets.get(month);
    const netExpenseCents = bucket.grossExpenseCents - bucket.refundCents;
    const netIncomeCents = bucket.grossIncomeCents - bucket.refundCents;
    return {
      ...bucket,
      netExpenseCents,
      netIncomeCents,
      balanceCents: netIncomeCents - netExpenseCents,
    };
  });

  const totals = resultMonths.reduce(
    (acc, month) => {
      acc.grossExpenseCents += month.grossExpenseCents;
      acc.refundCents += month.refundCents;
      acc.grossIncomeCents += month.grossIncomeCents;
      acc.netExpenseCents += month.netExpenseCents;
      acc.netIncomeCents += month.netIncomeCents;
      acc.balanceCents += month.balanceCents;
      acc.count += month.count;
      return acc;
    },
    {
      grossExpenseCents: 0,
      refundCents: 0,
      grossIncomeCents: 0,
      netExpenseCents: 0,
      netIncomeCents: 0,
      balanceCents: 0,
      count: 0,
    }
  );

  return { year: y, months: resultMonths, totals };
}

/**
 * 某一天的汇总（月报“当日支出”卡片用）。
 * 只统计这一天，口径与 summarize 一致：净支出 = 毛支出 − 退款。
 * @param {string} date "YYYY-MM-DD"
 */
export async function summarizeDay(date) {
  const day = DATE_RE.test(String(date || "")) ? date : currentDate();
  const rows = await db.getByMonth(day.slice(0, 7));

  let grossExpenseCents = 0;
  let refundCents = 0;
  let count = 0;

  for (const record of rows) {
    if (record.date !== day) continue;
    count += 1;
    const amount = toCents(record.amountCents);
    if (record.type === "expense") {
      grossExpenseCents += amount;
    } else if (record.type === "income" && record.catL2 === "refund") {
      refundCents += amount;
    }
  }

  return {
    date: day,
    grossExpenseCents,
    refundCents,
    netExpenseCents: grossExpenseCents - refundCents,
    count,
  };
}

/**
 * 一级分类毛支出占比。
 * @param {string} month
 * @returns {Promise<Array<{catL1:string,name:string,amountCents:number,count:number,share:number}>>}
 *          share 为 0~1 的小数；毛支出为 0 时全为 0。
 */
export async function categoryBreakdown(month) {
  const rows = await db.getByMonth(normalizeMonth(month));

  const buckets = new Map();
  let total = 0;

  for (const record of rows) {
    if (record.type !== "expense") continue;
    const amount = toCents(record.amountCents);
    if (amount <= 0) continue;
    total += amount;
    const key = record.catL1 || "other";
    const bucket = buckets.get(key) || {
      catL1: key,
      name: categoryName(key),
      amountCents: 0,
      count: 0,
    };
    bucket.amountCents += amount;
    bucket.count += 1;
    buckets.set(key, bucket);
  }

  const result = Array.from(buckets.values()).map((bucket) => ({
    catL1: bucket.catL1,
    name: bucket.name,
    amountCents: bucket.amountCents,
    count: bucket.count,
    share: total > 0 ? bucket.amountCents / total : 0,
  }));

  result.sort((a, b) => {
    if (b.amountCents !== a.amountCents) return b.amountCents - a.amountCents;
    if (b.count !== a.count) return b.count - a.count;
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });

  return result;
}

/**
 * 标签汇总（支出）：一个记录有多个标签时，金额分别计入每个标签。
 * @param {string} month
 */
export async function tagBreakdown(month) {
  const rows = await db.getByMonth(normalizeMonth(month));
  const buckets = new Map();
  for (const record of rows) {
    if (record.type !== "expense") continue;
    const amount = toCents(record.amountCents);
    if (amount <= 0) continue;
    const tags = Array.isArray(record.tags) ? record.tags : [];
    for (const raw of tags) {
      const tag = String(raw ?? "").trim();
      if (!tag) continue;
      const bucket = buckets.get(tag) || { tag, amountCents: 0, count: 0 };
      bucket.amountCents += amount;
      bucket.count += 1;
      buckets.set(tag, bucket);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => b.amountCents - a.amountCents);
}

/* ------------------------------------------------------------------ */
/* 写入                                                                */
/* ------------------------------------------------------------------ */

/**
 * 新增记录（补默认值：date=今天、channel=微信；type 由分类字典决定）。
 * 写入成功后记住去向（失败不影响记账结果）。
 * @param {object} input
 */
export async function addRecord(input) {
  const data = input && typeof input === "object" ? input : {};

  const payload = {
    date: asText(data.date) || currentDate(),
    type: resolveType(data),
    amountCents: data.amountCents,
    catL1: asText(data.catL1),
    catL2: asText(data.catL2),
    payee: asText(data.payee),
    channel: data.channel === undefined || data.channel === null ? "微信" : asText(data.channel),
    note: asText(data.note),
    tags: Array.isArray(data.tags) ? data.tags : [],
  };

  const record = await db.addRecord(payload);
  return record;
}

/** 修改记录（date 变化时 month 自动同步）；更新成功后刷新去向记忆 */
export async function updateRecord(id, patch) {
  const next = patch && typeof patch === "object" ? { ...patch } : {};
  if (next.catL1 !== undefined) {
    const derived = resolveType({ catL1: next.catL1, type: next.type });
    if (derived) next.type = derived;
  }
  const updated = await db.updateRecord(id, next);
  return updated;
}

/** 软删除（3 秒内可恢复） */
export async function softRemove(id) {
  return db.softRemove(id);
}

/** 恢复软删除 */
export async function restoreRecord(id) {
  return db.restoreRecord(id);
}

/** 清空全部记录（设置页使用） */
export async function clearAll() {
  return db.clearAll();
}

/* ------------------------------------------------------------------ */
/* 快捷模板                                                             */
/* ------------------------------------------------------------------ */

/** 全部模板（order 升序） */
export async function listTemplates() {
  return db.listTemplates();
}

/**
 * 新增模板。校验：label 非空、catL1 存在、
 * catL2 为空或属于该 catL1 的 children。
 * 模板不存金额/去向/收支类型，只做分类快捷方式。
 * @param {object} input {label,catL1,catL2?}
 * @returns {Promise<object>} 完整模板
 */
export async function addTemplate(input) {
  const data = input && typeof input === "object" ? input : {};

  const label = asText(data.label).trim();
  if (label === "") throw new Error("模板名称不能为空");

  const catL1 = asText(data.catL1);
  const entry = CATEGORIES[catL1];
  if (!entry) throw new Error("请选择有效的一级分类");

  const catL2 = asText(data.catL2).trim();
  const children = entry.children || {};
  if (catL2 !== "" && !Object.prototype.hasOwnProperty.call(children, catL2)) {
    throw new Error("二级分类不属于所选择的一级分类");
  }

  return db.addTemplate({
    label,
    amountCents: 0,
    catL1,
    catL2,
    payee: "",
  });
}

/** 删除模板（不影响已有记录） */
export async function removeTemplate(id) {
  return db.removeTemplate(id);
}

/* ------------------------------------------------------------------ */
/* 去向记忆                                                             */
/* ------------------------------------------------------------------ */

/**
 * 查去向记忆。
 * @param {string} payee
 * @returns {Promise<{catL1:string,catL2:string,label:string}|null>}
 */
export async function lookupPayee(payee) {
  const row = await db.getPayee(payee);
  if (!row) return null;
  return {
    catL1: asText(row.catL1),
    catL2: asText(row.catL2),
    label: asText(row.label),
  };
}

/**
 * 按前缀搜索去向，返回 label 数组（useCount desc、lastUsedAt desc）。
 * @param {string} prefix
 * @param {number} [limit=8]
 * @returns {Promise<string[]>}
 */
export async function searchPayees(prefix, limit) {
  return db.searchPayees(prefix, limit === undefined ? 8 : limit);
}

/* ------------------------------------------------------------------ */
/* 月度预算                                                             */
/* ------------------------------------------------------------------ */

const BUDGET_L1 = ["daily", "ent", "ai", "other"];

/** 读取预算（分）；未设置的分类为 0 */
export async function getBudgets() {
  let stored = null;
  try {
    stored = await db.getMeta("budgets");
  } catch (_err) {
    stored = null;
  }
  const source = stored && typeof stored === "object" ? stored : {};
  const result = {};
  for (const key of BUDGET_L1) {
    const value = Number(source[key]);
    result[key] = Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  }
  return result;
}

/** 保存预算（分） */
export async function setBudgets(input) {
  const source = input && typeof input === "object" ? input : {};
  const result = {};
  for (const key of BUDGET_L1) {
    const value = Number(source[key]);
    result[key] = Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  }
  await db.setMeta("budgets", result);
  return result;
}

/* ------------------------------------------------------------------ */
/* 备份 / 恢复                                                          */
/* ------------------------------------------------------------------ */

/**
 * 导出：记录（未删除）+ 分类配置 + 模板，供 PC 脚本和换设备使用。
 */
export async function exportAll() {
  const [records, templates, budgets] = await Promise.all([db.getAll(), db.listTemplates(), getBudgets()]);
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    records,
    categories: cloneCategories(CATEGORIES),
    templates,
    budgets,
  };
}

/**
 * 导入记录。
 * @param {object|string} backup
 * @param {"merge"|"overwrite"} [mode="overwrite"]
 *   merge：按 id 去重，保留现有记录，只追加新的；
 *   overwrite：先清空记录，再写入。
 * @returns {Promise<{imported:number, skipped:number}>}
 */
export async function importAll(backup, mode = "overwrite") {
  let payload = backup;

  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch (_err) {
      throw new Error("备份文件不是合法 JSON");
    }
  }
  if (!payload || typeof payload !== "object") {
    throw new Error("备份内容为空或格式不正确");
  }
  if (payload.schemaVersion !== undefined && Number(payload.schemaVersion) !== 1) {
    throw new Error(`备份版本不兼容（schemaVersion=${payload.schemaVersion}），当前仅支持 1`);
  }
  if (!Array.isArray(payload.records)) {
    throw new Error("备份文件缺少 records 数组");
  }

  const merge = mode === "merge";
  if (!merge) await db.clearAll();

  const seen = new Set();
  if (merge) {
    const existing = await db.getAllRaw();
    for (const row of existing) seen.add(row.id);
  }
  let imported = 0;
  let skipped = 0;

  for (const raw of payload.records) {
    if (!raw || typeof raw !== "object") {
      skipped += 1;
      continue;
    }

    const id = typeof raw.id === "string" && raw.id !== "" ? raw.id : "";
    if (!id || seen.has(id)) {
      skipped += 1;
      continue;
    }

    const date = typeof raw.date === "string" ? raw.date.slice(0, 10) : "";
    if (!DATE_RE.test(date)) {
      skipped += 1;
      continue;
    }

    const amountCents = toCents(raw.amountCents);
    if (amountCents <= 0) {
      skipped += 1;
      continue;
    }

    const catL1 = asText(raw.catL1);
    if (catL1 === "") {
      skipped += 1;
      continue;
    }

    let type = raw.type;
    if (type !== "expense" && type !== "income") type = resolveType({ catL1 });
    if (type !== "expense" && type !== "income") {
      skipped += 1;
      continue;
    }

    const now = new Date().toISOString();
    try {
      await db.putRecord({
        id,
        date,
        type,
        amountCents,
        catL1,
        catL2: asText(raw.catL2),
        payee: asText(raw.payee),
        channel: raw.channel === undefined || raw.channel === null ? "微信" : asText(raw.channel),
        note: asText(raw.note),
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        createdAt: asText(raw.createdAt) || now,
        updatedAt: asText(raw.updatedAt) || now,
        deletedAt: null,
      });
      seen.add(id);
      imported += 1;
    } catch (_err) {
      skipped += 1;
    }
  }

  // 恢复分类：覆盖模式替换；合并模式只补当前不存在的二级分类
  const backupCategories = payload.categories;
  if (isValidCategories(backupCategories)) {
    if (merge) {
      for (const l1 of Object.keys(CATEGORIES)) {
        const src = backupCategories[l1];
        const dest = CATEGORIES[l1];
        if (!src || !src.children || !dest || !dest.children) continue;
        for (const [l2, name] of Object.entries(src.children)) {
          if (dest.children[l2]) continue;
          if (Object.values(dest.children).includes(name)) continue;
          dest.children[l2] = name;
        }
      }
    } else {
      CATEGORIES = cloneCategories(backupCategories);
    }
    categorySeq = null;
    await persistCategories();
  }

  // 预算：覆盖模式恢复，合并模式保留当前
  if (!merge && payload.budgets && typeof payload.budgets === "object") {
    try {
      await setBudgets(payload.budgets);
    } catch (_err) {
      /* 预算不合法时忽略，不影响记录导入 */
    }
  }

  // 模板：覆盖模式先清空；合并模式按 id 去重
  if (Array.isArray(payload.templates)) {
    let existingTemplateIds = new Set();
    if (merge) {
      const current = await db.listTemplates();
      existingTemplateIds = new Set(current.map((tpl) => tpl.id));
    } else {
      await db.clearTemplates();
    }
    for (const tpl of payload.templates) {
      if (!tpl || typeof tpl !== "object" || !tpl.id || existingTemplateIds.has(tpl.id)) continue;
      try {
        await db.addTemplate({
          id: tpl.id,
          label: tpl.label,
          amountCents: tpl.amountCents || 0,
          catL1: tpl.catL1,
          catL2: tpl.catL2 || "",
          payee: tpl.payee || "",
          order: tpl.order,
          createdAt: tpl.createdAt,
        });
        existingTemplateIds.add(tpl.id);
      } catch (_err) {
        /* 跳过非法模板 */
      }
    }
  }

  return { imported, skipped };
}

/* ------------------------------------------------------------------ */
/* 展示                                                                 */
/* ------------------------------------------------------------------ */

/**
 * 金额格式化：分 → "1,234.50"（千分位、两位小数、不带 ¥）。
 * @param {number} cents
 * @returns {string}
 */
export function formatMoney(cents) {
  const num = Number(cents);
  const safe = Number.isFinite(num) ? Math.round(num) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  const yuanText = String(yuan).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${yuanText}.${String(fen).padStart(2, "0")}`;
}
