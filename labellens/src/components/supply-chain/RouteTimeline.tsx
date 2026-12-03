import type { ChainId, ChainScan } from "@/lib/supplyChain";
import { isDiverted } from "@/lib/supplyChain";
export default function RouteTimeline({entry,scan}:{entry:ChainId;scan?:Pick<ChainScan,"city"|"state">}){
  const leak=scan&&isDiverted(entry,scan);
  return <div className="chain-route"><h3>Chain-of-Custody Route Timeline</h3><ol aria-label="Factory origin to distributor to scan location">
    <li><span aria-hidden="true">1</span><div><strong>Factory Origin</strong><p>{entry.originPlant}</p><small>{entry.originProof}</small></div></li>
    <li><span aria-hidden="true">2</span><div><strong>Authorized Distributor &amp; State</strong><p>{entry.distributorName}</p><p>{entry.authorizedCity||"City not recorded"}, {entry.authorizedState}</p></div></li>
    <li className={leak?"chain-leak":""}><span aria-hidden="true">3</span><div><strong>{leak?"Unauthorized Scan / Leak Location":"Scan Location"}</strong><p>{scan?`${scan.city}, ${scan.state}`:"No field scan recorded"}</p></div></li>
  </ol></div>;
}
