// Canonical units belong to the metric, never to the source selector.
// Sleep and activity are durations in minutes. Preserve vendor-specific scores.
export const metrics = {
  sleepMinutes: ["Sleep","min",1440], bodyBattery:["Body Battery","/ 100",100],
  stress:["Daily stress","/ 100",100], restingHeartRate:["Resting heart rate","bpm",300],
  steps:["Steps","steps",250000], distanceMeters:["Distance","m",1000000],
  activeCalories:["Active energy","kcal",30000], stepGoal:["Step goal","steps",250000],
  sleepScore:["Sleep score","/ 100",100], readiness:["Readiness","/ 100",100],
  recovery:["Recovery","%",100], strain:["Day strain","/ 21",21],
  oxygen:["Blood oxygen","%",100], hrv:["HRV · RMSSD","ms",1000], sdnn:["HRV · SDNN","ms",1000],
  heartRate:["Heart rate","bpm",300], minHeartRate:["Minimum pulse","bpm",300],
  maxHeartRate:["Peak pulse","bpm",300], sleepHeartRate:["Sleep pulse","bpm",300],
  overnightHrv:["Overnight HRV","ms",1000], wakingRespiration:["Breathing rate","br/min",100],
  sleepRespiration:["Sleep breathing","br/min",100], deepSleepMinutes:["Deep sleep","min",1440],
  lightSleepMinutes:["Light sleep","min",1440], remSleepMinutes:["REM sleep","min",1440],
  awakeSleepMinutes:["Awake time","min",1440], moderateMinutes:["Moderate activity","min",1440],
  vigorousMinutes:["Vigorous activity","min",1440], restMinutes:["Rest","min",1440],
  highStressMinutes:["High stress","min",1440], bodyBatteryHigh:["Battery high","/ 100",100],
  bodyBatteryLow:["Battery low","/ 100",100], bodyBatteryCharged:["Charge","pts",500],
  bodyBatteryDrained:["Drain","pts",500], vo2max:["VO₂ max","ml/kg/min",150],
} as const;
export type Metric = keyof typeof metrics;
export const metricIds = Object.keys(metrics) as Metric[];
export const sources = {
  garmin: ["Garmin Connect", "Choose Atlas Garmin latest.json, a Garmin daily summary, sleep or Body Battery JSON file."],
  apple: ["Apple Watch", "In Apple Health, open your profile and export all health data. Unzip it and choose export.xml, or link a daily Health Auto Export JSON file."],
  android: ["Health Connect", "Choose atlas-health.json from the Atlas Android companion. Select which apps can share data in Health Connect."],
  samsung: ["Galaxy Watch", "Enable Samsung Health sharing in Health Connect, then choose the companion’s atlas-health.json."],
  fitbit: ["Fitbit / Pixel Watch", "Use the Health Connect companion or import a Fitbit sleep, daily activity or resting pulse JSON export."],
  oura: ["Oura Ring", "Import Oura v2 sleep, daily activity, readiness or sleep score JSON. Health Connect snapshots also work."],
  whoop: ["WHOOP", "Choose physiological_cycles.csv, sleeps.csv or a WHOOP v2 recovery, cycle or sleep response."],
  polar: ["Polar", "Choose Polar AccessLink sleep or daily activity JSON, or a Health Connect snapshot."],
  other: ["Other tracker", "Use a Health Connect snapshot or a CSV with date and metric columns, such as date,steps,sleepMinutes."],
} as const;
export type Source = keyof typeof sources;
export type Readings = Partial<Record<Metric, {value:number; day:string; at?:string}>>;
// The phone's aggregate query cutoff is not a measurement timestamp.
export type HealthCapture = { through: string; partial: boolean };
export type ReadingFile = { rows: Readings; capture?: HealthCapture };
export function defaults(source:Source): Metric[] {
  const special:Partial<Record<Source,Metric[]>> = {
    garmin:["bodyBattery","stress"], whoop:["recovery","strain"], oura:["readiness","overnightHrv"],
    apple:["steps","sdnn"], polar:["steps","sleepScore"],
  };
  return ["sleepMinutes", ...(special[source] ?? ["steps","activeCalories"] as Metric[]), "restingHeartRate"];
}
export function displayValue(id:Metric, n?:number, imperial=false) {
  if (n == null) return "—";
  const unit = metrics[id][1];
  if (unit === "min") return Math.floor(Math.round(n)/60) + "h " + Math.round(n)%60 + "m";
  if (unit === "m") return (n/(imperial ? 1609.344 : 1000)).toFixed(2) + (imperial ? " mi" : " km");
  const number = n.toLocaleString(undefined,{maximumFractionDigits:unit==="steps"?0:1});
  return number + (unit === "steps" ? "" : unit === "%" ? "%" : " "+unit);
}
export function localDay(date=new Date()) {
  return new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function dayOf(date:unknown) {
  if (typeof date !== "string" || !/^\d{4}-\d\d-\d\d(?:[T ]|$)/.test(date)) return;
  const day = date.slice(0,10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10)!==day) return;
  return day;
}
function add(out:Readings, key:unknown, raw:unknown, date:unknown, time?:unknown, factor=1) {
  if (typeof key!=="string" || !Object.hasOwn(metrics,key)) return;
  const id = key as Metric;
  if (typeof raw!=="number" && !(typeof raw==="string" && /^\d+(\.\d+)?$/.test(raw.trim()))) return;
  const value = Number(raw)*factor, day = dayOf(date);
  if (!day || !Number.isFinite(value) || value<0 || value>metrics[id][2]) return;
  if (!value && (["bpm","ms","br/min","ml/kg/min"].includes(metrics[id][1]) || id==="oxygen" || id==="stepGoal")) return;
  const at = typeof time==="string" && dayOf(time) && time.length>10 && Number.isFinite(Date.parse(time))
    ? new Date(time).toISOString() : undefined;
  const old = out[id];
  if (!old || day > old.day || day===old.day && (at??"") >= (old.at??"")) out[id]={value,day,at};
}
const garmin:Partial<Record<Metric,string>> = {
  stress:"averageStressLevel",steps:"totalSteps",restingHeartRate:"restingHeartRate",
  distanceMeters:"totalDistanceMeters",stepGoal:"dailyStepGoal",activeCalories:"activeKilocalories",
  minHeartRate:"minHeartRate",maxHeartRate:"maxHeartRate",bodyBatteryHigh:"bodyBatteryHighestValue",
  bodyBatteryLow:"bodyBatteryLowestValue",bodyBatteryCharged:"bodyBatteryChargedValue",
  bodyBatteryDrained:"bodyBatteryDrainedValue",moderateMinutes:"moderateIntensityMinutes",
  vigorousMinutes:"vigorousIntensityMinutes",wakingRespiration:"avgWakingRespirationValue",
};
const whoop:Partial<Record<Metric,string>> = {
  recovery:"Recovery score %", restingHeartRate:"Resting heart rate (bpm)", hrv:"Heart rate variability (ms)",
  oxygen:"Blood oxygen %", strain:"Day Strain", sleepMinutes:"Asleep duration (min)",
  sleepRespiration:"Respiratory rate (rpm)", deepSleepMinutes:"Deep (SWS) duration (min)",
  remSleepMinutes:"REM duration (min)", lightSleepMinutes:"Light sleep duration (min)",
  awakeSleepMinutes:"Awake duration (min)",
};
function csv(out:Readings,text:string,source:Source) {
  const [header,...lines] = text.trim().split(/\r?\n/);
  const fields=(s:string)=>s.split(",").map(f=>f.trim().replace(/^"(.*)"$/,"$1"));
  const keys=fields(header);
  if(keys.length>128 || new Set(keys).size!==keys.length) return;
  for(const line of lines){
    const values=fields(line);
    if(values.length!==keys.length) continue;
    const row=Object.fromEntries(keys.map((k,i)=>[k,values[i]]));
    for (const id of metricIds) add(out,id,row[id],row.date,row.date);
    if(source==="whoop"){
      const day=row["Wake onset"] || row["Cycle start time"];
      for(const [id,col] of Object.entries(whoop)) add(out,id,row[col],day);
    }
  }
}
function list(x:unknown):any[] { return Array.isArray(x)?x:[]; }
function json(out:Readings, root:any, source:Source) {
  if(!root || typeof root!=="object") return;
  if(source==="apple"){
    // Daily, summarized Health Auto Export JSON. Never guess units from the magnitude.
    const fields:Record<string,[Metric,string]>={
      step_count:["steps","count"],resting_heart_rate:["restingHeartRate","count/min"],
      active_energy:["activeCalories","kcal"],heart_rate_variability:["sdnn","ms"],
      respiratory_rate:["wakingRespiration","count/min"],walking_running_distance:["distanceMeters","km"]
    };
    for(const series of list(root.data?.metrics??root.metrics)){
      if(!series || typeof series.name!=="string") continue;
      for(const row of list(series.data)){
        if(!row) continue;
        if(series.name==="sleep_analysis" && series.units==="hr"){
          for(const [id,key] of Object.entries({sleepMinutes:"totalSleep",deepSleepMinutes:"deep",
              lightSleepMinutes:"core",remSleepMinutes:"rem",awakeSleepMinutes:"awake"}))
            add(out,id,row[key],row.sleepEnd??row.date,row.sleepEnd,60);
        }else if(series.name==="walking_running_distance" && series.units==="mi"){
          add(out,"distanceMeters",row.qty,row.date,undefined,1609.344);
        }else if(Object.hasOwn(fields,series.name)){
          const [id,unit]=fields[series.name];
          if(unit===series.units) add(out,id,row.qty,row.date,undefined,unit==="km"?1000:1);
        }
      }
    }
  }
  for(const r of [...list(root.readings),...list(root.details)]) add(out,r?.metric,r?.value,r?.calendarDate,r?.observedAt);
  const rows = Array.isArray(root) ? root : Array.isArray(root.data) ? root.data : Array.isArray(root.records) ? root.records : source==="polar" && Array.isArray(root.nights)?root.nights:[root];
  for(const r of rows){
    if (!r || typeof r!=="object") continue;
    if(source==="garmin"){
      for(const [id,key] of Object.entries(garmin)) add(out,id,r[key],r.calendarDate);
      for(const [id,key] of Object.entries({restMinutes:"restStressDuration",highStressMinutes:"highStressDuration"}))
        add(out,id,r[key],r.calendarDate,undefined,1/60);
      add(out,"restingHeartRate",r.restingHeartRateInBeatsPerMinute,r.calendarDate);
      add(out,"steps",r.steps,r.calendarDate);
      add(out,"distanceMeters",r.distanceInMeters,r.calendarDate);
      const s=r.dailySleepDTO??r;
      add(out,"sleepScore",s.sleepScores?.overall?.value,s.calendarDate);
      add(out,"overnightHrv",r.avgOvernightHrv,s.calendarDate);
      add(out,"sleepRespiration",s.averageRespirationValue,s.calendarDate);
      add(out,"sleepHeartRate",s.avgHeartRate,s.calendarDate);
      for(const [id,key] of Object.entries({sleepMinutes:"sleepTimeSeconds",deepSleepMinutes:"deepSleepSeconds",
        lightSleepMinutes:"lightSleepSeconds",remSleepMinutes:"remSleepSeconds",awakeSleepMinutes:"awakeSleepSeconds"}))
        add(out,id,s[key],s.calendarDate,undefined,1/60);
      for(const p of list(r.bodyBatteryValuesArray)) if(Array.isArray(p) && Number.isFinite(p[0]) && p[0]>1e12 && p[0]<1e13){
        const date=new Date(p[0]);
        add(out,"bodyBattery",p[1],localDay(date),date.toISOString());
      }
    }
    if(source==="fitbit"){
      for(const s of Array.isArray(r.sleep)?r.sleep:[r]) {
        if(!s || s.isMainSleep===false) continue;
        add(out,"sleepMinutes",s.minutesAsleep,s.dateOfSleep,s.endTime);
        for(const [id,stage] of Object.entries({deepSleepMinutes:"deep",lightSleepMinutes:"light",remSleepMinutes:"rem",awakeSleepMinutes:"wake"}))
          add(out,id,s.levels?.summary?.[stage]?.minutes,s.dateOfSleep,s.endTime);
      }
      for(const a of [r,...list(r["activities-heart"])])
        add(out,"restingHeartRate",a?.value?.restingHeartRate??a?.value?.value??a?.restingHeartRate,a?.dateTime??a?.date);
      add(out,"steps",r.summary?.steps,r.date);
      add(out,"activeCalories",r.summary?.activityCalories,r.date);
      for(const s of list(r["activities-steps"])) add(out,"steps",s?.value,s?.dateTime);
    }
    if(source==="oura"){
      const day=r.day;
      add(out,"sleepMinutes",r.total_sleep_duration,day,r.bedtime_end,1/60);
      add(out,"deepSleepMinutes",r.deep_sleep_duration,day,undefined,1/60);
      add(out,"lightSleepMinutes",r.light_sleep_duration,day,undefined,1/60);
      add(out,"remSleepMinutes",r.rem_sleep_duration,day,undefined,1/60);
      add(out,"sleepHeartRate",r.average_heart_rate,day);
      add(out,"overnightHrv",r.average_hrv,day);
      add(out,"sleepRespiration",r.average_breath,day);
      add(out,"readiness",r.readiness?.score,day);
      if(r.contributors?.hrv_balance!=null || r.contributors?.recovery_index!=null) add(out,"readiness",r.score,day);
      if(r.contributors?.total_sleep!=null) add(out,"sleepScore",r.score,day);
      add(out,"steps",r.steps,day);
      add(out,"activeCalories",r.active_calories,day);
      add(out,"oxygen",r.spo2_percentage?.average,day);
    }
    if(source==="whoop" && r.score && r.score_state!=="UNSCORABLE"){
      const s=r.score, day=r.end??r.created_at??r.start;
      add(out,"recovery",s.recovery_score,day,day);
      add(out,"restingHeartRate",s.resting_heart_rate,day,day);
      add(out,"hrv",s.hrv_rmssd_milli,day,day);
      add(out,"oxygen",s.spo2_percentage,day,day);
      if(r.sport_id==null && !r.sport_name) add(out,"strain",s.strain,r.start??day);
      if(s.stage_summary && !r.nap){
        const v=s.stage_summary;
        add(out,"sleepRespiration",s.respiratory_rate,day,day);
        const stages=[v.total_light_sleep_time_milli,v.total_slow_wave_sleep_time_milli,v.total_rem_sleep_time_milli];
        if(stages.every(n=>Number.isFinite(n)&&n>=0)){
          add(out,"sleepMinutes",stages.reduce((a,b)=>a+b,0),day,day,1/60000);
          (["lightSleepMinutes","deepSleepMinutes","remSleepMinutes"] as const).forEach((id,i)=>add(out,id,stages[i],day,day,1/60000));
        }
      }
    }
    if(source==="polar"){
      const day=r.date??r.start_time??r["created"];
      add(out,"steps",r["active-steps"]??r.active_steps??r.steps,day);
      add(out,"activeCalories",r["active-calories"]??r.active_calories,day);
      add(out,"distanceMeters",r["distance-from-steps"]??r.distance_from_steps,day);
      add(out,"sleepScore",r.sleep_score,day);
      const stages=[r.light_sleep,r.deep_sleep,r.rem_sleep];
      if(stages.every(n=>Number.isFinite(n)&&n>=0)){
        add(out,"sleepMinutes",stages.reduce((a,b)=>a+b,0),day,undefined,1/60);
        (["lightSleepMinutes","deepSleepMinutes","remSleepMinutes"] as const).forEach((id,i)=>add(out,id,stages[i],day,undefined,1/60));
      }
    }
  }
}
function checked(out:Readings) {
  if(!Object.keys(out).length) throw Error("No matching dated readings. Check the source and file format.");
  return out;
}
const phoneKeys: readonly Metric[] = [
  "sleepMinutes", "steps", "restingHeartRate", "activeCalories", "distanceMeters", "minHeartRate", "maxHeartRate",
];
const phoneTime = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/;

function phoneFile(root: any, now: number): ReadingFile {
  const invalid = () => Error("Incomplete Atlas Health file. Let the folder finish syncing or export again.");
  const info = root.atlasHealth;
  if (info?.version !== 1) throw Error("Unsupported Atlas Health file. Check your companion and dashboard versions.");
  const { through, partial } = info;
  if (typeof through !== "string" || !phoneTime.test(through) || !dayOf(through) ||
      !Number.isFinite(Date.parse(through)) || typeof partial !== "boolean" ||
      !Array.isArray(root.readings) || !root.readings.length || root.readings.length > phoneKeys.length) throw invalid();
  if (Date.parse(through) > now + 5 * 60000)
    throw Error("This export is ahead of the computer clock. Check both device clocks and export again.");
  const day = through.slice(0, 10);
  const rows: Readings = {};
  for (const row of root.readings) {
    const id = row?.metric as Metric;
    if (!phoneKeys.includes(id) || rows[id] || row.calendarDate !== day || typeof row.value !== "number" ||
        ((id === "steps" || metrics[id][1] === "bpm") && !Number.isInteger(row.value))) throw invalid();
    add(rows, id, row.value, day);
    if (!rows[id]) throw invalid();
  }
  const low = rows.minHeartRate, high = rows.maxHeartRate;
  if (!!low !== !!high || (low && high && low.value > high.value)) throw invalid();
  return { rows, capture: { through, partial } };
}

export function parseReadingFile(text: string, source: Source, now = Date.now()): ReadingFile {
  const out:Readings={};
  if(/^\s*[\[{]/.test(text)){
    let root;
    try{root=JSON.parse(text);}catch{throw Error("Invalid JSON. Choose a complete export.");}
    if (root && Object.hasOwn(root, "atlasHealth")) return phoneFile(root, now);
    json(out,root,source);
  }else csv(out,text,source);
  return {rows: checked(out)};
}
export function parseSnapshot(text: string, source: Source) {
  return parseReadingFile(text, source).rows;
}

// Linked cloud folders can replay older copies under a newer file modification
// time. Explicitly choosing a file in Source still permits restoring an old copy.
export function acceptReadingUpdate(before: ReadingFile, next: ReadingFile, permitted?: Metric[]) {
  if (before.capture) {
    if (!next.capture) throw Error("The linked file changed format. Review it in Source before replacing your totals.");
    const difference = Date.parse(next.capture.through) - Date.parse(before.capture.through);
    if (difference < 0) throw Error("An older phone export arrived. Kept the newer totals. Check folder sync.");
    if (!difference) {
      if (before.capture.partial !== next.capture.partial ||
          (permitted ?? phoneKeys).some(id => before.rows[id]?.value !== next.rows[id]?.value ||
            before.rows[id]?.day !== next.rows[id]?.day))
        throw Error("Two exports have the same cutoff but different totals. Review the file in Source.");
      return false;
    }
  }
  if (permitted && !permitted.some(id => next.rows[id]))
    throw Error("No saved metrics found in this update. Check your file or choose new metrics in Source.");
  return true;
}

export function phoneReadingNote(file: ReadingFile, linked: boolean, now = Date.now()) {
  if (!file.capture) return "";
  const { through, partial } = file.capture;
  const zone = through.endsWith("Z") ? "UTC" : "UTC" + through.slice(19);
  const cutoff = through.slice(0, 10) + " " + through.slice(11, 16) + " " + zone;
  return [
    "Health Connect totals through " + cutoff + ".",
    file.rows.sleepMinutes && "Sleep covers the preceding 24 hours.",
    partial && "Some totals were unavailable.",
    linked && now - Date.parse(through) > 90 * 60000 && "Export over 90 minutes old. Check phone sync.",
  ].filter(Boolean).join(" ");
}

// Apple archives can be much larger than the JS heap. Only retain recent intervals,
// group nights at noon and count one source per daily total to avoid phone/watch duplicates.
export async function appleHealth(file: Blob) {
  const out:Readings={};
  const sums=new Map<string,number>(), sleep=new Map<string,[number,number][]>();
  const series:Record<string,[Metric,string,number]> = {
    RestingHeartRate:["restingHeartRate","count/min",1], HeartRate:["heartRate","count/min",1],
    HeartRateVariabilitySDNN:["sdnn","ms",1], OxygenSaturation:["oxygen","%",100],
    RespiratoryRate:["wakingRespiration","count/min",1], VO2Max:["vo2max","mL/min·kg",1],
    StepCount:["steps","count",1], DistanceWalkingRunning:["distanceMeters","km",1000],
    ActiveEnergyBurned:["activeCalories","kcal",1],
  };
  let newestNight="";
  const record=(tag:string)=>{
    const type=tag.match(/\btype="HK(?:Quantity|Category)TypeIdentifier([a-zA-Z]+)"/)?.[1];
    if(!type || type!=="SleepAnalysis" && !Object.hasOwn(series,type)) return;
    const a=Object.fromEntries(Array.from(tag.matchAll(/ (\w+)="([^"]*)"/g),m=>[m[1],m[2]]));
    const day=dayOf(a.endDate);
    if(!day) return;
    const end=Date.parse(a.endDate);
    if(!Number.isFinite(end)) return;
    if(type==="SleepAnalysis"){
      const start=Date.parse(a.startDate);
      if(!Number.isFinite(start)||end<=start||end-start>86400000||!a.value?.startsWith("HKCategoryValueSleepAnalysisAsleep")) return;
      const night=new Date(Date.parse(day)+(Number(a.endDate.slice(11,13))>=12?86400000:0)).toISOString().slice(0,10);
      if(night<newestNight) return;
      if(night>newestNight){sleep.clear();newestNight=night;}
      const stage=a.value.slice("HKCategoryValueSleepAnalysisAsleep".length);
      for(const id of ["sleepMinutes",({Core:"lightSleepMinutes",Deep:"deepSleepMinutes",REM:"remSleepMinutes"} as Record<string,string>)[stage]]){
        if(!id) continue;
        const segments=sleep.get(id)??[];
        if(segments.length<10000) segments.push([start,end]);
        sleep.set(id,segments);
      }
      return;
    }
    const [id,unit,factor]=series[type];
    const scale=type==="DistanceWalkingRunning" && a.unit==="mi"?1609.344:a.unit===unit?factor:null;
    if(scale==null || !a.value || !Number.isFinite(+a.value)|| +a.value<0) return;
    const n=+a.value*scale;
    if(["steps","distanceMeters","activeCalories"].includes(id)){
      if(out[id] && day<out[id]!.day) return;
      const key=id+day+(a.sourceName??"");
      if(sums.size>100000) throw Error("Too many sources in this file.");
      const total=(sums.get(key)??0)+n;
      sums.set(key,total);
      if(day!==out[id]?.day || total>out[id]!.value) add(out,id,total,day);
    }else add(out,id,n,day,a.endDate);
  };
  const reader=file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let buffer="", bytes=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done) break;
      buffer+=value;
      let pos=0;
      for(;;){
        const i=buffer.indexOf("<Record ",pos);
        if(i<0){ buffer=buffer.slice(-8);break; }
        const end=buffer.indexOf(">",i);
        if(end<0){buffer=buffer.slice(i);break;}
        record(buffer.slice(i,end));pos=end+1;
      }
      if(buffer.length>65536) throw Error("Invalid Apple Health record.");
      bytes+=value.length;
      if(bytes>2000000){await new Promise(r=>setTimeout(r,0));bytes=0;}
    }
  } finally {await reader.cancel();}
  for(const [id,segments] of sleep){
    let last=0,duration=0;
    for(const [start,end] of segments.sort((a,b)=>a[0]-b[0])){
      duration+=Math.max(0,end-Math.max(last,start));last=Math.max(end,last);
    }
    add(out,id,duration/60000,newestNight,new Date(last).toISOString());
  }
  return checked(out);
}
export async function readHealthFile(file:File,source:Source): Promise<ReadingFile> {
  if(/\.xml$/i.test(file.name) && source==="apple") return { rows: await appleHealth(file) };
  if(!/\.(json|csv)$/i.test(file.name) || file.size>16*1024*1024)
    throw Error("Choose JSON or CSV up to 16 MB, or select Apple Watch for export.xml.");
  return parseReadingFile(await file.text(),source);
}
export async function readHealth(file:File,source:Source) {
  return (await readHealthFile(file, source)).rows;
}
