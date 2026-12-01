const $=id=>document.getElementById(id), show=(id,on)=>$(id).hidden=!on;
const params=new URLSearchParams(location.hash.slice(1)), key=params.get("admin")||params.get("room");
const el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
let running=false,switching=false,lastPreview=0,lastExplore=0,state,initialized=false,version="",timer,pending=Promise.resolve();
let refreshId=0,renderedRefresh=0,lastSuite=null;
async function api(op,fields={},signal=AbortSignal.timeout(30000)){
 let res;
 try{
  res=await fetch("/api",{method:"POST",signal,headers:{"Content-Type":"application/json"},body:JSON.stringify({op,key,question:state?.question,resetAt:state?.resetAt,...fields})});
 }catch(error){
  if(signal.aborted)throw signal.reason;
  throw Error("無法連線到面試站台，請檢查網路後再試一次。",{cause:error});
 }
 let data;
 try{data=await res.json()}catch(error){
  if(signal.aborted)throw signal.reason;
  throw Error(res.ok?"面試站台的回應格式有誤。":"面試站台暫時無法回應（HTTP "+res.status+"）。",{cause:error});
 }
 if(!res.ok)throw Error(data?.error||"要求失敗");
 return data;
}
const err=e=>$("error").textContent=e.name==="TimeoutError"?"等待超過 30 秒。請確認結果後再試一次。":e.message;
let activeTask="";
let candidateNameDirty=false;
async function withFeedback(label,fn,trigger){
 if(activeTask)return;
 activeTask=label;
 trigger?.setAttribute("aria-busy","true");
 trigger?.setAttribute("aria-disabled","true");
 updateSend();
 const signal=AbortSignal.timeout(30000);
 const started=performance.now();
 let complete;
 const timeout=new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
 try{$("error").textContent="";complete=await Promise.race([fn(signal),timeout]);signal.throwIfAborted()}
 catch(e){err(e)}
 finally{
  if(complete!==null)await new Promise(resolve=>setTimeout(resolve,Math.max(0,2000-(performance.now()-started))));
  activeTask="";
  trigger?.removeAttribute("aria-busy");
  trigger?.removeAttribute("aria-disabled");
  updateSend();
 }
 if(!signal.aborted&&typeof complete==="function")complete();
}
function click(id,fn){const button=$(id);button.onclick=()=>withFeedback(button.textContent,fn,button)}
let explorationVersion="",explorationSamples=null,renderedSamples;
function exploration(){
 if(!state||state.host)return null;
 const version=[state.question,state.resetAt,state.events.length].join(":");
 if(version===explorationVersion)return explorationSamples;
 explorationVersion=version;
 const events=state.events.filter(e=>e.question===state.question&&e.id>state.resetAt);
 if(events.some(e=>e.kind==="Agent 指令"))return explorationSamples=null;
 const operation=state.question==="backend"?"explore":"search";
 const samples=new Map();
 for(const event of events){
  if(event.operation!==operation||!Array.isArray(event.value))continue;
  for(const row of event.value){
   const signature=operation==="explore"?row.request:[row.input,row.sort];
   if(signature)samples.set(JSON.stringify(signature),row);
  }
 }
 return explorationSamples=[...samples.values()].slice(-2);
}
function copiedTask(text){
 const normalized=value=>value.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
 let remaining=normalized(text);
 for(const id of ["taskTitle","taskIssue","taskTarget"]){
  const fragment=normalized($(id).textContent);
  if(fragment)remaining=remaining.replaceAll(fragment,"");
 }
 return !remaining;
}
function updateSend(){
 const samples=exploration();
 const ready=samples?.length===2;
 const prompt=$("prompt").value.trim();
 const observation=$("observation").value.trim();
 show("observationGroup",ready);
 $("explorationStatus").textContent=!samples?"":!ready?"先試一次不同的條件，取得兩組可比較的結果。":copiedTask(observation)?"先用自己的話記下條件與結果的差異，再向 Agent 提問。":prompt&&copiedTask(prompt)?"請寫下你想請 Agent 檢查或驗證的事項。":"把觀察當作證據，請 Agent 協助確認你的推論。";
 $("agent").disabled=!state||state.closed||state.busy||!!activeTask||!$("modelChoice").value||copiedTask(prompt)||(!!samples&&(!ready||copiedTask(observation)));
}
function showExplorationSamples(){
 const samples=exploration();
 if(samples===renderedSamples)return;
 renderedSamples=samples;
 show("comparisonSamples",samples?.length===2);
 $("comparisonSamples").replaceChildren(...(samples??[]).map(row=>{
  const result=row.request
   ? "q="+row.request.q+"，page="+row.request.page+"，size="+row.request.size+" → "+itemNames(row.actual)+"，total="+(row.actual?.total??"未回傳")
   : "搜尋「"+visibleQuery(row.input)+"」／"+(row.sort==="price-asc"?"價格排序":"預設排序")+" → "+itemNames(row.actual);
  return el("li",result);
 }));
}
const codeTokens=/(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\x60(?:\\[\s\S]|[^\x60\\])*(?:\x60|$))|(?<keyword>\b(?:async|await|break|case|catch|class|const|continue|default|delete|else|export|finally|for|function|if|import|in|instanceof|let|new|of|return|switch|throw|try|typeof|var|void|while|yield)\b)|(?<literal>\b(?:true|false|null|undefined|\d+(?:\.\d+)?)\b)|(?<call>[A-Za-z_$][\w$]*(?=\s*\())/g;
let highlightedSource;
function syncCodeScroll(){
 const source=$("source");
 $("sourceHighlight").scrollTop=$("sourceLines").parentElement.scrollTop=source.scrollTop;
 $("sourceHighlight").scrollLeft=source.scrollLeft;
}
function highlightSource(){
 const code=$("source").value;
 if(code===highlightedSource)return;
 highlightedSource=code;
 const fragment=document.createDocumentFragment();
 let end=0;
 for(const match of code.matchAll(codeTokens)){
  const token=el("span",match[0]);
  token.className="syntax-"+Object.keys(match.groups).find(key=>match.groups[key]!==undefined);
  fragment.append(code.slice(end,match.index),token);
  end=match.index+match[0].length;
 }
 fragment.append(code.slice(end),"\n");
 $("sourceHighlight").replaceChildren(fragment);
 $("sourceLines").textContent=code.split("\n").map((_,index)=>index+1).join("\n")+"\n";
 syncCodeScroll();
}
let promptHistory=null;
function browsePrompt(event){
 const prompt=event.currentTarget;
 const older=event.key==="ArrowUp";
 if(!older&&event.key!=="ArrowDown")return;
 if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||prompt.selectionStart!==prompt.selectionEnd)return;
 const caret=prompt.selectionStart;
 if(older?prompt.value.slice(0,caret).includes("\n"):prompt.value.slice(caret).includes("\n"))return;
 if(!promptHistory){
  if(!older||!state)return;
  const entries=state.events.filter(e=>e.kind==="Agent 指令"&&e.question===state.question&&e.id>state.resetAt).map(e=>e.value);
  if(!entries.length)return;
  promptHistory={entries,index:entries.length,draft:prompt.value,caret};
 }
 const history=promptHistory;
 event.preventDefault();
 history.index=Math.min(history.entries.length,Math.max(0,history.index+(older?-1:1)));
 prompt.value=history.entries[history.index]??history.draft;
 const restoring=history.index===history.entries.length;
 const position=restoring?history.caret:older?0:prompt.value.length;
 prompt.setSelectionRange(position,position);
 if(restoring)promptHistory=null;
 updateSend();
}
function disclosure(title,value){const d=el("details","");d.append(el("summary",title),el("pre",format(value)));return d}
function files(){
 let cases;
 try{cases=JSON.parse($("cases").value)}catch{throw Error("請修正 cases.json 的 JSON 語法")}
 if(!Array.isArray(cases))throw Error("測試資料必須是 JSON 陣列");
 return {code:$("source").value,cases};
}
async function action(op,fields={},signal){clearTimeout(timer);await pending;const result=await api(op,{...files(),...fields},signal);await refresh(signal);return result}
function format(v){return typeof v==="string"?v:JSON.stringify(v,null,2)}
function itemNames(response){
 if(!Array.isArray(response?.items))return "未回傳商品清單";
 return response.items.map(item=>{
  const name=item?.name??"（缺少品名）";
  return Number.isFinite(item?.price)?name+" $"+item.price.toLocaleString("en-US"):name;
 }).join("、")||"沒有商品";
}
function outcome(row){
 const summary=response=>itemNames(response)+(Number.isInteger(response?.total)?"（"+response.total+" 件）":"");
 return "預期："+summary(row.expected)+" ｜ 實際："+summary(row.actual);
}
function visibleQuery(query){
 return String(query).replace(/^\s+|\s+$/g,spaces=>"␠".repeat(spaces.length));
}
function proposedChanges(reply,question){
 if(reply.code)return [reply.code];
 if(reply.text.startsWith("回覆中途截斷")||reply.text.startsWith("The reply was cut short"))return [];
 const entry=question==="frontend"?"createSearch":"search";
 const declaration=new RegExp("^[ \\t]*(?:(?:async\\s+)?function\\s+"+entry+"\\s*\\(|(?:const|let|var)\\s+"+entry+"\\s*=)","m");
 const blocks=reply.text.matchAll(/^[ \t]*`{3}([^\r\n`]*)\r?\n([\s\S]*?)^[ \t]*`{3}[ \t]*\r?$/gm);
 const jsBlocks=Array.from(blocks).filter(block=>/^(?:javascript|js)?$/i.test(block[1].trim()));
 return [...new Set(jsBlocks.map(block=>block[2].trim()).filter(code=>declaration.test(code)))];
}
function addAgentChanges(bubble,reply,s){
 const changes=proposedChanges(reply,s.question);
 if(reply.diff)bubble.append(disclosure("檢視建議差異",reply.diff));
 for(const [index,code] of changes.entries()){
  if(!reply.diff)bubble.append(disclosure(changes.length>1?"檢視版本 "+(index+1):"檢視建議程式",code));
  if(s.closed||s.host)continue;
  const label=changes.length>1?"套用版本 "+(index+1):"套用修改";
  const button=el("button",label);
  button.onclick=()=>withFeedback(label,async signal=>{
   const previous=$("source").value;
   if(previous.trim()===code.trim())return;
   await evaluateJS(code,[],true);
   if(state.closed||state.question!==s.question||state.resetAt!==s.resetAt)throw Error("題目已變更，請重新確認建議");
   if($("source").value!==previous)throw Error("工作區已修改，請重新確認建議");
   const snapshot=files();
   clearTimeout(timer);
   await pending;
   await api("save",{...snapshot,code},signal);
   if($("source").value===previous)$("source").value=code;
   await refresh(signal);
  },button);
  bubble.append(button);
 }
}
function traceText(row){
 return row.trace.map(({kind,value})=>{
  if(kind==="請求")return "送出搜尋「"+visibleQuery(value)+"」";
  if(kind==="回應")return "收到「"+visibleQuery(value.q)+"」回應："+itemNames(value);
  return "畫面更新："+itemNames(value);
 }).join("\n");
}
function showFrontendSuite(suite,visible){
 show("suiteDetails",visible);
 if(!visible){lastSuite=null;return}
 if(lastSuite===suite.id)return;
 lastSuite=suite.id;
 const cases=suite.value.map(row=>{
  const details=el("details","");
  details.open=!row.pass;
  details.append(el("summary",(row.pass?"✓ ":"✗ ")+row.name),el("p",outcome(row)),el("pre",traceText(row)));
  return details;
 });
 $("suiteDetails").replaceChildren(...cases);
}
const taipeiClock=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function timestamp(epoch){return taipeiClock.format(new Date(epoch*1000))}
function feed(s){
 for(const e of s.events.slice($("feed").childElementCount)){
  const box=el("div","");
  const names={suite:"驗證全部案例",explore:"試呼叫 API",search:"搜尋商品",replay:"重現舊回應覆蓋"};
  const title=e.kind==="執行驗證"?(names[e.operation]||e.kind):e.kind;
  box.append(el("b","#"+e.id+"　"+(e.question==="frontend"?"前端":"後端")+"／"+title+"　"+timestamp(e.at)));
  if(e.modelChoice)box.append(el("small","　"+e.modelChoice));
  if(e.kind==="程式修改"||e.kind==="測試資料")box.append(disclosure("查看修改",e.value));
  else if(["執行驗證","初始問題展示"].includes(e.kind)){
   box.append(el("p",Array.isArray(e.value)?e.value.filter(r=>r.pass).length+" / "+e.value.length+" 個案例符合預期":"執行失敗"),disclosure("查看執行明細",e.value));
  }else if(e.kind==="Agent 回覆")box.append(disclosure("查看回覆",e.value.text));
  else if(e.kind==="Agent 指令")box.append(disclosure("查看指令",e.value));
  else box.append(el("p",format(e.value)));
  $("feed").prepend(box);
 }
}
for(const [id,title,levels] of [
 ["a","如何使用 Agent？",["未能交付任務","能提出要求","會檢查並調整建議","會用驗證結果修正方向"]],
 ["c","如何判斷程式正確？",["無法說明結果","能說明原案例","能預測反例","能驗證並解釋反例"]]
]){
 const label=el("label",title),sel=el("select","");sel.id=id;
 sel.add(new Option("請選擇",""));sel.add(new Option("沒有觀察到","證據不足"));
 levels.forEach((text,i)=>sel.add(new Option(i+" · "+text,String(i))));
 label.append(sel);$("rubrics").append(label);
}
async function refresh(signal){
 const id=++refreshId,previous=state?.events??[],afterEvent=previous.length;
 const s=await api("state",{afterEvent},signal);
 if(id<renderedRefresh)return;
 renderedRefresh=id;
 if(s.eventsAfter===afterEvent)s.events=s.events.length?previous.concat(s.events):previous;
 const backend=s.question==="backend";
 const spacesTask=!backend&&s.frontendTask==="trim-search";
 const priceTask=!backend&&s.frontendTask==="price-sort";
 const changed=state?.question!==s.question||state?.resetAt!==s.resetAt;state=s;
 if(!initialized||changed){clearTimeout(timer);$("prompt").value=$("observation").value="";promptHistory=null;show("entry",false);show("room",true);for(const id of ["invite","ratings","controls"])show(id,s.host);for(const id of ["candidate","agentPanel","share"])show(id,!s.host);
 $("mode").textContent=s.host?"面試官　／　"+s.mode:"候選人";$("url").value=location.origin+"/#room="+s.guest;$("source").value=s.code;$("cases").value=JSON.stringify(s.cases,null,2);initialized=true;
 $("modelChoice").replaceChildren(new Option("選擇適合任務的模型",""),...s.modelChoices.map(m=>new Option(m,m)));
 $("requestSummary").textContent="";
 $("endpointResult").textContent="執行請求後，這裡會顯示 Response JSON。";
 $("filter").value=priceTask?"燈":spacesTask?" 桌燈 ":"桌燈";
 $("sortOrder").value=priceTask?"price-asc":"default";
 $("products").replaceChildren();
 $("productCount").textContent="輸入關鍵字查看商品";
 delete $("productCount").dataset.result;
 $("replayResult").textContent="進入本題時會自動重播一次。";
 delete $("replayActual").dataset.result;
 $("trace").textContent="";
 lastPreview=lastExplore=0;
 if(s.question==="frontend"){
  $("taskTitle").textContent=priceTask?"商品搜尋與價格排序":spacesTask?"商品搜尋輸入":"商品搜尋結果";
  $("taskIssue").textContent=priceTask?"從預填的搜尋條件開始。保持關鍵字，切換排序再搜尋一次，比較商品卡上的順序和價格。":spacesTask?"使用同一個關鍵字，改變輸入格式後比較結果。":"重現兩次搜尋，比較輸入與最後留下的商品清單。";
  $("taskTarget").textContent=priceTask?"驗收規則：預設排序沿用 API 順序，價格排序依金額由低到高。切換排序時，搜尋結果的總筆數相同。":spacesTask?"驗收規則：關鍵字頭尾的空白不影響搜尋結果。":"驗收規則：最後的清單對應最新一次查詢。";
  $("sourceName").textContent="search-view.js";
  $("sourceContract").textContent=priceTask?"前端模擬 API 的商品另有 price 欄位。預設排序沿用 API 順序。":"模擬 API 與後端題作答獨立。";
  $("q").value=priceTask?"如果再加入一件 $99 的商品，你預期它排在哪裡？原始資料的順序會改變嗎？":spacesTask?"你的修法會保留名稱中間的空白嗎？":"debounce 能保證最後顯示哪個結果嗎？";
  show("preview",true);
 }
 if(!s.host){
  $("taskTitle").textContent=backend?"商品搜尋 API":priceTask?"商品搜尋與價格排序":$("taskTitle").textContent;
  $("taskIssue").textContent=backend?"先看預填請求的結果，再改一個條件試一次。":priceTask?"先看目前的商品清單，再換一個選項搜尋一次。":$("taskIssue").textContent;
  $("taskTarget").textContent="記下兩次結果的差異。修正後，用同樣的操作確認，再執行全部案例。";
  $("sourceContract").textContent=backend?"可在 API 試呼叫查看目前程式回傳的資料。":priceTask?"商品資料包含 id、name 與 price。":$("sourceContract").textContent;
 }}
 if(s.host){
  if($("source").value!==s.code)$("source").value=s.code;
  const cases=format(s.cases);
  if($("cases").value!==cases)$("cases").value=cases;
 }
 if(s.host&&typeof s.candidateName==="string"){
  show("candidateIdentity",true);
  if(!candidateNameDirty)$("candidateName").value=s.candidateName;
  updateCandidateName();
 }
 highlightSource();
 $("source").readOnly=$("cases").readOnly=s.host||s.closed||running;
 $("clock").textContent=!s.start?"等待候選人":s.closed?"作答結束":"剩餘 "+new Date(Math.max(0,s.start+900-s.now)*1000).toISOString().slice(14,19);
 show("explorer",backend);show("sortField",priceTask);show("replayPanel",!backend&&!spacesTask&&!priceTask);show("observer",s.host);document.body.classList.toggle("candidateView",!s.host);
 $("reset").disabled=s.closed||s.busy||running;
 const asked=s.events.filter(e=>e.kind==="面試官追問"&&e.question===s.question).at(-1);show("followup",!s.host&&!!asked);if(asked)$("followup").textContent="面試官追問　"+asked.value;
 $("chatState").textContent=s.busy?"助手處理中…":"";
 for(const id of ["execute","searchBtn","sortOrder","query","page","size","modelChoice"])$(id).disabled=s.host||s.closed;
 if(backend){try{$("catalog").textContent="測試目錄："+files().cases[0].products.map(p=>p.name).join("、")}catch{}}
 const verifications=s.events.filter(e=>e.id>s.resetAt&&["執行驗證","初始問題展示"].includes(e.kind)&&e.question===s.question);
 const verification=verifications.filter(e=>e.operation==="explore").at(-1);
 if(backend&&verification&&verification.id!==lastExplore){
  lastExplore=verification.id;
  const r=verification.value[0];
  if(r){
   const request="GET /products/search?"+new URLSearchParams(r.request);
   const actual="實際總筆數 "+(r.actual?.total??"未回傳");
   const verdict=!s.host||verification.kind==="初始問題展示"?actual:r.pass?"符合預期":"結果不符，預期總筆數 "+r.expected.total+"，"+actual;
   $("requestSummary").textContent=request+" ｜ "+verdict;
  }else $("requestSummary").textContent="執行失敗";
  $("endpointResult").textContent=format(r?r.actual:verification.value);
 }
 const suite=verifications.filter(e=>e.operation==="suite").at(-1);
 let casesChanged=false;
 if(suite&&!s.host){
  try{casesChanged=format(files().cases)!==format(s.cases)}catch{casesChanged=true}
 }
 const stale=suite&&(casesChanged||$("source").value!==s.code||s.events.some(e=>e.question===s.question&&e.id>suite.id&&["程式修改","測試資料"].includes(e.kind)));
 const rows=suite?.value;
 $("verdict").textContent=!suite?"尚未執行全部案例。":stale?"作答已修改，請重新驗證。":Array.isArray(rows)?(rows.every(r=>r.pass)?"全部通過":"尚未通過")+" · "+rows.filter(r=>r.pass).length+"/"+rows.length+"　"+rows.map(r=>(r.pass?"✓ ":"✗ ")+r.name).join("　"):"執行失敗："+format(rows);
 showFrontendSuite(suite,!backend&&!stale&&Array.isArray(rows));
 for(const id of ["ask","agent","run","replay","switch"])$(id).disabled=!s.start||s.closed||(id==="agent"&&s.busy);
 showExplorationSamples();
 updateSend();
 show("switch",s.host&&backend);show("replay",!s.host);
 $("filter").readOnly=s.host||s.closed;
 $("stage").textContent=(backend?"第 1 / 2 題 · 後端 API":"第 2 / 2 題 · 前端畫面")+" ｜ "+(!s.start?"等待進場":s.done?"評分完成":s.closed?"作答結束":"作答中");
 $("next").textContent=s.closed?"已停止作答，請面試官完成評分。":backend?(s.reminded?"已過 6 分鐘，可完成目前驗證後切題。":"可提早切題，兩題共用 15 分鐘。"):"測試前端頁面並驗證全部案例，完成後交卷。";
 show("advance",!s.host&&!s.closed);$("advance").disabled=s.busy||running;
 $("advance").textContent=backend?"送出後端題，進入前端題":"完成並交卷";
 if(s.host&&s.switchRequested&&backend){$("switch").textContent="等待候選人工作區同步";$("switch").disabled=true}
 if(!s.host&&s.switchRequested&&backend&&!s.busy&&!s.closed&&!running&&!switching&&!activeTask){
  switching=true;
  try{await action("next");return}finally{switching=false}
 }
 const replay=verifications.filter(e=>e.operation==="replay").at(-1);
 if(replay){
  const row=Array.isArray(replay.value)?replay.value.at(-1):null;
  $("replayResult").textContent=row?(row.pass?"重播符合預期":"重播結果不符")+" ｜ "+outcome(row):"重播失敗";
  $("trace").textContent=row?traceText(row):format(replay.value);
  $("replayActual").dataset.result=row?.pass?"pass":row?"fail":"error";
 }
 const latest=verifications.filter(e=>["search","replay"].includes(e.operation)).at(-1);
 if(latest&&latest.id!==lastPreview){
  lastPreview=latest.id;const row=Array.isArray(latest.value)?latest.value.at(-1):null;
  $("products").replaceChildren();
  if(row){
   $("filter").value=row.input;
   if(row.sort)$("sortOrder").value=row.sort;
   const label=latest.operation==="replay"?"舊回應覆蓋重播":"搜尋「"+visibleQuery(row.input)+"」";
   const initial=!s.host||latest.kind==="初始問題展示";
   $("productCount").dataset.result=initial?"observation":row.pass?"pass":"fail";
   $("productCount").textContent=initial?label+" ｜ 畫面顯示："+itemNames(row.actual):label+" ｜ "+(row.pass?"符合預期":"結果不符")+" ｜ "+outcome(row);
   const items=Array.isArray(row.actual?.items)?row.actual.items:[];
   for(const item of items){
    const card=el("div","");
    card.append(el("small","家居選物 · "+item?.id),el("strong",item?.name));
    if(Number.isFinite(item?.price))card.append(el("strong","NT$ "+item.price.toLocaleString("en-US")));
    $("products").append(card);
   }
  }else{
   $("productCount").dataset.result="fail";
   $("productCount").textContent="執行失敗";
  }
 }
 if(changed&&!s.host&&!s.closed&&!verifications.length){queueMicrotask(()=>testEntry(backend?"explore":spacesTask||priceTask?"search":"replay",true).catch(err))}
 if(s.host)feed(s);
 else{
 const turns=s.events.filter(e=>e.id>s.resetAt&&e.question===s.question&&e.kind.startsWith("Agent "));
 const next=[s.question,s.resetAt,turns.at(-1)?.id,s.closed].join(":");
 if(next!==version){
 const chat=$("messages");chat.replaceChildren();
 for(const e of turns){
 const bubble=el("div","");bubble.className=e.kind==="Agent 指令"?"userBubble":"assistantBubble";bubble.append(el("b",e.kind==="Agent 指令"?"你 · "+(e.modelChoice||""):"助手"),el("p",e.kind==="Agent 指令"?e.value:e.value.text));
 if(e.kind==="Agent 回覆")addAgentChanges(bubble,e.value,s);
 chat.append(bubble)}
 if(!chat.childElementCount)chat.append(el("p","描述你觀察到的行為，或交付下一個修改。"));chat.scrollTop=chat.scrollHeight;version=next}
 }
 $("finish").disabled=!s.closed||s.done;
 if(s.score){$("a").value=s.score.agent;$("c").value=s.score.code;$("scoreNote").value=s.score.note||"";$("scoreNote").disabled=$("a").disabled=$("c").disabled=true;
 const a=s.score.agent,c=s.score.code;$("result").textContent=Object.values(s.score.evidence).includes("證據不足")||a==="證據不足"||c==="證據不足"?"部分能力證據不足":+a>=2&&+c>=2?(+c===3?"高分：已用反例驗證":"能用 Agent，也理解程式"):+a>=2&&+c===1?"基本及格：程式理解僅及原案例":"依兩項能力分別判讀";show("download",true);show("downloadReport",true)}
}
for(const id of ["source","cases"])$(id).oninput=()=>{if(id==="source")highlightSource();clearTimeout(timer);timer=setTimeout(()=>{pending=pending.then(async()=>{let f;try{f=files()}catch{return}await api("save",f)}).catch(err)},600)};
$("source").onscroll=syncCodeScroll;
function openRoom(host){location.hash="room="+host;location.reload()}
click("create",async signal=>{const r=await api("create",{},signal);return ()=>openRoom(r.host)});
click("copy",async()=>{$("url").select();if(navigator.clipboard)await navigator.clipboard.writeText($("url").value);else if(!document.execCommand("copy"))throw Error("請按 Ctrl+C 複製選取的連結");$("copy").textContent="已複製"});
click("advance",async signal=>{const backend=state.question==="backend";if(!confirm(backend?"保留後端修改並切到前端題？":"交卷後會鎖定作答，確定送出？"))return null;await action(backend?"next":"submit",{},signal)});
click("switch",async signal=>{if(!confirm("保留候選人作答並切題？"))return null;await api("next",{},signal);await refresh(signal)});
click("run",signal=>testEntry(false,false,signal));click("replay",signal=>testEntry("replay",false,signal));click("agent",async signal=>{
 const text=$("prompt").value.trim();
 const samples=exploration();
 const observation=$("observation").value.trim();
 if(copiedTask(text)||(samples&&(samples.length!==2||copiedTask(observation))))return null;
 const english=/^[\x00-\x7f]*$/.test(observation+text);
 const message=samples?(english?"Observation: ":"觀察：")+observation+(english?"\n\nQuestion: ":"\n\n提問：")+text:text;
 $("agent").disabled=true;
 const result=await action("agent",{text:message,modelChoice:$("modelChoice").value},signal);
 if(result.failed)return false;
 if($("prompt").value.trim()===text){$("prompt").value="";promptHistory=null}
});
click("ask",async signal=>{await api("ask",{text:$("q").value},signal);await refresh(signal)});
function updateCandidateName(){
 candidateNameDirty=$("candidateName").value.trim()!==(state?.candidateName??"");
 $("saveName").disabled=!candidateNameDirty;
}
$("candidateName").oninput=updateCandidateName;
click("saveName",async signal=>{
 const candidateName=$("candidateName").value.trim();
 await api("name",{candidateName},signal);
 if($("candidateName").value.trim()===candidateName)candidateNameDirty=false;
 await refresh(signal);
});
click("finish",async signal=>{
 if(!$("a").value||!$("c").value)throw Error("請先選擇兩項評級");
 const candidateName=$("candidateName").value.trim();
 await api("score",{agent:$("a").value,code:$("c").value,note:$("scoreNote").value,candidateName},signal);
 if($("candidateName").value.trim()===candidateName)candidateNameDirty=false;
 await refresh(signal);
});
function exportResult(){
 if(!state?.host||!state.score)throw Error("請先完成評分");
 if(candidateNameDirty)throw Error("請先儲存姓名");
 return {
  candidateName:state.candidateName??"",
  startedAt:state.start?timestamp(state.start):null,
  scoredAt:state.scoredAt?timestamp(state.scoredAt):null,
  answers:{...state.answers,[state.question]:{code:state.code,cases:state.cases}},
  score:state.score,timeZone:"Asia/Taipei",mode:state.mode,
  events:state.events.map(event=>({...event,at:timestamp(event.at)}))
 };
}
function downloadResult(result,format,body,type){
 const name=result.candidateName.replace(/[<>:"/\\|?*]/g,"_").slice(0,60)||"未填姓名";
 const date=(result.scoredAt??result.startedAt??"").slice(0,10);
 const link=el("a","");
 link.href=URL.createObjectURL(new Blob([body],{type}));
 link.download=["面試結果",name,date].filter(Boolean).join("-")+"."+format;
 link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),1500);
}
function renderReport(result){
 const report=document.implementation.createHTMLDocument("面試結果");
 report.documentElement.lang="zh-Hant";
 const encoding=report.createElement("meta");
 encoding.setAttribute("charset","utf-8");
 report.head.prepend(encoding);
 const policy=report.createElement("meta");
 policy.httpEquiv="Content-Security-Policy";
 policy.content="default-src 'none'; style-src 'unsafe-inline'";
 report.head.append(policy);
 const add=(parent,tag,text)=>{
  const node=report.createElement(tag);
  node.textContent=text;
  parent.append(node);
  return node;
 };
 add(report.head,"style","body{font:16px/1.6 system-ui,sans-serif;max-width:840px;margin:32px auto;padding:0 20px;color:#203748}h1,h2{line-height:1.3}section{margin:24px 0;border-top:1px solid #cad5e1;padding-top:10px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eff3f7;padding:12px}p{white-space:pre-wrap}li{margin:.3em 0}");
 add(report.body,"h1","面試結果");
 add(report.body,"p","候選人："+(result.candidateName||"未填寫")+"\n進場："+(result.startedAt||"—")+"\n評分："+(result.scoredAt||"—")+"（台北時間）");
 const ratings=add(report.body,"section","");
 add(ratings,"h2","面試官評分");
 add(ratings,"p","Agent 協作："+$("a").selectedOptions[0].textContent+"\n程式理解："+$("c").selectedOptions[0].textContent+"\n"+$("result").textContent);
 if(result.score.note)add(ratings,"p","補充觀察："+result.score.note);
 for(const [side,label] of [["backend","後端 API"],["frontend","前端畫面"]]){
  const section=add(report.body,"section","");
  add(section,"h2",label);
  const runs=result.events.filter(event=>event.question===side&&event.kind==="執行驗證");
  if(!runs.length)add(section,"p","沒有驗證紀錄");
  else{
   const list=add(section,"ul","");
   for(const run of runs){
    const rows=run.value;
    const summary=Array.isArray(rows)?rows.filter(row=>row.pass).length+"/"+rows.length+" 個案例符合預期":"執行失敗";
    add(list,"li",run.at+" ｜ "+summary);
   }
  }
  const answer=result.answers[side];
  if(answer){
   const details=add(section,"details","");
   add(details,"summary","查看作答程式");
   add(details,"pre",answer.code);
  }
 }
 return "<!doctype html>\n"+report.documentElement.outerHTML;
}
click("download",()=>{
 const result=exportResult();
 downloadResult(result,"json",JSON.stringify(result,null,2),"application/json");
});
click("downloadReport",()=>{
 const result=exportResult();
 downloadResult(result,"html",renderReport(result),"text/html;charset=utf-8");
});
if(params.has("admin")){show("create",true);$("intro").textContent="全端商品搜尋實作依序完成後端 API 與前端 JavaScript。候選人開啟連結後，兩題共用 15 分鐘。"}
else if(key)(async function poll(){try{await refresh()}catch(e){err(e)}setTimeout(poll,1000)})();
function evaluateJS(code,cases,checkOnly=false){
 return new Promise((resolve,reject)=>{
  const worker=new Worker("/worker.js");
  function finish(fn,value){clearTimeout(timeout);worker.terminate();fn(value)}
  const timeout=setTimeout(()=>finish(reject,Error("程式執行超時")),1500);
  worker.onmessage=({data})=>data.error?finish(reject,Error(data.error)):finish(resolve,data.rows);
  worker.onerror=e=>finish(reject,Error(e.message));worker.postMessage({code,cases,question:state.question,checkOnly});
 });
}
async function testEntry(single,initial=false,signal){
 if(running)return false;
 const f=files(),{question,resetAt}=state;
 let cases=f.cases;
 if(single==="replay")cases=[{name:"舊回應覆蓋重播",queries:["燈","桌燈"],order:[1,0]}];
 if(single==="search"){
  const query=$("filter").value;
  const expectedQuery=state.frontendTask==="trim-search"?query.trim():query;
  const sort=state.frontendTask==="price-sort"?$("sortOrder").value:undefined;
  cases=[{name:"商品搜尋",queries:[query],order:[0],expectedQuery,sort}];
 }
 if(single==="explore"){
  const products=f.cases[0].products,request={q:$("query").value,page:Number($("page").value),size:Number($("size").value)};
  const matches=products.filter(p=>p.name.includes(request.q)),offset=(request.page-1)*request.size;
  cases=[{name:"API 試呼叫",products,request,expected:{items:matches.slice(offset,offset+request.size),total:matches.length}}];
 }
 let browserResults;
 running=true;
 $("source").readOnly=$("cases").readOnly=true;
 $("advance").disabled=$("reset").disabled=true;
 try{
  try{browserResults=await evaluateJS(f.code,cases)}catch(e){browserResults={error:e.message}}
  clearTimeout(timer);await pending;await api("run",{...f,question,resetAt,browserResults,operation:single||"suite",initial},signal);await refresh(signal);
  return Array.isArray(browserResults);
 }finally{
  running=false;
  $("source").readOnly=$("cases").readOnly=state.host||state.closed;
  $("advance").disabled=$("reset").disabled=state.busy||state.closed;
 }
}



click("reset",async signal=>{
 if(!confirm("將本題程式、測試資料與對話還原到起始狀態？倒數會繼續。"))return null;
 clearTimeout(timer);await pending;await api("reset",{},signal);
 $("filter").value=$("query").value="桌燈";$("page").value=1;$("size").value=3;
 await refresh(signal);
});
let roomRequestId;
click("newRoom",async signal=>{
 const tab=window.open("about:blank","_blank");
 if(!tab)throw Error("請允許此網站開啟新分頁後再試一次");
 tab.opener=null;
 tab.document.title="正在建立面試場次";
 tab.document.body.textContent="正在建立面試場次…";
 roomRequestId??=Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
 try{
  const room=await api("create",{requestId:roomRequestId},signal);
  return ()=>{
   if(tab.closed){err(Error("新分頁已關閉，請再按一次另開面試場次"));return}
   tab.location.replace(location.origin+location.pathname+"#room="+room.host);
   roomRequestId=undefined;
  };
 }catch(error){tab.close();throw error}
});
$("prompt").onkeydown=e=>{
 if(e.isComposing||e.keyCode===229)return;
 if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();$("agent").click();return}
 browsePrompt(e);
};
$("apiForm").onsubmit=e=>{e.preventDefault();withFeedback("執行請求",signal=>testEntry("explore",false,signal),$("execute"))};
$("shopForm").onsubmit=e=>{e.preventDefault();withFeedback("商品搜尋",signal=>testEntry("search",false,signal),$("searchBtn"))};

$("prompt").oninput=()=>{promptHistory=null;updateSend()};$("modelChoice").onchange=updateSend;
$("observation").oninput=updateSend;
