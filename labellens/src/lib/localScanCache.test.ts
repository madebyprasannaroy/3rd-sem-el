import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { getLocalAccount,scanCacheKey,scanListKey,setLocalAccount } from "./localScanCache";
beforeEach(()=>{const values=new Map<string,string>();vi.stubGlobal("window",{});vi.stubGlobal("navigator",{});vi.stubGlobal("localStorage",{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)});});
afterEach(()=>vi.unstubAllGlobals());
it("separates scan contents and history for accounts on the same device",()=>{setLocalAccount("account-a");const a=[scanCacheKey("scan"),scanListKey()];setLocalAccount("account-b");expect(scanCacheKey("scan")).not.toBe(a[0]);expect(scanListKey()).not.toBe(a[1]);expect(getLocalAccount()).toBe("account-b");setLocalAccount(null);expect(scanCacheKey("scan")).toContain("unassigned");});
it("does not crash when browser storage is unavailable",()=>{vi.stubGlobal("localStorage",{getItem:()=>{throw new Error("blocked")}});expect(getLocalAccount()).toBeNull();expect(()=>setLocalAccount("account")).not.toThrow();});
