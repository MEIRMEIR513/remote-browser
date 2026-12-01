// Remote Browser: multi-tab CDP + WebSocket/HTTP transport + optional PulseAudio loopback.
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {spawn,execFileSync}=require('child_process'),WebSocket=require('ws');
const PORT=Number(process.env.PORT||8078),CDP_PORT=Number(process.env.CDP_PORT||9223),W=1280,H=800;
const TOKEN=process.env.TOKEN||crypto.randomBytes(16).toString('hex'),HOME=process.env.HOME;
const PROFILE=process.env.PROFILE_DIR||path.join(HOME,'rb-profile-v2'),PROXY=process.env.PROXY;
const TZ_NAME=process.env.TZ_NAME||'Asia/Jerusalem',LANG_TAG=process.env.LANG_TAG||'he-IL',LANG_BASE=LANG_TAG.split('-')[0];
const REQUIRE_TOKEN=process.env.REQUIRE_TOKEN==='1';
function findChrome(){if(process.env.CHROME_PATH)return process.env.CHROME_PATH;const b=path.join(HOME,'browser','chrome');for(const d of fs.existsSync(b)?fs.readdirSync(b):[]){const p=path.join(b,d,'chrome-linux64','chrome');if(fs.existsSync(p))return p;}throw Error('Chrome not found. Run start.sh.');}
let audioAvailable=false,audioProc=null,audioBuffer=Buffer.alloc(0);
if(process.env.ENABLE_AUDIO!=='0'){try{execFileSync('pulseaudio',['--start','--exit-idle-time=-1'],{stdio:'ignore'});try{execFileSync('pactl',['load-module','module-null-sink','sink_name=rb_sink'],{stdio:'ignore'});}catch{}execFileSync('pactl',['set-default-sink','rb_sink'],{stdio:'ignore'});audioAvailable=true;}catch(e){console.warn('[audio] disabled:',e.message);}}
const args=['--headless=new','--remote-debugging-port='+CDP_PORT,'--remote-debugging-address=127.0.0.1','--user-data-dir='+PROFILE,'--window-size='+W+','+H,'--no-sandbox','--disable-dev-shm-usage','--disable-blink-features=AutomationControlled','--lang='+LANG_TAG,'--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required'];
if(process.env.WEBGL==='1')args.push('--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist');else args.push('--disable-gpu');
if(PROXY)args.push('--proxy-server='+PROXY);args.push('about:blank');
const chrome=spawn(findChrome(),args,{stdio:['ignore','ignore','inherit']});
chrome.on('exit',c=>{console.error('Chrome exited',c);process.exit(1);});
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{try{chrome.kill();}catch{}process.exit(0);});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let cdp,msgId=0,activeTabId=null,latest={seq:0,url:''};
const pending=new Map(),tabs=new Map(),clients=new Set(),videoClients=new Set(),audioClients=new Set(),ring=new Map(),waiters=new Set();
let screencastQuality=55;
function cdpSend(method,params,sessionId){return new Promise((resolve,reject)=>{const id=++msgId;pending.set(id,{resolve,reject});const m={id,method,params:params||{}};if(sessionId)m.sessionId=sessionId;try{cdp.send(JSON.stringify(m));}catch(e){pending.delete(id);reject(e);}});}
function tabList(){return Array.from(tabs.values()).map(t=>({id:t.id,title:t.title||'כרטיסייה חדשה',url:t.url||'about:blank',active:t.id===activeTabId}));}
function state(){const s=JSON.stringify({type:'state',tabs:tabList(),activeTabId,audioAvailable});for(const c of clients)if(c.readyState===1)c.send(s);}
function sendFrame(res,b){res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'});res.end(b);}
function onEvent(m){const sid=m.sessionId,tab=Array.from(tabs.values()).find(t=>t.sessionId===sid);
 if(m.method==='Page.screencastFrame'){const p=m.params,jpeg=Buffer.from(p.data,'base64');if(tab&&tab.id===activeTabId){const seq=++latest.seq;for(const c of videoClients)if(c.readyState===1&&c.bufferedAmount<1500000)c.send(Buffer.concat([Buffer.from([0]),jpeg]),{binary:true});const h=Buffer.alloc(4);h.writeUInt32BE(seq);ring.set(seq,Buffer.concat([h,jpeg]));ring.delete(seq-40);for(const w of Array.from(waiters))if(w.k<=seq){clearTimeout(w.timer);waiters.delete(w);sendFrame(w.res,ring.get(w.k)||ring.get(seq));}}cdpSend('Page.screencastFrameAck',{sessionId:p.sessionId},sid).catch(()=>{});}
 else if(m.method==='Page.frameNavigated'&&!m.params.frame.parentId&&tab){tab.url=m.params.frame.url;if(tab.id===activeTabId)latest.url=tab.url;state();}
 else if(m.method==='Page.loadEventFired'&&tab){cdpSend('Runtime.evaluate',{expression:'document.title',returnByValue:true},sid).then(r=>{tab.title=r.result&&r.result.value||tab.title;state();}).catch(()=>{});}
 else if(m.method==='Page.javascriptDialogOpening')cdpSend('Page.handleJavaScriptDialog',{accept:true},sid).catch(()=>{});
}
async function setupTab(targetId){if(tabs.has(targetId))return tabs.get(targetId);const a=await cdpSend('Target.attachToTarget',{targetId,flatten:true});const t={id:targetId,sessionId:a.sessionId,title:'כרטיסייה חדשה',url:'about:blank'};tabs.set(targetId,t);const sid=t.sessionId;
 await cdpSend('Page.enable',{},sid);await cdpSend('Runtime.enable',{},sid);await cdpSend('Emulation.setDeviceMetricsOverride',{width:W,height:H,deviceScaleFactor:1,mobile:false},sid);
 const v=await cdpSend('Browser.getVersion',{}),full=(v.product.match(/\/([\d.]+)/)||[])[1]||'120.0.0.0',major=full.split('.')[0];
 const brands=[{brand:'Not.A/Brand',version:'99'},{brand:'Chromium',version:major},{brand:'Google Chrome',version:major}];
 await cdpSend('Emulation.setUserAgentOverride',{userAgent:v.userAgent.replace('HeadlessChrome','Chrome'),acceptLanguage:LANG_TAG+','+LANG_BASE+';q=0.9,en-US;q=0.8,en;q=0.7',platform:'Linux x86_64',userAgentMetadata:{brands,fullVersionList:brands.map(b=>({brand:b.brand,version:b.brand==='Not.A/Brand'?'99.0.0.0':full})),platform:'Linux',platformVersion:'6.5.0',architecture:'x86',model:'',mobile:false,bitness:'64',wow64:false}},sid);
 await cdpSend('Emulation.setTimezoneOverride',{timezoneId:TZ_NAME},sid).catch(()=>{});await cdpSend('Emulation.setLocaleOverride',{locale:LANG_TAG},sid).catch(()=>{});
 await cdpSend('Page.addScriptToEvaluateOnNewDocument',{source:"window.open=(u)=>{if(u)location.href=u;return null};document.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('a[target]');if(a)a.target='_self'},true);"},sid);
 return t;}
async function stopCast(t){if(t)await cdpSend('Page.stopScreencast',{},t.sessionId).catch(()=>{});}
async function activate(id){const t=tabs.get(id);if(!t)return;if(activeTabId&&activeTabId!==id)await stopCast(tabs.get(activeTabId));activeTabId=id;latest.url=t.url||'';await cdpSend('Page.startScreencast',{format:'jpeg',quality:screencastQuality,maxWidth:W,maxHeight:H,everyNthFrame:1},t.sessionId).catch(()=>{});state();}
function normaliseUrl(s){s=String(s||'').trim();if(!s)return'about:blank';if(/^[a-z][a-z0-9+.-]*:/i.test(s))return s;if(!/\s/.test(s)&&s.includes('.'))return'https://'+s;return'https://www.google.com/search?q='+encodeURIComponent(s);}
async function handle(m,client){const t=tabs.get(activeTabId),sid=t&&t.sessionId;
 switch(m.t){
 case'newTab':{const r=await cdpSend('Target.createTarget',{url:m.url?normaliseUrl(m.url):'about:blank'});const nt=await setupTab(r.targetId);await activate(nt.id);break;}
 case'selectTab':await activate(m.id);break;
 case'closeTab':{if(!tabs.has(m.id))break;const was=activeTabId===m.id;tabs.delete(m.id);await cdpSend('Target.closeTarget',{targetId:m.id}).catch(()=>{});if(was){const n=Array.from(tabs.values())[0];if(n)await activate(n.id);else{const r=await cdpSend('Target.createTarget',{url:'about:blank'});const nt=await setupTab(r.targetId);await activate(nt.id);}}else state();break;}
 case'nav':if(sid)await cdpSend('Page.navigate',{url:normaliseUrl(m.url)},sid);break;
 case'reload':if(sid)await cdpSend('Page.reload',{},sid);break;
 case'back':case'forward':if(sid){const h=await cdpSend('Page.getNavigationHistory',{},sid),e=h.entries[h.currentIndex+(m.t==='back'?-1:1)];if(e)await cdpSend('Page.navigateToHistoryEntry',{entryId:e.id},sid);}break;
 case'mouse':if(sid)await cdpSend('Input.dispatchMouseEvent',{type:m.type,x:m.x,y:m.y,button:m.button,buttons:m.buttons|0,clickCount:m.clickCount|0,modifiers:m.mods|0},sid);break;
 case'wheel':if(sid)await cdpSend('Input.dispatchMouseEvent',{type:'mouseWheel',x:m.x,y:m.y,deltaX:m.dx,deltaY:m.dy},sid);break;
 case'key':if(sid){const p={type:m.dir==='up'?'keyUp':(m.text?'keyDown':'rawKeyDown'),key:m.key,code:m.code,windowsVirtualKeyCode:m.vk|0,nativeVirtualKeyCode:m.vk|0,modifiers:m.mods|0};if(m.text&&m.dir==='down'){p.text=m.text;p.unmodifiedText=m.text;}if(m.cmd)p.commands=[m.cmd];await cdpSend('Input.dispatchKeyEvent',p,sid);}break;
 case'text':if(sid)await cdpSend('Input.insertText',{text:String(m.text||'')},sid);break;
 case'quality':{const q=Math.max(30,Math.min(75,Number(m.value)||55));if(Math.abs(q-screencastQuality)>=8&&t){screencastQuality=q;await cdpSend('Page.stopScreencast',{},sid).catch(()=>{});await cdpSend('Page.startScreencast',{format:'jpeg',quality:screencastQuality,maxWidth:W,maxHeight:H,everyNthFrame:1},sid).catch(()=>{});}break;}
 case'copyText':if(sid&&client&&client.readyState===1){try{const r=await cdpSend('Runtime.evaluate',{expression:"(()=>{const e=document.activeElement;if(e&&(e.tagName==='INPUT'||e.tagName==='TEXTAREA')&&typeof e.selectionStart==='number')return e.value.slice(e.selectionStart,e.selectionEnd);return String(window.getSelection()||'')})()",returnByValue:true},sid);client.send(JSON.stringify({type:'clipboard',text:r.result&&r.result.value||''}));}catch(e){client.send(JSON.stringify({type:'clipboard',text:'',error:e.message}));}}break;
 }}
async function connectCdp(){let url;for(let i=0;i<60&&!url;i++){try{url=(await(await fetch('http://127.0.0.1:'+CDP_PORT+'/json/version')).json()).webSocketDebuggerUrl;}catch{}if(!url)await sleep(500);}if(!url)throw Error('Chrome DevTools unavailable');
 cdp=new WebSocket(url,{perMessageDeflate:false});await new Promise((r,j)=>{cdp.once('open',r);cdp.once('error',j);});cdp.on('message',raw=>{const m=JSON.parse(raw);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(p)m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}else onEvent(m);});
 const all=await cdpSend('Target.getTargets',{}),page=all.targetInfos.find(x=>x.type==='page'),t=await setupTab(page.targetId);await activate(t.id);await cdpSend('Target.setDiscoverTargets',{discover:true});
 if(audioAvailable){audioProc=spawn('ffmpeg',['-hide_banner','-loglevel','error','-f','pulse','-i','rb_sink.monitor','-ac','2','-ar','48000','-f','s16le','-acodec','pcm_s16le','pipe:1'],{stdio:['ignore','pipe','inherit']});audioProc.stdout.on('data',b=>{audioBuffer=Buffer.concat([audioBuffer,b]);while(audioBuffer.length>=3840){const f=audioBuffer.subarray(0,3840);audioBuffer=audioBuffer.subarray(3840);const packet=Buffer.concat([Buffer.from([1]),f]);for(const c of audioClients)if(c.readyState===1&&c.bufferedAmount<250000)c.send(packet,{binary:true});}});audioProc.on('exit',c=>{if(c){audioAvailable=false;state();console.warn('ffmpeg exited',c);}});audioProc.on('error',e=>{audioAvailable=false;state();console.warn('ffmpeg:',e.message);});}}
const authed=req=>!REQUIRE_TOKEN||new URL(req.url,'http://x').searchParams.get('token')===TOKEN;
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://x'),p=u.pathname;if(!authed(req)){res.writeHead(403);return res.end('Forbidden');}
 if(req.method==='GET'&&p.endsWith('/state')){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({tabs:tabList(),activeTabId,audioAvailable}));}
 if(req.method==='GET'&&p.endsWith('/url')){res.writeHead(200,{'Content-Type':'text/plain'});return res.end(latest.url);}
 if(req.method==='GET'&&p.endsWith('/frame')){const k=Number(u.searchParams.get('n'))||0;if(k===0&&latest.seq)return sendFrame(res,ring.get(latest.seq));if(k>0&&k<=latest.seq)return sendFrame(res,ring.get(k)||ring.get(latest.seq));const w={k:k||latest.seq+1,res};w.timer=setTimeout(()=>{waiters.delete(w);res.writeHead(204);res.end();},15000);waiters.add(w);req.on('close',()=>{clearTimeout(w.timer);waiters.delete(w);});return;}
 if(req.method==='POST'&&p.endsWith('/in')){let body='';req.on('data',d=>{body+=d;if(body.length>1e6)req.destroy();});req.on('end',async()=>{try{const x=JSON.parse(body);for(const m of(Array.isArray(x)?x:[x]))await handle(m);}catch(e){console.warn('[input]',e.message);}res.writeHead(204);res.end();});return;}
 if(req.method==='GET'&&p.endsWith('/audio-worklet.js')){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});return res.end(fs.readFileSync(path.join(__dirname,'audio-worklet.js')));}
 if(req.method==='GET'&&(p.endsWith('/')||p.endsWith('/index.html'))){let html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');if(REQUIRE_TOKEN)html=html.replace('<head>', '<head><script>window.__RB_TOKEN__='+JSON.stringify(TOKEN)+'</script>');res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(html);}res.writeHead(404);res.end('Not found');});
const wss=new WebSocket.Server({noServer:true,perMessageDeflate:false});
server.on('upgrade',(req,sock,head)=>{const u=new URL(req.url,'http://x'),p=u.pathname.endsWith('/audio')?'audio':u.pathname.endsWith('/video')?'video':u.pathname.endsWith('/ws')?'control':null;if(!p||!authed(req)){sock.destroy();return;}wss.handleUpgrade(req,sock,head,ws=>{ws.rbChannel=p;wss.emit('connection',ws);});});
wss.on('connection',ws=>{const set=ws.rbChannel==='audio'?audioClients:ws.rbChannel==='video'?videoClients:clients;set.add(ws);ws.on('close',()=>set.delete(ws));ws.on('error',()=>set.delete(ws));if(ws.rbChannel==='control'){ws.on('message',raw=>{try{const x=JSON.parse(raw);for(const m of(Array.isArray(x)?x:[x]))handle(m,ws).catch(e=>console.warn('[input]',e.message));}catch{}});state();}});
connectCdp().then(()=>server.listen(PORT,'127.0.0.1',()=>{console.log('Listening on 127.0.0.1:'+PORT+'; audio '+(audioAvailable?'enabled':'unavailable'));if(!REQUIRE_TOKEN)console.log('WARNING: authentication is OFF.');})).catch(e=>{console.error(e);process.exit(1);});
