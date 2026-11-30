#!/usr/bin/env python3
import sys, json, threading
from urllib.parse import urlparse
import websocket

WS_URL = (
    "wss://production-gc.lsfilter.com"
    "?a=0ef9b862-b74f-4e8d-8aad-be549c5f452a"
    "&customer_id=00-0000-0000"
    "&agentType=chrome"
    "&agentVersion=4.3.3.1778959937"
)
BLOCKED_CATS = {2,4,8,12,21,28,31,32,33,38,39,42,60,66,67,70,71,72,94,100,101,102,112,113,116,117,118,126,133,134,135,137,139,144,200,201,202,203,1009}
ASR_EXTRA = {0,11,13,19,61,1009}
CAT_NAMES = {0:"Unknown/Uncategorized",3:"Ads",4:"Mature",5:"Audio/Video",6:"Business",8:"Drugs",9:"Education",10:"Finance",11:"Forums",12:"Gambling",13:"Games",14:"General",15:"Government",18:"Jobs",19:"Email",20:"News",21:"Porn",28:"Security-Proxy",29:"Shopping",30:"Sports",31:"Suspicious",32:"Violence",33:"Security-Warez",36:"Travel",38:"Newsgroups",39:"Personals",40:"Humor",42:"Alcohol",43:"Health",44:"Science",45:"Entertainment",46:"Kids & Teens",47:"Arts",48:"Literature",49:"Music",55:"Spam",56:"Ham",57:"Computers",58:"Religion",59:"World",60:"P2P/Filesharing",61:"Instant Messaging",66:"Weapons",67:"Access Denied",68:"Law",70:"Mature-Language",71:"Blogs",72:"Security",74:"Education-Games",83:"Hobby",85:"SafeSearch",94:"Porn-Illicit [SEALED]",97:"Society - Crime",100:"Mature-Art",101:"Mature-BodyArt",102:"Mature-Games",112:"Plagiarism",113:"Parked",116:"Security-Nettools",117:"Social Networking",118:"Dating",126:"Offensive [SEALED]",127:"File Hosting",133:"Security-Shorteners",134:"Security-Malware",135:"Security-Translators",136:"Storage",137:"Violence-Extremism [SEALED]",139:"Esports",140:"AI",141:"AI-Generative",142:"AI-Detective",143:"Search",144:"Security-DomainSharing",900:"Education-Videos",1008:"School: Explicitly Allowed",1009:"School: Explicitly Blocked",1010:"Suspicious TLD"}

def lookup(hostname):
    result={}; done=threading.Event()
    def on_message(ws,message):
        try:
            data=json.loads(message)
            if data.get("action")=="your_ip":
                ws.send(json.dumps({"action":"dy_lookup","host":hostname,"ip":data.get("ip",""),"customerId":"00-0000-0000","noCache":True,"agentVersion":"4.3.3.1778959937","os":"cros"}))
            elif data.get("action")=="host_lookup" and data.get("request",{}).get("host")==hostname:
                result["cat"]=data.get("cat"); done.set()
        except Exception: pass
    def on_error(ws,err): result["error"]=str(err); done.set()
    def on_close(ws,*a): done.set()
    def on_open(ws): ws.send(json.dumps({"action":"your_ip","customerId":"00-0000-0000"}))
    ws=websocket.WebSocketApp(WS_URL,on_message=on_message,on_error=on_error,on_close=on_close,on_open=on_open)
    threading.Thread(target=ws.run_forever,daemon=True).start()
    done.wait(timeout=10); ws.close(); return result

def check(url):
    if not url.startswith(("http://","https://")): url="https://"+url
    h=urlparse(url).hostname or url
    r=lookup(h)
    if "error" in r: print(f"  {h:34s}  ERROR {r['error']}"); return
    if "cat" not in r: print(f"  {h:34s}  (timeout)"); return
    cat=r["cat"]; name=CAT_NAMES.get(cat,f"cat {cat}")
    ab=cat in BLOCKED_CATS; sh=ab or cat in ASR_EXTRA; al=cat==1008
    v="EXPLICITLY ALLOWED" if al else ("** BLOCKED **" if ab else ("~school-hours only" if sh else "allowed"))
    print(f"  {h:34s}  cat {cat:>4} {name:28s} {v}")

for a in sys.argv[1:]: check(a)
