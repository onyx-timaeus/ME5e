// Unit tests for ME5e mechanics with minimal Foundry mocks. Run: node utils/n7/test-mechanics.mjs
// Minimal Foundry globals
globalThis.Color = class { constructor(n){this.n=n;} };
Number.isNumeric = v => v!==null && v!=="" && !isNaN(Number(v));
Math.clamp = (v,a,b)=>Math.min(Math.max(v,a),b);
String.prototype.capitalize = function(){ return this[0].toUpperCase()+this.slice(1); };
class F { constructor(o={}){Object.assign(this,o);} }
const fields = { NumberField:F, SchemaField:F, StringField:F, ArrayField:F, BooleanField:F, FilePathField:F, TypedObjectField:F, SetField:F };
globalThis.foundry = { data:{ fields }, abstract:{ DataModel: class { constructor(d){ Object.assign(this,d); } } }, utils:{ getProperty:(o,p)=>p.split('.').reduce((a,k)=>a?.[k],o) } };
globalThis.CONFIG = { DND5E: { damageTypes:{ piercing:{}, force:{}, psychic:{}, necrotic:{} }, spellLevels:{0:"",1:"",2:"",3:"",4:"",5:"",6:"",7:"",8:"",9:""}, maxLevel:20, restTypes:{} } };
globalThis.Roll = class { constructor(f){this.f=f;} evaluateSync(){ this.total=5; return this; } };
globalThis.game = { i18n:{ localize:k=>k, format:k=>k } };
globalThis.KeyboardManager = { MODIFIER_CODES:new Proxy({},{get:()=>[]}), MODIFIER_KEYS:new Proxy({},{get:()=>""}) };
Array.fromRange = (n,min=0)=>Array.from({length:n},(_,i)=>i+min);
const { computeArmor } = await import("../../module/me5e/armor.mjs");
const D = await import("../../module/me5e/defenses.mjs");
const S = await import("../../module/me5e/spellcasting.mjs");
let pass=0, fail=0; const t=(n,c)=>{ c?pass++:fail++; console.log((c?"✔ ":"✘ ")+n); };

// Armor: heavy chest + medium arms + medium legs + light head, dex +3
const eq=(type,placement)=>({type:"equipment",system:{equipped:true,type:{value:type},me5e:{placement,shields:{capacity:placement==="chest"?5:0,regen:placement==="chest"?5:0}}}});
let a=computeArmor({items:[eq("heavy","chest"),eq("medium","arms"),eq("medium","legs"),eq("light","head")],system:{abilities:{dex:{mod:3}}}});
t("AC pieces heavy chest(3)+med arms(1)+med legs(1)=5", a.ac===5);
t("Heavy piece → no Dex", a.dex===0);
t("1 heavy + 2 medium → Str 13", a.strength===13);
t("Shields from chest 5/5", a.capacity===5 && a.regen===5);
a=computeArmor({items:[eq("medium","body")],system:{abilities:{dex:{mod:4}}}});
t("Medium body armor = chest2+arms1+legs1 = 4, Dex cap 2", a.ac===4 && a.dex===2);
a=computeArmor({items:[eq("light","body")],system:{abilities:{dex:{mod:4}}}});
t("Light body armor = 1 AC, full Dex", a.ac===1 && a.dex===4);

// Damage layering: barrier 2 ticks (1d8=5), tech armor 3, shields 10, ranged 20 piercing
const actor=(o)=>({system:{me5e:{barrier:{value:2,die:"d8"},techArmor:{value:3},shields:{value:10,max:10},...o}},statuses:new Set()});
let damages=[{type:"piercing",value:20,properties:new Set()}]; let opts={};
D.onPreCalculateDamage(actor(),damages,opts);
t("Ranged 20: barrier -5, tech armor -3, shields -10 → 2 to HP", damages[0].value===2);
t("Layer updates written", opts.me5e.updates["system.me5e.barrier.value"]===1 && opts.me5e.updates["system.me5e.techArmor.value"]===0 && opts.me5e.updates["system.me5e.shields.value"]===0);
damages=[{type:"psychic",value:12,properties:new Set()}]; opts={};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Psychic bypasses shields", damages[0].value===12);
damages=[{type:"necrotic",value:12,properties:new Set(["bypassShields"])}]; opts={};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Warp (bypassShields) skips shields", damages[0].value===12);
damages=[{type:"piercing",value:8,properties:new Set()}];
opts={originatingMessage:{getAssociatedActivity:()=>({type:"attack",attack:{type:{value:"melee",classification:"weapon"}},item:{type:"weapon"}})}};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Melee weapon attack bypasses shields", damages[0].value===8);

// Tech points
const tech = new S.TechPointSpellcasting({}, { key:"tech" });

const eng={itemTypes:{class:[{spellcasting:{type:"tech"},identifier:"engineer",system:{levels:5}}]}};
const spells={tech:{value:11}}; tech.prepareSlots(spells,eng,{tech:5});
t("Engineer 5: 11 points, limit 2", spells.tech.max===11 && spells.tech.limit===2);
t("Derived slots tech1/tech2 only", spells.tech1?.value===11 && spells.tech2?.value===5 && !spells.tech3);
const multi={itemTypes:{class:[{spellcasting:{type:"tech"},identifier:"engineer",system:{levels:4}},{spellcasting:{type:"tech"},identifier:"infiltrator",system:{levels:5}}]}};
t("Multiclass Eng4/Inf5 → table level 6 → 13 pts, limit 2", JSON.stringify(tech.resolvePool(multi,{tech:4+2}))===JSON.stringify({points:13,limit:2}));
// patch CONFIG for method lookup
CONFIG.DND5E.spellcasting={tech}; const u2={actor:{"system.spells.tech2.value":4}};
S.onActivityConsumption({item:{system:{method:"tech"}},actor:{system:{spells}}},{},{},u2);
t("Casting at 2nd level spends 2 points from the pool", u2.actor["system.spells.tech.value"]===9 && !("system.spells.tech2.value" in u2.actor));
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0);
