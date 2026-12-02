const ACTIVE_ACCOUNT = "labellens_active_account";
export function getLocalAccount(): string | null {
  try { return typeof window === "undefined" ? null : localStorage.getItem(ACTIVE_ACCOUNT); } catch { return null; }
}
export function setLocalAccount(id: string | null) {
  try { const previous=localStorage.getItem(ACTIVE_ACCOUNT);if(previous!==id && "caches" in window){void caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("labellens-pages-")).map(key=>caches.delete(key))));}
    if("serviceWorker" in navigator)navigator.serviceWorker.controller?.postMessage({type:"LL_ACCOUNT",ownerId:id});
    if (id) localStorage.setItem(ACTIVE_ACCOUNT, id); else localStorage.removeItem(ACTIVE_ACCOUNT); } catch { /* Storage may be unavailable. */ }
}
export const scanCacheKey = (id: string, owner = getLocalAccount()) => owner ? `labellens_scan_${owner}_${id}` : `labellens_unassigned_${id}`;
export const scanListKey = (owner = getLocalAccount()) => owner ? `labellens_scan_list_${owner}` : "labellens_unassigned_list";
