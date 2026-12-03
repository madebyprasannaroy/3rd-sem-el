import { z } from "zod";
import { STATES } from "@/core/customer/types";

export type ChainId = {
  id: string; identifier: string; kind: "BATCH" | "SERIAL"; productName: string;
  manufacturerId: string | null; batchRegistryId: string | null;
  originPlant: string; distributorName: string; authorizedState: string; authorizedCity: string;
  frozen: boolean; freezeReason: string; frozenBy: string | null; seized: boolean;
  version: number; isDemo: boolean; originProof: string;
  demoRunId?: string | null; unitCount?: number | null;
};
export type ChainScan = {
  id: string; registryId: string; state: string; city: string; createdAt: string;
  counterfeit: boolean; frozenAtScan: boolean | null; isDemo: boolean;
};
export type ChainSnapshot = { ids: ChainId[]; scans: ChainScan[]; available: boolean; error?: string };
export const FROZEN_WARNING = "FROZEN / RECALLED BY REGULATOR — DO NOT PURCHASE";
const text = z.string().trim().min(2).max(160);
export const RouteInput = z.object({
  originPlant: text, distributorName: text, authorizedState: z.enum(STATES), authorizedCity: text,
});
export const RegisterChainInput = RouteInput.extend({
  id: z.string().uuid().optional(), expectedVersion: z.number().int().nonnegative().optional(),
  identifier: z.string().trim().toUpperCase().regex(/^[A-Z0-9/-]{2,80}$/),
  productName: text,
}).strict().refine(v=>Boolean(v.id)||/^(BATCH|SN)-[A-Z0-9/-]{1,74}$/.test(v.identifier), "Use a BATCH- or SN- identifier for new registrations.");
export const FreezeInput = z.object({
  id: z.string().uuid(), expectedVersion: z.number().int().nonnegative(),
  frozen: z.boolean(), reason: z.string().trim().max(500), seized: z.boolean().optional(),
}).strict().refine(v => !v.frozen || v.reason.length >= 5, "Enter a freeze reason of at least 5 characters.");
export const VerifyChainInput = z.object({
  id: z.string().uuid(), state: z.enum(STATES), city: text, requestId: z.string().uuid(),
  counterfeit: z.boolean().default(false), simulated: z.boolean().default(false),
}).strict();
export function isDiverted(id: ChainId, scan: Pick<ChainScan, "state" | "city">): boolean {
  return scan.state.toLowerCase() !== id.authorizedState.toLowerCase() ||
    Boolean(id.authorizedCity && scan.city && scan.city.toLowerCase() !== id.authorizedCity.toLowerCase());
}
export function verificationStatus(id: ChainId, scan: Pick<ChainScan, "state" | "city" | "counterfeit">) {
  if (id.frozen) return FROZEN_WARNING;
  if (scan.counterfeit) return "COUNTERFEIT FLAG — INSPECT SOURCE EVIDENCE";
  return isDiverted(id, scan) ? "UNAUTHORIZED LOCATION / POSSIBLE DIVERSION" : "REGISTERED ID — AUTHORIZED LOCATION";
}
export function distributorRanking(ids: ChainId[], scans: ChainScan[]) {
  return [...new Set(ids.map(id => id.distributorName))].map(name => {
    const assigned = ids.filter(id => id.distributorName === name);
    const leakedIds = assigned.filter(id => scans.some(scan => scan.registryId === id.id && scan.state.toLowerCase() !== id.authorizedState.toLowerCase()));
    const counterfeitIds = assigned.filter(id => scans.some(scan => scan.registryId === id.id && scan.counterfeit));
    return { name, total: assigned.length, batches: assigned.filter(id=>id.kind === "BATCH").length,
      serials: assigned.filter(id=>id.kind === "SERIAL").length, diversions: leakedIds.length,
      counterfeit: counterfeitIds.length, rate: assigned.length ? leakedIds.length / assigned.length * 100 : 0,
      leakedIds: leakedIds.map(id => id.id) };
  }).sort((a,b)=>b.rate-a.rate || b.diversions-a.diversions || a.name.localeCompare(b.name));
}

/** Deterministic read-only preview. The migration seeds the same IDs and routes. */
export function demoChain(): ChainSnapshot {
  const routes = [
    ["Deccan Agro Logistics", "Karnataka", "Bengaluru"],
    ["Western Coast Distributors", "Maharashtra", "Mumbai"],
    ["Southern Retail Corp", "Tamil Nadu", "Chennai"],
    ["Metro Luxe Supply", "Delhi", "New Delhi"],
  ];
  const ids: ChainId[] = Array.from({length:120},(_,index)=>{
    const n=index+1, route=routes[index%4], serial=n>100;
    return {id:`90000000-0000-4000-8000-${String(n).padStart(12,"0")}`,
      identifier:`${serial?"SN":"BATCH"}-${String(serial?n-100:n).padStart(3,"0")}`,
      kind:serial?"SERIAL":"BATCH", productName:serial?"Demo high-value unit":"Demo regional product",
      manufacturerId:null,batchRegistryId:null,originPlant:"Peenya Plant, Bengaluru, Karnataka",
      distributorName:route[0],authorizedState:route[1],authorizedCity:route[2],frozen:false,
      freezeReason:"",frozenBy:null,seized:false,version:0,isDemo:true,
      originProof:"Simulated manufacturer declaration — no physical origin certification"};
  });
  const scans: ChainScan[]=ids.map((id,index)=>({id:`91000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`,
    registryId:id.id,state:index%3===0?"West Bengal":id.authorizedState,
    city:index%3===0?"Kolkata":id.authorizedCity,counterfeit:index%11===0,frozenAtScan:false,
    createdAt:"2026-01-01T10:00:00.000Z",isDemo:true}));
  return {ids,scans,available:false,error:"Read-only demo preview. Supabase recall status is unavailable; verification and changes require migration 0009 and a database connection."};
}
