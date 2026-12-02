/** Compatible field contracts shared by the new evidence views and existing scans. */
export interface Field { id: string; key: string; value: string | null; unit: string | null; confidence: number | null; status: string; source_asset_id?: string | null; bounding_box?: number[] | null; }
export interface Photo { id: string; panel: string; url: string | null; }
