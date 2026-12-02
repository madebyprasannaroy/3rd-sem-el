import { NextResponse } from "next/server";
import { domainApi } from "@/lib/domainApi";
import { inspectorSnapshot } from "@/lib/workspaceData";
export const dynamic="force-dynamic";
export async function GET(){return domainApi(["inspector"],async({db})=>NextResponse.json(await inspectorSnapshot(db)));}
