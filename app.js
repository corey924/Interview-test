const $=id=>document.getElementById(id), show=(id,on)=>$(id).hidden=!on;
const params=new URLSearchParams(location.hash.slice(1)), key=params.get("admin")||params.get("room");
const el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
let running=false,lastPreview=0,state,initialized=false,version="",timer,pending=Promise.resolve();
async function api(op,fields={}){
 const res=await fetch("/api",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({op,key,question:state?.question,...fields})});
 const data=await res.json();if(!res.ok)throw Error(data.error||"要求失敗");return data;
}
const err=e=>$("error").textContent=e.message;
function click(id,fn){$(id).onclick=async()=>{try{$("error").textContent="";await fn()}catch(e){err(e)}}}
function files(){return {code:$("source").value,cases:JSON.parse($("cases").value)}}
async function action(op,fields={}){clearTimeout(timer);await pending;await api(op,{...files(),...fields});await refresh()}
function format(v){return typeof v==="string"?v:JSON.stringify(v,null,2)}
const taipeiClock=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function timestamp(epoch){return taipeiClock.format(new Date(epoch*1000))}
function feed(s){
 $("feed").replaceChildren();
 for(const e of [...s.events].reverse()){
  const box=el("div","");box.append(el("b","#"+e.id+"　"+(e.question==="frontend"?"前端":"後端")+"／"+e.kind+"　"+timestamp(e.at)));
  if(e.kind==="Agent 回覆"){const a=e.value;box.append(el("pre",a.text));if(a.diff)box.append(el("pre",a.diff));if(a.tests)box.append(el("pre",format(a.tests)));
   if(e.question===s.question&&a.code&&!s.host&&!s.closed){const b=el("button","套用此修改");b.onclick=async()=>{try{$("source").value=a.code;await action("save")}catch(e){err(e)}};box.append(b)}
  }else box.append(el("pre",format(e.value)));$("feed").append(box);
 }
}
for(const [id,title,desc] of [["a","Agent 協作","1 能委派；2 能審查並調整；3 能用證據修正方向。"],["c","程式理解","1 能解釋原案例；2 能預測反例；3 能驗證並說明變形案例。"]]){
 const box=el("div",""),sel=el("select",""),note=el("textarea","");sel.id=id;note.id=id+"Note";sel.setAttribute("aria-label",title+"評級");note.setAttribute("aria-label",title+"證據");note.placeholder="事件編號或候選人原話";for(const v of ["證據不足","0","1","2","3"])sel.add(new Option(v,v));box.append(el("h3",title),el("p","0 未展現；"+desc),sel,note);$("rubrics").append(box);
}
async function refresh(){
 const s=await api("state");const changed=state?.question!==s.question;state=s;
 if(!initialized||changed){clearTimeout(timer);$("prompt").value="";show("entry",false);show("room",true);for(const id of ["invite","ratings","controls"])show(id,s.host);for(const id of ["candidate","share"])show(id,!s.host);
 $("mode").textContent=(s.host?"面試官":"候選人")+"　／　"+s.mode;$("url").value=location.origin+"/#room="+s.guest;$("source").value=s.code;$("cases").value=JSON.stringify(s.cases,null,2);initialized=true;
 if(s.question==="frontend"){
  const title=$("room").querySelector("h1");title.textContent="搜尋框與結果清單不一致";
  title.nextElementSibling.textContent="重播客服操作：搜尋框顯示「桌燈」，結果卻停在「燈」。請追蹤請求與畫面更新順序，讓列表保留最新搜尋的結果。";
  $("source").parentElement.firstChild.textContent="search-view.js";$("source").parentElement.nextElementSibling.textContent="模擬 API 共用 SearchResponse 契約，與後端題作答獨立。";
  $("q").value="兩個請求都已送出，debounce 能保證最後顯示哪個結果嗎？";show("preview",true);
 }}
 if(s.host){$("source").value=s.code;$("cases").value=JSON.stringify(s.cases,null,2)}
 $("source").readOnly=$("cases").readOnly=s.host||s.closed;
 $("clock").textContent=!s.start?"等待候選人":s.closed?"作答結束":"剩餘 "+new Date(Math.max(0,s.start+900-s.now)*1000).toISOString().slice(14,19);
 const backend=s.question==="backend";
 for(const id of ["ask","agent","run","replay","switch"])$(id).disabled=!s.start||s.closed||(id==="agent"&&s.busy);
 show("switch",s.host&&backend);show("replay",!s.host);
 $("filter").readOnly=s.host||s.closed;
 $("stage").textContent=(backend?"第 1 / 2 題 · 後端 API":"第 2 / 2 題 · 前端畫面")+" ｜ "+(!s.start?"等待進場":s.done?"評分完成":s.closed?"作答結束":"作答中");
 $("next").textContent=s.closed?"已停止作答，請面試官完成評分。":backend?(s.reminded?"已過 6 分鐘，可完成目前驗證後切題。":"可提早切題，兩題共用 15 分鐘。"):"重播並驗證回傳順序，完成後交卷。";
 show("advance",!s.host&&!s.closed);$("advance").disabled=s.busy||running;
 $("advance").textContent=backend?"送出後端題，進入前端題":"完成並交卷";
 if(s.host&&s.switchRequested&&backend)$("switch").textContent="等待候選人工作區同步";
 if(!s.host&&s.switchRequested&&backend&&!s.busy&&!s.closed&&!running){await action("next");return}
 const latest=s.events.filter(e=>e.question==="frontend"&&e.kind==="執行驗證").at(-1);
 if(latest&&latest.id!==lastPreview){
  lastPreview=latest.id;const row=Array.isArray(latest.value)?latest.value.at(-1):null;
  if(row){$("filter").value=row.input;$("products").textContent="結果："+(row.actual?.items?.map(p=>p.name).join("、")||"無商品");$("trace").textContent=format(row.trace)}
 }
 const next=s.events.length+"-"+s.closed;if(next!==version){feed(s);version=next}
 $("finish").disabled=!s.closed||s.done;
 if(s.score){for(const side of ["backend","frontend"]){$(side+"Note").value=s.score.evidence[side];$(side+"Note").disabled=true}for(const [id,k] of [["a","agent"],["c","code"]]){ $(id).value=s.score[k];$(id+"Note").value=s.score[k+"Note"];$(id).disabled=$(id+"Note").disabled=true}
 const a=s.score.agent,c=s.score.code;$("result").textContent=Object.values(s.score.evidence).includes("證據不足")||a==="證據不足"||c==="證據不足"?"部分能力證據不足":+a>=2&&+c>=2?(+c===3?"高分：已用反例驗證":"能用 Agent，也理解程式"):+a>=2&&+c===1?"基本及格：程式理解僅及原案例":"依兩項能力分別判讀";show("download",true)}
}
for(const id of ["source","cases"])$(id).oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{pending=pending.then(async()=>{let f;try{f=files()}catch{return}await api("save",f)}).catch(err)},600)};
click("create",async()=>{const r=await api("create");location.hash="room="+r.host;location.reload()});
click("copy",async()=>{$("url").select();if(navigator.clipboard)await navigator.clipboard.writeText($("url").value);else if(!document.execCommand("copy"))throw Error("請按 Ctrl+C 複製選取的連結");$("copy").textContent="已複製"});
click("advance",async()=>{const backend=state.question==="backend";if(confirm(backend?"保留後端修改並切到前端題？":"交卷後會鎖定作答，確定送出？"))await action(backend?"next":"submit")});
click("switch",async()=>{if(confirm("保留候選人作答並切題？")){await api("next");await refresh()}});
click("run",()=>testEntry(false));click("replay",()=>testEntry(true));click("agent",async()=>{const text=$("prompt").value.trim();if(!text)return;$("agent").disabled=true;await action("agent",{text});$("prompt").value=""});
click("ask",async()=>{await api("ask",{text:$("q").value});await refresh()});
click("finish",async()=>{if(!confirm("結束作答並儲存評分？"))return;await api("score",{agent:$("a").value,code:$("c").value,agentNote:$("aNote").value,codeNote:$("cNote").value,backendNote:$("backendNote").value,frontendNote:$("frontendNote").value});await refresh()});
click("download",()=>{const a=el("a","");a.href=URL.createObjectURL(new Blob([JSON.stringify({answers:{...state.answers,[state.question]:{code:state.code,cases:state.cases}},score:state.score,timeZone:"Asia/Taipei",events:state.events.map(e=>({...e,at:timestamp(e.at)})),mode:state.mode},null,2)],{type:"application/json"}));a.download="interview-result.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)});
if(params.has("admin")){show("create",true);$("intro").textContent="全端商品搜尋實作依序完成後端 API 與前端 JavaScript。候選人開啟連結後，兩題共用 15 分鐘。"}
else if(key)(async function poll(){try{await refresh()}catch(e){err(e)}setTimeout(poll,1000)})();
function evaluateJS(code,cases){
 return new Promise((resolve,reject)=>{
  const worker=new Worker("/worker.js");
  function finish(fn,value){clearTimeout(timeout);worker.terminate();fn(value)}
  const timeout=setTimeout(()=>finish(reject,Error("程式執行超時")),1500);
  worker.onmessage=({data})=>data.error?finish(reject,Error(data.error)):finish(resolve,data.rows);
  worker.onerror=e=>finish(reject,Error(e.message));worker.postMessage({code,cases,question:state.question});
 });
}
async function testEntry(single){
 if(running)return;
 const f=files(),question=state.question;
 const cases=single?[{name:"客服操作重播",queries:["燈",$("filter").value],order:[1,0]}]:f.cases;
 let browserResults;
 running=true;
 try{
  try{browserResults=await evaluateJS(f.code,cases)}catch(e){browserResults={error:e.message}}
  clearTimeout(timer);await pending;await api("run",{...f,question,browserResults});await refresh();
 }finally{running=false;$("advance").disabled=state.busy||state.closed}
}


