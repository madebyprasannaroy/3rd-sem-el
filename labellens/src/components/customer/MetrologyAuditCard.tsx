import { inspectEvidence, findingStatus } from "@/core/customer/inspection";
import { metrologyAudit } from "@/core/customer/analysis";
import type { LabelEvidence, LabelAnalysis } from "@/core/customer/types";
export function labelAuditRules(evidence: LabelEvidence, confirmed: boolean, rawText?: string, analysis?: LabelAnalysis) {
  const base=metrologyAudit(evidence,confirmed);
  const report=inspectEvidence(evidence,confirmed,rawText);
  const rules=[...base,...report.findings.filter(f=>f.ruleId!=="LM-PC-R6-MRP").map(f=>({name:f.ruleTitle,value:f.checkedValue||"Not captured",status:findingStatus(f),note:`${f.reason} (${f.ruleId})`}))];
  if (!analysis) return rules;
  return [...rules, ...analysis.metrologyChecks.filter(rule=>!/\bmrp\b|batch\s*\/\s*lot/i.test(rule.name) && !rules.some(existing=>existing.name===rule.name))];
}
export default function MetrologyAuditCard({evidence,confirmed,rawText,analysis}:{evidence:LabelEvidence;confirmed:boolean;rawText?:string;analysis?:LabelAnalysis}) {
  const rules=labelAuditRules(evidence,confirmed,rawText,analysis);
  const failure=rules.some(r=>r.status==="VIOLATION"), warnings=!confirmed||rules.some(r=>r.status==="WARNING");
  return <section className="customer-card"><div className="section-kicker">02 / DECLARATION CHECK</div><h2>Legal metrology & food label review</h2><div className={`audit-banner ${failure?"alert-bad":warnings?"alert-warn":"alert-good"}`}>{failure?"LEGAL METROLOGY CHECK: FAIL":warnings?"REVIEW REQUIRED — PASS / FAIL PENDING":"LEGAL METROLOGY CHECK: PASS"}<small>Checks captured declarations only. FSSAI is a separate food-label format check; this is not a legal certification.</small></div><ul className="audit-list">{rules.map(rule=><li key={rule.name}><div className="row"><h3>{rule.name}</h3><span className={`status-tag status-${rule.status.toLowerCase()}`}>{rule.status}</span></div><p className="evidence-value font-mono">{rule.value}</p><p className="muted">{rule.note}</p></li>)}</ul><p className="muted">Missing OCR is a warning until you confirm the captured declarations. Exemptions and product-specific rules require human review; a date being present does not mean the product is in date.</p><a className="source-link" href="https://consumeraffairs.gov.in/public/upload/admin/cmsfiles/whatsnews/FAQs_on_Packaged_Commodities%2C_Rules_2011_whatsnews.pdf" target="_blank" rel="noreferrer">Declaration guidance / Department of Consumer Affairs ↗</a></section>;
}
