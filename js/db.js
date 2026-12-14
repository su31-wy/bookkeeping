/**
 * js/db.js — IndexedDB 数据层（原生 ES module，零依赖）
 *
 * 数据库：bookkeeping，版本 3
 * 表：records（keyPath: id，索引：month、date）
 *     templates（keyPath: id）        快捷模板
 *     payeeMemory（keyPath: payee）   去向记忆（保留，当前无 UI）
 *     meta（keyPath: key）            分类配置 / 分类序号等键值
 * 约定：金额一律为整数分；month = "YYYY-MM"；date = "YYYY-MM-DD"；
 *       时间戳为 ISO 字符串；deletedAt 非空表示软删除（列表与统计排除）。
 *
 * 所有导出函数均返回 Promise。
 */

const DB_NAME = "bookkeeping";
const DB_VERSION = 3;
const STORE = "records";
const TEMPLATES = "templates";
const PAYEE_MEMORY = "payeeMemory";
const META = "meta";
const PURGE_GRACE_MS = 3000; // 软删除保留 3 秒，供撤销后恢复

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

/** @type {Promise<IDBDatabase>|null} */
let dbPromise = null;

/* ------------------------------------------------------------------ */
/* 基础工具                                                             */
/* ------------------------------------------------------------------ */

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("数据库请求失败"));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("数据库事务失败"));
    tx.onabort = () => reject(tx.error || new Error("数据库事务被中止"));
  });
}

function nowISO() {
  return new Date().toISOString();
}

/** crypto.randomUUID()，不可用时退化为 v4 伪随机 UUID */
function newId() {
  const c = typeof crypto !== "undefined" ? crypto : null;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();

  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/* ------------------------------------------------------------------ */
/* 字段校验 / 归一化                                                     */
/* ------------------------------------------------------------------ */

function assertDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) {
    throw new Error("日期格式应为 YYYY-MM-DD");
  }
  return value;
}

function assertType(value) {
  if (value !== "expense" && value !== "income") {
    throw new Error("type 只能是 expense 或 income");
  }
  return value;
}

function assertAmount(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error("金额必须为正整数（单位：分）");
  }
  return Math.round(num);
}

function assertCatL1(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("一级分类 catL1 不能为空");
  }
  return value;
}

function asString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

/** 标签归一化：最多 10 个、每个最多 12 字、去重（不区分大小写） */
function normalizeTags(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const seen = new Set();
  for (const item of value) {
    const tag = String(item ?? "").trim().slice(0, 12);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
    if (result.length >= 10) break;
  }
  return result;
}

/** 未软删除 */
function isLive(record) {
  return !!record && (record.deletedAt === null || record.deletedAt === undefined || record.deletedAt === "");
}

/** date desc，再 createdAt desc */
function byDateDesc(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  const ac = a.createdAt || "";
  const bc = b.createdAt || "";
  if (ac !== bc) return ac < bc ? 1 : -1;
  return 0;
}

/** 去向归一化 key：trim + 小写 */
function normalizePayee(value) {
  return asString(value).trim().toLowerCase();
}

/** order 升序，再 createdAt 升序 */
function byOrderAsc(a, b) {
  const rawA = Number(a.order);
  const rawB = Number(b.order);
  const ao = Number.isFinite(rawA) ? rawA : 0;
  const bo = Number.isFinite(rawB) ? rawB : 0;
  if (ao !== bo) return ao - bo;
  const ac = a.createdAt || "";
  const bc = b.createdAt || "";
  if (ac !== bc) return ac < bc ? -1 : 1;
  return 0;
}

/** useCount desc，再 lastUsedAt desc，最后 label 升序（结果稳定） */
function byPayeeRank(a, b) {
  const au = Number(a.useCount) || 0;
  const bu = Number(b.useCount) || 0;
  if (au !== bu) return bu - au;
  const al = a.lastUsedAt || "";
  const bl = b.lastUsedAt || "";
  if (al !== bl) return al < bl ? 1 : -1;
  return asString(a.label).localeCompare(asString(b.label), "zh-Hans-CN");
}

/** 串行化去向记忆的读改写，避免并发触发时 useCount 互相覆盖 */
let payeeWriteChain = Promise.resolve();

function enqueuePayeeWrite(task) {
  const run = payeeWriteChain.then(task, task);
  payeeWriteChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/* ------------------------------------------------------------------ */
/* 连接管理                                                             */
/* ------------------------------------------------------------------ */

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("当前环境不支持 IndexedDB"));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      // v1：记录表（升级时保留已有数据，不删不重建）
      let store;
      if (!db.objectStoreNames.contains(STORE)) {
        store = db.createObjectStore(STORE, { keyPath: "id" });
      } else {
        store = request.transaction.objectStore(STORE);
      }
      if (!store.indexNames.contains("month")) {
        store.createIndex("month", "month", { unique: false });
      }
      if (!store.indexNames.contains("date")) {
        store.createIndex("date", "date", { unique: false });
      }

      // v2：快捷模板 + 去向记忆
      if (!db.objectStoreNames.contains(TEMPLATES)) {
        const templates = db.createObjectStore(TEMPLATES, { keyPath: "id" });
        templates.createIndex("order", "order", { unique: false });
      }
      if (!db.objectStoreNames.contains(PAYEE_MEMORY)) {
        db.createObjectStore(PAYEE_MEMORY, { keyPath: "payee" });
      }

      // v3：键值配置（分类配置、分类序号）
      if (!db.objectStoreNames.contains(META)) {
        db.createObjectStore(META, { keyPath: "key" });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch (_err) {
          /* 忽略 */
        }
      };
      resolve(db);
    };

    request.onerror = () => reject(request.error || new Error("打开数据库失败"));
    request.onblocked = () =>
      reject(new Error("数据库升级被其他页面占用，请关闭其他记账页面后刷新"));
  });
}

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB().catch((err) => {
      dbPromise = null; // 允许下次重试
      throw err;
    });
  }
  return dbPromise;
}

/* ------------------------------------------------------------------ */
/* 初始化                                                               */
/* ------------------------------------------------------------------ */

/**
 * 初始化数据库（建表 / 建索引），完成后清理过期的软删除记录。
 * @returns {Promise<boolean>}
 */
export async function initDB() {
  await getDB();
  try {
    await purgeExpired();
  } catch (err) {
    // 清理失败不应阻塞应用启动
    if (typeof console !== "undefined") console.warn("[db] purgeExpired 失败：", err);
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* 增删改查                                                             */
/* ------------------------------------------------------------------ */

/**
 * 新增记录。
 * @param {object} data {date,type,amountCents,catL1,catL2?,payee?,channel?,note?}
 * @returns {Promise<object>} 完整记录
 */
export async function addRecord(data) {
  if (!data || typeof data !== "object") throw new Error("缺少记录数据");

  const date = assertDate(data.date);
  const now = nowISO();
  const record = {
    id: newId(),
    date,
    month: date.slice(0, 7),
    type: assertType(data.type),
    amountCents: assertAmount(data.amountCents),
    catL1: assertCatL1(data.catL1),
    catL2: asString(data.catL2),
    payee: asString(data.payee),
    channel: asString(data.channel, "微信"),
    note: asString(data.note),
    tags: normalizeTags(data.tags),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  const db = await getDB();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).add(record);
  await txDone(tx);
  return record;
}

/**
 * 按 id 读取（含已软删除的记录，供恢复流程判断）。
 * @param {string} id
 * @returns {Promise<object|undefined>}
 */
export async function getRecord(id) {
  const db = await getDB();
  const tx = db.transaction(STORE, "readonly");
  const record = await requestToPromise(tx.objectStore(STORE).get(id));
  return record;
}

/**
 * 部分更新。保留 id / createdAt，刷新 updatedAt；date 变化时同步 month。
 * @param {string} id
 * @param {object} patch
 * @returns {Promise<object>} 更新后的记录
 */
export async function updateRecord(id, patch) {
  const existing = await getRecord(id);
  if (!existing) throw new Error(`记录不存在：${id}`);

  const next = { ...existing };
  const p = patch && typeof patch === "object" ? patch : {};

  if (p.date !== undefined) {
    const date = assertDate(p.date);
    next.date = date;
    next.month = date.slice(0, 7);
  }
  if (p.type !== undefined) next.type = assertType(p.type);
  if (p.amountCents !== undefined) next.amountCents = assertAmount(p.amountCents);
  if (p.catL1 !== undefined) next.catL1 = assertCatL1(p.catL1);
  if (p.catL2 !== undefined) next.catL2 = asString(p.catL2);
  if (p.payee !== undefined) next.payee = asString(p.payee);
  if (p.channel !== undefined) next.channel = asString(p.channel);
  if (p.note !== undefined) next.note = asString(p.note);
  if (p.tags !== undefined) next.tags = normalizeTags(p.tags);
  if (p.deletedAt !== undefined) {
    next.deletedAt = p.deletedAt === null || p.deletedAt === "" ? null : String(p.deletedAt);
  }

  // 不变字段
  next.id = existing.id;
  next.createdAt = existing.createdAt;
  next.updatedAt = nowISO();

  const db = await getDB();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(next);
  await txDone(tx);
  return next;
}

/**
 * 覆盖写入完整记录（保留 id；仅供 store.importAll 恢复备份使用）。
 * @param {object} data
 * @returns {Promise<object>}
 */
export async function putRecord(data) {
  if (!data || typeof data !== "object") throw new Error("缺少记录数据");
  const date = assertDate(data.date);
  const now = nowISO();
  const record = {
    id: typeof data.id === "string" && data.id !== "" ? data.id : newId(),
    date,
    month: date.slice(0, 7),
    type: assertType(data.type),
    amountCents: assertAmount(data.amountCents),
    catL1: assertCatL1(data.catL1),
    catL2: asString(data.catL2),
    payee: asString(data.payee),
    channel: asString(data.channel, "微信"),
    note: asString(data.note),
    tags: normalizeTags(data.tags),
    createdAt: asString(data.createdAt) || now,
    updatedAt: asString(data.updatedAt) || now,
    deletedAt: data.deletedAt === null || data.deletedAt === undefined || data.deletedAt === ""
      ? null
      : String(data.deletedAt),
  };

  const db = await getDB();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(record);
  await txDone(tx);
  return record;
}

/**
 * 软删除：deletedAt = now。
 * @param {string} id
 * @returns {Promise<object>} 更新后的记录
 */
export async function softRemove(id) {
  const existing = await getRecord(id);
  if (!existing) throw new Error(`记录不存在：${id}`);

  const now = nowISO();
  const next = { ...existing, deletedAt: now, updatedAt: now };

  const db = await getDB();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(next);
  await txDone(tx);
  return next;
}

/**
 * 恢复软删除记录：deletedAt = null。
 * @param {string} id
 * @returns {Promise<object>} 更新后的记录
 */
export async function restoreRecord(id) {
  const existing = await getRecord(id);
  if (!existing) throw new Error(`记录不存在：${id}`);

  const next = { ...existing, deletedAt: null, updatedAt: nowISO() };

  const db = await getDB();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(next);
  await txDone(tx);
  return next;
}

/**
 * 物理删除 deletedAt 早于 3 秒前的记录。
 * @returns {Promise<number>} 删除条数
 */
export async function purgeExpired() {
  const db = await getDB();
  const cutoff = Date.now() - PURGE_GRACE_MS;

  // 先读出待删 id（只读事务），再在写事务中批量删除，避免游标事务失效问题
  const readTx = db.transaction(STORE, "readonly");
  const all = await requestToPromise(readTx.objectStore(STORE).getAll());
  const ids = [];
  for (const record of all) {
    if (!record || !record.deletedAt) continue;
    const time = Date.parse(record.deletedAt);
    if (Number.isFinite(time) && time < cutoff) ids.push(record.id);
  }
  if (ids.length === 0) return 0;

  const writeTx = db.transaction(STORE, "readwrite");
  const store = writeTx.objectStore(STORE);
  for (const id of ids) store.delete(id);
  await txDone(writeTx);
  return ids.length;
}

/**
 * 某月未删除记录，按 date 降序、createdAt 降序。
 * @param {string} month "YYYY-MM"
 * @returns {Promise<object[]>}
 */
export async function getByMonth(month) {
  const key = typeof month === "string" ? month.slice(0, 7) : "";
  if (!MONTH_RE.test(key)) return [];

  const db = await getDB();
  const tx = db.transaction(STORE, "readonly");
  const index = tx.objectStore(STORE).index("month");
  const rows = await requestToPromise(index.getAll(key));
  return rows.filter(isLive).sort(byDateDesc);
}

/**
 * 全部未删除记录，按 date 降序、createdAt 降序。
 * @returns {Promise<object[]>}
 */
export async function getAll() {
  const db = await getDB();
  const tx = db.transaction(STORE, "readonly");
  const rows = await requestToPromise(tx.objectStore(STORE).getAll());
  return rows.filter(isLive).sort(byDateDesc);
}

/**
 * 清空 records（含软删除记录）。
 * @returns {Promise<void>}
 */
export async function clearAll() {
  const db = await getDB();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).clear();
  await txDone(tx);
}

/* ------------------------------------------------------------------ */
/* 快捷模板                                                             */
/* ------------------------------------------------------------------ */

/**
 * 全部模板，按 order 升序（同 order 时 createdAt 升序）。
 * @returns {Promise<object[]>}
 */
export async function listTemplates() {
  const db = await getDB();
  const tx = db.transaction(TEMPLATES, "readonly");
  const rows = await requestToPromise(tx.objectStore(TEMPLATES).getAll());
  return rows.filter((row) => !!row).sort(byOrderAsc);
}

/**
 * 新增模板：自动生成 id / order（当前最大 + 1）/ createdAt。
 * @param {object} data {label,amountCents,catL1,catL2?,payee?}
 * @returns {Promise<object>} 完整模板
 */
export async function addTemplate(data) {
  if (!data || typeof data !== "object") throw new Error("缺少模板数据");

  const label = asString(data.label).trim();
  if (label === "") throw new Error("模板名称不能为空");
  const amountCents = Math.max(0, Math.round(Number(data.amountCents) || 0));
  const catL1 = assertCatL1(data.catL1);

  const rows = await listTemplates();
  const maxOrder = rows.reduce((max, row) => {
    const value = Number(row && row.order);
    return Number.isFinite(value) && value > max ? value : max;
  }, 0);

  const template = {
    id: typeof data.id === "string" && data.id !== "" ? data.id : newId(),
    label,
    amountCents,
    catL1,
    catL2: asString(data.catL2).trim(),
    payee: asString(data.payee).trim(),
    order:
      Number.isFinite(Number(data.order)) && Number(data.order) > 0
        ? Math.floor(Number(data.order))
        : maxOrder + 1,
    createdAt: asString(data.createdAt) || nowISO(),
  };

  const db = await getDB();
  const tx = db.transaction(TEMPLATES, "readwrite");
  tx.objectStore(TEMPLATES).add(template);
  await txDone(tx);
  return template;
}

/**
 * 删除模板（物理删除；不影响已有记录）。
 * @param {string} id
 * @returns {Promise<boolean>} 是否确实删掉了一条
 */
export async function removeTemplate(id) {
  if (typeof id !== "string" || id === "") return false;

  const db = await getDB();
  const readTx = db.transaction(TEMPLATES, "readonly");
  const existing = await requestToPromise(readTx.objectStore(TEMPLATES).get(id));
  if (!existing) return false;

  const writeTx = db.transaction(TEMPLATES, "readwrite");
  writeTx.objectStore(TEMPLATES).delete(id);
  await txDone(writeTx);
  return true;
}

/** 清空模板（仅备份覆盖导入使用） */
export async function clearTemplates() {
  const db = await getDB();
  const tx = db.transaction(TEMPLATES, "readwrite");
  tx.objectStore(TEMPLATES).clear();
  await txDone(tx);
}

/* ------------------------------------------------------------------ */
/* 去向记忆                                                             */
/* ------------------------------------------------------------------ */

/**
 * 按去向取记忆（key 为 trim + 小写）；没有则 null。
 * @param {string} payee
 * @returns {Promise<object|null>}
 */
export async function getPayee(payee) {
  const key = normalizePayee(payee);
  if (key === "") return null;

  const db = await getDB();
  const tx = db.transaction(PAYEE_MEMORY, "readonly");
  const row = await requestToPromise(tx.objectStore(PAYEE_MEMORY).get(key));
  return row || null;
}

/**
 * 记住一笔去向：payee 为空直接返回；否则 useCount + 1，更新分类与 lastUsedAt，
 * label 保留原文（只做 trim）。
 * @param {object} record 至少含 payee；catL1/catL2 可选
 * @returns {Promise<object|null>} 更新后的记忆（payee 为空时 null）
 */
export function rememberPayee(record) {
  const source = record && typeof record === "object" ? record : {};
  const label = asString(source.payee).trim();
  if (label === "") return Promise.resolve(null);

  const key = normalizePayee(label);
  const catL1 = asString(source.catL1);
  const catL2 = asString(source.catL2);

  // 串行执行：避免同一去向并发写入时 useCount 互相覆盖
  return enqueuePayeeWrite(async () => {
    const existing = await getPayee(key);
    const prevCount = existing ? Number(existing.useCount) : 0;
    const next = {
      payee: key,
      label,
      catL1,
      catL2,
      useCount: (Number.isFinite(prevCount) && prevCount > 0 ? Math.floor(prevCount) : 0) + 1,
      lastUsedAt: nowISO(),
    };

    const db = await getDB();
    const tx = db.transaction(PAYEE_MEMORY, "readwrite");
    tx.objectStore(PAYEE_MEMORY).put(next);
    await txDone(tx);
    return next;
  });
}

/**
 * 按 label 前缀搜索去向，useCount desc、lastUsedAt desc；返回 label 数组。
 * @param {string} prefix
 * @param {number} [limit=8]
 * @returns {Promise<string[]>}
 */
export async function searchPayees(prefix, limit = 8) {
  const rawLimit = Number(limit);
  const max = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 8;
  const key = normalizePayee(prefix);

  const db = await getDB();
  const tx = db.transaction(PAYEE_MEMORY, "readonly");
  const rows = await requestToPromise(tx.objectStore(PAYEE_MEMORY).getAll());

  return rows
    .filter((row) => row && typeof row.label === "string")
    .filter((row) => key === "" || row.label.toLowerCase().startsWith(key))
    .sort(byPayeeRank)
    .slice(0, max)
    .map((row) => row.label);
}

/* ------------------------------------------------------------------ */
/* 键值配置（分类配置 / 序号）                                          */
/* ------------------------------------------------------------------ */

/**
 * 读取配置项；不存在返回 undefined。
 * @param {string} key
 */
export async function getMeta(key) {
  if (typeof key !== "string" || key === "") return undefined;
  const db = await getDB();
  const tx = db.transaction(META, "readonly");
  const row = await requestToPromise(tx.objectStore(META).get(key));
  return row ? row.value : undefined;
}

/**
 * 写入配置项。
 * @param {string} key
 * @param {*} value 必须可结构化克隆（这里只放 JSON 数据）
 */
export async function setMeta(key, value) {
  if (typeof key !== "string" || key === "") throw new Error("配置 key 不能为空");
  const db = await getDB();
  const tx = db.transaction(META, "readwrite");
  tx.objectStore(META).put({ key, value });
  await txDone(tx);
  return value;
}

/**
 * 全部记录（含软删除），仅用于“分类是否被引用”的检查。
 * @returns {Promise<object[]>}
 */
export async function getAllRaw() {
  const db = await getDB();
  const tx = db.transaction(STORE, "readonly");
  const rows = await requestToPromise(tx.objectStore(STORE).getAll());
  return rows.filter((row) => !!row);
}
