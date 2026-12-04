(function (root) {
  const DATABASE = 'boardgame-viewer-v1';
  const STORE = 'state';

  class ViewerStorage {
    constructor(indexedDB = root.indexedDB) {
      this.indexedDB = indexedDB;
      this.database = null;
    }

    open() {
      if (!this.indexedDB) return Promise.reject(new Error('このブラウザーでは保存機能を利用できません。'));
      return new Promise((resolve, reject) => {
        const request = this.indexedDB.open(DATABASE, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(STORE)) {
            request.result.createObjectStore(STORE);
          }
        };
        request.onerror = () => reject(request.error || new Error('閲覧用データを開けません。'));
        request.onblocked = () => reject(new Error('別のタブを閉じてから再読み込みしてください。'));
        request.onsuccess = () => {
          this.database = request.result;
          this.database.onversionchange = () => this.database.close();
          resolve(this);
        };
      });
    }

    get(key) {
      if (!this.database) return Promise.reject(new Error('閲覧用データベースが開いていません。'));
      return new Promise((resolve, reject) => {
        const request = this.database.transaction(STORE).objectStore(STORE).get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('閲覧用データを読み込めません。'));
      });
    }

    put(key, value) {
      if (!this.database) return Promise.reject(new Error('閲覧用データベースが開いていません。'));
      return new Promise((resolve, reject) => {
        const transaction = this.database.transaction(STORE, 'readwrite');
        transaction.objectStore(STORE).put(value, key);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('閲覧用データを保存できません。'));
        transaction.onabort = () => reject(transaction.error || new Error('閲覧用データの保存を中止しました。'));
      });
    }

    saveRelease(catalog, favorites) {
      if (!this.database) return Promise.reject(new Error('閲覧用データベースが開いていません。'));
      return new Promise((resolve, reject) => {
        const transaction = this.database.transaction(STORE, 'readwrite');
        const store = transaction.objectStore(STORE);
        store.put(catalog, 'catalog');
        store.put(favorites, 'favorites');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('閲覧用データを保存できません。'));
        transaction.onabort = () => reject(transaction.error || new Error('閲覧用データの保存を中止しました。'));
      });
    }

    saveCatalog(catalog) {
      if (!this.database) return Promise.reject(new Error('閲覧用データベースが開いていません。'));
      return new Promise((resolve, reject) => {
        const transaction = this.database.transaction(STORE, 'readwrite');
        transaction.objectStore(STORE).put(catalog, 'catalog');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('閲覧用データを保存できません。'));
        transaction.onabort = () => reject(transaction.error || new Error('閲覧用データの保存を中止しました。'));
      });
    }
  }

  root.BoardGameViewerStorage = ViewerStorage;
  if (typeof module !== 'undefined' && module.exports) module.exports = ViewerStorage;
})(globalThis);
