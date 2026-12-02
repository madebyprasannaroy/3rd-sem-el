import { z } from "zod";
import { ISSUES, STATES } from "./types";
export const ScanInput = z.object({ state: z.enum(STATES), category:z.string().trim().min(1).max(120).optional(), title: z.string().trim().max(120).default(""), requestId: z.string().uuid() }).strict();
export const ComplaintInput = z.object({
  productName: z.string().trim().min(1).max(120), brand: z.string().trim().min(1).max(120),
  batch: z.string().trim().max(120).default(""), state: z.enum(STATES), city: z.string().trim().min(1).max(120),
  category: z.enum(ISSUES), description: z.string().trim().min(20).max(4000),
  scanId: z.string().uuid().optional(), requestId: z.string().uuid(),
}).strict();
export type ComplaintInputType = z.infer<typeof ComplaintInput>;
export const ReferenceInput = z.object({ scanId: z.string().uuid(), product_name: z.string().trim().min(2).max(120), brand: z.string().trim().min(2).max(120), fssai: z.string().regex(/^\d{14}$/), net_quantity: z.string().regex(/^\d+(?:\.\d+)?\s*(?:g|kg|ml|l)$/i).refine(v => parseFloat(v)>0), batch_prefix: z.string().regex(/^[A-Za-z0-9/-]{2,40}$/), authorized_states: z.array(z.enum(STATES)).min(1).max(36) }).strict();
