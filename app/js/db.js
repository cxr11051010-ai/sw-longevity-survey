/* ============================================================
 * db.js — IndexedDB 封装（离线数据核心）
 * 存储库：records(记录) / media(媒体) / tiles(离线瓦片) / kv(设置)
 * ============================================================ */
'use strict';

const DB = (() => {
  const NAME = 'cskc_app';
  const VERSION = 1;
  let _db = null;

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('records')) {
          const s = db.createObjectStore('records', { keyPath: 'id' });
          s.createIndex('type', 'type', { unique: false });
          s.createIndex('createdAt', 'createdAt', { unique: false });
          s.createIndex('village', 'village', { unique: false });
          s.createIndex('synced', 'synced', { unique: false });
        }
        if (!db.objectStoreNames.contains('media')) {
          const s = db.createObjectStore('media', { keyPath: 'id' });
          s.createIndex('recordId', 'recordId', { unique: false });
        }
        if (!db.objectStoreNames.contains('tiles')) {
          db.createObjectStore('tiles', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv', { keyPath: 'k' });
        }
      };
      req.onsuccess = () => { _db = req.result; resolve(_db); };
      req.onerror = () => reject(req.error);
    });
  }

  function tx(store, mode, fn) {
    return open().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const st = t.objectStore(store);
      const out = fn(st);
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  function req2promise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  /* ---------- 记录 ---------- */
  const records = {
    put: (r) => tx('records', 'readwrite', (st) => st.put(r)),
    get: (id) => tx('records', 'readonly', (st) => req2promise(st.get(id))),
    all: () => tx('records', 'readonly', (st) => req2promise(st.getAll())),
    del: (id) => tx('records', 'readwrite', (st) => st.delete(id)),
    count: () => tx('records', 'readonly', (st) => req2promise(st.count())),
    unsynced: async () => (await records.all()).filter((r) => !r.synced),
  };

  /* ---------- 媒体 ---------- */
  const media = {
    put: (m) => tx('media', 'readwrite', (st) => st.put(m)),
    get: (id) => tx('media', 'readonly', (st) => req2promise(st.get(id))),
    byRecord: (rid) => tx('media', 'readonly', (st) => req2promise(st.index('recordId').getAll(rid))),
    all: () => tx('media', 'readonly', (st) => req2promise(st.getAll())),
    del: (id) => tx('media', 'readwrite', (st) => st.delete(id)),
  };

  /* ---------- 瓦片 ---------- */
  const tiles = {
    get: (key) => tx('tiles', 'readonly', (st) => req2promise(st.get(key))),
    put: (key, blob) => tx('tiles', 'readwrite', (st) => st.put({ key, blob, ts: Date.now() })),
    count: () => tx('tiles', 'readonly', (st) => req2promise(st.count())),
    clear: () => tx('tiles', 'readwrite', (st) => st.clear()),
    bulkPut: (items) => open().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction('tiles', 'readwrite');
      const st = t.objectStore('tiles');
      items.forEach((it) => st.put(it));
      t.oncomplete = () => resolve(true);
      t.onerror = () => reject(t.error);
    })),
  };

  /* ---------- KV 设置 ---------- */
  const kv = {
    get: (k, dflt) => tx('kv', 'readonly', (st) => req2promise(st.get(k))).then((v) => (v ? v.v : dflt)),
    set: (k, v) => tx('kv', 'readwrite', (st) => st.put({ k, v })),
  };

  /* ---------- 存储用量 ---------- */
  async function storageEstimate() {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      return { usage: e.usage || 0, quota: e.quota || 0 };
    }
    return { usage: 0, quota: 0 };
  }

  return { open, records, media, tiles, kv, storageEstimate };
})();

/* 请求持久化存储，防止野外数据被浏览器清理 */
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}
