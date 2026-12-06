/**
 * Keeps a draft's photos on this phone. Android often closes the browser tab
 * while the camera is open, and `localStorage` cannot hold files.
 */
const STORE = "photos";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("bona-report", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise<T | null>((resolve) => {
      const request = act(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    }).finally(() => db.close());
  } catch {
    // Private mode or no room: the photos stay in the open page only.
    return null;
  }
}

export const savePhotos = (files: File[]) =>
  run("readwrite", (store) => store.put(files, "draft"));
export const loadPhotos = async (): Promise<File[]> =>
  (await run<File[]>("readonly", (store) => store.get("draft"))) ?? [];
export const clearPhotos = () => run("readwrite", (store) => store.delete("draft"));
