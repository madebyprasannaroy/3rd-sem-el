import { NextResponse } from "next/server";
import { customerApi } from "@/lib/customerApi";
import { validateGs1BarcodeChecksum } from "@/core/fieldCanonical";
export const dynamic="force-dynamic";
export async function GET(req:Request){return customerApi(async()=>{
  const barcode=new URL(req.url).searchParams.get("barcode")??"";
  if(!/^\d{8,13}$/.test(barcode)||!validateGs1BarcodeChecksum(barcode).valid)return NextResponse.json({error:"Enter a valid EAN-8, EAN-13 or UPC-A barcode."},{status:400});
  try{
    const result=await fetch(`https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=product_name,countries_tags,nutriments,ingredients_text`,{headers:{"User-Agent":"LabelLens/1.0 (label comparison)"},signal:AbortSignal.timeout(8000),cache:"no-store"});
    if(!result.ok)throw new Error("lookup");
    const data=await result.json();
    if(data.status!==1||!data.product)return NextResponse.json({error:"No counterpart found. Enter the barcode printed on a UK / EU pack."},{status:404});
    const p=data.product,n=p.nutriments??{};
    const num=(key:string,factor=1)=>typeof n[key]==="number"&&Number.isFinite(n[key])&&n[key]>=0?n[key]*factor:null;
    return NextResponse.json({name:String(p.product_name??"Unnamed product"),barcode,sugar:num("sugars_100g"),sodium:num("sodium_100g",1000),saturated:num("saturated-fat_100g"),ingredients:String(p.ingredients_text??""),url:`https://world.openfoodfacts.org/product/${barcode}`,markets:p.countries_tags??[]});
  }catch{return NextResponse.json({error:"Community nutrition lookup is unavailable. Your label review is still available."},{status:503});}
});}
