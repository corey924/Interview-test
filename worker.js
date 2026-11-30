const catalog=["桌燈","壁燈","檯燈","桌椅"].map((name,i)=>({id:String(i+1),name}));
function mockResponse(q){
 const items=catalog.filter(p=>p.name.includes(q));
 return {items,total:items.length};
}
function matches(actual,expected){
 return actual?.total===expected.total && Array.isArray(actual.items) &&
 actual.items.length===expected.items.length && actual.items.every((p,i)=>p.id===expected.items[i].id && p.name===expected.items[i].name);
}
async function replay(factory,c){
 const trace=[],pending=[],tasks=[];
 let actual=null;
 const log=(kind,value)=>trace.push({kind,value:structuredClone(value)});
 const input=factory(q=>new Promise(resolve=>{log("請求",q);pending.push({q,resolve})}),r=>{actual=structuredClone(r);log("畫面更新",r)});
 if(!Array.isArray(c.queries)||!c.queries.length||c.queries.length>12||new Set(c.order).size!==c.queries.length||c.order.length!==c.queries.length)throw Error("請提供每個輸入位置各一次的回傳順序");
 for(const q of c.queries)tasks.push(input(q));
 for(const i of c.order){
  const request=pending[i];if(!request)throw Error("找不到對應請求");
  const response=mockResponse(request.q);log("回應",{q:request.q,...response});request.resolve(response);
  await new Promise(r=>setTimeout(r,0));
 }
 await Promise.all(tasks);
 const expected=mockResponse(c.queries.at(-1));
 return {name:c.name,input:c.queries.at(-1),trace,expected,actual,pass:matches(actual,expected)};
}
self.onmessage=async({data})=>{
 try{
  const backend=data.question==="backend";
  const fn=new Function('"use strict";\n'+data.code+'\nreturn '+(backend?'search':'createSearch'))();
  const rows=[];
  if(!Array.isArray(data.cases)||!data.cases.length||data.cases.length>12)throw Error("請提供 1 至 12 組測試");
  for(const c of data.cases){
   if(!backend){rows.push(await replay(fn,c));continue}
   const actual=await fn(c.products,c.request);
   rows.push({name:c.name,request:c.request,expected:c.expected,actual,pass:matches(actual,c.expected)});
  }
  postMessage({rows});
 }catch(e){postMessage({error:e.message})}
};
