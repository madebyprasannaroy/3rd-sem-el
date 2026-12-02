import { afterAll,beforeAll,expect,it,vi } from "vitest";
import { indexedDB } from "fake-indexeddb";
import { saveOfflineInspection,listUnsyncedInspections,updateOfflineInspection,saveInspectionPhotos,getInspectionPhotos } from "./offlineInspectionStore";
import { saveCapture,listCaptures,deleteCapture } from "../offlineCapture";
beforeAll(()=>{vi.stubGlobal("indexedDB",indexedDB);vi.stubGlobal("window",{indexedDB});});
afterAll(()=>vi.unstubAllGlobals());
it("resumes partially uploaded photos for the correct account",async()=>{
  const file=new File([new Uint8Array([1,2,3])],"label.jpg",{type:"image/jpeg"});
  await saveCapture({key:"request-a",userId:"account-a",state:"Karnataka",title:"Millet snack",files:{front:file},id:"server-scan",uploaded:["front"],updatedAt:new Date().toISOString()});
  expect(await listCaptures("account-b")).toEqual([]);
  const draft=(await listCaptures("account-a"))[0];expect(draft.id).toBe("server-scan");expect(draft.uploaded).toEqual(["front"]);expect(draft.files.front?.name).toBe("label.jpg");
  await deleteCapture(draft.key);expect(await listCaptures("account-a")).toEqual([]);
});
it("never auto-syncs another account or an unassigned legacy inspection",async()=>{
  const base={title:"Offline product",scanType:"product" as const,status:"needs_review" as const,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),extractionSource:"offline_tesseract" as const,fields:[],synced:false};
  await saveOfflineInspection({...base,id:"offline-a",ownerId:"account-a"});await saveOfflineInspection({...base,id:"offline-b",ownerId:"account-b"});await saveOfflineInspection({...base,id:"legacy"});
  expect((await listUnsyncedInspections("account-a")).map(r=>r.id)).toEqual(["offline-a"]);expect(await listUnsyncedInspections()).toEqual([]);
  await updateOfflineInspection("offline-a",{synced:true,serverId:"canonical-server-id"});expect(await listUnsyncedInspections("account-a")).toEqual([]);
});
it("retains source photos with an offline inspection",async()=>{const photos=[{panel:"nutrition",dataUrl:"data:image/jpeg;base64,AQID"}];await saveInspectionPhotos("offline-a",photos);expect(await getInspectionPhotos("offline-a")).toEqual(photos);});
