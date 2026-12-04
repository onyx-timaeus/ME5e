// Unit tests for ME5e mechanics with minimal Foundry mocks. Run: node utils/n7/test-mechanics.mjs
// Minimal Foundry globals
globalThis.Color = class { constructor(n){this.n=n;} };
Number.isNumeric = v => v!==null && v!=="" && !isNaN(Number(v));
Math.clamp = (v,a,b)=>Math.min(Math.max(v,a),b);
String.prototype.capitalize = function(){ return this[0].toUpperCase()+this.slice(1); };
class F { constructor(o={}){Object.assign(this,o);} }
const fields = { NumberField:F, SchemaField:F, StringField:F, ArrayField:F, BooleanField:F, FilePathField:F, TypedObjectField:F, SetField:F };
globalThis.foundry = { data:{ fields }, abstract:{ DataModel: class { constructor(d){ Object.assign(this,d); } } }, utils:{ getProperty:(o,p)=>p.split('.').reduce((a,k)=>a?.[k],o) } };
globalThis.CONFIG = { DND5E: { damageTypes:{ piercing:{}, force:{}, psychic:{}, necrotic:{}, cold:{}, thunder:{}, radiant:{}, lightning:{} }, spellLevels:{0:"",1:"",2:"",3:"",4:"",5:"",6:"",7:"",8:"",9:""}, maxLevel:20, restTypes:{} } };
// Roll mock: every die shows 5 (so "2d10" = 10), flat bonuses are added.
globalThis.Roll = class { constructor(f){this.f=f;} _t(){ const m=this.f.match(/^(\d+)d\d+(?: \+ (\d+))?$/); this.total=m?Number(m[1])*5+Number(m[2]??0):5; return this; }
  evaluateSync(){ return this._t(); } async evaluate(){ return this._t(); } async toMessage(){ globalThis.__rolls.push(this.f); } };
globalThis.__rolls = [];
globalThis.ChatMessage = { getSpeaker:()=>({}) };
globalThis.game = { i18n:{ localize:k=>k, format:k=>k } };
globalThis.KeyboardManager = { MODIFIER_CODES:new Proxy({},{get:()=>[]}), MODIFIER_KEYS:new Proxy({},{get:()=>""}) };
Array.fromRange = (n,min=0)=>Array.from({length:n},(_,i)=>i+min);
const { bestArmorClass, computeArmor } = await import("../../module/me5e/armor.mjs");
const D = await import("../../module/me5e/defenses.mjs");
const Mods = await import("../../module/me5e/mods.mjs");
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
const bar=(o={})=>({value:2,die:"d8",dice:1,bonus:0,tactical:false,formula:"1d8",...o});
const actor=(o)=>({name:"T",system:{me5e:{barrier:bar(),techArmor:{value:3},shields:{value:10,max:10},...o}},statuses:new Set()});
let damages=[{type:"piercing",value:20,properties:new Set()}]; let opts={ me5e:{ barrierTicks:1 } };
await D.promptBarrier(actor(),damages,opts);
D.onPreCalculateDamage(actor(),damages,opts);
t("Ranged 20: barrier -5, tech armor -3, shields -10 → 2 to HP", damages[0].value===2);
t("Layer updates written", opts.me5e.updates["system.me5e.barrier.value"]===1 && opts.me5e.updates["system.me5e.techArmor.value"]===0 && opts.me5e.updates["system.me5e.shields.value"]===0);
damages=[{type:"piercing",value:20,properties:new Set()}]; opts={ me5e:{ barrierTicks:3 } };
await D.promptBarrier(actor(),damages,opts);
t("Without Tactical Barrier at most 1 tick per hit", opts.me5e.barrier.ticks===1);
damages=[{type:"piercing",value:30,properties:new Set()}]; opts={ me5e:{ barrierTicks:2 } }; __rolls.length=0;
await D.promptBarrier(actor({barrier:bar({tactical:true,dice:2,die:"d10",formula:"2d10"})}),damages,opts);
t("Tactical + Heavy + Improved: 2 ticks → roll 4d10, -20", __rolls[0]==="4d10" && damages[0].value===10 && opts.me5e.barrier.remaining===0);
damages=[{type:"piercing",value:20,properties:new Set()}]; opts={ me5e:{ barrierTicks:0 } };
await D.promptBarrier(actor(),damages,opts);
t("Declining the barrier spends nothing", damages[0].value===20 && !opts.me5e.barrier);
damages=[{type:"force",value:9,properties:new Set(["bypassBarrier"])}]; opts={ me5e:{ barrierTicks:1 } };
await D.promptBarrier(actor(),damages,opts);
t("bypassBarrier damage is not reduced", damages[0].value===9 && !opts.me5e.barrier);
damages=[{value:6}]; opts={};
D.onPreCalculateDamage(actor({barrier:bar({value:0}),techArmor:{value:0}}),damages,opts);
t("Untyped damage (token bar) hits shields", damages[0].value===0 && opts.me5e.updates["system.me5e.shields.value"]===4);
damages=[{type:"poison",value:12,properties:new Set()}]; opts={};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Poison bypasses shields", damages[0].value===12);
damages=[{type:"psychic",value:6,properties:new Set()}]; opts={};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Psychic hits shields", damages[0].value===0);
damages=[{type:"lightning",value:3,properties:new Set()}]; opts={};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Lightning 3 vs 10 shields: doubled, 6 shields lost, no HP", damages[0].value===0 && opts.me5e.updates["system.me5e.shields.value"]===4);
damages=[{type:"lightning",value:8,properties:new Set()}]; opts={};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Lightning 8 vs 10 shields: 16 − 10 = 6, halved → 3 HP", damages[0].value===3 && opts.me5e.updates["system.me5e.shields.value"]===0);
damages=[{type:"necrotic",value:12,properties:new Set(["bypassShields"])}]; opts={};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Warp (bypassShields) skips shields", damages[0].value===12);
damages=[{type:"piercing",value:8,properties:new Set()}];
opts={originatingMessage:{getAssociatedActivity:()=>({type:"attack",attack:{type:{value:"melee",classification:"weapon"}},item:{type:"weapon"}})}};
D.onPreCalculateDamage(actor({barrier:{value:0},techArmor:{value:0}}),damages,opts);
t("Melee weapon attack bypasses shields", damages[0].value===8);

// AC alternatives: natural armor vs worn armor, unarmored-only class armor, conditional bonuses
const abil={dex:{mod:2},con:{mod:3},wis:{mod:2}};
const feat=(me5e)=>({type:"feat",name:"F",flags:{me5e},system:{}});
const ac=(items,armor,extra={})=>bestArmorClass({items,system:{abilities:abil,me5e:{barrier:{value:0}},...extra}},armor);
const noArmor={ac:0,dex:2,pieces:0,light:0,medium:0,heavy:0};
const lightArmor={ac:3,dex:2,pieces:4,light:4,medium:0,heavy:0};
t("Krogan natural armor 12+Con beats bare 10+Dex", ac([feat({naturalArmor:{base:12,mod:"con",unarmored:false}})],noArmor).value===15);
t("Worn armor wins when higher (16 vs natural 15)", ac([feat({naturalArmor:{base:12,mod:"con",unarmored:false}})],{...lightArmor,ac:4}).value===16);
t("Nanite Armor ignored while wearing armor", ac([feat({naturalArmor:{base:15,mod:"con",unarmored:true}})],lightArmor).value===15);
t("Nanite Armor upgrades: highest counts", ac([feat({naturalArmor:{base:12,mod:"con",unarmored:true}}),feat({naturalArmor:{base:15,mod:"con",unarmored:true}})],noArmor).value===18);
t("Void Body: +Wis only in light armor", ac([feat({acBonus:{flat:0,mod:"wis",armor:"light"}})],lightArmor).bonus===2 && ac([feat({acBonus:{flat:0,mod:"wis",armor:"light"}})],noArmor).bonus===0);
t("Improved Barrier +2 only while barrier is up", ac([feat({acBonus:{flat:2,barrier:true}})],noArmor).bonus===0 && ac([feat({acBonus:{flat:2,barrier:true}})],noArmor,{me5e:{barrier:{value:3}}}).bonus===2);

// Mod slots
const wpn=(type,slots,installed=[],props=[])=>({type:"weapon",name:"W",system:{type:{value:type},properties:new Set(props)},flags:{me5e:{modSlots:slots,installedMods:installed}}});
const arm=(placement,type,slots,installed=[])=>({type:"equipment",name:"A",system:{type:{value:type},me5e:{placement}},flags:{me5e:{modSlots:slots,installedMods:installed}}});
const mod=(type,placement,extra={})=>({name:"M",flags:{me5e:{mod:{type,placement,...extra}}}});
t("Weapon mod fits a free ranged slot", Mods.canInstall(wpn("assaultRifle",2),mod("weapon","barrel",{weaponTypes:["assaultRifle"]})).ok);
t("One mod per weapon slot", !Mods.canInstall(wpn("assaultRifle",2,[{slot:"barrel"}]),mod("weapon","barrel")).ok);
t("Weapon slot count is the limit", !Mods.canInstall(wpn("assaultRifle",1,[{slot:"ammo"}]),mod("weapon","barrel")).ok);
t("Melee weapons only take grip/strike", !Mods.canInstall(wpn("melee",2),mod("weapon","barrel")).ok && Mods.canInstall(wpn("melee",2),mod("weapon","strike")).ok);
t("Weapon type restriction (Stunner: pistols & SMGs)", !Mods.canInstall(wpn("shotgun",2),mod("weapon","ammo",{weaponTypes:["heavyPistol","smg"]})).ok);
t("No mods on Special weapons", !Mods.canInstall(wpn("assaultRifle",2,[],["spc"]),mod("weapon","barrel")).ok);
t("Armor mod must match the piece", Mods.canInstall(arm("chest","medium",2),mod("armor","chest")).ok && !Mods.canInstall(arm("chest","medium",2),mod("armor","head")).ok);
t("Body armor takes chest/arms/legs mods", Mods.canInstall(arm("body","heavy",2),mod("armor","legs")).ok);
t("Armor without mod slots refuses mods", !Mods.canInstall(arm("head","light",0),mod("armor","head")).ok);
t("Weapon mods don't go into armor", !Mods.canInstall(arm("chest","light",2),mod("weapon","barrel")).ok);
t("Installed mods add shield capacity", Mods.modShields({flags:{me5e:{installedMods:[{shields:{capacity:5,regen:0}},{shields:{capacity:0,regen:5}}]}}}).capacity===5);

// Mod roll engine
const rec=(name,mechanics,toggle=false,active=!toggle)=>({id:name,name,mechanics,toggle,active});
const gun=(installed,props=[])=>({type:"weapon",system:{properties:new Set(props),uses:{max:10,value:10}},flags:{me5e:{installedMods:installed}},getFlag:()=>null});
const dmg=(item)=>{ const config={subject:{type:"attack",item},rolls:[{parts:["1d8 + 3"],data:{},options:{type:"piercing",types:["piercing"],properties:[]}}]}; const message={data:{flavor:"Damage"}}; Mods.onPreRollDamage(config,{},message); return {config,message}; };
const cryo=rec("Cryo Ammo",[{type:"weapon-augment",damageType:"cold",primes:"cold",notes:[{text:"Movement: 1/2"}],toggle:true}],true);
let r=dmg(gun([cryo]));
t("Toggle mod off: no change on damage", r.config.rolls[0].options.type==="piercing" && !r.config.rolls[0].options.properties.length);
r=dmg(gun([{...cryo,active:true}]));
t("Cryo Ammo on: damage becomes cold, primes cold, note added", r.config.rolls[0].options.type==="cold" && r.config.rolls[0].options.properties.includes("primes:cold") && /Movement/.test(r.message.data.flavor));
r=dmg(gun([rec("Explosive",[{type:"weapon-augment",addDamage:[{dieCount:1,dieType:8,type:"thunder"}],heatConsumption:2}],true,true)]));
t("Explosive Ammo on: extra 1d8 thunder roll", r.config.rolls.length===2 && r.config.rolls[1].parts[0]==="1d8" && r.config.rolls[1].options.type==="thunder");
r=dmg(gun([rec("HVB II",[{type:"attack-augment",rerollIfLessThan:3}])]));
t("High-Velocity Barrel II: reroll 1s and 2s", r.config.rolls[0].parts[0]==="1d8r<3 + 3");
r=dmg(gun([rec("Single Fire",[{type:"attack-augment",dieIncrease:1}])]));
t("Single Fire System: die steps up (d8 → d10)", r.config.rolls[0].parts[0]==="1d10 + 3");
r=dmg(gun([rec("Seeking",[{type:"attack-augment",dieIncrease:-1},{type:"weapon-augment",damageType:"fire"}])]));
t("Die step down (d8 → d6)", r.config.rolls[0].parts[0]==="1d6 + 3");
r=dmg(gun([rec("Cranial",[{type:"attack-augment",addCritDie:1}])]));
t("Cranial Trauma System: +1 crit die", r.config.rolls[0].options.critical?.bonusDice===1);
r=dmg(gun([rec("Phasic",[{type:"weapon-augment",bypassShields:true,hitBonus:-2}],true,true)]));
t("Phasic Ammo on: bypasses shields", r.config.rolls[0].options.properties.includes("bypassShields"));
r=dmg(gun([rec("Warp",[{type:"weapon-augment",damageType:"necrotic",detonates:true,bypassBarrier:true,barrierStrip:2}],true,true)]));
t("Warp Ammo on: necrotic, detonates, bypasses barrier, strips 2 ticks", r.config.rolls[0].options.type==="necrotic" && ["detonates","bypassBarrier","barrierStrip:2"].every(p=>r.config.rolls[0].options.properties.includes(p)));
r=dmg(gun([],["bypassShields"]));
t("Weapon's own Bypass Shields reaches the damage", r.config.rolls[0].options.properties.includes("bypassShields"));
const atkCfg={subject:{item:gun([rec("Phasic",[{type:"weapon-augment",hitBonus:-2}],true,true),rec("Conc",[{type:"attack-augment",crit:19,conditional:true}],true,true)])},rolls:[{parts:["@mod"],options:{}}]};
Mods.onPreRollAttack(atkCfg);
t("Toggle attack mods: -2 to hit, crit on 19", atkCfg.rolls[0].parts.includes("-2") && atkCfg.rolls[0].options.criticalSuccess===19);
const upd={item:[{_id:"w","system.uses.spent":1}]};
Mods.onActivityConsumption({type:"attack",item:{id:"w",type:"weapon",system:{uses:{max:10}},flags:{me5e:{installedMods:[rec("Explosive",[{type:"weapon-augment",heatConsumption:2}],true,true)]}}}},{},{},upd);
t("Explosive Ammo drains 2 heat per attack", upd.item[0]["system.uses.spent"]===2);
// barrier strip in defenses
damages=[{type:"necrotic",value:5,properties:new Set(["barrierStrip:2","bypassBarrier"])}]; opts={};
D.onPreCalculateDamage(actor({barrier:bar({value:3}),techArmor:{value:0},shields:{value:0,max:0}}),damages,opts);
t("Warp hit removes 2 barrier ticks", opts.me5e.updates["system.me5e.barrier.value"]===1);

// Tech points
const tech = new S.TechPointSpellcasting({}, { key:"tech" });

const eng={itemTypes:{class:[{spellcasting:{type:"tech"},identifier:"engineer",system:{levels:5}}]}};
const spells={tech:{value:11}}; tech.prepareSlots(spells,eng,{tech:5});
t("Engineer 5: 11 points, limit 2", spells.tech.max===11 && spells.tech.limit===2);
t("Derived slots: tech1/tech2 usable, higher levels empty", spells.tech1?.value===11 && spells.tech2?.value===5 && spells.tech3?.max===0 && spells.tech9?.max===0);
const multi={itemTypes:{class:[{spellcasting:{type:"tech"},identifier:"engineer",system:{levels:4}},{spellcasting:{type:"tech"},identifier:"infiltrator",system:{levels:5}}]}};
t("Multiclass Eng4/Inf5 → table level 6 → 13 pts, limit 2", JSON.stringify(tech.resolvePool(multi,{tech:4+2}))===JSON.stringify({points:13,limit:2}));
// patch CONFIG for method lookup
CONFIG.DND5E.spellcasting={tech}; const u2={actor:{"system.spells.tech2.value":4}};
S.onActivityConsumption({item:{system:{method:"tech"}},actor:{system:{spells}}},{},{},u2);
t("Casting at 2nd level spends 2 points from the pool", u2.actor["system.spells.tech.value"]===9 && !("system.spells.tech2.value" in u2.actor));
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0);
