import { randomInt, randomUUID } from "node:crypto";
import type { DemoRun } from "./demoSession";

const catalog = ["Millet crackers", "Mango nectar", "Roasted peanuts", "Masala oats",
  "Coconut water", "Ginger biscuits", "Tomato chutney", "Cardamom tea", "Rice crisps"];
const routes = [
  ["Karnataka", "Bengaluru", "Deccan Agro Logistics"],
  ["Maharashtra", "Mumbai", "Western Coast Distributors"],
  ["Tamil Nadu", "Chennai", "Southern Retail Corp"],
  ["Delhi", "New Delhi", "Metro Luxe Supply"],
];

export function generateDemoRun() {
  const runId = randomUUID();
  const pool = [...catalog];
  const products = Array.from({ length: randomInt(3, 5) }, () => pool.splice(randomInt(pool.length), 1)[0]);
  const batches = products.flatMap(product => Array.from({ length: randomInt(5, 11) }, () => {
    const [state, city, distributor] = routes[randomInt(routes.length)];
    return {
      id: randomUUID(), identifier: "BATCH-" + randomUUID().toUpperCase(), product_name: product,
      origin_plant: "Peenya Plant, Bengaluru, Karnataka", distributor_name: distributor,
      authorized_state: state, authorized_city: city, unit_count: randomInt(50, 101),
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
    if (index > 1 && randomInt(6) !== 0) return [];
    return [{
      id: randomUUID(), batch: batches[index].identifier, state: scan.scan_state, city: scan.scan_city,
      issue: index % 2 ? "Quality complaint: damaged seal" : "Metrology complaint: net quantity discrepancy",
    }];
  });

  return { runId, products, batches, scans, complaints };
}

export function serializeDemoRun(row: {
  revision: number; run_id: string | null; generated_at: string | null;
  products: DemoRun["products"]; complaints: DemoRun["complaints"];
}): DemoRun {
  return {
    active: Boolean(row.run_id), revision: row.revision, runId: row.run_id,
    generatedAt: row.generated_at, products: row.products, complaints: row.complaints,
  };
}
