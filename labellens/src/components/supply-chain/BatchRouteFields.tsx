"use client";
import { useChainRegistry } from "./useChainRegistry";
export default function BatchRouteFields({identifier,states}:{identifier?:string;states:string[]}){
  const {snapshot}=useChainRegistry(false,identifier,Boolean(identifier));
  const entry=snapshot.ids[0];
  return <div className="customer-form-grid" key={entry?.id??"new-route"}>
    <label>Factory origin<input name="originPlant" required minLength={2} maxLength={160} defaultValue={entry?.originPlant==="Origin not recorded"?"":entry?.originPlant} placeholder="Plant, city, state"/></label>
    <label>Distributor name<input name="distributorName" required minLength={2} maxLength={160} defaultValue={entry?.distributorName==="Distributor not recorded"?"":entry?.distributorName}/></label>
    <label>Authorized route state<select name="authorizedState" required defaultValue={entry?.authorizedState??states[0]??""}><option value="">Select a destination state</option>{states.map(state=><option key={state}>{state}</option>)}</select></label>
    <label>Authorized route city<input name="authorizedCity" required minLength={2} maxLength={160} defaultValue={entry?.authorizedCity}/></label>
  </div>;
}
