import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { domainApi,ApiError,requireData } from "@/lib/domainApi";
import { prepareImage } from "@/lib/prepareImage";
export async function POST(req:Request,{params}:{params:{id:string}}){return domainApi(["customer"],async({session,db})=>{
 if(!z.string().uuid().safeParse(params.id).success)throw new ApiError("Invalid complaint identifier.");
 const complaint=requireData(await db.from("customer_complaints").select("id").eq("id",params.id).eq("owner_id",session.userId).maybeSingle());if(!complaint)throw new ApiError("Owned complaint not found.",404);
 const form=await req.formData();const file=form.get("file");if(!(file instanceof File))throw new ApiError("Choose a source photograph.");
 const prepared=await prepareImage(file);const digest=createHash("sha256").update(prepared.data).digest("hex");const key=`${session.userId}/${params.id}/complaint-${digest}.jpg`;
 const existing=requireData(await db.from("complaint_assets").select("id").eq("storage_key",key).maybeSingle());if(existing)return NextResponse.json(existing);
 const upload=await db.storage.from("scan-images").upload(key,prepared.data,{contentType:"image/jpeg",upsert:true});if(upload.error)throw upload.error;
 const {data,error}=await db.from("complaint_assets").upsert({owner_id:session.userId,complaint_id:params.id,panel:"front",storage_key:key},{onConflict:"storage_key"}).select("id").single();if(error)throw error;return NextResponse.json(data,{status:201});
});}
