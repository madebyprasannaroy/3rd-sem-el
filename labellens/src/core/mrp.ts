/** Reads an amount from a field already identified as the retail price. */
export function retailPriceAmount(value: string | null | undefined): string | null {
  return value?.trim().match(/^(?:(?:M\.?R\.?P\.?|maximum retail price)\s*[:=–-]?\s*)?(?:(?:₹|Rs\.?|INR)\s*)?(\d[\d,]*(?:\.\d+)?)(?=\s|\/|-|\(|$)/i)?.[1].replaceAll(",", "") ?? null;
}
