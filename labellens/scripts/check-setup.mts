import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
nextEnv.loadEnvConfig(process.cwd());
const names=["NEXT_PUBLIC_SUPABASE_URL","NEXT_PUBLIC_SUPABASE_ANON_KEY","SUPABASE_SERVICE_ROLE_KEY"];
const missing=names.filter(name=>!process.env[name]||/YOUR-PROJECT|your-.*key/.test(process.env[name]!));
if(missing.length){console.error(`Configure ${missing.join(", ")} in .env.local. No credentials are printed.`);process.exitCode=1;}
else {
  const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
  for(const table of ["profiles","scans","image_assets","extracted_fields","scan_reviews","customer_complaints","complaint_assets","manufacturer_batches","manufacturer_field_events","inspector_cases","inspector_case_actions","inspector_dataset_version","compliance_rulesets"]){
    const {error}=await db.from(table).select("*",{head:true,count:"exact"}).limit(0);
    console.log(`${error?"MISSING / UNAVAILABLE":"OK"}: ${table}${error?` (${error.code})`:""}`);if(error)process.exitCode=1;
  }
  console.log(`Gemini extraction: ${process.env.GEMINI_API_KEY?"configured":"set GEMINI_API_KEY to enable online extraction"}`);
  console.log(`Rule amendments: ${process.env.INSPECTOR_STEPUP_PASSWORD?"configured":"optional INSPECTOR_STEPUP_PASSWORD is not configured"}`);
}
