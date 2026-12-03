import { test, expect, type Page } from "@playwright/test";
import { demoChain, type ChainSnapshot } from "../../src/lib/supplyChain";

async function prepare(page:Page,role:string,data:ChainSnapshot){
  await page.context().addCookies([{name:"labellens_demo_role",value:role,url:test.info().project.use.baseURL as string}]);
  await page.route("https://fonts.googleapis.com/**",route=>route.abort());
  await page.route("**/api/**",async route=>{
    const req=route.request(),url=new URL(req.url());let value:unknown={},status=200;
    if(url.pathname==="/api/supply-chain"){
      if(req.method()==="PATCH"){
        const input=req.postDataJSON(),entry=data.ids.find(item=>item.id===input.id)!;
        if(input.expectedVersion!==entry.version){status=409;value={error:"Changed on another device"};}
        else{Object.assign(entry,{frozen:input.frozen,freezeReason:input.reason,version:entry.version+1});value=entry;}
      }else if(req.method()==="PUT"){
        const input=req.postDataJSON(),entry=data.ids.find(item=>item.id===input.id)!;
        data.scans.push({id:input.requestId,registryId:entry.id,state:input.state,city:input.city,createdAt:new Date().toISOString(),counterfeit:false,frozenAtScan:entry.frozen,isDemo:true});value={id:entry,frozenAtScan:entry.frozen};
      }else value={...data,ids:url.searchParams.has("identifier")?data.ids.filter(item=>item.identifier===url.searchParams.get("identifier")):data.ids};
    }else if(url.pathname==="/api/customer/complaints")value={id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"};
    else if(url.pathname==="/api/customer/records")value=[];
    else if(url.pathname==="/api/manufacturer/catalog")value={products:[],batches:[],events:[]};
    else if(url.pathname==="/api/rulesets")value={rules:[],stepUpConfigured:false};
    else if(url.pathname==="/api/audit")value={events:[]};
    else if(url.pathname==="/api/scans")value={scans:[]};
    await route.fulfill({status,contentType:"application/json",body:JSON.stringify(value)});
  });
}

test("a regulator freeze syncs to a customer and overrides an authorized scan",async({browser},info)=>{
  const data={...demoChain(),available:true};
  const inspectorContext=await browser.newContext(),customerContext=await browser.newContext();
  const inspector=await inspectorContext.newPage(),customer=await customerContext.newPage();
  const errors:string[]=[];inspector.on("pageerror",error=>errors.push(error.message));customer.on("pageerror",error=>errors.push(error.message));
  await prepare(inspector,"inspector",data);await prepare(customer,"customer",data);
  try{
    await customer.goto("/customer");await expect(customer.getByRole("button",{name:"Verify BATCH-001",exact:true})).toBeEnabled();
    await inspector.goto("/inspector");const row=inspector.locator(".chain-console tbody tr").filter({has:inspector.getByText("BATCH-001",{exact:true})});
    await row.getByRole("button",{name:"Freeze / Recall ID",exact:true}).click();await expect(row.getByRole("button",{name:"Unfreeze",exact:true})).toBeVisible();
    await expect(customer.getByText("FROZEN / RECALLED BY REGULATOR — DO NOT PURCHASE",{exact:true})).toBeVisible({timeout:10000});
    await customer.getByRole("button",{name:"Verify BATCH-001",exact:true}).click();
    await expect(customer.getByText("FROZEN / RECALLED BY REGULATOR — DO NOT PURCHASE",{exact:true})).toBeVisible();
    await expect(customer.getByText("REGISTERED ID — AUTHORIZED LOCATION",{exact:true})).toHaveCount(0);
    await customer.getByRole("button",{name:"Report Store Selling Frozen Stock",exact:true}).click();await expect(customer.getByText(/Complaint reference:/)).toBeVisible();
    await customer.screenshot({path:info.outputPath("customer-recall.png"),fullPage:true});expect(errors).toEqual([]);
  }finally{await inspectorContext.close();await customerContext.close();}
});

test("distributor filters, serialized traceback and export targets work",async({page},info)=>{
  const data={...demoChain(),available:true};await prepare(page,"inspector",data);await page.goto("/inspector");
  const ranking=page.locator(".chain-regional-grid tbody tr").filter({hasText:"Deccan Agro Logistics"});
  await ranking.getByRole("button",{name:"View leaked IDs"}).click();await expect(page.locator('.chain-filters select').filter({has:page.locator('option:checked', {hasText:"Deccan Agro Logistics"})})).toHaveCount(1);
  const ids=page.locator(".chain-table-scroll").last().locator("tbody tr");await expect(ids).toHaveCount(10);
  await expect(page.getByRole("link",{name:"Export Enforcement Notice (PDF)",exact:true})).toHaveAttribute("href",/distributor=Deccan/);
  await page.getByRole("button",{name:"Clear filters",exact:true}).click();await page.getByLabel("ID type",{exact:true}).selectOption("SERIAL");
  const row=page.locator(".chain-console tbody tr").filter({has:page.getByText("SN-003",{exact:true})});await row.getByRole("button",{name:"Traceback",exact:true}).click();
  const drawer=page.getByRole("dialog");await expect(drawer.getByText("Factory Origin",{exact:true})).toBeVisible();await expect(drawer.getByText("Unauthorized Scan / Leak Location",{exact:true})).toBeVisible();
  await expect(drawer.getByRole("link",{name:"Export Enforcement Notice (PDF)",exact:true})).toHaveAttribute("href",`/inspector/notice?id=${data.ids[102].id}`);
  await drawer.screenshot({path:info.outputPath("serial-traceback.png")});
});

test("mobile and dark-theme verification retains the three route steps",async({page},info)=>{
  await page.setViewportSize({width:390,height:844});await prepare(page,"customer",{...demoChain(),available:true});await page.goto("/customer");
  await page.getByLabel("Batch / Serial ID",{exact:true}).fill("SN-001");await page.getByRole("button",{name:"Look up ID",exact:true}).click();
  await expect(page.getByRole("button",{name:"Verify SN-001",exact:true})).toBeEnabled();await page.getByRole("button",{name:"Verify SN-001",exact:true}).click();
  await expect(page.getByText("REGISTERED ID — AUTHORIZED LOCATION",{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
  await page.evaluate(()=>document.documentElement.classList.add("dark"));
  await expect(page.getByText("Factory Origin",{exact:true})).toBeVisible();await page.screenshot({path:info.outputPath("mobile-dark-verification.png"),fullPage:true});
});

test("shared session starts, regenerates and ends across laptops without reload", async ({browser}) => {
  const inspectorContext = await browser.newContext();
  const manufacturerContext = await browser.newContext();
  const inspector = await inspectorContext.newPage();
  const manufacturer = await manufacturerContext.newPage();
  let revision = 0;
  let runId: string | null = null;
  let product = "";
  const fixture = demoChain();

  for (const [page, role] of [[inspector, "inspector"], [manufacturer, "manufacturer"]] as const) {
    await prepare(page, role, {...fixture, available:true});
    await page.route("**/api/demo/session*", async route => {
      if (route.request().method() === "POST") {
        const {action} = route.request().postDataJSON();
        revision++;
        runId = action === "end" ? null : "90000000-0000-4000-8000-" + String(revision).padStart(12, "0");
        product = action === "start" ? "Millet crackers" : "Ginger biscuits";
      }
      const known = new URL(route.request().url()).searchParams.get("revision");
      await route.fulfill({json: known === String(revision) ? {unchanged:true} : {
        revision, runId, active:Boolean(runId), generatedAt:null, products:runId?[product]:[], complaints:[],
      }});
    });
    await page.route("**/api/supply-chain*", async route => {
      const selected = new URL(route.request().url()).searchParams.get("runId");
      const ids = selected && selected === runId ? [{...fixture.ids[0], productName:product,
        identifier: "BATCH-RUN-" + revision, demoRunId:runId, unitCount:75}] : [];
      await route.fulfill({json:{available:true,ids,scans:[]}});
    });
  }

  try {
    await Promise.all([inspector.goto("/inspector"), manufacturer.goto("/manufacturer")]);
    await inspector.getByRole("button", {name:"Start Demo Mode"}).click();
    await expect(manufacturer.getByText("BATCH-RUN-1", {exact:true})).toBeVisible();
    await manufacturer.getByRole("button", {name:"Regenerate New Random Run"}).click();
    await expect(inspector.getByText("BATCH-RUN-2", {exact:true})).toBeVisible();
    await expect(inspector.getByText("BATCH-RUN-1", {exact:true})).toHaveCount(0);
    await inspector.getByRole("button", {name:"End Simulation"}).click();
    await expect(manufacturer.getByRole("button", {name:"Start Demo Mode"})).toBeVisible();
    await expect(manufacturer.getByText("BATCH-RUN-2", {exact:true})).toHaveCount(0);
  } finally {
    await Promise.all([inspectorContext.close(),manufacturerContext.close()]);
  }
});
