import { generateDemoRun } from "./demoSessionServer";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { demoChain, distributorRanking, FROZEN_WARNING, verificationStatus, FreezeInput } from "./supplyChain";

describe("supply-chain evidence",()=>{
  it("seeds 100 batches and 20 distinct serials with complete routes",()=>{
    const {ids,scans}=demoChain();expect(ids.filter(id=>id.kind==="BATCH")).toHaveLength(100);
    expect(ids.filter(id=>id.kind==="SERIAL")).toHaveLength(20);expect(new Set(ids.map(id=>id.identifier)).size).toBe(120);
    expect(ids.every(id=>id.originPlant&&id.distributorName&&id.authorizedCity&&id.authorizedState)).toBe(true);
    expect(scans).toHaveLength(120);
  });
  it("prioritizes a regulator hold over authorized routes and counterfeit flags",()=>{
    const entry={...demoChain().ids[0],frozen:true};
    expect(verificationStatus(entry,{state:entry.authorizedState,city:entry.authorizedCity,counterfeit:false})).toBe(FROZEN_WARNING);
    expect(verificationStatus(entry,{state:"Delhi",city:"New Delhi",counterfeit:true})).toBe(FROZEN_WARNING);
  });
  it("does not inflate distributor leak rates with repeated scans of one ID",()=>{
    const {ids,scans}=demoChain(), entry=ids[0], scan=scans[0];
    const ranked=distributorRanking([entry],[scan,{...scan,id:"repeat"}])[0];
    expect(ranked.diversions).toBe(1);expect(ranked.rate).toBe(100);expect(ranked.counterfeit).toBe(1);
  });
  it("requires a freeze reason and rejects client-supplied ownership",()=>{
    const entry=demoChain().ids[0];expect(FreezeInput.safeParse({id:entry.id,expectedVersion:0,frozen:true,reason:""}).success).toBe(false);
    expect(FreezeInput.safeParse({id:entry.id,expectedVersion:0,frozen:true,reason:"Investigation",manufacturerId:"forged"}).success).toBe(false);
  });
});

describe("atomic Supabase supply-chain operations",()=>{
  let db:PGlite;
  const manufacturer="11111111-1111-4111-8111-111111111111", inspector="22222222-2222-4222-8222-222222222222",customer="33333333-3333-4333-8333-333333333333",other="44444444-4444-4444-8444-444444444444";
  const scalar=async(sql:string,args:unknown[]=[])=> (await db.query<{value:any}>(sql,args)).rows[0]?.value;
  beforeAll(async()=>{
    db=new PGlite();
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
      create schema auth;create schema storage;create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table storage.buckets(id text primary key,name text,public boolean);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
      alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql immutable as $$select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1]$$;
      grant usage on schema public,auth,storage to anon,authenticated,service_role;create publication supabase_realtime;`);
    const directory=resolve(process.cwd(),"supabase/migrations");
    for(const name of (await readdir(directory)).filter(name=>name.endsWith(".sql")).sort())await db.exec(await readFile(resolve(directory,name),"utf8"));
    await db.query("insert into auth.users(id) values($1),($2),($3),($4)",[manufacturer,inspector,customer,other]);
    await db.query("insert into profiles(id,role) values($1,'manufacturer'),($2,'inspector'),($3,'customer'),($4,'manufacturer') on conflict(id) do update set role=excluded.role",[manufacturer,inspector,customer,other]);
  },30000);
  afterAll(async()=>{await db?.close();});
  it("freezes a demo ID, returns its live hold on a scan, and deduplicates retries",async()=>{
    const entry=demoChain().ids[0];
    const frozen=await scalar("select ll_freeze_chain_id($1,'inspector',true,$2,0,true,'Regulator recall investigation',null) as value",[inspector,entry.id]);
    expect(frozen.frozen).toBe(true);expect(frozen.freeze_reason).toContain("Regulator");
    const args=[customer,entry.id,"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"];
    const scan=()=>scalar("select ll_verify_chain_id($1,true,$2,'Karnataka','Bengaluru',$3,false,true) as value",args);
    expect((await scan()).registry.frozen).toBe(true);expect((await scan()).frozen_at_scan).toBe(true);
    expect(await scalar("select count(*)::int as value from supply_chain_scans where actor_id=$1",[customer])).toBe(1);
    await expect(db.query("select ll_freeze_chain_id($1,'inspector',true,$2,0,false,'Release',null)",[inspector,entry.id])).rejects.toMatchObject({code:"40001"});
    await expect(db.query("select ll_freeze_chain_id($1,'manufacturer',true,$2,$3,false,'Release',null)",[manufacturer,entry.id,frozen.version])).rejects.toThrow(/Inspector action/);
    const released=await scalar("select ll_freeze_chain_id($1,'inspector',true,$2,$3,false,'Reviewed and released',null) as value",[inspector,entry.id,frozen.version]);expect(released.frozen).toBe(false);
  });
  it("scopes production ID registration and freeze controls to the manufacturer",async()=>{
    const entry=await scalar("select ll_register_chain_id($1,$2) as value",[manufacturer,{identifier:"SN-TEST",productName:"Test unit",originPlant:"Peenya Plant",distributorName:"Test distributor",authorizedState:"Karnataka",authorizedCity:"Bengaluru"}]);
    await expect(db.query("select ll_freeze_chain_id($1,'manufacturer',false,$2,0,true,'Investigation',null)",[other,entry.id])).rejects.toThrow(/Owned registry/);
    await expect(db.query("select ll_freeze_chain_id($1,'customer',false,$2,0,true,'Investigation',null)",[customer,entry.id])).rejects.toThrow(/role/);
    await expect(db.query("select ll_verify_chain_id($1,false,$2,'Delhi','New Delhi',$3,true,true)",[customer,entry.id,"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"])).rejects.toThrow(/Demo simulation/);
    const held=await scalar("select ll_freeze_chain_id($1,'inspector',false,$2,0,true,'Seizure recorded',true) as value",[inspector,entry.id]);
    await expect(db.query("select ll_freeze_chain_id($1,'inspector',false,$2,$3,false,'Release',null)",[inspector,entry.id,held.version])).rejects.toThrow(/Release seizure/);
    expect(await scalar("select count(*)::int as value from supply_chain_actions where registry_id=$1",[entry.id])).toBe(1);
  });
  it("saves batch routes atomically and keeps the existing dispatch recall status synchronized",async()=>{
    const master=await scalar("insert into product_master_templates(manufacturer_id,brand_name,product_name,published_at,manufacturer_confirmed,batch_format) values($1,'Test','Route test',now(),true,'BATCH-TEST-{NNN}') returning id as value",[manufacturer]);
    const dispatch={batch_numbers:["BATCH-TEST-001","BATCH-TEST-002"],authorized_states:["Karnataka"],manufacture_date:"2026-01-01",expiry_date:"2099-01-01",dispatch_date:"2026-02-01",dispatch_status:"ACTIVE_IN_TRANSIT"};
    const route={originPlant:"Peenya Plant",distributorName:"Deccan Agro Logistics",authorizedState:"Karnataka",authorizedCity:"Bengaluru"};
    expect(await scalar("select ll_save_chain_dispatch($1,$2,$3,$4) as value",[manufacturer,master,dispatch,route])).toBe(2);
    const entry=await scalar("select to_jsonb(c) as value from supply_chain_ids c where identifier='BATCH-TEST-001'");
    expect(entry.origin_plant).toBe("Peenya Plant");expect(entry.authorized_city).toBe("Bengaluru");
    const held=await scalar("select ll_freeze_chain_id($1,'manufacturer',false,$2,$3,true,'Dispatch investigation',null) as value",[manufacturer,entry.id,entry.version]);
    expect(await scalar("select dispatch_status as value from manufacturer_batches where id=$1",[entry.batch_registry_id])).toBe("RECALLED");
    await scalar("select ll_freeze_chain_id($1,'manufacturer',false,$2,$3,false,'Reviewed and released',null) as value",[manufacturer,entry.id,held.version]);
    expect(await scalar("select dispatch_status as value from manufacturer_batches where id=$1",[entry.batch_registry_id])).toBe("ACTIVE_IN_TRANSIT");
    await expect(db.query("select ll_save_chain_dispatch($1,$2,$3,$4)",[manufacturer,master,{...dispatch,batch_numbers:["BATCH-TEST-003"]},{...route,authorizedState:"Delhi"}])).rejects.toThrow(/destination/);
    expect(await scalar("select count(*)::int as value from manufacturer_batches where batch_number='BATCH-TEST-003'")).toBe(0);
  });
  it("keeps newly registered demo serials available to demo verification without mixing production data",async()=>{
    const entry=await scalar("select ll_register_chain_id($1,$2,true) as value",[manufacturer,{identifier:"SN-DEMO-NEW",productName:"Demo registered unit",originPlant:"Peenya Plant",distributorName:"Metro Luxe Supply",authorizedState:"Karnataka",authorizedCity:"Bengaluru"}]);
    expect(entry.is_demo).toBe(true);
    const result=await scalar("select ll_verify_chain_id($1,true,$2,'Karnataka','Bengaluru',$3,false,true) as value",[customer,entry.id,"cccccccc-cccc-4ccc-8ccc-cccccccccccc"]);
    expect(result.registry.identifier).toBe("SN-DEMO-NEW");
    await expect(db.query("select ll_verify_chain_id($1,false,$2,'Karnataka','Bengaluru',$3,false,false)",[customer,entry.id,"dddddddd-dddd-4ddd-8ddd-dddddddddddd"])).rejects.toThrow(/not available/);
  });
  it("denies direct browser mutations and RPC execution",async()=>{
    await db.exec(`set role authenticated`);
    try{await expect(db.exec("update supply_chain_ids set frozen=false")).rejects.toThrow(/permission denied/);
      await expect(db.query("select ll_freeze_chain_id($1,'inspector',true,$2,0,false,'Release',null)",[inspector,demoChain().ids[0].id])).rejects.toThrow(/permission denied/);
    }finally{await db.exec("reset role");}
  });
  it("atomically replaces shared demo data and clears only the active run", async () => {
    const first = generateDemoRun();
    const customProducts = [{ name: "Ragi chips", category: "Packaged Food" }];
    const second = generateDemoRun({
      products: customProducts, batchesPerProduct: 2, unitsPerBatch: 100,
      originPlant: "Custom plant, Chennai", authorizedStates: ["Tamil Nadu", "Delhi"],
    });
    const change = (revision: number, action: string, run: ReturnType<typeof generateDemoRun> | null) =>
      scalar("select ll_change_demo_session($1,$2,$3) as value", [revision, action, run]);
    expect(first.products.length).toBeGreaterThanOrEqual(3);
    expect(first.products.length).toBeLessThanOrEqual(4);
    expect(first.batches.every(batch => batch.unit_count >= 50 && batch.unit_count <= 100)).toBe(true);
    expect(first.scans[0].scan_state).not.toBe(first.batches[0].authorized_state);

    expect((await change(0, "start", first)).run_id).toBe(first.runId);
    await expect(change(0, "end", null)).rejects.toMatchObject({ code: "40001" });
    const batch = first.batches[0];
    await scalar("select ll_freeze_chain_id($1,'inspector',true,$2,0,true,'Demo recall',null) as value", [inspector, batch.id]);
    const report = "cc111111-1111-4111-8111-111111111111";
    expect(await scalar("select ll_report_demo_stock($1,$2,$3,'Delhi','New Delhi') as value", [first.runId, batch.id, report])).toBe(report);
    expect(await scalar("select revision as value from demo_session_signal")).toBe(2);
    expect(await change(2, "regenerate", second)).toMatchObject({ run_id: second.runId, products: customProducts });
    expect(second.batches).toHaveLength(2);
    expect(second.batches.map(batch => batch.authorized_state)).toEqual(["Tamil Nadu", "Delhi"]);
    expect(second.batches.every(batch => batch.unit_count === 100 && batch.origin_plant === "Custom plant, Chennai")).toBe(true);
    expect(await scalar("select count(*)::int as value from supply_chain_ids where demo_run_id=$1", [first.runId])).toBe(0);
    expect(await scalar("select count(*)::int as value from supply_chain_scans where registry_id=$1", [batch.id])).toBe(0);
    expect(await scalar("select count(*)::int as value from supply_chain_actions where registry_id=$1", [batch.id])).toBe(0);
    const ended = await change(3, "end", null);
    expect(ended.run_id).toBeNull();
    expect(ended.complaints).toEqual([]);
    expect(await scalar("select count(*)::int as value from supply_chain_ids where demo_run_id is not null")).toBe(0);
    expect(await scalar("select count(*)::int as value from supply_chain_ids where id=$1", [demoChain().ids[0].id])).toBe(1);
  });

});
