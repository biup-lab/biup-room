/* 구글 로그인과 구글 시트·캘린더 연결. 이 파일과 app.js에는 개인 자료가 없다. 자료는 로그인한 본인의 구글 계정에서만 읽는다. */
"use strict";
(() => {
const ID = window.GOOGLE_CLIENT_ID || "", SCOPE = "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/calendar.readonly";
const BOX = "비업 상황실 저장", KEY = "biup-room-key", $ = s => document.querySelector(s);
const ls = { get(k){ try{ return JSON.parse(localStorage.getItem(k)); }catch{ return null; } }, set(k, v){ try{ v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); }catch{} } };
const err = code => Object.assign(new Error(code), {code});
let tok = ls.get(KEY), client = null, wait = null, opened = false;
const alive = () => tok && tok.exp > Date.now() + 30000;

/* 로그인 */
function gsi(){ return window.google?.accounts?.oauth2 ? Promise.resolve() : new Promise((ok, no) => { const t = Date.now(), f = () => window.google?.accounts?.oauth2 ? ok() : Date.now() - t > 12000 ? no(err("offline")) : setTimeout(f, 80); f(); }); }
function login(){ // 반드시 누른 자리에서 부른다
  if(wait) return wait;
  wait = gsi().then(() => new Promise((ok, no) => {
    client ||= google.accounts.oauth2.initTokenClient({client_id:ID, scope:SCOPE, prompt:"", callback:() => {}});
    client.callback = r => { if(r.error || !r.access_token) return no(err("needs_reauth")); if(!google.accounts.oauth2.hasGrantedAllScopes(r, ...SCOPE.split(" "))) return no(err("scope")); tok = {t:r.access_token, exp:Date.now() + (+r.expires_in || 3600) * 1000}; ls.set(KEY, tok); banner(); ok(); };
    client.error_callback = () => no(err("closed")); client.requestAccessToken();
  })).finally(() => { wait = null; });
  return wait;
}
function banner(){
  let b = $("#relog"); if(alive() || !opened) return b?.remove(); if(b) return;
  b = document.createElement("div"); b.id = "relog"; b.innerHTML = '<span>한 시간이 지나 구글 연결이 쉬고 있어요. 적은 글은 이 기기에 남아 있어요.</span><button type="button">이어서 쓰기</button>'; b.querySelector("button").onclick = () => login().then(wake, () => {}); document.body.append(b);
}
setInterval(banner, 20000);

/* 구글에 묻기 */
async function api(url, o = {}){
  if(!alive()){ if(navigator.userActivation?.isActive && opened) await login(); else { banner(); throw err("needs_reauth"); } }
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
const watches = new Set();
const pull = w => RUN[w.tool](w.input).then(v => { w.at = Date.now(); w.cb({type:"data", result:{structuredContent:v}}); }, e => w.cb({type:"error", error:{code:e.code || "busy"}}));
const mcp = {
  callTool:async (s, tool, input) => ({structuredContent:await RUN[tool](input)}),
  watchTool(s, tool, input, cb, o = {}){ const w = {s, tool, input, cb, every:o.refetchInterval || 0, at:0}; watches.add(w); pull(w); return () => watches.delete(w); },
  invalidate:s => Promise.all([...watches].filter(w => w.s === s).map(pull))
};
function wake(){ if(!alive()) return banner(); for(const w of watches) if(!w.at || (w.every && Date.now() - w.at > w.every - 1000)) pull(w); load().catch(() => {}); dispatchEvent(new Event("web-wake")); }
setInterval(() => { if(!document.hidden && alive()) wake(); }, 60000);
document.addEventListener("visibilitychange", () => { if(!document.hidden && opened) wake(); });

/* 저장소: 본인 드라이브의 시트 한 장. A 이름, B 고친 시각, C부터 내용 */
const TAB = "저장", CUT = 45000; let box = "", docs = new Map(), subs = new Set(), chain = Promise.resolve(), loaded = false, writing = 0;
async function findBox(){ const c = ls.get(KEY + "-box"); if(c?.id) return c.id; const j = await api(`https://www.googleapis.com/drive/v3/files?pageSize=5&orderBy=createdTime&fields=files(id)&q=${enc(`name = '${BOX}' and mimeType = 'application/vnd.google-apps.spreadsheet' and 'me' in owners and trashed = false`)}`); const id = j.files?.[0]?.id; if(!id) throw err("nobox"); ls.set(KEY + "-box", {id}); return id; }
async function load(){
  if(writing) return; const v = (await values(box, TAB + "!A1:Z")).values || [], m = new Map(); if(writing) return;
  v.forEach((r, i) => { if(!i || !r[0]) return; try{ const d = JSON.parse(r.slice(2).join("")), o = m.get(r[0]); if(!o || (+r[1] || 0) >= o.up) m.set(r[0], {row:i + 1, up:+r[1] || 0, d, w:r.length}); }catch{} });
  docs = m; loaded = true; for(const f of subs) f();
}
async function write(path, v){
  const s = JSON.stringify(v), parts = []; for(let i = 0; i < s.length; i += CUT) parts.push(s.slice(i, i + CUT));
  let o = docs.get(path); const now = Date.now(), line = [path, String(now), ...parts]; if(line.length > 26) throw err("too_large");
  if(o){ const a = (await values(box, `${TAB}!A${o.row}`)).values?.[0]?.[0]; if(a !== path){ writing--; try{ await load(); } finally{ writing++; } o = docs.get(path); } } // 시트에서 줄이 옮겨졌으면 다시 찾는다
  const w = line.length; while(o && line.length < o.w) line.push("");
  if(o) await api(`${SH}${enc(box)}/values/${enc(`'${TAB}'!A${o.row}`)}?valueInputOption=RAW`, {method:"PUT", body:JSON.stringify({values:[line]})});
  else { const r = await api(`${SH}${enc(box)}/values/${enc(`'${TAB}'!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {method:"POST", body:JSON.stringify({values:[line]})}); o = {row:+(r.updates?.updatedRange || "").match(/!\$?A\$?(\d+)/)?.[1] || 0}; }
  docs.set(path, {row:o.row, up:now, d:JSON.parse(s), w}); for(const f of subs) f();
}
const snap = (id, v) => ({id, exists:!!v, data:() => v && JSON.parse(JSON.stringify(v)), metadata:{fromCache:false}});
const listen = f => { subs.add(f); if(loaded) setTimeout(f, 0); return () => subs.delete(f); };
const db = {
  collection:c => { const q = {limit:() => q, orderBy:() => q, onSnapshot:f => listen(() => f({metadata:{fromCache:false}, docs:[...docs].filter(([k]) => k.startsWith(c + "/")).map(([k, v]) => snap(k.slice(c.length + 1), v.d))}))}; return q; },
  doc:p => ({get:async () => snap(p, docs.get(p)?.d), set:v => { if(p.startsWith("snap/")) return Promise.resolve(); const run = async () => { writing++; try{ await write(p, v); } finally{ writing--; } }, j = chain.then(run, run); chain = j.catch(() => {}); return j; }, onSnapshot:f => listen(() => f(snap(p, docs.get(p)?.d)))})
};

/* 시트 고르기 */
window.WEB = {
  values, alive,
  search:async q => (await api(`https://www.googleapis.com/drive/v3/files?pageSize=30&orderBy=viewedByMeTime desc,modifiedTime desc&fields=files(id,name,modifiedTime)&q=${enc(`mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false${q ? ` and name contains '${q.replace(/[\\']/g, "\\$&")}'` : ""}`)}`)).files.filter(f => f.id !== box),
  tabs:async id => { const j = await api(SH + enc(id) + "?fields=properties.title,sheets.properties(title,hidden)"); return {title:j.properties.title, tabs:j.sheets.map(s => s.properties).filter(s => !s.hidden).map(s => s.title)}; },
  logout(){ const t = tok?.t; ls.set(KEY, null); ls.set(KEY + "-box", null); try{ google.accounts.oauth2.revoke(t, () => location.reload()); setTimeout(() => location.reload(), 1500); }catch{ location.reload(); } }
};
window.claude = {use:async n => n === "mcp" ? mcp : n === "db" ? db : null};

/* 여는 순서: 로그인 → 저장 시트 → 앱 */
const say = (t, b = "구글로 열기", busy = false) => { $("#gmsg").textContent = t; const x = $("#gin"); x.textContent = b; x.disabled = busy; };
async function open(){
  say("", "여는 중", true);
  try{
    for(let n = 0; ; n++) try{ box = await findBox(); const c = (await values(box, "설정!A1:B50")).values || []; window.CFG = Object.fromEntries(c.slice(1).filter(r => r[0] && r[1]).map(r => [r[0], JSON.parse(r[1])])); break; }catch(e){ if(n || e.code !== "tool_error") throw e; ls.set(KEY + "-box", null); }
    await load(); opened = true;
    await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "app.js?v=" + document.documentElement.dataset.v; s.onload = ok; s.onerror = () => no(err("busy")); document.body.append(s); });
    $("#gate").remove(); $("#app").hidden = false; dispatchEvent(new Event("resize"));
  }catch(e){ opened = false; say({needs_reauth:"", nobox:"이 구글 계정에는 상황실 자료가 없어요. 시트를 쓰시는 계정으로 다시 열어 주세요.", offline:"인터넷 연결을 확인해 주세요."}[e.code] ?? "구글이 잠시 응답하지 않아요. 다시 눌러 주세요."); }
}
const enter = () => { if(!ID) return say("구글 로그인 연결을 준비하고 있어요."); login().then(open, e => say(e.code === "scope" ? "네모 칸을 모두 켜고 허용해 주셔야 시트와 달력을 읽을 수 있어요." : e.code === "offline" ? "인터넷 연결을 확인해 주세요." : "로그인이 끝나지 않았어요. 다시 눌러 주세요.")); };
$("#gin").onclick = enter; if(alive()) open();
})();
