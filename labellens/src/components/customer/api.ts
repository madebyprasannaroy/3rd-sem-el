import { readJsonResponse } from "@/lib/httpJson";
export async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url,{ ...init,cache:"no-store" });
  return readJsonResponse<T>(response);
}
// randomUUID requires HTTPS; getRandomValues also works over a phone's LAN HTTP.
export function requestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16)); bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
export function postJson<T>(url: string,data: unknown) { return jsonRequest<T>(url,{ method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data) }); }
