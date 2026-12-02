import { openOfflineDatabase } from "./offline/offlineInspectionStore";
import type { Panel } from "@/core/uploadValidation";
export interface CaptureDraft {key:string;userId:string;state:string;title:string;files:Partial<Record<Panel,File>> & {full_pack?:File};id?:string;uploaded:Panel[];updatedAt:string;}
const database = openOfflineDatabase;
async function transaction<T>(mode:IDBTransactionMode,action:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await database();
  try{return await new Promise<T>((resolve,reject)=>{const tx=db.transaction("captures",mode);const req=action(tx.objectStore("captures"));tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error??new Error("Local draft write aborted"));});}finally{db.close();}
}
export const saveCapture=(draft:CaptureDraft)=>transaction("readwrite",s=>s.put(draft));
export const deleteCapture=(key:string)=>transaction("readwrite",s=>s.delete(key));
export async function listCaptures(userId:string){const rows=await transaction<CaptureDraft[]>("readonly",s=>s.getAll());return rows.filter(r=>r.userId===userId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
