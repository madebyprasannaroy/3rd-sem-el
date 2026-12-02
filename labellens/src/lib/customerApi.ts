import { domainApi } from "./domainApi";
import type { Session } from "./auth";
import type { supabaseAdmin } from "./supabaseServer";
export const customerApi = (action: (session: Session, db: ReturnType<typeof supabaseAdmin>) => Promise<Response>) =>
  domainApi(["customer"], ({session, db}) => action(session, db));
