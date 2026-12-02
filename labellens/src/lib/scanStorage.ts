import { getLocalAccount, scanCacheKey, scanListKey } from "./localScanCache";
const DB_NAME="labellens_db";
function openDB():Promise<IDBDatabase|null>{
 if(typeof window==="undefined"||!window.indexedDB)return Promise.resolve(null);
 return new Promise(resolve=>{const request=indexedDB.open(DB_NAME,1);request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains("scan_photos"))request.result.createObjectStore("scan_photos",{keyPath:"scanId"});};request.onsuccess=()=>resolve(request.result);request.onerror=()=>resolve(null);});
}
export async function savePhotosToIndexedDB(scanId:string,photos:{panel:string;dataUrl:string}[],ownerId=getLocalAccount()):Promise<void>{
 if(!ownerId||!photos.length)return;const db=await openDB();if(!db)return;
 try{await new Promise<void>((resolve,reject)=>{const tx=db.transaction("scan_photos","readwrite");tx.objectStore("scan_photos").put({scanId:`${ownerId}:${scanId}`,photos,updatedAt:Date.now()});tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});}finally{db.close();}
}
export async function getPhotosFromIndexedDB(scanId:string,ownerId=getLocalAccount()):Promise<{panel:string;dataUrl:string}[]|null>{
 if(!ownerId)return null;const db=await openDB();if(!db)return null;
 try{return await new Promise((resolve,reject)=>{const tx=db.transaction("scan_photos","readonly");const request=tx.objectStore("scan_photos").get(`${ownerId}:${scanId}`);request.onsuccess=()=>resolve(request.result?.photos??null);request.onerror=()=>reject(request.error);});}catch{return null;}finally{db.close();}
}
export function pruneLocalStorage(currentScanId?:string,ownerId=getLocalAccount()):void{
 if(!ownerId)return;try{const prefix=`labellens_scan_${ownerId}_`;const entries:{key:string;created:number}[]=[];
 for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key?.startsWith(prefix)&&key!==scanCacheKey(currentScanId??"",ownerId)){let created=0;try{created=Date.parse(JSON.parse(localStorage.getItem(key)??"{}").createdAt)||0;}catch{}entries.push({key,created});}}
 entries.sort((a,b)=>b.created-a.created);entries.slice(20).forEach(entry=>localStorage.removeItem(entry.key));}catch{/* IndexedDB remains the durable draft store. */}
}
export async function safeSaveScan(scanId:string,scanData:any,photos?:{panel:string;dataUrl:string}[]):Promise<void>{
 if(typeof window==="undefined")return;const ownerId=scanData.ownerId??getLocalAccount();if(!ownerId)return;
 if(photos?.length)await savePhotosToIndexedDB(scanId,photos,ownerId).catch(()=>{});
 const data={...scanData,ownerId,photos:(photos??[]).map(photo=>({panel:photo.panel,dataUrl:photo.dataUrl.length<50000?photo.dataUrl:""}))};
 try{pruneLocalStorage(scanId,ownerId);localStorage.setItem(scanCacheKey(scanId,ownerId),JSON.stringify(data));}catch{try{localStorage.setItem(scanCacheKey(scanId,ownerId),JSON.stringify({...data,photos:[]}));}catch{/* The caller retains its extraction and draft. */}}
 try{const list=JSON.parse(localStorage.getItem(scanListKey(ownerId))??"[]");const next=[{id:scanId,ownerId,title:scanData.title,scanType:scanData.scanType??"product",status:scanData.status??"needs_review",createdAt:scanData.createdAt??new Date().toISOString(),panelCount:photos?.length??0},...list.filter((item:any)=>item.id!==scanId)];localStorage.setItem(scanListKey(ownerId),JSON.stringify(next.slice(0,40)));}catch{/* Scan contents remain independently saved. */}
}

/** Explicit recovery only: historical photos have no trustworthy account tag. */
export async function recoverUnassignedPhotos(scanId:string,ownerId:string){const db=await openDB();if(!db)return;let photos:{panel:string;dataUrl:string}[]=[];try{photos=await new Promise(resolve=>{const req=db.transaction("scan_photos","readonly").objectStore("scan_photos").get(scanId);req.onsuccess=()=>resolve(req.result?.photos??[]);req.onerror=()=>resolve([]);});}finally{db.close();}if(photos.length)await savePhotosToIndexedDB(scanId,photos,ownerId);return photos;}
