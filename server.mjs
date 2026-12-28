// Online preview: password protected. Nothing saved to disk. Secrets come from host environment variables.
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {createHash,timingSafeEqual} from 'node:crypto';
import {ai,checkInput,checkOutput} from './mod.mjs';
const PORT=Number(process.env.PORT)||3000,hits=[];
const PASS=process.env.APP_PASSWORD||'',LIMIT=Number(process.env.DAILY_LIMIT)||100;
if(PASS.length<12){console.error('Set APP_PASSWORD (at least 12 characters).');process.exit(1)}
const hash=v=>createHash('sha256').update(v).digest();let day='',used=0,fails=[];
// Basic auth: any username, password = APP_PASSWORD. 10 wrong tries lock sign-in for 15 minutes.
function auth(h=''){const now=Date.now();fails=fails.filter(t=>t>now-9e5);if(fails.length>=10)return 429;
 if(!h.startsWith('Basic '))return 401;const d=Buffer.from(h.slice(6),'base64').toString();
 if(timingSafeEqual(hash(d.slice(d.indexOf(':')+1)),hash(PASS)))return 200;fails.push(now);return 401}
const SYSTEM='You are NOVARA AI, a friendly, professional assistant. Give clear, structured answers, admit uncertainty and never invent facts. You have no live web access. Respect privacy and decline harmful requests. Reply in the language and script the user writes in.';
const why=s=>({401:'Your API key was rejected. Check ANTHROPIC_API_KEY in your host settings.',403:'This API key is not allowed to use the model.',404:'Model not found. Check AI_MODEL and MODERATION_MODEL in your host settings.',400:'The API refused the request. Check your Anthropic credit balance and model settings.',429:'Rate limit reached. Wait a minute and retry.',529:'The AI is busy. Retry shortly.'}[s]||'AI service error ('+s+').');
async function chat(messages){
 if(!process.env.ANTHROPIC_API_KEY)return [500,{error:'No API key. Add ANTHROPIC_API_KEY in your host settings.'}];
 const now=Date.now();while(hits[0]<now-60000)hits.shift();
 if(hits.length>=8)return [429,{error:'Test limit: 8 messages a minute.'}];hits.push(now);
 const today=new Date().toISOString().slice(0,10);if(today!==day){day=today;used=0}if(used>=LIMIT)return [429,{error:'Daily test limit reached.'}];used++;
 let h=messages.slice(-20),size=h.reduce((n,m)=>n+m.content.length,0);while(h.length>1&&size>30000)size-=h.shift().content.length;
 let bad=await checkInput(h);if(bad)return [422,{error:'Blocked by the safety filter ('+bad+').'}];
 const r=await ai({model:process.env.AI_MODEL||'claude-sonnet-5-6',max_tokens:8000,system:SYSTEM,messages:h},90000);
 if(!r.ok){console.error(await r.text());return [502,{error:why(r.status)}]}
 const d=await r.json();if(d.stop_reason==='refusal')return [422,{error:'The AI declined this request.'}];
 let reply=d.content.map(c=>c.text||'').join('');if(!reply)return [502,{error:'The AI returned an empty reply. Try again.'}];
 if(d.stop_reason==='max_tokens')reply+='\n[Reply cut off at the length limit]';
 bad=await checkOutput(reply);if(bad)return [422,{error:'Reply withheld by the safety filter ('+bad+').'}];
 return [200,{reply}]}
http.createServer(async(req,res)=>{
 const send=(s,o)=>{res.writeHead(s,{'content-type':'application/json'});res.end(JSON.stringify(o))};
 res.setHeader('x-frame-options','DENY');res.setHeader('x-content-type-options','nosniff');res.setHeader('cache-control','no-store');res.setHeader('strict-transport-security','max-age=31536000');
 if(req.url==='/health')return send(200,{ok:true});
 const a=auth(req.headers.authorization);
 if(a!==200){if(a===401)res.setHeader('www-authenticate','Basic realm="NOVARA AI", charset="UTF-8"');return send(a,{error:a===429?'Too many wrong passwords. Wait 15 minutes.':'Password required'})}
 const origin=req.headers.origin;if(origin&&URL.parse(origin)?.host!==req.headers.host)return send(403,{error:'Forbidden'});
 if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(readFileSync(new URL('index.html',import.meta.url)))}
 if(req.method!=='POST'||req.url!=='/chat')return send(404,{error:'Not found'});
 if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON only'});
 let body='';for await(const c of req){body+=c;if(body.length>200000)return send(413,{error:'Chat too long. Start a new chat.'})}
 let m;try{m=JSON.parse(body).messages;if(!m.length||!m.every(x=>['user','assistant'].includes(x.role)&&typeof x.content==='string'&&x.content)||m.at(-1).role!=='user'||m.at(-1).content.length>8000)throw 0}catch{return send(400,{error:'Invalid message (maximum 8000 characters).'})}
 try{send(...await chat(m))}catch(e){console.error(e.message);const s=Number(e.message.match(/^moderation (\d+)/)?.[1]);
  send(502,{error:s?'Safety check failed. '+why(s):e.name==='TimeoutError'?'The AI took too long. Try again.':'Could not complete the request. Check your internet connection and retry.'})}
}).listen(PORT,'0.0.0.0',()=>console.log('NOVARA AI preview listening on port '+PORT));
