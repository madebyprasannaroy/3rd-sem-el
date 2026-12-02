"use client";
import { useLayoutEffect } from "react";
import { setLocalAccount } from "@/lib/localScanCache";
export default function AccountScope({userId}:{userId:string}) {
  useLayoutEffect(()=>{setLocalAccount(userId);if("serviceWorker" in navigator){void navigator.serviceWorker.ready.then(registration=>registration.active?.postMessage({type:"LL_ACCOUNT",ownerId:userId}));}},[userId]);
  return null;
}
