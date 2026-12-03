export type DemoRun = {
  active: boolean;
  revision: number;
  runId: string | null;
  generatedAt: string | null;
  products: string[];
  complaints: { id: string; batch: string; state: string; city: string; issue: string }[];
};
