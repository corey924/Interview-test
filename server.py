import difflib
import json
import os
import re
import secrets
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
CONTRACT = """/** @typedef {{id: string, name: string}} Product
 * @typedef {{items: Product[], total: number}} SearchResponse */"""
START = CONTRACT + """
/** @returns {SearchResponse} */
function search(products, { q, page, size }) {
  const offset = (page - 1) * size;
  const items = products.slice(offset, offset + size)
    .filter(product => product.name.includes(q));
  return { items, total: items.length };
}"""
FIX = START[:START.index("  const items")] + """  const matches = products.filter(product => product.name.includes(q));
  return { items: matches.slice(offset, offset + size), total: matches.length };
}"""
PRODUCTS = [{"id":str(i+1),"name":name} for i,name in enumerate(["書架","座椅","花瓶","桌燈","壁燈","立燈"])]
BASE = [{"name":"首頁之外的商品","products":PRODUCTS,"request":{"q":"桌燈","page":1,"size":3},"expected":{"items":[PRODUCTS[3]],"total":1}},
        {"name":"多頁搜尋的第二頁","products":PRODUCTS,"request":{"q":"燈","page":2,"size":2},"expected":{"items":[PRODUCTS[5]],"total":3}}]
JS_START = CONTRACT + """
/** searchAPI(q) 回傳 Promise<SearchResponse>；render(response) 更新列表。 */
function createSearch(searchAPI, render) {
  return async function onInput(q) {
    const response = await searchAPI(q);
    render(response);
  };
}"""
JS_FIX = JS_START.replace("  return async", "  let latest = 0;\n  return async").replace("    const response", "    const request = ++latest;\n    const response").replace("    render(response);", "    if (request === latest) render(response);")
JS_CASES = [{"name":"正常回傳","queries":["燈","桌燈"],"order":[0,1]},
            {"name":"舊請求最後回傳","queries":["燈","桌燈"],"order":[1,0]}]
MODEL_CHOICES = ("Claude Opus 5.5","Claude Sonnet 5.5","GPT-6.2 Astra","GPT-6.2 Sol","Gemini 4 Neon")
sessions = {}
lock = threading.RLock()
admin = secrets.token_urlsafe(24)
model = os.getenv("INTERVIEW_MODEL", "")
mode = model or "內建 JavaScript 演練助手（規則式）"

def diff(a,b):
    return "\n".join(difflib.unified_diff(a.splitlines(),b.splitlines(),fromfile="原始",tofile="修改",lineterm=""))

def assist(prompt, code, cases, history, frontend=False):
    english = bool(re.search(r"[A-Za-z]", prompt)) and all(ord(c) < 128 or not c.isalpha() for c in prompt)
    language = "Only if the user question is entirely English, reply in English; otherwise use Taiwanese Traditional Chinese and retain English technical terms." if english else "使用臺灣慣用的繁體正體中文，例如程式碼、資料列、欄位、查詢；專業術語可保留英文。避免簡體用字。"
    if model:
        signature = "createSearch(searchAPI, render)" if frontend else "search(products, {q,page,size})"
        messages = [{"role":"system","content":f'Help debug JavaScript {signature}. Preserve the supplied API. Return JSON with text (explanation) and code (complete replacement or empty string). '+language}]
        messages[0]["content"] += " Answer the latest user question directly, using earlier turns when relevant. Prefer a brief answer. Only propose code if requested. Do not reveal the serving model or provider. Default to Taiwanese Traditional Chinese with English technical terms unless the entire user question is in English."
        messages[0]["content"] += "\nReference workspace data: "+json.dumps({"code":code,"tests":cases},ensure_ascii=False)
        messages.extend(history)
        messages.append({"role":"user","content":prompt+"\n"+language})
        url = os.getenv("INTERVIEW_API_BASE","http://127.0.0.1:11434/v1").rstrip("/")+"/chat/completions"
        headers = {"Content-Type":"application/json"}
        if os.getenv("INTERVIEW_API_KEY"):
            headers["Authorization"]="Bearer "+os.environ["INTERVIEW_API_KEY"]
        payload={"model":model,"messages":messages,"temperature":0,"response_format":{"type":"json_object"}}
        local_ollama = url == "http://127.0.0.1:11434/v1/chat/completions"
        if local_ollama:
            url="http://127.0.0.1:11434/api/chat"
            schema={"type":"object","required":["text","code"],"properties":{"text":{"type":"string"},"code":{"type":"string"}}}
            payload={"model":model,"messages":messages,"stream":False,"format":schema,"keep_alive":"30m","options":{"temperature":0,"num_predict":1200}}
        req=urllib.request.Request(url,json.dumps(payload).encode(),headers)
        with urllib.request.urlopen(req,timeout=120 if local_ollama else 50) as response:
            result=json.load(response)
        message=result["message"] if local_ollama else result["choices"][0]["message"]
        answer=json.loads(message["content"])
        msg, proposal = str(answer["text"]),answer.get("code")
        if proposal is not None and not isinstance(proposal,str): raise ValueError("模型輸出格式有誤")
    else:
        patch = any(w in prompt.lower() for w in ("改","修","patch","fix","寫"))
        proposal = (JS_FIX if frontend else FIX) if patch else None
        if english:
            msg = "Compare request order with render order." if frontend else "Compare the full set of matches with the current page."
        else:
            msg = "追蹤輸入、回應與畫面更新的順序。" if frontend else "比較完整搜尋結果與本頁資料，檢查 total 的計算範圍。"
    return {"text":msg,"code":proposal,"diff":diff(code,proposal) if proposal else ""}

def event(s,kind,value):
    s["events"].append({"id":len(s["events"])+1,"at":int(time.time()),"question":s["question"],"kind":kind,"value":value})

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def send(self,status,data,mime="application/json"):
        raw=data if isinstance(data,bytes) else json.dumps(data,ensure_ascii=False).encode()
        self.send_response(status)
        if self.path=="/worker.js": self.send_header("Content-Security-Policy","default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'")
        for k,v in {"Content-Type":mime+"; charset=utf-8","Content-Length":str(len(raw)),"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"}.items(): self.send_header(k,v)
        self.end_headers()
        self.wfile.write(raw)
    def do_GET(self):
        path=urlsplit(self.path).path
        assets={"/":("index.html","text/html"),"/worker.js":("worker.js","text/javascript"),"/app.js":("app.js","text/javascript"),"/style.css":("style.css","text/css")}
        if path in assets:
            file,mime=assets[path]
            return self.send(200,(ROOT/file).read_bytes(),mime)
        self.send(404,{})
    def do_POST(self):
        try:
            if self.path!="/api": return self.send(404,{})
            length=int(self.headers.get("Content-Length","0"))
            if not 1<=length<=65536: return self.send(413,{})
            d=json.loads(self.rfile.read(length))
            with lock: result=self.action(d)
            self.send(200,result)
        except PermissionError: self.send(403,{"error":"連結無效或權限不足"})
        except Exception as err: self.send(400,{"error":str(err)[:400]})
    def action(self,d):
        key=d.get("key","")
        op=d["op"]
        if op=="create":
            previous=None
            if key!=admin:
                if key not in sessions or not sessions[key][1]: raise PermissionError()
                previous=sessions[key][0]
                if not (previous["done"] or previous["submitted"] or previous["start"] and time.time()>=previous["start"]+900):
                    raise ValueError("請先完成本場作答")
                if previous.get("nextHost"): return {"host":previous["nextHost"]}
            host,guest=secrets.token_urlsafe(24),secrets.token_urlsafe(24)
            s=dict(start=0,done=False,question="backend",answers={},code=START,cases=BASE,events=[],challenge=False,score=None,submitted=False,busy=False,guest=guest)
            sessions[host]=(s,True)
            sessions[guest]=(s,False)
            if previous is not None: previous["nextHost"]=host
            return {"host":host}
        if key not in sessions: raise PermissionError()
        s,h=sessions[key]
        frontend=s["question"]=="frontend"
        now=int(time.time())
        closed=s["submitted"] or s["done"] or bool(s["start"] and now>=s["start"]+900)
        if op=="state":
            if not h and not s["start"]:
                s["start"]=now
                event(s,"進場","候選人已開啟作答頁")
            if not closed and not frontend and now-s["start"]>=360 and s["start"] and not s.get("reminded"):
                s["reminded"]=True
                event(s,"切題提醒","已過 6 分鐘，可完成目前驗證後切題。")
            view={k:v for k,v in s.items() if k not in ("guest","score","nextHost")}
            view.update(host=h,now=now,modelChoices=MODEL_CHOICES,closed=closed)
            if h: view.update(mode=mode,guest=s["guest"],score=s["score"])
            return view
        if op=="score" and closed and h and s["start"] and not s["done"]:
            for k in ("agent","code"):
                if d[k] not in ("0","1","2","3","證據不足") or not d[k+"Note"].strip(): raise ValueError("請完成兩項評級與證據")

            per_side={}
            for side in ("backend","frontend"):
                observed=any(e["question"]==side and e["kind"]=="執行驗證" for e in s["events"])
                note=d.get(side+"Note","").strip()
                if observed and not note: raise ValueError("請填寫兩端觀察，無法判讀時填證據不足")
                per_side[side]=note if observed else "證據不足"
            s["score"]={k:d[k] for k in ("agent","code","agentNote","codeNote")}
            s["score"]["evidence"]=per_side
            s["done"]=True
            return {}
        if closed or not s["start"]: raise ValueError("尚未開場或作答已結束")
        if d.get("question")!=s["question"]: raise ValueError("題目已切換，請重新確認作答頁")
        if h:
            if op=="next" and not frontend:
                s["switchRequested"]=True
            elif op=="ask" and d["text"].strip(): event(s,"面試官追問",d["text"])
            else: raise PermissionError()
        elif op in ("save","run","agent","submit","next"):
            if op in ("next","submit") and s["busy"]: raise ValueError("請等 Agent 完成")
            if op=="next" and frontend or op=="submit" and not frontend: raise ValueError("題目已變更")
            code=d["code"]
            cases=d["cases"]
            if len(code)>8000 or len(str(cases))>16000: raise ValueError("作答過長")
            if code!=s["code"]: event(s,"程式修改",diff(s["code"],code))
            if cases!=s["cases"]: event(s,"測試資料",cases)
            s.update(code=code,cases=cases)
            if op in ("next","submit"):
                s["answers"][s["question"]]={"code":code,"cases":cases}
            if op=="next":
                event(s,"後端題已送出","面試官切題" if s.get("switchRequested") else "候選人切題")
                s.update(question="frontend",code=JS_START,cases=JS_CASES,switchRequested=False)
            if op=="submit":
                s["submitted"]=True
                event(s,"候選人已交卷","等待面試官評分")
            if op=="run":
                event(s,"初始問題展示" if d.get("initial") else "執行驗證",d["browserResults"])
                s["events"][-1]["operation"]=d.get("operation","suite")
            if op=="agent":
                if s["busy"]: raise ValueError("Agent 正在執行")
                prompt=d["text"].strip()
                if not prompt: raise ValueError("請輸入指令")
                history=[{"role":"user" if e["kind"]=="Agent 指令" else "assistant","content":e["value"] if e["kind"]=="Agent 指令" else json.dumps(e["value"],ensure_ascii=False)} for e in s["events"] if e["question"]==s["question"] and e["kind"] in ("Agent 指令","Agent 回覆")][-8:]
                choice=d.get("modelChoice")
                if choice not in MODEL_CHOICES: raise ValueError("請選擇適合的模型")
                event(s,"Agent 指令",prompt)
                s["events"][-1]["modelChoice"]=choice
                s["busy"]=True
                lock.release()
                try: answer=assist(prompt,code,cases,history,frontend)
                except Exception as err: answer={"text":"Agent 執行失敗："+str(err)[:240],"code":None}
                finally: lock.acquire()
                s["busy"]=False
                event(s,"Agent 回覆",answer)
                s["events"][-1]["modelChoice"]=choice
        else: raise PermissionError()
        return {}

if __name__=="__main__":
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument("--bind",default="127.0.0.1")
    p.add_argument("--port",type=int,default=8765)
    args=p.parse_args()
    srv=ThreadingHTTPServer((args.bind,args.port),Handler)
    print(f"面試官入口 http://127.0.0.1:{args.port}/#admin={admin}",flush=True)
    srv.serve_forever()


