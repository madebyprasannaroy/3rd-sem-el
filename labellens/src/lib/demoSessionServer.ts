import { randomInt, randomUUID } from "node:crypto";
import type { DemoRun, DemoRunConfig } from "./demoSession";

const catalog = ["Millet crackers", "Mango nectar", "Roasted peanuts", "Masala oats",
  "Coconut water", "Ginger biscuits", "Tomato chutney", "Cardamom tea", "Rice crisps"];
const routes = [
  ["Karnataka", "Bengaluru", "Deccan Agro Logistics"],
  ["Maharashtra", "Mumbai", "Western Coast Distributors"],
  ["Tamil Nadu", "Chennai", "Southern Retail Corp"],
  ["Delhi", "New Delhi", "Metro Luxe Supply"],
];

const cities: Record<string,string> = { Karnataka:"Bengaluru", Maharashtra:"Mumbai", "Tamil Nadu":"Chennai", Delhi:"New Delhi", Gujarat:"Ahmedabad", Telangana:"Hyderabad", Kerala:"Kochi", "West Bengal":"Kolkata", "Uttar Pradesh":"Lucknow", Rajasthan:"Jaipur" };
const issues = [
  ["Packaging Tampering / Broken Seal", "High", "Customer reported that the retail pack seal appeared broken before purchase."],
  ["Misleading Nutrition / Undeclared High Sugar Content", "Medium", "Customer reports a difference between the displayed nutrition panel and product contents."],
  ["Expired / Overwritten Best-Before Date", "High", "Best-before marking appears overwritten or past the printed date."],
  ["Foreign Particle / Quality Deterioration", "High", "Customer reports a foreign particle and quality change in the opened product."],
  ["Suspected Counterfeit / Unauthorized State Sale", "Critical", "Product was offered outside its assigned destination state; verify the source and dispatch records."],
];

export function generateDemoRun(config?: DemoRunConfig) {
  const runId = randomUUID();
  const pool = [...catalog];
  const products = config?.products ?? Array.from({ length: randomInt(3, 5) }, () => {
    const name = pool.splice(randomInt(pool.length), 1)[0];
    return { name, category: /nectar|water|tea/.test(name) ? "Beverages" : "Packaged Food" };
  });
  const destinations = config && [...new Set(config.authorizedStates)];
  let nextDestination = 0;
  const batches = products.flatMap(product => Array.from({ length: config?.batchesPerProduct ?? randomInt(5, 11) }, () => {
    const state = destinations?.length ? destinations[nextDestination++ % destinations.length] : routes[randomInt(routes.length)][0];
    const route = routes.find(item => item[0] === state);
    const city = cities[state] ?? route?.[1] ?? "City not specified";
    const distributor = route?.[2] ?? "Regional Authorized Distributor";
    return {
      id: randomUUID(), identifier: "BATCH-" + randomUUID().toUpperCase(), product_name: product.name,
      origin_plant: config?.originPlant ?? "Peenya Plant, Bengaluru, Karnataka", distributor_name: distributor,
      authorized_state: state, authorized_city: city, unit_count: config?.unitsPerBatch ?? randomInt(50, 101),
    };
  }));

  const scans = batches.map((batch, index) => {
    const otherRoutes = routes.filter(([state]) => state !== batch.authorized_state);
    const [state, city] = index === 0 || randomInt(4) === 0
      ? otherRoutes[randomInt(otherRoutes.length)]
      : [batch.authorized_state, batch.authorized_city];
    return { registry_id: batch.id, scan_state: state, scan_city: city, counterfeit: index === 0 || randomInt(8) === 0 };
  });
  const complaints = scans.flatMap((scan, index) => {
    if (index >= issues.length && randomInt(6) !== 0) return [];
    const issueIndex = index === 0 ? issues.length - 1 : (index - 1) % issues.length;
    const [issue, severity, description] = issues[issueIndex === issues.length - 1 && scan.scan_state === batches[index].authorized_state ? 0 : issueIndex];
    return [{ id: randomUUID(), batch: batches[index].identifier, product: batches[index].product_name,
      state: scan.scan_state, city: scan.scan_city, issue, severity, description, timestamp: new Date().toISOString() }];
  });

  return { runId, products, batches, scans, complaints };
}

export function serializeDemoRun(row: {
  revision: number; run_id: string | null; generated_at: string | null;
  products: (DemoRun["products"][number] | string)[]; complaints: DemoRun["complaints"];
}): DemoRun {
  return {
    active: Boolean(row.run_id), revision: row.revision, runId: row.run_id,
    generatedAt: row.generated_at,
    products: row.products.map(product => typeof product === "string" ? {name:product,category:"Product"} : product),
    complaints: row.complaints,
  };
}
