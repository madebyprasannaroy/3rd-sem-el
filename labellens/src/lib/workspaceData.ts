import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readEvidence } from "@/core/customer/evidence";
import { inspectEvidence } from "@/core/customer/inspection";
import type { CustomerRecord, ManufacturerReference } from "@/core/customer/types";
import type { Field, Photo } from "@/repositories/scans";
import { EMPTY_MASTER, type ManufacturerSnapshot, type MasterSpecs, type ManufacturerEvent } from "@/core/manufacturer";
import type { InspectorSnapshot, DispatchMatch, SurveillanceItem, ComplaintProduct, InspectorComplaint } from "@/core/inspector";
import { ApiError, requireData } from "./domainApi";

// Database rows remain server-only. Public response shapes below explicitly
// project published data rather than returning arbitrary database records.
type Row = Record<string, any>;
export async function allRows(db: SupabaseClient, table: string, filters: [string, unknown][] = []): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; ; offset += 1000) {
    let query = db.from(table).select("*").order(table === "scan_reviews" ? "scan_id" : "id").range(offset, offset + 999);
    for (const [key, value] of filters) query = value === null ? query.is(key, null) : query.eq(key, value);
    const page = requireData(await query) ?? [];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}
export const productKey = (name: string, brand: string) => createHash("md5").update(`${name.trim().replace(/\s+/g, " ").toLowerCase()}\x1f${brand.trim().replace(/\s+/g, " ").toLowerCase()}`).digest("hex");
const normalize = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export function reviewFields(fields: Field[], review?: Row, rawText?: string): Field[] {
  const out = [...fields];
  if (review) {
    for (const [key, value] of [["basis", review.basis], ["servingSize", review.serving_size]]) out.push({ id: `review-${key}`, key: `review_${key}`, value: String(value ?? ""), unit: null, confidence: null, status: "uncertain" });
  }
  if (rawText && !out.some(field => field.key.includes("ocr_text"))) {
    (rawText.match(/[\s\S]{1,500}/gu) ?? []).forEach((value, index) => out.push({ id: `raw-${index}`, key: `front_ocr_text_${String(index).padStart(5, "0")}`, value, unit: null, confidence: null, status: "uncertain" }));
  }
  return out;
}
export async function signedPhotos(db: SupabaseClient, assets: Row[]): Promise<Photo[]> {
  return Promise.all(assets.map(async asset => {
    const { data } = await db.storage.from("scan-images").createSignedUrl(asset.storage_key, 600);
    return { id: asset.id, panel: asset.panel, url: data?.signedUrl ?? null };
  }));
}
export async function scanDetail(db: SupabaseClient, id: string, ownerId?: string) {
  let query = db.from("scans").select("*").eq("id", id).is("deleted_at", null);
  if (ownerId) query = query.eq("owner_id", ownerId);
  const scan = requireData(await query.maybeSingle());
  if (!scan) throw new ApiError("Owned scan not found.", 404);
  const [fieldsResult, assetsResult, reviewResult] = await Promise.all([
    db.from("extracted_fields").select("*").eq("scan_id", id).order("updated_at"),
    db.from("image_assets").select("*").eq("scan_id", id).eq("owner_id", scan.owner_id),
    db.from("scan_reviews").select("*").eq("scan_id", id).maybeSingle(),
  ]);
  const review = requireData(reviewResult);
  const assets=requireData(assetsResult)??[];
  const fields = reviewFields((requireData(fieldsResult) ?? []).map(f=>({...f,panel_source:assets.find(a=>a.id===f.source_asset_id)?.panel})), review ?? undefined, scan.extraction_metadata?.rawOcrText);
  return {
    record: { id: scan.id, title: scan.title, status: scan.status, scan_state: scan.scan_state, created_at: scan.created_at, record_type: "customer_scan" as const,
      metadata: { review_confirmed: review?.confirmed === true, review_version: review?.version ?? 0, source_revision: scan.field_revision, record_version:scan.updated_at } },
    fields, photos: await signedPhotos(db, requireData(assetsResult) ?? []),
  };
}
export async function customerRecords(db: SupabaseClient, owner: string): Promise<CustomerRecord[]> {
  const [scans, complaints] = await Promise.all([
    allRows(db, "scans", [["owner_id", owner], ["scan_type", "product"], ["deleted_at", null]]),
    allRows(db, "customer_complaints", [["owner_id", owner]]),
  ]);
  return [...scans.map(s => ({ id: s.id, title: s.title, status: s.status, scan_state: s.scan_state, created_at: s.created_at, record_type: "customer_scan" as const })),
    ...complaints.map(c => ({ id: c.id, title: c.product_name, status: "submitted", scan_state: c.scan_state, created_at: c.created_at, record_type: "customer_complaint" as const }))]
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function publishedReferences(db: SupabaseClient, input: { product: string; brand: string; fssai: string; batch: string }): Promise<ManufacturerReference[]> {
  const masters = (await allRows(db, "product_master_templates", [["manufacturer_confirmed", true]])).filter(t => t.published_at && t.manufacturer_id);
  const selected = masters.filter(t => normalize(input.product) && normalize(input.product) === normalize(t.product_name) ||
    normalize(input.brand) && normalize(input.brand) === normalize(t.brand_name) && (input.fssai === t.expected_fssai_license || input.batch && input.batch.toUpperCase().startsWith(String(t.batch_format ?? "").split("{")[0].toUpperCase()))).slice(0, 50);
  if (!selected.length) return [];
  const batches = requireData(await db.from("manufacturer_batches").select("*").in("product_id", selected.map(t => t.id)).eq("batch_number", input.batch.trim().toUpperCase())) ?? [];
  return selected.map(t => {
    const b = batches.find(x => x.product_id === t.id);
    return { id: t.id, product_name: t.product_name, brand: t.brand_name, fssai: t.expected_fssai_license ?? "", net_quantity: t.golden_extracted_fields?.net_quantity ?? "", batch_prefix: String(t.batch_format ?? "").split("{")[0], authorized_states: t.authorized_states ?? [],
      golden: t.golden_extracted_fields ?? {}, sku: t.sku ?? "", mrp: t.official_mrp == null ? "" : String(t.official_mrp), batch_format: t.batch_format ?? "",
      dispatch: { registry_active: t.registry_required === true, registered: Boolean(b), authorized_states: b?.authorized_states ?? [], status: b?.dispatch_status ?? null, manufacture_date: b?.manufacture_date ?? null, expiry_date: b?.expiry_date ?? null } };
  });
}
function currentEvent(row: Row, batches: Row[]): ManufacturerEvent {
  const b = batches.find(batch => batch.id === row.batch_id);
  if (b?.dispatch_status === "RECALLED") return { ...row, alert_type: "RECALLED_BATCH", details: [...new Set([...row.details, "Registered batch is recalled."])] } as ManufacturerEvent;
  if (b?.expiry_date && b.expiry_date < today()) return { ...row, alert_type: "EXPIRED_BATCH", details: [...new Set([...row.details, "Registered expiry date has passed."])] } as ManufacturerEvent;
  return row as ManufacturerEvent;
}
export async function manufacturerSnapshot(db: SupabaseClient, owner: string): Promise<ManufacturerSnapshot> {
  const [templates, batches, rawEvents] = await Promise.all([
    allRows(db, "product_master_templates", [["manufacturer_id", owner]]), allRows(db, "manufacturer_batches", [["manufacturer_id", owner]]), allRows(db, "manufacturer_field_events", [["manufacturer_id", owner]]),
  ]);
  const events = rawEvents.map(event => currentEvent(event, batches));
  const products = await Promise.all(templates.filter(t => t.published_at).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 200).map(async t => {
    let thumbnail: string | null = null;
    if (t.master_asset_id) {
      const asset = requireData(await db.from("image_assets").select("storage_key").eq("id", t.master_asset_id).eq("owner_id", owner).maybeSingle());
      if (asset) thumbnail = (await db.storage.from("scan-images").createSignedUrl(asset.storage_key, 600)).data?.signedUrl ?? null;
    }
    const metadata: MasterSpecs = { ...EMPTY_MASTER, product_name: t.product_name, brand: t.brand_name, sku: t.sku ?? "", fssai: t.expected_fssai_license ?? "", net_quantity: t.golden_extracted_fields?.net_quantity ?? "", mrp: t.official_mrp == null ? "" : String(t.official_mrp), batch_prefix: String(t.batch_format ?? "").split("{")[0], batch_format: t.batch_format ?? "", authorized_states: t.authorized_states ?? [], master_asset_id: t.master_asset_id ?? "", manufacturer_confirmed: t.manufacturer_confirmed, source_scan_id: t.source_scan_id ?? undefined };
    return { id: t.id, title: t.product_name, status: "completed", created_at: t.created_at, updated_at: t.updated_at, metadata, thumbnail, batch_count: batches.filter(b => b.product_id === t.id).length };
  }));
  return { products, batches: batches.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 1000).map(b => ({ ...b, scan_count: events.filter(e => e.batch_id === b.id && e.event_kind === "FIELD_SCAN").length, flag_count: events.filter(e => e.batch_id === b.id && !["MATCH", "REVIEW_REQUIRED"].includes(e.alert_type)).length })) as ManufacturerSnapshot["batches"], events: events.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 200) };
}
export function dispatchMatches(recordId: string, events: Row[], batches: Row[]): DispatchMatch[] {
  return events.filter(e => e.source_record_id === recordId).map(e => {
    const b = batches.find(item => item.id === e.batch_id);
    const event = currentEvent(e, batches);
    return { batch_id: b?.id ?? null, batch_number: e.batch_number, product_name: e.product_name, authorized_states: b?.authorized_states ?? [], dispatch_status: b?.dispatch_status ?? "UNREGISTERED", state_mismatch: Boolean(b && e.scan_state && !b.authorized_states.includes(e.scan_state)), alert_type: event.alert_type, details: event.details, is_demo: false };
  });
}
const activeCase = (status: string) => !["RESOLVED", "DISMISSED"].includes(status);

export async function activeFieldComplaints(db: SupabaseClient, state?: string) {
  const [complaints, cases, events, batches, registry] = await Promise.all([
    allRows(db, "customer_complaints", state ? [["scan_state", state]] : []),
    allRows(db, "inspector_cases"), allRows(db, "manufacturer_field_events"),
    allRows(db, "manufacturer_batches"), allRows(db, "supply_chain_ids", [["is_demo", false]]),
  ]);
  const casesById = new Map(cases.map(row => [row.id, row]));
  const registryById = new Map(registry.map(row => [row.identifier, row]));
  return complaints.flatMap(c => {
    const decision = casesById.get(c.id);
    const caseStatus = decision?.status ?? "UNRESOLVED";
    if (!activeCase(caseStatus)) return [];
    const matches = dispatchMatches(c.id, events, batches);
    const entry = registryById.get(String(c.batch_number ?? "").trim().toUpperCase());
    const flags = matches.map(match => match.alert_type).filter(flag => !["MATCH", "REVIEW_REQUIRED"].includes(flag));
    if (entry?.frozen) flags.push("FROZEN / RECALLED");
    if (entry?.seized) flags.push("SEIZED");
    if (decision?.confirmed_counterfeit) flags.push("CONFIRMED COUNTERFEIT");
    return [{
      id: c.id as string, product: c.product_name as string, batch: c.batch_number ?? "",
      state: c.scan_state as string, city: c.city as string, category: c.category as string,
      description: c.description as string, timestamp: c.created_at as string,
      severity: decision?.confirmed_counterfeit || entry?.frozen || entry?.seized ? "Critical" :
        flags.length || /tamper|expired|seal|foreign|counterfeit/i.test(c.category) ? "High" : "Medium",
      status: [...new Set(flags)].join(", ").replaceAll("_", " ") || caseStatus.replaceAll("_", " "),
    }];
  }).sort((a,b) => b.timestamp.localeCompare(a.timestamp));
}
export function rankComplaintProducts(complaints: Row[]): ComplaintProduct[] {
  const groups = new Map<string, Row[]>();
  for (const c of complaints) { const key = productKey(c.product_name, c.brand); groups.set(key, [...groups.get(key) ?? [], c]); }
  return [...groups].map(([key, rows]) => {
    const issues = new Map<string, number>(); for (const row of rows) issues.set(row.category, (issues.get(row.category) ?? 0) + 1);
    return { key, name: rows[0].product_name, brand: rows[0].brand, total: rows.length, active: rows.filter(c => activeCase(c.case_status ?? "UNRESOLVED")).length, states: [...new Set(rows.map(c => c.scan_state as string))].sort(), top_issue: [...issues].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "", is_demo: false };
  }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
export async function inspectorSnapshot(db: SupabaseClient): Promise<InspectorSnapshot> {
  const [allScans, profiles, complaints, cases, fields, reviews, events, batches, versions] = await Promise.all([
    allRows(db, "scans", [["scan_type", "product"], ["deleted_at", null]]), allRows(db, "profiles"), allRows(db, "customer_complaints"), allRows(db, "inspector_cases"), allRows(db, "extracted_fields"), allRows(db, "scan_reviews"), allRows(db, "manufacturer_field_events"), allRows(db, "manufacturer_batches"), db.from("inspector_dataset_version").select("version").eq("id", true).single(),
  ]);
  const customerIds = new Set(profiles.filter(p => p.role === "customer").map(p => p.id));
  const scans = allScans.filter(s => customerIds.has(s.owner_id));
  const fieldMap = new Map<string, Field[]>(); for (const f of fields) fieldMap.set(f.scan_id, [...fieldMap.get(f.scan_id) ?? [], f as Field]);
  const decorated: Row[] = complaints.map(c => ({ ...c, case_status: cases.find(k => k.id === c.id)?.status ?? "UNRESOLVED", case: cases.find(k => k.id === c.id) }));
  const scanFeed: SurveillanceItem[] = scans.map(s => {
    const review = reviews.find(r => r.scan_id === s.id); const parsed = readEvidence(reviewFields(fieldMap.get(s.id) ?? [], review, s.extraction_metadata?.rawOcrText), s.title ?? "");
    const report = inspectEvidence(parsed.evidence, review?.confirmed === true, parsed.text);
    return { id: `scan:${s.id}`, source_id: s.id, kind: "SCAN", product_key: productKey(parsed.evidence.productName, parsed.evidence.brand), product_name: parsed.evidence.productName || s.title || "Unidentified product", brand: parsed.evidence.brand, batch_number: parsed.evidence.batch, scan_state: s.scan_state ?? "", city: s.scan_city ?? "", created_at: s.created_at, updated_at: s.updated_at, status: s.status, case_status: null, metrology_status: !review?.confirmed ? "PENDING" : report.summary.failed ? "FAIL" : "PASS", metrology_issues: report.findings.filter(f => f.status === "FAIL").map(f => f.ruleTitle), matches: dispatchMatches(s.id, events, batches), is_demo: false };
  });
  const diverted = scanFeed.filter(s => s.matches.some(m => m.state_mismatch));
  const flagged = scanFeed.filter(s => s.matches.some(m => m.state_mismatch || !["MATCH", "REVIEW_REQUIRED"].includes(m.alert_type)));
  const products = rankComplaintProducts(decorated);
  const states = [...new Set([...decorated.map(c => c.scan_state as string), ...scanFeed.map(s => s.scan_state)].filter(Boolean))].sort().map(state => {
    const local = decorated.filter(c => c.scan_state === state); const ranked = rankComplaintProducts(local);
    return { state, total: local.length, active: local.filter(c => activeCase(c.case_status)).length, top_product: ranked[0]?.name ?? null, diversions: diverted.filter(s => s.scan_state === state).length, products: ranked.slice(0, 20) };
  });
  const hotspot = [...states].sort((a, b) => b.total - a.total || a.state.localeCompare(b.state))[0];
  const flagCounts = new Map<string, { name: string; count: number }>(); for (const s of flagged) { const prev = flagCounts.get(s.product_key); flagCounts.set(s.product_key, { name: s.product_name, count: (prev?.count ?? 0) + 1 }); }
  const topFlag = [...flagCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))[0];
  const complaintFeed: SurveillanceItem[] = decorated.map(c => ({ id: `complaint:${c.id}`, source_id: c.id, kind: "COMPLAINT", product_key: productKey(c.product_name, c.brand), product_name: c.product_name, brand: c.brand, batch_number: c.batch_number, scan_state: c.scan_state, city: c.city, created_at: c.created_at, updated_at: c.case?.updated_at ?? c.updated_at, status: "submitted", case_status: c.case_status, metrology_status: "PENDING", metrology_issues: [], matches: dispatchMatches(c.id, events, batches), is_demo: false }));
  return { version: Number(requireData(versions)?.version ?? 0), demo_loaded: false, kpis: { total_scans: scans.length, diversion_scans: diverted.length, suspect_scans: flagged.length - diverted.length, active_complaints: decorated.filter(c => activeCase(c.case_status)).length, unresolved_complaints: decorated.filter(c => ["UNRESOLVED", "UNDER_INVESTIGATION"].includes(c.case_status) && !c.case?.confirmed_counterfeit).length, verified_counterfeit: decorated.filter(c => activeCase(c.case_status) && c.case?.confirmed_counterfeit).length, hotspot_state: hotspot?.total ? hotspot.state : null, hotspot_count: hotspot?.total ?? 0, top_flagged_product: topFlag?.name ?? null, top_flagged_count: topFlag?.count ?? 0 }, states, products: products.slice(0, 100), feed: [...scanFeed, ...complaintFeed].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 200) };
}
export async function complaintPage(db: SupabaseClient, key: string, state: string | undefined, offset: number) {
  const [all, cases, events, batches] = await Promise.all([allRows(db, "customer_complaints"), allRows(db, "inspector_cases"), allRows(db, "manufacturer_field_events"), allRows(db, "manufacturer_batches")]);
  const selected = all.filter(c => productKey(c.product_name, c.brand) === key && (!state || state === c.scan_state)).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  const items: InspectorComplaint[] = await Promise.all(selected.slice(offset, offset + 20).map(async c => {
    const attached = requireData(await db.from("complaint_assets").select("*").eq("complaint_id", c.id).eq("owner_id", c.owner_id)) ?? [];
    let linked: Row[] = [];
    if (c.source_scan_id) {
      const scan = requireData(await db.from("scans").select("id").eq("id", c.source_scan_id).eq("owner_id", c.owner_id).is("deleted_at", null).maybeSingle());
      if (scan) linked = requireData(await db.from("image_assets").select("*").eq("scan_id", c.source_scan_id).eq("owner_id", c.owner_id)) ?? [];
    }
    return { id: c.id, product_key: key, product_name: c.product_name, brand: c.brand, batch_number: c.batch_number, scan_state: c.scan_state, city: c.city, category: c.category, description: c.description, created_at: c.created_at, is_demo: false, case: cases.find(k => k.id === c.id) as InspectorComplaint["case"] ?? { id: c.id, status: "UNRESOLVED", confirmed_counterfeit: false, note: "", version: 0, updated_at: c.updated_at }, matches: dispatchMatches(c.id, events, batches), photos: await signedPhotos(db, [...attached, ...linked]) };
  }));
  return { items, total: selected.length, nextOffset: offset + 20 < selected.length ? offset + 20 : null };
}
