/** Never expose upstream HTML (or its parser exception) as an application error. */
export async function readJsonResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let data: unknown;
  try { data = JSON.parse(text); } catch {
    throw new Error(`The server returned ${/^\s*</.test(text) ? "HTML" : "an invalid JSON response"} (HTTP ${response.status}). Refresh the page. If this continues, check the server logs and Supabase project API URL.`);
  }
  if (!response.ok) {
    throw new Error(data && typeof data === "object" && "error" in data ? String(data.error) : `Request failed (HTTP ${response.status}).`);
  }
  return data as T;
}
