/* =========================================================
   数学复习本 · App 端增强（只随 APK 打包，网页版不加载）
   - 接管导出：WebView 不会处理 blob 下载，改为调用原生保存到「下载」
   - 返回键：先关闭弹层/抽屉，再交给系统
   - 主题同步、注销 Service Worker、关闭动画
   ========================================================= */
(function () {
  'use strict';

  const bridge = window.MQAndroid;
  const isApp = !!(bridge && typeof bridge.saveStart === 'function');

  /* ---------- 1. 本地资源已内置于 App，注销 SW，避免多一层缓存 ---------- */
  try {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.getRegistrations()
          .then(rs => rs.forEach(r => r.unregister()))
          .catch(() => {});
        if (window.caches && caches.keys) {
          caches.keys().then(keys => keys.forEach(k => caches.delete(k))).catch(() => {});
        }
      });
    }
  } catch (e) {}

  /* ---------- 2. 关闭动画，减小首屏与滚动开销 ---------- */
  try {
    settings.anim = 'off';
    applySettings();
  } catch (e) {}

  /* ---------- 3. 主题同步到系统状态栏 ---------- */
  function syncTheme() {
    if (!bridge || typeof bridge.setDark !== 'function') return;
    try { bridge.setDark(document.documentElement.dataset.theme === 'dark'); } catch (e) {}
  }
  syncTheme();
  try {
    new MutationObserver(syncTheme).observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-theme'],
    });
  } catch (e) {}

  /* ---------- 4. 导出改走原生保存 ---------- */
  if (isApp) {
    const CHUNK = 256 * 1024; // base64 字符数，能被 4 整除

    function toBase64(text) {
      const bytes = new TextEncoder().encode(text);
      let bin = '';
      const STEP = 0x8000;
      for (let i = 0; i < bytes.length; i += STEP) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
      }
      return btoa(bin);
    }

    function saveText(name, text) {
      const data = toBase64(text);
      bridge.saveStart(name);
      try {
        for (let i = 0; i < data.length; i += CHUNK) {
          bridge.saveChunk(data.slice(i, i + CHUNK));
        }
        bridge.saveEnd();
      } catch (e) {
        try { bridge.saveAbort(); } catch (_) {}
        alert('保存失败：' + (e && e.message ? e.message : e));
      }
    }

    async function exportJson(full) {
      try { settingsDrawer.classList.remove('open'); } catch (e) {}
      const payload = {
        version: 4,
        questions: stores.q.items,
        knowledge: stores.k.items,
        collections: { q: colStores.q, k: colStores.k },
      };
      if (full) {
        payload.papers = stores.p.items;
        payload.images = {};
        try {
          for (const id of referencedImageIds()) {
            const rec = await idbGet(id);
            if (rec && rec.blob) {
              payload.images[id] = {
                type: rec.type || 'image/jpeg',
                data: await blobToB64(rec.blob),
              };
            }
          }
        } catch (e) {}
      }
      const file = full
        ? `数学复习本-完整备份-${dateStamp()}.json`
        : `数学复习本-${dateStamp()}.json`;
      saveText(file, JSON.stringify(payload, null, full ? 0 : 2));
      try {
        setBackupMeta(Object.assign(getBackupMeta(), { json: Date.now() }));
        updateBackupBar();
      } catch (e) {}
    }

    const exportBtn = document.getElementById('exportBtn');
    const exportFullBtn = document.getElementById('exportFullBtn');
    if (exportBtn) exportBtn.onclick = () => { exportJson(false); };
    if (exportFullBtn) exportFullBtn.onclick = () => { exportJson(true); };
  }

  /* ---------- 5. 返回键：优先关闭弹层，未处理则返回 false ---------- */
  window.__mqOnBack = function () {
    const modals = document.querySelectorAll('.modal.open');
    if (modals.length) {
      modals[modals.length - 1].classList.remove('open');
      return true;
    }
    const drawer = document.getElementById('settingsDrawer');
    if (drawer && drawer.classList.contains('open')) {
      drawer.classList.remove('open');
      return true;
    }
    const colTree = document.getElementById('colTree');
    const backdrop = document.getElementById('colBackdrop');
    if (colTree && colTree.classList.contains('open')) {
      colTree.classList.remove('open');
      if (backdrop) backdrop.classList.remove('show');
      return true;
    }
    return false;
  };
})();
