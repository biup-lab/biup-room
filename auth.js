/* 구글 로그인과 구글 시트·캘린더 연결. 이 파일과 app.js에는 개인 자료가 없다. 자료는 로그인한 본인의 구글 계정에서만 읽는다. */
"use strict";
(() => {
const ID = window.GOOGLE_CLIENT_ID || "", SCOPE = "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/calendar.readonly";
const BOX = "비업 상황실 저장", KEY = "biup-room-key", $ = s => document.querySelector(s);
const ls = { get(k){ try{ return JSON.parse(localStorage.getItem(k)); }catch{ return null; } }, set(k, v){ try{ v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); }catch{} } };
const err = code => Object.assign(new Error(code), {code});
let tok = ls.get(KEY), opened = false, turning = false;
const alive = () => tok && tok.exp > Date.now() + 30000;

/* 로그인: 구글 화면으로 갔다가 이 주소로 돌아온다. 한 번 허용한 뒤에는 묻지 않고 바로 돌아온다 */
const HERE = location.origin + location.pathname.replace(/index\.html$/, ""), ss = { get(k){ try{ return sessionStorage.getItem(k); }catch{ return null; } }, set(k, v){ try{ v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); }catch{} } };
function login(quiet){
  const state = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, "0")).join(""), hint = ls.get(KEY + "-me")?.m; ss.set(KEY + "-state", state);
  const p = new URLSearchParams({client_id:ID, redirect_uri:HERE, response_type:"token", scope:SCOPE, state, include_granted_scopes:"false", ...(hint ? {login_hint:hint} : {}), ...(quiet ? {prompt:"none"} : hint ? {} : {prompt:"select_account"})});
  turning = true; keepPos(); location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + p); return new Promise(() => {});
}
let back = "";
(() => { // 돌아온 직후: 받은 열쇠를 챙기고 주소에서 바로 지운다
  if(!/[#&](access_token|error)=/.test(location.hash)) return; const h = new URLSearchParams(location.hash.slice(1)); history.replaceState(null, "", HERE);
  const want = ss.get(KEY + "-state"); ss.set(KEY + "-state", null); if(!want || h.get("state") !== want) return void (back = "again");
  if(h.get("error")) return void (back = /interaction|login|consent|account/.test(h.get("error")) ? "ask" : "no");
  const got = (h.get("scope") || "").split(" "); if(!SCOPE.split(" ").every(x => got.includes(x))) return void (back = "scope");
  tok = {t:h.get("access_token"), exp:Date.now() + (+h.get("expires_in") || 3600) * 1000}; ls.set(KEY, tok); back = "ok";
})();
function banner(){
  let b = $("#relog"); if(alive() || !opened || turning) return b?.remove(); if(b) return;
  b = document.createElement("div"); b.id = "relog"; b.innerHTML = '<span>구글 연결이 쉬고 있어서 지난번 내용을 보여드려요. 적은 글은 이 기기에 남아 있어요.</span><button type="button">이어서 쓰기</button>'; b.querySelector("button").onclick = () => login(!/ask|scope|no/.test(back)); document.body.append(b);
}
setInterval(banner, 20000);

/* 구글에 묻기 */
async function api(url, o = {}){
  if(!alive()){ banner(); throw err("needs_reauth"); }
  let r; try{ r = await fetch(url, {...o, headers:{Authorization:"Bearer " + tok.t, ...(o.body ? {"Content-Type":"application/json"} : {})}, referrerPolicy:"no-referrer"}); }catch{ throw err("busy"); }
  if(r.status === 401){ tok = null; ls.set(KEY, null); banner(); throw err("needs_reauth"); }
  if(!r.ok) throw err(r.status === 429 || r.status >= 500 ? "busy" : "tool_error");
  return r.json();
}
const SH = "https://sheets.googleapis.com/v4/spreadsheets/", enc = encodeURIComponent;
const quote = r => { const i = r.lastIndexOf("!"); return i < 0 ? r : "'" + r.slice(0, i).replace(/^'|'$/g, "").replace(/'/g, "''") + "'" + r.slice(i); };
const values = (id, range) => api(SH + enc(id) + "/values/" + enc(quote(range)));
const RUN = {
  get_values:i => values(i.spreadsheetId, i.range),
  async list_events(i){ const z = t => /Z|[+-]\d\d:\d\d$/.test(t) ? t : t + "+09:00", out = []; let p = ""; for(let n = 0; n < 5; n++){ const j = await api(`https://www.googleapis.com/calendar/v3/calendars/${enc(i.calendarId || "primary")}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeZone=Asia/Seoul&timeMin=${enc(z(i.startTime))}&timeMax=${enc(z(i.endTime))}${p}`); out.push(...(j.items || []).filter(e => e.status !== "cancelled")); if(!j.nextPageToken) break; p = "&pageToken=" + enc(j.nextPageToken); } return {events:out}; }
};
const watches = new Set(), dayMonth = () => new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Seoul", year:"numeric", month:"2-digit"}).format(new Date()).slice(0, 7);
const evKey = w => w.tool === "list_events" ? KEY + "-ev-" + (w.input.calendarId ? "h" : "m") + w.input.startTime.slice(0, 7) : "";
const pull = w => turning ? Promise.resolve() : RUN[w.tool](w.input).then(v => { w.at = Date.now(); if(evKey(w)){ const now = dayMonth(); if(evKey(w).endsWith(now) || w.input.calendarId) ls.set(evKey(w), {events:v.events.map(e => ({summary:e.summary, description:(e.description || "").slice(0, 40), start:e.start, end:e.end}))}); } w.cb({type:"data", result:{structuredContent:v}}); }, e => w.cb({type:"error", error:{code:e.code || "busy"}}));
const mcp = {
  callTool:async (s, tool, input) => ({structuredContent:await RUN[tool](input)}),
  watchTool(s, tool, input, cb, o = {}){ const w = {s, tool, input, cb, every:o.refetchInterval || 0, at:0}; watches.add(w); const old = evKey(w) && ls.get(evKey(w)); if(old) setTimeout(() => { if(!w.at) cb({type:"data", result:{structuredContent:old}}); }, 0); if(alive()) pull(w); return () => watches.delete(w); },
  invalidate:s => Promise.all([...watches].filter(w => w.s === s).map(pull))
};
function wake(){ if(!alive()) return banner(); for(const w of watches) if(!w.at || (w.every && Date.now() - w.at > w.every - 1000)) pull(w); load().catch(() => {}); dispatchEvent(new Event("web-wake")); }
setInterval(() => { if(!document.hidden && alive()) wake(); }, 60000);
document.addEventListener("visibilitychange", () => { if(document.hidden || !opened) return; if(alive()){ wake(); newer().then(n => n && !typing() && swap()); return; } navigator.onLine !== false && !/ask|scope|no/.test(back) ? login(true) : banner(); });

/* 저장소: 본인 드라이브의 시트 한 장. A 이름, B 고친 시각, C부터 내용 */
const TAB = "저장", CUT = 45000; let box = "", docs = new Map(), subs = new Set(), chain = Promise.resolve(), loaded = false, writing = 0;
async function findBox(){ const c = ls.get(KEY + "-box"); if(c?.id) return c.id; const j = await api(`https://www.googleapis.com/drive/v3/files?pageSize=5&orderBy=createdTime&fields=files(id)&q=${enc(`name = '${BOX}' and mimeType = 'application/vnd.google-apps.spreadsheet' and 'me' in owners and trashed = false`)}`); const id = j.files?.[0]?.id; if(!id) throw err("nobox"); ls.set(KEY + "-box", {id}); return id; }
async function load(){
  if(writing) return; const v = (await values(box, TAB + "!A1:Z")).values || [], m = new Map(); if(writing) return;
  v.forEach((r, i) => { if(!i || !r[0]) return; try{ const d = JSON.parse(r.slice(2).join("")), o = m.get(r[0]); if(!o || (+r[1] || 0) >= o.up) m.set(r[0], {row:i + 1, up:+r[1] || 0, d, w:r.length}); }catch{} });
  docs = m; loaded = true; ls.set(KEY + "-docs", [...docs]); for(const f of subs) f();
}
async function write(path, v){
  const s = JSON.stringify(v), parts = []; for(let i = 0; i < s.length; i += CUT) parts.push(s.slice(i, i + CUT));
  let o = docs.get(path); const now = Date.now(), line = [path, String(now), ...parts]; if(line.length > 26) throw err("too_large");
  if(o){ const a = (await values(box, `${TAB}!A${o.row}`)).values?.[0]?.[0]; if(a !== path){ writing--; try{ await load(); } finally{ writing++; } o = docs.get(path); } } // 시트에서 줄이 옮겨졌으면 다시 찾는다
  const w = line.length; while(o && line.length < o.w) line.push("");
  if(o) await api(`${SH}${enc(box)}/values/${enc(`'${TAB}'!A${o.row}`)}?valueInputOption=RAW`, {method:"PUT", body:JSON.stringify({values:[line]})});
  else { const r = await api(`${SH}${enc(box)}/values/${enc(`'${TAB}'!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {method:"POST", body:JSON.stringify({values:[line]})}); o = {row:+(r.updates?.updatedRange || "").match(/!\$?A\$?(\d+)/)?.[1] || 0}; }
  docs.set(path, {row:o.row, up:now, d:JSON.parse(s), w}); ls.set(KEY + "-docs", [...docs]); for(const f of subs) f();
}
const snap = (id, v) => ({id, exists:!!v, data:() => v && JSON.parse(JSON.stringify(v)), metadata:{fromCache:false}});
const listen = f => { subs.add(f); if(loaded) setTimeout(f, 0); return () => subs.delete(f); };
const db = {
  collection:c => { const q = {limit:() => q, orderBy:() => q, onSnapshot:f => listen(() => f({metadata:{fromCache:false}, docs:[...docs].filter(([k]) => k.startsWith(c + "/")).map(([k, v]) => snap(k.slice(c.length + 1), v.d))}))}; return q; },
  doc:p => ({get:async () => snap(p, p.startsWith("snap/") ? ls.get(KEY + "-" + p) : docs.get(p)?.d), set:v => { if(p.startsWith("snap/")){ ls.set(KEY + "-" + p, v); return Promise.resolve(); } const run = async () => { writing++; try{ await write(p, v); } finally{ writing--; } }, j = chain.then(run, run); chain = j.catch(() => {}); return j; }, onSnapshot:f => listen(() => f(snap(p, docs.get(p)?.d)))})
};

/* 시트 고르기 */
window.WEB = {
  values, alive,
  search:async q => (await api(`https://www.googleapis.com/drive/v3/files?pageSize=30&orderBy=viewedByMeTime desc,modifiedTime desc&fields=files(id,name,modifiedTime)&q=${enc(`mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false${q ? ` and name contains '${q.replace(/[\\']/g, "\\$&")}'` : ""}`)}`)).files.filter(f => f.id !== box),
  tabs:async id => { const j = await api(SH + enc(id) + "?fields=properties.title,sheets.properties(title,hidden)"); return {title:j.properties.title, tabs:j.sheets.map(s => s.properties).filter(s => !s.hidden).map(s => s.title)}; },
  pos:() => { const p = ls.get(KEY + "-pos"); return p && p.tall === innerHeight > innerWidth ? p.a : []; }, map:null,
  logout(){ WEB.map = null; for(const k of Object.keys(localStorage)) if(k.startsWith(KEY)) ls.set(k, null); ls.set(KEY + "-out", 1); location.replace(HERE); }
};
window.claude = {use:async n => n === "mcp" ? mcp : n === "db" ? db : null};

/* 여는 순서: 로그인 → 저장 시트 → 앱 */
const say = (t, b = "구글로 열기", busy = false) => { $("#gmsg").textContent = t; const x = $("#gin"); x.textContent = b; x.disabled = busy; };
function keepPos(){ const m = window.WEB?.map; if(m?.size > 20) ls.set(KEY + "-pos", {tall:innerHeight > innerWidth, a:[...m].map(([k, v]) => [k, {x:Math.round(v.x), y:Math.round(v.y)}])}); }
addEventListener("pagehide", keepPos); document.addEventListener("visibilitychange", () => { if(document.hidden) keepPos(); });
const run = () => new Promise((ok, no) => { opened = true; $("#gate").hidden = true; $("#app").hidden = false; const s = document.createElement("script"); s.src = "app.js?v=" + document.documentElement.dataset.v; s.onload = ok; s.onerror = () => no(err("busy")); document.body.append(s); });
async function read(){ // 저장 시트에서 설정과 노트를 읽는다
  for(let n = 0; ; n++) try{ box = await findBox(); const c = (await values(box, "설정!A1:B50")).values || [], cfg = Object.fromEntries(c.slice(1).filter(r => r[0] && r[1]).map(r => [r[0], JSON.parse(r[1])])); ls.set(KEY + "-cfg", cfg); window.CFG ||= cfg; break; }catch(e){ if(n || e.code !== "tool_error") throw e; ls.set(KEY + "-box", null); }
  await load(); ls.set(KEY + "-out", null); if(!ls.get(KEY + "-me")) api("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)").then(j => ls.set(KEY + "-me", {m:j.user.emailAddress}), () => {});
}
async function open(){
  $("#gate").hidden = false; say("", "여는 중", true);
  try{ await read(); await run(); }
  catch(e){ opened = false; $("#gate").hidden = false; $("#app").hidden = true; if(e.code === "nobox"){ tok = null; ls.set(KEY, null); ls.set(KEY + "-me", null); } say({needs_reauth:"로그인 시간이 지났어요. 다시 눌러 주세요.", nobox:"이 구글 계정에는 상황실 자료가 없어요. 시트를 쓰시는 계정으로 다시 열어 주세요."}[e.code] ?? "구글이 잠시 응답하지 않아요. 다시 눌러 주세요."); }
}
async function warm(){ // 한 번 연 기기: 지난번 내용으로 바로 열고, 새 내용은 뒤에서 읽는다
  window.CFG = ls.get(KEY + "-cfg"); docs = new Map(ls.get(KEY + "-docs") || []); loaded = true; box = ls.get(KEY + "-box")?.id || ""; turning = !alive() && !back && navigator.onLine !== false;
  await run(); if(alive()) return read().catch(() => {}); if(turning) setTimeout(() => document.hidden ? (turning = false) : login(true), 350); else banner();
}
const MSG = {scope:"네모 칸을 모두 켜고 허용해 주셔야 시트와 달력을 읽을 수 있어요.", no:"허용이 끝나지 않았어요. 다시 눌러 주세요.", again:"로그인을 다시 한 번 눌러 주세요."};
$("#gin").onclick = () => { if(!ID) return say("구글 로그인 연결을 준비하고 있어요."); say("", "구글로 가는 중", true); login(); };
addEventListener("pageshow", e => { if(e.persisted && !opened) say(""); });


/* 앱 파일을 기기에 두어 바로 뜨게 하고, 새로 올린 것이 있으면 여는 즉시 바꾼다 */
const born = Date.now(), typing = () => turning || document.querySelector("textarea:focus,input:focus");
if("serviceWorker" in navigator){ navigator.serviceWorker.register("sw.js", {updateViaCache:"none"}).catch(() => {}); navigator.serviceWorker.addEventListener("message", e => { if(e.data === "new" && Date.now() - born < 9000 && !typing()) swap(); }); }
function newer(){ // 새로 올린 화면이 있는지 묻는다
  const c = navigator.serviceWorker?.controller; if(!c) return Promise.resolve(false);
  return new Promise(ok => { const h = new MessageChannel(); h.port1.onmessage = e => ok(!!e.data && e.data !== document.documentElement.dataset.v); c.postMessage("check", [h.port2]); setTimeout(() => ok(false), 8000); });
}
function swap(){ keepPos(); ss.set(KEY + "-told", "새 화면으로 바꿨어요"); location.reload(); }
WEB.told = () => { const t = ss.get(KEY + "-told"); ss.set(KEY + "-told", null); return t; };
WEB.at = () => Math.max(0, ...[...watches].map(w => w.at));
WEB.refresh = async () => { // 새 화면 확인 + 시트와 달력 다시 읽기
  if(navigator.onLine === false) return "인터넷이 연결되지 않았어요";
  if(!alive()){ ss.set(KEY + "-told", "새로 읽었어요"); login(!/ask|scope|no/.test(back)); return ""; }
  const [n] = await Promise.all([newer(), ...[...watches].map(w => (w.at = 0, pull(w))), load().catch(() => {})]); if(n){ swap(); return ""; }
  return [...watches].some(w => !w.at) ? "일부를 읽지 못했어요. 잠시 뒤 다시 눌러 주세요" : "새로 읽었어요. 지금 화면이 최신이에요";
};
if(ls.get(KEY + "-cfg") && ls.get(KEY + "-me") && !ls.get(KEY + "-out")) warm();
else if(alive()) open(); else { $("#gate").hidden = false; if(MSG[back]) say(MSG[back]); else if(!back && ls.get(KEY + "-me") && !ls.get(KEY + "-out")){ say("", "여는 중", true); login(true); } }
})();
