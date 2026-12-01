import difflib
import json
import logging
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from itertools import islice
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
JS_START = """/** 商品包含 id、name 和數值 price。searchAPI(q) 回傳 { items, total }。 */
function createSearch(searchAPI, render) {
  return async function onInput(q, sort) {
    const response = await searchAPI(q);
    const items = [...response.items];
    if (sort === "price-asc") {
      items.sort((a, b) => String(a.price).localeCompare(String(b.price)));
    }
    render({ ...response, items });
  };
}"""
JS_FIX = JS_START.replace("String(a.price).localeCompare(String(b.price))", "a.price - b.price")
JS_CASES = [{"name":"維持預設順序","queries":["燈"],"order":[0],"sort":"default"},
            {"name":"價格由低到高","queries":["燈"],"order":[0],"sort":"price-asc"}]
MODEL_CHOICES = ("Claude Opus 5.5","Claude Sonnet 5.5","GPT-6.2 Astra","GPT-6.2 Sol","Gemini 4 Neon")
sessions = {}
lock = threading.RLock()
admin = secrets.token_urlsafe(24)
OLLAMA_BASE = "http://127.0.0.1:11434/v1"
api_base = os.getenv("INTERVIEW_API_BASE", OLLAMA_BASE).rstrip("/")
model = os.getenv("INTERVIEW_MODEL") or ("gemma4:e2b" if api_base == OLLAMA_BASE else "")
mode = model or "內建 JavaScript 演練助手（規則式）"

def diff(a,b):
    return "\n".join(difflib.unified_diff(a.splitlines(),b.splitlines(),fromfile="原始",tofile="修改",lineterm=""))

def model_request(url, headers, payload, timeout, local=False):
    request=urllib.request.Request(url,json.dumps(payload).encode(),headers)
    try:
        with urllib.request.urlopen(request,timeout=timeout) as response:
            return json.load(response)
    except (urllib.error.URLError, TimeoutError) as error:
        service="本機模型服務" if local else "遠端模型服務"
        raise ValueError(service+"無法完成請求，請稍後重試或通知面試官") from error

def ollama_reply(messages, headers, english):
    options={"temperature":0}
    payload={"model":model,"messages":messages,"stream":False,"keep_alive":"30m","options":options}
    if model.startswith("gemma4:"):
        payload["think"]=False
        options["num_ctx"]=8192
    retry_note=(
        "Retry concisely. If I requested code, give the complete function first in one JavaScript code block."
        if english else "請重新簡短回答。若有要求程式碼，先用一個 JavaScript 程式碼區塊給出完整函式。"
    )
    partial=""
    deadline=time.monotonic()+26
    for limit in (2048,3072):
        remaining=deadline-time.monotonic()
        if remaining<=0:
            break
        options["num_predict"]=limit
        try:
            result=model_request("http://127.0.0.1:11434/api/chat",headers,payload,remaining,local=True)
        except ValueError:
            if not partial:
                raise
            break
        content=result["message"]["content"].strip()
        sections=re.split(r"^[^\S\n]*\x60{3}",content,flags=re.MULTILINE)
        if content and result.get("done_reason")!="length" and len(sections)%2==1:
            return content,True
        partial=sections[0].strip() or partial
        payload["messages"]=[*messages[:-1],{"role":"user","content":messages[-1]["content"]+"\n"+retry_note}]
    if partial:
        notice=("The reply was cut short. The available explanation is shown below."
                if english else "回覆中途截斷，以下是已取得的說明。")
        return notice+"\n\n"+partial,False
    raise ValueError("模型暫時未能完成回覆，請稍後重試")

def assist(prompt, code, cases, history, frontend=False):
    english = bool(re.search(r"[A-Za-z]", prompt)) and all(ord(c) < 128 or not c.isalpha() for c in prompt)
    language = "Only if the user question is entirely English, reply in English; otherwise use Taiwanese Traditional Chinese and retain English technical terms." if english else "使用臺灣慣用的繁體正體中文，例如程式碼、資料列、欄位、查詢；專業術語可保留英文。避免簡體用字。"
    if model:
        contract = (
            "createSearch(searchAPI, render) returns an async input handler. "
            "The handler receives (q, sort). searchAPI(q) returns {items,total}; each item has a numeric price. "
            "For price-asc, render products from lowest to highest numerical price. For default, preserve API order. "
            "Preserve total and the response shape."
            if frontend else
            "search(products, {q,page,size}) returns {items,total}. Page numbers start at 1. "
            "items is one page of matching products; total counts matches across the entire catalog."
        )
        instruction = (
            "You are a JavaScript pair programmer. Answer every part of the latest question directly. "
            "Use the conversation for follow-ups and check claims against the supplied input and expected output. "
            "For a requested fix, preserve the signature and mentally trace every test before proposing a complete replacement. "
            "Give code only when requested. Do not identify the serving model. " + language
        )
        workspace = contract + "\nCurrent source:\n" + code + "\nTest cases:\n" + json.dumps(cases,ensure_ascii=False)
        messages = [{"role":"system","content":instruction},{"role":"user","content":workspace}]
        for turn in history:
            if turn["role"]=="assistant":
                previous=turn["content"]
                content=previous["text"]
                if previous.get("code"):
                    content+="\n```javascript\n"+previous["code"]+"\n```"
                messages.append({"role":"assistant","content":content})
            else:
                messages.append(turn)
        messages.append({"role":"user","content":prompt+"\n"+language})
        url = api_base+"/chat/completions"
        local_ollama = api_base == OLLAMA_BASE
        if local_ollama:
            messages[0]["content"] += (
                " Use plain text. Answer concisely and avoid repeating the input or listing all cases. "
                "When code is requested, start with the complete replacement in one fenced javascript block, "
                "then explain the change briefly."
            )
        else:
            messages[0]["content"] += ' Return JSON: {"text":"answer","code":"complete replacement or empty string"}.'
        headers = {"Content-Type":"application/json"}
        if not local_ollama and os.getenv("INTERVIEW_API_KEY"):
            headers["Authorization"]="Bearer "+os.environ["INTERVIEW_API_KEY"]
        if local_ollama:
            content,complete=ollama_reply(messages,headers,english)
            msg=content
            proposal=None
            blocks=list(re.finditer(r"^```(?:javascript|js)?[^\S\n]*\n(.*?)^```[^\S\n]*$",content,re.MULTILINE|re.DOTALL|re.IGNORECASE))
            entry="createSearch" if frontend else "search"
            replacements=[block for block in blocks if re.search(r"\bfunction\s+"+entry+r"\s*\(",block[1])]
            if complete and len(replacements)==1:
                block=replacements[0]
                proposal=block[1].strip()
                msg=(content[:block.start()]+content[block.end():]).strip() or ("Suggested change." if english else "建議修改如下。")
        else:
            payload={"model":model,"messages":messages,"temperature":0,"response_format":{"type":"json_object"}}
            result=model_request(url,headers,payload,26)
            message=result["choices"][0]["message"]
            answer=json.loads(message["content"])
            msg, proposal = str(answer["text"]),answer.get("code")
        if proposal is not None and not isinstance(proposal,str): raise ValueError("模型輸出格式有誤")
    else:
        patch = any(w in prompt.lower() for w in ("改","修","patch","fix","寫"))
        proposal = (JS_FIX if frontend else FIX) if patch else None
        if english:
            msg = "Check how the comparator orders numbers with different digit counts." if frontend else "Compare the full set of matches with the current page."
        else:
            msg = "檢查排序如何比較不同位數的價格。" if frontend else "比較完整搜尋結果與本頁資料，檢查 total 的計算範圍。"
    return {"text":msg,"code":proposal,"diff":diff(code,proposal) if proposal else ""}

def event(s,kind,value):
    s["events"].append({"id":len(s["events"])+1,"at":int(time.time()),"question":s["question"],"kind":kind,"value":value})

def candidate_name(d):
    name=d.get("candidateName")
    if not isinstance(name,str) or len(name.strip())>80 or any(ord(c)<32 for c in name):
        raise ValueError("請輸入 80 字以內的姓名")
    return name.strip()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            pass  # Browser navigation and timeouts can close the connection mid-request.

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
            if not isinstance(d,dict): raise ValueError("請提供 JSON 物件")
            with lock: result=self.action(d)
        except ConnectionError:
            raise
        except PermissionError:
            return self.send(403,{"error":"連結無效或權限不足"})
        except ValueError as err:
            return self.send(400,{"error":str(err)[:400]})
        except (KeyError,TypeError,AttributeError):
            return self.send(400,{"error":"請求欄位缺少或格式錯誤"})
        except Exception:
            logging.exception("Interview API request failed")
            return self.send(500,{"error":"伺服器暫時無法處理請求"})
        self.send(200,result)
    def action(self,d):
        key=d.get("key","")
        op=d["op"]
        if op=="create":
            previous=None
            if key!=admin:
                if key not in sessions or not sessions[key][1]: raise PermissionError()
                previous=sessions[key][0]
                request_id=str(d.get("requestId","next"))[:80]
                existing=previous.setdefault("createdRooms",{}).get(request_id)
                if existing: return {"host":existing}
            host,guest=secrets.token_urlsafe(24),secrets.token_urlsafe(24)
            s=dict(start=0,done=False,question="backend",resetAt=0,answers={},code=START,cases=BASE,events=[],score=None,submitted=False,busy=False,guest=guest)
            sessions[host]=(s,True)
            sessions[guest]=(s,False)
            if previous is not None: previous["createdRooms"][request_id]=host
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
            view={k:v for k,v in s.items() if k not in ("guest","score","createdRooms","candidateName","scoredAt","events","answers")}
            after=d.get("afterEvent")
            if type(after) is int and 0<=after<=len(s["events"]):
                view.update(events=s["events"][after:],eventsAfter=after)
            else:
                view["events"]=s["events"].copy()
            view["answers"]=s["answers"].copy()
            view.update(host=h,now=now,modelChoices=MODEL_CHOICES,closed=closed,frontendTask="price-sort")
            if h: view.update(mode=mode,guest=s["guest"],score=s["score"],candidateName=s.get("candidateName",""),scoredAt=s.get("scoredAt"))
            return view
        if op=="name":
            if not h: raise PermissionError()
            s["candidateName"]=candidate_name(d)
            return {}
        if op=="score" and closed and h and s["start"] and not s["done"]:
            for k in ("agent","code"):
                if d.get(k) not in ("0","1","2","3","證據不足"): raise ValueError("請選擇兩項評級")
            note=d.get("note","")
            if not isinstance(note,str): raise ValueError("補充觀察必須是文字")
            name=candidate_name(d) if "candidateName" in d else s.get("candidateName","")
            evidence={}
            for side in ("backend","frontend"):
                runs=[e for e in s["events"] if e["question"]==side and e["kind"]=="執行驗證"]
                evidence[side]="、".join("#"+str(e["id"]) for e in runs) or "證據不足"
            s["candidateName"]=name
            s["score"]={"agent":d["agent"],"code":d["code"],"note":note.strip(),"evidence":evidence}
            s["scoredAt"]=now
            s["done"]=True
            return {}
        if closed or not s["start"]: raise ValueError("尚未開場或作答已結束")
        if d.get("question")!=s["question"]: raise ValueError("題目已切換，請重新確認作答頁")
        if not h and d.get("resetAt",0)!=s["resetAt"]: raise ValueError("本題已還原，請重新整理")
        if h:
            if op=="next" and not frontend:
                s["switchRequested"]=True
            elif op=="ask" and d["text"].strip(): event(s,"面試官追問",d["text"])
            else: raise PermissionError()
        elif op=="reset":
            if s["busy"] or s.get("switchRequested"): raise ValueError("請在 Agent 完成或切題後再還原")
            event(s,"還原本題","恢復起始程式與測試資料")
            s.update(code=JS_START if frontend else START,cases=JS_CASES if frontend else BASE,resetAt=len(s["events"]))
        elif op in ("save","run","agent","submit","next"):
            if op in ("agent","next","submit") and s["busy"]: raise ValueError("請等 Agent 完成")
            if op=="next" and frontend or op=="submit" and not frontend: raise ValueError("題目已變更")
            code=d["code"]
            cases=d["cases"]
            if not isinstance(code,str) or not isinstance(cases,list): raise ValueError("程式必須是文字，測試資料必須是 JSON 陣列")
            if len(code)>8000 or len(str(cases))>16000: raise ValueError("作答過長")
            if op=="run" and not isinstance(d.get("browserResults"),(list,dict)):
                raise ValueError("缺少有效的執行結果")
            if op=="agent":
                prompt=d["text"].strip()
                if not prompt: raise ValueError("請輸入指令")
                choice=d.get("modelChoice")
                if choice not in MODEL_CHOICES: raise ValueError("請選擇適合的模型")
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
                turns=(e for e in reversed(s["events"]) if e["id"]>s["resetAt"] and e["question"]==s["question"] and e["kind"] in ("Agent 指令","Agent 回覆"))
                history=[{"role":"user" if e["kind"]=="Agent 指令" else "assistant","content":e["value"]}
                         for e in reversed(list(islice(turns,8)))]
                event(s,"Agent 指令",prompt)
                s["events"][-1]["modelChoice"]=choice
                s["busy"]=True
                lock.release()
                failed=False
                try: answer=assist(prompt,code,cases,history,frontend)
                except Exception as err:
                    failed=True
                    answer={"text":"Agent 執行失敗："+str(err)[:240],"code":None}
                finally: lock.acquire()
                s["busy"]=False
                event(s,"Agent 回覆",answer)
                s["events"][-1]["modelChoice"]=choice
                return {"failed":failed}
        else: raise PermissionError()
        return {}

if __name__=="__main__":
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument("--bind",default="127.0.0.1")
    p.add_argument("--port",type=int,default=8765)
    p.add_argument("--rehearsal",action="store_true",help="使用免模型的規則式助手")
    args=p.parse_args()
    if args.rehearsal:
        model = ""
        mode = "內建 JavaScript 演練助手（規則式）"
    srv=ThreadingHTTPServer((args.bind,args.port),Handler)
    print(f"面試官入口 http://127.0.0.1:{args.port}/#admin={admin}",flush=True)
    srv.serve_forever()


