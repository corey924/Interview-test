const $=id=>document.getElementById(id), show=(id,on)=>$(id).hidden=!on;
const params=new URLSearchParams(location.hash.slice(1)), key=params.get("admin")||params.get("room");
const el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
let running=false,lastPreview=0,state,initialized=false,version="",timer,pending=Promise.resolve();
async function api(op,fields={}){
 const res=await fetch("/api",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({op,key,question:state?.question,...fields})});
 const data=await res.json();if(!res.ok)throw Error(data.error||"要求失敗");return data;
}
const err=e=>$("error").textContent=e.message;
let activeTask="";
async function withFeedback(label,fn){
 if(activeTask)return;
 activeTask=label;
 document.body.classList.add("working");
 $("feedback").textContent=label+"中…";
 $("feedback").setAttribute("aria-busy","true");
 const minimum=new Promise(resolve=>setTimeout(resolve,2000));
 let succeeded=false;
 try{$("error").textContent="";await fn();succeeded=true}
 catch(e){err(e)}
 finally{await minimum;activeTask="";document.body.classList.remove("working");$("feedback").setAttribute("aria-busy","false");$("feedback").textContent=label+(succeeded?"完成":"失敗");updateSend()}
}
function click(id,fn){$(id).onclick=()=>withFeedback($(id).textContent,fn)}
function updateSend(){$("agent").disabled=!state||state.closed||state.busy||!!activeTask||!$("modelChoice").value||!$("prompt").value.trim()}
function disclosure(title,value){const d=el("details","");d.append(el("summary",title),el("pre",format(value)));return d}
function files(){return {code:$("source").value,cases:JSON.parse($("cases").value)}}
async function action(op,fields={}){clearTimeout(timer);await pending;await api(op,{...files(),...fields});await refresh()}
function format(v){return typeof v==="string"?v:JSON.stringify(v,null,2)}
const taipeiClock=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function timestamp(epoch){return taipeiClock.format(new Date(epoch*1000))}
function feed(s){
 $("feed").replaceChildren();
 for(const e of [...s.events].reverse()){
  const box=el("div","");
  const names={suite:"驗證全部案例",explore:"試呼叫 API",search:"搜尋商品",replay:"重播客服操作"};
  const title=e.kind==="執行驗證"?(names[e.operation]||e.kind):e.kind;
  box.append(el("b","#"+e.id+"　"+(e.question==="frontend"?"前端":"後端")+"／"+title+"　"+timestamp(e.at)));
  if(e.modelChoice)box.append(el("small","　"+e.modelChoice));
  if(e.kind==="程式修改"||e.kind==="測試資料")box.append(disclosure("查看修改",e.value));
  else if(["執行驗證","初始問題展示"].includes(e.kind)){
   box.append(el("p",Array.isArray(e.value)?e.value.filter(r=>r.pass).length+" / "+e.value.length+" 個案例符合預期":"執行失敗"),disclosure("查看執行明細",e.value));
  }else if(e.kind==="Agent 回覆")box.append(disclosure("查看回覆",e.value.text));
  else if(e.kind==="Agent 指令")box.append(disclosure("查看指令",e.value));
  else box.append(el("p",format(e.value)));
  $("feed").append(box);
 }
}
for(const [id,title,desc] of [["a","Agent 協作","1 能委派；2 能審查並調整；3 能用證據修正方向。"],["c","程式理解","1 能解釋原案例；2 能預測反例；3 能驗證並說明變形案例。"]]){
 const box=el("div",""),sel=el("select",""),note=el("textarea","");sel.id=id;note.id=id+"Note";sel.setAttribute("aria-label",title+"評級");note.setAttribute("aria-label",title+"證據");note.placeholder="事件編號或候選人原話";for(const v of ["證據不足","0","1","2","3"])sel.add(new Option(v,v));box.append(el("h3",title),el("p","0 未展現；"+desc),sel,note);$("rubrics").append(box);
}
async function refresh(){
 const s=await api("state");const changed=state?.question!==s.question;state=s;
 if(!initialized||changed){clearTimeout(timer);$("prompt").value="";show("entry",false);show("room",true);for(const id of ["invite","ratings","controls"])show(id,s.host);for(const id of ["candidate","share"])show(id,!s.host);
 $("mode").textContent=s.host?"面試官　／　"+s.mode:"候選人";$("url").value=location.origin+"/#room="+s.guest;$("source").value=s.code;$("cases").value=JSON.stringify(s.cases,null,2);initialized=true;
 $("modelChoice").replaceChildren(new Option("選擇適合任務的模型",""),...s.modelChoices.map(m=>new Option(m,m)));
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
 show("explorer",backend);show("replayPanel",!backend);show("newRoom",s.host&&s.closed);
 $("chatState").textContent=s.busy?"助手處理中…":"Ctrl+Enter 送出";
 for(const id of ["execute","searchBtn","query","page","size","modelChoice"])$(id).disabled=s.host||s.closed;
 if(backend){try{$("catalog").textContent="測試目錄："+files().cases[0].products.map(p=>p.name).join("、")}catch{}}
 const verifications=s.events.filter(e=>["執行驗證","初始問題展示"].includes(e.kind)&&e.question===s.question);
 const verification=verifications.filter(e=>e.operation==="explore").at(-1);
 if(backend&&verification){
  const r=verification.value[0];
  $("requestSummary").textContent=r?"GET /products/search?"+new URLSearchParams(r.request)+" ｜ "+(r.pass?"符合預期":"結果不符，預期 "+r.expected.total+" 件，實際 "+r.actual?.total+" 件"):"執行失敗";
  $("endpointResult").textContent=format(r?r.actual:verification.value);
 }
 const suite=verifications.filter(e=>e.operation==="suite").at(-1);
 const stale=suite&&($("source").value!==s.code||s.events.some(e=>e.question===s.question&&e.id>suite.id&&["程式修改","測試資料"].includes(e.kind)));
 const rows=suite?.value;
 $("verdict").textContent=!suite?"尚未執行全部案例。":stale?"作答已修改，請重新驗證。":Array.isArray(rows)?(rows.every(r=>r.pass)?"全部通過":"尚未通過")+" · "+rows.filter(r=>r.pass).length+"/"+rows.length+"　"+rows.map(r=>(r.pass?"✓ ":"✗ ")+r.name).join("　"):"執行失敗："+format(rows);
 for(const id of ["ask","agent","run","replay","switch"])$(id).disabled=!s.start||s.closed||(id==="agent"&&s.busy);
 updateSend();
 show("switch",s.host&&backend);show("replay",!s.host);
 $("filter").readOnly=s.host||s.closed;
 $("stage").textContent=(backend?"第 1 / 2 題 · 後端 API":"第 2 / 2 題 · 前端畫面")+" ｜ "+(!s.start?"等待進場":s.done?"評分完成":s.closed?"作答結束":"作答中");
 $("next").textContent=s.closed?"已停止作答，請面試官完成評分。":backend?(s.reminded?"已過 6 分鐘，可完成目前驗證後切題。":"可提早切題，兩題共用 15 分鐘。"):"重播並驗證回傳順序，完成後交卷。";
 show("advance",!s.host&&!s.closed);$("advance").disabled=s.busy||running;
 $("advance").textContent=backend?"送出後端題，進入前端題":"完成並交卷";
 if(s.host&&s.switchRequested&&backend)$("switch").textContent="等待候選人工作區同步";
 if(!s.host&&s.switchRequested&&backend&&!s.busy&&!s.closed&&!running){await action("next");return}
 const latest=s.events.filter(e=>e.question==="frontend"&&["執行驗證","初始問題展示"].includes(e.kind)).at(-1);
 if(latest&&latest.id!==lastPreview){
  lastPreview=latest.id;const row=Array.isArray(latest.value)?latest.value.at(-1):null;
  if(row){$("filter").value=row.input;$("products").replaceChildren();const items=row.actual?.items||[];$("productCount").textContent=(row.pass?"符合預期":"結果不符")+" ｜ 搜尋「"+row.input+"」預期 "+row.expected.total+" 件，畫面顯示 "+(row.actual?.total??0)+" 件";for(const item of items){const card=el("div","");card.append(el("small","家居選物 · "+item.id),el("strong",item.name));$("products").append(card)}$("trace").textContent=format(row.trace)}
 }
 if(changed&&!s.host&&!s.closed&&!verifications.length){queueMicrotask(()=>testEntry(backend?"explore":"replay",true).catch(err))}
 const next=s.events.length+"-"+s.closed;if(next!==version){feed(s);
 const chat=$("messages");chat.replaceChildren();
 for(const e of s.events.filter(e=>e.question===s.question&&e.kind.startsWith("Agent "))){
 const bubble=el("div","");bubble.className=e.kind==="Agent 指令"?"userBubble":"assistantBubble";bubble.append(el("b",e.kind==="Agent 指令"?"你 · "+(e.modelChoice||""):"助手"),el("p",e.kind==="Agent 指令"?e.value:e.value.text));
 if(e.value?.diff){bubble.append(disclosure("檢視建議差異",e.value.diff));if(!s.closed){const apply=el("button","套用修改");apply.onclick=()=>withFeedback("套用修改",async()=>{$("source").value=e.value.code;await action("save")});bubble.append(apply)}}chat.append(bubble)}
 if(!chat.childElementCount)chat.append(el("p","描述你觀察到的行為，或交付下一個修改。"));chat.scrollTop=chat.scrollHeight;version=next}
 $("finish").disabled=!s.closed||s.done;
 if(s.score){for(const side of ["backend","frontend"]){$(side+"Note").value=s.score.evidence[side];$(side+"Note").disabled=true}for(const [id,k] of [["a","agent"],["c","code"]]){ $(id).value=s.score[k];$(id+"Note").value=s.score[k+"Note"];$(id).disabled=$(id+"Note").disabled=true}
 const a=s.score.agent,c=s.score.code;$("result").textContent=Object.values(s.score.evidence).includes("證據不足")||a==="證據不足"||c==="證據不足"?"部分能力證據不足":+a>=2&&+c>=2?(+c===3?"高分：已用反例驗證":"能用 Agent，也理解程式"):+a>=2&&+c===1?"基本及格：程式理解僅及原案例":"依兩項能力分別判讀";show("download",true)}
}
for(const id of ["source","cases"])$(id).oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{pending=pending.then(async()=>{let f;try{f=files()}catch{return}await api("save",f)}).catch(err)},600)};
click("create",async()=>{const r=await api("create");location.hash="room="+r.host;location.reload()});
click("copy",async()=>{$("url").select();if(navigator.clipboard)await navigator.clipboard.writeText($("url").value);else if(!document.execCommand("copy"))throw Error("請按 Ctrl+C 複製選取的連結");$("copy").textContent="已複製"});
click("advance",async()=>{const backend=state.question==="backend";if(confirm(backend?"保留後端修改並切到前端題？":"交卷後會鎖定作答，確定送出？"))await action(backend?"next":"submit")});
click("switch",async()=>{if(confirm("保留候選人作答並切題？")){await api("next");await refresh()}});
click("run",()=>testEntry(false));click("replay",()=>testEntry(true));click("agent",async()=>{const text=$("prompt").value.trim();if(!text)return;$("agent").disabled=true;await action("agent",{text,modelChoice:$("modelChoice").value});$("prompt").value=""});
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
async function testEntry(single,initial=false){
 if(running)return;
 const f=files(),question=state.question;
 let cases=single?[{name:"客服操作重播",queries:["燈",$("filter").value],order:[1,0]}]:f.cases;
 if(single==="search"&&$("filter").value!=="桌燈")cases=[{name:"商品搜尋",queries:[$("filter").value],order:[0]}];
 if(single==="explore"){
  const products=f.cases[0].products,request={q:$("query").value,page:Number($("page").value),size:Number($("size").value)};
  const matches=products.filter(p=>p.name.includes(request.q)),offset=(request.page-1)*request.size;
  cases=[{name:"API 試呼叫",products,request,expected:{items:matches.slice(offset,offset+request.size),total:matches.length}}];
 }
 let browserResults;
 running=true;
 try{
  try{browserResults=await evaluateJS(f.code,cases)}catch(e){browserResults={error:e.message}}
  clearTimeout(timer);await pending;await api("run",{...f,question,browserResults,operation:single===true?"replay":single||"suite",initial});await refresh();
 }finally{running=false;$("advance").disabled=state.busy||state.closed}
}



click("newRoom",async()=>{const r=await api("create");location.hash="room="+r.host;location.reload()});
$("prompt").onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();$("agent").click()}};
$("apiForm").onsubmit=e=>{e.preventDefault();withFeedback("執行請求",()=>testEntry("explore"))};
$("shopForm").onsubmit=e=>{e.preventDefault();withFeedback("商品搜尋",()=>testEntry("search"))};

$("prompt").oninput=updateSend;$("modelChoice").onchange=updateSend;
