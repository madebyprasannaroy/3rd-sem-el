import { test,expect,type Page } from "@playwright/test";
import path from "node:path";
const scanId="11111111-1111-4111-8111-111111111111",complaintId="22222222-2222-4222-8222-222222222222",templateId="33333333-3333-4333-8333-333333333333",assetId="44444444-4444-4444-8444-444444444444",batchId="55555555-5555-4555-8555-555555555555";
const created="2026-12-02T10:00:00Z";
const fixture=path.join(__dirname,"fixture.jpg");
const runtimeErrors=new WeakMap<Page,string[]>();
test.beforeEach(async({page})=>{const errors:string[]=[];runtimeErrors.set(page,errors);page.on("pageerror",error=>errors.push(error.message));});
test.afterEach(async({page})=>{expect(runtimeErrors.get(page)).toEqual([]);});
const evidence=Object.entries({product_name:"Millet snack",brand:"Example",batch_number:"KA-101",fssai_license:"10012345678901",net_quantity:"100 g",mrp:"40",ingredients:"Millet, salt",total_sugar_g:"2 g",sodium_mg:"100 mg",saturated_fat_g:"1 g",trans_fat_g:"0 g",nutrition_basis:"100g"}).map(([key,value],index)=>({id:`field-${index}`,key,value,unit:null,confidence:.9,status:"ok",source_asset_id:assetId}));

async function prepare(page:Page,role:"customer"|"manufacturer"|"inspector"){
  await page.context().addCookies([{name:"labellens_demo_role",value:role,url:test.info().project.use.baseURL as string}]);
  const state={complaints:0,imageAttempts:0,reviewVersion:0,mrp:"40",products:[] as any[],batches:[] as any[],caseStatus:"UNRESOLVED",caseVersion:0};
  const item={id:scanId,title:"Millet snack",status:"needs_review",record_type:"customer_scan",scan_state:"Karnataka",created_at:created};
  const match=()=>({batch_id:batchId,batch_number:"KA-101",product_name:"Millet snack",authorized_states:["Karnataka"],dispatch_status:state.caseStatus==="RECALLED"?"RECALLED":"DISTRIBUTED",state_mismatch:true,alert_type:state.caseStatus==="RECALLED"?"RECALLED_BATCH":"STATE_DIVERSION",details:["Purchase state differs from registered destination."],is_demo:false});
  await page.route("https://fonts.googleapis.com/**",route=>route.abort());
  await page.route("**/api/**",async route=>{
    const req=route.request(),url=new URL(req.url()),pathname=url.pathname;let data:unknown={ok:true};let status=200;
    if(pathname==="/api/supply-chain")data={ids:[],scans:[],available:true};
    else if(pathname==="/api/health")data={ok:true};
    else if(pathname==="/api/customer/records"){
      if(url.searchParams.get("id")===complaintId)data={record:{...item,id:complaintId,record_type:"customer_complaint",metadata:{description:"Customer complaint saved",case_status:state.caseStatus}},fields:[],photos:[]};
      else if(url.searchParams.has("id"))data={record:{...item,metadata:{review_confirmed:state.reviewVersion>0,review_version:state.reviewVersion}},fields:evidence.map(f=>f.key==="mrp"?{...f,value:state.mrp}:f),photos:[]};
      else data=[item];
    }else if(pathname==="/api/customer/review"){state.reviewVersion++;state.mrp=req.postDataJSON().values.mrp;data={id:scanId,version:state.reviewVersion};}
    else if(pathname==="/api/customer/references")data=[];
    else if(pathname==="/api/customer/complaints"){state.complaints++;data={id:complaintId};}
    else if(pathname===`/api/customer/complaints/${complaintId}/images`){state.imageAttempts++;if(state.imageAttempts===1){status=503;data={error:"Simulated attachment interruption"};}else data={id:assetId};}
    else if(pathname==="/api/manufacturer/drafts")data={id:scanId};
    else if(pathname.endsWith("/images"))data={id:assetId};
    else if(pathname.endsWith("/extract"))data={ok:true};
    else if(pathname==="/api/manufacturer/catalog"){
      if(req.method()==="POST"){const specs=req.postDataJSON();state.products=[{id:templateId,title:specs.product_name,status:"completed",created_at:created,updated_at:created,thumbnail:null,batch_count:0,metadata:{...specs,source_scan_id:scanId}}];data={id:templateId};}
      else if(url.searchParams.has("id"))data={fields:evidence,photos:[]};
      else data={products:state.products,batches:state.batches,events:[]};
    }else if(pathname==="/api/manufacturer/dispatch"){const v=req.postDataJSON();state.batches=[101,102].map((n,index)=>({id:index?assetId:batchId,product_id:templateId,batch_number:`KA-${n}`,authorized_states:v.authorized_states,manufacture_date:v.manufacture_date,expiry_date:v.expiry_date,dispatch_date:v.dispatch_date,dispatch_status:v.dispatch_status,updated_at:created,scan_count:0,flag_count:0}));data={saved:2};}
    else if(pathname==="/api/inspector/snapshot")data={version:state.caseVersion,kpis:{total_scans:1,diversion_scans:1,suspect_scans:0,active_complaints:1,unresolved_complaints:1,verified_counterfeit:0,hotspot_state:"Maharashtra",hotspot_count:1,top_flagged_product:"Millet snack",top_flagged_count:1},states:[{state:"Maharashtra",total:1,active:1,top_product:"Millet snack",diversions:1,products:[{key:"a".repeat(32),name:"Millet snack",brand:"Example",total:1,active:1,states:["Maharashtra"],top_issue:"Suspected Counterfeit / Fake",is_demo:false}]}],products:[{key:"a".repeat(32),name:"Millet snack",brand:"Example",total:1,active:1,states:["Maharashtra"],top_issue:"Suspected Counterfeit / Fake",is_demo:false}],feed:[],demo_loaded:false};
    else if(pathname==="/api/inspector/complaints")data={items:[{id:complaintId,product_key:"a".repeat(32),product_name:"Millet snack",brand:"Example",batch_number:"KA-101",scan_state:"Maharashtra",city:"Pune",category:"Suspected Counterfeit / Fake",description:"Customer reports an unexpected destination on the package.",created_at:created,is_demo:false,case:{id:complaintId,status:state.caseStatus,confirmed_counterfeit:false,note:"",version:state.caseVersion,updated_at:created},matches:[match()],photos:[]}],total:1,nextOffset:null};
    else if(pathname==="/api/inspector/actions"){state.caseStatus=req.postDataJSON().action==="RECALL_BATCH"?"RECALLED":"UNDER_INVESTIGATION";state.caseVersion++;data={id:complaintId,status:state.caseStatus,version:state.caseVersion,updated_at:created,confirmed_counterfeit:false,note:req.postDataJSON().note};}
    else if(pathname==="/api/rulesets")data={rules:[],stepUpConfigured:false};
    else if(pathname==="/api/audit")data={events:[]};
    await route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});
  });
  return state;
}

test("customer review, JSON export and complaint attachment retry",async({page},info)=>{
  const state=await prepare(page,"customer");await page.goto("/consumer?view=review");
  await page.locator("button.history-record").first().click();await page.getByLabel("MRP",{exact:true}).fill("42");await page.getByLabel(/I checked these declarations against/).check();
  await page.getByRole("button",{name:"Save reviewed values"}).click();await expect(page.getByText(/Review saved. Your other/)).toBeVisible();expect(state.mrp).toBe("42");
  const download=page.waitForEvent("download");await page.getByRole("button",{name:/Export review JSON/}).click();await (await download).saveAs(info.outputPath("review.json"));
  await page.getByRole("button",{name:/Report Product \/ File Complaint/}).click();const dialog=page.getByRole("dialog");
  await dialog.getByLabel("City / Area").fill("Pune");await dialog.getByLabel("Issue Category").selectOption("Suspected Counterfeit / Fake");await dialog.getByLabel("Detailed Description").fill("The purchased package has an unexpected batch destination.");await dialog.locator('input[name="image"]').setInputFiles(fixture);
  await dialog.getByRole("button",{name:"Submit complaint",exact:true}).click();await expect(dialog.getByText(/optional image failed/)).toBeVisible();
  await dialog.getByRole("button",{name:"Retry image attachment"}).click();await expect(dialog.getByRole("heading",{name:"Complaint submitted"})).toBeVisible();expect(state.complaints).toBe(1);expect(state.imageAttempts).toBe(2);
  await page.screenshot({path:info.outputPath("customer.png"),fullPage:true});
});
test("manufacturer publishes evidence and registers an exact batch range",async({page},info)=>{
  const state=await prepare(page,"manufacturer");await page.goto("/manufacturer");await page.getByRole("button",{name:"Master catalog & batch dispatch"}).click();
  const master=page.locator("#master-reference");await master.locator('input[type="file"]').setInputFiles(fixture);await master.getByRole("button",{name:/Read label with OCR/}).click();
  await expect(master.getByText(/OCR populated readable values/)).toBeVisible();await master.getByLabel("SKU / Product Code").fill("MILLET-100");await master.getByLabel("Karnataka",{exact:true}).check();await master.getByLabel(/I have checked the source image/).check();await master.getByRole("button",{name:/Publish master reference/}).click();
  await expect(page.getByText(/Master published. Register the exact batches/)).toBeVisible();const dispatch=page.locator("#batch-dispatch");await dispatch.getByLabel("Batch Number / Range Start").fill("KA-101");await dispatch.getByLabel(/Range End/).fill("KA-102");await dispatch.locator('input[name="manufacture_date"]').fill("2026-01-01");await dispatch.locator('input[name="expiry_date"]').fill("2099-01-01");await dispatch.locator('input[name="dispatch_date"]').fill("2026-02-01");await dispatch.getByLabel("Karnataka",{exact:true}).check();await dispatch.getByLabel("Factory origin").fill("Peenya Plant, Bengaluru, Karnataka");await dispatch.getByLabel("Distributor name").fill("Deccan Agro Logistics");await dispatch.getByLabel("Authorized route state").selectOption("Karnataka");await dispatch.getByLabel("Authorized route city").fill("Bengaluru");await dispatch.getByRole("button",{name:/Register batch dispatch/}).click();await expect(dispatch.getByText(/2 batch dispatch records saved/)).toBeVisible();expect(state.products).toHaveLength(1);expect(state.batches).toHaveLength(2);
  await page.getByRole("tab",{name:"Active Batch Dispatch Table"}).click();await expect(page.getByRole("cell",{name:"KA-101 Millet snack"})).toBeVisible();await page.screenshot({path:info.outputPath("manufacturer.png"),fullPage:true});
});
test("inspector filters the complaint map and records a batch recall",async({page},info)=>{
  const state=await prepare(page,"inspector");await page.goto("/inspector");await page.getByRole("button",{name:"Complaints & investigations"}).click();await page.getByRole("button",{name:/Maharashtra: 1 complaints/}).click();await page.locator(".product-complaint-ranking button").first().click();const dialog=page.getByRole("dialog");await dialog.getByText("Case notes & enforcement actions",{exact:true}).click();await dialog.getByLabel("Decision / investigation note").fill("Reviewed the customer image and confirmed the exact registered batch.");await dialog.getByLabel(/I reviewed the source evidence and authorize/).check();await dialog.getByRole("button",{name:"Recall Selected Batch",exact:true}).click();await expect(dialog.getByText(/Inspector action saved and audited/)).toBeVisible();expect(state.caseStatus).toBe("RECALLED");await page.screenshot({path:info.outputPath("inspector.png"),fullPage:true});
});
test("mobile scanner restores a photo draft after reload",async({page},info)=>{
  await prepare(page,"customer");await page.setViewportSize({width:390,height:844});await page.goto("/scan/new");await page.getByLabel("Purchase / scan state").selectOption("Karnataka");await page.locator('input[type="file"]').first().setInputFiles(fixture);await page.getByRole("button",{name:"Save photo draft",exact:true}).click();await expect(page.getByText(/Photos saved on this device/)).toBeVisible();await page.reload();await page.getByText("Saved photo drafts (1)",{exact:true}).click();await page.getByRole("button",{name:"Resume",exact:true}).click();await expect(page.getByText(/Draft restored. Start extraction/)).toBeVisible();expect(await page.locator('img[src^="data:image/"]').count()).toBeGreaterThan(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2)).toBe(true);await page.screenshot({path:info.outputPath("mobile-draft.png"),fullPage:true});
});
