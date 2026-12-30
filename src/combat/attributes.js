export const ATTR_KEYS=Object.freeze(['body','reflex','tech','perception','charisma','will']);
export const isAttr=key=>ATTR_KEYS.includes(key);
export function normalizeAttributes(source={},fallback=2){
 return Object.fromEntries(ATTR_KEYS.map(key=>[key,Number.isFinite(source?.[key])?source[key]:fallback]));
}
export function initialAllocation(base, budget, max, proposed){
 const attributes=normalizeAttributes(base);
 if(proposed===undefined||proposed===null)return {attrs:attributes,points:budget};
 if(!proposed||typeof proposed!=='object'||Array.isArray(proposed)||Object.keys(proposed).some(k=>!isAttr(k)))return null;
 let spent=0;
 for(const key of ATTR_KEYS){
  const v=proposed[key];
  if(!Number.isInteger(v)||v<attributes[key]||v>max)return null;
  spent+=v-attributes[key];attributes[key]=v;
 }
 return spent===budget?{attrs:attributes,points:0}:null;
}
