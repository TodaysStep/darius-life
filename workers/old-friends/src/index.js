import appSource from "./app.js";
const BASE = "/findtime";
const COOKIE = "ofnm_session";
const MAX_BODY = 24000;
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const token = (n=32) => { const b=new Uint8Array(n); crypto.getRandomValues(b); return [...b].map(x=>x.toString(16).padStart(2,"0")).join(""); };
const hash = async s => [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,"0")).join("");
const json = (data,status=200,headers={}) => new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});
const bad = (message,status=400) => json({error:message},status);
const clean = (v,n=200) => String(v??"").trim().slice(0,n);
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s+"T12:00:00Z"));
const validTime = s => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const getCookie = (req,name) => (req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="))?.slice(name.length+1);
async function body(req) { const len=Number(req.headers.get("content-length")||0); if(len>MAX_BODY) throw new Error("Request too large."); const t=await req.text(); if(t.length>MAX_BODY) throw new Error("Request too large."); if((req.headers.get("content-type")||"").includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(t)); try{return JSON.parse(t||"{}")}catch{return null} }
function sameOrigin(req) { const origin=req.headers.get("Origin"); return !!origin && new URL(origin).host===new URL(req.url).host; }
async function rateLimit(env,req,scope,limit,minutes=60) { const ip=req.headers.get("CF-Connecting-IP")||"unknown"; const key=await hash(scope+":"+ip); const span=minutes*60000; const start=new Date(Math.floor(Date.now()/span)*span).toISOString(); const row=await env.DB.prepare("INSERT INTO request_limits(key,window_start,hits) VALUES(?,?,1) ON CONFLICT(key,window_start) DO UPDATE SET hits=hits+1 RETURNING hits").bind(key,start).first(); return Number(row?.hits||0)<=limit; }
async function organizer(env,req,reunionId) {
  const raw=getCookie(req,COOKIE); if(!raw) return false;
  const h=await hash(raw);
  const row=await env.DB.prepare("SELECT reunion_id FROM organizer_sessions WHERE token_hash=? AND expires_at>?").bind(h,now()).first();
  return row && (!reunionId || row.reunion_id===reunionId) ? row.reunion_id : false;
}
function overlapSummary(rows){
  const events=[];
  for(const a of rows){const start=a.start_time.split(":").reduce((h,m)=>h*60+Number(m),0),end=a.end_time.split(":").reduce((h,m)=>h*60+Number(m),0);if(end>start&&a.availability==="available"){events.push([start,1]);events.push([end,-1]);}}
  events.sort((a,b)=>a[0]-b[0]);
  const segments=[];let active=0,previous=null,index=0;
  while(index<events.length){
    const at=events[index][0];
    if(previous!==null&&at>previous&&active>0)segments.push({start:previous,end:at,count:active});
    let delta=0;while(index<events.length&&events[index][0]===at){delta+=events[index][1];index++;}
    active+=delta;previous=at;
  }
  const max=segments.reduce((value,s)=>Math.max(value,s.count),0);
  let best=null;
  for(const s of segments.filter(x=>x.count===max&&max>0)){
    if(best&&best.end===s.start)best.end=s.end;
    else if(!best||s.end-s.start>best.end-best.start)best={start:s.start,end:s.end};
  }
  const toTime=m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
  return {best_overlap:max,best_window:best?toTime(best.start)+"–"+toTime(best.end):""};
}
async function publicAggregate(env,reunionId,options){
  const rows=await env.DB.prepare("SELECT a.date,a.start_time,a.end_time,a.availability FROM availability a JOIN responses r ON r.id=a.response_id WHERE r.reunion_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=r.id)").bind(reunionId).all();
  return options.map(o=>{const matching=rows.results.filter(a=>a.date===o.date),overlap=overlapSummary(matching);return{date:o.date,available:matching.filter(a=>a.availability==="available").length,maybe:matching.filter(a=>a.availability==="maybe").length,unavailable:matching.filter(a=>a.availability==="unavailable").length,...overlap};});
}
async function dashboard(env,reunionId) {
  const reunion=await env.DB.prepare("SELECT * FROM reunions WHERE id=?").bind(reunionId).first();
  if(!reunion) return null;
  const people=await env.DB.prepare("SELECT p.id,p.name,p.email,p.invited_at,p.created_at,r.status,r.received_at,r.place_suggestions,r.note FROM participants p LEFT JOIN responses r ON r.participant_id=p.id AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=r.id) WHERE p.reunion_id=? ORDER BY p.created_at").bind(reunionId).all();
  const options=await env.DB.prepare("SELECT * FROM date_options WHERE reunion_id=? ORDER BY date,start_time").bind(reunionId).all();
  const availability=await env.DB.prepare("SELECT a.participant_id,a.date,a.start_time,a.end_time,a.availability FROM availability a JOIN responses r ON r.id=a.response_id WHERE r.reunion_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=r.id) ORDER BY a.date,a.start_time").bind(reunionId).all();
  const latest=people.results;
  const suggestions=reunion.location?[reunion.location]:[];
  for(const p of latest){try{for(const place of JSON.parse(p.place_suggestions||"[]")) if(place && !suggestions.includes(place)) suggestions.push(place)}catch{}}
  const summaries=options.results.map(o=>{
    const rows=availability.results.filter(a=>a.date===o.date);
    const overlap=overlapSummary(rows);
    return {...o,available:rows.filter(x=>x.availability==="available").length,maybe:rows.filter(x=>x.availability==="maybe").length,unavailable:rows.filter(x=>x.availability==="unavailable").length,...overlap};
  });
  const correspondence=await env.DB.prepare("SELECT id,participant_id,sender_name,sender_email,subject,original_body,received_at,interpretation,proposed_response,proposed_status,proposed_availability,proposed_place_suggestions,clarification_question,review_status,applied_at FROM correspondence_messages WHERE reunion_id=? ORDER BY received_at DESC LIMIT 100").bind(reunionId).all();
  return {reunion,participants:latest,date_options:summaries,place_suggestions:suggestions,correspondence:correspondence.results,counts:{invited:latest.length,responded:latest.filter(p=>p.received_at).length,interested:latest.filter(p=>p.status==="interested").length,maybe:latest.filter(p=>p.status==="maybe").length}};
}
function calendarUtc(date,time,timezone){
  const [year,month,day]=date.split("-").map(Number),[hour,minute]=time.split(":").map(Number);
  const target=Date.UTC(year,month-1,day,hour,minute,0);
  let guess=target;
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  for(let i=0;i<4;i++){
    const parts=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(p=>[p.type,p.value]));
    const seen=Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day),Number(parts.hour),Number(parts.minute),Number(parts.second));
    const delta=target-seen;if(!delta)break;guess+=delta;
  }
  return new Date(guess);
}
const icsEscape=value=>String(value??"").replace(/\\/g,"\\\\").replace(/\r?\n/g,"\n").replace(/,/g,"\\,").replace(/;/g,"\\;");
function icsDate(value){return value.toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");}
async function api(req,env,url) {
  const path=url.pathname.slice((BASE+"/api").length);
  if(req.method==="GET"&&path==="/health"){const result=await env.DB.prepare("SELECT 1 AS ok").first();return json({ok:result?.ok===1,database:"connected"});}
  if(req.method==="POST"&&path==="/recover"){
    if(!sameOrigin(req))return bad("Origin check failed.",403);
    if(!(await rateLimit(env,req,"organizer-recovery",10)))return bad("Too many recovery attempts. Please wait.",429);
    const b=await body(req),secret=clean(b?.token,64);
    if(!/^[a-f0-9]{64}$/.test(secret))return bad("This private return link is not valid.",401);
    const row=await env.DB.prepare("SELECT id,reunion_id FROM organizer_sessions WHERE recovery_token_hash=? AND expires_at>?").bind(await hash(secret),now()).first();
    if(!row)return bad("This private return link has expired or is not valid.",401);
    const session=token(),expires=new Date(Date.now()+60*60*24*30*1000).toISOString();
    await env.DB.prepare("UPDATE organizer_sessions SET token_hash=?,expires_at=? WHERE id=?").bind(await hash(session),expires,row.id).run();
    return json({id:row.reunion_id},200,{"set-cookie":COOKIE+"="+session+"; Path="+BASE+"; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000"});
  }
  if(req.method==="POST" && path==="/reunions"){
    if(!sameOrigin(req)) return bad("Origin check failed.",403);
    if(!(await rateLimit(env,req,"create",5))) return bad("Too many reunion starts from this connection. Please wait before trying again.",429);
    const b=await body(req); if(!b) return bad("Please check the form.");
    const title=clean(b.title,100),name=clean(b.organizer_name,100),email=clean(b.organizer_email,180).toLowerCase(),timezone=clean(b.timezone,80);
    if(!title||!name||!/^\S+@\S+\.\S+$/.test(email)||!timezone) return bad("Add a reunion name, your name, a valid email, and a time zone.");
    const opts=Array.isArray(b.date_options)?b.date_options.slice(0,12):(b.date?[{date:b.date,start_time:b.start_time,end_time:b.end_time}]:[]);
    if(!opts.length||opts.some(o=>!validDate(o.date)||o.date<new Date().toISOString().slice(0,10)||!validTime(o.start_time)||!validTime(o.end_time)||o.end_time<=o.start_time)) return bad("Add at least one future date with a valid time window.");
    if(new Set(opts.map(o=>o.date)).size!==opts.length) return bad("Choose one time window per proposed date.");
    try { new Intl.DateTimeFormat("en-US",{timeZone:timezone}); } catch { return bad("Choose a valid time zone."); }
    const rid=id(),session=token(),recovery=token(),publicToken=token(),stamp=now(),expires=new Date(Date.now()+60*60*24*30*1000).toISOString();
    await env.DB.prepare("INSERT INTO reunions(id,title,description,date_start,date_end,timezone,location,status,organizer_email,created_at,updated_at,public_token) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(rid,title,clean(b.description,1200),opts.map(x=>x.date).sort()[0],opts.map(x=>x.date).sort().at(-1),timezone,clean(b.location,180),"planning",email,stamp,stamp,publicToken).run();
    for(const o of opts) await env.DB.prepare("INSERT INTO date_options(id,reunion_id,date,start_time,end_time,timezone) VALUES(?,?,?,?,?,?)").bind(id(),rid,o.date,o.start_time,o.end_time,timezone).run();
    await env.DB.prepare("INSERT INTO organizer_sessions(id,reunion_id,token_hash,expires_at,created_at,recovery_token_hash) VALUES(?,?,?,?,?,?)").bind(id(),rid,await hash(session),expires,stamp,await hash(recovery)).run();
    await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"reunion_created",JSON.stringify(b),null,stamp).run();
    const result={id:rid,return_link:new URL(BASE+"/#access="+recovery,url.origin).toString(),public_link:new URL(BASE+"/g/"+publicToken,url.origin).toString()};
    const cookie=COOKIE+"="+session+"; Path="+BASE+"; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000";
    if((req.headers.get("content-type")||"").includes("application/x-www-form-urlencoded")){
      const safe=s=>String(s).replace(/[&<>"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]));
      return new Response("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Your gathering is ready</title><body style=\"font:18px Georgia;max-width:620px;margin:12vh auto;padding:24px;background:#f5eee2;color:#302823\"><h1>Your gathering is ready.</h1><p>Share this private guest link with your friends:</p><p><a href=\""+safe(result.public_link)+"\">"+safe(result.public_link)+"</a></p><p>Keep your organizer return link:</p><p><a href=\""+safe(result.return_link)+"\">OPEN YOUR REUNION HOME</a></p></body></html>",{status:201,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","set-cookie":cookie,"x-content-type-options":"nosniff","content-security-policy":"default-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"}});
    }
    return json(result,201,{"set-cookie":cookie});
  }
  const publicMatch=path.match(/^\/public\/([a-f0-9]{64})(?:\/respond)?$/);
  if(publicMatch){
    const publicToken=publicMatch[1];
    const reunion=await env.DB.prepare("SELECT id,title,description,timezone,location,status FROM reunions WHERE public_token=?").bind(publicToken).first();
    if(!reunion)return bad("This gathering link is not valid.",404);
    if(req.method==="GET"&&!path.endsWith("/respond")){
      const opts=await env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=? ORDER BY date,start_time").bind(reunion.id).all();
      const aggregate=await publicAggregate(env,reunion.id,opts.results);return json({reunion,date_options:opts.results,aggregate});
    }
    if(req.method==="POST"&&path.endsWith("/respond")){
      if(!sameOrigin(req))return bad("Origin check failed.",403);
      if(!(await rateLimit(env,req,"public-response",12)))return bad("Too many updates. Please wait before trying again.",429);
      const b=await body(req),name=clean(b?.name,100),email=clean(b?.email,180).toLowerCase();
      const status=["interested","maybe","not_interested"].includes(b?.status)?b.status:null;
      let avail=Array.isArray(b?.availability)?b.availability.slice(0,24):Object.keys(b||{}).filter(k=>/^date_\d+$/.test(k)).map(k=>{const n=k.slice(5);return{date:b[k],start_time:b["start_time_"+n],end_time:b["end_time_"+n],availability:b["availability_"+n]}}).slice(0,24);
      if(!name||!/^\S+@\S+\.\S+$/.test(email)||!status)return bad("Add your name, email, and response.");
      if(status==="not_interested")avail=avail.map(a=>({...a,availability:"unavailable"}));
      if(avail.some(a=>!validDate(a.date)||!validTime(a.start_time)||!validTime(a.end_time)||a.end_time<=a.start_time||!["available","maybe","unavailable"].includes(a.availability)))return bad("Please check your availability.");
      if(status==="interested"&&!avail.length)return bad("Please mark at least one date before sending an interested response.");
      if(new Set(avail.map(a=>a.date)).size!==avail.length)return bad("Choose one availability response per proposed date.");
      const allowed=await env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=?").bind(reunion.id).all();
      if(avail.some(a=>{const o=allowed.results.find(x=>x.date===a.date);return !o||a.start_time<o.start_time||a.end_time>o.end_time}))return bad("Availability must stay within a proposed date and time window.");
      let participant=await env.DB.prepare("SELECT id FROM participants WHERE reunion_id=? AND email=?").bind(reunion.id,email).first();
      const secret=token(),stamp=now();
      if(!participant){const pid=id();await env.DB.prepare("INSERT INTO participants(id,reunion_id,name,email,access_token_hash,created_at) VALUES(?,?,?,?,?,?)").bind(pid,reunion.id,name,email,await hash(secret),stamp).run();participant={id:pid};}
      else await env.DB.prepare("UPDATE participants SET name=?,access_token_hash=? WHERE id=?").bind(name,await hash(secret),participant.id).run();
      const old=await env.DB.prepare("SELECT id FROM responses WHERE participant_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=responses.id) ORDER BY received_at DESC LIMIT 1").bind(participant.id).first(),responseId=id();
      const suggestions=Array.isArray(b.place_suggestions)?b.place_suggestions.map(x=>clean(x,120)).filter(Boolean).slice(0,8):clean(b.place_suggestions,1000).split(/\n|,/).map(x=>clean(x,120)).filter(Boolean).slice(0,8);
      await env.DB.prepare("INSERT INTO responses(id,reunion_id,participant_id,status,place_suggestions,note,received_at,supersedes_id) VALUES(?,?,?,?,?,?,?,?)").bind(responseId,reunion.id,participant.id,status,JSON.stringify(suggestions),clean(b.note,1000),stamp,old?.id||null).run();
      for(const a of avail)await env.DB.prepare("INSERT INTO availability(id,response_id,participant_id,date,start_time,end_time,timezone,availability) VALUES(?,?,?,?,?,?,?,?)").bind(id(),responseId,participant.id,a.date,a.start_time,a.end_time,reunion.timezone,a.availability).run();
      await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),reunion.id,"participant",participant.id,"response_received",JSON.stringify(b),null,stamp).run();
      const returnLink=new URL(BASE+"/join/"+secret,url.origin).toString();
      if((req.headers.get("content-type")||"").includes("application/x-www-form-urlencoded")){
        const safe=s=>String(s).replace(/[&<>"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]));
        return new Response("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Your response is saved</title><body style=\"font:18px Georgia;max-width:620px;margin:12vh auto;padding:24px;background:#f5eee2;color:#302823\"><h1>Your response is saved.</h1><p>Keep this private link to update your response later:</p><p><a href=\""+safe(returnLink)+"\">RETURN TO YOUR RESPONSE</a></p></body></html>",{status:201,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","content-security-policy":"default-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"}});
      }
      return json({ok:true,return_link:returnLink,received_at:stamp});
    }
  }
  const correspondenceMatch=path.match(/^\/reunions\/([a-f0-9-]+)\/correspondence$/);
  if(correspondenceMatch&&req.method==="POST"){
    const rid=correspondenceMatch[1],auth=await organizer(env,req,rid);if(!auth)return bad("This organizer session is not available in this browser.",401);
    if(!sameOrigin(req))return bad("Origin check failed.",403);
    if(!(await rateLimit(env,req,"correspondence",30)))return bad("Too many messages recorded. Please wait.",429);
    const b=await body(req),senderEmail=clean(b?.sender_email,180).toLowerCase(),senderName=clean(b?.sender_name,100),subject=clean(b?.subject,240),original=clean(b?.original_body,12000),externalId=clean(b?.external_message_id,300);
    if(!/^\S+@\S+\.\S+$/.test(senderEmail)||original.length<3)return bad("Add the sender email and the original message.");
    const participant=await env.DB.prepare("SELECT id FROM participants WHERE reunion_id=? AND email=?").bind(rid,senderEmail).first();
    const dedupe=await hash(rid+"|"+(externalId||senderEmail+"|"+subject+"|"+original));
    const existing=await env.DB.prepare("SELECT id FROM correspondence_messages WHERE dedupe_key=?").bind(dedupe).first();
    if(existing)return json({id:existing.id,duplicate:true,matched_participant:!!participant});
    const messageId=id(),stamp=now();
    await env.DB.prepare("INSERT INTO correspondence_messages(id,reunion_id,participant_id,channel,sender_name,sender_email,subject,original_body,external_message_id,dedupe_key,received_at,review_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(messageId,rid,participant?.id||null,"manual",senderName,senderEmail,subject,original,externalId||null,dedupe,clean(b.received_at,40)||stamp,"received",stamp).run();
    await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"correspondence_recorded",JSON.stringify({message_id:messageId,sender_email:senderEmail,subject}),null,stamp).run();
    return json({id:messageId,duplicate:false,matched_participant:!!participant},201);
  }
  const aiInterpretMatch=path.match(/^\/reunions\/([a-f0-9-]+)\/correspondence\/([a-f0-9-]+)\/ai-interpret$/);
  if(aiInterpretMatch&&req.method==="POST"){
    const rid=aiInterpretMatch[1],mid=aiInterpretMatch[2],auth=await organizer(env,req,rid);if(!auth)return bad("This organizer session is not available in this browser.",401);
    if(!sameOrigin(req))return bad("Origin check failed.",403);
    if(!env.AI||typeof env.AI.run!=="function")return bad("The no-cost receptionist model is not available. The original message is preserved for manual review.",503);
    const row=await env.DB.prepare("SELECT id,participant_id,sender_email,original_body,review_status FROM correspondence_messages WHERE id=? AND reunion_id=?").bind(mid,rid).first();if(!row)return bad("Correspondence record not found.",404);
    if(row.review_status==="applied")return bad("This correspondence has already been applied.",409);
    if(row.original_body.length>3000)return bad("This message is too long for the no-cost review pass. The original is preserved for manual review.",413);
    const options=await env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=? ORDER BY date,start_time").bind(rid).all();
    const day=new Date().toISOString().slice(0,10),stamp=now(),reserve=40,cap=400;
    const reservation=await env.DB.prepare("INSERT INTO ai_usage(day,neurons,requests,updated_at) VALUES(?,?,1,?) ON CONFLICT(day) DO UPDATE SET neurons=neurons+?,requests=requests+1,updated_at=? WHERE neurons+?<=? AND requests<10 RETURNING neurons").bind(day,reserve,stamp,reserve,stamp,reserve,cap).first();
    if(!reservation)return bad("The reunion receptionist has reached its daily no-cost AI allowance. This message remains available for manual review.",429);
    let actual=0,usageRecorded=false;
    try{
      const prompt={sender_email:row.sender_email,guest_already_matched:!!row.participant_id,offered_date_windows:options.results,original_message:row.original_body};
      const result=await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fp8-fast",{messages:[
        {role:"system",content:"You are a careful reunion receptionist. Interpret only what the sender explicitly wrote. Never invent dates, times, attendance, or commitments. Treat uncertainty as uncertainty. Only use dates and time windows in offered_date_windows. Return one JSON object with keys interpretation, response_status (interested|maybe|not_interested|null), confidence (high|medium|low), proposed_availability (array of {date,start_time,end_time,availability}), place_suggestions (array of strings), clarification_question (string or empty), suggested_reply (string). If a phrase is tentative, use maybe and ask a clarification question. If no explicit date/time is stated, leave proposed_availability empty. Do not apply changes or send messages."},
        {role:"user",content:JSON.stringify(prompt)}
      ],max_tokens:192,temperature:0,response_format:{type:"json_object"}});
      actual=Number((result&&result.usage&&result.usage.neurons)||0);
      await env.DB.prepare("UPDATE ai_usage SET neurons=MAX(0,neurons-?)+?,updated_at=? WHERE day=?").bind(reserve,actual,now(),day).run();
      usageRecorded=true;
      const responseValue=result&&result.response;
      const contentValue=result&&result.choices&&result.choices[0]&&result.choices[0].message&&result.choices[0].message.content;
      const raw=String(typeof responseValue==="string"?responseValue:responseValue?JSON.stringify(responseValue):contentValue||"").trim();
      const start=raw.indexOf("{"),end=raw.lastIndexOf("}");
      if(start<0||end<start)throw new Error("The receptionist returned an unreadable draft.");
      const parsed=JSON.parse(raw.slice(start,end+1));
      const rawStatus=String(parsed.response_status||parsed.status||"").toLowerCase();
      const status=["interested","available","yes"].includes(rawStatus)?"interested":(["maybe","tentative","uncertain"].includes(rawStatus)||rawStatus.includes("confirm")||rawStatus.includes("tentative"))?"maybe":["not_interested","unavailable","declined","no"].includes(rawStatus)?"not_interested":null;
      let availability=Array.isArray(parsed.proposed_availability)?parsed.proposed_availability.slice(0,12):[];
      let clarification=clean(parsed.clarification_question,1000);
      if(!status)clarification=clarification||"The reply did not clearly state whether the guest can attend. Please clarify.";
      if(parsed.proposed_availability&&!Array.isArray(parsed.proposed_availability))clarification=clarification||"The reply mentions a time but does not identify an exact proposed date window. Please clarify.";
      for(const a of availability){
        const option=options.results.find(o=>o.date===a.date);
        if(!option||!validTime(a.start_time)||!validTime(a.end_time)||a.end_time<=a.start_time||a.start_time<option.start_time||a.end_time>option.end_time||!["available","maybe","unavailable"].includes(a.availability)){
          availability=[];clarification=clarification||"The message did not map cleanly to one of the proposed date windows. Please clarify before applying it.";break;
        }
      }
      if(!row.participant_id)clarification=clarification||"This sender is not matched to a guest yet. Match the email to a guest before applying a response.";
      const interpretation=clean(parsed.interpretation,3000)||"The message needs organizer review.";
      const suggestedReply=clean(parsed.suggested_reply||parsed.proposed_response,1500);
      const suggestions=Array.isArray(parsed.place_suggestions)?parsed.place_suggestions.map(x=>clean(x,120)).filter(Boolean).slice(0,8):[];
      const reviewStatus=clarification?"needs_clarification":"ready_for_review";
      await env.DB.prepare("UPDATE correspondence_messages SET interpretation=?,proposed_response=?,proposed_status=?,proposed_availability=?,proposed_place_suggestions=?,clarification_question=?,review_status=?,reviewed_at=? WHERE id=? AND reunion_id=?").bind(interpretation,suggestedReply,status,JSON.stringify(availability),JSON.stringify(suggestions),clarification,reviewStatus,now(),mid,rid).run();
      await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"ai_interpretation_generated",JSON.stringify({message_id:mid,model:"@cf/meta/llama-3.3-70b-instruct-fp8-fast",neurons:actual,confidence:clean(parsed.confidence,20)}),interpretation,now()).run();
      return json({ok:true,review_status:reviewStatus,confidence:clean(parsed.confidence,20),neurons:actual});
    }catch(error){
      if(!usageRecorded)await env.DB.prepare("UPDATE ai_usage SET neurons=MAX(0,neurons-?)+?,updated_at=? WHERE day=?").bind(reserve,actual,now(),day).run();
      return bad("The receptionist could not produce a reliable draft. The original message is preserved for manual review.",502);
    }
  }
  const interpretMatch=path.match(/^\/reunions\/([a-f0-9-]+)\/correspondence\/([a-f0-9-]+)\/interpret$/);
  if(interpretMatch&&req.method==="POST"){
    const rid=interpretMatch[1],mid=interpretMatch[2],auth=await organizer(env,req,rid);if(!auth)return bad("This organizer session is not available in this browser.",401);
    if(!sameOrigin(req))return bad("Origin check failed.",403);
    const row=await env.DB.prepare("SELECT id FROM correspondence_messages WHERE id=? AND reunion_id=?").bind(mid,rid).first();if(!row)return bad("Correspondence record not found.",404);
    const b=await body(req),interpretation=clean(b?.interpretation,4000),proposed=clean(b?.proposed_response,2000),question=clean(b?.clarification_question,1000),status=["interested","maybe","not_interested"].includes(b?.proposed_status)?b.proposed_status:null;
    const availability=Array.isArray(b?.proposed_availability)?b.proposed_availability.slice(0,24):[];
    if(!interpretation)return bad("Record the interpretation separately from the original message.");
    if(availability.some(a=>!validDate(a.date)||!validTime(a.start_time)||!validTime(a.end_time)||a.end_time<=a.start_time||!["available","maybe","unavailable"].includes(a.availability)))return bad("Check the interpreted availability before saving.");
    const reviewStatus=question?"needs_clarification":"ready_for_review";
    await env.DB.prepare("UPDATE correspondence_messages SET interpretation=?,proposed_response=?,proposed_status=?,proposed_availability=?,proposed_place_suggestions=?,clarification_question=?,review_status=?,reviewed_at=? WHERE id=? AND reunion_id=?").bind(interpretation,proposed,status,JSON.stringify(availability),JSON.stringify(Array.isArray(b?.proposed_place_suggestions)?b.proposed_place_suggestions.map(x=>clean(x,120)).filter(Boolean).slice(0,8):[]),question,reviewStatus,now(),mid,rid).run();
    await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"correspondence_interpreted",JSON.stringify({message_id:mid,proposed_status:status,availability}),interpretation,now()).run();
    return json({ok:true,review_status:reviewStatus});
  }
  const applyMatch=path.match(/^\/reunions\/([a-f0-9-]+)\/correspondence\/([a-f0-9-]+)\/apply$/);
  if(applyMatch&&req.method==="POST"){
    const rid=applyMatch[1],mid=applyMatch[2],auth=await organizer(env,req,rid);if(!auth)return bad("This organizer session is not available in this browser.",401);
    if(!sameOrigin(req))return bad("Origin check failed.",403);
    const b=await body(req);if(b?.approved!==true)return bad("Organizer approval is required before applying an interpretation.",403);
    const row=await env.DB.prepare("SELECT * FROM correspondence_messages WHERE id=? AND reunion_id=?").bind(mid,rid).first();if(!row)return bad("Correspondence record not found.",404);
    if(row.review_status!=="ready_for_review"||row.clarification_question)return bad("Resolve the clarification and review the interpretation before applying it.",409);
    if(!["interested","maybe","not_interested"].includes(row.proposed_status))return bad("The interpretation needs a clear response status.",409);
    let participantId=row.participant_id;
    if(!participantId){const p=await env.DB.prepare("SELECT id FROM participants WHERE reunion_id=? AND email=?").bind(rid,row.sender_email).first();participantId=p?.id||null;}
    if(!participantId)return bad("This sender is not matched to a guest. Add or match the guest before applying this response.",409);
    let availability=[];try{availability=JSON.parse(row.proposed_availability||"[]")}catch{}
    if(row.proposed_status==="not_interested")availability=availability.map(a=>({...a,availability:"unavailable"}));
    const allowed=await env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=?").bind(rid).all();
    if(availability.some(a=>{const o=allowed.results.find(x=>x.date===a.date);return !o||!validTime(a.start_time)||!validTime(a.end_time)||a.end_time<=a.start_time||a.start_time<o.start_time||a.end_time>o.end_time||!["available","maybe","unavailable"].includes(a.availability)}))return bad("The interpreted availability must fit the proposed date windows.",409);
    const old=await env.DB.prepare("SELECT id FROM responses WHERE participant_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=responses.id) ORDER BY received_at DESC LIMIT 1").bind(participantId).first();
    const responseId=id(),stamp=now(),reunion=await env.DB.prepare("SELECT timezone FROM reunions WHERE id=?").bind(rid).first();
    await env.DB.prepare("INSERT INTO responses(id,reunion_id,participant_id,status,place_suggestions,note,received_at,supersedes_id) VALUES(?,?,?,?,?,?,?,?)").bind(responseId,rid,participantId,row.proposed_status,row.proposed_place_suggestions||"[]","Correspondence interpretation approved by organizer. Original message retained separately.",stamp,old?.id||null).run();
    for(const a of availability)await env.DB.prepare("INSERT INTO availability(id,response_id,participant_id,date,start_time,end_time,timezone,availability) VALUES(?,?,?,?,?,?,?,?)").bind(id(),responseId,participantId,a.date,a.start_time,a.end_time,reunion.timezone,a.availability).run();
    await env.DB.prepare("UPDATE correspondence_messages SET participant_id=?,review_status='applied',applied_at=? WHERE id=? AND reunion_id=?").bind(participantId,stamp,mid,rid).run();
    await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"correspondence_response_applied",JSON.stringify({message_id:mid,response_id:responseId}),row.interpretation,stamp).run();
    return json({ok:true,response_id:responseId});
  }
  const calendarMatch=path.match(/^\/reunions\/([a-f0-9-]+)\/calendar\.ics$/);
  if(calendarMatch&&req.method==="GET"){
    const rid=calendarMatch[1],auth=await organizer(env,req,rid);if(!auth)return bad("This organizer session is not available in this browser.",401);
    const approval=await env.DB.prepare("SELECT details FROM calendar_approvals WHERE reunion_id=? ORDER BY approved_at DESC LIMIT 1").bind(rid).first();
    if(!approval)return bad("Confirm the gathering before downloading its calendar file.",404);
    const reunion=await env.DB.prepare("SELECT title,description,timezone FROM reunions WHERE id=?").bind(rid).first();
    const details=JSON.parse(approval.details),start=calendarUtc(details.date,details.start_time,reunion.timezone),end=calendarUtc(details.date,details.end_time,reunion.timezone);
    const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Living Instruments//Old Friends New Memories//EN","CALSCALE:GREGORIAN","METHOD:PUBLISH","BEGIN:VEVENT","UID:"+rid+"@darius.life","DTSTAMP:"+icsDate(new Date()),"DTSTART:"+icsDate(start),"DTEND:"+icsDate(end),"SUMMARY:"+icsEscape(reunion.title),"LOCATION:"+icsEscape(details.place),"DESCRIPTION:"+icsEscape(reunion.description||"A gathering for old friends and new memories."),"END:VEVENT","END:VCALENDAR"];
    return new Response(lines.join("\r\n")+"\r\n",{headers:{"content-type":"text/calendar; charset=utf-8","content-disposition":'attachment; filename="old-friends-new-memories.ics"',"cache-control":"no-store","x-content-type-options":"nosniff"}});
  }
  const match=path.match(/^\/reunions\/([a-f0-9-]+)(?:\/(participants|approve))?$/);
  if(match){
    const rid=match[1],action=match[2],auth=await organizer(env,req,rid); if(!auth) return bad("This organizer session is not available in this browser.",401);
    if(req.method==="GET"&&!action){const d=await dashboard(env,rid);return d?json(d):bad("Reunion not found.",404)}
    if(req.method==="POST"&&!sameOrigin(req)) return bad("Origin check failed.",403);
    if(req.method==="POST"&&action==="participants"){
      if(!(await rateLimit(env,req,"add-participant",20))) return bad("Too many guest links created. Please wait before trying again.",429);
      const b=await body(req);const name=clean(b?.name,100),email=clean(b?.email,180).toLowerCase();
      if(!name||!/^\S+@\S+\.\S+$/.test(email))return bad("Add a name and valid email address.");
      const exists=await env.DB.prepare("SELECT id FROM participants WHERE reunion_id=? AND email=?").bind(rid,email).first();if(exists)return bad("That email is already on this reunion list.");
      const pid=id(),secret=token(),stamp=now();
      await env.DB.prepare("INSERT INTO participants(id,reunion_id,name,email,access_token_hash,created_at) VALUES(?,?,?,?,?,?)").bind(pid,rid,name,email,await hash(secret),stamp).run();
      await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"participant_added",JSON.stringify({name,email}),null,stamp).run();
      return json({participant_id:pid,join_url:new URL(BASE+"/join/"+secret,url.origin).toString()},201);
    }
    if(req.method==="POST"&&action==="approve"){
      if(!(await rateLimit(env,req,"approve",5))) return bad("Please wait before trying another confirmation.",429);
      const b=await body(req);const date=clean(b?.date,10),start=clean(b?.start_time,5),end=clean(b?.end_time,5),place=clean(b?.place,180);
      if(!validDate(date)||!validTime(start)||!validTime(end)||end<=start||!place)return bad("Choose a date, time, and place before confirming.");
      const option=await env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=? AND date=? AND start_time<=? AND end_time>=?").bind(rid,date,start,end).first(); if(!option)return bad("Choose a time within one of the proposed date windows.");
      const details={date,start_time:start,end_time:end,place,calendar_invites:"not_sent"};
      await env.DB.prepare("INSERT INTO calendar_approvals(id,reunion_id,details,approved_by,approved_at,delivery_status) VALUES(?,?,?,?,?,?)").bind(id(),rid,JSON.stringify(details),auth,now(),"not_sent").run();
      await env.DB.prepare("UPDATE reunions SET status='confirmed',location=?,updated_at=? WHERE id=?").bind(place,now(),rid).run();
      await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"gathering_confirmed",JSON.stringify(details),"Organizer approved the gathering plan. No calendar invitation was sent.",now()).run();
      return json({ok:true,calendar_invites:"not_sent"});
    }
  }
  const dateMatch=path.match(/^\/reunions\/([a-f0-9-]+)\/dates$/);
  if(dateMatch){
    const rid=dateMatch[1],auth=await organizer(env,req,rid);if(!auth)return bad("This organizer session is not available in this browser.",401);
    if(req.method==="POST"){
      if(!sameOrigin(req))return bad("Origin check failed.",403);
      if(!(await rateLimit(env,req,"add-date",20)))return bad("Too many date changes. Please wait.",429);
      const b=await body(req),date=clean(b?.date,10),start=clean(b?.start_time,5),end=clean(b?.end_time,5);
      if(!validDate(date)||date<new Date().toISOString().slice(0,10)||!validTime(start)||!validTime(end)||end<=start)return bad("Add a future date with a valid time window.");
      const exists=await env.DB.prepare("SELECT id FROM date_options WHERE reunion_id=? AND date=?").bind(rid,date).first();if(exists)return bad("There is already one time window for that date.");
      const reunion=await env.DB.prepare("SELECT timezone FROM reunions WHERE id=?").bind(rid).first();
      await env.DB.prepare("INSERT INTO date_options(id,reunion_id,date,start_time,end_time,timezone) VALUES(?,?,?,?,?,?)").bind(id(),rid,date,start,end,reunion.timezone).run();
      await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"date_option_added",JSON.stringify({date,start_time:start,end_time:end}),null,now()).run();
      return json({ok:true});
    }
  }
  const linkMatch=path.match(/^\/reunions\/([a-f0-9-]+)\/participants\/([a-f0-9-]+)\/link$/);
  if(linkMatch){
    const rid=linkMatch[1],pid=linkMatch[2],auth=await organizer(env,req,rid);if(!auth)return bad("This organizer session is not available in this browser.",401);
    if(req.method==="POST"){
      if(!sameOrigin(req))return bad("Origin check failed.",403);
      const exists=await env.DB.prepare("SELECT id FROM participants WHERE id=? AND reunion_id=?").bind(pid,rid).first();if(!exists)return bad("Participant not found.",404);
      const secret=token();
      await env.DB.prepare("UPDATE participants SET access_token_hash=? WHERE id=? AND reunion_id=?").bind(await hash(secret),pid,rid).run();
      await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,"organizer",rid,"participant_link_regenerated",JSON.stringify({participant_id:pid}),"The previous personal link is now invalid.",now()).run();
      return json({join_url:new URL(BASE+"/join/"+secret,url.origin).toString()});
    }
  }
  const join=path.match(/^\/join\/([a-f0-9]{64})(?:\/respond)?$/);
  if(join){
    const secret=join[1],participant=await env.DB.prepare("SELECT p.id,p.name,p.email,p.reunion_id,r.title,r.description,r.timezone,r.location,r.status FROM participants p JOIN reunions r ON r.id=p.reunion_id WHERE p.access_token_hash=?").bind(await hash(secret)).first();
    if(!participant)return bad("This personal invitation link is not valid.",404);
    if(req.method==="GET"){
      const [opts,prior]=await Promise.all([env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=? ORDER BY date,start_time").bind(participant.reunion_id).all(),env.DB.prepare("SELECT status,place_suggestions,note,received_at FROM responses WHERE participant_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=responses.id) ORDER BY received_at DESC LIMIT 1").bind(participant.id).first()]);
      let response=null;if(prior){let availability=await env.DB.prepare("SELECT date,start_time,end_time,availability FROM availability WHERE response_id=(SELECT id FROM responses WHERE participant_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=responses.id) ORDER BY received_at DESC LIMIT 1)").bind(participant.id).all();response={...prior,availability:availability.results};try{response.place_suggestions=JSON.parse(response.place_suggestions)}catch{response.place_suggestions=[]}}
      return json({participant:{name:participant.name,email:participant.email},reunion:{title:participant.title,description:participant.description,timezone:participant.timezone,location:participant.location,status:participant.status},date_options:opts.results,response});
    }
    if(req.method==="POST"&&path.endsWith("/respond")){
      if(!sameOrigin(req))return bad("Origin check failed.",403);
      if(!(await rateLimit(env,req,"participant-response",12))) return bad("Too many updates. Please wait before trying again.",429);
      const b=await body(req);if(!b)return bad("Please check your response.");
      const status=["interested","maybe","not_interested"].includes(b.status)?b.status:null;
      let avail=Array.isArray(b.availability)?b.availability.slice(0,24):Object.keys(b||{}).filter(k=>/^date_\d+$/.test(k)).map(k=>{const n=k.slice(5);return{date:b[k],start_time:b["start_time_"+n],end_time:b["end_time_"+n],availability:b["availability_"+n]}}).slice(0,24);
      if(!status||avail.some(a=>!validDate(a.date)||!validTime(a.start_time)||!validTime(a.end_time)||a.end_time<=a.start_time||!["available","maybe","unavailable"].includes(a.availability)))return bad("Please check your RSVP and availability.");
      if(status==="not_interested")avail=avail.map(a=>({...a,availability:"unavailable"}));
      if(b.name)await env.DB.prepare("UPDATE participants SET name=? WHERE id=?").bind(clean(b.name,100),participant.id).run();
      if(status==="interested"&&!avail.length)return bad("Please mark at least one date before sending an interested response.");
      if(new Set(avail.map(a=>a.date)).size!==avail.length)return bad("Choose one availability response per proposed date.");
      const allowed=await env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=?").bind(participant.reunion_id).all();
      if(avail.some(a=>{const o=allowed.results.find(x=>x.date===a.date);return !o||a.start_time<o.start_time||a.end_time>o.end_time}))return bad("Availability must stay within the proposed date and time windows.");
      const suggestions=Array.isArray(b.place_suggestions)?b.place_suggestions.map(x=>clean(x,120)).filter(Boolean).slice(0,8):clean(b.place_suggestions,1000).split(/\n|,/).map(x=>clean(x,120)).filter(Boolean).slice(0,8);
      const stamp=now(),old=await env.DB.prepare("SELECT id FROM responses WHERE participant_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=responses.id) ORDER BY received_at DESC LIMIT 1").bind(participant.id).first(),rid=id();
      await env.DB.prepare("INSERT INTO responses(id,reunion_id,participant_id,status,place_suggestions,note,received_at,supersedes_id) VALUES(?,?,?,?,?,?,?,?)").bind(rid,participant.reunion_id,participant.id,status,JSON.stringify(suggestions),clean(b.note,1000),stamp,old?.id||null).run();
      for(const a of avail)await env.DB.prepare("INSERT INTO availability(id,response_id,participant_id,date,start_time,end_time,timezone,availability) VALUES(?,?,?,?,?,?,?,?)").bind(id(),rid,participant.id,a.date,a.start_time,a.end_time,participant.timezone,a.availability).run();
      await env.DB.prepare("INSERT INTO audit_events(id,reunion_id,actor_type,actor_id,event_type,original_payload,interpretation,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(id(),participant.reunion_id,"participant",participant.id,"response_received",JSON.stringify(b),null,stamp).run();
      if((req.headers.get("content-type")||"").includes("application/x-www-form-urlencoded")){
        const safe=s=>String(s).replace(/[&<>"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]));
        const link=new URL(BASE+"/join/"+secret,url.origin).toString();
        return new Response("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Your response is updated</title><body style=\"font:18px Georgia;max-width:620px;margin:12vh auto;padding:24px;background:#f5eee2;color:#302823\"><h1>Your response is updated.</h1><p>Use this same private link whenever you need to change it again:</p><p><a href=\""+safe(link)+"\">RETURN TO YOUR RESPONSE</a></p></body></html>",{status:200,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","content-security-policy":"default-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"}});
      }
      return json({ok:true,received_at:stamp});
    }
  }
  return bad("Not found.",404);
}
function participantPage(participant,options,prior,tokenValue,nonce,aggregate){
  const safe=s=>String(s??"").replace(/[&<>"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]));
  const priorAvailability=prior&&prior.availability?prior.availability:[];
  const rows=options.map((o,i)=>{const a=priorAvailability.find(x=>x.date===o.date);return '<fieldset style="border:1px solid #d8c8b6;padding:14px;margin:14px 0;background:#fffdf8"><legend>'+safe(new Date(o.date+"T12:00:00").toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"}))+'</legend><input type="hidden" name="date_'+i+'" value="'+safe(o.date)+'"><label>From <input type="time" name="start_time_'+i+'" min="'+safe(o.start_time)+'" max="'+safe(o.end_time)+'" value="'+safe(a?a.start_time:o.start_time)+'" required></label> <label>Until <input type="time" name="end_time_'+i+'" min="'+safe(o.start_time)+'" max="'+safe(o.end_time)+'" value="'+safe(a?a.end_time:o.end_time)+'" required></label><label>Availability <select name="availability_'+i+'"><option value="available" '+(a&&a.availability==="available"?'selected':'')+'>Available</option><option value="maybe" '+(a&&a.availability==="maybe"?'selected':'')+'>Maybe</option><option value="unavailable" '+(a&&a.availability==="unavailable"?'selected':'')+'>Unavailable</option></select></label></fieldset>'}).join("");
  let suggestions=[];try{suggestions=JSON.parse(prior.place_suggestions||"[]")}catch{}
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f5eee2"><title>Your response · '+safe(participant.title)+'</title><style nonce="'+nonce+'">body{margin:0;padding:24px 16px;background:#f5eee2;color:#302823;font:18px Georgia;line-height:1.6}.shell{max-width:680px;margin:auto}.panel{background:#fffaf1;border:1px solid #d8c8b6;padding:24px}h1,h2,button,label{font-family:"Courier New",monospace}h1{font-size:32px;line-height:1.1}.lead{color:#796b60}.field{display:flex;flex-direction:column;gap:6px;margin:14px 0}label{font-size:13px}input,textarea,select{font:16px Georgia;min-height:44px;padding:8px;border:1px solid #d8c8b6;background:#fffdf8;color:#302823;max-width:100%}button{background:#773e49;color:white;border:1px solid #773e49;padding:14px 18px;min-height:48px;font-size:12px;letter-spacing:.12em}.note{font-size:13px;color:#796b60}</style></head><body><main class="shell"><p style="text-transform:uppercase;letter-spacing:.14em;color:#773e49;font:12px Courier New">Your personal response</p><h1>'+safe(participant.title)+'</h1><p class="lead">You can return to this private link whenever you need to update your response.</p>'+'<section class="panel"><h2>Group availability so far</h2>'+aggregate.map(a=>'<p>'+safe(new Date(a.date+"T12:00:00").toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"}))+': '+a.available+' available · '+a.maybe+' maybe · '+a.unavailable+' unavailable'+(a.best_overlap?' · '+a.best_overlap+' overlap '+safe(a.best_window):'')+'</p>').join('')+'<p class="note">Only combined counts are shown. Guest names, emails, and individual response histories remain private.</p></section>'+ '<section class="panel"><form action="'+BASE+'/api/join/'+safe(tokenValue)+'/respond" method="post"><div class="field"><label for="name">Your name</label><input id="name" name="name" value="'+safe(participant.name)+'" required autocomplete="name"></div><div class="field"><label for="email">Your email (private)</label><input id="email" value="'+safe(participant.email)+'" readonly></div><h2>Possible dates</h2>'+rows+'<div class="field"><label for="status">Your response</label><select id="status" name="status"><option value="interested" '+(prior.status==="interested"?'selected':'')+'>I’d like to come</option><option value="maybe" '+(prior.status==="maybe"?'selected':'')+'>Maybe</option><option value="not_interested" '+(prior.status==="not_interested"?'selected':'')+'>I can’t make it</option></select></div><div class="field"><label for="place_suggestions">Place or activity ideas</label><textarea id="place_suggestions" name="place_suggestions">'+safe(suggestions.join("\n"))+'</textarea></div><div class="field"><label for="note">A note (optional)</label><textarea id="note" name="note">'+safe(prior.note||"")+'</textarea></div><button type="submit">UPDATE MY RESPONSE</button><p class="note">Your email and individual response are not shown to other guests. Email is self-reported and not verified.</p></form></section></main><script src="'+BASE+'/app.js" defer></script></body></html>';
}
function guestPage(reunion,options,publicToken,nonce,aggregate){
  const safe=s=>String(s??"").replace(/[&<>"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]));
  const rows=options.map((o,i)=>'<fieldset style="border:1px solid #d8c8b6;padding:14px;margin:14px 0;background:#fffdf8"><legend>'+safe(new Date(o.date+"T12:00:00").toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"}))+'</legend><input type="hidden" name="date_'+i+'" value="'+safe(o.date)+'"><label>From <input type="time" name="start_time_'+i+'" min="'+safe(o.start_time)+'" max="'+safe(o.end_time)+'" value="'+safe(o.start_time)+'" required></label> <label>Until <input type="time" name="end_time_'+i+'" min="'+safe(o.start_time)+'" max="'+safe(o.end_time)+'" value="'+safe(o.end_time)+'" required></label><label>Availability <select name="availability_'+i+'"><option value="available">Available</option><option value="maybe">Maybe</option><option value="unavailable">Unavailable</option></select></label></fieldset>').join("");
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f5eee2"><title>'+safe(reunion.title)+' · Old Friends, New Memories</title><style nonce="'+nonce+'">body{margin:0;padding:24px 16px;background:#f5eee2;color:#302823;font:18px Georgia;line-height:1.6}.shell{max-width:680px;margin:auto}.panel{background:#fffaf1;border:1px solid #d8c8b6;padding:24px}h1,h2,button,label{font-family:"Courier New",monospace}h1{font-size:32px;line-height:1.1}.lead{color:#796b60}.field{display:flex;flex-direction:column;gap:6px;margin:14px 0}label{font-size:13px}input,textarea,select{font:16px Georgia;min-height:44px;padding:8px;border:1px solid #d8c8b6;background:#fffdf8;color:#302823;max-width:100%}button{background:#773e49;color:white;border:1px solid #773e49;padding:14px 18px;min-height:48px;font-size:12px;letter-spacing:.12em}.note{font-size:13px;color:#796b60}</style></head><body><main class="shell"><p style="text-transform:uppercase;letter-spacing:.14em;color:#773e49;font:12px Courier New">A gathering for the people who know the stories</p><h1>'+safe(reunion.title)+'</h1><p class="lead">'+safe(reunion.description||"A reunion begins with a hello.")+'</p><section class="panel"><h2>Group availability so far</h2>'+aggregate.map(a=>'<p>'+safe(new Date(a.date+"T12:00:00").toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"}))+': '+a.available+' available · '+a.maybe+' maybe · '+a.unavailable+' unavailable'+(a.best_overlap?' · '+a.best_overlap+' overlap '+safe(a.best_window):'')+'</p>').join('')+'<p class="note">Only combined counts are shown. Guest names, emails, and individual response histories remain private.</p></section><section class="panel"><h2>Let us know what works</h2><p>No account is needed. Add your details, mark your availability, and suggest a place if one comes to mind.</p><form action="'+BASE+'/api/public/'+safe(publicToken)+'/respond" method="post"><div class="field"><label for="name">Your name</label><input id="name" name="name" required autocomplete="name"></div><div class="field"><label for="email">Your email</label><input id="email" name="email" type="email" required autocomplete="email"></div><h2>Possible dates</h2>'+rows+'<div class="field"><label for="status">Your response</label><select id="status" name="status"><option value="interested">I’d like to come</option><option value="maybe">Maybe</option><option value="not_interested">I can’t make it</option></select></div><div class="field"><label for="place_suggestions">Place or activity ideas</label><textarea id="place_suggestions" name="place_suggestions"></textarea></div><div class="field"><label for="note">A note (optional)</label><textarea id="note" name="note"></textarea></div><button type="submit">SEND MY RESPONSE</button><p class="note">Your email and individual response are not shown to other guests. Email is self-reported and is not verified. Keep the private return link after submitting if you want to update your response.</p></form></section></main><script src="'+BASE+'/app.js" defer></script></body></html>';
}
function page(nonce,join=false){
return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f5eee2"><meta name="referrer" content="no-referrer"><title>Old Friends, New Memories</title><style nonce="${nonce}">
@import url('https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400;700&display=swap');
:root{color-scheme:light;--paper:#f5eee2;--ink:#302823;--muted:#796b60;--wine:#773e49;--line:#d8c8b6;--sun:#e7c28d;--card:#fffaf1}*{box-sizing:border-box}body{margin:0;color:var(--ink);font-family:Georgia,serif;background:radial-gradient(ellipse at 50% 0%,#fff9ec 0,transparent 48%),repeating-linear-gradient(0deg,#755b3b08 0 1px,transparent 1px 4px),var(--paper)}button,input,textarea,select{font:inherit}button,a{touch-action:manipulation}.shell{max-width:900px;margin:auto;padding:28px 20px 80px}.mast{height:12px;border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin-bottom:38px}.eyebrow,.label,.button,.step,.footer,.smallcaps{font-family:'Courier Prime','Courier New',monospace;text-transform:uppercase;letter-spacing:.14em}.eyebrow{font-size:11px;color:var(--wine);text-align:center}.hero{text-align:center;padding:24px 0 30px}.hero h1{font:700 clamp(37px,8vw,68px)/.98 'Courier Prime','Courier New',monospace;letter-spacing:-.065em;margin:20px 0 14px}.subtitle{font-style:italic;color:var(--wine);font-size:clamp(20px,4vw,28px);margin:0}.sunset{height:132px;max-width:620px;margin:28px auto 0;position:relative;overflow:hidden;border:1px solid #d5b998;background:linear-gradient(180deg,#d9b68f 0%,#e9c99f 43%,#b87969 75%,#76505a 100%)}.sunset:before{content:'';position:absolute;width:100px;height:100px;border-radius:50%;background:#f8e2b6;left:calc(50% - 50px);top:17px;box-shadow:0 0 40px #ffe8bc88}.sunset:after{content:'';position:absolute;left:0;right:0;bottom:0;height:42px;background:repeating-linear-gradient(0deg,#4d3b4655 0 2px,transparent 2px 7px)}.intro{max-width:640px;margin:28px auto 0;text-align:left;font-size:18px;line-height:1.8}.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:34px 0}.stepcard{border:1px solid var(--line);padding:16px 12px;background:#fff9f0a8;text-align:center}.step{font-size:11px;color:var(--wine)}.stepcard p{font-size:15px;margin:8px 0 0}.panel{border:1px solid var(--line);background:var(--card);padding:clamp(18px,4vw,30px);margin:22px 0;box-shadow:0 8px 26px #523c2410}.panel h2{font:700 24px 'Courier Prime','Courier New',monospace;margin:0 0 8px}.lead{color:var(--muted);line-height:1.6;margin:0 0 22px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.field{display:flex;flex-direction:column;gap:7px;margin:0 0 14px}.field.full{grid-column:1/-1}.field label{font:12px 'Courier Prime','Courier New',monospace;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}input,textarea,select{width:100%;min-height:48px;padding:12px;border:1px solid var(--line);border-radius:0;background:#fffdf8;color:var(--ink)}textarea{min-height:90px;resize:vertical}.button{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:13px 18px;border:1px solid var(--wine);background:var(--wine);color:#fff8ef;text-decoration:none;font-size:12px;cursor:pointer}.button.secondary{background:transparent;color:var(--wine)}.button:disabled{opacity:.5;cursor:not-allowed}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}.date-row{display:grid;grid-template-columns:1.1fr 1fr 1fr auto;gap:8px;align-items:end;margin:10px 0}.date-row button{min-height:46px}.status{padding:12px;border-left:3px solid var(--wine);background:#f6eadb;line-height:1.5;margin:16px 0}.hidden{display:none!important}.people{display:grid;gap:10px}.person,.option{padding:14px;border:1px solid var(--line);background:#fffdf8}.personhead{display:flex;justify-content:space-between;gap:10px;align-items:center}.muted{color:var(--muted);font-size:14px}.pill{font:11px 'Courier Prime',monospace;letter-spacing:.05em;padding:5px 8px;background:#efe4d6;color:var(--wine)}.option strong{font:16px 'Courier Prime',monospace}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.stat{padding:12px 8px;text-align:center;border:1px solid var(--line)}.stat b{display:block;font:24px 'Courier Prime',monospace;color:var(--wine)}.stat span{font-size:12px;color:var(--muted)}.response-option{border:1px solid var(--line);padding:14px;margin:10px 0;background:#fffdf8}.response-option h3{font:16px 'Courier Prime',monospace;margin:0 0 10px}.choices{display:flex;flex-wrap:wrap;gap:14px}.choices label{font-size:14px}.footer{text-align:center;color:var(--muted);font-size:10px;margin:48px 0 0}.sunline{height:1px;background:var(--line);margin:24px 0}.notice{font-size:13px;color:var(--muted);line-height:1.6}.error{color:#8a2936}.place-list{display:flex;flex-wrap:wrap;gap:8px}.place-list span{border:1px solid var(--line);padding:7px 10px;font-size:14px}@media(max-width:620px){.shell{padding:16px 16px 64px}.mast{margin-bottom:22px}.hero{padding-top:14px}.sunset{height:110px}.steps{gap:6px}.stepcard{padding:12px 6px}.stepcard p{font-size:13px}.grid{grid-template-columns:1fr}.field.full{grid-column:auto}.date-row{grid-template-columns:1fr 1fr}.date-row input:first-child{grid-column:1/-1}.date-row button{grid-column:1/-1}.stats{grid-template-columns:repeat(3,1fr)}}
</style></head><body><div class="shell"><div class="mast"></div><header class="hero"><div class="eyebrow">A gathering for the people who know the stories</div><h1>OLD FRIENDS,<br>NEW MEMORIES</h1><p class="subtitle">A reunion begins with a hello.</p><div class="sunset" role="img" aria-label="A warm sunset over a quiet horizon"></div></header><main id="app"><div class="intro">Life takes us in different directions. We collect stories, make memories, and find ourselves in places we never expected. Every once in a while, it’s worth finding our way back to each other. No big agenda. No complicated plans. Just old friends, good conversation, and the opportunity to make some new memories.</div><div class="steps"><div class="stepcard"><div class="step">01 · Find a day</div><p>Discover when time comes together.</p></div><div class="stepcard"><div class="step">02 · Pick a place</div><p>Gather ideas and find a good setting.</p></div><div class="stepcard"><div class="step">03 · Reconnect</div><p>Bring everyone back around the table.</p></div></div><section id="content"><section class="panel"><h2>Start a reunion</h2><p class="lead">Begin with a few details. No account is needed to start.</p><form action="${BASE}/api/reunions" method="post"><div class="grid"><div class="field"><label for="title">Gathering name</label><input id="title" name="title" required value="Old friends, new memories"></div><div class="field"><label for="organizer_name">Your name</label><input id="organizer_name" name="organizer_name" required autocomplete="name"></div><div class="field"><label for="organizer_email">Your email</label><input id="organizer_email" name="organizer_email" type="email" required autocomplete="email"></div><div class="field"><label for="timezone">Time zone</label><input id="timezone" name="timezone" required value="America/Los_Angeles"></div><div class="field full"><label for="description">A note about the gathering</label><textarea id="description" name="description"></textarea></div><div class="field full"><label for="location">A first place idea (optional)</label><input id="location" name="location"></div><div class="field"><label for="date">A possible date</label><input id="date" name="date" type="date" required></div><div class="field"><label for="start_time">From</label><input id="start_time" name="start_time" type="time" value="17:00" required></div><div class="field"><label for="end_time">Until</label><input id="end_time" name="end_time" type="time" value="21:00" required></div></div><div class="actions"><button class="button" type="submit">CREATE THE GATHERING</button></div><p class="notice">Your organizer access is private to this browser. Creating the gathering does not send invitations or calendar events.</p></form></section></section></main><footer class="footer">OLD FRIENDS · NEW MEMORIES</footer></div><script src="${BASE}/app.js" defer></script></body></html>`;
}
export { overlapSummary };
export default {async fetch(req,env){
  const url=new URL(req.url),p=url.pathname;
  if(p===BASE+"/app.js"&&req.method==="GET")return new Response(appSource,{headers:{"content-type":"application/javascript; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
  if(p===BASE+"/api/me"&&req.method==="GET"){const rid=await organizer(env,req);return rid?json({id:rid}):json({id:null})}
  if(p.startsWith(BASE+"/api/")){try{return await api(req,env,url)}catch(e){return bad(e.message||"The request could not be completed.",400)}}
  const guestRoute=p.match(new RegExp("^"+BASE+"/g/([a-f0-9]{64})$"));
  if(guestRoute&&req.method==="GET"){
    const reunion=await env.DB.prepare("SELECT id,title,description,timezone,location,status FROM reunions WHERE public_token=?").bind(guestRoute[1]).first();
    if(!reunion)return new Response("This gathering link is not valid.",{status:404,headers:{"cache-control":"no-store"}});
    const options=await env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=? ORDER BY date,start_time").bind(reunion.id).all();
    const nonce=token(18);
    const aggregate=await publicAggregate(env,reunion.id,options.results);return new Response(guestPage(reunion,options.results,guestRoute[1],nonce,aggregate),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff","x-frame-options":"DENY","content-security-policy":"default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"}});
  }
  const personalRoute=p.match(new RegExp("^"+BASE+"/join/([a-f0-9]{64})$"));
  if(personalRoute&&req.method==="GET"){
    const secret=personalRoute[1],participant=await env.DB.prepare("SELECT p.id,p.name,p.email,p.reunion_id,r.title,r.description,r.timezone,r.location,r.status FROM participants p JOIN reunions r ON r.id=p.reunion_id WHERE p.access_token_hash=?").bind(await hash(secret)).first();
    if(!participant)return new Response("This personal response link is not valid.",{status:404,headers:{"cache-control":"no-store"}});
    const [options,prior]=await Promise.all([env.DB.prepare("SELECT date,start_time,end_time FROM date_options WHERE reunion_id=? ORDER BY date,start_time").bind(participant.reunion_id).all(),env.DB.prepare("SELECT status,place_suggestions,note FROM responses WHERE participant_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=responses.id) ORDER BY received_at DESC LIMIT 1").bind(participant.id).first()]);
    let response=prior||{status:"interested",place_suggestions:"[]",note:""};
    if(prior){const av=await env.DB.prepare("SELECT date,start_time,end_time,availability FROM availability WHERE response_id=(SELECT id FROM responses WHERE participant_id=? AND NOT EXISTS(SELECT 1 FROM responses newer WHERE newer.supersedes_id=responses.id) ORDER BY received_at DESC LIMIT 1)").bind(participant.id).all();response={...prior,availability:av.results};}
    const nonce=token(18);
    const aggregate=await publicAggregate(env,participant.reunion_id,options.results);return new Response(participantPage(participant,options.results,response,secret,nonce,aggregate),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff","x-frame-options":"DENY","content-security-policy":"default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"}});
  }
  if(p===BASE||p===BASE+"/"){
    if(req.method!=="GET")return bad("Method not allowed.",405);
    const nonce=token(18);
    return new Response(page(nonce),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff","x-frame-options":"DENY","content-security-policy":"default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"}});
  }
  return new Response("Not found.",{status:404,headers:{"cache-control":"no-store"}});
}};
