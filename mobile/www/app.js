/* =========================================================
   数学复习本 · app.js
   两个视图：q=错题 / k=知识点，数据分开存，共用一套标签
   ========================================================= */

/* ===================== storage ===================== */
const K_Q = 'mq_items';
const K_K = 'mq_kps';
const K_P = 'mq_papers';
const K_C_Q = 'mq_collections_q';   // 错题库的合集树
const K_C_K = 'mq_collections_k';   // 知识点库的合集树
const K_SEED = 'mq_seed_papers_v1';   // 内置真题只灌一次，之后不管你删不删都不再自动补

/* 纯逻辑统一放在 lib.js（浏览器与单测共用），此处引用即可 */
const {
  STATUS, STATUS_NEXT, uid, normText,
  makeGramProfile, simFromProfile,
  parseText, parseSearch,
  normalizeQuestion, normalizeKp, scheduleSrs, isDue, dueLabel, DAY,
  normalizePaper, parsePaper, paperWrongToQuestion, mergeSeedPapers,
  cleanAiText, setPaperSteps,
  nextUnmarked, paperProgress,
  sortItems, materializeOrder, reorderItems,
  settleCollections, collectionSubtreeIds, flattenCollections, collectionChildren,
  collectionPath, addCollection, renameCollection, canMoveCollection, moveCollection,
  deleteCollection, collectionCounts, sanitizeItemCollections,
  parseAiJson, normTag, mergeSuggestTags, resolveCollectionPath, resolveCollectionPathSmart,
  pathCreateInfo, findCollectionByPath, applyOrganizePlan,
  buildOrganizeInput, normalizeTaxonomyPlan, applyTaxonomyPlan,
  planKpTaxonomy, applyKpLinks, applyKpExplain, kpUsage, normalizeKpTaxonomy, sampleEvenly, clampMaxTokens,
  kpsMissingContent, fillKpContent, applyKpSink,
  clusterBySimilarity, groupStats,
  bareMathSegments,
} = MQ;

/* ===================== 设置（偏好，与数据分开存） ===================== */
const K_SET = 'mq_settings';
const SET_DEF = { cols: 'auto', theme: 'system', density: 'comfortable', anim: 'on', rail: 'off', sortMode: { q: 'auto', k: 'auto' }, colCollapsed: { q: [], k: [] }, autoBackup: 'on', autoBackupMin: 10 };

function readSettings() {
  try {
    const v = JSON.parse(localStorage.getItem(K_SET));
    return v && typeof v === 'object' ? v : {};
  } catch (e) { return {}; }
}
const settings = Object.assign({}, SET_DEF, readSettings());
// sortMode 是嵌套对象，浅合并会整体覆盖，这里单独补全两库默认值
settings.sortMode = Object.assign({ q: 'auto', k: 'auto' }, settings.sortMode);
// 合集折叠状态同为嵌套对象，按库分开校验为字符串数组
const ccRaw = settings.colCollapsed && typeof settings.colCollapsed === 'object' ? settings.colCollapsed : {};
settings.colCollapsed = {
  q: Array.isArray(ccRaw.q) ? ccRaw.q.filter(x => typeof x === 'string') : [],
  k: Array.isArray(ccRaw.k) ? ccRaw.k.filter(x => typeof x === 'string') : [],
};

function saveSettings() {
  try { localStorage.setItem(K_SET, JSON.stringify(settings)); } catch (e) {}
}

const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
const mqMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const effectiveTheme = () => settings.theme === 'system' ? (mqDark.matches ? 'dark' : 'light') : settings.theme;
const effectiveAnim = () => settings.anim === 'off' ? 'off' : (mqMotion.matches ? 'off' : 'on');

// 实际列数：手机（<768）固定 1 列；宽屏按设置，同时不超过屏幕能容纳的列数
function effectiveCols() {
  const w = window.innerWidth;
  if (w < 768) return 1;
  const cap = Math.max(1, Math.floor((w - 48) / 320));
  let want;
  if (settings.cols === 'auto') want = w >= 1440 ? 3 : (w >= 1024 ? 2 : 1);
  else want = parseInt(settings.cols, 10) || 1;
  return Math.min(want, cap);
}

function applySettings() {
  const root = document.documentElement;
  const cols = effectiveCols();
  root.dataset.theme = effectiveTheme();
  root.dataset.density = settings.density;
  root.dataset.anim = effectiveAnim();
  root.dataset.cols = cols;
  root.style.setProperty('--cols', cols);
  root.style.setProperty('--mainw', cols >= 3 ? '1560px' : (cols === 2 ? '1180px' : '840px'));

  document.querySelectorAll('#setCols button').forEach(b => b.classList.toggle('on', b.dataset.cols === settings.cols));
  document.querySelectorAll('#setTheme button').forEach(b => b.classList.toggle('on', b.dataset.theme === settings.theme));
  document.querySelectorAll('#setDensity button').forEach(b => b.classList.toggle('on', b.dataset.density === settings.density));
  document.querySelectorAll('#setAnim button').forEach(b => b.classList.toggle('on', b.dataset.anim === settings.anim));
  document.querySelectorAll('#setAutoBackup button').forEach(b => b.classList.toggle('on', b.dataset.backup === settings.autoBackup));
  const abMin = document.getElementById('autoBackupMin');
  if (abMin) abMin.value = String(parseInt(settings.autoBackupMin, 10) || 10);

  const sm = (settings.sortMode && settings.sortMode[active]) || 'auto';
  document.querySelectorAll('#setSort button').forEach(b => b.classList.toggle('on', b.dataset.sort === sm));
  const sortLib = document.getElementById('sortLibName');
  if (sortLib) sortLib.textContent = active === 'p' ? '试卷（不适用）' : (active === 'k' ? '知识点' : '错题');
  document.querySelectorAll('#setRail button').forEach(b => b.classList.toggle('on', b.dataset.rail === settings.rail));

  // 宽屏且已「收起」→ 侧栏切成窄竖条；窄屏（<1024）始终是抽屉，不加该类
  if (colTreeEl) {
    colTreeEl.classList.toggle('rail', settings.rail === 'on' && window.innerWidth >= 1024);
    renderColTree();
  }

  const note = document.getElementById('colsNote');
  if (note) {
    note.textContent = window.innerWidth < 768
      ? '当前屏幕较窄，固定 1 列（把窗口拉宽或平板横屏后可多列）。'
      : `当前实际显示 ${cols} 列。`;
  }
}


/* ===================== 图片 / 文本持久化（IndexedDB；文本在 IDB 不可用时回退 localStorage） ===================== */
const K_TRASH = 'mq_trash';
let idbPromise = null;
function idb() {
  if (!idbPromise) {
    idbPromise = new Promise((res, rej) => {
      const rq = indexedDB.open('mqimg', 2);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('imgs')) db.createObjectStore('imgs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  }
  return idbPromise;
}
async function idbPut(rec) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('imgs', 'readwrite');
    tx.objectStore('imgs').put(rec);
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}
async function idbGet(id) {
  const db = await idb();
  return new Promise((res, rej) => {
    const rq = db.transaction('imgs', 'readonly').objectStore('imgs').get(id);
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
  });
}
async function idbDel(id) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('imgs', 'readwrite');
    tx.objectStore('imgs').delete(id);
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}
async function idbKeys() {
  const db = await idb();
  return new Promise((res, rej) => {
    const rq = db.transaction('imgs', 'readonly').objectStore('imgs').getAllKeys();
    rq.onsuccess = () => res(rq.result || []); rq.onerror = () => rej(rq.error);
  });
}
// base64（不含前缀）→ Blob，用于从完整备份还原图片
function b64ToBlob(b64, type) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: type || 'image/jpeg' });
}
// 仍被引用（含回收站、试卷题目）的图片 id 集合，用于清理孤儿图片
function referencedImageIds() {
  const s = new Set();
  const add = list => list.forEach(it => (it.images || []).forEach(id => s.add(id)));
  add(stores.q.items); add(stores.k.items); add(trash.map(t => t.item));
  (stores.p.items || []).forEach(p => add(p.questions || []));
  return s;
}
async function gcImages() {
  try {
    const keep = referencedImageIds();
    const keys = await idbKeys();
    const gone = keys.filter(k => !keep.has(k));
    for (const k of gone) await idbDel(k);
    return gone.length;
  } catch (e) { return 0; }
}

const imgCache = new Map(); // id -> objectURL
async function imgUrl(id) {
  if (imgCache.has(id)) return imgCache.get(id);
  try {
    const rec = await idbGet(id);
    if (!rec || !rec.blob) return null;
    const u = URL.createObjectURL(rec.blob);
    imgCache.set(id, u);
    return u;
  } catch (e) { return null; }
}
function hydrateImages(root) {
  root.querySelectorAll('img[data-img-id]').forEach(el => {
    imgUrl(el.dataset.imgId).then(u => {
      if (u) el.src = u; else el.classList.add('broken');
    });
  });
}
function dropImage(id) {
  const u = imgCache.get(id);
  if (u) { URL.revokeObjectURL(u); imgCache.delete(id); }
  idbDel(id).catch(() => {});
}

// 压缩：默认最长边 1600、JPEG 0.85；小图或压缩后反而更大则保留原图
function compressImage(file, maxSide, quality) {
  const limit = maxSide || 1600;
  const q = quality || 0.85;
  return new Promise(resolve => {
    if (!file || !file.type || !file.type.startsWith('image/')) return resolve(null);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight;
      const scale = Math.min(1, limit / Math.max(w, h));
      if (scale === 1 && file.size <= 200 * 1024) { URL.revokeObjectURL(url); return resolve(file); }
      const outW = Math.max(1, Math.round(w * scale));
      const outH = Math.max(1, Math.round(h * scale));
      const cv = document.createElement('canvas');
      cv.width = outW; cv.height = outH;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, 0, 0, outW, outH);
      URL.revokeObjectURL(url);
      cv.toBlob(b => resolve(b && b.size < file.size ? b : file), 'image/jpeg', q);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

async function attachImages(item, files) {
  let added = 0;
  for (const f of files) {
    const blob = await compressImage(f);
    if (!blob) continue;
    const id = 'img_' + uid();
    await idbPut({ id, blob, type: blob.type || 'image/jpeg', size: blob.size || 0, addedAt: Date.now() });
    item.images = (item.images || []).concat(id);
    added++;
  }
  return added;
}

const imgStrip = it => (it.images && it.images.length)
  ? `<div class="imgs">${it.images.map(id => `<img class="thumb" data-img-id="${esc(id)}" alt="配图" loading="lazy">`).join('')}</div>`
  : '';

function renderThumbs(box, ids, onDelete) {
  if (!ids.length) { box.innerHTML = '<span class="section-label">还没有图片</span>'; return; }
  box.innerHTML = ids.map(id =>
    `<div class="thumb-wrap"><img class="thumb" data-img-id="${esc(id)}" alt="配图"><button class="thumb-del" data-del="${esc(id)}" title="移除">×</button></div>`
  ).join('');
  hydrateImages(box);
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = e => { e.stopPropagation(); onDelete(b.dataset.del); });
}

/* ---------- 图片查看 ---------- */
const lightbox = document.getElementById('lightbox');
const lightboxImg = document.getElementById('lightboxImg');
function openLightbox(src) {
  lightboxImg.src = src;
  lightbox.classList.add('open');
}
document.getElementById('lightboxClose').onclick = () => lightbox.classList.remove('open');
lightbox.onclick = e => { if (e.target === lightbox) lightbox.classList.remove('open'); };
document.addEventListener('click', e => {
  if (!e.target || !e.target.closest) return;
  const t = e.target.closest('img.thumb');
  if (t && t.src) openLightbox(t.src);
});

/* ---------- 回收站（软删除，30 天自动清理） ---------- */
const TRASH_DAYS = 30;
let trash = []; // 启动时由 loadInitial 从 IndexedDB 载入
function saveTrash() { persist(K_TRASH, trash); }
function updateTrashCount() {
  const el = document.getElementById('trashCount');
  if (el) el.textContent = trash.length;
}
function toTrash(kind, item) {
  trash.unshift({ kind, item, deletedAt: Date.now() });
  saveTrash();
  updateTrashCount();
}
function purgeTrash() {
  const limit = TRASH_DAYS * 24 * 3600 * 1000;
  const keep = [], gone = [];
  for (const t of trash) (Date.now() - t.deletedAt > limit ? gone : keep).push(t);
  if (!gone.length) return;
  trash = keep;
  saveTrash();
  gone.forEach(t => (t.item.images || []).forEach(dropImage));
}
function purgeTrashOne(i) {
  const t = trash[i];
  if (!t) return;
  (t.item.images || []).forEach(dropImage);
  trash.splice(i, 1);
  saveTrash();
  updateTrashCount();
}
function restoreTrashOne(i) {
  const t = trash[i];
  if (!t) return;
  const kind = t.kind === 'k' ? 'k' : 'q';
  stores[kind].items.push(stores[kind].norm(t.item));
  saveStore(stores[kind].key, stores[kind].items);
  trash.splice(i, 1);
  saveTrash();
  updateTrashCount();
  refreshTagPicker();
  render();
}

const trashModal = document.getElementById('trashModal');
function renderTrash() {
  const box = document.getElementById('trashList');
  if (!trash.length) {
    box.innerHTML = '<div class="empty" style="padding:24px 0">回收站是空的。</div>';
    return;
  }
  box.innerHTML = trash.map((t, i) => {
    const isK = t.kind === 'k';
    const title = isK ? (t.item.title || '（无名称）') : (t.item.stem || '（无题目）');
    const days = Math.floor((Date.now() - t.deletedAt) / 86400000);
    return `<div class="pvi">
      <div class="section-label" style="margin-bottom:6px">${isK ? '知识点' : '错题'} · 删除于 ${days > 0 ? days + ' 天前' : '今天'}</div>
      <div class="stem">${renderMath(title)}</div>
      <div class="imgs">${(t.item.images || []).map(id => `<img class="thumb" data-img-id="${esc(id)}" alt="配图">`).join('')}</div>
      <div class="row" style="margin-top:8px">
        <button data-restore="${i}">恢复</button>
        <button class="danger" data-purge="${i}">彻底删除</button>
      </div>
    </div>`;
  }).join('');
  hydrateImages(box);
  box.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => { restoreTrashOne(+b.dataset.restore); renderTrash(); });
  box.querySelectorAll('[data-purge]').forEach(b => b.onclick = () => {
    if (confirm('彻底删除，无法恢复。确定？')) { purgeTrashOne(+b.dataset.purge); renderTrash(); }
  });
}
document.getElementById('openTrash').onclick = () => {
  settingsDrawer.classList.remove('open');
  renderTrash();
  trashModal.classList.add('open');
};
document.getElementById('trashClose').onclick = () => trashModal.classList.remove('open');
trashModal.onclick = e => { if (e.target === trashModal) trashModal.classList.remove('open'); };
document.getElementById('trashEmpty').onclick = () => {
  if (!trash.length) return;
  if (!confirm(`彻底删除回收站里的全部 ${trash.length} 项？无法恢复。`)) return;
  trash.forEach(t => (t.item.images || []).forEach(dropImage));
  trash = [];
  saveTrash();
  updateTrashCount();
  renderTrash();
};

/* ---------- 重复检测（bigram 预编译；批量导入时复用同一索引） ---------- */
function dupKey(kind) { return kind === 'k' ? 'title' : 'stem'; }

function buildDupIndex(kind) {
  const key = dupKey(kind);
  const out = [];
  for (const it of stores[kind].items) {
    const p = makeGramProfile(it[key]);
    if (p.len) out.push({ item: it, profile: p });
  }
  return out;
}
function findDupIn(index, value) {
  if (!normText(value)) return null;
  let best = null;
  for (const p of index) {
    const s = simFromProfile(p.profile, value);
    if (s >= 0.85 && (!best || s > best.score)) best = { score: s, item: p.item };
  }
  return best;
}
// 统计一批待导入项里，有多少与现有条目高度相似
function countDups(kind, incoming) {
  const key = dupKey(kind);
  const index = buildDupIndex(kind);
  let n = 0;
  for (const o of incoming) {
    const val = o && o[key];
    if (!normText(val)) continue;
    if (findDupIn(index, val)) n++;
  }
  return n;
}

/* ---------- 持久化：优先 IndexedDB（容量大），不可用时回退 localStorage ---------- */
const KV_STORE = 'kv';
function lsRead(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return undefined; } }

async function idbKVGet(key) {
  const db = await idb();
  return new Promise((res, rej) => {
    const rq = db.transaction(KV_STORE, 'readonly').objectStore(KV_STORE).get(key);
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
  });
}
async function idbKVPut(key, json) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(KV_STORE, 'readwrite');
    tx.objectStore(KV_STORE).put({ key, json });
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}
// 读：IndexedDB 优先；IDB 不可用时读 localStorage
async function kvGet(key) {
  try {
    const rec = await idbKVGet(key);
    return rec === undefined ? undefined : JSON.parse(rec.json);
  } catch (e) { return lsRead(key); }
}
// 写：IndexedDB 优先，同时在 localStorage 留一份小副本作第二道保险。
// 之前会在写入成功后删除 localStorage 副本，导致 IndexedDB 一旦被系统清理就彻底没有副本。
async function persist(key, val) {
  const json = JSON.stringify(val);
  let mirrored = false;
  try { localStorage.setItem(key, json); mirrored = true; } catch (e) { /* 超出 5MB 配额时忽略，IDB 仍是主存储 */ }
  try {
    await idbKVPut(key, json);
    noteDataChanged(key);
    return true;
  } catch (e) {
    if (mirrored) { noteDataChanged(key); return true; }
    alert('本地存储写入失败（可能是隐私模式或空间不足），建议先「导出」备份。');
    return false;
  }
}
// 沿用 saveStore 名字：触发异步写入，不阻塞 UI
function saveStore(key, list) { return persist(key, list); }

function seedQuestions() {
  const now = Date.now();
  return [
    {
      id: uid(), status: 'new', tags: ['二次函数', '最值'], createdAt: now, updatedAt: now,
      stem: '求函数 $f(x)=x^{2}-2x+1$ 的最小值，并指出取最小值时 $x$ 的取值。',
      analysis: '配方得 $f(x)=(x-1)^{2}$。因为 $(x-1)^{2}\\ge 0$，所以最小值为 $0$，当且仅当 $x=1$ 时取得。',
      knowledge: '二次函数顶点式 $y=a(x-h)^{2}+k$，顶点为 $(h,k)$。当 $a>0$ 时开口向上，顶点处取最小值。易错点：忘记验证取等条件。',
    },
    {
      id: uid(), status: 'reviewing', tags: ['导数', '单调性'], createdAt: now, updatedAt: now,
      stem: "已知 $f(x)=x^{3}-3x$，求 $f(x)$ 的单调递增区间。",
      analysis: "求导得 $f'(x)=3x^{2}-3=3(x-1)(x+1)$。令 $f'(x)>0$，解得 $x<-1$ 或 $x>1$，故单调递增区间为 $(-\\infty,-1)$ 与 $(1,+\\infty)$。",
      knowledge: "用导数判断单调性：$f'(x)>0$ 的区间上 $f$ 递增，$f'(x)<0$ 的区间上递减。易错点：区间端点是否可取、以及导数为零的点。",
    },
  ];
}

function seedKps() {
  const now = Date.now();
  return [
    {
      id: uid(), status: 'new', tags: ['函数', '二次函数'], createdAt: now, updatedAt: now,
      title: '二次函数顶点式',
      content: '把二次函数写成 $y=a(x-h)^{2}+k$ 的形式，顶点坐标为 $(h,k)$。当 $a>0$ 时开口向上，顶点处取最小值；当 $a<0$ 时开口向下，顶点处取最大值。\n易错点：配方时符号容易出错；取最值要验证取等条件。',
    },
    {
      id: uid(), status: 'reviewing', tags: ['导数', '单调性'], createdAt: now, updatedAt: now,
      title: '用导数判断单调性',
      content: '$f\'(x)>0$ 的区间上 $f$ 单调递增，$f\'(x)<0$ 的区间上单调递减。\n步骤：求导 → 解 $f\'(x)=0$ → 列表判断各区间导数符号。\n易错点：单调区间端点是否可取；导数不存在的点要单独讨论。',
    },
  ];
}

const stores = {
  q: { key: K_Q, norm: normalizeQuestion, items: [] },
  k: { key: K_K, norm: normalizeKp, items: [] },
  p: { key: K_P, norm: normalizePaper, items: [] },
};

/* 合集树：错题、知识点各一棵（试卷视图不使用） */
const colStores = { q: [], k: [] };
const colKey = kind => kind === 'k' ? K_C_K : K_C_Q;
const saveCols = kind => persist(colKey(kind), colStores[kind]);
// 合集树/未分类在侧栏里作为「虚拟节点」的筛选值
const COL_ALL = '__all__';

// 这台设备以前是否用过（有历史痕迹）：用来区分「第一次打开」和「数据读不出来」
async function hadHistory() {
  try { if (localStorage.getItem(K_SEED)) return true; } catch (e) {}
  try { if (localStorage.getItem(K_LASTEXPORT)) return true; } catch (e) {}
  try {
    const t = await kvGet(K_TRASH);
    if (Array.isArray(t) && t.length) return true;
  } catch (e) {}
  try {
    const imgs = await idbKeys();
    if (imgs && imgs.length) return true;
  } catch (e) {}
  try {
    const cq = await kvGet(K_C_Q);
    if (Array.isArray(cq) && cq.length) return true;
  } catch (e) {}
  return false;
}

const missingKeys = [];   // 启动时读不到、但设备有历史痕迹的键（不再自动填充，留给救援页）
let dataMissing = false;

// 启动时从 IndexedDB 载入（并把旧版 localStorage 数据迁移过来）
async function loadInitial() {
  const usedBefore = await hadHistory();

  for (const kind of ['q', 'k', 'p']) {
    const key = stores[kind].key;
    let raw = await kvGet(key);
    if (!Array.isArray(raw)) raw = lsRead(key);
    if (Array.isArray(raw)) {
      stores[kind].items = raw.map(stores[kind].norm);
      await persist(key, stores[kind].items);
    } else if (usedBefore) {
      // 设备用过、但现在读不到：绝不灌示例数据覆盖，先留空并提示去数据救援
      stores[kind].items = [];
      missingKeys.push(key);
    } else {
      // 确实是第一次打开，才灌示例
      stores[kind].items = (kind === 'q' ? seedQuestions() : (kind === 'k' ? seedKps() : [])).map(stores[kind].norm);
      await persist(key, stores[kind].items);
    }
  }
  dataMissing = missingKeys.includes(K_Q) || missingKeys.includes(K_K);
  // 合集树（两库各一棵）
  for (const kind of ['q', 'k']) {
    const key = colKey(kind);
    let raw = await kvGet(key);
    if (!Array.isArray(raw)) raw = lsRead(key);
    colStores[kind] = settleCollections(Array.isArray(raw) ? raw : []);
    await persist(key, colStores[kind]);
    // 把指向已不存在合集的条目纠正为「未分类」，保证筛选与计数口径一致
    if (sanitizeItemCollections(stores[kind].items, colStores[kind])) await persist(stores[kind].key, stores[kind].items);
  }
  let t = await kvGet(K_TRASH);
  if (!Array.isArray(t)) t = lsRead(K_TRASH);
  trash = Array.isArray(t) ? t : [];
  await seedBuiltinPapers();
}

// 首次启动灌入内置数一真题（只灌一次；你删掉后不再自动补回，也不会覆盖你新建的试卷）
async function seedBuiltinPapers() {
  try { if (localStorage.getItem(K_SEED)) return; } catch (e) { return; }
  try {
    const res = await fetch('papers-data.json', { cache: 'no-store' });
    if (!res || !res.ok) return;          // 拿不到（离线/不存在）就下次再说，不写标记
    const seeds = await res.json();
    const add = mergeSeedPapers(stores.p.items, seeds);
    if (add.length) {
      stores.p.items = stores.p.items.concat(add);
      await persist(K_P, stores.p.items);
    }
    try { localStorage.setItem(K_SEED, '1'); } catch (e) {}
  } catch (e) {}
}

/* ===================== 视图定义 ===================== */
const DEF = {
  q: {
    noun: '道错题',
    addLabel: '+ 新增错题',
    randomLabel: '随机一题',
    overviewTitle: '随机一题 · 先自己想，再展开',
    fieldLabels: { stem: '题目（公式用 $...$）', analysis: '解析', knowledge: '知识点讲解', myAnswer: '我的错误答案（可选）' },
    importFieldMap: { 题目: 'stem', 解析: 'analysis', 知识点: 'knowledge', 我的错误答案: 'myAnswer', 标签: 'tags', 合集: 'collection' },
    importRequired: '题目',
    importExample: [
      '【题目】',
      '求函数 $f(x)=x^2-2x+1$ 的最小值。',
      '【解析】',
      '第 1 步：看二次项系数。$a=1>0$，抛物线开口向上，所以最小值在顶点处取得。',
      '第 2 步：求对称轴。代入对称轴公式 $x=-\\frac{b}{2a}$，得 $$x=-\\frac{-2}{2\\times 1}=1$$',
      '第 3 步：配方验证。$x^2-2x+1$ 本身是完全平方式：$$x^2-2x+1=(x-1)^2$$',
      '第 4 步：读出顶点。对照顶点式 $y=a(x-h)^2+k$，得 $h=1$、$k=0$，顶点为 $(1,0)$。',
      '第 5 步：下结论。开口向上时最小值就是顶点的纵坐标，故最小值为 $0$，在 $x=1$ 处取得。',
      '【知识点】',
      '二次函数顶点式 $y=a(x-h)^2+k$：顶点为 $(h,k)$；$a>0$ 时开口向上、有最小值 $k$，$a<0$ 时开口向下、有最大值 $k$。',
      '【合集】',
      '高等数学/二次函数',
      '【我的错误答案】',
      '（选填：我当时是怎么错的）',
      '【标签】',
      '二次函数, 最值',
      '',
      '多题之间用单独一行 === 分隔',
    ].join('\n'),
    main: it => `<div class="stem">${renderMath(it.stem)}</div>`,
    details: it => [
      { label: '查看我的错误答案', text: it.myAnswer || '' },
      { label: '查看解析', text: it.analysis },
      { label: '查看知识点讲解', text: it.knowledge },
    ],
    hay: it => [it.stem, it.analysis, it.knowledge, it.myAnswer || '', it.tags.join(' ')].join(' '),
    previewMain: o => o.stem || '（无题目）',
    previewInfo: o => `解析 ${o.analysis ? '✓' : '✗'} · 知识点 ${o.knowledge ? '✓' : '✗'} · 标签 ${o.tags.length}`,
  },
  k: {
    noun: '个知识点',
    addLabel: '+ 新增知识点',
    randomLabel: '随机一个知识点',
    overviewTitle: '只看知识点 · 先回忆，再展开',
    fieldLabels: { title: '知识点名称', content: '讲解（公式用 $...$）' },
    importFieldMap: { 知识点: 'title', 讲解: 'content', 标签: 'tags', 合集: 'collection' },
    importRequired: '知识点',
    importExample: [
      '【知识点】',
      '二次函数顶点式',
      '【讲解】',
      '第 1 步：定义。把二次函数写成 $y=a(x-h)^2+k$（$a\\ne 0$）的形式叫顶点式，顶点坐标是 $(h,k)$、对称轴是 $x=h$。',
      '第 2 步：为什么成立。因为 $(x-h)^2\\ge 0$ 恒成立，所以 $a>0$ 时 $y\\ge k$、$a<0$ 时 $y\\le k$，最值可以直接从式子里读出来。',
      '第 3 步：怎么用。把一般式 $y=ax^2+bx+c$ 配方：$$y=a\\left(x+\\frac{b}{2a}\\right)^2+\\frac{4ac-b^2}{4a}$$ 由此得 $h=-\\frac{b}{2a}$、$k=\\frac{4ac-b^2}{4a}$。',
      '第 4 步：易错点。配方要先提出二次项系数 $a$ 再配平方，别在提出 $a$ 之前直接对 $bx$ 配；$a$ 的符号决定最值是最大还是最小。',
      '【合集】',
      '高等数学/二次函数',
      '【标签】',
      '函数, 二次函数',
      '',
      '多个知识点之间用单独一行 === 分隔',
    ].join('\n'),
    main: it => `<div class="stem"><span class="kp-badge">知识点</span>${renderMath(it.title)}</div>`,
    details: it => [{ label: '查看讲解', text: it.content }],
    hay: it => [it.title, it.content, it.tags.join(' ')].join(' '),
    previewMain: o => o.title || '（无名称）',
    previewInfo: o => `讲解 ${o.content ? '✓' : '✗'} · 标签 ${o.tags.length}`,
  },
  p: { noun: '张试卷', addLabel: '+ 新增试卷', randomLabel: '随机一题' },
};

const PAGE = 20;
const views = {
  q: { visibleCount: PAGE, selected: new Set(), selectMode: false, groupMode: false, activeTags: new Set(), tagMode: 'all', search: '', status: '', starOnly: false, dueOnly: false, collectionFilter: COL_ALL },
  k: { visibleCount: PAGE, selected: new Set(), selectMode: false, groupMode: false, activeTags: new Set(), tagMode: 'all', search: '', status: '', starOnly: false, dueOnly: false, collectionFilter: COL_ALL },
  p: { visibleCount: PAGE, selected: new Set(), selectMode: false, groupMode: false, activeTags: new Set(), tagMode: 'all', search: '', status: '', starOnly: false, dueOnly: false },
};
let active = 'q';
let editingId = null;
let pending = [];
let pendingAnim = false;
// 记录已展开的折叠区（键为 `itemId|label`），使重渲染后不丢失展开状态
const openDetails = new Set();

const cur = () => views[active];
const curItems = () => stores[active].items;
const saveActive = () => saveStore(stores[active].key, curItems());

/* ===================== render ===================== */
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// KaTeX 结果缓存：题库里同一公式会反复出现（如多条错题共用「$f'(x)=3x^2-3$」），
// 每次重渲染都重算一遍是白费。按「模式 + 源串」做 FIFO 缓存，上限 400 条避免无限增长。
const KATEX_CACHE_MAX = 400;
const katexCache = new Map();
function katexHTML(src, display) {
  const key = (display ? 'D' : 'I') + src;
  const hit = katexCache.get(key);
  if (hit !== undefined) return hit;
  let out;
  // App 端只输出 HTML（不生成 MathML 副本）：DOM 节点约减半，长列表明显更流畅
  try { out = katex.renderToString(src, { displayMode: !!display, throwOnError: false, output: 'html' }); }
  catch (e) { out = null; }        // 解析失败：交给调用方退回纯文本（不缓存失败结果）
  if (out === null) return null;
  if (katexCache.size >= KATEX_CACHE_MAX) katexCache.delete(katexCache.keys().next().value);
  katexCache.set(key, out);
  return out;
}

// 依次识别：$$...$$ / \[...\] 行间公式，$...$ / \(...\) 行内公式，
// 以及没有任何定界符的裸 LaTeX（如部分 AI 直接输出 y'' = \frac{dp}{dx} …）。
function renderMath(text) {
  if (!text) return '';
  const parts = text.split(/(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([\s\S]+?\\\))/g);
  return parts.map(p => {
    let m, html;
    if ((m = p.match(/^\$\$([\s\S]+?)\$\$$/)) || (m = p.match(/^\\\[([\s\S]+?)\\\]$/))) {
      html = katexHTML(m[1], true);
      return html === null ? esc(p) : html;
    }
    if ((m = p.match(/^\$([^$]+?)\$$/)) || (m = p.match(/^\\\(([\s\S]+?)\\\)$/))) {
      html = katexHTML(m[1], false);
      return html === null ? esc(p) : html;
    }
    return renderBareMath(p);
  }).join('');
}

// 无定界符文本：切出裸 LaTeX 片段后渲染，其余按普通文本处理（保留换行）
function renderBareMath(text) {
  return bareMathSegments(text).map(seg => {
    if (seg.t === 'text') return esc(seg.v).replace(/\n/g, '<br>');
    const html = katexHTML(seg.v, !!seg.display);
    return html === null ? esc(seg.v) : html;
  }).join('');
}

const listEl = document.getElementById('list');
const countEl = document.getElementById('count');
const searchEl = document.getElementById('search');
const statusEl = document.getElementById('statusFilter');
const loadMoreRow = document.getElementById('loadMoreRow');
const addBtn = document.getElementById('addBtn');
const randomBtn = document.getElementById('randomBtn');
const tabEls = [...document.querySelectorAll('.tab')];

// 搜索文本缓存：按 id + updatedAt 命中，避免每次筛选重新拼接。
// 有上限：反复导入/删除后条目会累积成垃圾，涨到上限就整批清掉（重建很便宜）。
const HAY_CACHE_MAX = 2000;
const hayCache = new Map();
function hayOf(it, kind) {
  const c = hayCache.get(it.id);
  if (c && c.u === it.updatedAt) return c.hay;
  const hay = DEF[kind || active].hay(it).toLowerCase();
  if (hayCache.size >= HAY_CACHE_MAX) hayCache.clear();
  hayCache.set(it.id, { u: it.updatedAt, hay });
  return hay;
}

// kind 可指定库（q / k），缺省为当前标签页
function currentFiltered(kind) {
  const kd = kind || active;
  const v = views[kd];
  const s = parseSearch(v.search);
  const now = Date.now();
  // 合集筛选：null = 未分类；其余 = 该合集及其子合集；COL_ALL = 不过滤
  const cf = v.collectionFilter;
  const subIds = (cf && cf !== COL_ALL) ? collectionSubtreeIds(colStores[kd] || [], cf) : null;
  const out = stores[kd].items.filter(it => {
    if (cf !== COL_ALL) {
      if (cf == null) { if (it.collectionId) return false; }
      else if (!it.collectionId || !subIds.has(it.collectionId)) return false;
    }
    if (v.status && it.status !== v.status) return false;
    if (s.status && it.status !== s.status) return false;
    if (v.starOnly && !it.star) return false;
    if (s.star && !it.star) return false;
    if (v.dueOnly && !isDue(it, now)) return false;
    if (s.due && !isDue(it, now)) return false;
    // 标签筛选：默认「同时满足全部（交集）」；由「相关 X 个」跳转时改为「满足其一（并集）」，与计数口径一致
    if (v.activeTags.size) {
      const hit = v.tagMode === 'any'
        ? [...v.activeTags].some(t => it.tags.includes(t))
        : [...v.activeTags].every(t => it.tags.includes(t));
      if (!hit) return false;
    }
    if (s.tags.length && !s.tags.every(t => it.tags.includes(t))) return false;
    if (s.text && !hayOf(it, kd).includes(s.text)) return false;
    return true;
  });
  // 按当前库的排序模式：自动=创建时间倒序（新增的排最前）；手动=order（新条目 order=null 排最前）
  return sortItems(out, (settings.sortMode && settings.sortMode[kd]) || 'auto');
}

function bindLazy(detailsEl, key, text, emptyLabel) {
  const body = detailsEl.querySelector('.body');
  const paint = () => {
    if (body.dataset.done === '1') return;
    body.innerHTML = text ? renderMath(text) : `<span class="section-label">${emptyLabel}</span>`;
    body.dataset.done = '1';
  };
  if (detailsEl.open) paint();
  detailsEl.addEventListener('toggle', () => {
    if (detailsEl.open) { openDetails.add(key); paint(); }
    else openDetails.delete(key);
  });
}

// 与「另一库」的关联数：只按 kpIds 算（错题↔知识点多对多），不再用标签交集
function relatedCount(it) {
  if (active === 'k') return kpUsage(stores.q.items).get(it.id) || 0;
  return (it.kpIds || []).length;
}

// 统一的复习动作：切换状态并安排下次复习时间（SRS）
function applyStatus(item, next) {
  item.status = next;
  item.updatedAt = Date.now();
  scheduleSrs(item, next);
  saveActive();
}

function makeCard(it) {
  const d = DEF[active];
  const v = cur();
  const canDrag = dragAllowed();
  const card = document.createElement('div');
  card.className = 'card' + (canDrag ? ' has-drag' : '');
  card.dataset.id = it.id;
  const tags = it.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('');
  const rc = relatedCount(it); // 只计算一次
  const rel = rc
    ? `<span class="relchip" data-rel="1">相关${active === 'k' ? '错题' : '知识点'} ${rc} ${active === 'k' ? '道' : '个'}</span>` : '';
  const due = `<span class="duechip${isDue(it) ? ' due' : ''}" data-due="1" title="点击标记为「复习中」">🕒 ${dueLabel(it)}</span>`;
  const src = it.fromPaper
    ? `<span class="relchip" data-frompaper="1" title="来自试卷，点击查看原卷">来自试卷</span>` : '';
  const col = it.collectionId ? collectionById(active, it.collectionId) : null;
  const colChip = col
    ? `<span class="colchip" data-col="${esc(col.id)}" title="所属合集，点击只看这个合集">📁 ${esc(col.name)}</span>` : '';
  // 「我的错误答案」为空时不显示该折叠区，避免噪音
  const dets = d.details(it).filter(x => x.label !== '查看我的错误答案' || x.text);
  card.innerHTML = `
    ${v.selectMode ? `<input type="checkbox" class="chk" data-act="pick" ${v.selected.has(it.id) ? 'checked' : ''}>` : ''}
    ${canDrag ? `<button type="button" class="drag-handle" data-act="drag" title="按住拖拽调整顺序" aria-label="拖拽排序">⠿</button>` : ''}
    ${d.main(it)}
    ${imgStrip(it)}
    <div class="meta">
      <button class="star ${it.star ? 'on' : ''}" data-act="star" title="${it.star ? '取消收藏' : '收藏'}">${it.star ? '★' : '☆'}</button>
      ${tags}${rel}${src}${colChip}
      <div class="cardacts">
        ${due}
        <span class="status ${it.status}" data-act="status">● ${STATUS[it.status]}</span>
        <button class="link" data-act="edit">编辑</button>
        <button class="link" data-act="delete">删除</button>
      </div>
    </div>
    ${dets.map(x => {
      const key = it.id + '|' + x.label;
      return `<details data-key="${esc(key)}"${openDetails.has(key) ? ' open' : ''}><summary>${x.label}</summary><div class="body"></div></details>`;
    }).join('')}
  `;
  card.querySelectorAll('details').forEach((el, i) => bindLazy(el, it.id + '|' + dets[i].label, dets[i].text, '（暂无）'));

  card.querySelector('[data-act="status"]').onclick = () => {
    applyStatus(it, STATUS_NEXT[it.status]);
    const el = card.querySelector('[data-act="status"]');
    el.className = 'status ' + it.status;
    el.textContent = '● ' + STATUS[it.status];
    const dueEl = card.querySelector('[data-due]');
    if (dueEl) { dueEl.textContent = '🕒 ' + dueLabel(it); dueEl.classList.toggle('due', isDue(it)); }
    // 状态筛选 / 待复习筛选生效时，列表组成会变化，需要整体重渲染
    if (v.status || v.dueOnly) render();
  };
  card.querySelector('[data-act="star"]').onclick = () => {
    it.star = !it.star;
    saveActive();
    const btn = card.querySelector('[data-act="star"]');
    btn.classList.toggle('on', it.star);
    btn.textContent = it.star ? '★' : '☆';
    btn.title = it.star ? '取消收藏' : '收藏';
    if (v.starOnly && !it.star) render();
  };
  card.querySelector('[data-act="edit"]').onclick = () => openEdit(it);
  card.querySelector('[data-act="delete"]').onclick = () => {
    if (confirm('移入回收站？30 天内可在「设置 → 回收站」恢复。')) {
      toTrash(active, it);
      stores[active].items = curItems().filter(x => x.id !== it.id);
      // 删掉的是知识点 → 同时从各错题的 kpIds 摘掉它，避免悬空引用
      if (active === 'k') {
        stores.q.items = stores.q.items.map(q =>
          (q.kpIds || []).includes(it.id)
            ? Object.assign({}, q, { kpIds: q.kpIds.filter(x => x !== it.id), updatedAt: Date.now() })
            : q);
        saveStore(stores.q.key, stores.q.items);
      }
      v.selected.delete(it.id);
      saveActive();
      refreshTagPicker();
      render();
    }
  };
  const pick = card.querySelector('[data-act="pick"]');
  if (pick) pick.onchange = () => {
    pick.checked ? v.selected.add(it.id) : v.selected.delete(it.id);
    updateToolbar();
    if (v.groupMode) render();
  };
  const relEl = card.querySelector('[data-rel]');
  if (relEl) relEl.onclick = () => {
    const other = active === 'k' ? 'q' : 'k';
    const ov = views[other];
    ov.activeTags = new Set(it.tags);
    ov.tagMode = 'any';          // 与「相关 X 个」的计数口径一致：命中任一标签即算相关
    ov.visibleCount = PAGE;
    ov.search = '';
    ov.status = '';
    ov.starOnly = false;
    ov.dueOnly = false;
    ov.selectMode = false;
    ov.selected.clear();
    switchView(other);
  };
  const srcEl = card.querySelector('[data-frompaper]');
  if (srcEl) srcEl.onclick = () => {
    if (it.fromPaper && paperOf(it.fromPaper.paperId)) openPaper(it.fromPaper.paperId);
    else alert('原试卷已删除。');
  };
  const colEl = card.querySelector('[data-col]');
  if (colEl) colEl.onclick = () => {
    v.collectionFilter = colEl.dataset.col;
    closeColDrawerIfNarrow();
    applyFilters();
  };
  // 移动端：长按 0.5 秒进入多选并选中该项
  let pressT = null, moved = false;
  card.addEventListener('touchstart', () => {
    if (v.selectMode) return;
    moved = false;
    pressT = setTimeout(() => {
      if (moved) return;
      enterSelectMode([it.id]);
      if (navigator.vibrate) navigator.vibrate(15);
      const s = window.getSelection && window.getSelection();
      if (s && s.removeAllRanges) s.removeAllRanges();
    }, 500);
  }, { passive: true });
  card.addEventListener('touchmove', () => { moved = true; clearTimeout(pressT); }, { passive: true });
  card.addEventListener('touchend', () => clearTimeout(pressT));
  card.addEventListener('touchcancel', () => { moved = true; clearTimeout(pressT); });

  if (canDrag) {
    const handle = card.querySelector('[data-act="drag"]');
    if (handle) bindDragHandle(handle);
  }

  return card;
}

/* ===================== 试卷：全屏试卷页（打开后）===================== */

let pqEditing = null;   // { paperId, questionId } —— 单题编辑弹层（编辑页）用

// 试卷页状态（打开后）：判分/重做、专注、仅看错题、答案显隐、当前题
const paperState = {
  paperId: null,
  mode: 'grade',        // 'grade' 判分 | 'redo' 重做
  focus: false,         // 专注模式（一题一屏）
  wrongOnly: false,     // 仅看错题
  showAnswers: false,   // 重做模式下整卷显示答案
  revealed: new Set(),  // 重做模式下逐题手动揭示过的题 id
  curId: null,          // 当前题 id（导航高亮 / 专注当前题）
  solving: new Set(),   // 正在让 AI 解题的题 id
};

function paperOf(id) { return stores.p.items.find(p => p.id === id); }
function curPaper() { return paperOf(paperState.paperId); }

function addPaperWrongToBook() {
  const p = curPaper();
  if (!p) return;
  // 已在本子里（按 fromPaper 判重）的题目 id
  const inBook = new Set(
    stores.q.items
      .filter(it => it.fromPaper && it.fromPaper.paperId === p.id)
      .map(it => it.fromPaper.questionId)
  );
  const raws = paperWrongToQuestion(p, Date.now()).filter(raw => !inBook.has(raw.fromPaper.questionId));
  if (!raws.length) { alert('没有可加入的题（未标错题，或都已在错题本）。'); return; }
  const added = raws.map(raw => normalizeQuestion(raw));
  duplicatePaperImages(added).then(() => {
    added.forEach(it => stores.q.items.push(it));
    // 回写 linkedQid，标记这些题已在错题本
    added.forEach(it => {
      const q = p.questions.find(x => x.id === it.fromPaper.questionId);
      if (q) q.linkedQid = it.id;
    });
    p.updatedAt = Date.now();
    saveStore(K_Q, stores.q.items);
    savePapers();
    refreshTagPicker();
    renderPaperView();
    alert(`已加入错题本 ${added.length} 道（解析留空，可在错题本里用「复制提示词」让 AI 补解析）。`);
  });
}

// 试卷题目若带配图，复制一份给错题条目：避免「删其一影响另一个」的共享引用
async function duplicatePaperImages(items) {
  for (const it of items) {
    if (!it.images || !it.images.length) continue;
    const copies = [];
    for (const id of it.images) {
      try {
        const rec = await idbGet(id);
        if (!rec || !rec.blob) continue;
        const nid = 'img_' + uid();
        await idbPut({ id: nid, blob: rec.blob, type: rec.type || 'image/jpeg', size: rec.blob.size || 0, addedAt: Date.now() });
        copies.push(nid);
      } catch (e) { /* 单张复制失败则忽略，宁可少一张也不留下悬空引用 */ }
    }
    it.images = copies;
  }
}

function openPaper(id) {
  paperState.paperId = id;
  paperState.mode = 'grade';       // 默认判分模式
  paperState.focus = false;
  paperState.wrongOnly = false;
  paperState.showAnswers = false;
  paperState.revealed = new Set();
  paperState.curId = null;
  paperState.solving = new Set();
  renderPaperView();
  document.getElementById('paperView').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closePaperView() {
  document.getElementById('paperView').classList.remove('open');
  document.body.style.overflow = '';
  paperState.paperId = null;
  renderPapers();      // 刷新卡片「错 n」统计
}

let paperToastTimer = null;
function paperToast(msg) {
  const view = document.getElementById('paperView');
  let el = document.getElementById('paperToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'paperToast';
    el.className = 'paper-toast';
    view.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(paperToastTimer);
  paperToastTimer = setTimeout(() => el.classList.remove('show'), 1600);
}

// 当前可见题目（应用「仅看错题」）
function paperVisibleQuestions(p) {
  return p.questions.filter(q => !paperState.wrongOnly || q.wrong === 'wrong');
}
// 答案是否对某题可见：判分模式始终可见；重做模式需整卷开或该题已揭示
function paperAnswerVisible(q) {
  return MQ.answerVisible(paperState.mode, paperState.showAnswers, paperState.revealed, q.id);
}
// 更新某题三态（沿用 papers 数据结构，只改 wrong 字段）
function setPaperQ(qid, patch) {
  const p = curPaper();
  const q = p && p.questions.find(x => x.id === qid);
  if (!q) return;
  Object.assign(q, patch);
  p.updatedAt = Date.now();
  savePapers();
}

// 整块渲染：工具栏状态 → 题号导航条 → 题目区 → 底栏
function renderPaperView() {
  const p = curPaper();
  if (!p) { closePaperView(); return; }
  const bodyEl = document.querySelector('.paperview-body');
  const keepTop = bodyEl ? bodyEl.scrollTop : 0;

  document.getElementById('paperViewTitle').textContent = p.title;
  document.getElementById('paperModeSec').querySelectorAll('button')
    .forEach(b => b.classList.toggle('on', b.dataset.mode === paperState.mode));
  document.getElementById('paperWrongOnlyBtn').classList.toggle('on', paperState.wrongOnly);
  const ansBtn = document.getElementById('paperAnsBtn');
  ansBtn.disabled = paperState.mode === 'grade';
  ansBtn.classList.toggle('on', paperState.showAnswers);
  ansBtn.textContent = paperState.showAnswers ? '隐藏答案' : '显示答案';

  const qs = paperVisibleQuestions(p);
  if (!qs.some(q => q.id === paperState.curId)) paperState.curId = qs.length ? qs[0].id : null;

  renderPaperNav(p, qs);

  const qsEl = document.getElementById('paperQs');
  const focusEl = document.getElementById('paperFocus');
  const footEl = document.getElementById('paperFoot');
  if (paperState.focus) {
    qsEl.style.display = 'none'; focusEl.style.display = '';
    renderPaperFocus(p, qs, focusEl);
    footEl.innerHTML = '<button id="paperPrev">‹ 上一题</button><button id="paperNext">下一题 ›</button>';
    footEl.querySelector('#paperPrev').onclick = () => paperStep(-1);
    footEl.querySelector('#paperNext').onclick = () => paperStep(1);
  } else {
    qsEl.style.display = ''; focusEl.style.display = 'none';
    renderPaperList(p, qs, qsEl);
    footEl.innerHTML = '<span class="spacer"></span><button class="primary" id="paperNextUnmarked">跳到下一道未标</button>';
    footEl.querySelector('#paperNextUnmarked').onclick = jumpToNextUnmarked;
  }

  const body2 = document.querySelector('.paperview-body');
  if (body2) body2.scrollTop = keepTop;
  hydrateImages(qsEl);
  hydrateImages(focusEl);
}

// 右侧/顶部题号导航条：进度 + 每题的 对/错/未标 颜色方块 + 当前高亮
function renderPaperNav(p, qs) {
  const pr = paperProgress(p.questions);
  const nav = document.getElementById('paperNav');
  nav.innerHTML = `
    <div class="paper-nav-head">
      <span class="section-label">已标 ${pr.marked} / 共 ${pr.total}</span>
      <span class="badge-note">错 ${pr.wrong}</span>
    </div>
    <div class="paper-nav-grid">
      ${qs.map(q => `<button class="paper-nav-sq ${q.wrong}${q.id === paperState.curId ? ' cur' : ''}" data-qid="${esc(q.id)}" title="第 ${q.no} 题">${q.no}</button>`).join('')}
    </div>`;
  nav.querySelectorAll('.paper-nav-sq').forEach(btn => {
    btn.onclick = () => goToPaperQuestion(btn.dataset.qid);
  });
}

// 题干 + 配图：整卷列表、专注模式、编辑页共用一份结构，避免三处各写一遍走形
function paperStemHTML(q) {
  return `<div class="paper-q-stem">${renderMath(q.stem) || '（无题干）'}</div>${imgStrip(q)}`;
}

// 一览整卷：每题显眼的三态切换 + 答案（按模式显隐）
function renderPaperList(p, qs, host) {
  if (!qs.length) { host.innerHTML = '<div class="empty">没有可显示的题。</div>'; return; }
  host.innerHTML = qs.map(q => `
    <div class="paper-q" data-qid="${esc(q.id)}">
      <div class="paper-q-head">
        <span class="section-label">第 ${q.no} 题</span>
        ${q.linkedQid ? '<span class="badge-note">已在错题本</span>' : ''}
      </div>
      ${paperStemHTML(q)}
      ${paperRenderAnswer(q)}
      ${paperRenderSteps(q)}
      <div class="paper-q-acts">
        <div class="paper-tri" data-qid="${esc(q.id)}">
          <button data-wrong="right" class="${q.wrong === 'right' ? 'on right' : ''}">对</button>
          <button data-wrong="wrong" class="${q.wrong === 'wrong' ? 'on wrong' : ''}">错</button>
          <button data-wrong="unset" class="${q.wrong === 'unset' ? 'on unset' : ''}">未标</button>
        </div>
      </div>
    </div>`).join('');
  host.querySelectorAll('.paper-tri').forEach(tri => {
    tri.querySelectorAll('button').forEach(b => {
      b.onclick = () => markPaperQuestion(tri.dataset.qid, b.dataset.wrong);
    });
  });
  host.querySelectorAll('.paper-reveal').forEach(b => {
    b.onclick = () => { paperState.revealed.add(b.dataset.reveal); renderPaperView(); };
  });
  bindPaperSolve(host);
}

// 单题答案块：可见则渲染；重做模式未揭示则给「显示答案」按钮
function paperRenderAnswer(q) {
  if (!q.answer) return '';
  if (paperAnswerVisible(q)) {
    return `<div class="paper-q-answer"><span class="section-label">答案</span><div class="body">${renderMath(q.answer)}</div></div>`;
  }
  return `<button class="paper-reveal" data-reveal="${esc(q.id)}">👁 显示答案</button>`;
}

// 专注模式（一题一屏）：顶部进度条 + 题干/答案 + 大按钮「做对/做错」
function renderPaperFocus(p, qs, host) {
  const q = qs.find(x => x.id === paperState.curId) || qs[0];
  if (!q) { host.innerHTML = '<div class="empty">没有可显示的题。</div>'; return; }
  const idx = qs.findIndex(x => x.id === q.id);
  const pct = qs.length ? Math.round(((idx + 1) / qs.length) * 100) : 0;
  host.innerHTML = `
    <div class="paper-focus-progress"><div class="paper-focus-bar" style="width:${pct}%"></div></div>
    <div class="paper-focus-card">
      <div class="paper-focus-head">
        <span class="section-label">第 ${q.no} 题</span>
        <span class="spacer"></span>
        <span class="section-label">${idx + 1} / ${qs.length}</span>
      </div>
      ${paperStemHTML(q)}
      ${paperRenderAnswer(q)}
      ${paperRenderSteps(q)}
      <div class="paper-focus-acts">
        <button class="paper-big right ${q.wrong === 'right' ? 'on' : ''}" data-wrong="right">做对</button>
        <button class="paper-big wrong ${q.wrong === 'wrong' ? 'on' : ''}" data-wrong="wrong">做错</button>
      </div>
    </div>`;
  host.querySelectorAll('.paper-big').forEach(b => {
    b.onclick = () => markPaperQuestion(q.id, b.dataset.wrong);
  });
  host.querySelectorAll('.paper-reveal').forEach(b => {
    b.onclick = () => { paperState.revealed.add(b.dataset.reveal); renderPaperView(); };
  });
  bindPaperSolve(host);
}

/* ===================== AI 解题（逐题，结果存在题目里） ===================== */
const PAPER_SOLVE_SYS = [
  '你是数学解题老师。下面给你一道题的原文（可能含 $LaTeX$）。',
  '请写出**关键步骤**，不要长篇推导，但要让人能照着走完：',
  '1. 先一行写「答案：……」，只写最终结果；',
  '2. 再分 3~6 步写关键步骤，每步一行，用「1. 」「2. 」编号，写清这一步在做什么、依据什么、得到什么；',
  '3. 最后一行写「易错：……」，一句话指出最容易错的地方。',
  ...aiLatexRules(),
  '不要输出 ``` 围栏，不要用 Markdown 加粗或标题，不要写与本题无关的内容。',
].join('\n');

function paperSolveAsk(q) {
  return [
    `题目（第 ${q.no} 题）：`,
    q.stem || '（题干为空）',
    '',
    q.answer ? `参考答案（可能不完整）：${q.answer}` : '',
  ].filter(Boolean).join('\n');
}

// 解题步骤块：已有则显示（按答案显隐规则），否则给按钮
function paperRenderSteps(q) {
  const solving = paperState.solving.has(q.id);
  const btn = solving
    ? '<span class="badge-note">AI 正在解题…</span>'
    : `<button class="paper-solve" data-solve="${esc(q.id)}">${q.steps ? 'AI 重新解' : 'AI 解题'}</button>`;
  if (!q.steps) return `<div class="paper-q-acts2">${btn}</div>`;
  const body = paperAnswerVisible(q)
    ? `<div class="paper-q-steps"><span class="section-label">解题步骤</span><div class="body">${renderMath(q.steps)}</div></div>`
    : `<button class="paper-reveal" data-reveal-steps="${esc(q.id)}">👁 显示解题步骤</button>`;
  return `${body}<div class="paper-q-acts2">${btn}</div>`;
}

function bindPaperSolve(host) {
  host.querySelectorAll('[data-solve]').forEach(b => {
    b.onclick = () => solvePaperQuestion(b.dataset.solve);
  });
  host.querySelectorAll('[data-reveal-steps]').forEach(b => {
    b.onclick = () => { paperState.revealed.add(b.dataset.revealSteps); renderPaperView(); };
  });
}

// 收起/展示步骤也要受「显示答案」控制

async function solvePaperQuestion(qid) {
  const p = curPaper();
  const q = p && p.questions.find(x => x.id === qid);
  if (!q) return;
  if (!String(q.stem || '').trim()) { paperToast('这道题没有题干，先补题干再解题。'); return; }
  if (paperState.solving.has(qid)) return;
  if (!aiReady()) { openPaperSolveNoKey(q); return; }
  paperState.solving.add(qid);
  renderPaperView();
  showAiBusy(`AI 正在解第 ${q.no} 题…`);
  try {
    const text = await aiCall({ system: PAPER_SOLVE_SYS, ask: paperSolveAsk(q) });
    const r = setPaperSteps(p.questions, qid, text);
    if (r.changed) { p.questions = r.questions; p.updatedAt = Date.now(); await savePapers(); }
    hideAiBusy();
    paperState.solving.delete(qid);
    renderPaperView();
    if (!cleanAiText(text)) paperToast('AI 没有返回内容。');
  } catch (e) {
    hideAiBusy();
    paperState.solving.delete(qid);
    renderPaperView();
    paperToast((e && e.name === 'AbortError') ? '已取消。' : '解题失败：' + ((e && e.message) || e));
  }
}

/* ---------- 免 Key：复制提示词 → 粘回 ---------- */
let solveNoKeyQ = null;
function openPaperSolveNoKey(q) {
  solveNoKeyQ = q;
  const modal = document.getElementById('paperSolveModal');
  document.getElementById('psTitle').textContent = `AI 解题（免 Key）· 第 ${q.no} 题`;
  document.getElementById('psPrompt').value = [PAPER_SOLVE_SYS, '', paperSolveAsk(q)].join('\n');
  document.getElementById('psPaste').value = '';
  document.getElementById('psMsg').textContent = '';
  modal.classList.add('open');
}
function closePaperSolveNoKey() {
  document.getElementById('paperSolveModal').classList.remove('open');
  solveNoKeyQ = null;
}
function bindPaperSolveNoKey() {
  document.getElementById('psCopy').onclick = async () => {
    const ok = await copyText(document.getElementById('psPrompt').value);
    document.getElementById('psMsg').textContent = ok ? '已复制，去任意 AI 粘贴即可。' : '复制失败，请手动选中复制。';
  };
  document.getElementById('psCancel').onclick = closePaperSolveNoKey;
  document.getElementById('psApply').onclick = async () => {
    const q = solveNoKeyQ;
    const p = curPaper();
    if (!q || !p) return;
    const text = cleanAiText(document.getElementById('psPaste').value);
    if (!text) { document.getElementById('psMsg').textContent = '先粘贴 AI 的输出。'; return; }
    const r = setPaperSteps(p.questions, q.id, text);
    p.questions = r.questions;
    p.updatedAt = Date.now();
    await savePapers();
    closePaperSolveNoKey();
    renderPaperView();
    paperToast(`已写入第 ${q.no} 题的解题步骤。`);
  };
  document.getElementById('paperSolveModal').onclick = e => {
    if (e.target.id === 'paperSolveModal') closePaperSolveNoKey();
  };
}
bindPaperSolveNoKey();


/* ===================== 试卷编辑页（独立入口，可改题）===================== */
const paperEditState = { paperId: null };

function openPaperEdit(id) {
  paperEditState.paperId = id;
  renderPaperEdit();
  document.getElementById('paperEdit').classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closePaperEdit() {
  document.getElementById('paperEdit').classList.remove('open');
  document.body.style.overflow = '';
  paperEditState.paperId = null;
  renderPapers();       // 刷新卡片标题/错数统计
}

function renderPaperEdit() {
  const p = paperOf(paperEditState.paperId);
  if (!p) { closePaperEdit(); return; }
  const host = document.getElementById('paperEditBody');
  host.innerHTML = `
    <div class="paperedit-head">
      <input id="paperEditTitle" value="${esc(p.title)}" placeholder="试卷名">
      <input id="paperEditDate" type="date" value="${esc(p.date)}">
    </div>
    <div class="paperedit-qs">
      ${p.questions.map(q => `
        <div class="paperedit-q" data-qid="${esc(q.id)}">
          <div class="paper-q-head">
            <span class="section-label">第 ${q.no} 题</span>
            <span class="spacer"></span>
            <button class="link" data-act="editq" data-qid="${esc(q.id)}">编辑</button>
            <button class="link" data-act="delq" data-qid="${esc(q.id)}">删除</button>
          </div>
          ${paperStemHTML(q)}
          ${q.answer ? `<div class="body">${renderMath(q.answer)}</div>` : ''}
        </div>`).join('') || '<div class="empty">这张试卷还没有题目。</div>'}
    </div>`;
  hydrateImages(host);
  document.getElementById('paperEditTitle').onchange = e => {
    p.title = e.target.value.trim() || '未命名试卷';
    p.updatedAt = Date.now();
    savePapers();
  };
  document.getElementById('paperEditDate').onchange = e => {
    p.date = e.target.value;
    p.updatedAt = Date.now();
    savePapers();
  };
  host.querySelectorAll('[data-act="editq"]').forEach(b => {
    b.onclick = () => openPaperQ(paperEditState.paperId, b.dataset.qid);
  });
  host.querySelectorAll('[data-act="delq"]').forEach(b => {
    b.onclick = () => {
      if (!confirm('删除这道题？（若已加入错题本，错题条目会保留）')) return;
      p.questions = p.questions.filter(x => x.id !== b.dataset.qid);
      p.updatedAt = Date.now();
      savePapers();
      renderPaperEdit();
    };
  });
}

document.getElementById('paperEditBack').onclick = closePaperEdit;

function markPaperQuestion(qid, wrong) {
  const p = curPaper();
  if (!p) return;
  setPaperQ(qid, { wrong });
  // 「仅看错题」下标记变化可能让该题从列表里消失，只能整块重算
  if (paperState.wrongOnly) { renderPaperView(); return; }
  paintPaperMark(p, qid, wrong);
}

// 只更新受影响的那道题（三态按钮）+ 题号导航/进度，
// 不再整卷重建 —— 整块重渲染会重算全部 KaTeX，60 题要 80~100ms，点一次明显顿一下
function paintPaperMark(p, qid, wrong) {
  const row = paperQRowEl(qid);
  if (row) {
    row.querySelectorAll('.paper-tri button').forEach(b => {
      b.className = b.dataset.wrong === wrong ? 'on ' + wrong : '';
    });
  }
  const focus = document.getElementById('paperFocus');
  if (focus && paperState.focus) {
    focus.querySelectorAll('.paper-big').forEach(b => b.classList.toggle('on', b.dataset.wrong === wrong));
  }
  renderPaperNav(p, paperVisibleQuestions(p));   // 方块颜色 + 「已标 x / 错 y」数字
}

// 按题 id 取列表里那道题的 DOM（用遍历比较，避开把 id 拼进 CSS 选择器的转义问题）
function paperQRowEl(qid) {
  const host = document.getElementById('paperQs');
  if (!host) return null;
  for (const row of host.querySelectorAll('.paper-q')) {
    if (row.dataset.qid === qid) return row;
  }
  return null;
}

// 点击题号方块 → 更新高亮并滚动定位（专注模式在 Task 6 处理）
function goToPaperQuestion(qid) {
  paperState.curId = qid;
  const p = curPaper();
  if (!p) return;
  if (paperState.focus) { renderPaperView(); return; }
  renderPaperNav(p, paperVisibleQuestions(p));
  const el = paperQRowEl(qid);
  if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

// 上/下一题：列表模式滚动定位，专注模式切换题（专注分支在 Task 6 补齐）
function paperStep(delta) {
  const p = curPaper();
  if (!p) return;
  const qs = paperVisibleQuestions(p);
  if (!qs.length) return;
  let i = qs.findIndex(q => q.id === paperState.curId);
  if (i < 0) i = 0;
  const ni = Math.max(0, Math.min(qs.length - 1, i + delta));
  paperState.curId = qs[ni].id;
  if (paperState.focus) renderPaperView();
  else goToPaperQuestion(paperState.curId);
}

// 底部「跳到下一道未标」：从当前题之后找，回绕；找不到则提示
function jumpToNextUnmarked() {
  const p = curPaper();
  if (!p) return;
  const next = nextUnmarked(p.questions, paperState.curId);
  if (!next) { paperToast('已无未标'); return; }
  if (paperState.wrongOnly) paperState.wrongOnly = false;   // 目标题未标，先取消「仅看错题」以便可见
  paperState.curId = next.id;
  renderPaperView();
  const el = paperQRowEl(next.id);
  if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function isPaperViewOpen() {
  return document.getElementById('paperView').classList.contains('open');
}
// 试卷页快捷键：仅当焦点不在 input/textarea/select 时生效
function handlePaperKey(e) {
  const t = e.target;
  const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return false;
  if (e.key === '1') { if (paperState.curId) markPaperQuestion(paperState.curId, 'right'); e.preventDefault(); return true; }
  if (e.key === '2') { if (paperState.curId) markPaperQuestion(paperState.curId, 'wrong'); e.preventDefault(); return true; }
  if (e.key === '0') { if (paperState.curId) markPaperQuestion(paperState.curId, 'unset'); e.preventDefault(); return true; }
  if (e.key === 'ArrowUp' || e.key === 'p' || e.key === 'P') { paperStep(-1); e.preventDefault(); return true; }
  if (e.key === 'ArrowDown' || e.key === 'n' || e.key === 'N') { paperStep(1); e.preventDefault(); return true; }
  if (e.key === 'Escape') { closePaperView(); return true; }
  return false;
}

document.getElementById('paperBack').onclick = closePaperView;
document.getElementById('paperFocusBtn').onclick = () => { paperState.focus = !paperState.focus; renderPaperView(); };
document.getElementById('paperWrongOnlyBtn').onclick = () => { paperState.wrongOnly = !paperState.wrongOnly; renderPaperView(); };
document.getElementById('paperAnsBtn').onclick = () => {
  paperState.showAnswers = !paperState.showAnswers;
  if (!paperState.showAnswers) paperState.revealed = new Set();   // 隐藏时把逐题揭示也复位
  renderPaperView();
};
document.getElementById('paperToWrongBtn').onclick = addPaperWrongToBook;
document.getElementById('paperModeSec').querySelectorAll('button').forEach(b => {
  b.onclick = () => {
    paperState.mode = b.dataset.mode;
    paperState.showAnswers = false;
    paperState.revealed = new Set();
    renderPaperView();
  };
});


/* 题目编辑小弹层：仅供编辑页调用 */
let pqImgs = [];        // 配图草稿
let pqOrig = null;      // 打开弹层时的原始配图集合
function openPaperQ(paperId, qid) {
  const p = paperOf(paperId);
  const q = p && p.questions.find(x => x.id === qid);
  if (!q) return;
  pqEditing = { paperId, questionId: qid };
  document.getElementById('pqNo').value = q.no;
  document.getElementById('pqStem').value = q.stem;
  document.getElementById('pqAnswer').value = q.answer;
  // 配图走草稿：弹层里的增删只改草稿，保存才落盘，取消则丢弃本次新增
  pqOrig = new Set(q.images || []);
  pqImgs = (q.images || []).slice();
  document.getElementById('pqImgMsg').textContent = '';
  renderPqThumbs();
  document.getElementById('paperQModal').classList.add('open');
}
function renderPqThumbs() {
  renderThumbs(document.getElementById('pqThumbs'), pqImgs, id => {
    pqImgs = pqImgs.filter(x => x !== id);
    renderPqThumbs();
  });
}
document.getElementById('pqImgBtn').onclick = () => document.getElementById('pqImgInput').click();
document.getElementById('pqImgInput').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length || !pqOrig) return;
  const holder = { images: [] };
  const n = await attachImages(holder, files);
  pqImgs = pqImgs.concat(holder.images);
  document.getElementById('pqImgMsg').textContent = n ? `已添加 ${n} 张` : '没有可用的图片';
  renderPqThumbs();
};
function closePaperQ() {
  if (pqOrig) pqImgs.filter(id => !pqOrig.has(id)).forEach(dropImage);  // 丢弃未保存的新增图片
  pqImgs = []; pqOrig = null; pqEditing = null;
  document.getElementById('paperQModal').classList.remove('open');
}
document.getElementById('pqCancel').onclick = closePaperQ;
document.getElementById('pqSave').onclick = () => {
  if (pqEditing) {
    const p = paperOf(pqEditing.paperId);
    const q = p && p.questions.find(x => x.id === pqEditing.questionId);
    if (q) {
      const no = parseInt(document.getElementById('pqNo').value, 10);
      q.no = Number.isFinite(no) ? no : q.no;
      q.stem = document.getElementById('pqStem').value;
      q.answer = document.getElementById('pqAnswer').value;
      // 提交草稿，并删除被移除的 blob
      if (pqOrig) [...pqOrig].filter(id => !pqImgs.includes(id)).forEach(dropImage);
      q.images = pqImgs.slice();
      p.updatedAt = Date.now();
      savePapers();
    }
    pqImgs = []; pqOrig = null;
    pqEditing = null;
    document.getElementById('paperQModal').classList.remove('open');
    renderPaperEdit();
  }
};

function savePapers() { return persist(K_P, stores.p.items); }

function renderPapers() {
  const list = stores.p.items.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  countEl.textContent = `共 ${stores.p.items.length} 张试卷`;
  listEl.innerHTML = '';
  document.getElementById('loadMoreRow').style.display = 'none';
  if (!list.length) {
    listEl.innerHTML = '<div class="empty">还没有试卷。点右上角「+ 新增试卷」粘贴整卷试试。</div>';
    return;
  }
  const box = document.createElement('div');
  box.className = 'paper-list';
  list.forEach(p => {
    const wrongN = p.questions.filter(q => q.wrong === 'wrong').length;
    const card = document.createElement('div');
    card.className = 'card paper-card';
    card.dataset.id = p.id;
    card.innerHTML = `
      <div class="stem"><b>${esc(p.title)}</b></div>
      <div class="meta">
        <span class="tag">${p.questions.length} 题</span>
        <span class="tag${wrongN ? ' ' : ''}">错 ${wrongN}</span>
        ${p.date ? `<span class="tag">${esc(p.date)}</span>` : ''}
        <div class="cardacts">
          <button class="link" data-act="open">打开</button>
          <button class="link" data-act="edit">编辑</button>
          <button class="link" data-act="rename">改名</button>
          <button class="link" data-act="delete">删除</button>
        </div>
      </div>`;
    box.appendChild(card);
  });
  listEl.appendChild(box);
  // 事件委托：一次绑定，避免逐卡绑定
  box.querySelectorAll('.paper-card').forEach(card => {
    card.onclick = e => {
      const act = e.target.dataset && e.target.dataset.act;
      const paper = stores.p.items.find(x => x.id === card.dataset.id);
      if (!paper) return;
      if (act === 'edit') { openPaperEdit(paper.id); return; }
      if (act === 'delete') {
        if (confirm(`删除试卷「${paper.title}」？已加入错题本的题会保留。`)) {
          stores.p.items = stores.p.items.filter(x => x.id !== paper.id);
          savePapers();
          renderPapers();
        }
        return;
      }
      if (act === 'rename') {
        const name = prompt('试卷名：', paper.title);
        if (name != null && name.trim()) {
          paper.title = name.trim();
          paper.updatedAt = Date.now();
          savePapers();
          renderPapers();
        }
        return;
      }
      openPaper(paper.id);
    };
  });
}

function render() {
  renderColTree();
  if (active === 'p') return renderPapers();
  const v = cur();
  const filtered = currentFiltered();
  const shown = filtered.slice(0, v.visibleCount);
  countEl.textContent = `共 ${curItems().length} ${DEF[active].noun}，筛选出 ${filtered.length}，已显示 ${shown.length}`;
  listEl.innerHTML = '';

  if (!filtered.length) {
    listEl.innerHTML = `<div class="empty">还没有内容。点右上角「${DEF[active].addLabel}」粘贴一段试试。</div>`;
    loadMoreRow.style.display = 'none';
    pendingAnim = false;
    updateToolbar();
    return;
  }

  if (v.groupMode) {
    const groups = new Map();
    for (const it of shown) {
      const key = it.tags[0] || '未分类';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    }
    for (const [tag, arr] of groups) {
      const g = document.createElement('details');
      g.className = 'group';
      g.open = true;
      g.innerHTML = `<summary>${esc(tag)} · ${arr.length} 道</summary>`;
      const box = document.createElement('div');
      box.className = 'group-body';
      arr.forEach(it => box.appendChild(makeCard(it)));
      g.appendChild(box);
      listEl.appendChild(g);
    }
  } else {
    // 先拼到 fragment 再一次性插入：逐个 append 到已在文档里的列表会触发 30 次增量布局
    const frag = document.createDocumentFragment();
    shown.forEach(it => frag.appendChild(makeCard(it)));
    listEl.appendChild(frag);
  }

  if (pendingAnim) {
    [...listEl.querySelectorAll('.card')].forEach((c, i) => {
      c.classList.add('enter');
      c.style.animationDelay = Math.min(i, 12) * 18 + 'ms';
    });
    pendingAnim = false;
  }
  loadMoreRow.style.display = filtered.length > shown.length ? 'flex' : 'none';
  hydrateImages(listEl);
  updateToolbar();
}

function updateToolbar() {
  const v = cur();
  document.getElementById('toolbar').style.display = v.selectMode ? 'flex' : 'none';
  document.getElementById('selCount').textContent = `已选 ${v.selected.size} 项`;
}

/* ===================== 标签（两库并集） ===================== */
function allTags() {
  return [...new Set([...stores.q.items, ...stores.k.items].flatMap(i => i.tags))].sort();
}

function refreshTagPicker() {
  const menu = document.getElementById('tagMenu');
  const v = cur();
  const tags = allTags();
  const clearRow = v.activeTags.size ? '<div class="tagopt clear">清除标签筛选</div>' : '';
  const note = v.activeTags.size >= 2
    ? `<div class="tagopt" style="color:var(--muted); font-size:12px; cursor:default">已选 ${v.activeTags.size} 个 · ${v.tagMode === 'any' ? '满足其一即可（并集）' : '需同时满足（交集）'}</div>`
    : '';
  menu.innerHTML = clearRow + note + (tags.length
    ? tags.map(t => `<label class="tagopt"><input type="checkbox" value="${esc(t)}" ${v.activeTags.has(t) ? 'checked' : ''}> ${esc(t)}</label>`).join('')
    : '<div class="tagopt" style="color:var(--muted)">暂无标签</div>');
  menu.querySelectorAll('input[type=checkbox]').forEach(cb => {
    cb.onchange = () => {
      v.tagMode = 'all';         // 手动勾选时回到交集语义
      cb.checked ? v.activeTags.add(cb.value) : v.activeTags.delete(cb.value);
      refreshTagPicker();
      applyFilters();
    };
  });
  const clear = menu.querySelector('.tagopt.clear');
  if (clear) clear.onclick = () => { v.activeTags.clear(); v.tagMode = 'all'; refreshTagPicker(); applyFilters(); };
  document.getElementById('tagPickBtn').textContent = v.activeTags.size ? `标签 · ${v.activeTags.size}个 ▾` : '标签 ▾';
}

/* ===================== 合集（文件夹式，每库一棵可嵌套的树） ===================== */
const colTreeEl = document.getElementById('colTree');
const colBackdrop = document.getElementById('colBackdrop');
// 折叠状态：按库（错题 / 知识点）分开维护，持久化到 settings.colCollapsed；默认展开
const colCollapsedSets = {
  q: new Set(settings.colCollapsed.q),
  k: new Set(settings.colCollapsed.k),
};
const colCollapsedSet = () => colCollapsedSets[active === 'k' ? 'k' : 'q'];
const isColCollapsed = id => colCollapsedSet().has(id);
function setColCollapsed(id, collapsed) {
  const s = colCollapsedSet();
  if (collapsed) s.add(id); else s.delete(id);
  persistColCollapsed();
}
function persistColCollapsed() {
  settings.colCollapsed = { q: [...colCollapsedSets.q], k: [...colCollapsedSets.k] };
  saveSettings();
}
// 合集被删除后清掉其折叠标记，避免残留失效 id
function forgetCollapsed(ids) {
  let changed = false;
  for (const kind of ['q', 'k']) for (const id of ids) if (colCollapsedSets[kind].delete(id)) changed = true;
  if (changed) persistColCollapsed();
}
// 启动时把指向已不存在合集的折叠标记清掉（如导入/别处删过）
function pruneCollapsed() {
  let changed = false;
  for (const kind of ['q', 'k']) {
    const valid = new Set(colList(kind).map(c => c.id));
    for (const id of [...colCollapsedSets[kind]]) if (!valid.has(id)) { colCollapsedSets[kind].delete(id); changed = true; }
  }
  if (changed) persistColCollapsed();
}

const colKind = () => active === 'k' ? 'k' : 'q';

// 「侧栏收起为竖条」的偏好：全局（错题 / 知识点共用），存于 mq_settings.rail（'on' | 'off'）
const colRailOn = () => settings.rail === 'on';
function setColRail(on) {
  settings.rail = on ? 'on' : 'off';
  saveSettings();
  applySettings();
}
const colList = kind => (colStores[kind] || []);
function collectionById(kind, id) { return colList(kind).find(c => c.id === id); }
function collectionName(kind, id) { const c = collectionById(kind, id); return c ? c.name : '未分类'; }

// 生成「所属合集」下拉的选项：未分类 + 缩进树 + 新建入口
function collectionOptionsHtml(kind, selectedId) {
  const opts = [`<option value=""${selectedId == null ? ' selected' : ''}>未分类</option>`];
  for (const c of flattenCollections(colList(kind))) {
    const ind = c.depth ? '　'.repeat(c.depth) + '└ ' : '';
    opts.push(`<option value="${esc(c.id)}"${selectedId === c.id ? ' selected' : ''}>${ind}${esc(c.name)}</option>`);
  }
  opts.push(`<option value="__new__">＋ 新建合集…</option>`);
  return opts.join('');
}

// 新建合集：加在指定父节点下（同名同级拒绝）
function addCollectionQuick(kind, parentId, name) {
  const nm = String(name == null ? '' : name).trim();
  if (!nm) return null;
  const pid = parentId || null;
  if (collectionChildren(colList(kind), pid).some(c => c.name === nm)) {
    alert(`同级下已存在同名合集「${nm}」。`);
    return null;
  }
  const r = addCollection(colList(kind), nm, pid, Date.now());
  colStores[kind] = r.cols;
  if (pid) setColCollapsed(pid, false);      // 展开父节点，让新建的子合集可见
  saveCols(kind);
  return r.node.id;
}

if (colBackdrop) colBackdrop.onclick = () => closeColDrawer();
function openColDrawer() { colTreeEl.classList.add('open'); colBackdrop.classList.add('show'); }
function closeColDrawer() { colTreeEl.classList.remove('open'); colBackdrop.classList.remove('show'); }
function closeColDrawerIfNarrow() { if (window.innerWidth < 1024) closeColDrawer(); }
document.getElementById('colToggle').onclick = () => {
  // 宽屏：一键在「完整侧栏 ⇄ 窄竖条」之间切换；窄屏：开合抽屉（行为不变）
  if (window.innerWidth >= 1024) { setColRail(!colRailOn()); return; }
  colTreeEl.classList.contains('open') ? closeColDrawer() : openColDrawer();
};

let lastColSel = null;   // 上次渲染时的选中合集 id，用于「选中变化 → 滚动到可视区」
function renderColTree() {
  if (!colTreeEl) return;
  if (active !== 'q' && active !== 'k') { colTreeEl.innerHTML = ''; return; }
  const kind = colKind();
  const v = cur();
  const cols = colList(kind);
  const { subtree, unassigned } = collectionCounts(curItems(), cols);
  const sel = v.collectionFilter;
  const st = colTreeEl.scrollTop;

  // 宽屏 + 已收起 → 渲染窄竖条（平铺所有合集）；否则保持现有完整树
  if (colRailOn() && window.innerWidth >= 1024) {
    renderColRail(kind, cols, subtree, unassigned, sel);
    return;
  }

  // 选中的合集若被折叠的祖先挡住，自动展开其祖先（不改该合集自身折叠态），保证高亮可见
  if (sel && sel !== COL_ALL) {
    let expanded = false;
    for (const n of collectionPath(cols, sel).slice(0, -1)) {
      if (colCollapsedSets[kind].delete(n.id)) expanded = true;
    }
    if (expanded) persistColCollapsed();
  }
  const selChanged = sel !== lastColSel;   // 仅在选中项变化时滚动定位，避免每次重渲染都跳动
  lastColSel = sel;

  const nodeRow = o => {
    const pad = 6 + o.depth * 14;
    const twist = o.hasKids
      ? `<span class="twist" data-twist="${esc(o.id)}">${o.collapsed ? '▸' : '▾'}</span>`
      : '<span class="twist"></span>';
    const acts = o.virtual ? '' : `
      <span class="cacts">
        <button data-cnew="${esc(o.id)}" title="新建子合集">＋</button>
        <button data-cedit="${esc(o.id)}" title="重命名">✎</button>
        <button data-cdel="${esc(o.id)}" class="del" title="删除">🗑</button>
      </span>`;
    return `<div class="colrow${o.active ? ' active' : ''}" data-crow="${esc(o.id)}" style="padding-left:${pad}px">
      ${twist}<span class="cname">${esc(o.name)}</span><span class="ccount">${o.count}</span>${acts}
    </div>`;
  };

  let html = `<div class="coltree-head"><span class="t">合集</span><button class="railbtn" id="colCollapse" title="收起侧栏">«</button><button class="cls" id="colClose" title="关闭">✕</button></div>`;
  html += nodeRow({ id: COL_ALL, name: '全部', count: curItems().length, active: sel === COL_ALL, depth: 0, virtual: true });
  html += nodeRow({ id: NONE_ID, name: '未分类', count: unassigned, active: sel == null, depth: 0, virtual: true });

  const walk = (parentId, depth) => {
    let s = '';
    for (const c of collectionChildren(cols, parentId)) {
      const kids = collectionChildren(cols, c.id);
      const collapsed = isColCollapsed(c.id);
      s += nodeRow({ id: c.id, name: c.name, count: subtree.get(c.id) || 0, active: sel === c.id, depth, hasKids: !!kids.length, collapsed });
      if (kids.length && !collapsed) s += walk(c.id, depth + 1);
    }
    return s;
  };
  const tree = walk(null, 0);
  html += tree || '<div class="col-empty">还没有合集。点下面「＋ 新建合集」开始，或先把几条内容归进去。</div>';
  html += `<button class="coltree-new" id="colNew">＋ 新建合集</button>`;
  colTreeEl.innerHTML = html;
  colTreeEl.scrollTop = st;
  // 选中项变化时（如从下拉/搜索/归档切到深层合集）把它滚到可视区
  if (selChanged && sel && sel !== COL_ALL) {
    const row = colTreeEl.querySelector(`[data-crow="${esc(sel)}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  colTreeEl.querySelectorAll('[data-crow]').forEach(el => {
    el.onclick = e => {
      if (e.target.closest('[data-cnew],[data-cedit],[data-cdel],[data-twist]')) return;
      const raw = el.dataset.crow;
      v.collectionFilter = raw === NONE_ID ? null : raw;   // COL_ALL 原样保留
      applyFilters();
      closeColDrawerIfNarrow();
    };
  });
  colTreeEl.querySelectorAll('[data-twist]').forEach(el => {
    el.onclick = e => {
      e.stopPropagation();
      const id = el.dataset.twist;
      setColCollapsed(id, !isColCollapsed(id));
      renderColTree();
    };
  });
  colTreeEl.querySelectorAll('[data-cnew]').forEach(b => b.onclick = e => { e.stopPropagation(); createCollection(b.dataset.cnew); });
  colTreeEl.querySelectorAll('[data-cedit]').forEach(b => b.onclick = e => { e.stopPropagation(); renameCollectionPrompt(b.dataset.cedit); });
  colTreeEl.querySelectorAll('[data-cdel]').forEach(b => b.onclick = e => { e.stopPropagation(); deleteCollectionPrompt(b.dataset.cdel); });
  const nb = colTreeEl.querySelector('#colNew');
  if (nb) nb.onclick = () => createCollection(null);
  const cb = colTreeEl.querySelector('#colClose');
  if (cb) cb.onclick = () => closeColDrawer();
  const cc = colTreeEl.querySelector('#colCollapse');
  if (cc) cc.onclick = () => setColRail(true);
}

// 首字（竖条方块上显示一个字符；对代理对/emoji 安全）
const firstChar = s => { const t = String(s == null ? '' : s).trim(); return t ? [...t][0] : '?'; };

// 窄竖条：收起后的一列方块。递归分组体现父子层级（子合集缩进 + 左侧竖线），
// 复用同一份 collectionFilter 选中态。
function renderColRail(kind, cols, subtree, unassigned, sel) {
  const v = cur();
  // 保留竖条内部滚动位置
  const prev = colTreeEl.querySelector('.colrail-items');
  const st = prev ? prev.scrollTop : 0;

  const item = (id, name, active, tip, extra) =>
    `<button class="colrail-item${extra ? ' ' + extra : ''}${active ? ' active' : ''}" data-rrow="${esc(id)}" title="${esc(tip)}">${esc(firstChar(name))}</button>`;

  const walk = parentId => {
    let s = '';
    for (const c of collectionChildren(cols, parentId)) {
      const kids = collectionChildren(cols, c.id);
      const path = collectionPath(cols, c.id).map(x => x.name).join(' / ');
      s += item(c.id, c.name, sel === c.id, `${path} · ${subtree.get(c.id) || 0} 条`, kids.length ? 'has-kids' : '');
      if (kids.length) s += `<div class="colrail-sub">${walk(c.id)}</div>`;
    }
    return s;
  };

  let items = item(COL_ALL, '全部', sel === COL_ALL, `全部 · ${curItems().length} 条`);
  items += item(NONE_ID, '未分类', sel == null, `未分类 · ${unassigned} 条`);
  items += `<div class="colrail-group">${walk(null)}</div>`;

  colTreeEl.innerHTML = '<div class="colrail">'
    + '<button class="colrail-btn" id="colRailExpand" title="展开合集侧栏">»</button>'
    + `<div class="colrail-items">${items}</div>`
    + '<button class="colrail-btn" id="colRailNew" title="新建合集">＋</button>'
    + '</div>';

  const itemsEl = colTreeEl.querySelector('.colrail-items');
  if (itemsEl) itemsEl.scrollTop = st;

  colTreeEl.querySelectorAll('[data-rrow]').forEach(el => {
    el.onclick = () => {
      const raw = el.dataset.rrow;
      v.collectionFilter = raw === NONE_ID ? null : raw;   // COL_ALL 原样保留
      applyFilters();                                       // 重渲染 → 竖条高亮与列表同步更新
    };
  });
  const ex = colTreeEl.querySelector('#colRailExpand');
  if (ex) ex.onclick = () => setColRail(false);
  const nw = colTreeEl.querySelector('#colRailNew');
  if (nw) nw.onclick = () => createCollection(null);
}

const NONE_ID = '__none__';   // 侧栏「未分类」虚拟行的 id

function createCollection(parentId) {
  const kind = colKind();
  const name = prompt(parentId ? '新建子合集名称：' : '新建合集名称：');
  if (name == null) return;
  if (addCollectionQuick(kind, parentId, name)) { renderColTree(); applyFilters(); }
}

function renameCollectionPrompt(id) {
  const kind = colKind();
  const c = collectionById(kind, id);
  if (!c) return;
  const name = prompt('重命名合集：', c.name);
  if (name == null) return;
  const nm = name.trim();
  if (!nm || nm === c.name) return;
  if (collectionChildren(colList(kind), c.parentId || null).filter(x => x.id !== id).some(x => x.name === nm)) {
    alert(`同级下已存在同名合集「${nm}」。`);
    return;
  }
  colStores[kind] = renameCollection(colList(kind), id, nm, Date.now());
  saveCols(kind);
  renderColTree();
  applyFilters();
}

function deleteCollectionPrompt(id) {
  const kind = colKind();
  const cols = colList(kind);
  const c = collectionById(kind, id);
  if (!c) return;
  const ids = collectionSubtreeIds(cols, id);
  const extra = ids.size - 1;
  const n = (collectionCounts(curItems(), cols).subtree.get(id)) || 0;
  const msg = `删除合集「${c.name}」？`
    + (extra ? `其下 ${extra} 个子合集会一并删除。` : '')
    + (n ? `\n其中 ${n} 条内容会回到「未分类」。` : '')
    + '\n此操作不可撤销。';
  if (!confirm(msg)) return;
  colStores[kind] = deleteCollection(cols, id).cols;
  forgetCollapsed(ids);
  let changed = false;
  for (const it of curItems()) {
    if (it.collectionId && ids.has(it.collectionId)) { it.collectionId = null; changed = true; }
  }
  saveCols(kind);
  if (changed) saveActive();
  const v = cur();
  if (v.collectionFilter && ids.has(v.collectionFilter)) v.collectionFilter = COL_ALL;
  render();
}

/* ===================== ui ===================== */
function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function applyFilters() {
  cur().visibleCount = PAGE;
  cur().selected.clear();
  pendingAnim = true;
  render();
}

function syncHeader() {
  const v = cur();
  searchEl.value = v.search;
  statusEl.value = v.status;
  document.getElementById('selectBtn').classList.toggle('primary', v.selectMode);
  document.getElementById('groupBtn').classList.toggle('primary', v.groupMode);
  const sb = document.getElementById('starBtn');
  sb.classList.toggle('on', v.starOnly);
  sb.textContent = v.starOnly ? '★ 只看收藏' : '☆ 只看收藏';
  const db = document.getElementById('dueBtn');
  if (db) {
    db.classList.toggle('on', v.dueOnly);
    const dueN = curItems().filter(it => isDue(it)).length;
    db.textContent = dueN ? `🕒 待复习 ${dueN}` : '🕒 待复习';
  }
  // 知识点库：在按钮上直接显示「缺讲解」的数量，便于发现
  if (active === 'k') {
    const ob = document.getElementById('aiOrgBtn');
    if (ob) {
      const n = kpsMissingContent(stores.k.items).length;
      ob.textContent = n ? `🧠 补讲解 ${n}` : '🧠 补讲解';
    }
  }
}

function switchView(v) {
  active = v;
  tabEls.forEach(t => t.classList.toggle('active', t.dataset.view === v));
  const isPaper = v === 'p';
  // 试卷栏目不需要错题/知识点那套筛选控件
  ['search', 'statusFilter'].forEach(id => { document.getElementById(id).style.display = isPaper ? 'none' : ''; });
  const tagPick = document.querySelector('.tagpick');
  if (tagPick) tagPick.style.display = isPaper ? 'none' : '';
  ['selectBtn', 'groupBtn', 'starBtn', 'dueBtn', 'randomBtn', 'cramBtn', 'aiBtn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = isPaper ? 'none' : '';
  });
  addBtn.textContent = isPaper ? '+ 新增试卷' : DEF[v].addLabel;
  // 同一个按钮在两个库承担不同职责：错题=批量整理，知识点=补讲解
  const orgBtn = document.getElementById('aiOrgBtn');
  if (orgBtn) {
    const isK = v === 'k';
    orgBtn.textContent = isK ? '🧠 补讲解' : '🧠 AI 整理';
    orgBtn.title = isK ? '让 AI 为缺少讲解的知识点补写讲解' : '让 AI 批量给错题打标签 / 归档 / 写考点';
  }
  // 试卷视图不涉及合集，侧栏与入口一并隐藏
  if (colTreeEl) colTreeEl.style.display = isPaper ? 'none' : '';
  const colTgl = document.getElementById('colToggle');
  if (colTgl) colTgl.style.display = isPaper ? 'none' : '';
  if (isPaper) {
    closeColDrawer();
    document.getElementById('toolbar').style.display = 'none';
    document.getElementById('loadMoreRow').style.display = 'none';
    refreshTagPicker();
    pendingAnim = true;
    render();
    return;
  }
  randomBtn.textContent = DEF[v].randomLabel;
  syncHeader();
  refreshTagPicker();
  pendingAnim = true;
  render();
}

tabEls.forEach(t => t.onclick = () => switchView(t.dataset.view));
searchEl.oninput = debounce(() => { cur().search = searchEl.value; applyFilters(); }, 200);
statusEl.onchange = () => { cur().status = statusEl.value; applyFilters(); };
document.getElementById('loadMoreBtn').onclick = () => { cur().visibleCount += PAGE; render(); };

document.getElementById('tagPickBtn').onclick = e => {
  e.stopPropagation();
  document.getElementById('tagMenu').classList.toggle('open');
};
document.getElementById('tagMenu').onclick = e => e.stopPropagation();
document.addEventListener('click', () => document.getElementById('tagMenu').classList.remove('open'));

document.getElementById('selectBtn').onclick = () => {
  const v = cur();
  v.selectMode = !v.selectMode;
  if (!v.selectMode) v.selected.clear();
  document.getElementById('selectBtn').classList.toggle('primary', v.selectMode);
  render();
};
document.getElementById('groupBtn').onclick = () => {
  const v = cur();
  v.groupMode = !v.groupMode;
  document.getElementById('groupBtn').classList.toggle('primary', v.groupMode);
  render();
};

function enterSelectMode(ids) {
  const v = cur();
  v.selectMode = true;
  v.selected = new Set(ids || []);
  document.getElementById('selectBtn').classList.add('primary');
  render();
}

document.getElementById('starBtn').onclick = () => {
  const v = cur();
  v.starOnly = !v.starOnly;
  syncHeader();
  applyFilters();
};

document.getElementById('dueBtn').onclick = () => {
  const v = cur();
  v.dueOnly = !v.dueOnly;
  syncHeader();
  applyFilters();
};

/* ---------- 批量操作 ---------- */
document.getElementById('selAll').onclick = () => {
  const v = cur();
  currentFiltered().slice(0, v.visibleCount).forEach(it => v.selected.add(it.id));
  render();
};
document.getElementById('selNone').onclick = () => { cur().selected.clear(); render(); };
document.getElementById('exitSelect').onclick = () => {
  const v = cur();
  v.selectMode = false;
  v.selected.clear();
  document.getElementById('selectBtn').classList.remove('primary');
  render();
};

/* ---------- 拖拽手动排序 ----------
   仅「列表视图 + 未搜索 + 无标签/状态/收藏/待复习筛选 + 未分组 + 合集为全部 + 未背题 + 未随机复习」时可用。
   指针事件实现（pointerdown/move/up），桌面与触屏通用，不依赖 HTML5 DnD；长按多选不受影响。 */
let dragState = null;

function dragAllowed() {
  if (active === 'p') return false;
  const v = cur();
  return !v.search && !v.status && !v.starOnly && !v.dueOnly
    && v.activeTags.size === 0 && !v.groupMode && v.collectionFilter === COL_ALL
    && !cram.open && !randomModal.classList.contains('open');
}

function dragPointerDown(e) {
  if (e.button != null && e.button !== 0) return;      // 仅左键 / 触摸
  const handle = e.currentTarget;
  const card = handle.closest && handle.closest('.card');
  if (!card) return;
  e.preventDefault();
  dragState = {
    id: card.dataset.id,
    el: card,
    startY: e.clientY,
    fromIndex: [...listEl.querySelectorAll('.card')].indexOf(card),
    moved: false,
    pointerId: e.pointerId,
  };
  try { handle.setPointerCapture(e.pointerId); } catch (_) {}
}

function dragPointerMove(e) {
  if (!dragState || e.pointerId !== dragState.pointerId) return;
  if (!dragState.moved && Math.abs(e.clientY - dragState.startY) < 4) return;
  dragState.moved = true;
  dragState.el.classList.add('dragging');
  const x = e.clientX, y = e.clientY;
  // 命中指针所在的其它卡片，按指针在其上半/下半决定插入到前/后
  let over = null;
  for (const c of listEl.querySelectorAll('.card')) {
    if (c === dragState.el) continue;
    const r = c.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) { over = c; break; }
  }
  if (over) {
    const r = over.getBoundingClientRect();
    if (y < r.top + r.height / 2) over.parentNode.insertBefore(dragState.el, over);
    else over.parentNode.insertBefore(dragState.el, over.nextSibling);
    return;
  }
  // 指针已落到所有卡片下方：移到末尾
  const rest = [...listEl.querySelectorAll('.card')].filter(c => c !== dragState.el);
  const last = rest[rest.length - 1];
  if (last) {
    const r = last.getBoundingClientRect();
    if (y > r.bottom) last.parentNode.appendChild(dragState.el);
  }
}

function dragPointerUp(e) {
  if (!dragState || e.pointerId !== dragState.pointerId) return;
  const st = dragState;
  dragState = null;
  try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}
  st.el.classList.remove('dragging');
  if (!st.moved) { render(); return; }                 // 只是点了下手柄：恢复
  const targetIndex = [...listEl.querySelectorAll('.card')].findIndex(c => c.dataset.id === st.id);
  if (targetIndex < 0 || targetIndex === st.fromIndex) { render(); return; }  // 拖回原位：不写盘
  const mode = (settings.sortMode && settings.sortMode[active]) || 'auto';
  let items;
  if (mode !== 'manual') {                             // 首次拖拽：整库固化为手动
    items = materializeOrder(sortItems(curItems(), 'auto'));
    settings.sortMode[active] = 'manual';
    saveSettings();
  } else {
    items = sortItems(curItems(), 'manual');
  }
  stores[active].items = reorderItems(items, st.id, targetIndex);
  saveActive();
  applySettings();
  render();
}

function bindDragHandle(handle) {
  handle.addEventListener('pointerdown', dragPointerDown);
  handle.addEventListener('pointermove', dragPointerMove);
  handle.addEventListener('pointerup', dragPointerUp);
  handle.addEventListener('pointercancel', dragPointerUp);
}
document.querySelectorAll('[data-batch-status]').forEach(btn => {
  btn.onclick = () => {
    const v = cur();
    if (!v.selected.size) return alert('还没选任何项。');
    curItems().forEach(it => {
      if (v.selected.has(it.id)) { it.status = btn.dataset.batchStatus; it.updatedAt = Date.now(); scheduleSrs(it, btn.dataset.batchStatus); }
    });
    saveActive();
    render();
  };
});
document.getElementById('batchTag').onclick = () => {
  const v = cur();
  if (!v.selected.size) return alert('还没选任何项。');
  const input = prompt('给选中的项添加标签（多个用逗号分隔）：');
  if (!input) return;
  const add = input.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  curItems().forEach(it => {
    if (v.selected.has(it.id)) { it.tags = [...new Set(it.tags.concat(add))]; it.updatedAt = Date.now(); }
  });
  saveActive();
  refreshTagPicker();
  render();
};
/* 批量移动到合集 */
const moveModal = document.getElementById('moveModal');
const moveSelect = document.getElementById('moveSelect');
document.getElementById('batchMove').onclick = () => {
  const v = cur();
  if (!v.selected.size) return alert('还没选任何项。');
  // 默认选当前正在筛选的合集，省一步
  const def = (v.collectionFilter && v.collectionFilter !== COL_ALL) ? v.collectionFilter : null;
  moveSelect.innerHTML = collectionOptionsHtml(active, def);
  moveModal.classList.add('open');
};
document.getElementById('moveCancel').onclick = () => moveModal.classList.remove('open');
moveModal.onclick = e => { if (e.target === moveModal) moveModal.classList.remove('open'); };
moveSelect.onchange = () => {
  if (moveSelect.value !== '__new__') return;
  const name = prompt('新建合集名称：');
  const id = name == null ? null : addCollectionQuick(active, null, name);
  moveSelect.innerHTML = collectionOptionsHtml(active, id);
};
document.getElementById('moveConfirm').onclick = () => {
  const v = cur();
  let target = moveSelect.value;
  if (target === '__new__') {
    const name = prompt('新建合集名称：');
    target = name == null ? null : addCollectionQuick(active, null, name);
  }
  if (target === '__new__') return;
  target = target || null;
  curItems().forEach(it => {
    if (v.selected.has(it.id)) { it.collectionId = target; it.updatedAt = Date.now(); }
  });
  saveActive();
  moveModal.classList.remove('open');
  render();
};

document.getElementById('batchDelete').onclick = () => {
  const v = cur();
  if (!v.selected.size) return alert('还没选任何项。');
  if (!confirm(`确定把选中的 ${v.selected.size} 项移入回收站？30 天内可恢复。`)) return;
  curItems().filter(it => v.selected.has(it.id)).forEach(it => toTrash(active, it));
  stores[active].items = curItems().filter(it => !v.selected.has(it.id));
  v.selected.clear();
  saveActive();
  refreshTagPicker();
  render();
};

/* ---------- 新增 / 粘贴导入 ---------- */
const modal = document.getElementById('modal');
const previewEl = document.getElementById('preview');
const importRow = document.getElementById('importRow');
const addImgRow = document.getElementById('addImgRow');

/* 导入时临时配图（只有解析出 1 项时可用） */
let pendingImgs = [];
// 新增/粘贴导入时的「所属合集」选择（null = 未分类）
let addCollectionId = null;
const addColSel = document.getElementById('addCollection');
function renderPendingThumbs() {
  renderThumbs(document.getElementById('addThumbs'), pendingImgs, id => {
    pendingImgs = pendingImgs.filter(x => x !== id);
    dropImage(id);
    document.getElementById('addImgMsg').textContent = '';
    renderPendingThumbs();
  });
}
function resetPendingImgs() {
  pendingImgs = [];
  document.getElementById('addThumbs').innerHTML = '';
  document.getElementById('addImgMsg').textContent = '';
  addImgRow.style.display = 'none';
}
addImgRow.querySelector('#addImgBtn').onclick = () => document.getElementById('addImgInput').click();
document.getElementById('addImgInput').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const holder = { images: pendingImgs };
  const n = await attachImages(holder, files);
  pendingImgs = holder.images;
  document.getElementById('addImgMsg').textContent = n ? `已添加 ${n} 张` : '没有可用的图片';
  renderPendingThumbs();
};

let pendingPaper = null;

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function openPaperAdd() {
  pendingPaper = null;
  const modal = document.getElementById('paperAddModal');
  document.getElementById('paperNameInput').value = '';
  document.getElementById('paperAddDate').value = todayStr();
  document.getElementById('paperRawInput').value = '';
  document.getElementById('paperPreview').innerHTML = '';
  document.getElementById('paperParseMsg').textContent = '';
  document.getElementById('paperImportRow').style.display = 'none';
  modal.classList.add('open');
  document.getElementById('paperRawInput').focus();
}

document.getElementById('paperAddClose').onclick = () => document.getElementById('paperAddModal').classList.remove('open');
document.getElementById('paperAddModal').onclick = e => {
  if (e.target === document.getElementById('paperAddModal')) document.getElementById('paperAddModal').classList.remove('open');
};

document.getElementById('paperParseBtn').onclick = () => {
  pendingPaper = parsePaper(document.getElementById('paperRawInput').value, Date.now());
  const msg = document.getElementById('paperParseMsg');
  const preview = document.getElementById('paperPreview');
  const importRow = document.getElementById('paperImportRow');
  if (!pendingPaper.questions.length) {
    preview.innerHTML = '';
    importRow.style.display = 'none';
    msg.textContent = '没解析到内容，检查一下格式（每题要有【题目】，题间用 === 分隔）。';
    return;
  }
  msg.textContent = `解析到 ${pendingPaper.questions.length} 题。`;
  importRow.style.display = 'flex';
  preview.innerHTML = pendingPaper.questions.map((q, i) => `
    <div class="pvi">
      <div class="row" style="margin:0 0 8px"><span class="section-label">第 ${i + 1} 题</span>
        <span class="badge-note">答案 ${q.answer ? '✓' : '✗'}</span></div>
      <div class="stem">${renderMath(q.stem)}</div>
    </div>
  `).join('');
};

document.getElementById('paperImportBtn').onclick = () => {
  if (!pendingPaper || !pendingPaper.questions.length) return;
  const name = document.getElementById('paperNameInput').value.trim();
  const date = document.getElementById('paperAddDate').value;
  const paper = normalizePaper(Object.assign({}, pendingPaper, {
    id: uid(), title: name || '未命名试卷', date, createdAt: Date.now(), updatedAt: Date.now(),
  }));
  const dup = stores.p.items.some(p => p.title === paper.title);
  if (dup && !confirm(`已存在同名试卷「${paper.title}」，仍要导入吗？`)) return;
  stores.p.items.push(paper);
  savePapers();
  pendingPaper = null;
  document.getElementById('paperAddModal').classList.remove('open');
  renderPapers();
};

// 新增弹窗「所属合集」下拉：与侧栏共用同一棵合集树
function refreshAddCollection() {
  addColSel.innerHTML = collectionOptionsHtml(active, addCollectionId);
}
function newCollectionFromAdd() {
  const name = prompt('新建合集名称：');
  const id = name == null ? null : addCollectionQuick(active, null, name);
  if (id != null) addCollectionId = id;
  refreshAddCollection();
}
addColSel.onchange = () => {
  if (addColSel.value === '__new__') newCollectionFromAdd();
  else addCollectionId = addColSel.value || null;
};
document.getElementById('addColNew').onclick = newCollectionFromAdd;

addBtn.onclick = () => {
  if (active === 'p') { openPaperAdd(); return; }
  const d = DEF[active];
  pending = [];
  resetPendingImgs();
  addCollectionId = null;
  refreshAddCollection();
  document.getElementById('addTitle').textContent = active === 'q' ? '粘贴 AI 内容 / 手动填写' : '粘贴 / 手动新增知识点';
  document.getElementById('addHint').innerHTML = `按固定格式粘贴，点「拆分预览」自动拆成字段。多项之间用单独一行 <b>===</b> 分隔。`;
  document.getElementById('formatHint').textContent = '格式示例：\n' + d.importExample;
  document.getElementById('rawInput').value = '';
  previewEl.classList.remove('show');
  previewEl.innerHTML = '';
  importRow.style.display = 'none';
  document.getElementById('parseMsg').textContent = '';
  modal.classList.add('open');
  document.getElementById('rawInput').focus();
};
document.getElementById('closeBtn').onclick = () => modal.classList.remove('open');
modal.onclick = e => { if (e.target === modal) modal.classList.remove('open'); };

// 导入预览：标出该合集路径是「复用已有」还是「将新建」（P1）
function collectionSuggestionHtml(kind, path) {
  const p = String(path || '').trim();
  if (!p) return '';
  const info = pathCreateInfo(colStores[kind], p);
  if (info.exists) {
    return `<div class="pathnote reuse">合集：${esc(p)} · 复用已有</div>`;
  }
  return `<div class="pathnote new">合集：${esc(p)} · 将新建「${esc(info.newNames.join(' / '))}」</div>`;
}

document.getElementById('parseBtn').onclick = () => {
  const d = DEF[active];
  pending = parseText(document.getElementById('rawInput').value, d.importFieldMap, d.importRequired);
  const msg = document.getElementById('parseMsg');
  if (!pending.length) {
    previewEl.classList.remove('show');
    importRow.style.display = 'none';
    msg.textContent = '没解析到内容，检查一下格式。';
    return;
  }
  const bad = pending.filter(p => p.errors.length).length;
  msg.textContent = `解析到 ${pending.length} 项${bad ? `，其中 ${bad} 项有问题` : ''}。`;
  previewEl.classList.add('show');
  importRow.style.display = 'flex';
  if (pending.length === 1) {
    addImgRow.style.display = 'block';
    renderPendingThumbs();
  } else {
    resetPendingImgs();
  }
  previewEl.innerHTML = pending.map((p, i) => `
    <div class="pvi">
      <div class="row" style="margin:0 0 8px">
        <input type="checkbox" data-i="${i}" checked>
        <span class="section-label">第 ${i + 1} 项</span>
        ${p.errors.length ? `<span class="badge-note">⚠ ${p.errors.map(esc).join('；')}</span>` : ''}
      </div>
      <div class="stem">${renderMath(d.previewMain(p))}</div>
      <div class="fields">${d.previewInfo(p)}</div>
      ${collectionSuggestionHtml(active, p.collection)}
    </div>
  `).join('');
};

document.getElementById('importBtn').onclick = () => {
  const checked = [...previewEl.querySelectorAll('input[type=checkbox]')].filter(c => c.checked).map(c => +c.dataset.i);
  if (!checked.length) { alert('至少选一项。'); return; }

  // 去重：与已有内容高度相似时先提醒（索引只建一次，避免逐条重扫）
  const dupIndex = buildDupIndex(active);
  const key = dupKey(active);
  const dups = checked.filter(i => findDupIn(dupIndex, pending[i][key]));
  if (dups.length) {
    const names = dups.slice(0, 5).map(i => '· ' + DEF[active].previewMain(pending[i])).join('\n');
    if (!confirm(`检测到 ${dups.length} 项与已有内容高度相似：\n${names}${dups.length > 5 ? '\n…' : ''}\n\n仍要全部导入吗？点「取消」将中止本次导入。`)) return;
  }

  // 单题导入时把临时配图挂上去
  if (checked.length === 1 && pendingImgs.length) pending[checked[0]].images = pendingImgs.slice();

  const norm = stores[active].norm;
  let pathCreated = 0;
  for (const i of checked) {
    const obj = norm(pending[i]);
    if (addCollectionId) {
      obj.collectionId = addCollectionId;
    } else if (String(pending[i].collection || '').trim()) {
      // 以现有体系为锚：同名（含全半角/空格等差异）复用，确实没有才新建
      const r = resolveCollectionPathSmart(colStores[active], pending[i].collection, Date.now());
      colStores[active] = r.cols;
      pathCreated += r.created;
      obj.collectionId = r.id;
    } else {
      obj.collectionId = null;
    }
    stores[active].items.push(obj);
  }
  if (pathCreated) saveCols(active);
  saveActive();
  refreshTagPicker();
  resetPendingImgs();
  modal.classList.remove('open');
  applyFilters();
};

/* ---------- 编辑弹窗 ----------
   图片改动走「草稿」：在弹窗里的增删只改草稿，点「保存」才落盘并清理被移除的图片；
   点「取消」/关闭则丢弃本次新增的图片，不动原始条目。 */
const editModal = document.getElementById('editModal');
let editImgs = [];      // 草稿图片列表
let editOrig = null;    // 打开弹窗时的原始图片集合

function renderEditThumbs() {
  renderThumbs(document.getElementById('editThumbs'), editImgs, id => {
    editImgs = editImgs.filter(x => x !== id); // 先只改草稿，保存时才真正删 blob
    renderEditThumbs();
  });
}
document.getElementById('editImgBtn').onclick = () => document.getElementById('editImgInput').click();
document.getElementById('editImgInput').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length || !editOrig) return;
  const holder = { images: [] };
  const n = await attachImages(holder, files);
  editImgs = editImgs.concat(holder.images);
  document.getElementById('editImgMsg').textContent = n ? `已添加 ${n} 张` : '没有可用的图片';
  renderEditThumbs();
};

function openEdit(it) {
  editingId = it.id;
  editOrig = new Set(it.images || []);
  editImgs = (it.images || []).slice();
  const d = DEF[active];
  document.getElementById('editTitle').textContent = active === 'q' ? '编辑错题' : '编辑知识点';
  document.getElementById('editForm').innerHTML = Object.entries(d.fieldLabels).map(([key, label]) => `
    <label>${label}</label>
    <textarea id="ef_${key}" rows="4"></textarea>
  `).join('') + `
    <label>标签（英文逗号分隔）</label>
    <input id="ef_tags" class="field-input" type="text" placeholder="导数, 极值">
    <label>所属合集</label>
    <select id="ef_collection" class="field-input">${collectionOptionsHtml(active, it.collectionId)}</select>
  `;
  for (const key of Object.keys(d.fieldLabels)) document.getElementById('ef_' + key).value = it[key];
  document.getElementById('ef_tags').value = it.tags.join(', ');
  const colSel = document.getElementById('ef_collection');
  colSel.onchange = () => {
    if (colSel.value !== '__new__') return;
    const name = prompt('新建合集名称：');
    const id = name == null ? null : addCollectionQuick(active, null, name);
    colSel.innerHTML = collectionOptionsHtml(active, id != null ? id : it.collectionId);
  };
  document.getElementById('editImgMsg').textContent = '';
  renderEditThumbs();
  editModal.classList.add('open');
}
function finishEdit() {
  editImgs = []; editOrig = null; editingId = null;
  editModal.classList.remove('open');
}
function cancelEdit() {
  // 丢弃本次新增、未被保存的图片
  if (editOrig) editImgs.filter(id => !editOrig.has(id)).forEach(dropImage);
  finishEdit();
}
document.getElementById('editCancel').onclick = cancelEdit;
editModal.onclick = e => { if (e.target === editModal) cancelEdit(); };
document.getElementById('editSave').onclick = () => {
  const it = curItems().find(x => x.id === editingId);
  if (!it) return;
  for (const key of Object.keys(DEF[active].fieldLabels)) it[key] = document.getElementById('ef_' + key).value.trim();
  it.tags = document.getElementById('ef_tags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  const colVal = document.getElementById('ef_collection').value;
  it.collectionId = (colVal && colVal !== '__new__') ? colVal : null;
  it.updatedAt = Date.now();
  // 图片：提交草稿，并删除被移除的 blob
  if (editOrig) [...editOrig].filter(id => !editImgs.includes(id)).forEach(dropImage);
  it.images = editImgs.slice();
  saveActive();
  refreshTagPicker();
  render();
  finishEdit();
};

/* ---------- 随机复习 ---------- */
const randomModal = document.getElementById('randomModal');
randomBtn.onclick = () => {
  const pool = currentFiltered();
  if (!pool.length) return alert('当前筛选下没有内容。');
  const it = pool[Math.floor(Math.random() * pool.length)];
  const d = DEF[active];
  document.getElementById('randomTitle').textContent = d.overviewTitle;
  const secs = d.details(it).filter(x => x.label !== '查看我的错误答案' || x.text);
  document.getElementById('randomBody').innerHTML = `
    ${d.main(it)}
    ${imgStrip(it)}
    <div class="meta">
      <span class="duechip${isDue(it) ? ' due' : ''}">🕒 ${dueLabel(it)}</span>
      ${it.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}
      <span class="spacer"></span>
      <span class="status ${it.status}">● ${STATUS[it.status]}</span>
    </div>
    ${secs.map(x => `<details><summary>${x.label}</summary><div class="body">${renderMath(x.text) || '<span class="section-label">（暂无）</span>'}</div></details>`).join('')}
  `;
  hydrateImages(document.getElementById('randomBody'));
  randomModal.classList.add('open');
};
document.getElementById('randomClose').onclick = () => randomModal.classList.remove('open');
document.getElementById('randomNext').onclick = () => randomBtn.click();
randomModal.onclick = e => { if (e.target === randomModal) randomModal.classList.remove('open'); };

/* ---------- 导出 / 导入（两库一起） ---------- */
function dateStamp() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}
function downloadBlob(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// 体积小的纯文字备份（不含配图）
document.getElementById('exportBtn').onclick = () => {
  const payload = { version: 4, questions: stores.q.items, knowledge: stores.k.items, collections: { q: colStores.q, k: colStores.k } };
  downloadBlob(`数学复习本-${dateStamp()}.json`,
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  setBackupMeta(Object.assign(getBackupMeta(), { json: Date.now() }));
  updateBackupBar();
};

// 完整备份：把配图以 base64 一并写入，换设备后可完整还原
document.getElementById('exportFullBtn').onclick = async () => {
  settingsDrawer.classList.remove('open');
  const payload = { version: 4, questions: stores.q.items, knowledge: stores.k.items, papers: stores.p.items, collections: { q: colStores.q, k: colStores.k }, images: {} };
  try {
    for (const id of referencedImageIds()) {
      const rec = await idbGet(id);
      if (rec && rec.blob) payload.images[id] = { type: rec.type || 'image/jpeg', data: await blobToB64(rec.blob) };
    }
  } catch (e) { /* 图片读取失败时仍导出文字部分 */ }
  downloadBlob(`数学复习本-完整备份-${dateStamp()}.json`,
    new Blob([JSON.stringify(payload)], { type: 'application/json' }));
  setBackupMeta(Object.assign(getBackupMeta(), { json: Date.now() }));
  updateBackupBar();
};

// 手动清理未被任何条目（含回收站）引用的图片
document.getElementById('gcBtn').onclick = async () => {
  const n = await gcImages();
  alert(n ? `已清理 ${n} 张无用图片。` : '没有发现无用图片。');
};

document.getElementById('importBtn2').onclick = () => document.getElementById('fileInput').click();
document.getElementById('fileInput').onchange = e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    let data;
    try { data = JSON.parse(reader.result); } catch (err) { alert('文件不是合法的 JSON。'); return; }

    let qs = null, ks = null, ps = null, imgs = null, cols = null;
    if (Array.isArray(data)) {
      qs = data; // 兼容旧版：数组即错题列表
    } else if (data && typeof data === 'object') {
      if (Array.isArray(data.questions)) qs = data.questions;
      if (Array.isArray(data.knowledge)) ks = data.knowledge;
      if (Array.isArray(data.papers)) ps = data.papers;
      if (data.images && typeof data.images === 'object') imgs = data.images;
      if (data.collections && typeof data.collections === 'object') cols = data.collections;
    }
    if (qs === null && ks === null && ps === null) { alert('文件结构不符合要求，未做任何修改。'); return; }
    if (qs && !qs.every(x => x && typeof x === 'object')) { alert('questions 结构非法，未做任何修改。'); return; }
    if (ks && !ks.every(x => x && typeof x === 'object')) { alert('knowledge 结构非法，未做任何修改。'); return; }
    if (ps && !ps.every(x => x && typeof x === 'object')) { alert('papers 结构非法，未做任何修改。'); return; }

    const mode = confirm('点「确定」= 替换现有全部数据；点「取消」= 追加到现有数据之后。');
    if (!mode) {
      const dupQ = qs ? countDups('q', qs) : 0;
      const dupK = ks ? countDups('k', ks) : 0;
      if (dupQ + dupK) {
        const parts = [];
        if (dupQ) parts.push(`错题 ${dupQ} 道`);
        if (dupK) parts.push(`知识点 ${dupK} 个`);
        if (!confirm(`追加模式：检测到 ${parts.join('、')}与已有内容高度相似。仍要继续吗？`)) return;
      }
    }
    if (qs) { const inc = qs.map(normalizeQuestion); stores.q.items = mode ? inc : stores.q.items.concat(inc); saveStore(K_Q, stores.q.items); }
    if (ks) { const inc = ks.map(normalizeKp); stores.k.items = mode ? inc : stores.k.items.concat(inc); saveStore(K_K, stores.k.items); }
    if (ps) { const inc = ps.map(normalizePaper); stores.p.items = mode ? inc : stores.p.items.concat(inc); savePapers(); }

    // 合集树：替换模式整体替换（文件不含合集则清空）；追加模式并入现有树，再修正非法引用
    for (const kind of ['q', 'k']) {
      const incoming = (cols && Array.isArray(cols[kind])) ? cols[kind] : null;
      if (incoming) colStores[kind] = settleCollections(mode ? incoming : colStores[kind].concat(incoming));
      else if (mode) colStores[kind] = [];
      saveCols(kind);
      if (sanitizeItemCollections(stores[kind].items, colStores[kind])) saveStore(stores[kind].key, stores[kind].items);
    }

    // 还原配图（完整备份）：写入 IndexedDB，使条目里的图片 id 能取到
    let restored = 0;
    if (imgs) {
      for (const [id, rec] of Object.entries(imgs)) {
        if (!rec || typeof rec.data !== 'string') continue;
        try {
          const blob = b64ToBlob(rec.data, rec.type);
          await idbPut({ id, blob, type: rec.type || 'image/jpeg', size: blob.size || 0, addedAt: Date.now() });
          restored++;
        } catch (e) { /* 单张失败忽略 */ }
      }
    }
    // 替换模式下，被覆盖条目遗留的图片不再被引用，一并清掉
    if (mode) await gcImages();

    refreshTagPicker();
    applyFilters();
    alert(`导入完成：错题 ${stores.q.items.length} 道，知识点 ${stores.k.items.length} 个` +
      (ps ? `，试卷 ${stores.p.items.length} 张` : '') + '。' +
      (restored ? `\n已还原配图 ${restored} 张。` : ''));
  };
  reader.readAsText(file);
};

/* ---------- 统计 ---------- */
const statsModal = document.getElementById('statsModal');
document.getElementById('statsClose').onclick = () => statsModal.classList.remove('open');
statsModal.onclick = e => { if (e.target === statsModal) statsModal.classList.remove('open'); };
document.getElementById('openStats').onclick = () => {
  settingsDrawer.classList.remove('open');
  renderStats();
  statsModal.classList.add('open');
};

function statRow(label, value, total, cls) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return `<div class="stat-line"><span>${label}</span><b>${value}</b></div>
    <div class="stat-bar ${cls || ''}"><i style="width:${pct}%"></i></div>`;
}

function renderStats() {
  const week = Date.now() - 7 * 86400000;
  const sum = (list, st) => list.filter(i => i.status === st).length;
  const starN = list => list.filter(i => i.star).length;
  const imgN = list => list.reduce((n, i) => n + (i.images ? i.images.length : 0), 0);
  const weekN = list => list.filter(i => (i.createdAt || 0) >= week).length;

  const q = stores.q.items, k = stores.k.items;
  const paperImgs = stores.p.items.reduce((n, p) =>
    n + (p.questions || []).reduce((m, pq) => m + ((pq.images && pq.images.length) || 0), 0), 0);
  const freq = new Map();
  [...q, ...k].forEach(i => i.tags.forEach(t => freq.set(t, (freq.get(t) || 0) + 1)));
  const topTags = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  document.getElementById('statsBody').innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <h3>错题</h3>
        ${statRow('总计', q.length, q.length)}
        ${statRow('未复习', sum(q, 'new'), q.length)}
        ${statRow('复习中', sum(q, 'reviewing'), q.length, 'warn')}
        ${statRow('已掌握', sum(q, 'mastered'), q.length, 'ok')}
        <div class="stat-line"><span>⭐ 收藏</span><b>${starN(q)}</b></div>
        <div class="stat-line"><span>近 7 天新增</span><b>${weekN(q)}</b></div>
      </div>
      <div class="stat-card">
        <h3>知识点</h3>
        ${statRow('总计', k.length, k.length)}
        ${statRow('未复习', sum(k, 'new'), k.length)}
        ${statRow('复习中', sum(k, 'reviewing'), k.length, 'warn')}
        ${statRow('已掌握', sum(k, 'mastered'), k.length, 'ok')}
        <div class="stat-line"><span>⭐ 收藏</span><b>${starN(k)}</b></div>
        <div class="stat-line"><span>近 7 天新增</span><b>${weekN(k)}</b></div>
      </div>
    </div>
    <div class="stat-card" style="margin-top:12px">
      <h3>其他</h3>
      <div class="stat-line"><span>配图数量</span><b>${imgN(q) + imgN(k) + paperImgs}</b></div>
      <div class="stat-line"><span>标签数量</span><b>${freq.size}</b></div>
      <div class="stat-line"><span>回收站</span><b>${trash.length}</b></div>
      <div style="margin-top:8px">
        <span class="section-label">常用标签</span>
        <div class="tagfreq">${topTags.length
          ? topTags.map(([t, n]) => `<span class="chip">${esc(t)} · ${n}</span>`).join('')
          : '<span class="section-label">暂无标签</span>'}</div>
      </div>
    </div>
  `;
}

/* ---------- 导出 Markdown ---------- */
function toMarkdown() {
  const isQ = active === 'q';
  const items = sortItems(curItems(), (settings.sortMode && settings.sortMode[active]) || 'auto');
  const out = [`# 数学复习本 · ${isQ ? '错题' : '知识点'}`, '', `> 导出时间：${new Date().toLocaleString('zh-CN')} · 共 ${items.length} 项`, ''];
  items.forEach((it, idx) => {
    const tags = it.tags.join('、') || '—';
    out.push(`## ${idx + 1}. ${STATUS[it.status]}${it.star ? ' ★' : ''}`);
    out.push('');
    out.push(`标签：${tags}`);
    out.push('');
    if (isQ) {
      out.push('**题目**');
      out.push('');
      out.push(it.stem || '（无题目）');
      if (it.myAnswer) { out.push(''); out.push('**我的错误答案**'); out.push(''); out.push(it.myAnswer); }
      if (it.analysis) { out.push(''); out.push('**解析**'); out.push(''); out.push(it.analysis); }
      if (it.knowledge) { out.push(''); out.push('**知识点**'); out.push(''); out.push(it.knowledge); }
    } else {
      out.push(`**${it.title || '（无名称）'}**`);
      if (it.content) { out.push(''); out.push(it.content); }
    }
    if (it.images && it.images.length) { out.push(''); out.push(`> 含配图 ${it.images.length} 张（图片未包含在 Markdown 中）`); }
    out.push('');
    out.push('---');
    out.push('');
  });
  return out.join('\n');
}

document.getElementById('exportMdBtn').onclick = () => {
  settingsDrawer.classList.remove('open');
  const isQ = active === 'q';
  const items = curItems();
  if (!items.length) { alert(`当前${isQ ? '错题' : '知识点'}库是空的。`); return; }
  const blob = new Blob([toMarkdown()], { type: 'text/markdown;charset=utf-8' });
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `数学复习本-${isQ ? '错题' : '知识点'}-${stamp}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
};

/* ---------- 打印（当前视图） ---------- */
document.getElementById('printBtn').onclick = () => {
  settingsDrawer.classList.remove('open');
  const isQ = active === 'q';
  const items = sortItems(curItems(), (settings.sortMode && settings.sortMode[active]) || 'auto');
  if (!items.length) { alert(`当前${isQ ? '错题' : '知识点'}库是空的。`); return; }
  const area = document.getElementById('printArea');
  const head = `<h1>数学复习本 · ${isQ ? '错题' : '知识点'}</h1>
    <p class="print-meta">共 ${items.length} 项 · ${new Date().toLocaleDateString('zh-CN')}</p>`;
  const body = items.map((it, i) => {
    const tags = it.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('');
    const main = isQ ? renderMath(it.stem) : `<b>${renderMath(it.title)}</b>`;
    const secs = isQ
      ? [['我的错误答案', it.myAnswer], ['解析', it.analysis], ['知识点', it.knowledge]]
      : [['讲解', it.content]];
    const secHtml = secs.filter(s => s[1]).map(s =>
      `<div class="print-sec"><div class="print-label">${s[0]}</div><div>${renderMath(s[1])}</div></div>`).join('');
    return `<div class="print-item">
      <div class="print-num">第 ${i + 1} 题${isQ ? '' : '（知识点）'} · ${STATUS[it.status]}${it.star ? ' ★' : ''}</div>
      <div class="print-head">${main}</div>
      ${tags ? `<div class="print-tags">${tags}</div>` : ''}
      ${imgStrip(it)}
      ${secHtml}
    </div>`;
  }).join('');
  area.innerHTML = head + body;
  hydrateImages(area);
  setTimeout(() => window.print(), 350);
};

/* ---------- 备份提醒 ---------- */
const K_LASTEXPORT = 'mq_lastexport';
const BACKUP_DAYS = 14;
const SNOOZE_DAYS = 7;
function getBackupMeta() {
  try { return JSON.parse(localStorage.getItem(K_LASTEXPORT)) || {}; } catch (e) { return {}; }
}
function setBackupMeta(o) {
  try { localStorage.setItem(K_LASTEXPORT, JSON.stringify(o)); } catch (e) {}
}
function updateBackupBar() {
  const bar = document.getElementById('backupBar');
  if (!bar) return;
  const rescueBtn = document.getElementById('backupRescue');
  const nowBtn = document.getElementById('backupNow');
  const laterBtn = document.getElementById('backupLater');

  // 读不到历史数据：优先提示去做数据救援，而不是导出（此时导出只会得到空数据）
  if (dataMissing) {
    document.getElementById('backupText').textContent =
      '⚠️ 没有读到之前的错题/知识点数据（可能是浏览器清理了本机存储）。先运行「数据救援」检查还能不能找回。';
    if (rescueBtn) rescueBtn.style.display = '';
    if (nowBtn) nowBtn.style.display = 'none';
    if (laterBtn) laterBtn.style.display = 'none';
    bar.style.display = 'flex';
    return;
  }
  if (rescueBtn) rescueBtn.style.display = 'none';
  if (nowBtn) nowBtn.style.display = '';
  if (laterBtn) laterBtn.style.display = '';

  const total = stores.q.items.length + stores.k.items.length;
  const meta = getBackupMeta();
  if (!total || (meta.snooze && Date.now() - meta.snooze < SNOOZE_DAYS * 86400000)) {
    bar.style.display = 'none';
    return;
  }
  let txt;
  if (!meta.json) {
    txt = '你还没导出过备份，建议现在导出一份 JSON，避免数据丢失。';
  } else {
    const days = Math.floor((Date.now() - meta.json) / 86400000);
    if (days < BACKUP_DAYS) { bar.style.display = 'none'; return; }
    txt = `距上次备份已 ${days} 天，建议再导出一份 JSON 备份。`;
  }
  document.getElementById('backupText').textContent = txt;
  bar.style.display = 'flex';
}
document.getElementById('backupRescue').onclick = () => { location.href = './rescue.html'; };
document.getElementById('backupNow').onclick = () => document.getElementById('exportBtn').click();
document.getElementById('backupLater').onclick = () => {
  setBackupMeta(Object.assign(getBackupMeta(), { snooze: Date.now() }));
  updateBackupBar();
};

/* ---------- 自动本地备份（快照，只存本机） ---------- */
const AUTO_SLOTS = 3;                 // 保留最近 3 份，轮换覆盖
const K_AUTO_TS = 'mq_autobackup_ts';
const K_AUTO_IDX = 'mq_autobackup_idx';
const AUTO_DATA_KEYS = [K_Q, K_K, K_P];

let autoDirty = false;
let autoTimer = null;

// 业务数据发生写入后打标记，等节流时间到再生成快照
function noteDataChanged(key) {
  if (AUTO_DATA_KEYS.includes(key)) autoDirty = true;
}

function autoLastTs() {
  try { return parseInt(localStorage.getItem(K_AUTO_TS), 10) || 0; } catch (e) { return 0; }
}

async function autoReadSnapshots() {
  const out = [];
  for (let i = 0; i < AUTO_SLOTS; i++) {
    try {
      const rec = await idbKVGet('mq_auto_' + i);
      if (!rec || !rec.json) continue;
      const snap = JSON.parse(rec.json);
      if (snap && Array.isArray(snap.questions) && Array.isArray(snap.knowledge)) out.push(snap);
    } catch (e) { /* 单份损坏就跳过 */ }
  }
  return out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

async function saveAutoSnapshot(reason) {
  if (reason !== 'manual' && reason !== 'beforeRestore' && reason !== 'beforeOrganize' && !autoDirty) return false;
  const payload = {
    ts: Date.now(),
    reason: reason || 'auto',
    questions: stores.q.items,
    knowledge: stores.k.items,
    papers: stores.p.items,
    collections: { q: colStores.q, k: colStores.k },
  };
  let idx = 0;
  try { idx = (parseInt(localStorage.getItem(K_AUTO_IDX), 10) || 0) % AUTO_SLOTS; } catch (e) {}
  try {
    await idbKVPut('mq_auto_' + idx, JSON.stringify(payload));
  } catch (e) { return false; }
  try {
    localStorage.setItem(K_AUTO_IDX, String((idx + 1) % AUTO_SLOTS));
    localStorage.setItem(K_AUTO_TS, String(payload.ts));
  } catch (e) {}
  autoDirty = false;
  refreshAutoBackupStatus();
  return true;
}

async function maybeAutoSnapshot() {
  if (settings.autoBackup === 'off' || !autoDirty) return;
  const gap = Math.max(1, parseInt(settings.autoBackupMin, 10) || 10) * 60000;
  if (Date.now() - autoLastTs() < gap) return;
  await saveAutoSnapshot('auto');
}

function scheduleAutoBackup() {
  if (autoTimer) clearInterval(autoTimer);
  autoTimer = setInterval(maybeAutoSnapshot, 60000);
}

function fmtAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  return Math.floor(s / 86400) + ' 天前';
}

function refreshAutoBackupStatus() {
  const el = document.getElementById('autoBackupStatus');
  if (!el) return;
  if (settings.autoBackup === 'off') { el.textContent = '已关闭：不再自动生成快照。'; return; }
  const ts = autoLastTs();
  el.textContent = ts
    ? `上次备份：${fmtAgo(ts)}（保留最近 ${AUTO_SLOTS} 份，只存在本机）`
    : '还没有自动备份，很快就会生成第一份。';
}

async function restoreAutoBackup() {
  const snaps = await autoReadSnapshots();
  const snap = snaps[0];
  if (!snap) { alert('还没有可用的自动备份。'); return; }
  const when = new Date(snap.ts).toLocaleString('zh-CN');
  if (!confirm(`恢复 ${when} 的自动备份？\n\n错题 ${snap.questions.length} 道、知识点 ${snap.knowledge.length} 个。\n当前数据会先自动备份一份，不用担心覆盖后找不回。`)) return;

  await saveAutoSnapshot('beforeRestore');
  stores.q.items = snap.questions.map(normalizeQuestion);
  stores.k.items = snap.knowledge.map(normalizeKp);
  if (Array.isArray(snap.papers)) stores.p.items = snap.papers.map(normalizePaper);
  for (const kind of ['q', 'k']) {
    const inc = (snap.collections && Array.isArray(snap.collections[kind])) ? snap.collections[kind] : [];
    colStores[kind] = settleCollections(inc);
    saveCols(kind);
    sanitizeItemCollections(stores[kind].items, colStores[kind]);
  }
  await persist(K_Q, stores.q.items);
  await persist(K_K, stores.k.items);
  savePapers();
  alert('已恢复到自动备份。');
  location.reload();
}

document.getElementById('autoBackupNow').onclick = async () => {
  const ok = await saveAutoSnapshot('manual');
  alert(ok ? '已保存一份自动备份。' : '保存失败，可能是存储空间不足。');
};
document.getElementById('autoBackupRestore').onclick = restoreAutoBackup;
document.getElementById('autoBackupMin').onchange = e => {
  settings.autoBackupMin = parseInt(e.target.value, 10) || 10;
  saveSettings();
  scheduleAutoBackup();
  refreshAutoBackupStatus();
};
// 页面切到后台时补一份，避免直接被杀进程
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') maybeAutoSnapshot();
});

/* ---------- 返回顶部 ---------- */
const toTopEl = document.getElementById('toTop');
function updateToTop() {
  toTopEl.classList.toggle('show', window.scrollY > 400 && !cram.open);
}
window.addEventListener('scroll', updateToTop, { passive: true });
toTopEl.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });

/* ---------- 背题模式 ---------- */
const cramEl = document.getElementById('cram');
const cramStage = document.getElementById('cramStage');
const cram = { open: false, pool: [], idx: 0, shown: {} };

function cramGo(delta) {
  cram.idx = Math.max(0, Math.min(cram.pool.length - 1, cram.idx + delta));
  cram.shown = {};
  renderCram();
}

function revealNext() {
  const it = cram.pool[cram.idx];
  if (!it) return;
  const next = DEF[active].details(it).filter(x => x.text).find(x => !cram.shown[x.label]);
  if (next) { cram.shown[next.label] = true; renderCram(); }
}

function renderCram() {
  const d = DEF[active];
  const it = cram.pool[cram.idx];
  if (!it) { closeCram(); return; }
  document.getElementById('cramProg').textContent = `${cram.idx + 1} / ${cram.pool.length}`;
  document.getElementById('cramPrev').disabled = cram.idx === 0;
  document.getElementById('cramNext').disabled = cram.idx === cram.pool.length - 1;

  const secs = d.details(it).filter(x => x.text);
  const secHtml = secs.map(x => cram.shown[x.label]
    ? `<div class="cram-sec"><span class="section-label">${esc(x.label.replace('查看', ''))}</span><div class="cram-body">${renderMath(x.text)}</div></div>`
    : `<button class="cram-reveal" data-reveal="${esc(x.label)}">👁 ${esc(x.label.replace('查看', '看'))}</button>`
  ).join('');

  cramStage.innerHTML = `
    <div class="cram-card">
      <div class="cram-meta">
        <button class="star ${it.star ? 'on' : ''}" data-cram-star title="收藏">${it.star ? '★' : '☆'}</button>
        ${it.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}
        <span class="spacer"></span>
        <span class="status ${it.status}" data-cram-status>● ${STATUS[it.status]}</span>
      </div>
      ${d.main(it)}
      ${imgStrip(it)}
      ${secHtml}
      <p class="cram-hint">${secs.length ? '左右滑动 / 点下方按钮翻页 · 空格键揭示下一段' : '（这一项没有解析或讲解内容）'}</p>
    </div>
  `;
  hydrateImages(cramStage);

  cramStage.querySelector('[data-cram-status]').onclick = () => {
    applyStatus(it, STATUS_NEXT[it.status]);
    renderCram();
  };
  cramStage.querySelector('[data-cram-star]').onclick = () => {
    it.star = !it.star;
    saveActive();
    renderCram();
  };
  cramStage.querySelectorAll('[data-reveal]').forEach(b => {
    b.onclick = () => { cram.shown[b.dataset.reveal] = true; renderCram(); };
  });
  cramStage.scrollTop = 0;
}

function openCram() {
  const pool = currentFiltered();
  if (!pool.length) { alert('当前筛选下没有内容。'); return; }
  cram.open = true;
  cram.pool = pool;
  cram.idx = 0;
  cram.shown = {};
  cramEl.classList.add('open');
  document.body.style.overflow = 'hidden';
  updateToTop();
  renderCram();
}
function closeCram() {
  cram.open = false;
  cramEl.classList.remove('open');
  document.body.style.overflow = '';
  updateToTop();
}
document.getElementById('cramBtn').onclick = openCram;
document.getElementById('cramExit').onclick = closeCram;
document.getElementById('cramPrev').onclick = () => cramGo(-1);
document.getElementById('cramNext').onclick = () => cramGo(1);

let cramSX = 0, cramSY = 0;
cramStage.addEventListener('touchstart', e => {
  cramSX = e.touches[0].clientX; cramSY = e.touches[0].clientY;
}, { passive: true });
cramStage.addEventListener('touchend', e => {
  const dx = e.changedTouches[0].clientX - cramSX;
  const dy = e.changedTouches[0].clientY - cramSY;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) cramGo(dx < 0 ? 1 : -1);
}, { passive: true });

document.addEventListener('keydown', e => {
  if (cram.open) {
    if (e.key === 'ArrowRight') cramGo(1);
    else if (e.key === 'ArrowLeft') cramGo(-1);
    else if (e.key === 'Escape') closeCram();
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); revealNext(); }
    return;
  }
  if (isPaperViewOpen() && handlePaperKey(e)) return;
  if (e.key === 'Escape' && settingsDrawer.classList.contains('open')) settingsDrawer.classList.remove('open');
});

/* ---------- 设置抽屉 ---------- */
const settingsDrawer = document.getElementById('settingsDrawer');
document.getElementById('settingsBtn').onclick = () => {
  applySettings();
  refreshAutoBackupStatus();
  settingsDrawer.classList.add('open');
};
document.getElementById('settingsClose').onclick = () => settingsDrawer.classList.remove('open');
settingsDrawer.onclick = e => { if (e.target === settingsDrawer) settingsDrawer.classList.remove('open'); };
settingsDrawer.querySelectorAll('.seg button').forEach(btn => {
  btn.onclick = () => {
    const seg = btn.closest('.seg');
    if (seg.id === 'setAutoBackup') {            // 自动备份开关
      settings.autoBackup = btn.dataset.backup;
      saveSettings();
      applySettings();
      refreshAutoBackupStatus();
      return;
    }
    if (seg.id === 'setSort') {                 // 排序：按当前库写入 sortMode
      if (active === 'p') return;
      settings.sortMode[active] = btn.dataset.sort;
      saveSettings();
      applySettings();
      render();
      return;
    }
    const key = seg.id.slice(3).toLowerCase();  // setCols→cols 等
    settings[key] = btn.dataset[key];
    saveSettings();
    applySettings();
  };
});

window.addEventListener('resize', debounce(applySettings, 120));
if (mqDark.addEventListener) mqDark.addEventListener('change', applySettings);
if (mqMotion.addEventListener) mqMotion.addEventListener('change', applySettings);

/* ===================== AI 识题（可选功能，仅此功能需要联网） =====================
   上传题目图片 → 调用你所选服务商的视觉模型 → 按固定格式返回 → 你核对后导入。
   API Key 仅存本机 localStorage（键 mq_ai）：不写入导出备份，也不进仓库。
   支持三种协议：OpenAI 兼容 / Google Gemini / Anthropic Claude。 */
const K_AI = 'mq_ai';

const AI_PRESETS = [
  { id: 'gemini', name: 'Google Gemini', protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash',
    keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'openai', name: 'OpenAI', protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
    keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'anthropic', name: 'Anthropic Claude', protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com', model: 'claude-3-5-sonnet-latest',
    keyUrl: 'https://console.anthropic.com/settings/keys' },
  { id: 'ark', name: '火山方舟（豆包）', protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-2-0-pro-260215',
    keyUrl: 'https://console.volcengine.com/ark' },
  { id: 'qwen', name: '阿里百炼（通义千问）', protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-vl-max',
    keyUrl: 'https://bailian.console.aliyun.com/' },
  { id: 'zhipu', name: '智谱 GLM', protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4v-flash',
    keyUrl: 'https://open.bigmodel.cn/' },
  { id: 'kimi', name: 'Kimi（月之暗面）', protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k-vision-preview',
    keyUrl: 'https://platform.moonshot.cn/' },
  { id: 'openrouter', name: 'OpenRouter（聚合多模型）', protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-flash',
    keyUrl: 'https://openrouter.ai/keys' },
  { id: 'custom', name: '自定义（任意 OpenAI 兼容接口）', protocol: 'openai',
    baseUrl: '', model: '', keyUrl: '' },
];

let aiCfg = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(K_AI));
    return v && typeof v === 'object' ? v : {};
  } catch (e) { return {}; }
})();
function saveAiCfg() { try { localStorage.setItem(K_AI, JSON.stringify(aiCfg)); } catch (e) {} }

const aiEl = id => document.getElementById(id);
const aiReady = () => !!(aiCfg.baseUrl && aiCfg.model && aiCfg.key);
const aiPreset = id => AI_PRESETS.find(p => p.id === id) || AI_PRESETS[AI_PRESETS.length - 1];
let aiAbort = null;

aiEl('aiPreset').innerHTML = AI_PRESETS
  .map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');

function updateAiHint() {
  const p = aiPreset(aiEl('aiPreset').value);
  aiEl('aiKeyHint').innerHTML = p.keyUrl
    ? `申请 API Key：<a href="${esc(p.keyUrl)}" target="_blank" rel="noreferrer">${esc(p.keyUrl)}</a>`
    : '';
}
function fillAiForm() {
  const id = aiCfg.preset || 'gemini';
  aiEl('aiPreset').value = AI_PRESETS.some(p => p.id === id) ? id : 'gemini';
  aiEl('aiProtocol').value = aiCfg.protocol || 'gemini';
  aiEl('aiBase').value = aiCfg.baseUrl || '';
  aiEl('aiModel').value = aiCfg.model || '';
  aiEl('aiMaxTokens').value = aiCfg.maxTokens || '';
  aiEl('aiKey').value = aiCfg.key || '';
  updateAiHint();
}
function readAiForm() {
  aiCfg = {
    preset: aiEl('aiPreset').value,
    protocol: aiEl('aiProtocol').value,
    baseUrl: aiEl('aiBase').value.trim().replace(/\/+$/, ''),
    model: aiEl('aiModel').value.trim(),
    maxTokens: clampMaxTokens(aiEl('aiMaxTokens').value),
    key: aiEl('aiKey').value.trim(),
  };
  saveAiCfg();
}
function applyAiPreset() {
  const p = aiPreset(aiEl('aiPreset').value);
  if (p.id !== 'custom') {
    aiEl('aiProtocol').value = p.protocol;
    aiEl('aiBase').value = p.baseUrl;
    aiEl('aiModel').value = p.model;
  }
  readAiForm();
  updateAiHint();
  aiEl('aiMsg').textContent = '';
}
aiEl('aiPreset').onchange = applyAiPreset;
aiEl('aiApplyPreset').onclick = applyAiPreset;
['aiProtocol', 'aiBase', 'aiModel', 'aiMaxTokens', 'aiKey'].forEach(id => {
  aiEl(id).onchange = () => { readAiForm(); aiEl('aiMsg').textContent = ''; };
});

/* ---------- 图片 → base64 ---------- */
function blobToB64(blob) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
}
// 测试连接用的极小图片（现场生成，避免硬编码二进制）
function aiTinyImage() {
  return new Promise(res => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 16;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 16, 16);
    cv.toBlob(b => blobToB64(b).then(res), 'image/jpeg', 0.8);
  });
}

/* ---------- 提示词：分两步（先只转录原文，再解题整理） ---------- */
const aiNoun = () => active === 'q' ? '题目' : '知识点';

/* 公式排版硬约束：所有会产出数学文本的提示词（识题 / 解题 / 整理 / 考点讲解）
   都引用这一份，内置调用与「复制给免费 AI」共用，改一处即全局生效。 */
function aiLatexRules() {
  return [
    '【公式排版：必须严格遵守，有一条不合规就算失败】',
    '1. 全量 LaTeX 化：所有数学表达式、方程、等式、不等式、函数、集合、矩阵、微积分符号，以及单独出现的变量或数字（如 $A$、$B$、$0$、$1$），无一例外都要用 LaTeX；',
    '2. 行内公式用 $...$：哪怕是半句话里的式子也必须包，如「当 $x \\to 0$ 时」「$a+b+c=0$」「$n \\ge 1$」「$f(x)$」；',
    '3. 独立成行、较复杂或需要对齐的推导用 $$...$$，且 $$ 必须自己单独占一行；$...$ 不能跨行；',
    '4. 绝对禁止纯文本数学：不许出现未包裹的 a+b=c、y=x^2、x>0、-1 这类写法；只要一句话里出现 \\frac、\\sqrt、\\int、\\sum、\\lim、^、_、{ 等数学写法，这一段式子就必须整体进 $...$ 或 $$...$$；',
    '5. 汉字与中文标点不要放进 $...$ 里，只包数学部分。',
  ];
}

// 紧凑版：用于 JSON 字段里的一句话（不适合塞整段硬约束）
const AI_LATEX_BRIEF = '公式必须全量 LaTeX 化：单独出现的变量或数字也要包（如 $A$、$n$、$0$），行内用 $...$，独立推导用 $$...$$，禁止出现 a+b=c 这类未包裹的纯文本数学。';

// 第一步：只做识别/转录，不解答、不给答案
function aiOcrPrompt() {
  const n = aiNoun();
  return [
    `你是数学${n}识别助手。用户会给你一张图片（拍照或截图）。`,
    `请只把图中的${n}**原文**准确转录出来，不要解答，也不要添加任何解析、答案或说明。`,
    '要求：',
    '1. 只输出原文本身，不要输出【】这类标记，不要标题，不要任何解释；',
    '2. 原文里的数学内容同样要全量 LaTeX 化，不能因为「只是转录」就写成纯文本：',
    ...aiLatexRules(),
    '   · 矩阵、方程组、分段函数、多行推导必须用 $$...$$ 包裹，$...$ 不能跨行；',
    `3. 图中若有多道${n}，它们之间用单独一行 === 分隔；`,
    '4. 若图中没有可识别的内容，就只回答：未识别到内容。',
  ].join('\n');
}

/* 两条主提示词（内置调用 / 复制给免费 AI）共用同一份「输出要求」，
   避免两处各写一份、以后改一处忘一处。 */
function aiOutputRules() {
  const base = [
    '1. 只输出固定格式的内容，不要输出任何解释、寒暄或标题；',
    '2. 不要用 ``` 代码块把整体包裹起来；',
    '3. 公式排版：严格遵守下面这份硬约束，一条都不能破；',
    ...aiLatexRules(),
    '   · 判断标准：只要一段文字里出现 \\frac、\\sqrt、\\int、\\sum、\\lim、^、_、{ 这类数学写法，它就是公式，必须加 $...$ 或 $$...$$，一个都不能漏；',
    '   · 所有公式都要逐个检查一遍：凡是出现在【题目】【解析】【知识点】【讲解】里的公式，都必须被 $ 或 $$ 包住；',
    '4. 不要使用 Markdown 语法：不要 **加粗**、不要 # 标题、不要 - 或 * 列表、不要 | 表格；需要分步就用行首「第 1 步：」这类前缀，每一步单独成行；',
  ];
  const steps = active === 'q' ? [
    '5. 【解析】必须逐步详解，不要一步抛出答案：',
    '   · 每一步都写清三件事：这一步在做什么、依据是什么（用到的定理/公式/性质，写成 LaTeX）、这一步得到的结果；',
    '   · 不要跳步：配方、约分、通分、代入、换元、求导、解方程等关键变形的中间式都要写出来，必要时用 $$...$$ 展示推导；',
    '   · 每一步单独成行，行首用「第 1 步：」「第 2 步：」这样的前缀；',
    '6. 【知识点】写清「定义 + 为什么成立 + 怎么用 + 易错点」，公式同样用 LaTeX，必要时用 $$...$$ 展示推导；',
    '7. 原文里若含多项（以 === 分隔），输出的每一项与之一一对应；',
    '8. 不要改动原文的题目内容，只在其基础上补充解答与整理；',
    '9. 【我的错误答案】是留给用户自己填的，请保持为空、不要输出该段内容。',
  ] : [
    '5. 【讲解】必须逐步讲透，不要只给结论：',
    '   · 先给定义（写成 LaTeX），再说明为什么成立、几何或代数含义、适用条件；',
    '   · 再给标准用法和一个示范，示范同样逐步写清在做什么、依据是什么、得到什么；',
    '   · 最后写易错点；每一步单独成行，行首用「第 1 步：」「第 2 步：」这样的前缀；',
    '6. 原文里若含多项（以 === 分隔），输出的每一项与之一一对应；',
    '7. 不要改动原文的内容，只在其基础上补充讲解与整理。',
  ];
  const out = base.concat(steps);
  const paths = flattenCollections(colStores[active]).map(c =>
    collectionPath(colStores[active], c.id).map(x => x.name).join('/'));
  if (paths.length) {
    out.push(
      '合集要求：【合集】写成「学科/考点」这类路径，最多两级；必须优先从下列现有路径里选择，只有确实没有合适的才新建，不要为同一分类造同义新路径。',
      '现有合集路径：' + JSON.stringify(paths)
    );
  } else {
    out.push('合集要求：【合集】写成「学科/考点」这类路径，最多两级；暂时没有已有合集，按这套命名新建即可。');
  }
  return out;
}

// 第二步：基于用户已核对/修正过的原文，解题并整理成导入格式
function aiSolvePrompt(stem) {
  const d = DEF[active];
  return [
    `下面是用户已经核对确认过的数学${aiNoun()}原文，请据此完成整理。`,
    '',
    '原文：',
    stem,
    '',
    '要求：',
  ].concat(aiOutputRules(), ['', '格式示例：', d.importExample]).join('\n');
}

// 「复制给我用的提示词」：让用户拿去任意对话式 AI 里预处理，再把结果粘回本应用
function aiPromptText() {
  const d = DEF[active];
  const what = active === 'q' ? '一道数学题' : '一个数学知识点（含讲解）';
  return [
    `请扮演数学助教。下面我会把${what}发给你（可以直接发图片），`,
    '请你把它整理成可直接导入我复习本的固定格式。',
    '',
    '输出要求：',
  ].concat(aiOutputRules(), [
    '',
    '固定格式如下（这就是我需要的输出格式；注意示例里每一处公式都被 $ 或 $$ 包住，请照此输出）：',
    d.importExample,
    '',
    '特别提醒：不要把公式写成没有 $ 的裸写法，例如 y\'\' = \\frac{dp}{dx} 是错的，正确写法是 $$y\'\' = \\frac{dp}{dx}$$。',
    '',
    '为避免聊天界面把公式渲染掉，请把整段结果放进一个 ```text 代码块里输出（围栏内不要再解释、不要加引号包裹）。',
    '',
    '现在请等我发送内容。',
  ]).join('\n');
}

/* ---------- AI 整理：提示词与分批调用 ----------
   dims: { target:'q'|'k', tags:bool, collection:bool, link:bool, knowledge:bool, sink:bool }
   sink=true 时额外生成 kpTitle + kpExplain，用于沉淀到知识库；
   输出变长，所以每批数量单独调小，避免被 max_tokens 截断。 */
const AI_ORG_BATCH = 30;          // 每次请求最多处理的条目数
const AI_ORG_SINK_BATCH = 4;     // 带完整讲解时每批数量
const AI_ORG_EXPLAIN_BATCH = 6;  // 知识点库补写完整讲解时每批数量（输出更长）
const AI_ORG_RETRY_BATCH = 5;    // 补漏时每小批的条目数
const AI_ORG_RETRY_ROUNDS = 2;   // 补漏最多重问几轮

function aiOrgJsonRules(dims, kpTitles) {
  const isKp = dims.target === 'k';
  const fields = [];
  if (dims.tags) fields.push('"tags": 字符串数组，2~4 个短标签（章节名 / 知识点 / 题型，不要整句话）');
  if (dims.collection) {
    fields.push(isKp
      ? '"collectionPath": 字符串，形如 "高等数学/极限"（一级是学科、二级是章节，最多两级）'
      : '"collectionPath": 字符串，形如 "高等数学/极限"（最多两级，末级是考点名）');
  }
  if (dims.link) fields.push('"kpIds": 字符串数组，0~3 个，只能取自【知识点清单】里的 id，禁止编造');
  if (dims.knowledge) {
    fields.push(isKp
      ? '"content": 字符串，该考点的完整讲解：定义 → 为什么成立 → 适用条件 → 怎么用（含逐步示范）→ 易错点；分步用「第 1 步：」开头；' + AI_LATEX_BRIEF
      : '"knowledge": 字符串，一句话写清「考点 + 易错点」；' + AI_LATEX_BRIEF);
  }
  if (dims.sink) {
    fields.push('"kpTitle": 字符串，短考点名（2~12 字，尽量复用已有知识点名称）');
    fields.push('"kpExplain": 字符串，该考点的完整讲解：定义 → 为什么成立 → 适用条件 → 怎么用（含逐步示范）→ 易错点；分步用「第 1 步：」开头，公式用 $...$');
  }
  const head = isKp
    ? '你是数学知识点库整理助手。下面会给你一个 JSON 数组，元素形如 {"id":"...","title":"考点名","tags":[...]}。'
    : '你是数学错题整理助手。下面会给你一个 JSON 数组，元素形如 {"id":"...","stem":"题目原文（可能含 $LaTeX$）"}。';
  const lines = [
    head,
    '请为每一项给出整理建议，并**严格只输出一个 JSON 数组**，不要输出任何解释或标题。',
    '每个元素形如：',
    '{',
    '  "id": "与输入完全相同的 id",',
    fields.join(',\n  '),
    '}',
    '要求：',
    '1. 输出数组的元素个数、顺序与输入完全一致，id 必须原样照抄；',
    isKp ? '2. 不要改动考点名；' : '2. 不要改动题目原文；',
    '3. 标签要短、要能复用，同一考点在不同题里必须用同一个词，不要输出同义写法；',
    '4. 若某项无法判断，对应字段给空数组或空字符串，不要瞎猜。',
  ];
  if (dims.collection) {
    const cols = flattenCollections(colStores[isKp ? 'k' : 'q'])
      .map(c => collectionPath(colStores[isKp ? 'k' : 'q'], c.id).map(x => x.name).join('/'));
    if (cols.length) {
      lines.push('可选合集路径（必须优先复用下列已有路径，只有确实没有合适的才新建；不要造同义新路径）：');
      lines.push(JSON.stringify(cols));
    } else {
      lines.push('目前还没有已有合集，请按「学科/考点」两级命名新建。');
    }
  }
  if (dims.knowledge && isKp) {
    lines.push('5. content 必须能独立阅读，至少覆盖定义、适用条件和易错点，不能只写一句话。');
  }
  if (dims.link) {
    lines.push('5. kpIds 只从【知识点清单】里挑最相关的，宁可少给也不要错给。');
    lines.push('知识点清单（字段：id / title / path）：');
    lines.push(JSON.stringify(stores.k.items.map(k => ({
      id: k.id,
      title: k.title || '',
      path: k.collectionId ? collectionPath(colStores.k, k.collectionId).map(x => x.name).join('/') : '',
    }))));
  }
  if (dims.sink) {
    lines.push(
      '5. kpTitle 必须是短考点名；同一个考点在不同题里必须使用完全相同的 kpTitle；',
      '6. kpExplain 必须能独立阅读，不要只写一句话；没有把握时宁可给空字符串，也不要编造。'
    );
  }
  const known = (Array.isArray(kpTitles) ? kpTitles : [])
    .map(x => String(x || '').trim()).filter(Boolean).slice(0, 60);
  if (dims.sink && known.length) {
    lines.push('', `已有知识点（优先复用同名，不要另造同义写法）：${known.join('、')}`);
  }
  return lines.join('\n');
}

function aiOrgUserText(items, target) {
  const isKp = target === 'k';
  return JSON.stringify((Array.isArray(items) ? items : []).map(it => isKp ? {
    id: it.id,
    title: String(it.title || '').replace(/\s+/g, ' ').slice(0, 120),
    tags: it.tags || [],
  } : {
    id: it.id,
    stem: String(it.stem || '').replace(/\s+/g, ' ').slice(0, 400),
  }));
}

// 分类树建议：只让 AI 输出叶子路径列表
function aiTreePrompt() {
  return [
    '你是数学课程分类专家。下面给你一批数学内容（错题原文或考点名，JSON 数组）。',
    '请按中国考研数学 / 高中数学的知识体系，给出**一套通用的两层分类**（一级为学科大块，二级为考点）。',
    '严格只输出 JSON 对象：{"paths":["高等数学/极限","高等数学/中值定理","线性代数/行列式","概率论/随机变量"]}',
    '要求：',
    '1. 一级分类控制在 2~5 个（如 高等数学 / 线性代数 / 概率论与数理统计）；',
    '2. 二级分类 8~20 个，覆盖这批错题里出现的考点；',
    '3. 用 / 分隔两级，不要出现第三级，不要有重复项，不要输出除该 JSON 以外的任何内容。',
  ].join('\n');
}

// 薄弱诊断：喂本地统计，让 AI 写一段点评
function aiDiagnosePrompt(tableText) {
  return [
    '你是数学学习规划助手。下面是学生错题本按考点分组的统计（每行：考点 | 题数 | 待复习 | 未复习 | 复习中 | 已掌握）。',
    tableText,
    '请用中文输出一段不超过 200 字的诊断：',
    '1. 指出最薄弱的 2~3 个考点（依据是题数多且未掌握占比高）；',
    '2. 给出本周的复习优先级建议；',
    '3. 不要复述整张表，不要输出 Markdown 标题或加粗，只输出纯文本段落。',
  ].join('\n');
}

// 免 Key：把「提示词 + 数据」拼成一段，用户复制到任意 AI，再把输出粘回来
function aiOrgPromptText(items, dims, kpTitles) {
  return [
    aiOrgJsonRules(dims, kpTitles),
    '',
    dims.target === 'k' ? '下面是需要整理的知识点（JSON）：' : '下面是需要整理的错题（JSON）：',
    aiOrgUserText(items, dims.target),
    '',
    '请把整个 JSON 数组放进一个 ```json 代码块里输出，围栏内不要加说明或引号包裹；这样 $ 和反斜杠不会被聊天界面转义。',
  ].join('\n');
}

/* ---------- AI 整理知识点：Step1 体系 / Step2 挂载 / Step3 讲解 ---------- */
function aiKpExistingText() {
  return JSON.stringify(stores.k.items.map(k => ({
    title: k.title || '',
    path: k.collectionId ? collectionPath(colStores.k, k.collectionId).map(x => x.name).join('/') : '',
    kpId: k.id,
  })));
}

function aiKpUserText(items) {
  return JSON.stringify((Array.isArray(items) ? items : []).map(it => ({
    id: it.id,
    stem: String(it.stem || '').replace(/\s+/g, ' ').slice(0, 300),
    tags: it.tags || [],
  })));
}

// Step1：让 AI 提出三层考点体系（学科 / 章节 / 考点）
function aiKpTaxonomyPrompt() {
  return [
    '你是考研数学 / 高中数学的课程分类专家。下面会给你两段 JSON：一批错题原文与标签，以及知识点库里已有的考点清单。',
    '请据此提出一套**三层考点体系**：学科 → 章节 → 考点。',
    '严格只输出一个 JSON 数组，不要输出任何解释、标题或 ``` 围栏。每个元素形如：',
    '{ "subject": "高等数学", "chapter": "极限", "topics": [ { "title": "夹逼定理", "kpId": "k12" }, { "title": "单调有界准则", "kpId": null } ] }',
    '要求：',
    '1. subject 控制在 2~6 个（如 高等数学 / 线性代数 / 概率论与数理统计）；',
    '2. 每个 subject 下 2~8 个 chapter；每个 chapter 下 1~6 个 topics；',
    '3. 考点名要短（不超过 12 字）、要能复用，同一考点不要换个说法重复出现；',
    '4. 【已有清单】里出现过的考点，必须原样照抄它的 kpId 复用，禁止编造 kpId；新考点 kpId 一律用 null；',
    '5. 同一个考点不要同时放进两个 chapter；学科名与章节名里不要出现 / 字符。',
  ].join('\n');
}

// Step2：把错题挂到考点上（多选），必要时补一句「考点 + 易错点」
function aiKpLinkPrompt(entries) {
  return [
    '你是数学错题整理助手。下面给你一份**已确定的考点清单**（每个考点有唯一 key）和一批错题。',
    '请为每道错题挑出它涉及的全部考点（可多个，也可以一个都不涉及），并在需要时补一句「考点 + 易错点」。',
    '严格只输出一个 JSON 数组，不要输出任何解释或 ``` 围栏。每个元素形如：',
    '{ "qid": "错题 id（原样照抄）", "kpKeys": ["k12", "tmp3"], "knowledge": "夹逼定理：……" }',
    '要求：',
    '1. kpKeys 只能取自下面清单里的 key，禁止编造；一道题最多 3 个考点；',
    '2. 不确定就给空数组，不要瞎猜；',
    '3. knowledge 是可选的一句话（考点 + 易错点）；' + AI_LATEX_BRIEF + '不确定就给空字符串；',
    '4. 输出元素个数、id 与输入错题一一对应。',
    '考点清单：',
    JSON.stringify((Array.isArray(entries) ? entries : []).map(e => ({ key: e.key, path: e.path, title: e.title }))),
  ].join('\n');
}

// Step3：只为被挂到的考点写讲解
function aiKpExplainPrompt(entries) {
  return [
    '你是数学助教。下面给你一批数学考点，请为每个考点写一段讲解。',
    '严格只输出一个 JSON 数组，不要输出任何解释或 ``` 围栏。每个元素形如：',
    '{ "kpKey": "k12", "content": "……" }',
    '要求：',
    '1. 讲解写清「定义 + 为什么成立 + 怎么用 + 易错点」；',
    ...aiLatexRules(),
    '2. 不要用 Markdown 语法（不要 **加粗**、# 标题、- 列表）；需要分步就用「第 1 步：」这类前缀；',
    '3. kpKey 必须原样照抄，不要编造。',
    '考点清单：',
    JSON.stringify((Array.isArray(entries) ? entries : []).map(e => ({ kpKey: e.key, title: e.title }))),
  ].join('\n');
}

// 免 Key：拼成一段可直接丢给任意对话式 AI 的文本
function aiKpCopyText(step, items, entries) {
  if (step === 'taxonomy') {
    return [
      aiKpTaxonomyPrompt(), '',
      '下面是错题（JSON）：', aiKpUserText(items), '',
      '下面是知识点库里已有的考点清单：', aiKpExistingText(), '',
      '请把整个 JSON 数组放进一个 ```json 代码块里输出，围栏内不要加说明或引号包裹；这样 $ 和反斜杠不会被聊天界面转义。',
    ].join('\n');
  }
  if (step === 'link') {
    return [aiKpLinkPrompt(entries), '', '下面是错题（JSON）：', aiKpUserText(items), '', '请只输出那个 JSON 数组。'].join('\n');
  }
  return [aiKpExplainPrompt(entries), '', '请只输出那个 JSON 数组。'].join('\n');
}

// 单次请求：返回 Map(qid → 建议)；不是 JSON 数组时返回 null
async function aiKpAskLinks(chunk, entries) {
  const text = await aiCall({ system: aiKpLinkPrompt(entries), ask: aiKpUserText(chunk) });
  const o = parseAiJson(text);
  if (!Array.isArray(o)) return null;
  const byId = new Map();
  for (const r of o) {
    if (!r || (typeof r.qid !== 'string' && typeof r.qid !== 'number')) continue;
    byId.set(String(r.qid), r);
  }
  return byId;
}

// 单次请求：返回 Map(kpKey → 讲解)；不是 JSON 数组时返回 null
async function aiKpAskExplain(chunk) {
  const t2 = await aiCall({ system: aiKpExplainPrompt(chunk), ask: '请写讲解。' });
  const o2 = parseAiJson(t2);
  if (!Array.isArray(o2)) return null;
  const byKey = new Map();
  for (const e of o2) {
    const key = e && typeof e.kpKey === 'string' ? e.kpKey : '';
    const content = e && typeof e.content === 'string' ? e.content.trim() : '';
    if (key && content) byKey.set(key, content);
  }
  return byKey;
}

// Step2 / Step3：分批挂载 + 分批讲解，合并结果 → { rows, explains, errors }
async function aiKpPlanRun(items, entries, mode, onProgress) {
  const list = Array.isArray(items) ? items : [];
  const total = list.length;
  const rows = [], explains = [], errors = [];
  for (let i = 0; i < total; i += KP_LINK_BATCH) {
    const chunk = list.slice(i, i + KP_LINK_BATCH);
    if (typeof onProgress === 'function') onProgress(Math.min(i + KP_LINK_BATCH, total), total);
    const nth = i / KP_LINK_BATCH + 1;
    let byId = null;
    try {
      byId = await aiKpAskLinks(chunk, entries);
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;   // 用户取消 → 中断整步
      errors.push(`第 ${nth} 批失败（${((err && err.message) || err)}）`);
    }
    // 模型少返回几条时，把漏掉的题拆成小批再问，避免静默漏题
    let missing = chunk.filter(it => !(byId && byId.has(String(it.id))));
    for (let round = 0; round < AI_ORG_RETRY_ROUNDS && missing.length; round++) {
      const got = new Map();
      for (let j = 0; j < missing.length; j += AI_ORG_RETRY_BATCH) {
        const sub = missing.slice(j, j + AI_ORG_RETRY_BATCH);
        try {
          const m = await aiKpAskLinks(sub, entries);
          if (m) for (const [id, row] of m) got.set(id, row);
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
        }
      }
      if (!got.size) break;
      byId = new Map([...(byId || []), ...got]);
      missing = missing.filter(it => !got.has(String(it.id)));
    }
    for (const it of chunk) {
      const r = byId && byId.get(String(it.id));
      if (!r) continue;
      const kpKeys = Array.isArray(r.kpKeys) ? r.kpKeys.filter(k => typeof k === 'string' && k) : [];
      rows.push({ qid: it.id, kpKeys, knowledge: typeof r.knowledge === 'string' ? r.knowledge : '', skip: false });
    }
  }
  const got = new Set(rows.map(r => r.qid));
  const missed = list.filter(it => !got.has(it.id)).length;
  if (missed) errors.push(`${missed} 道题自动重试后仍未拿到建议（已留空行，可手动补）`);

  // 讲解：只为「本次挂到且讲解为空」的考点写
  const usedKeys = new Set();
  for (const r of rows) for (const k of r.kpKeys) usedKeys.add(k);
  const need = entries.filter(e => usedKeys.has(e.key) && !(e.content || '').trim());
  for (let i = 0; i < need.length; i += KP_EXPLAIN_BATCH) {
    const chunk = need.slice(i, i + KP_EXPLAIN_BATCH);
    if (typeof onProgress === 'function') onProgress(Math.min(i + KP_EXPLAIN_BATCH, need.length), need.length, 'explain');
    let byKey = null;
    try {
      byKey = await aiKpAskExplain(chunk);
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      errors.push('讲解生成失败（可稍后单独重试）：' + ((err && err.message) || err));
    }
    let missing = chunk.filter(e => !(byKey && byKey.has(e.key)));
    for (let round = 0; round < AI_ORG_RETRY_ROUNDS && missing.length; round++) {
      const got2 = new Map();
      for (let j = 0; j < missing.length; j += AI_ORG_RETRY_BATCH) {
        const sub = missing.slice(j, j + AI_ORG_RETRY_BATCH);
        try {
          const m = await aiKpAskExplain(sub);
          if (m) for (const [key, content] of m) got2.set(key, content);
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
        }
      }
      if (!got2.size) break;
      byKey = new Map([...(byKey || []), ...got2]);
      missing = missing.filter(e => !got2.has(e.key));
    }
    for (const [kpKey, content] of (byKey || [])) explains.push({ kpKey, content });
  }
  return { rows, explains, errors };
}

// 单次请求一批，返回 Map(id → 建议)；不是 JSON 数组时返回 null
async function aiOrgAskBatch(chunk, dims, kpTitles) {
  const text = await aiCall({ system: aiOrgJsonRules(dims, kpTitles), ask: aiOrgUserText(chunk, dims.target) });
  const arr = parseAiJson(text);
  if (!Array.isArray(arr)) return null;
  const byId = new Map();
  for (const e of arr) {
    // 模型有时把 id 写成数字，统一转字符串再比对
    if (!e || (typeof e.id !== 'string' && typeof e.id !== 'number')) continue;
    byId.set(String(e.id), e);
  }
  return byId;
}

// 分批请求，合并结果 → { plan, failed, errors, ok }
async function aiOrganizeRun(items, dims, onProgress, kpTitles) {
  const list = Array.isArray(items) ? items : [];
  const plan = [], failed = [], errors = [];
  const total = list.length;
  const validKpIds = new Set(stores.k.items.map(k => k.id));
  const batch = dims.sink
    ? AI_ORG_SINK_BATCH
    : ((dims.target === 'k' && dims.knowledge) ? AI_ORG_EXPLAIN_BATCH : AI_ORG_BATCH);
  for (let i = 0; i < total; i += batch) {
    const chunk = list.slice(i, i + batch);
    if (typeof onProgress === 'function') onProgress(Math.min(i + batch, total), total);
    let byId = await aiOrgAskBatch(chunk, dims, kpTitles);
    // 模型偶尔会少返回几条（或整批不是合法 JSON）。把漏掉的条目拆成更小的批次再问，
    // 避免用户看到「整理完了但少做了几道」。
    let missing = chunk.filter(c => !(byId && byId.has(String(c.id))));
    for (let round = 0; round < AI_ORG_RETRY_ROUNDS && missing.length; round++) {
      const got = new Map();
      for (let j = 0; j < missing.length; j += AI_ORG_RETRY_BATCH) {
        const sub = missing.slice(j, j + AI_ORG_RETRY_BATCH);
        if (typeof onProgress === 'function') onProgress(Math.min(i + batch, total), total);
        const m = await aiOrgAskBatch(sub, dims, kpTitles);
        if (m) for (const [id, row] of m) got.set(id, row);
      }
      if (!got.size) break;
      byId = new Map([...(byId || []), ...got]);
      missing = missing.filter(c => !got.has(String(c.id)));
    }
    for (const c of chunk) {
      const e = byId && byId.get(String(c.id));
      if (!e) { failed.push(c.id); continue; }
      plan.push(MQ.planRowOf(Object.assign({}, e, { id: c.id }), dims, validKpIds));
    }
  }
  if (failed.length) {
    const byIdAll = new Map(list.map(it => [String(it.id), it]));
    const names = failed.slice(0, 5).map(id => {
      const it = byIdAll.get(String(id)) || {};
      return String(it.title || it.stem || id).replace(/\s+/g, ' ').slice(0, 24);
    });
    errors.push(`${failed.length} 条自动重试后仍未返回，已跳过：${names.join('、')}${failed.length > 5 ? ' 等' : ''}`);
  }
  return { plan, failed, errors, ok: plan.length };
}

// 免 Key 路径：解析用户粘回来的文本
function aiOrganizeParsePasted(text, items, dims) {
  const arr = parseAiJson(text);
  if (!Array.isArray(arr)) return { plan: [], failed: items.map(i => i.id), errors: ['粘贴内容不是 JSON 数组'], ok: 0 };
  const valid = new Set(items.map(i => i.id));
  const validKpIds = new Set(stores.k.items.map(k => k.id));
  const plan = [], failed = [];
  const seen = new Set();
  for (const e of arr) {
    if (!e || (typeof e.id !== 'string' && typeof e.id !== 'number')) continue;
    const id = String(e.id);
    if (!valid.has(id) || seen.has(id)) continue;
    seen.add(id);
    plan.push(MQ.planRowOf(Object.assign({}, e, { id }), dims, validKpIds));
  }
  for (const it of items) if (!seen.has(it.id)) failed.push(it.id);
  return { plan, failed, errors: failed.length ? [`${failed.length} 条未出现在粘贴内容里`] : [], ok: plan.length };
}

/* ---------- 剪贴板（复制提示词用，失败时回退到 execCommand） ---------- */
function copyText(text) {
  const s = String(text == null ? '' : text);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(s).then(() => true, () => legacyCopy(s));
  }
  return Promise.resolve(legacyCopy(s));
}
function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) { return false; }
}
aiEl('aiPromptBtn').onclick = async () => {
  const ok = await copyText(aiPromptText());
  aiEl('aiMsg').textContent = ok ? '提示词已复制，去任意 AI 粘贴即可' : '复制失败，请手动复制';
};

function aiHttpErr(status, data) {
  let m = '';
  if (data) {
    if (typeof data.error === 'string') m = data.error;
    else if (data.error && data.error.message) m = data.error.message;
    else if (typeof data.message === 'string') m = data.message;
  }
  return `请求失败（HTTP ${status}）${m ? '：' + m : ''}`;
}

/* ---------- 发起请求（system=角色设定；ask=本次指令；可选带图） ----------
   输出上限取设置里的「单次输出上限」（空则 4096），见 lib.js 的 clampMaxTokens。
   超时随上限放宽，否则长输出容易在返回前被 abort。 */
async function aiCall({ system, ask, b64, mime }) {
  readAiForm();
  if (!aiReady()) throw new Error('AI 配置不完整（需要 Base URL、模型名、API Key）。');
  const cfg = aiCfg;
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const hasImg = !!(b64 && mime);
  const maxOut = clampMaxTokens(cfg.maxTokens);
  const ctrl = new AbortController();
  aiAbort = ctrl;
  const timer = setTimeout(() => ctrl.abort(), Math.max(120000, Math.round(maxOut / 4096 * 120000)));
  try {
    if (cfg.protocol === 'gemini') {
      const url = base + '/v1beta/models/' + encodeURIComponent(cfg.model) +
        ':generateContent?key=' + encodeURIComponent(cfg.key);
      const gParts = [{ text: system }, { text: ask }];
      if (hasImg) gParts.push({ inline_data: { mime_type: mime, data: b64 } });
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: gParts }],
          generationConfig: { temperature: 0.2, maxOutputTokens: maxOut },
        }),
        signal: ctrl.signal,
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(aiHttpErr(r.status, data));
      const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
      return parts.map(p => p.text || '').join('').trim();
    }

    if (cfg.protocol === 'anthropic') {
      const aContent = [{ type: 'text', text: ask }];
      if (hasImg) aContent.push({ type: 'image', source: { type: 'base64', media_type: mime, data: b64 } });
      const r = await fetch(base + '/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: cfg.model,
          max_tokens: maxOut,
          system,
          messages: [{ role: 'user', content: aContent }],
        }),
        signal: ctrl.signal,
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(aiHttpErr(r.status, data));
      return (data.content || []).map(c => c.text || '').join('').trim();
    }

    // OpenAI 兼容（多数国内外服务商，包含方舟/百炼/智谱/Kimi/OpenRouter 等）
    const oContent = [{ type: 'text', text: ask }];
    if (hasImg) oContent.push({ type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + b64 } });
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        max_tokens: maxOut,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: oContent },
        ],
      }),
      signal: ctrl.signal,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(aiHttpErr(r.status, data));
    const msg = ((data.choices || [])[0] || {}).message || {};
    return (Array.isArray(msg.content)
      ? msg.content.map(c => c.text || '').join('')
      : (msg.content || '')).trim();
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    const m = (err && err.message) || '';
    // 浏览器的 fetch 在网络/CORS 失败时只会抛 TypeError（Failed to fetch），对用户没有信息量
    if (err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(m)) {
      throw new Error('无法连接到该接口地址。常见原因：网络不通；该服务商不允许浏览器直接调用（CORS 限制）；Base URL 填写有误。');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    aiAbort = null;
  }
}

/* ---------- 识题主流程 ---------- */
function showAiBusy(text) {
  aiEl('aiBusyText').textContent = text || '正在识别…';
  aiEl('aiBusy').classList.add('open');
}
function hideAiBusy() { aiEl('aiBusy').classList.remove('open'); }
aiEl('aiCancel').onclick = () => { if (aiAbort) aiAbort.abort(); };

/* 第一步：只识别原文，弹出核对框；第二步：用户确认后才解题 */
const aiCheckModal = aiEl('aiCheckModal');
let aiSourceBlob = null, aiSourceUrl = null;

function closeAiCheck() {
  aiCheckModal.classList.remove('open');
  if (aiSourceUrl) { URL.revokeObjectURL(aiSourceUrl); aiSourceUrl = null; }
}
aiEl('aiCheckCancel').onclick = closeAiCheck;
aiEl('aiRePick').onclick = () => { closeAiCheck(); aiEl('aiImgInput').click(); };
aiCheckModal.onclick = e => { if (e.target === aiCheckModal) closeAiCheck(); };

async function aiExtractFromFile(file) {
  if (!aiReady()) {
    settingsDrawer.classList.add('open');
    alert('还没有配置 AI。\n请在「设置 → AI 识题」里选择服务商，填入 API Key 与模型名后再试。');
    return;
  }
  showAiBusy('正在压缩图片…');
  try {
    const blob = await compressImage(file, 1280, 0.8) || file;
    const mime = blob.type || 'image/jpeg';
    const b64 = await blobToB64(blob);
    if (!b64) throw new Error('图片读取失败。');
    aiSourceBlob = blob;

    showAiBusy(`正在识别${aiNoun()}，请稍候…`);
    const text = await aiCall({
      system: aiOcrPrompt(),
      ask: '请把这张图片里的内容按上述要求转录出来，不要解答。',
      b64, mime,
    });
    hideAiBusy();
    if (!text) throw new Error('模型没有返回任何内容。');

    // 弹出核对框，让用户先确认/修正原文
    aiEl('aiCheckTitle').textContent = `第 1 步 · 核对识别出的${aiNoun()}`;
    aiEl('aiCheckHint').innerHTML =
      `下面是 AI 从图片里识别出的${aiNoun()}原文。<b>请核对并直接修正</b>（公式、正负号、上下标最容易出错），` +
      `确认无误后点「${active === 'q' ? '开始解题' : '开始整理'}」，AI 才会继续作答。`;
    aiEl('aiCheckText').value = text;
    aiEl('aiCheckMsg').textContent = '';
    if (aiSourceUrl) URL.revokeObjectURL(aiSourceUrl);
    aiSourceUrl = URL.createObjectURL(blob);
    aiEl('aiCheckImg').src = aiSourceUrl;
    aiEl('aiCheckImgBox').style.display = 'block';
    aiCheckModal.classList.add('open');
    aiEl('aiCheckText').focus();
  } catch (e) {
    hideAiBusy();
    if (e && e.name === 'AbortError') { alert('已取消。'); return; }
    alert('识别失败：' + ((e && e.message) || e) +
      '\n\n常见原因：\n· Base URL / 模型名 / API Key 填写有误\n· 该服务商不允许浏览器直接调用（CORS 限制）\n· 网络不通或请求超时');
  }
}

async function aiSolve() {
  const stem = aiEl('aiCheckText').value.trim();
  if (!stem) { aiEl('aiCheckMsg').textContent = '内容为空，请先填写，或点「重选图片」。'; return; }
  aiEl('aiCheckGo').disabled = true;
  showAiBusy(active === 'q' ? 'AI 正在解题，请稍候…' : 'AI 正在整理，请稍候…');
  try {
    const text = await aiCall({
      system: aiSolvePrompt(stem),
      ask: '请按上述格式输出整理结果。',
    });
    if (!text) throw new Error('模型没有返回任何内容。');

    hideAiBusy();
    closeAiCheck();

    // 打开「新增 / 导入」面板并预填整理结果
    document.getElementById('addBtn').click();
    document.getElementById('addTitle').textContent =
      active === 'q' ? 'AI 解题结果 · 请核对后导入' : 'AI 整理结果 · 请核对后导入';
    document.getElementById('addHint').innerHTML =
      `已基于你核对过的${aiNoun()}原文生成（模型：<b>${esc(aiCfg.model)}</b>）。<b>请核对</b>公式与答案后，再点「导入选中项」。`;
    document.getElementById('rawInput').value = text;
    document.getElementById('parseBtn').click();

    // 只整理出 1 项时，把原题图片自动挂为配图
    if (pending.length === 1 && aiSourceBlob) {
      const id = 'img_' + uid();
      await idbPut({ id, blob: aiSourceBlob, type: aiSourceBlob.type || 'image/jpeg', size: aiSourceBlob.size || 0, addedAt: Date.now() });
      pendingImgs = pendingImgs.concat(id);
      addImgRow.style.display = 'block';
      renderPendingThumbs();
      document.getElementById('addImgMsg').textContent = '已自动附上原题图片';
    } else if (pending.length > 1) {
      document.getElementById('parseMsg').textContent += ' 识别到多项：可先整批导入，再逐条「编辑」补配图。';
    }
  } catch (e) {
    hideAiBusy();
    if (e && e.name === 'AbortError') { aiEl('aiCheckMsg').textContent = '已取消'; return; }
    aiEl('aiCheckMsg').textContent = '失败：' + ((e && e.message) || e);
  } finally {
    aiEl('aiCheckGo').disabled = false;
  }
}
aiEl('aiCheckGo').onclick = aiSolve;

aiEl('aiBtn').onclick = () => {
  if (!aiReady()) {
    settingsDrawer.classList.add('open');
    alert('还没有配置 AI。\n请在「设置 → AI 识题」里选择服务商，填入 API Key 与模型名。');
    return;
  }
  aiEl('aiImgInput').click();
};
aiEl('aiImgInput').onchange = e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (f) aiExtractFromFile(f);
};

aiEl('aiTest').onclick = async () => {
  const msg = aiEl('aiMsg');
  readAiForm();
  if (!aiReady()) { msg.textContent = '请先填写 Base URL / 模型名 / API Key'; return; }
  msg.textContent = '测试中…';
  showAiBusy('正在测试连接…');
  try {
    const b64 = await aiTinyImage();
    const t = await aiCall({
      system: aiOcrPrompt(),
      ask: '请把这张图片里的内容按上述要求转录出来，不要解答。',
      b64, mime: 'image/jpeg',
    });
    hideAiBusy();
    msg.textContent = t ? '连接成功 ✓' : '连上了，但模型没有返回内容';
  } catch (e) {
    hideAiBusy();
    msg.textContent = (e && e.name === 'AbortError') ? '已取消' : '失败：' + ((e && e.message) || e);
  }
};

/* ---------- 初始化 ---------- */
async function boot() {
  // 申请持久化存储，降低浏览器在空间紧张时清掉本机数据的概率
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
  await loadInitial();
  pruneCollapsed();   // 清掉指向已删合集的折叠标记
  applySettings();
  fillAiForm();
  purgeTrash();
  await gcImages(); // 清理历史遗留的孤儿图片
  updateTrashCount();
  updateBackupBar();
  refreshTagPicker();
  refreshAutoBackupStatus();
  scheduleAutoBackup();
  render();
}
boot();

/* ===================== AI 整理弹层 ===================== */
const orgEl = id => document.getElementById(id);
const orgModal = orgEl('aiOrgModal');
let orgState = null;              // { items, dims, plan, rows, undo }

function orgDims() {
  const t = orgEl('aiOrgTarget').value;
  return {
    target: t,
    tags: orgEl('aiOrgDimTags').checked,
    collection: orgEl('aiOrgDimCol').checked,
    // 「挂到知识点」「沉淀到知识库」只对错题有意义；
    // 「写考点讲解」两个库都可用：错题写一句话考点摘要，知识点库写完整讲解
    link: t === 'q' && orgEl('aiOrgDimLink').checked,
    knowledge: orgEl('aiOrgDimKp').checked,
    sink: t === 'q' && orgEl('aiOrgDimSink').checked,
  };
}
// 传给 AI 的已有知识点名称，用于优先复用同名、避免同义写法
function kpTitleVocab() {
  return stores.k.items.map(it => String(it.title || '').trim()).filter(Boolean);
}
function orgPickItems() {
  const t = orgEl('aiOrgTarget').value;
  const scope = orgEl('aiOrgScope').value;
  const all = stores[t].items;
  if (scope === 'filtered') return currentFiltered(t);
  if (scope === 'qualified') {
    return all.filter(it => t === 'k'
      ? (!it.collectionId || !it.tags.length || !it.content)
      : (!it.collectionId || !it.tags.length || !it.knowledge));
  }
  return all.slice();
}
// 切换整理对象：范围文案、可用维度跟着变
function syncOrgTargetUi() {
  const t = orgEl('aiOrgTarget').value;
  const isQ = t === 'q';
  orgEl('aiOrgDimLink').disabled = !isQ;
  orgEl('aiOrgDimSink').disabled = !isQ;
  orgEl('aiOrgDimKp').disabled = false;
  orgEl('aiOrgDimKp').nextSibling.nodeValue = isQ ? ' 写考点讲解' : ' 补写完整讲解';
  const sc = orgEl('aiOrgScope');
  sc.options[0].textContent = isQ ? '全部错题' : '全部知识点';
  sc.options[2].textContent = isQ ? '仅未分类或空白错题' : '仅未分类或缺讲解的知识点';
  const tags = allTags();
  orgEl('aiOrgVocabNote').textContent = tags.length
    ? `已有标签 ${tags.length} 个，AI 会优先复用这些标签（避免同义标签泛滥）。`
    : '目前还没有标签，AI 会新建一套。';
  if (isQ) {
    orgEl('aiOrgVocabNote').textContent += stores.k.items.length
      ? ` 已有知识点 ${stores.k.items.length} 个，勾选「沉淀到知识库」时会优先复用同名。`
      : ' 知识库还是空的，沉淀时会按考点名新建。';
  } else {
    orgEl('aiOrgVocabNote').textContent += ' 「挂到知识点」「沉淀到知识库」只对错题生效；勾选「补写完整讲解」会为缺讲解的知识点生成完整内容（已有讲解不覆盖）。';
  }
}
function orgShowStep(name) {
  ['aiOrgSetup', 'aiOrgTaxWrap', 'aiOrgPasteWrap', 'aiOrgTreeWrap', 'aiOrgReviewWrap'].forEach(id => {
    orgEl(id).style.display = (id === name) ? '' : 'none';
  });
}
function openAiOrg() {
  if (active === 'p') { alert('AI 整理只针对错题库和知识点库。'); return; }
  orgEl('aiOrgTarget').value = active === 'k' ? 'k' : 'q';
  syncOrgTargetUi();
  const t = orgEl('aiOrgTarget').value;
  if (!stores[t].items.length) {
    alert(t === 'q' ? '错题库还是空的，先添加几道错题吧。' : '知识点库还是空的，先建几个知识点吧。');
    return;
  }
  orgShowStep('aiOrgSetup');
  orgEl('aiOrgMsg').textContent = '';
  orgEl('aiOrgReview').innerHTML = '';
  orgEl('aiOrgUndo').style.display = 'none';
  taxState = null;
  orgEl('aiOrgTaxDiff').innerHTML = '';
  orgEl('aiOrgTaxPasteWrap').style.display = 'none';
  orgEl('aiOrgTaxPaste').value = '';
  orgEl('aiOrgTaxUndo').style.display = 'none';
  orgEl('aiOrgTaxApplyRow').style.display = 'none';
  orgModal.classList.add('open');
}
orgEl('aiOrgCancel').onclick = () => orgModal.classList.remove('open');
orgEl('aiOrgClose').onclick = () => orgModal.classList.remove('open');
orgModal.onclick = e => { if (e.target === orgModal) orgModal.classList.remove('open'); };

// 开始整理：分批调用 → 进入审阅
orgEl('aiOrgRun').onclick = async () => {
  const dims = orgDims();
  if (!dims.tags && !dims.collection && !dims.knowledge && !dims.link && !dims.sink) { orgEl('aiOrgMsg').textContent = '至少选一个整理维度。'; return; }
  if (!aiReady()) {
    orgEl('aiOrgMsg').textContent = '';
    alert('还没有配置 AI。\n请在「设置 → AI 识题」里填好 Base URL、模型名与 API Key；或改用「复制提示词（免 Key）」。');
    return;
  }
  const items = orgPickItems();
  if (!items.length) { orgEl('aiOrgMsg').textContent = dims.target === 'k' ? '这个范围里没有知识点。' : '这个范围里没有错题。'; return; }
  orgEl('aiOrgRun').disabled = true;
  showAiBusy('AI 正在整理，请稍候…');
  try {
    const r = await aiOrganizeRun(items, dims, (done, total) => showAiBusy(`AI 正在整理 ${done}/${total}…`), kpTitleVocab());
    hideAiBusy();
    orgState = { items, dims, plan: r.plan, undo: null };
    orgEl('aiOrgMsg').textContent = r.errors.join('；');
    renderAiOrgReview();
    orgShowStep('aiOrgReviewWrap');
  } catch (e) {
    hideAiBusy();
    orgEl('aiOrgMsg').textContent = (e && e.name === 'AbortError') ? '已取消。' : '整理失败：' + ((e && e.message) || e);
  } finally { orgEl('aiOrgRun').disabled = false; }
};

// 审阅表里的路径状态：复用已有 / 将新建（留空表示保持原位）
function orgPathNote(cols, path) {
  const p = String(path || '').trim();
  if (!p) return '<span class="aio-pathnote">留空 = 不移动</span>';
  const info = pathCreateInfo(cols, p);
  return info.exists
    ? '<span class="aio-pathnote">复用已有</span>'
    : `<span class="aio-pathnote new">将新建：${esc(info.newNames.join(' / '))}</span>`;
}

// 审阅表：每行 = 跳过勾选 + 题干摘要 + 标签开关 + 合集路径 + 考点摘要（+ 知识库讲解）
function renderAiOrgReview() {
  const st = orgState;
  const box = orgEl('aiOrgReview');
  if (!st) { box.innerHTML = ''; return; }
  const byId = new Map(st.items.map(it => [it.id, it]));
  // 行只建一次：每次重渲染都从 plan 重建会把用户刚改的 chips 冲掉
  const rows = st.rows && st.rows.length === st.plan.length
    ? st.rows
    : st.plan.map(p => Object.assign({ skip: false }, p));
  st.rows = rows;
  const kpById = new Map(stores.k.items.map(k => [k.id, k]));
  const isKp = st.dims.target === 'k';
  const targetCols = colStores[st.dims.target] || [];

  box.innerHTML = rows.map((row, i) => {
    const it = byId.get(row.id) || {};
    const chips = (row.tags || []).map(t =>
      `<span class="aio-chip" data-chip-i="${i}" data-chip-t="${esc(t)}">${esc(t)}<b>×</b></span>`).join('');
    const kpChips = (row.kpIds || []).map(id => {
      const k = kpById.get(id);
      return `<span class="aio-chip" data-kpchip-i="${i}" data-kpchip-id="${esc(id)}">${esc((k && k.title) || id)}<b>×</b></span>`;
    }).join('');
    return `<div class="aio-row">
      <label class="aio-skip"><input type="checkbox" data-skip="${i}"${row.skip ? ' checked' : ''}></label>
      <div class="aio-stem">${renderMath(String((isKp ? it.title : it.stem) || '').slice(0, 160))}</div>
      <div class="aio-fields">
        ${st.dims.link ? `<div class="aio-tags">${kpChips}<input class="aio-tagin" data-kpadd="${i}" list="aioKps" placeholder="＋知识点"></div>` : ''}
        ${st.dims.tags ? `<div class="aio-tags">${chips}<input class="aio-tagin" data-tagadd="${i}" placeholder="＋标签"></div>` : ''}
        ${st.dims.collection ? `<div class="aio-pathwrap"><input class="aio-path" data-path="${i}" value="${esc(row.collectionPath || '')}" placeholder="如 高等数学/极限" list="aioCols">${orgPathNote(targetCols, row.collectionPath)}</div>` : ''}
        ${st.dims.knowledge ? (isKp
          ? `<textarea class="aio-know" data-content="${i}" placeholder="完整讲解：定义 → 为什么 → 适用条件 → 怎么用 → 易错点">${esc(row.content || '')}</textarea>`
          : `<textarea class="aio-know" data-know="${i}" placeholder="考点 + 易错点">${esc(row.knowledge || '')}</textarea>`) : ''}
        ${st.dims.sink ? `<div class="aio-sink">
          <input class="aio-path" data-kptitle="${i}" value="${esc(row.kpTitle || '')}" placeholder="考点名（写入知识库）">
          <textarea class="aio-know" data-kpexplain="${i}" placeholder="完整讲解：定义 → 为什么 → 适用条件 → 怎么用 → 易错点">${esc(row.kpExplain || '')}</textarea>
        </div>` : ''}
      </div>
    </div>`;
  }).join('') + `<datalist id="aioCols">${
    flattenCollections(targetCols).map(c => `<option value="${esc(collectionPath(targetCols, c.id).map(x => x.name).join('/'))}"></option>`).join('')
  }</datalist><datalist id="aioKps">${
    stores.k.items.map(k => `<option value="${esc(k.title || '')}"></option>`).join('')
  }</datalist>`;

  box.querySelectorAll('[data-skip]').forEach(cb => { cb.onchange = () => { rows[+cb.dataset.skip].skip = cb.checked; }; });
  box.querySelectorAll('[data-chip-i]').forEach(el => {
    el.onclick = () => {
      const row = rows[+el.dataset.chipI];
      row.tags = (row.tags || []).filter(x => x !== el.dataset.chipT);
      renderAiOrgReview();
    };
  });
  box.querySelectorAll('[data-tagadd]').forEach(inp => {
    inp.onchange = () => {
      const row = rows[+inp.dataset.tagadd];
      const v = inp.value.trim();
      if (!v) return;
      row.tags = mergeSuggestTags(row.tags || [], [v], [], 99);
      renderAiOrgReview();
    };
  });
  box.querySelectorAll('[data-path]').forEach(inp => {
    inp.onchange = () => {
      rows[+inp.dataset.path].collectionPath = inp.value.trim();
      renderAiOrgReview();
    };
  });
  box.querySelectorAll('[data-kpchip-i]').forEach(el => {
    el.onclick = () => {
      const row = rows[+el.dataset.kpchipI];
      row.kpIds = (row.kpIds || []).filter(x => x !== el.dataset.kpchipId);
      renderAiOrgReview();
    };
  });
  box.querySelectorAll('[data-kpadd]').forEach(inp => {
    inp.onchange = () => {
      const row = rows[+inp.dataset.kpadd];
      const v = normText(inp.value);
      if (!v) return;
      const hit = stores.k.items.find(k => normText(k.title) === v);
      if (!hit) { inp.value = ''; return; }
      if (!(row.kpIds || []).includes(hit.id) && (row.kpIds || []).length < 3) row.kpIds = [...(row.kpIds || []), hit.id];
      renderAiOrgReview();
    };
  });
  box.querySelectorAll('[data-know]').forEach(ta => { ta.onchange = () => { rows[+ta.dataset.know].knowledge = ta.value; }; });
  box.querySelectorAll('[data-content]').forEach(ta => { ta.onchange = () => { rows[+ta.dataset.content].content = ta.value; }; });
  box.querySelectorAll('[data-kptitle]').forEach(inp => { inp.onchange = () => { rows[+inp.dataset.kptitle].kpTitle = inp.value.trim(); }; });
  box.querySelectorAll('[data-kpexplain]').forEach(ta => { ta.onchange = () => { rows[+ta.dataset.kpexplain].kpExplain = ta.value; }; });
  orgEl('aiOrgReviewMsg').textContent = `共 ${rows.length} 条建议（AI 未返回的 ${Math.max(0, st.items.length - rows.length)} 道已跳过）。`;
}

orgEl('aiOrgAll').onclick = () => { if (orgState) { orgState.rows.forEach(r => { r.skip = false; }); renderAiOrgReview(); } };
orgEl('aiOrgNone').onclick = () => { if (orgState) { orgState.rows.forEach(r => { r.skip = true; }); renderAiOrgReview(); } };

// 应用：快照 + 写回 + 可撤销
orgEl('aiOrgApply').onclick = async () => {
  const st = orgState;
  if (!st) return;
  const picked = st.rows.filter(r => !r.skip);
  if (!picked.length) { alert('没有选中任何一条建议。'); return; }
  const t = st.dims.target;
  st.undo = {
    t,
    items: stores[t].items.map(it => ({
      id: it.id, tags: it.tags.slice(), collectionId: it.collectionId,
      knowledge: it.knowledge, kpIds: (it.kpIds || []).slice(), content: it.content,
    })),
    kps: stores.k.items.slice(),
  };
  const r = applyOrganizePlan(stores[t].items, picked, { cols: colStores[t], vocab: allTags() });
  let items = r.items;
  let sink = null;
  let sinkBad = 0;
  if (st.dims.sink && t === 'q') {
    const qById = new Map(items.map(it => [it.id, it]));
    const sinkRows = picked
      .filter(x => String(x.kpTitle || '').trim() && String(x.kpExplain || '').trim())
      .map(x => ({
        id: x.id,
        kpTitle: x.kpTitle,
        kpExplain: x.kpExplain,
        tags: (x.tags && x.tags.length) ? x.tags : ((qById.get(x.id) || {}).tags || []),
      }));
    sinkBad = picked.length - sinkRows.length;
    if (sinkRows.length) {
      sink = applyKpSink(stores.k.items, sinkRows);
      stores.k.items = sink.kps;
      const linkByQ = new Map(sink.links.map(l => [l.qid, l.kpId]));
      items = items.map(it => {
        const kpId = linkByQ.get(it.id);
        if (!kpId) return it;
        const kpIds = [...new Set([...(it.kpIds || []), kpId])];
        return Object.assign({}, it, { kpIds, updatedAt: Date.now() });
      });
      await saveStore(stores.k.key, stores.k.items);
    }
  }
  stores[t].items = items;
  colStores[t] = r.cols;
  await saveCols(t);
  await saveStore(stores[t].key, stores[t].items);
  render();
  refreshTagPicker();
  orgEl('aiOrgUndo').style.display = '';
  orgEl('aiOrgMsg').textContent = `已应用 ${r.changed} 条改动。` +
    (sink ? `知识库：新建 ${sink.created} 条，补讲解 ${sink.filled} 条。` : '') +
    (sinkBad ? ` ${sinkBad} 条缺少考点名或讲解，未沉淀。` : '');
};

function undoAiOrg() {
  const st = orgState;
  if (!st || !st.undo) return;
  const u = st.undo;
  const t = u.t;
  const byId = new Map(u.items.map(x => [x.id, x]));
  stores[t].items = stores[t].items.map(it => {
    const old = byId.get(it.id);
    return old ? Object.assign({}, it, {
      tags: old.tags.slice(), collectionId: old.collectionId,
      knowledge: old.knowledge, kpIds: old.kpIds.slice(), content: old.content,
    }) : it;
  });
  if (u.kps) stores.k.items = u.kps;
  saveStore(stores[t].key, stores[t].items);
  if (u.kps) saveStore(stores.k.key, stores.k.items);
  render();
  refreshTagPicker();
  orgEl('aiOrgMsg').textContent = '已撤销。';
  st.undo = null;
  orgEl('aiOrgUndo').style.display = 'none';
}
orgEl('aiOrgUndo').onclick = () => undoAiOrg();

/* ===================== 整理现有体系：差异预览 → 应用 → 撤销 ===================== */
let taxState = null;   // { t, plan, lastMsg }

function taxTarget() { return orgEl('aiOrgTarget').value === 'k' ? 'k' : 'q'; }
function taxInput(kind, items) {
  return buildOrganizeInput(items, colStores[kind], { target: kind, maxItems: 30, stemMax: 80 });
}
function aiTaxPrompt(input) {
  return [
    '你是数学错题本/知识点库的分类体系整理助手。目标是「在现有体系上整理」，不是推倒重来。',
    '只能输出一个 JSON 对象，形如 {"ops":[...]}，不要输出解释文字。',
    '每个 op 只能是下面四种之一：',
    '{"op":"create","path":"高等数学/极限"} —— 仅当现有体系确实没有合适位置时才新建，最多两级；',
    '{"op":"rename","path":"高等数学/函数","name":"函数与极限"} —— 名字里不能有斜杠；',
    '{"op":"merge","from":"高等数学/极限","into":"高等数学/函数与极限"} —— 把来源合集并入目标，来源里的题目和子合集必须整体保留；',
    '{"op":"keep"} —— 保留不动（可省略）。',
    '硬性要求：',
    '1. 优先保留现有路径，只有在语义确实重复或过窄时才 rename / merge；',
    '2. merge 的 into 必须是已有路径，或同时用 create 建出来；绝不能把父级合并进它自己的子级；',
    '3. 不要删除任何合集，不要输出条目归属（条目分配是下一步）；',
    '4. 合并/改名的目的是减少同义重复，不要为了「整齐」大改用户已经熟悉的分类；',
    '5. 只输出 JSON。',
    '',
    '现有体系与条目样例：',
    JSON.stringify(input),
  ].join('\n');
}
function aiTaxAssignPrompt(paths, items) {
  return [
    '你是数学错题本的分类助手。下面是已经定稿的分类体系路径，和一批条目。',
    '请为每个条目选一个最合适的路径；实在没有合适的就给空字符串。',
    '只能输出 JSON 数组：[{"id":"条目id","path":"体系里的某条路径"}]',
    '硬性要求：path 必须原样照抄下面路径列表中的某一项，或空字符串；绝对不要新建路径；每一条都要输出。',
    '体系路径：' + JSON.stringify(paths),
    '条目：' + JSON.stringify(items),
  ].join('\n');
}

function showTaxStep() {
  ['aiOrgSetup', 'aiOrgTaxWrap'].forEach(id => { orgEl(id).style.display = id === 'aiOrgTaxWrap' ? '' : 'none'; });
  orgEl('aiOrgTaxDiff').innerHTML = '';
  orgEl('aiOrgTaxMsg').textContent = '';
  orgEl('aiOrgTaxPasteWrap').style.display = 'none';
  orgEl('aiOrgTaxApplyRow').style.display = 'none';
  orgEl('aiOrgTaxUndo').style.display = 'none';
  orgEl('aiOrgTaxMsg').textContent = '';
}
orgEl('aiOrgTax').onclick = () => {
  taxState = null;
  showTaxStep();
  if (!aiReady()) orgEl('aiOrgTaxMsg').textContent = '未配置 AI：可点「复制提示词（免 Key）」在任意 AI 里跑完再粘回来。';
};
orgEl('aiOrgTaxBack').onclick = () => { orgShowStep('aiOrgSetup'); };

// 差异预览：用纯函数在克隆上试跑一遍，不写库
function renderTaxDiff(st) {
  const box = orgEl('aiOrgTaxDiff');
  const dry = applyTaxonomyPlan(colStores[st.t], stores[st.t].items, {
    ops: st.plan.ops, assigns: st.plan.assigns, warnings: [],
  });
  st.dry = dry;
  const s = dry.stats;
  const lines = [];
  if (dry.details.length) {
    lines.push('<ul class="tax-diff">' + dry.details.map(d =>
      `<li><span class="tax-op tax-${d.type}">${d.type === 'create' ? '新建' : (d.type === 'rename' ? '改名' : '合并')}</span>${esc(d.text)}</li>`).join('') + '</ul>');
  } else {
    lines.push('<p class="hint">AI 认为现有体系已经够用，没有需要新建 / 改名 / 合并的项。</p>');
  }
  if (dry.warnings.length) {
    lines.push('<p class="hint">需注意：' + esc(dry.warnings.slice(0, 8).join('；')) + '</p>');
  }
  box.innerHTML = lines.join('');
  const preserved = dry.items.length;
  orgEl('aiOrgTaxCount').textContent =
    `将新建 ${s.created} · 改名 ${s.renamed} · 合并 ${s.merged} · 改挂 ${s.moved} 条 · 条目 ${stores[st.t].items.length} → ${preserved}（不变）`;
  orgEl('aiOrgTaxApplyRow').style.display = '';
  orgEl('aiOrgTaxMsg').textContent = '';
}

function useTaxRaw(rawText) {
  const t = taxTarget();
  const raw = parseAiJson(rawText);
  if (!raw) { orgEl('aiOrgTaxMsg').textContent = '没有解析出 JSON，请检查 AI 输出。'; return; }
  const plan = normalizeTaxonomyPlan(raw, { cols: colStores[t] });
  if (!plan.ops.length && !plan.assigns.length) {
    orgEl('aiOrgTaxMsg').textContent = '这份方案没有可应用的整理项。' + (plan.warnings.length ? ' ' + plan.warnings.join('；') : '');
    orgEl('aiOrgTaxApplyRow').style.display = 'none';
    orgEl('aiOrgTaxDiff').innerHTML = '';
    return;
  }
  taxState = { t, plan, scope: orgPickItems(), lastMsg: '' };
  renderTaxDiff(taxState);
  if (plan.warnings.length) orgEl('aiOrgTaxMsg').textContent = plan.warnings.slice(0, 5).join('；');
}

orgEl('aiOrgTaxRun').onclick = async () => {
  if (!aiReady()) {
    orgEl('aiOrgTaxMsg').textContent = '还没有配置 AI，请改用「复制提示词（免 Key）」。';
    return;
  }
  const t = taxTarget();
  const items = orgPickItems();
  if (!items.length) { orgEl('aiOrgTaxMsg').textContent = '这个范围里没有条目。'; return; }
  orgEl('aiOrgTaxRun').disabled = true;
  showAiBusy('AI 正在整理现有体系，请稍候…');
  try {
    const input = taxInput(t, items);
    const text = await aiCall({ system: aiTaxPrompt(input), ask: '请只输出 JSON 对象。' });
    hideAiBusy();
    if (!text) throw new Error('模型没有返回任何内容。');
    useTaxRaw(text);
  } catch (e) {
    hideAiBusy();
    orgEl('aiOrgTaxMsg').textContent = (e && e.name === 'AbortError') ? '已取消。' : '失败：' + ((e && e.message) || e);
  } finally { orgEl('aiOrgTaxRun').disabled = false; }
};

orgEl('aiOrgTaxCopy').onclick = async () => {
  const t = taxTarget();
  const items = orgPickItems();
  if (!items.length) { orgEl('aiOrgTaxMsg').textContent = '这个范围里没有条目。'; return; }
  const text = aiTaxPrompt(taxInput(t, items)) + '\n\n把上面的 JSON 整段粘回本窗口的输入框。';
  const ok = await copyText(text);
  orgEl('aiOrgTaxPasteWrap').style.display = '';
  orgEl('aiOrgTaxPasteMsg').textContent = ok ? '提示词已复制，去任意 AI 跑完再粘回来。' : '复制失败，请手动从提示词框复制。';
};
orgEl('aiOrgTaxParse').onclick = () => {
  const v = orgEl('aiOrgTaxPaste').value.trim();
  if (!v) { orgEl('aiOrgTaxPasteMsg').textContent = '先粘贴 AI 输出。'; return; }
  useTaxRaw(v);
};

// 应用：先快照 → 写结构 → （在线时）分批分配 → 可撤销
orgEl('aiOrgTaxApply').onclick = async () => {
  const st = taxState;
  if (!st) return;
  const t = st.t;
  const before = stores[t].items.length;
  if (!confirm(`将应用这套体系：新建 ${st.dry.stats.created}、改名 ${st.dry.stats.renamed}、合并 ${st.dry.stats.merged}、改挂 ${st.dry.stats.moved} 条。\n\n不会删除任何题目（${before} 条全部保留），并会先自动备份。继续？`)) return;

  orgEl('aiOrgTaxApply').disabled = true;
  showAiBusy('正在应用整理方案…');
  try {
    const snap = await saveAutoSnapshot('beforeOrganize');
    st.undo = { t, items: stores[t].items, cols: colStores[t] };

    // 第一步：只写结构（外加粘贴方案里可能带的分配）
    const r1 = applyTaxonomyPlan(colStores[t], stores[t].items, {
      ops: st.plan.ops, assigns: st.plan.assigns, warnings: [],
    });
    stores[t].items = r1.items;
    colStores[t] = r1.cols;
    await saveCols(t);
    await saveStore(stores[t].key, stores[t].items);

    let moved = r1.stats.moved;
    let assignNote = '';
    const needAssign = aiReady() && !st.plan.assigns.length;
    if (needAssign && r1.cols.length) {
      // 第二步：以定稿体系为白名单，分批分配范围内的条目
      const paths = flattenCollections(r1.cols).map(c => collectionPath(r1.cols, c.id).map(x => x.name).join('/'));
      const scope = (st.scope || orgPickItems()).filter(it => it && it.id);
      const batch = 40;
      for (let i = 0; i < scope.length; i += batch) {
        showAiBusy(`正在按新体系分配 ${Math.min(i + batch, scope.length)}/${scope.length}…`);
        const chunk = scope.slice(i, i + batch).map(it => ({
          id: it.id,
          s: String((t === 'k' ? it.title : it.stem) || '').replace(/\s+/g, ' ').slice(0, 90),
          t: Array.isArray(it.tags) ? it.tags.slice(0, 6) : [],
          c: it.collectionId ? collectionPath(r1.cols, it.collectionId).map(x => x.name).join('/') : '',
        }));
        const txt = await aiCall({ system: aiTaxAssignPrompt(paths, chunk), ask: '请只输出 JSON 数组。' });
        const raw = parseAiJson(txt);
        const plan = normalizeTaxonomyPlan(Array.isArray(raw) ? raw : (raw && raw.items) || [], { cols: r1.cols });
        if (!plan.assigns.length) continue;
        const r2 = applyTaxonomyPlan(colStores[t], stores[t].items, {
          ops: [], assigns: plan.assigns, warnings: [],
        }, { allowedPaths: paths });
        stores[t].items = r2.items;
        colStores[t] = r2.cols;
        moved += r2.stats.changed;
        await saveStore(stores[t].key, stores[t].items);
      }
      assignNote = `，并按新体系分配 ${scope.length} 条范围内的条目`;
    }

    hideAiBusy();
    render();
    refreshTagPicker();
    orgEl('aiOrgTaxUndo').style.display = '';
    orgEl('aiOrgTaxApplyRow').style.display = '';
    orgEl('aiOrgTaxMsg').textContent =
      `已应用：新建 ${r1.stats.created}、改名 ${r1.stats.renamed}、合并 ${r1.stats.merged}，改挂 ${moved} 条${assignNote}；条目总数 ${before} → ${stores[t].items.length}（不变）。` +
      (snap ? ' 已生成自动备份。' : '') +
      (r1.warnings.length ? ` 注意：${r1.warnings.slice(0, 4).join('；')}` : '');
  } catch (e) {
    hideAiBusy();
    orgEl('aiOrgTaxMsg').textContent = (e && e.name === 'AbortError') ? '已取消。'
      : '已应用结构，但分配步骤失败：' + ((e && e.message) || e) + '（可撤销后重试）';
  } finally { orgEl('aiOrgTaxApply').disabled = false; }
};

orgEl('aiOrgTaxUndo').onclick = async () => {
  const st = taxState;
  if (!st || !st.undo) return;
  const u = st.undo;
  stores[u.t].items = u.items;
  colStores[u.t] = u.cols;
  await saveCols(u.t);
  await saveStore(stores[u.t].key, stores[u.t].items);
  render();
  refreshTagPicker();
  st.undo = null;
  orgEl('aiOrgTaxUndo').style.display = 'none';
  orgEl('aiOrgTaxMsg').textContent = '已撤销，题目与合集都回到整理前。';
};

/* ===================== AI 整理知识点（考点体系 + 挂载） ===================== */
const kpEl = id => document.getElementById(id);
const kpModal = kpEl('aiKpModal');
let kpState = null;   // { items, mode, taxonomy, entries, keyMap, rows, explains, undo }

/* ---------- 大题量参数 ----------
   挂载步的输入与输出都随题量线性增长，必须分批：
   一批 25 道的输入约 4k tokens、输出约 1.3k tokens，离 4096 上限有富余；
   一批失败只影响该批（对应行留空，可在审阅里手动补）。 */
const KP_LINK_BATCH = 25;
// 讲解一次最多写 10 个考点，避免大段讲解把输出顶到上限
const KP_EXPLAIN_BATCH = 10;
/* 体系步是一次性请求（分批会产出多套互不相干的体系），所以给发送的题数设上限：
   80 道 × 题干 300 字 ≈ 2.7 万字 ≈ 2 万 tokens，在安全区内。
   超过就均匀抽样，见 kpTaxSample；挂载步不受这个上限约束。 */
const KP_TAX_MAX = 80;

function kpScopeItems() {
  const scope = kpEl('aiKpScope').value;
  if (scope === 'filtered') return currentFiltered();
  if (scope === 'unlinked') return stores.q.items.filter(it => !(it.kpIds || []).length);
  return stores.q.items.slice();
}
const kpMode = () => kpEl('aiKpMode').value === 'overwrite' ? 'overwrite' : 'append';

function kpShowStep(name) {
  ['aiKpSetup', 'aiKpPasteWrap', 'aiKpTaxWrap', 'aiKpLinkWrap'].forEach(id => {
    kpEl(id).style.display = (id === name) ? '' : 'none';
  });
}

function openAiKp() {
  if (active !== 'q') { alert('AI 整理知识点需要从错题视图发起（结果写入知识点库）。'); return; }
  if (!stores.q.items.length) { alert('错题库还是空的，先添加几道错题吧。'); return; }
  kpState = { items: [], mode: kpMode(), taxonomy: [], entries: [], keyMap: new Map(), rows: [], explains: [], undo: null };
  kpShowStep('aiKpSetup');
  kpEl('aiKpMsg').textContent = '';
  kpShowRaw('');
  const unlinked = stores.q.items.filter(it => !(it.kpIds || []).length).length;
  const linked = stores.q.items.length - unlinked;
  // 增量优先：只要挂过一部分，默认就只处理未挂的题，避免无意重跑全库
  kpEl('aiKpScope').value = linked ? 'unlinked' : 'all';
  let note = stores.k.items.length
    ? `知识点库已有 ${stores.k.items.length} 个条目，AI 会优先复用同名考点。共 ${stores.q.items.length} 道错题，已挂 ${linked} 道、未挂 ${unlinked} 道。`
    : '知识点库还是空的，AI 会新建整套考点。';
  if (linked && !unlinked) note += '全部错题都已挂过知识点；如需重跑全库，请把范围改成「全部错题」。';
  kpEl('aiKpNote').textContent = note;
  kpModal.classList.add('open');
}
kpEl('aiKpBtn').onclick = () => openAiKp();
kpEl('aiKpCancel').onclick = () => kpModal.classList.remove('open');
kpEl('aiKpClose').onclick = () => kpModal.classList.remove('open');
kpModal.onclick = e => { if (e.target === kpModal) kpModal.classList.remove('open'); };

/* ---------- 把 AI / 粘贴得到的体系 JSON 整理成待审阅的行（纯逻辑见 lib.js 的 normalizeKpTaxonomy） ---------- */
// 解析后仍认不出体系时，把原始返回贴到设置屏，方便照抄给 AI 复跑 / 排查
function kpShowRaw(text) {
  const pre = kpEl('aiKpRaw');
  if (!pre) return;
  const s = String(text == null ? '' : text);
  pre.textContent = s.slice(0, 2000) + (s.length > 2000 ? '\n…（已截断）' : '');
  pre.style.display = s ? '' : 'none';
}

/* ---------- 步骤 2 渲染：三层体系审阅 ---------- */
function renderKpTax() {
  // 用「合集/条目」两级结构渲染：先按 subject/chapter 分组，再列考点
  const subs = [];
  kpState.taxonomy.forEach((ch, ci) => {
    if (!subs.includes(ch.subject)) subs.push(ch.subject);
  });
  // 「复用」判定：AI 给的 kpId 真实存在，或「归一化考点名 + 同章节合集」命中已有条目
  const clean = s => String(s == null ? '' : s).replace(/\//g, '·').trim();
  const kpIds = new Set(stores.k.items.map(k => k.id));
  const reuseSet = new Set();
  for (const k of stores.k.items) {
    if (k.collectionId && k.title) reuseSet.add(normText(k.title) + '\u0001' + k.collectionId);
  }
  let workCols = colStores.k.slice();
  let html = '';
  for (const sub of subs) {
    const ids = kpState.taxonomy.map((ch, ci) => ch.subject === sub ? ci : -1).filter(i => i >= 0);
    html += `<div class="kp-tax-lv1" data-kp-sub="${esc(sub)}"><input type="checkbox" data-kp-keep="sub:${esc(sub)}" checked><span class="kp-tax-name">${esc(sub)}</span><span class="kp-tax-badge">学科</span></div>`;
    for (const ci of ids) {
      const ch = kpState.taxonomy[ci];
      // 用当前合集树推算该章节的合集 id（纯函数，不改动 colStores.k），用于判断同名考点是否可复用
      const r = resolveCollectionPath(workCols, clean(sub) + '/' + clean(ch.chapter), Date.now());
      workCols = r.cols;
      const colId = r.id;
      html += `<div class="kp-tax-lv2" data-kp-ch="${ci}"><input type="checkbox" data-kp-keep="ch:${ci}" checked><input class="kp-tax-name" data-kp-name="ch:${ci}" value="${esc(ch.chapter)}"><span class="kp-tax-badge">章节</span><button class="kp-tax-del" data-kp-del="ch:${ci}" title="不建这个章节">✕</button></div>`;
      ch.topics.forEach((t, ti) => {
        const exists = (t.kpId && kpIds.has(t.kpId)) || reuseSet.has(normText(t.title) + '\u0001' + colId);
        html += `<div class="kp-tax-lv3" data-kp-tp="${ci}:${ti}"><input type="checkbox" data-kp-keep="tp:${ci}:${ti}" checked><input class="kp-tax-name" data-kp-name="tp:${ci}:${ti}" value="${esc(t.title)}"><span class="kp-tax-badge${exists ? '' : ' new'}">${exists ? '复用' : '新建'}</span><button class="kp-tax-del" data-kp-del="tp:${ci}:${ti}" title="不建这个考点">✕</button></div>`;
      });
    }
  }
  kpEl('aiKpTax').innerHTML = html || '<div class="col-empty">AI 没有给出可用的考点体系，请返回重试或改用手动输入。</div>';
  kpState.keep = {};
  kpEl('aiKpTax').querySelectorAll('[data-kp-keep]').forEach(cb => {
    kpState.keep[cb.dataset.kpKeep] = cb.checked;
    cb.onchange = () => { kpState.keep[cb.dataset.kpKeep] = cb.checked; };
  });
  kpEl('aiKpTax').querySelectorAll('[data-kp-name]').forEach(inp => {
    inp.onchange = () => {
      const [kind, a, b] = inp.dataset.kpName.split(':');
      const v = inp.value.trim();
      if (!v) { inp.value = kind === 'ch' ? kpState.taxonomy[a].chapter : kpState.taxonomy[a].topics[b].title; return; }
      if (kind === 'ch') kpState.taxonomy[a].chapter = v;
      else kpState.taxonomy[a].topics[b].title = v;
    };
  });
  kpEl('aiKpTax').querySelectorAll('[data-kp-del]').forEach(btn => {
    btn.onclick = () => {
      const [kind, a, b] = btn.dataset.kpDel.split(':');
      if (kind === 'ch') kpState.taxonomy[a].topics = [];
      else kpState.taxonomy[a].topics[b].title = '';
      renderKpTax();
    };
  });
  kpEl('aiKpTaxMsg').textContent = `学科 ${new Set(kpState.taxonomy.map(t => t.subject)).size} 个 · 章节 ${kpState.taxonomy.length} 个 · 考点 ${kpState.taxonomy.reduce((n, t) => n + t.topics.length, 0)} 个`;
}

/* ---------- 收集审阅结果：勾选/改名/删除后真正要建的体系 ---------- */
function kpCollectTaxonomy() {
  const keep = kpState.keep || {};
  const out = [];
  kpState.taxonomy.forEach((ch, ci) => {
    if (!keep['ch:' + ci]) return;
    if (!keep['sub:' + ch.subject]) return;
    const topics = [];
    ch.topics.forEach((t, ti) => {
      if (!keep['tp:' + ci + ':' + ti]) return;
      if (!t.title.trim()) return;
      topics.push({ title: t.title.trim(), kpId: t.kpId });
    });
    if (topics.length) out.push({ subject: ch.subject, chapter: ch.chapter, topics });
  });
  return out;
}

/* ---------- 体系这一步是一次性请求，范围太大必然超上下文 ----------
   体系只需要覆盖「有哪些考点」，不需要逐题都在场，所以超限时均匀抽样；
   抽样结果仍然要人工审阅，剩下没进抽样的题在挂载步归入已有考点。 */
function kpTaxSample(items) {
  return sampleEvenly(items, KP_TAX_MAX);
}
function kpTaxSampleNote(items) {
  const used = kpTaxSample(items);
  if (used.length === items.length) return '';
  return `范围 ${items.length} 道，体系按其中 ${used.length} 道均匀抽样生成（不会逐题发送）；`
    + '其余题在挂载步归入已有考点。若发现漏了章节，可缩小范围后再跑一次补充。';
}

/* ---------- 开始：调 AI 或粘贴 ---------- */
kpEl('aiKpRun').onclick = async () => {
  const items = kpScopeItems();
  if (!items.length) { kpEl('aiKpMsg').textContent = '这个范围里没有错题。'; return; }
  kpState.items = items;
  kpState.mode = kpMode();
  if (!aiReady()) {
    kpEl('aiKpMsg').textContent = '';
    alert('还没有配置 AI。\n请在「设置 → AI 识题」里填好 Base URL、模型名与 API Key；或改用「复制提示词（免 Key）」。');
    return;
  }
  kpEl('aiKpRun').disabled = true;
  kpEl('aiKpMsg').textContent = kpTaxSampleNote(items);
  showAiBusy('AI 正在提考点体系，请稍候…');
  try {
    const text = await aiCall({
      system: aiKpTaxonomyPrompt(),
      ask: ['下面是错题（JSON）：', aiKpUserText(kpTaxSample(items)), '', '下面是知识点库里已有的考点清单：', aiKpExistingText()].join('\n'),
    });
    const raw = parseAiJson(text);
    hideAiBusy();
    kpState.taxonomy = normalizeKpTaxonomy(raw);
    if (!kpState.taxonomy.length) {
      kpShowRaw(text);
      kpEl('aiKpMsg').textContent = raw == null
        ? 'AI 返回的内容不是合法 JSON（常见于输出被 max_tokens 截断）。原始返回已贴在下方，可重试或改用「复制提示词（免 Key）」。'
        : 'AI 返回的 JSON 认不出体系结构（需要 subject / chapter / topics）。原始返回已贴在下方，可重试或改用「复制提示词（免 Key）」。';
      return;
    }
    kpShowRaw('');
    renderKpTax();
    kpShowStep('aiKpTaxWrap');
  } catch (e) {
    hideAiBusy();
    kpEl('aiKpMsg').textContent = (e && e.name === 'AbortError') ? '已取消。' : '整理失败：' + ((e && e.message) || e);
  } finally { kpEl('aiKpRun').disabled = false; }
};

/* ---------- 免 Key：复制提示词 ---------- */
kpEl('aiKpCopy').onclick = async () => {
  const items = kpScopeItems();
  if (!items.length) { kpEl('aiKpMsg').textContent = '这个范围里没有错题。'; return; }
  kpState.items = items;
  kpState.mode = kpMode();
  kpEl('aiKpMsg').textContent = kpTaxSampleNote(items);
  const text = aiKpCopyText('taxonomy', kpTaxSample(items), []);
  kpState.pasteStep = 'taxonomy';
  kpEl('aiKpPaste').value = '';
  kpEl('aiKpPasteHint').textContent = '把 AI 输出的 JSON 数组粘到下面（Step1 的体系 JSON）。';
  try { await navigator.clipboard.writeText(text); kpEl('aiKpMsg').textContent = '提示词已复制，去任意 AI 跑一遍再粘回来。' + kpTaxSampleNote(items); }
  catch (e) { kpEl('aiKpPaste').value = text; kpEl('aiKpMsg').textContent = '复制失败，提示词已填在下面的框里，请手动复制。' + kpTaxSampleNote(items); }
  kpShowStep('aiKpPasteWrap');
};

kpEl('aiKpPasteBack').onclick = () => kpShowStep(kpState.pasteStep === 'taxonomy' ? 'aiKpSetup' : 'aiKpLinkWrap');
kpEl('aiKpPasteGo').onclick = () => {
  const text = kpEl('aiKpPaste').value;
  let raw;
  try { raw = parseAiJson(text); } catch (e) { alert('解析失败：' + ((e && e.message) || e)); return; }
  if (kpState.pasteStep === 'link') {
    // 挂载 JSON：映射成逐题行，未知 qid 自然被丢弃
    const list = (Array.isArray(raw) ? raw : []).map(r => ({
      qid: r && typeof r.qid === 'string' ? r.qid : '',
      kpKeys: r && Array.isArray(r.kpKeys) ? r.kpKeys.filter(k => typeof k === 'string' && k) : [],
      knowledge: r && typeof r.knowledge === 'string' ? r.knowledge : '',
      skip: false,
    })).filter(r => r.qid);
    kpState.rows = kpDefaultRows(kpState.items, list);
    kpState.explains = kpState.explains || [];
    kpShowStep('aiKpLinkWrap');
    renderKpLink();
    kpEl('aiKpLinkMsg2').textContent = `已解析 ${list.length} 条挂载建议。`;
    return;
  }
  if (kpState.pasteStep === 'explain') {
    // 讲解 JSON 直接进入挂载审阅的讲解区
    const list = (Array.isArray(raw) ? raw : []).map(e => ({
      kpKey: e && typeof e.kpKey === 'string' ? e.kpKey : null,
      content: e && typeof e.content === 'string' ? e.content.trim() : '',
    })).filter(e => e.kpKey && e.content);
    kpState.explains = list;
    kpShowStep('aiKpLinkWrap');
    renderKpLink();
    kpEl('aiKpLinkMsg2').textContent = `已解析 ${list.length} 条讲解。`;
    return;
  }
  kpState.taxonomy = normalizeKpTaxonomy(raw);
  if (!kpState.taxonomy.length) { alert('没解析出可用的考点体系（需要 subject / chapter / topics 结构）。'); return; }
  kpShowRaw('');
  renderKpTax();
  kpShowStep('aiKpTaxWrap');
};

/* ---------- 体系审阅：应用体系（建合集 + 条目），进入挂载 ---------- */
kpEl('aiKpTaxBack').onclick = () => kpShowStep('aiKpSetup');
kpEl('aiKpTaxApply').onclick = async () => {
  const taxonomy = kpCollectTaxonomy();
  if (!taxonomy.length) { alert('没有勾选任何要建的考点。'); return; }
  const r = planKpTaxonomy(taxonomy, { cols: colStores.k, kps: stores.k.items });
  kpState.taxonomy = taxonomy;
  kpState.entries = r.entries;
  kpState.keyMap = new Map(r.entries.map(e => [e.key, e.kpId]));
  kpState.undo = { q: stores.q.items.slice(), k: stores.k.items.slice(), cols: colStores.k.slice() };
  colStores.k = r.cols;
  stores.k.items = r.kps;
  await saveCols('k');
  await saveStore(stores.k.key, stores.k.items);
  render();
  // 进入挂载：有 Key 调 AI，没 Key 走手动 / 复制粘贴
  if (!aiReady()) {
    kpState.rows = kpDefaultRows(kpState.items, []);
    kpEl('aiKpLinkMsg').textContent = `已建 ${r.entries.filter(e => e.isNew).length} 个新考点、复用 ${r.entries.filter(e => !e.isNew).length} 个。未配置 AI：可逐题用「＋考点」手动挂载，或用「复制挂载提示词 / 粘贴 AI 结果」。`;
    renderKpLink();
    kpShowStep('aiKpLinkWrap');
    return;
  }
  kpEl('aiKpTaxApply').disabled = true;
  showAiBusy('AI 正在把错题挂到考点上，请稍候…');
  try {
    const res = await aiKpPlanRun(kpState.items, r.entries, kpState.mode, (done, total, kind) => {
      kpEl('aiBusyText').textContent = kind === 'explain'
        ? `AI 正在补写考点讲解（${done}/${total}）…`
        : `AI 正在挂载错题（${done}/${total} 道）…`;
    });
    hideAiBusy();
    kpState.rows = kpDefaultRows(kpState.items, res.rows);
    kpState.explains = res.explains;
    renderKpLink();
    kpEl('aiKpLinkMsg2').textContent = res.errors.join('；');
    kpEl('aiKpLinkMsg').textContent = `考点 ${r.entries.length} 个（新建 ${r.entries.filter(e => e.isNew).length}）· 错题 ${kpState.items.length} 道。`;
    kpShowStep('aiKpLinkWrap');
  } catch (e) {
    hideAiBusy();
    kpEl('aiKpTaxMsg').textContent = (e && e.name === 'AbortError') ? '已取消。' : '挂载失败：' + ((e && e.message) || e);
    kpEl('aiKpLinkMsg').textContent = '体系已建好，可在挂载环节重试或手动填。';
    renderKpLink();
    kpShowStep('aiKpLinkWrap');
  } finally { kpEl('aiKpTaxApply').disabled = false; }
};

/* ---------- 默认挂载行：每道错题一行，AI 没给建议的补空行 ---------- */
function kpDefaultRows(items, aiRows) {
  const byId = new Map();
  for (const r of (Array.isArray(aiRows) ? aiRows : [])) {
    if (r && typeof r.qid === 'string') byId.set(r.qid, r);
  }
  const out = [];
  const seen = new Set();
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || seen.has(it.id)) continue;
    seen.add(it.id);
    const r = byId.get(it.id);
    const kpKeys = (r && Array.isArray(r.kpKeys)) ? r.kpKeys.filter(k => typeof k === 'string' && k) : [];
    out.push({ qid: it.id, kpKeys, knowledge: (r && typeof r.knowledge === 'string') ? r.knowledge : '', skip: false });
  }
  return out;
}

/* ---------- 免 Key：切到粘贴屏 ---------- */
function kpOpenPaste(step, hint, presetText) {
  kpState.pasteStep = step;
  kpEl('aiKpPaste').value = presetText || '';
  kpEl('aiKpPasteHint').textContent = hint;
  kpShowStep('aiKpPasteWrap');
}

/* ---------- 步骤 3 渲染：逐题挂载 + 待补讲解 ---------- */
function renderKpLink() {
  const entries = kpState.entries || [];
  const byQid = new Map(kpState.items.map(it => [it.id, it]));
  const rows = kpState.rows || [];
  kpState.rows = rows;
  kpEl('aiKpLink').innerHTML = rows.length ? rows.map((row, i) => {
    const it = byQid.get(row.qid) || {};
    const chips = row.kpKeys.map(k => {
      const e = entries.find(x => x.key === k);
      return `<span class="aio-chip" data-kp-chip-i="${i}" data-kp-chip-k="${esc(k)}">${esc(e ? e.title : k)}<b>×</b></span>`;
    }).join('');
    return `<div class="aio-row">
      <label class="aio-skip"><input type="checkbox" data-kp-skip="${i}"${row.skip ? ' checked' : ''}></label>
      <div class="aio-stem">${renderMath(String(it.stem || '').slice(0, 160))}</div>
      <div class="aio-fields">
        <div class="aio-tags">${chips}
          <select data-kp-add="${i}"><option value="">＋考点</option>${
            entries.map(e => `<option value="${esc(e.key)}">${esc(e.path + ' / ' + e.title)}</option>`).join('')
          }</select>
        </div>
        <textarea class="aio-know" data-kp-know="${i}" placeholder="考点 + 易错点（可留空）">${esc(row.knowledge || '')}</textarea>
        <p class="setnote">现有挂载：${(it.kpIds || []).length} 个</p>
      </div>
    </div>`;
  }).join('') : '<div class="col-empty">AI 没有给出挂载建议，可返回重试；或直接点「应用并保存」只建体系。</div>';

  kpEl('aiKpLink').querySelectorAll('[data-kp-skip]').forEach(cb => {
    cb.onchange = () => { rows[+cb.dataset.kpSkip].skip = cb.checked; };
  });
  kpEl('aiKpLink').querySelectorAll('[data-kp-chip-i]').forEach(el => {
    el.onclick = () => {
      const row = rows[+el.dataset.kpChipI];
      row.kpKeys = row.kpKeys.filter(k => k !== el.dataset.kpChipK);
      renderKpLink();
    };
  });
  kpEl('aiKpLink').querySelectorAll('[data-kp-add]').forEach(sel => {
    sel.onchange = () => {
      const row = rows[+sel.dataset.kpAdd];
      const k = sel.value;
      if (!k) return;
      if (!row.kpKeys.includes(k)) row.kpKeys.push(k);
      renderKpLink();
    };
  });
  kpEl('aiKpLink').querySelectorAll('[data-kp-know]').forEach(ta => {
    ta.onchange = () => { rows[+ta.dataset.kpKnow].knowledge = ta.value; };
  });

  // 待补讲解：只列本次被挂到、且还没有讲解的考点
  const usedKeys = new Set();
  for (const row of rows) if (!row.skip) for (const k of row.kpKeys) usedKeys.add(k);
  const need = entries.filter(e => usedKeys.has(e.key));
  const ex = kpState.explains || [];
  kpEl('aiKpExplain').innerHTML = need.length ? need.map((e, i) => {
    const cur = ex.find(x => x.kpKey === e.key);
    return `<div class="aio-row">
      <div class="aio-stem">${esc(e.path + ' / ' + e.title)}<span class="kp-tax-badge${e.isNew ? ' new' : ''}">${e.isNew ? '新建' : '复用'}</span></div>
      <div class="aio-fields">
        <textarea class="aio-know kp-exp-ta" data-kp-exp="${esc(e.key)}" placeholder="讲解（定义 + 为什么成立 + 怎么用 + 易错点）">${esc(cur ? cur.content : '')}</textarea>
      </div>
    </div>`;
  }).join('') : '<div class="col-empty">本次没有需要补讲解的考点。</div>';
  kpEl('aiKpExplain').querySelectorAll('[data-kp-exp]').forEach(ta => {
    ta.onchange = () => {
      const key = ta.dataset.kpExp;
      kpState.explains = (kpState.explains || []).filter(x => x.kpKey !== key);
      if (ta.value.trim()) kpState.explains.push({ kpKey: key, content: ta.value });
    };
  });
}

kpEl('aiKpAll').onclick = () => { (kpState.rows || []).forEach(r => { r.skip = false; }); renderKpLink(); };
kpEl('aiKpNone').onclick = () => { (kpState.rows || []).forEach(r => { r.skip = true; }); renderKpLink(); };

/* ---------- 免 Key：挂载 / 讲解 的复制与粘贴 ---------- */
kpEl('aiKpLinkCopy').onclick = async () => {
  const text = aiKpCopyText('link', kpState.items, kpState.entries);
  let pre = '';
  try { await navigator.clipboard.writeText(text); kpEl('aiKpLinkMsg2').textContent = '挂载提示词已复制，去任意 AI 跑一遍再粘回来。'; }
  catch (e) { pre = text; kpEl('aiKpLinkMsg2').textContent = '复制失败，提示词已填在下面的框里，请手动复制。'; }
  // 免 Key 路径一次贴不了太多题：AI 输出会被截断，粘回来只能认出前面一部分
  if (kpState.items.length > KP_LINK_BATCH) {
    kpEl('aiKpLinkMsg2').textContent += ` 注意：这次有 ${kpState.items.length} 道题，AI 输出可能被截断；`
      + '粘回来的部分照样能应用，剩余题可先用「仅未挂知识点」再跑一轮补上。';
  }
  kpOpenPaste('link', '把 AI 输出的挂载 JSON 数组粘到下面。', pre);
};
kpEl('aiKpLinkPaste').onclick = () => kpOpenPaste('link', '把 AI 输出的挂载 JSON 数组粘到下面。');
kpEl('aiKpExpCopy').onclick = async () => {
  const used = new Set();
  for (const row of (kpState.rows || [])) if (!row.skip) for (const k of row.kpKeys) used.add(k);
  const need = (kpState.entries || []).filter(e => used.has(e.key));
  if (!need.length) { kpEl('aiKpLinkMsg2').textContent = '还没有挂到任何考点，先挂载再复制讲解提示词。'; return; }
  // 讲解一次给 10 个：一次贴太多容易被截断，剩下的应用后再点一次本按钮
  const batch = need.slice(0, KP_EXPLAIN_BATCH);
  const text = aiKpCopyText('explain', kpState.items, batch);
  let pre = '';
  const more = need.length > batch.length ? `本次含 ${batch.length} 个考点，应用后再点一次本按钮继续剩下的 ${need.length - batch.length} 个。` : '';
  try { await navigator.clipboard.writeText(text); kpEl('aiKpLinkMsg2').textContent = '讲解提示词已复制。' + more; }
  catch (e) { pre = text; kpEl('aiKpLinkMsg2').textContent = '复制失败，提示词已填在下面的框里，请手动复制。' + more; }
  kpOpenPaste('explain', '把 AI 输出的讲解 JSON 数组粘到下面。', pre);
};
kpEl('aiKpExpPaste').onclick = () => kpOpenPaste('explain', '把 AI 输出的讲解 JSON 数组粘到下面。');

/* ---------- 应用并保存 + 撤销 ---------- */
kpEl('aiKpApply').onclick = async () => {
  const st = kpState;
  if (!st) return;
  const rows = (st.rows || []).filter(r => !r.skip && r.kpKeys.length);
  if (!rows.length && !(st.explains || []).length) { alert('没有选中任何可应用的挂载或讲解。'); return; }
  const r1 = applyKpLinks(stores.q.items, rows, { keyMap: st.keyMap, mode: st.mode });
  const r2 = applyKpExplain(stores.k.items, st.explains || [], { keyMap: st.keyMap, mode: st.mode });
  stores.q.items = r1.items;
  stores.k.items = r2.kps;
  await saveStore(stores.q.key, stores.q.items);
  await saveStore(stores.k.key, stores.k.items);
  render();
  refreshTagPicker();
  kpEl('aiKpUndo').style.display = '';
  kpEl('aiKpLinkMsg2').textContent = `已应用：错题 ${r1.changed} 道、考点讲解 ${r2.changed} 条。`;
};

function undoAiKp() {
  const st = kpState;
  if (!st || !st.undo) return;
  stores.q.items = st.undo.q;
  stores.k.items = st.undo.k;
  colStores.k = st.undo.cols;
  saveStore(stores.q.key, stores.q.items);
  saveStore(stores.k.key, stores.k.items);
  saveCols('k');
  render();
  refreshTagPicker();
  kpEl('aiKpUndo').style.display = 'none';
  kpEl('aiKpLinkMsg2').textContent = '已撤销。';
  st.undo = null;
}
kpEl('aiKpUndo').onclick = () => undoAiKp();


// 分类树建议 → 可编辑 → 一键建合集
orgEl('aiOrgTree').onclick = async () => {
  if (!aiReady()) {
    orgEl('aiOrgTreeText').value = '';
    orgShowStep('aiOrgTreeWrap');
    orgEl('aiOrgMsg').textContent = '未配置 AI：可以在下面手动写「一级/二级」路径。';
    return;
  }
  showAiBusy('AI 正在建议分类体系…');
  try {
    const treeTarget = orgEl('aiOrgTarget').value;
    const text = await aiCall({ system: aiTreePrompt(), ask: aiOrgUserText(orgPickItems().slice(0, AI_ORG_BATCH), treeTarget) });
    const o = parseAiJson(text);
    const paths = (o && Array.isArray(o.paths)) ? o.paths.filter(p => typeof p === 'string' && p.trim()) : [];
    hideAiBusy();
    orgEl('aiOrgTreeText').value = paths.join('\n');
    orgEl('aiOrgMsg').textContent = paths.length ? '' : 'AI 没有给出可用路径，请在下面手动写。';
    orgShowStep('aiOrgTreeWrap');
  } catch (e) {
    hideAiBusy();
    orgEl('aiOrgMsg').textContent = (e && e.name === 'AbortError') ? '已取消。' : '建议失败：' + ((e && e.message) || e);
  }
};
orgEl('aiOrgTreeBack').onclick = () => orgShowStep('aiOrgSetup');
orgEl('aiOrgTreeCreate').onclick = async () => {
  const paths = orgEl('aiOrgTreeText').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (!paths.length) { alert('没有可用的路径。'); return; }
  const treeKind = orgEl('aiOrgTarget').value;
  let cols = colStores[treeKind];
  for (const p of paths) cols = resolveCollectionPath(cols, p, Date.now()).cols;
  colStores[treeKind] = cols;
  await saveCols(treeKind);
  renderColTree();
  orgEl('aiOrgMsg').textContent = `已按 ${paths.length} 条路径建好合集。`;
  orgShowStep('aiOrgSetup');
};

// 免 Key 路径：复制提示词 → 粘回输出 → 审阅
orgEl('aiOrgCopy').onclick = async () => {
  const dims = orgDims();
  if (!dims.tags && !dims.collection && !dims.knowledge && !dims.link && !dims.sink) { orgEl('aiOrgMsg').textContent = '至少选一个整理维度。'; return; }
  const items = orgPickItems();
  if (!items.length) { orgEl('aiOrgMsg').textContent = dims.target === 'k' ? '这个范围里没有知识点。' : '这个范围里没有错题。'; return; }
  const ok = await copyText(aiOrgPromptText(items, dims, kpTitleVocab()));
  if (!ok) { orgEl('aiOrgMsg').textContent = '复制失败，请手动复制。'; return; }
  orgState = { items, dims, plan: [], undo: null };
  orgEl('aiOrgPaste').value = '';
  orgShowStep('aiOrgPasteWrap');
  orgEl('aiOrgMsg').textContent = '提示词已复制，去任意 AI 粘贴即可。';
};
orgEl('aiOrgPasteBack').onclick = () => orgShowStep('aiOrgSetup');
orgEl('aiOrgPasteGo').onclick = () => {
  if (!orgState) return;
  const r = aiOrganizeParsePasted(orgEl('aiOrgPaste').value, orgState.items, orgState.dims);
  orgState.plan = r.plan;
  orgEl('aiOrgMsg').textContent = r.errors.join('；');
  renderAiOrgReview();
  orgShowStep('aiOrgReviewWrap');
};

/* ===================== AI 补讲解（知识点库） =====================
   只扫描 content 为空的知识点，逐条生成、可审阅、可撤销；
   写回时再次校验「仅补空」，不会覆盖用户已写的讲解。 */
const kpFillModal = orgEl('kpFillModal');
let kpFillState = null;          // { items, selected:Set, rows, undo }

function kpFillPrompt() {
  return [
    '你是数学知识点讲解助手。请只为给定的那一个知识点写讲解。',
    '要求：',
    '1. 只输出讲解正文，不要输出知识点名称、标题、前言、总结或任何解释；',
    '2. 不要使用 Markdown：不要 **加粗**、# 标题、- 或 * 列表、| 表格；',
    '3. 公式一律使用 LaTeX 且必须带定界符：行内公式用 $...$，独立公式用 $$...$$；矩阵、方程组、分段函数等会跨行的公式必须用 $$...$$，$...$ 不能跨行；',
    '4. 绝不允许裸公式：出现 \\frac、\\sqrt、\\int、\\sum、\\lim、^、_、{ 这类数学写法时，必须包在 $...$ 或 $$...$$ 里；',
    '5. 按这个顺序讲透：定义 → 为什么成立 / 几何或代数含义 → 适用条件 → 标准用法（含一个逐步示范）→ 易错点；',
    '6. 每一步单独成行，行首用「第 1 步：」「第 2 步：」这样的前缀；',
    '7. 只讲与这个知识点直接相关的内容，不要扩展成整章；信息不足时按最常见的数学含义讲解，不要反问。',
  ].join('\n');
}

function aiKpExplainAsk(it) {
  const tags = (it.tags || []).filter(Boolean);
  return `知识点：${it.title || '（未命名）'}` +
    (tags.length ? `\n标签：${tags.join('、')}` : '') +
    '\n请按上述要求写讲解。';
}

// 清掉模型常见的包裹：代码围栏、【讲解】前缀、重复的标题行
function kpFillClean(text, title) {
  let s = String(text == null ? '' : text).trim();
  s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '').trim();
  s = s.replace(/^【讲解】\s*/, '').replace(/^(讲解|解析)\s*[:：]\s*/, '');
  s = s.replace(/^知识点\s*[:：].*\n+/, '');
  const t = String(title || '').trim();
  if (t) {
    const lines = s.split('\n');
    if (lines[0] && lines[0].trim() === t) s = lines.slice(1).join('\n').trim();
  }
  return s;
}

function openKpFill() {
  if (active !== 'k') return;
  const missing = kpsMissingContent(stores.k.items);
  if (!missing.length) { alert('所有知识点都已有讲解，没有需要补的。'); return; }
  if (!aiReady()) {
    alert('还没有配置 AI。\n请在「设置 → AI 识题」里填好 Base URL、模型名与 API Key 后再试。');
    return;
  }
  kpFillState = { items: missing, selected: new Set(missing.map(it => it.id)), rows: [], undo: null };
  renderKpFillPick();
  orgEl('kpFillReviewWrap').style.display = 'none';
  orgEl('kpFillSetup').style.display = '';
  orgEl('kpFillUndo').style.display = 'none';
  orgEl('kpFillReviewMsg').textContent = '';
  kpFillModal.classList.add('open');
}

function renderKpFillPick() {
  const st = kpFillState;
  const box = orgEl('kpFillPick');
  orgEl('kpFillCount').textContent = `共 ${st.items.length} 个知识点缺少讲解，默认全选；可只补其中一部分。`;
  box.innerHTML = st.items.map((it, i) => {
    const tags = (it.tags || []).filter(Boolean);
    return `<div class="aio-row">
      <label class="aio-skip"><input type="checkbox" data-kpick="${i}"${st.selected.has(it.id) ? ' checked' : ''}></label>
      <div class="aio-stem">${esc(it.title || '（未命名）')}${tags.length ? ` <span class="aio-group-h">#${esc(tags.join(' #'))}</span>` : ''}</div>
    </div>`;
  }).join('');
  box.querySelectorAll('[data-kpick]').forEach(cb => {
    cb.onchange = () => {
      const it = st.items[+cb.dataset.kpick];
      if (!it) return;
      cb.checked ? st.selected.add(it.id) : st.selected.delete(it.id);
    };
  });
}

function renderKpFillReview() {
  const st = kpFillState;
  const box = orgEl('kpFillReview');
  box.innerHTML = st.rows.map((row, i) => `<div class="aio-row">
    <label class="aio-skip"><input type="checkbox" data-krow="${i}"${row.skip ? ' checked' : ''}></label>
    <div class="aio-stem">${esc(row.title || '（未命名）')}</div>
    <div class="aio-fields"><textarea class="aio-know" rows="6" data-ktext="${i}">${esc(row.content)}</textarea></div>
  </div>`).join('');
  box.querySelectorAll('[data-krow]').forEach(cb => {
    cb.onchange = () => { const row = st.rows[+cb.dataset.krow]; if (row) row.skip = cb.checked; };
  });
  box.querySelectorAll('[data-ktext]').forEach(ta => {
    ta.onchange = () => { const row = st.rows[+ta.dataset.ktext]; if (row) row.content = ta.value; };
  });
}

function kpFillSyncRows() {
  const st = kpFillState;
  if (!st) return;
  orgEl('kpFillReview').querySelectorAll('[data-krow]').forEach(cb => {
    const row = st.rows[+cb.dataset.krow];
    if (row) row.skip = cb.checked;
  });
  orgEl('kpFillReview').querySelectorAll('[data-ktext]').forEach(ta => {
    const row = st.rows[+ta.dataset.ktext];
    if (row) row.content = ta.value;
  });
}

orgEl('kpFillAll').onclick = () => {
  if (!kpFillState) return;
  kpFillState.items.forEach(it => kpFillState.selected.add(it.id));
  renderKpFillPick();
};
orgEl('kpFillNone').onclick = () => {
  if (!kpFillState) return;
  kpFillState.selected.clear();
  renderKpFillPick();
};

orgEl('kpFillRun').onclick = async () => {
  const st = kpFillState;
  if (!st) return;
  const list = st.items.filter(it => st.selected.has(it.id));
  if (!list.length) { alert('没有选中任何知识点。'); return; }
  const btn = orgEl('kpFillRun');
  btn.disabled = true;
  showAiBusy(`AI 正在补讲解 0/${list.length}…`);
  const rows = [], errors = [];
  let canceled = false;
  try {
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      showAiBusy(`AI 正在补讲解 ${i + 1}/${list.length}…`);
      try {
        const text = await aiCall({ system: kpFillPrompt(), ask: aiKpExplainAsk(it) });
        const content = kpFillClean(text, it.title);
        if (content) rows.push({ id: it.id, title: it.title, content, skip: false });
        else errors.push(`${it.title || '未命名'}：模型没有返回内容`);
      } catch (e) {
        if (e && e.name === 'AbortError') { canceled = true; break; }
        errors.push(`${it.title || '未命名'}：${(e && e.message) || e}`);
      }
    }
  } finally {
    hideAiBusy();
    btn.disabled = false;
  }
  if (!rows.length) {
    alert(canceled ? '已取消，没有生成任何讲解。' : ('补讲解失败：' + (errors.join('；') || '模型没有返回内容。')));
    return;
  }
  st.rows = rows;
  renderKpFillReview();
  orgEl('kpFillReviewMsg').textContent =
    `生成 ${rows.length} 条` +
    (canceled ? '（已取消，保留已生成部分）' : '') +
    (errors.length ? `；${errors.length} 条失败：${errors.slice(0, 3).join('；')}` : '') +
    '。可逐条修改或跳过，确认后写入。';
  orgEl('kpFillSetup').style.display = 'none';
  orgEl('kpFillReviewWrap').style.display = '';
};

orgEl('kpFillApplyAll').onclick = () => {
  if (!kpFillState) return;
  kpFillState.rows.forEach(r => { r.skip = false; });
  renderKpFillReview();
};
orgEl('kpFillApplyNone').onclick = () => {
  if (!kpFillState) return;
  kpFillState.rows.forEach(r => { r.skip = true; });
  renderKpFillReview();
};

orgEl('kpFillApply').onclick = async () => {
  const st = kpFillState;
  if (!st) return;
  kpFillSyncRows();
  const plan = st.rows
    .filter(r => !r.skip && String(r.content || '').trim())
    .map(r => ({ id: r.id, content: r.content }));
  if (!plan.length) { alert('没有选中任何讲解。'); return; }
  const before = new Map(stores.k.items.map(it => [it.id, it.content]));
  const r = fillKpContent(stores.k.items, plan);
  if (!r.changed) { alert('这些知识点已经有讲解了，没有写入。'); return; }
  st.undo = r.items
    .filter(it => before.get(it.id) !== it.content)
    .map(it => ({ id: it.id, content: before.get(it.id) || '' }));
  stores.k.items = r.items;
  saveStore(stores.k.key, stores.k.items);
  render();
  orgEl('kpFillUndo').style.display = '';
  orgEl('kpFillReviewMsg').textContent = `已写入 ${r.changed} 条讲解。`;
};

orgEl('kpFillUndo').onclick = () => {
  const st = kpFillState;
  if (!st || !st.undo) return;
  const byId = new Map(st.undo.map(x => [x.id, x.content]));
  stores.k.items = stores.k.items.map(it =>
    byId.has(it.id) ? Object.assign({}, it, { content: byId.get(it.id), updatedAt: Date.now() }) : it);
  saveStore(stores.k.key, stores.k.items);
  st.undo = null;
  orgEl('kpFillUndo').style.display = 'none';
  orgEl('kpFillReviewMsg').textContent = '已撤销上次写入。';
  render();
};

function closeKpFill() { kpFillModal.classList.remove('open'); }
orgEl('kpFillCancel').onclick = closeKpFill;
orgEl('kpFillClose').onclick = closeKpFill;
kpFillModal.onclick = e => { if (e.target === kpFillModal) closeKpFill(); };

document.getElementById('aiOrgBtn').onclick = () => {
  if (active === 'k') openKpFill();
  else openAiOrg();
};
orgEl('aiOrgTarget').onchange = syncOrgTargetUi;

/* ===================== 整理工具（相似题 / 薄弱诊断） ===================== */
const toolsModal = orgEl('aiToolsModal');
let toolsLastTable = '';

orgEl('aiToolsBtn').onclick = () => {
  toolsModal.classList.add('open');
  orgEl('aiToolsBody').innerHTML = '';
  orgEl('aiToolsMsg').textContent = '';
  orgEl('aiToolsAiRow').style.display = 'none';
};
orgEl('aiToolsClose').onclick = () => toolsModal.classList.remove('open');
toolsModal.onclick = e => { if (e.target === toolsModal) toolsModal.classList.remove('open'); };

orgEl('aiToolDup').onclick = () => {
  if (active !== 'q') { alert('只针对错题库。'); return; }
  orgEl('aiToolsAiRow').style.display = 'none';
  const clusters = clusterBySimilarity(stores.q.items, 0.82, it => it.stem);
  const body = orgEl('aiToolsBody');
  if (!clusters.length) { body.innerHTML = '<div class="empty">没有发现高度相似的错题。</div>'; return; }
  body.innerHTML = clusters.map((g, gi) => `
    <div class="aio-group">
      <div class="aio-group-h">第 ${gi + 1} 组 · ${g.length} 道相似</div>
      ${g.map(it => `<div class="aio-group-row">
        <span class="aio-stem">${renderMath(String(it.stem || '').slice(0, 120))}</span>
        <button class="ghost" data-gopen="${esc(it.id)}">打开</button>
        <button class="danger" data-gdel="${esc(it.id)}">删除</button>
      </div>`).join('')}
    </div>`).join('');
  body.querySelectorAll('[data-gopen]').forEach(b => {
    b.onclick = () => { const it = stores.q.items.find(x => x.id === b.dataset.gopen); if (it) openEdit(it); };
  });
  body.querySelectorAll('[data-gdel]').forEach(b => {
    b.onclick = () => {
      const it = stores.q.items.find(x => x.id === b.dataset.gdel);
      if (!it) return;
      if (!confirm(`删除这道错题？\n${String(it.stem || '').slice(0, 40)}…\n（会进回收站，30 天内可恢复）`)) return;
      toTrash('q', it);
      stores.q.items = stores.q.items.filter(x => x.id !== it.id);
      saveStore(stores.q.key, stores.q.items);
      refreshTagPicker();
      render();
      const row = b.closest('.aio-group-row');
      if (row) row.remove();
    };
  });
};

orgEl('aiToolWeak').onclick = () => {
  if (active !== 'q') { alert('只针对错题库。'); return; }
  const gs = groupStats(stores.q.items, it => it.tags, Date.now());
  const body = orgEl('aiToolsBody');
  if (!gs.length) {
    body.innerHTML = '<div class="empty">还没有标签，先做一次「AI 整理 → 打标签」。</div>';
    orgEl('aiToolsAiRow').style.display = 'none';
    return;
  }
  orgEl('aiToolsAiRow').style.display = 'flex';
  const rows = gs.slice(0, 30);
  body.innerHTML = `<table class="aio-tbl"><thead><tr><th>考点/标签</th><th>题数</th><th>待复习</th><th>未复习</th><th>复习中</th><th>已掌握</th></tr></thead><tbody>${
    rows.map(g => `<tr><td>${esc(g.key)}</td><td>${g.count}</td><td>${g.due}</td><td>${g.newc}</td><td>${g.reviewing}</td><td>${g.mastered}</td></tr>`).join('')
  }</tbody></table>`;
  toolsLastTable = rows.map(g => `${g.key} | ${g.count} | ${g.due} | ${g.newc} | ${g.reviewing} | ${g.mastered}`).join('\n');
};

orgEl('aiToolsAiBtn').onclick = async () => {
  if (!aiReady()) { alert('需要先在「设置 → AI 识题」里配置 AI。'); return; }
  if (!toolsLastTable) return;
  showAiBusy('AI 正在诊断…');
  try {
    const text = await aiCall({ system: aiDiagnosePrompt(toolsLastTable), ask: '请给出诊断。' });
    hideAiBusy();
    const box = document.createElement('div');
    box.className = 'aio-diagnose';
    box.textContent = text || '（模型没有返回内容）';
    orgEl('aiToolsBody').appendChild(box);
  } catch (e) {
    hideAiBusy();
    orgEl('aiToolsMsg').textContent = (e && e.name === 'AbortError') ? '已取消。' : '诊断失败：' + ((e && e.message) || e);
  }
};
