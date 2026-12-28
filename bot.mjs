import {createCipheriv,createDecipheriv,randomBytes,createHash} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';

const page = 'https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/hukushi_kaigo/kaigo_koureisha/index_00010.html';
const redirect = 'http://127.0.0.1:8765/callback';
const stateFile = 'state.json';
const tokenFile = 'token.enc';
const mode = process.argv[2] || 'preview';
const env = process.env;
const datePattern = /(?:令和\s*(\d+|元)|平成\s*(\d+|元)|(20\d{2}))\s*年\s*(\d+)\s*月\s*(\d+)\s*日/;
function clean(html) {
  return html.replace(/<br\b[^>]*>/gi,' ').replace(/<[^>]*>/g,'')
    .replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"')
    .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))
    .replace(/[０-９]/g,c=>String(c.charCodeAt(0)-65296)).replace(/\s+/g,' ').trim();
}
function parse(html) {
  const matches = [...html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  const candidates = matches.map((m,i)=>({m,i,title:clean(m[2])}))
    .filter(x=>/介護保険最新情報\s*vol\s*[.．]?\s*\d+/i.test(x.title) && /\.pdf(?:$|[?#])/i.test(x.m[1]));
  return candidates.map((x,i)=>{
    const title = x.title.replace(/^[○〇\s]+/,'').replace(/[［\[]\s*[\d.,]+\s*(?:KB|MB|GB)\s*[］\]]/gi,'').trim();
    const vol = Number(title.match(/vol\s*[.．]?\s*(\d+)/i)[1]);
    const end = candidates[i+1]?.m.index ?? html.length;
    const after = clean(html.slice(x.m.index+x.m[0].length,end));
    const d = (after.match(/^[\s\S]{0,450}/)?.[0] || '').match(datePattern);
    const year = d && (d[1] ? 2018+(d[1]==='元'?1:Number(d[1])) : d[2] ? 1988+(d[2]==='元'?1:Number(d[2])) : Number(d[3]));
    return {vol,title:title.replace(/介護保険最新情報\s*vol\s*[.．]?\s*\d+/i,'介護保険最新情報vol.'+vol),date:d ? year+'年'+Number(d[4])+'月'+Number(d[5])+'日' : null,url:new URL(x.m[1],page).href};
  });
}
function message(item) {
  if (!item.date) throw Error('掲載日を取得できません: vol.'+item.vol);
  const suffix='が掲載されました。';
  let body=item.date+item.title;
  const weight=s=>[...s].reduce((n,c)=>n+(c.codePointAt(0)<=4351?1:2),0);
  if(weight(body+suffix)+24>280) {
    while(weight(body+'…'+suffix)+24>280) body=[...body].slice(0,-1).join('');
    body+='…';
  }
  return body+suffix+'\n'+item.url;
}
function save(state) {writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n');}
function persist(...files) {
  if(!env.GITHUB_ACTIONS) return;
  execFileSync('git',['add','--',...files],{stdio:'inherit'});
  execFileSync('git',['commit','-m','Update bot state'],{stdio:'inherit'});
  execFileSync('git',['push'],{stdio:'inherit'});
}
function encrypt(data,key) {
  const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);
  writeFileSync(tokenFile,Buffer.concat([iv,cipher.getAuthTag(),ciphertext]).toString('base64')+'\n');
}
function decrypt(key) {
  const data=Buffer.from(readFileSync(tokenFile,'utf8'),'base64');
  const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  cipher.setAuthTag(data.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]));
}
async function tokenRequest(params,id,secret) {
  const response=await fetch('https://api.x.com/2/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Authorization':'Basic '+Buffer.from(id+':'+secret).toString('base64')},body:new URLSearchParams({...params,client_id:id}),signal:AbortSignal.timeout(30000)});
  if(!response.ok) throw Error('X OAuth HTTP '+response.status);
  const data=await response.json();
  if(!data.access_token || !data.refresh_token) throw Error('OAuth token missing');
  return {...data,expiresAt:Date.now()+data.expires_in*1000};
}
async function authorize() {
  if (!env.X_CLIENT_ID || !env.X_CLIENT_SECRET) throw Error('X_CLIENT_ID と X_CLIENT_SECRET を設定してください');
  const verifier=randomBytes(48).toString('base64url'), state=randomBytes(24).toString('hex');
  const url=new URL('https://x.com/i/oauth2/authorize');
  url.search=new URLSearchParams({response_type:'code',client_id:env.X_CLIENT_ID,redirect_uri:redirect,scope:'tweet.read tweet.write users.read offline.access',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});
  console.log('ブラウザで次のURLを開いて認証してください。\n'+url);
  const rl=createInterface({input:process.stdin,output:process.stdout});
  const input=await rl.question('認証後のアドレスバーのURLを貼り付け: ');
  rl.close();
  const callback=new URL(input.trim());
  if(callback.origin+callback.pathname!==redirect || callback.searchParams.get('state')!==state || !callback.searchParams.get('code')) throw Error('認証の検証に失敗');
  const token=await tokenRequest({grant_type:'authorization_code',code:callback.searchParams.get('code'),redirect_uri:redirect,code_verifier:verifier},env.X_CLIENT_ID,env.X_CLIENT_SECRET);
  const key=env.TOKEN_KEY ? Buffer.from(env.TOKEN_KEY,'base64') : randomBytes(32);
  encrypt(token,key);
  if(!env.TOKEN_KEY) console.log('GitHub Secret TOKEN_KEY に登録: '+key.toString('base64'));
  console.log('暗号化した token.enc を作成しました。');
}
async function main() {
  if(mode==='authorize') return authorize();
  const response=await fetch(page,{signal:AbortSignal.timeout(30000),headers:{'User-Agent':'Kaigo-Information-Monitor/1.0'}});
  if(!response.ok) throw Error('厚労省 HTTP '+response.status);
  const items=parse(await response.text());
  if(items.length<10) throw Error('ページ構造が変化した可能性があります');
  const unique=[...new Map(items.map(item=>[item.vol,item])).values()].sort((a,b)=>b.vol-a.vol);
  if(mode==='preview') { console.log(unique.slice(0,3).map(message).join('\n\n')); return; }
  if(mode!=='run' || !env.GITHUB_ACTIONS) throw Error('run は GitHub Actions 専用です');
  if(!existsSync(stateFile)) {
    save({seen:unique.map(x=>x.vol),pending:null,posted:{}});
    persist(stateFile);
    console.log('初回監視を開始しました。既存情報を登録しました。');
    return;
  }
  const state=JSON.parse(readFileSync(stateFile,'utf8'));
  if(state.pending) throw Error('前回の投稿結果が未確認です。state.json の pending を確認してください。');
  const todo=unique.filter(x=>!state.seen.includes(x.vol)).reverse();
  if(!todo.length) {console.log('新着なし');return;}
  if(!env.TOKEN_KEY || !env.X_CLIENT_ID || !env.X_CLIENT_SECRET) throw Error('X 認証設定が不足しています');
  const key=Buffer.from(env.TOKEN_KEY,'base64');
  let token=decrypt(key);
  for(const item of todo) {
    const body=message(item);
    if(Date.now()+60000>=token.expiresAt) {
      token=await tokenRequest({grant_type:'refresh_token',refresh_token:token.refresh_token},env.X_CLIENT_ID,env.X_CLIENT_SECRET);
      encrypt(token,key);
      persist(tokenFile);
    }
    state.pending={vol:item.vol,text:body};
    save(state);persist(stateFile);
    const result=await fetch('https://api.x.com/2/tweets',{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},body:JSON.stringify({text:body}),signal:AbortSignal.timeout(30000)});
    if(!result.ok) throw Error('X 投稿 HTTP '+result.status+' (vol.'+item.vol+')');
    const data=await result.json();
    if(!data.data?.id) throw Error('投稿 ID が取得できません');
    state.seen.push(item.vol);state.posted[item.vol]=data.data.id;state.pending=null;
    save(state);persist(stateFile);
    console.log('投稿完了 vol.'+item.vol+' / '+data.data.id);
  }
}
export {parse,message};
if(process.argv[1] && (await import('node:url')).pathToFileURL(process.argv[1]).href===import.meta.url) main().catch(error=>{console.error(error.message);process.exitCode=1;});
