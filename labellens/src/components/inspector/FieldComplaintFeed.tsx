"use client";

export type FieldComplaint = {
  id: string; product: string; batch: string; state: string; city: string;
  category: string; description: string; severity: string; timestamp: string; status: string;
};

const reportTitle = "Legal Metrology & Food Safety Complaints Report";
const formatDate = (date: string) => date ? new Date(date).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Not recorded";

export function printComplaints(items: FieldComplaint[], scope: string, report: Window) {
  // Build the report with text nodes so user submissions cannot insert markup.
  const doc = report.document;
  doc.title = reportTitle;
  const style = doc.createElement("style");
  style.textContent = "body{font:14px system-ui;color:#172033;max-width:900px;margin:2rem auto;padding:0 1rem}article{border-top:1px solid #999;padding:.75rem 0;overflow-wrap:anywhere;break-inside:avoid}p{white-space:pre-wrap}@media print{body{margin:0}button{display:none}}";
  doc.head.append(style);
  function add(parent: HTMLElement, tag: string, text: string) {
    const node = doc.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  add(doc.body, "h1", reportTitle);
  add(doc.body, "p", `${scope} · ${items.length} complaints · ${formatDate(new Date().toISOString())} IST`);
  for (const item of items) {
    const article = doc.createElement("article");
    doc.body.append(article);
    add(article, "h2", item.product || "Product not recorded");
    add(article, "p", `${item.category} · ${item.severity} severity`);
    add(article, "p", `Complaint ID: ${item.id}\nBatch / Serial ID: ${item.batch || "Not recorded"} · ${item.status}\nLocation: ${[item.city,item.state].filter(Boolean).join(", ") || "Not recorded"}\nReported: ${formatDate(item.timestamp)} IST`);
    add(article, "p", item.description || "No description recorded.");
  }
  add(doc.body, "button", "Print / Save as PDF").onclick = () => report.print();
  report.focus();
  report.print();
}

export default function FieldComplaintFeed({ items, onExport, busy = false, error }: {
  items: FieldComplaint[]; onExport: () => void; busy?: boolean; error?: string;
}) {
  return <section className="chain-panel field-complaints">
    <div className="chain-heading">
      <h3>Field Complaints &amp; Product Issues</h3>
      <button type="button" disabled={busy} onClick={onExport}>Download Complaints (PDF)</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {items.length ? <ul>{items.map(item => <li key={item.id}>
      <div className="row"><strong>{item.product || "Product not recorded"}</strong>
        <span className={`status-tag ${item.severity === "Critical" ? "status-violation" : "status-warning"}`}>{item.severity}</span>
      </div>
      <p>{item.category} · <code>{item.batch || "Batch / serial not recorded"}</code></p>
      <p>{[item.city,item.state].filter(Boolean).join(", ")} · <time dateTime={item.timestamp}>{formatDate(item.timestamp)}</time></p>
      <p>{item.description}</p>
    </li>)}</ul> : <p>No active complaints in this view.</p>}
  </section>;
}
