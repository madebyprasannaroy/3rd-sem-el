import type { LabelEvidence } from "./types";
import { nutritionAnalysis } from "./analysis";

export function answerLabelQuestion(question:string,e:LabelEvidence) {
  const q=question.toLowerCase(),n=nutritionAnalysis(e);
  let keys:(keyof LabelEvidence)[];
  let answer:string;
  if(/allergen|allerg/.test(q)){keys=["allergens","ingredients"];answer=e.allergens?`Printed allergen declaration: ${e.allergens}.`:"No readable allergen declaration. Do not infer that the product is allergen-free.";}
  else if(/sugar|sweet|teaspoon/.test(q)){keys=["sugar","addedSugar","ingredients","basis","servingSize"];answer=`Total sugar: ${e.sugar||"unknown"}${n.totalTeaspoons==null?"":` (approximately ${n.totalTeaspoons.toFixed(1)} teaspoons)`}. Added sugar: ${e.addedSugar||"unknown"}. Basis: ${e.basis}${e.basis==="serving"?` (${e.servingSize||"size unknown"})`:""}. Ingredient aliases: ${n.aliases.join(", ")||"none detected"}. Alias names do not quantify grams.`;}
  else if(/salt|sodium/.test(q)){keys=["sodium","basis","servingSize"];answer=n.sodium==null?"Sodium is unreadable; capture the nutrition panel.":`${n.sodium} mg sodium is approximately ${n.salt!.toFixed(2)} g salt equivalent, per the declared ${e.basis} basis. Sodium and salt are different quantities.`;}
  else if(/oil|fat|ingredient|palm|additive/.test(q)){keys=["ingredients","saturatedFat","transFat"];answer=`Ingredients: ${e.ingredients||"not captured"}. Saturated fat: ${e.saturatedFat||"unknown"}; trans fat: ${e.transFat||"unknown"}. Processing indicators: ${n.additives.join(", ")||"none detected"}. These do not establish food safety or an official NOVA class.`;}
  else if(/grade|score|health/.test(q)){keys=["sugar","sodium","saturatedFat","transFat","basis","ingredients"];answer=n.explanation;}
  else{keys=["productName","batch","fssai","mrp","manufacture","expiry","countryOfOrigin"];answer="These are the captured declarations. Check every value against the source image; this assistant explains label facts and cannot certify authenticity or offer medical or legal advice.";}
  return {answer,citations:keys.filter(k=>e[k]).map(key=>({key,value:e[key]!}))};
}

export function nutritionComparison(e:LabelEvidence) {
  const n=nutritionAnalysis(e);
  if(n.factor==null||n.invalid)return null;
  return {sugar:n.total==null?null:n.total*n.factor,sodium:n.sodium==null?null:n.sodium*n.factor,saturated:n.saturated==null?null:n.saturated*n.factor,energy: e.energy && /^\d+(?:\.\d+)?\s*kcal$/i.test(e.energy)?parseFloat(e.energy)*n.factor:null};
}
export function nutrientDifference(local:number|null,remote:unknown) {
  return local!=null&&typeof remote==="number"&&Number.isFinite(remote)?local-remote:null;
}
