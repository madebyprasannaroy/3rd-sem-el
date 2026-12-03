export type DemoRun = {
  active: boolean;
  revision: number;
  runId: string | null;
  generatedAt: string | null;
  products: { name: string; category: string }[];
  complaints: { id: string; batch: string; product?: string; state: string; city: string; issue: string; severity?: string; description?: string; timestamp?: string }[];
};

export type DemoRunConfig = {
  products: { name: string; category: string }[];
  batchesPerProduct: number;
  unitsPerBatch: number;
  originPlant: string;
  authorizedStates: string[];
};
