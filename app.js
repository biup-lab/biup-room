{
const GS = "Google Sheets", TOOL = "get_values", STEP = 250;
const [QB, RP, NT] = CFG.ids;
// 읽을 탭: 첫 줄 제목으로 칸을 찾고, 제목이 바뀌었으면 원래 자리(순서)로 읽는다.
const SRC = {
  hub:{id:QB,tab:"전체_작업_허브",end:"O",cols:{id:"작업ID",day:"등록일",unit:"사업부",brand:"대상",title:"작업명",memo:"세부내용",ai:"담당AI",co:"협업AI",stat:"상태",pct:"진행률",link:"결과물",etc:"비고",all:"전체단계",did:"완료단계",road:"단계별"}},
  report:{id:RP,tab:"일일_업무_보고",end:"I",cols:{id:"보고ID",day:"대상날짜",ai:"작성AI",stat:"작업여부",did:"오늘 한 일",next:"진행중",link:"결과물",time:"소요시간",at:"작성일시"}},
  plan:{id:RP,tab:"계획_vs_실제",end:"H",cols:{day:"날짜",dow:"요일",plan:"계획한",real:"실제 한",late:"미룬",body:"대표님 컨디션",focus:"실제 집중",memo:"스케줄"}},
  notice:{id:NT,tab:"전달사항",end:"J",cols:{id:"전달ID",day:"작성일",level:"중요도",to:"대상AI",kind:"분야",title:"제목",text:"전달 내용",link:"관련 링크",stat:"상태",etc:"비고"}},
  read:{id:NT,tab:"읽음_확인",end:"E",cols:{id:"전달ID",ai:"AI이름",at:"확인일시",stat:"상태",memo:"적용"}},
  role:{id:QB,tab:"AI_역할_및_파이프라인",end:"H",cols:null}
};
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const urls = v => String(v ?? "").match(/https:\/\/[^\s,<>"']+/g) || [];
const rich = v => String(v ?? "").split(/(https:\/\/[^\s,<>"']+)/).map((t, i) => i % 2 ? `<a href="${esc(t)}" target="_blank" rel="noopener">${esc(linkName(t))}</a>` : esc(t)).join("");
function linkName(u){
  if(/docs\.google\.com\/spreadsheets/.test(u)) return "구글 시트 열기";
  if(/docs\.google\.com\/document/.test(u)) return "구글 문서 열기";
  if(/drive\.google\.com/.test(u)) return "드라이브 열기";
  if(/claude\.ai/.test(u)) return "클로드 페이지 열기";
  return u.replace(/^https:\/\//, "").split("/")[0] + " 열기";
}
const kst = (ms, o) => new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul", ...o}).format(new Date(ms));
const dayKey = ms => new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(ms));
const clock = ms => (dayKey(ms) === dayKey(Date.now()) ? "" : kst(ms, {month:"long",day:"numeric"}) + " ") + kst(ms, {hour:"numeric",minute:"2-digit"});
const okDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d);
const dayName = (d, long) => okDay(d) ? kst(Date.parse(d + "T12:00:00+09:00"), {month:"long",day:"numeric",weekday:long ? "long" : "short"}) : d;
const count = (list, f) => { const m = new Map(); for(const x of list){ const k = f(x); if(k) m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
const put = (el, html) => { // 열어 둔 카드는 새로 그려도 열린 채로 둔다
  if(el._h === html) return; el._h = html;
  const open = new Set([...el.querySelectorAll("details[open][data-k]")].map(d => d.dataset.k));
  el.innerHTML = html;
  for(const d of el.querySelectorAll("details[data-k]")) if(open.has(d.dataset.k)) d.open = true;
};

/* ───────── 상태 ───────── */
const data = {}, info = {}, parts = {};               // info[key] = {at, live, err}
for(const k in SRC){ data[k] = null; info[k] = {at:0, live:false, err:""}; parts[k] = []; }
let mcp, db;

function table(key, values){
  const c = SRC[key].cols; if(!c) return values;
  const head = (values[0] || []).map(h => String(h).trim()), names = Object.keys(c);
  const at = names.map((n, i) => { const j = head.findIndex(h => h.startsWith(c[n])); return j < 0 ? i : j; });
  return values.slice(1).map(r => Object.fromEntries(names.map((n, i) => [n, String(r[at[i]] ?? "").trim()]))).filter(o => names.some(n => o[n]));
}
const words = s => String(s).split("\n").map(x => x.trim()).filter(Boolean);
const road = t => words(t.road).map(l => ({mark:l.includes("✅") ? "d" : l.includes("🔄") ? "n" : "w", who:(l.match(/\[([^\]]+)\]/) || [])[1] || "", text:l.replace(/[✅🔄⬜]/gu, "").trim()}));
function phase(t){ // 작업 현황 세 칸: 대표님 차례 / AI 진행 중 / 시작 전
  if(t.stat.includes("완료")) return "done";
  if(t.stat.includes("아이디어")) return "idea";
  if(t.stat.includes("컨펌")) return "me";
  if(t.stat === "대기") return "todo";
  const cur = road(t).find(s => s.mark === "n");
  return cur && cur.who.includes("대표님") ? "me" : "go";
}
const newest = (a, b) => b.day.localeCompare(a.day);

/* ───────── 노트 만들기: 시트의 줄이 노트가 되고, 직접 쓴 노트와 섞인다 ───────── */
const EN = {"피클":"Pickle","클로드":"Claude","듀엣":"Duet","GPT":"GPT","제미나이":"Gemini","뮤즈":"Muse","도트":"Dot"};
const base = n => String(n).replace(/[(·].*$/, "").trim(), low = s => String(s).trim().toLowerCase();
const STAT = {me:"대표님확인", go:"진행중", todo:"시작전", done:"완료", idea:"메모"};
const lines = s => String(s || "").split(/\n|\s(?=\d+\)\s)/).map(x => x.replace(/^\s*\d+[).]\s*/, "").trim()).filter(Boolean);
const split = (s, re) => String(s || "").split(re).map(x => x.trim()).filter(Boolean), COMMA = /,\s+(?![^(]*\))/, SLASH = / \/ /;
const shift = (d, n) => dayKey(Date.parse(d + "T12:00:00+09:00") + n * 864e5), TODAY = () => dayKey(Date.now());
const clean = s => String(s || "").replace(/[\[\]|#^\n]/g, " ").replace(/\s+/g, " ").trim();
let mine = new Map(), memos = new Map(), stars = [], ready = {notes:false, memos:false}; // 저장소에서 온 것
let N = new Map(), T = new Map(), OUT = new Map(), BACK = new Map(), TAGS = new Map(), GHOST = new Map();
const LINK = /!?\[\[([^\[\]|#]+)(?:#[^\[\]|]*)?(?:\|[^\[\]]*)?\]\]/g, TAG = /(^|[\s(])#([\p{L}\d_\/-]*[\p{L}_][\p{L}\d_\/-]*)/gu;
const code0 = s => s.replace(/```[\s\S]*?(```|$)|`[^`\n]*`/g, " ");
const find = t => T.get(low(String(t).split("#")[0]));
function build(){
  N = new Map(); T = new Map(); OUT = new Map(); BACK = new Map(); TAGS = new Map(); GHOST = new Map();
  const add = n => { let t = clean(n.title) || "제목 없음", b = t, i = 2; while(T.has(low(t))) t = `${b} (${i++})`; n.title = t; T.set(low(t), n.key); for(const a of n.alias || []) if(!T.has(low(a))) T.set(low(a), n.key); n.memo = memos.get(n.key)?.body || ""; n.props ||= []; n.body ||= ""; n.tags ||= []; N.set(n.key, n); return n; };
  const H0 = data.hub || [], whole = new Set(H0.map(t => clean(t.brand))), one = b => { const s = b.replace(/\s*\(.*$/, ""); return s && whole.has(s) ? s : b; }, H = H0.map(t => ({...t, brand:one(clean(t.brand))})), R = data.report || [], P = data.plan || [], L = s => `[[${s}]]`, has = v => v && v !== "-";
  const units = [...new Set(H.map(t => clean(t.unit)).filter(Boolean))], brands = [...new Set(H.map(t => clean(t.brand)).filter(b => b && !units.includes(b)))];
  const names = [...new Set([...Object.keys(EN), ...H.map(t => base(t.ai)), ...R.map(r => base(r.ai))].filter(Boolean))], ai = n => EN[base(n)] || clean(base(n));
  for(const m of mine.values()) if(!m.trashed) add({key:"my:" + m.id, id:m.id, mine:true, title:m.title, body:m.body, folder:["내 노트", ...split(m.folder, "/")], type:"mine", at:m.updated});
  if(H.length || R.length) for(const n of names){ const r = (data.role || []).find(x => base(x[0]) === n && x.length > 2); add({key:"ai:" + n, title:ai(n), alias:[n, ...H.map(t => t.ai).filter(x => base(x) === n && x !== n)], folder:["AI"], type:"ai", props:r ? [["자리", r[1]], ["도구", r[5] || ""]].filter(x => has(x[1])) : [], body:r ? `## 맡은 일\n${split(r[2], COMMA).map(x => "- " + x).join("\n")}\n\n## 잘하는 것\n${split(r[3], COMMA).map(x => "- " + x).join("\n")}` : ""}); }
  const cnt = T2 => `남은 일 ${T2.filter(t => phase(t) !== "done").length}건, 확인할 일 ${T2.filter(t => phase(t) === "me").length}건, 끝난 일 ${T2.filter(t => phase(t) === "done").length}건`;
  for(const u of units) add({key:"unit:" + u, title:u, folder:["사업"], type:"unit", props:[["작업", cnt(H.filter(t => clean(t.unit) === u))]]});
  for(const b of brands){ const X = H.filter(t => clean(t.brand) === b); add({key:"brand:" + b, title:b, folder:["브랜드"], type:"brand", props:[["사업", [...new Set(X.map(t => L(clean(t.unit))))].join(", ")], ["작업", cnt(X)]]}); }
  const auto = brands.filter(b => b.length > 3).sort((a, b) => b.length - a.length); // 날짜 노트와 전달에 나온 브랜드 이름은 저절로 연결
  const link = s => { const hit = []; let t = String(s); for(const b of auto){ const i = t.indexOf(b); if(i >= 0){ hit.push(b); t = t.slice(0, i) + `\u0001${hit.length - 1}\u0002` + t.slice(i + b.length); } } return t.replace(/\u0001(\d+)\u0002/g, (_, i) => L(hit[i])); };
  const days = [...new Set([TODAY(), ...P.map(p => p.day), ...R.map(r => r.day), ...H.map(t => t.day)].filter(okDay))].sort();
  for(const d of days){
    const p = P.find(x => x.day === d), r = R.filter(x => x.day === d), i = days.indexOf(d), prev = d === TODAY() && !p && P.filter(x => x.day < d).sort((a, b) => b.day.localeCompare(a.day))[0], out = [];
    const sec = (h, a, m = "- ") => a.length && out.push(`## ${h}\n${a.map(x => m + link(x)).join("\n")}`);
    if(p){ sec("할 일", split(p.plan, COMMA)); sec("한 일", split(p.real, COMMA)); sec("못 끝낸 일", split(p.late, SLASH), "- [ ] "); sec("집중한 시간", split(p.focus, SLASH)); if(p.memo) out.push(`## 돌아보기\n${link(p.memo)}`); }
    if(prev) sec(`${dayName(prev.day)}에 못 끝낸 일`, split(prev.late, SLASH), "- [ ] ");
    const w = r.filter(x => !x.stat.includes("미작업")); if(w.length) out.push("## AI가 한 일\n" + w.map(x => `### ${L(ai(x.ai))}\n${lines(x.did).map(y => "- " + link(y)).join("\n")}${x.next ? `\n\n**다음 할 일**\n${split(x.next, SLASH).map(y => "- " + link(y)).join("\n")}` : ""}`).join("\n\n"));
    add({key:"day:" + d, title:d, alias:[dayName(d)], folder:["날짜"], type:"day", props:[["날짜", dayName(d, true)], ["앞뒤", [days[i - 1], days[i + 1]].filter(Boolean).map(L).join(", ")]].filter(x => x[1]), body:out.join("\n\n")});
  }
  for(const n of data.notice || []){ const w = (data.read || []).filter(r => r.id === n.id && r.ai), ok = [...new Set(w.filter(r => r.stat.includes("완료")).map(r => ai(r.ai)))], no = [...new Set(w.map(r => ai(r.ai)))].filter(x => !ok.includes(x)); add({key:"notice:" + n.id, title:n.title.replace(/^\[[^\]]*\]\s*/, ""), folder:["전달"], type:"notice", tags:[n.stat.includes("종료") ? "종료" : "전달"], props:[["날짜", okDay(n.day) ? L(n.day) : n.day], ["대상", n.to], ["읽음", ok.map(L).join(", ")], ["안 읽음", no.map(L).join(", ")]].filter(x => has(x[1])), body:link(n.text) + (n.link ? `\n\n${n.link}` : "")}); }
  for(const t of H){
    const s = road(t), b = clean(t.brand), u = clean(t.unit), ph = phase(t), out = [];
    if(t.memo) out.push(`## 내용\n${t.memo}`); if(s.length) out.push(`## 진행 순서\n${s.map(x => { const y = x.text.replace(/^\d+단계\s*/, "").replace(/^\[([^\]]*)\]\s*/, "$1: "); return `- [${x.mark === "d" ? "x" : " "}] ${x.mark === "n" ? `**${y}** (지금)` : y}`; }).join("\n")}`);
    if(t.etc) out.push(`## 참고\n${t.etc}`); if(t.link) out.push(`## 결과물\n${t.link}`);
    const co = split(t.co, /[,/]/).map(x => L(ai(x)));
    add({key:"task:" + (t.id || t.title), title:t.title, folder:["작업", u || "기타"], type:ph === "me" ? "me" : "task", done:ph === "done", ph, tags:[STAT[ph]], props:[["브랜드", b && b !== u && L(b)], ["사업", u && L(u)], ["담당", t.ai && L(ai(t.ai))], ["협업", co.join(", ")], ["등록", okDay(t.day) ? L(t.day) : t.day], ["단계", t.all && `${t.did || 0}/${t.all}`]].filter(x => has(x[1])), body:out.join("\n\n").replace(/\[(?=\[)/g, "[\u200b")});
  }
  // 브랜드, 사업, AI 노트에는 남은 작업을 모아 보여 준다
  for(const n of N.values()){ const k = n.key.slice(n.key.indexOf(":") + 1), is = {brand:t => t.brand === k, unit:t => clean(t.unit) === k, ai:t => base(t.ai) === k}[n.type]; if(!is) continue; const X = H.filter(is), g = [["대표님이 확인할 일","me"],["진행 중","go"],["시작 전","todo"],["메모","idea"]].map(([h, p]) => [h, X.filter(t => phase(t) === p)]).filter(x => x[1].length).map(([h, a]) => `## ${h}\n${a.map(t => "- " + L(N.get("task:" + (t.id || t.title))?.title || clean(t.title))).join("\n")}`); n.body = [n.body, ...g].filter(Boolean).join("\n\n"); }
  // 직접 쓴 노트를 먼저 넣었으니 이제 연결을 잰다
  for(const n of N.values()){
    const text = code0(`${n.body}\n${n.memo}`), out = new Map(); // 대상 → 글에 나온 줄
    for(const [k, v] of n.props) for(const m of String(v).matchAll(LINK)) out.set(low(m[1]), out.get(low(m[1])) || {t:m[1].trim(), why:k, ctx:[]});
    for(const l of text.split("\n")) for(const m of l.matchAll(LINK)){ const o = out.get(low(m[1])) || {t:m[1].trim(), ctx:[]}; if(!o.ctx.includes(l.trim())) o.ctx.push(l.trim()); out.set(low(m[1]), o); }
    for(const m of text.matchAll(TAG)) if(!n.tags.includes(m[2])) n.tags.push(m[2]);
    for(const t of n.tags) TAGS.set(t, [...(TAGS.get(t) || []), n.key]);
    const to = new Map(); for(const o of out.values()){ const k = find(o.t); if(k === n.key) continue; if(k){ to.set(k, o); if(!BACK.has(k)) BACK.set(k, new Map()); BACK.get(k).set(n.key, o); } else { const g = "ghost:" + low(o.t); to.set(g, o); if(!GHOST.has(g)) GHOST.set(g, {title:o.t, from:[]}); GHOST.get(g).from.push(n.key); } }
    OUT.set(n.key, to);
  }
}

/* ───────── 마크다운을 화면으로 ───────── */
function inline(s){
  const keep = [], hold = h => `\u0003${keep.push(h) - 1}\u0004`; let t = esc(s);
  t = t.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${c}</code>`));
  t = t.replace(/\[\[([^\[\]|]+)(?:\|([^\[\]]*))?\]\]/g, (_, a, b) => { const raw = a.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">"); return hold(`<a class="wl ${find(raw) ? "" : "no"}" tabindex="0" role="link" data-go="link" data-v="${a}">${b || a.replace("#", " › ")}</a>`); });
  t = t.replace(/\[([^\[\]]+)\]\((https:\/\/[^\s()]+)\)/g, (_, a, u) => hold(`<a href="${u}" target="_blank" rel="noopener">${a}</a>`));
  t = t.replace(/https:\/\/[^\s,<>"']+?(?=[\s,<>"')]|&#39;|&quot;|$)/g, u => hold(`<a href="${u}" target="_blank" rel="noopener">${esc(linkName(u.replace(/&amp;/g, "&")))}</a>`));
  t = t.replace(TAG, (_, a, b) => a + hold(`<span class="tg" tabindex="0" role="link" data-go="tag" data-v="${b}">#${b}</span>`));
  t = t.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>").replace(/~~(.+?)~~/g, "<s>$1</s>").replace(/==(.+?)==/g, "<mark>$1</mark>");
  for(let i = 0; i < 3 && /\u0003/.test(t); i++) t = t.replace(/\u0003(\d+)\u0004/g, (_, i) => keep[i]);
  return t;
}
function md(src, edit = "", deep = 0){ // edit: 체크를 누를 수 있는 글이면 저장할 곳
  const L = String(src || "").split("\n"), out = []; let i = 0, h = 0;
  const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const listAt = ind => { const o = /^\s*\d/.test(L[i]); let s = o ? "<ol>" : "<ul>"; while(i < L.length){ const m = L[i].match(item); if(!m) break; const d = m[1].replace(/\t/g, "  ").length; if(d < ind) break; if(d > ind){ s = s.replace(/<\/li>$/, "") + listAt(d) + "</li>"; continue; } const c = m[3].match(/^\[([ xX])\]\s*(.*)$/), n = i++; s += c ? `<li class="ck ${c[1] !== " " ? "ok" : ""}"><input type="checkbox" ${c[1] !== " " ? "checked" : ""} ${edit ? `data-line="${n}" data-to="${edit}"` : "disabled"} aria-label="${esc(c[2])}"><div>${inline(c[2])}</div></li>` : `<li>${inline(m[3])}</li>`; } return s + (o ? "</ol>" : "</ul>"); };
  while(i < L.length){
    const l = L[i]; let m;
    if(!l.trim()){ i++; continue; }
    if(/^```/.test(l)){ const a = []; i++; while(i < L.length && !/^```/.test(L[i])) a.push(L[i++]); i++; out.push(`<pre><code>${esc(a.join("\n"))}</code></pre>`); continue; }
    if(m = l.match(/^(#{1,6})\s+(.*)$/)){ out.push(`<h${m[1].length} data-h="${h++}">${inline(m[2])}</h${m[1].length}>`); i++; continue; }
    if(/^(-{3,}|\*{3,})\s*$/.test(l)){ out.push("<hr>"); i++; continue; }
    if(/^>\s?/.test(l)){ const a = []; while(i < L.length && /^>\s?/.test(L[i])) a.push(L[i++].replace(/^>\s?/, "")); out.push(`<blockquote>${a.map(inline).join("<br>")}</blockquote>`); continue; }
    if(item.test(l)){ out.push(listAt(l.match(item)[1].replace(/\t/g, "  ").length)); continue; }
    if(/^\|.*\|\s*$/.test(l) && /^\|[\s:|-]+\|\s*$/.test(L[i + 1] || "")){ const r = x => x.trim().slice(1, -1).split("|").map(c => inline(c.trim())), H = r(l); i += 2; const B = []; while(i < L.length && /^\|.*\|\s*$/.test(L[i])) B.push(r(L[i++])); out.push(`<div class="tw"><table><tr>${H.map(c => `<th>${c}</th>`).join("")}</tr>${B.map(b => `<tr>${b.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></div>`); continue; }
    if((m = l.match(/^!\[\[([^\[\]|#]+)\]\]\s*$/)) && !deep){ const k = N.get(find(m[1])); out.push(k ? `<div class="emb"><b>${inline(`[[${k.title}]]`)}</b><div class="md">${md(k.body + "\n\n" + k.memo, "", 1)}</div></div>` : `<p>${inline(l.slice(1))}</p>`); i++; continue; }
    const a = []; while(i < L.length && L[i].trim() && !/^(#{1,6}\s|```|>|\|.*\|)/.test(L[i]) && !item.test(L[i])) a.push(L[i++]); if(!a.length) a.push(L[i++]); out.push(`<p>${a.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}
let reading = false;
/* ───────── 그래프: 가까운 것끼리 모이는 점과 선 ───────── */
const POS = new Map(); // 자리를 기억해 다시 열어도 같은 모양
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const COLOR = {root:"--g1", cat:"--g-unit", sub:"--g-brand", m_me:"--g-me", m_go:"--g-brand", m_todo:"--g-task", m_idea:"--g-ai", m_done:"--g-day", note:"--g-mine", mine:"--g-mine", brand:"--g-brand", unit:"--g-unit", task:"--g-task", me:"--g-me", ai:"--g-ai", day:"--g-day", notice:"--g-notice", tag:"--g-tag", ghost:"--g-line"};
function graphData(center, depth){ // center 가 있으면 그 둘레만
  const g = st.g, on = n => center ? true : ({mine:g.mine, brand:g.brand, unit:g.unit, ai:g.ai, day:g.day, notice:g.notice}[n.type] ?? (g.task && (g.done || !n.done))) && (!g.q || (n.title + n.folder.join() + n.tags.join()).toLowerCase().includes(low(g.q)));
  let keys = new Set(); const E = [], nb = new Map(), link = (a, b) => { E.push([a, b]); for(const [x, y] of [[a, b], [b, a]]){ if(!nb.has(x)) nb.set(x, new Set()); nb.get(x).add(y); } };
  for(const n of N.values()) if(on(n)) keys.add(n.key);
  const seen = new Set(); for(const [a, m] of OUT) if(keys.has(a)) for(const b of m.keys()){ const gh = b.startsWith("ghost:"); if(gh ? !(g.ghost || center) : !keys.has(b)) continue; const id = a < b ? a + "|" + b : b + "|" + a; if(seen.has(id)) continue; seen.add(id); if(gh) keys.add(b); link(a, b); }
  if(g.tag && !center) for(const [t, ks] of TAGS){ const f = ks.filter(k => keys.has(k)); if(f.length){ keys.add("tag:" + t); f.forEach(k => link(k, "tag:" + t)); } }
  if(center){ let F = new Set([center]), all = new Set([center]); for(let i = 0; i < depth; i++){ const X = new Set(); for(const k of F) for(const y of nb.get(k) || []) if(!all.has(y)){ all.add(y); X.add(y); } F = X; } keys = new Set([...all].slice(0, 140)); }
  else if(!g.orphan) for(const k of [...keys]) if(!nb.get(k)?.size) keys.delete(k);
  const V = [...keys].map(k => { const n = N.get(k), deg = nb.get(k)?.size || 0, p = POS.get(k) || {x:(Math.random() - .5) * 700, y:(Math.random() - .5) * 700}; return {k, x:p.x, y:p.y, vx:0, vy:0, deg, r:Math.min(4 + Math.sqrt(deg) * 2.1, 24), t:n ? n.title : k.startsWith("tag:") ? "#" + k.slice(4) : GHOST.get(k)?.title || k, type:n?.type || k.split(":")[0]}; }), at = new Map(V.map((v, i) => [v.k, i]));
  return {V, E:E.filter(([a, b]) => at.has(a) && at.has(b)).map(([a, b]) => [at.get(a), at.get(b)]), nb, at};
}
let graphs = [];
function graph(cv, opt){ // opt: center, depth, pick(k), open(k)
  const c = cv.getContext("2d"); const PO = opt.pos || POS, make = () => opt.data ? opt.data(cv.getBoundingClientRect()) : graphData(opt.center, opt.depth), M = !!opt.data; let D = make(), W = 0, H = 0, z = 1, ox = 0, oy = 0, al = 1, hot = -1, sel = -1, raf = 0, fit = true, dead = false; if(M && PO.size > 60) al = .1; const pt = new Map(); let drag = -1, moved = 0, pinch = 0;
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
  const size = () => { const b = cv.getBoundingClientRect(), d = devicePixelRatio || 1; if(!b.width) return; W = b.width; H = b.height; cv.width = W * d; cv.height = H * d; kick(); };
  function tick(){
    const V = D.V, n = V.length, g = st.g, rep = 420 * (.3 + g.rep * 2.2) * (opt.center ? 1.4 : 1), dist = 34 + g.dist * 90, pull = .006 + g.pull * .05, px = M ? pull * .5 * Math.max(1, Math.min(2.6, H / W)) : pull, py = M ? pull * .5 * Math.max(1, Math.min(2.2, W / H * .9)) : pull;
    for(let i = 0; i < n; i++){ const a = V[i]; for(let j = i + 1; j < n; j++){ const b = V[j]; let dx = a.x - b.x, dy = a.y - b.y, q = dx * dx + dy * dy; if(q > 360000) continue; if(q < 1){ dx = Math.random() - .5; dy = Math.random() - .5; q = 1; } const f = rep * (1 + (a.r + b.r) / 16) / q * al; a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f; } }
    for(const [i, j, len] of D.E){ const a = V[i], b = V[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, k = 1 / Math.max(1, Math.min(a.deg, b.deg)), f = (d - (len ? len * (.6 + g.dist * 1.15) : dist + a.r + b.r)) / d * (len ? .9 : .5) * (len ? 1 : k) * al, s = a.deg / (a.deg + b.deg); a.vx += dx * f * (1 - s); a.vy += dy * f * (1 - s); b.vx -= dx * f * s; b.vy -= dy * f * s; }
    for(let i = 0; i < n; i++){ const a = V[i]; a.vx -= a.x * px * al; a.vy -= a.y * py * al; if(a.ax !== undefined){ a.vx += (a.ax - a.x) * .4 * al; a.vy += (a.ay - a.y) * .4 * al; } if(i === drag || a.pin) { a.vx = a.vy = 0; continue; } a.vx *= .6; a.vy *= .6; const v = Math.hypot(a.vx, a.vy); if(v > 40){ a.vx *= 40 / v; a.vy *= 40 / v; } a.x += a.vx; a.y += a.vy; }
    al *= .985;
  }
  function frame(){
    const V = D.V; if(!V.length) return; if(fit){ let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for(const v of V){ x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); } z = Math.min(1.7, (W - 70) / (x1 - x0 + 60), (H - 90 - (M ? 56 : 0)) / (y1 - y0 + 60)); ox = W / 2 - (x0 + x1) / 2 * z; oy = (H - (M ? 56 : 0)) / 2 - (y0 + y1) / 2 * z; }
    const d = devicePixelRatio || 1, C = Object.fromEntries(Object.entries(COLOR).map(([k, v]) => [k, css(v)])), ink = css("--ink"), line = css("--g-line"), main = css("--main"), bg = css("--bg"); c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, H);
    const f = hot >= 0 ? hot : sel, near = f >= 0 ? D.nb.get(V[f]?.k) : null, lit = i => f < 0 || i === f || near?.has(V[i].k), X = v => v.x * z + ox, Y = v => v.y * z + oy;
    for(const s of [0, 1]){ c.beginPath(); for(const [i, j] of D.E){ if((f >= 0 && (i === f || j === f)) !== !!s) continue; c.moveTo(X(V[i]), Y(V[i])); c.lineTo(X(V[j]), Y(V[j])); } c.strokeStyle = s ? main : line; c.globalAlpha = s ? .75 : f >= 0 ? .35 : 1; c.lineWidth = s ? 1.6 : 1; c.stroke(); }
    if(f >= 0 && D.X){ c.beginPath(); for(const [i, j] of D.X) if(i === f || j === f){ c.moveTo(X(V[i]), Y(V[i])); c.lineTo(X(V[j]), Y(V[j])); } c.strokeStyle = main; c.globalAlpha = .4; c.lineWidth = 1; c.stroke(); }
    const rs = Math.max(W < 480 ? .4 : .55, Math.sqrt(z)); V.forEach((v, i) => { const r = v.r * rs * (opt.center === v.k ? 1.35 : 1); c.globalAlpha = lit(i) ? 1 : .2; c.beginPath(); c.arc(X(v), Y(v), r, 0, 7); if(v.type === "ghost"){ c.fillStyle = bg; c.fill(); c.strokeStyle = C.task; c.lineWidth = 1.5; c.stroke(); } else { if(v.type === "unit" || v.type === "cat" || v.type === "root" || opt.center === v.k){ const x = X(v), y = Y(v), g = c.createLinearGradient(x - r, y - r, x + r, y + r); g.addColorStop(0, css("--g-unit")); g.addColorStop(1, css("--g2")); c.fillStyle = g; } else c.fillStyle = C[v.type] || C.task; c.fill(); } if(i === f){ c.strokeStyle = main; c.lineWidth = 2.5; c.beginPath(); c.arc(X(v), Y(v), r + 4, 0, 7); c.stroke(); } });
    c.textAlign = "center"; const box = []; if(M) for(const v of V) if(v.big){ const r = v.r * rs; box.push([X(v) - r, X(v) + r, Y(v) - r, Y(v) + r]); }
    c.textBaseline = "top"; const want = V.map((v, i) => [i === f ? 1e6 : (lit(i) && f >= 0 ? 1e4 : 0) + (v.w ?? v.deg), i]).sort((a, b) => b[0] - a[0]), min = (1.25 - st.g.label) * 13;
    let named = 0; const top = Math.round((6 + st.g.label * 24) * Math.min(1, W / 800)); for(const [w, i] of want){ const v = V[i], strong = i === f || (f >= 0 && lit(i)); if(!lit(i)) continue; if(M ? !v.big && v.type !== "sub" && !(z > 1.55) && !(strong && z > .9) && i !== f : !strong && !(named < top && v.deg > 1) && v.r * z * (v.type === "task" || v.type === "me" ? .8 : 1.25) < min && !opt.center) continue; const big = v.big || v.deg > 9 || i === f, t = v.t.length > 20 && (i !== f || W < 480) ? v.t.slice(0, 19) + "…" : v.t; const fs = (M ? (v.type === 'root' ? Math.max(18, Math.min(34, 13 + z * 15)) : v.type === 'cat' ? Math.min(24, 17 + z * 3) : v.type === 'sub' ? Math.min(17, 12.5 + z * 1.8) : 13) : big ? 14 : 13) * (1 + ((+st.mx || 1) - 1) * .7); c.font = `${v.type === 'cat' || v.type === 'root' ? 750 : big ? 650 : 500} ${fs}px "Pretendard Variable",Pretendard,sans-serif`; const tw = c.measureText(t).width / 2 + 3, x0 = i === f && tw * 2 < W ? Math.max(tw + 4, Math.min(W - tw - 4, X(v))) : X(v), R = v.r * rs, y0 = Y(v) + R + 5, hits = (x, y) => box.some(b => x - tw < b[1] && x + tw > b[0] && y < b[3] && y + fs + 4 > b[2]); let x = x0, y = y0; if(v.type === "cat" && hits(x, y)){ const o = [[x0, Y(v) - R - fs - 7], [x0 - R - tw - 3, Y(v) - fs / 2], [x0 + R + tw + 3, Y(v) - fs / 2]].find(p => !hits(...p) && p[0] - tw > 2 && p[0] + tw < W - 2); if(o) [x, y] = o; } if(x + tw < 0 || x - tw > W || y > H || y < -20) continue; if(i !== f && v.type !== "cat" && hits(x, y)) continue; named++; box.push([x - tw, x + tw, y, y + fs + 4]); c.globalAlpha = 1; c.lineWidth = 4; c.strokeStyle = bg; c.lineJoin = "round"; c.strokeText(t, x, y); c.fillStyle = ink; c.fillText(t, x, y); }
    c.globalAlpha = 1;
  }
  const loop = () => { raf = 0; if(dead) return; if(!cv.isConnected){ stop(); return; } if(al > .012) for(let i = 0; i < (still ? 60 : 1); i++) tick(); else for(const v of D.V) PO.set(v.k, {x:v.x, y:v.y}); frame(); if(al > .012) raf = requestAnimationFrame(loop); };
  const kick = a => { if(a) al = Math.max(al, a); if(!raf) raf = requestAnimationFrame(loop); };
  const at = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const hitAt = (x, y, pad) => { let best = -1, q = 1e9; D.V.forEach((v, i) => { const d = Math.hypot(v.x * z + ox - x, v.y * z + oy - y) - v.r * Math.max(W < 480 ? .4 : .55, Math.sqrt(z)); if(d < pad && d < q){ q = d; best = i; } }); return best; };
  const zoom = (k, x, y) => { fit = false; const n = Math.min(5, Math.max(.12, z * k)); ox = x - (x - ox) * n / z; oy = y - (y - oy) * n / z; z = n; kick(); };
  cv.addEventListener("wheel", e => { e.preventDefault(); const [x, y] = at(e); zoom(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0016)), x, y); }, {passive:false});
  cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); const [x, y] = at(e); pt.set(e.pointerId, [x, y]); moved = 0; if(pt.size === 1) drag = hitAt(x, y, e.pointerType === "mouse" ? 5 : 16); else { drag = -1; moved = 99; const [a, b] = [...pt.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
  cv.addEventListener("pointermove", e => {
    const [x, y] = at(e), o = pt.get(e.pointerId); if(!o){ const h = hitAt(x, y, 5); if(h !== hot){ hot = h; cv.style.cursor = h < 0 ? "grab" : "pointer"; kick(); } return; }
    const dx = x - o[0], dy = y - o[1]; moved += Math.abs(dx) + Math.abs(dy); pt.set(e.pointerId, [x, y]);
    if(pt.size === 2){ const [a, b] = [...pt.values()], n = Math.hypot(a[0] - b[0], a[1] - b[1]); ox += dx / 2; oy += dy / 2; zoom(n / (pinch || n), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pinch = n; return; }
    if(moved < 7) return; fit = false; if(drag >= 0){ const v = D.V[drag]; v.x += dx / z; v.y += dy / z; kick(.25); } else { ox += dx; oy += dy; kick(); }
  });
  const up = e => { const one = pt.size === 1; pt.delete(e.pointerId); if(one && moved < 7 && e.type === "pointerup"){ const [x, y] = at(e), h = hitAt(x, y, e.pointerType === "mouse" ? 5 : 18); if(h < 0){ sel = -1; opt.pick?.(null); } else if(e.pointerType === "mouse" || sel === h || opt.center) opt.open(D.V[h].k, e); else { sel = h; opt.pick?.(D.V[h].k); } kick(); } drag = -1; };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up); cv.addEventListener("pointerleave", () => { if(hot >= 0){ hot = -1; kick(); } });
  const ro = new ResizeObserver(size); ro.observe(cv); const stop = () => { dead = true; ro.disconnect(); cancelAnimationFrame(raf); };
  const me = {stop, kick, zoom:k => zoom(k, W / 2, H / 2), focus(k){ const i = D.at.get(k); if(i === undefined) return; sel = i; const near = D.V.filter((v, j) => j === i || D.kids?.get(k)?.has(v.k)); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for(const v of near){ x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); } const z1 = Math.min(3, (W - 90) / (x1 - x0 + 50), (H - 210) / (y1 - y0 + 50)), a = [z, ox, oy], b = [z1, W / 2 - (x0 + x1) / 2 * z1, (H - 90) / 2 - (y0 + y1) / 2 * z1], t0 = performance.now(); fit = false; const go = t => { if(dead) return; const u = still ? 1 : Math.min(1, Math.max(0, (t - t0) / 420)), e = 1 - (1 - u) ** 3; z = a[0] + (b[0] - a[0]) * e; ox = a[1] + (b[1] - a[1]) * e; oy = a[2] + (b[2] - a[2]) * e; kick(); if(u < 1) requestAnimationFrame(go); }; requestAnimationFrame(go); }, fit(){ fit = true; kick(); }, clear(){ sel = -1; opt.pick?.(null); fit = true; kick(); }, reload(){ for(const v of D.V) PO.set(v.k, {x:v.x, y:v.y}); const k = D.V[sel]?.k; D = make(); sel = k ? D.at.get(k) ?? -1 : -1; hot = -1; drag = -1; kick(.6); }, get nodes(){ return D.V.map(v => ({k:v.k, t:v.t, x:v.x * z + ox, y:v.y * z + oy})); }, get count(){ return [D.V.length, D.E.length]; }};
  return me;
}
/* ───────── 안내와 읽은 시각 ───────── */
const HELP = {
  needs_reauth:["구글 연결이 쉬고 있어요. 다시 이어 주세요.", "다시 읽기"],
  server_not_connected:["Google Sheets가 연결되어 있지 않아요. Claude 설정의 커넥터에서 연결해 주세요.", "다시 읽기"],
  selection_required:["Google Sheets 연결이 둘 이상이에요. 시트가 있는 계정을 골라 주세요.", "계정 고르기"],
  allow:["시트를 읽어도 된다는 허용이 필요해요. 아래 버튼을 누르고 허용해 주세요.", "시트 읽기 허용하기"],
  tool_error:["이 시트가 열리지 않아요. 시트나 탭 이름이 바뀌었거나, 이 구글 계정으로 볼 수 없는 시트일 수 있어요.", "다시 읽기"],
  too_large:["시트가 커져서 한 번에 읽지 못했어요. 클로드에게 '생각 노트의 시트 읽기를 나눠 줘'라고 말씀해 주세요.", ""],
  off:["이 화면에서는 구글 시트를 바로 읽을 수 없어요. claude.ai에 로그인한 브라우저에서 열면 최신 내용이 나와요.", ""],
  shape:["시트에서 알 수 없는 답이 왔어요. 잠시 뒤 다시 읽어 주세요.", "다시 읽기"],
  busy:["구글 시트가 잠시 응답하지 않아요. 몇 분 뒤에 스스로 다시 읽어요.", "지금 다시 읽기"]
};
const kind = c => HELP[c] ? c : ["approval_required","consent_required","not_in_manifest"].includes(c) ? "allow" : c === "response_too_large" ? "too_large" : ["not_granted","capability_disabled","capability_removed","held_export","blocked_by_policy","user_changed"].includes(c) ? "off" : "busy";
/* ───────── 시트 읽기 (보기만 함) ───────── */
const input = (key, i) => ({spreadsheetId:SRC[key].id, range:`${SRC[key].tab}!A${i * STEP + 1}:${SRC[key].end}${(i + 1) * STEP}`});
function valuesOf(res){
  let p = res.structuredContent ?? res.payload; if(typeof p === "string") try{ p = JSON.parse(p); }catch{}
  if(p && !p.values && p.content && !Array.isArray(p.content)) p = p.content;
  if(Array.isArray(p?.values)) return p.values;
  return p && typeof p === "object" && "range" in p ? [] : null;
}
function take(key, i, res){
  const v = valuesOf(res); if(!v) return fail(key, i, {code:"shape"});
  const at = res.cache?.storedAt ?? Date.now();
  parts[key][i] = {v, at};
  if(v.length >= STEP && !parts[key][i + 1]?.on && i < 11) watch(key, i + 1);
  finish(key);
}
function fail(key, i, e){
  if(i > 0 && e.code === "tool_error"){ parts[key][i] = {...parts[key][i], v:[], at:Date.now()}; return finish(key); } // 표의 끝을 넘어선 자리
  info[key].err = e.code || "busy"; if(kind(info[key].err) === "allow" || ["needs_reauth","server_not_connected"].includes(e.code)) info[key].live = false;
  paint(key);
}
function finish(key){
  const all = []; let at = Infinity;
  for(let i = 0; ; i++){ const p = parts[key][i]; if(!p?.v) return; all.push(...p.v); at = Math.min(at, p.at); if(p.v.length < STEP) break; if(!parts[key][i + 1]) break; }
  const same = JSON.stringify(all) === info[key].raw && data[key];
  Object.assign(info[key], {at, live:true, err:"", raw:JSON.stringify(all)});
  if(same) status(); else { data[key] = table(key, all); paint(key); }
  save(key);
}
function watch(key, i){
  parts[key][i] = {...parts[key][i], on:true};
  mcp.watchTool(GS, TOOL, input(key, i), ev => ev.type === "data" ? keep(key, i, ev.result) : fail(key, i, ev.error), {cache:{staleTime:60000, gcTime:86400000}, refetchInterval:300000});
}
const keep = (key, i, res) => { const on = parts[key][i]?.on; take(key, i, res); if(parts[key][i]) parts[key][i].on = on; };
async function refresh(){
  if(!mcp || reading) return; reading = true; status();
  try{ await Promise.race([(xsAll().forEach(x => xLoad(x.id, true)), mcp.invalidate(GS)), new Promise(r => setTimeout(r, 15000))]); }catch{}
  setTimeout(() => { reading = false; status(); }, 1500);
}
async function ask(key){ // 허용이 필요할 때, 누른 그 자리에서 한 번만 직접 읽는다
  if(!mcp) return; reading = true; status();
  try{ keep(key, 0, await mcp.callTool(GS, TOOL, input(key, 0), {cache:{refresh:true}})); reading = false; refresh(); }
  catch(e){ reading = false; fail(key, 0, e || {}); }
}

/* ───────── 마지막으로 읽은 내용 저장 (시트를 못 읽는 기기에서 보여 주려고) ───────── */
const hash = s => { let h = 5381; for(let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + s.length; };
const saved = {}, CUT = 50000; let line = Promise.resolve();
function save(key){
  if(!db || !info[key].live) return; const raw = info[key].raw, at = info[key].at, h = hash(raw);
  if(saved[key]?.h === h && at - saved[key].at < 1800000) return;
  const old = saved[key]; saved[key] = {h, at};
  line = line.then(async () => {
    const n = Math.max(1, Math.ceil(raw.length / CUT));
    if(old?.h !== h) for(let i = 0; i < n; i++) await db.doc(`snap/${key}-${i}`).set({h, t:raw.slice(i * CUT, (i + 1) * CUT)});
    await db.doc(`snap/${key}`).set({h, at, n});
  }).catch(() => { delete saved[key]; });
}
async function restore(key){
  try{
    const s = await db.doc(`snap/${key}`).get(); if(!s.exists) return;
    const {h, at, n} = s.data(); saved[key] = {h, at};
    if(info[key].live) return save(key);
    const t = await Promise.all(Array.from({length:Math.min(+n || 0, 40)}, (_, i) => db.doc(`snap/${key}-${i}`).get()));
    if(info[key].live || t.some(x => !x.exists || x.data().h !== h)) return;
    data[key] = table(key, JSON.parse(t.map(x => x.data().t).join(""))); info[key].at = at; paint(key);
  }catch{}
}

/* ───────── 메인과 상자 메뉴에서 여는 페이지 ───────── */
const GC = "Google Calendar", works = new Map(), EV = new Map(), calGot = new Set(); let calErr = "", calM = "", calD = "", wkSel = "";
const PG = {today:"오늘", month:"월 업무 달력", work:"근무 현황", ai:"AI 파트", week:"이번 주 스케줄", insight:"인사이트", stop:"멈춘 일", ref:"레퍼런스", pickle:"Pickle 자료실", wish:"하고 싶은 것"};
const dowOf = d => "일월화수목금토"[new Date(d + "T12:00:00Z").getUTCDay()], dnum = d => +d.slice(8);
const H_ = () => data.hub || [], ofPh = p => H_().filter(t => phase(t) === p), age = t => okDay(t.day) ? Math.round((Date.parse(TODAY()) - Date.parse(t.day)) / 864e5) : 0;
const planOf = d => (data.plan || []).find(p => p.day === d), lastPlan = () => (data.plan || []).filter(p => p.day < TODAY()).sort(newest)[0];
const AIEN = [[/피클/g, "Pickle"], [/클로드/g, "Claude"], [/제미나이/g, "Gemini"], [/뮤즈/g, "Muse"], [/듀엣/g, "Duet"]];
const tidy = s => { s = String(s).replace(/_/g, " ").replace(/\s*[—–]\s*/g, ", ").replace(/\s*→\s*/g, " → ").replace(/\s+/g, " ").replace(/·/g, "\u2060·\u200b").trim(); for(const [a, b] of AIEN) s = s.replace(a, b); return s; }; // 시트 글을 읽기 편하게
const plainCut = (s, n) => { s = tidy(s); return s.length > n ? s.slice(0, n) + "…" : s; };
/* 근무: 앱에 적은 것이 먼저, 없으면 시트 */
function workOf(d){
  const w = works.get(d); if(w) return w.kind ? w : null; const b = planOf(d)?.body || "", m = b.match(/근무\s*\(([^)]*)\)/);
  if(/(^|[^가-힣])(휴무|연차)/.test(b)) return {kind:"휴무"}; if(!m) return null; const o = m[1].match(/(\d{1,2})\s*시/); return {kind:"근무", out:o ? `${+o[1] > 12 ? +o[1] - 12 : +o[1]}시 퇴근` : ""};
}
const setWork = (d, kind, out) => { const v = {day:d, kind, out:out || "", updated:Date.now()}; works.set(d, v); store("work/" + d, v, 100); render(); };
const monday = d => shift(d, -((new Date(d + "T12:00:00Z").getUTCDay() + 6) % 7));
/* 캘린더: 보기만 한다 */
function readCal(m, force){
  if(!mcp || (calGot.has(m) && !force)) return; calGot.add(m); const a = m + "-01", b = shift(a, 41), inp = {startTime:a + "T00:00:00", endTime:b + "T00:00:00", pageSize:250, orderBy:"startTime"};
  const got = res => { let p = res.structuredContent ?? res.payload; if(typeof p === "string") try{ p = JSON.parse(p); }catch{} if(p && !p.events && p.content && !Array.isArray(p.content)) p = p.content; if(!p || typeof p !== "object") return bad({code:"shape"}); calErr = ""; for(let d = a; d < b; d = shift(d, 1)) EV.set(d, []);
    for(const e of p.events || []){ const s = e.start?.date || (e.start?.dateTime ? dayKey(Date.parse(e.start.dateTime)) : ""); if(!okDay(s)) continue; const end = e.start?.date ? shift(e.end?.date || shift(s, 1), -1) : s, t = e.start?.dateTime ? kst(Date.parse(e.start.dateTime), {hour:"2-digit", minute:"2-digit", hour12:false}) : ""; for(let d = s, i = 0; d <= end && i < 45; d = shift(d, 1), i++) if(EV.has(d)) EV.get(d).push({t, n:String(e.summary || "제목 없음")}); }
    paint(); }, bad = e => { calErr = e?.code || "busy"; calGot.delete(m); paint(); };
  if(force) return mcp.callTool(GC, "list_events", inp, {cache:{refresh:true}}).then(r => { got(r); }, bad);
  mcp.watchTool(GC, "list_events", inp, ev => ev.type === "data" ? got(ev.result) : bad(ev.error), {cache:{staleTime:60000, gcTime:86400000}, refetchInterval:600000});
}
const calNote = () => { if(!calErr) return ""; const k = kind(calErr); return `<div class="note"><span>${k === "allow" ? "구글 캘린더를 읽어도 된다는 허용이 필요해요." : k === "off" ? "이 화면에서는 구글 캘린더를 읽을 수 없어요." : ["needs_reauth", "server_not_connected"].includes(calErr) ? "구글 연결이 쉬고 있어요. 다시 이어 주세요." : "구글 캘린더를 아직 읽지 못했어요."}</span>${k === "off" ? "" : `<button class="btn" type="button" data-go="cal">${k === "allow" ? "캘린더 읽기 허용하기" : "다시 읽기"}</button>`}</div>`; };
const evRows = d => (EV.get(d) || []).map(e => `<li><b>${esc(e.n)}</b>${e.t ? `<small>${e.t}</small>` : ""}</li>`).join("");
/* 공휴일: 구글의 대한민국 휴일 달력에서 쉬는 날만 */
const HOL = new Map(), holGot = new Set();
function readHol(y){
  if(!mcp || holGot.has(y)) return; holGot.add(y);
  mcp.watchTool(GC, "list_events", {calendarId:"ko.south_korea#holiday@group.v.calendar.google.com", startTime:y + "-01-01T00:00:00", endTime:(+y + 1) + "-01-01T00:00:00", pageSize:250}, ev => { if(ev.type !== "data") return holGot.delete(y); let p = ev.result.structuredContent ?? ev.result.payload; if(typeof p === "string") try{ p = JSON.parse(p); }catch{} if(p && !p.events && p.content && !Array.isArray(p.content)) p = p.content; for(const e of p?.events || []) if(okDay(e.start?.date) && /^공휴일/.test(String(e.description || "").trim())) for(let d = e.start.date, i = 0; d < (e.end?.date || shift(d, 1)) && i < 9; d = shift(d, 1), i++) HOL.set(d, String(e.summary).replace(/^쉬는 날 (.*)$/, "$1 대체 휴일")); paint(); }, {cache:{staleTime:864e5, gcTime:6048e5}});
}
/* 달력에 직접 적은 것 */
const cals = new Map(), KINDS = ["할 일", "콘텐츠", "일정"]; let calF = "전체", calOpen = false, addKind = "할 일", addBrand = "", delId = "";
const calOf = d => [...cals.values()].filter(c => c.day === d && !c.gone).sort((a, b) => a.done - b.done || a.created - b.created);
const putCal = c => { c.updated = Date.now(); cals.set(c.id, c); store("cal/" + c.id, {...c}, 100); };
const calText = c => (c.brand ? c.brand + " " : "") + c.text;
const myRows = (d, full) => calOf(d).map(c => `<li class="ck"><input type="checkbox" data-cal="${c.id}" ${c.done ? "checked" : ""} aria-label="끝냈어요"><b class="${c.done ? "off" : ""}">${esc(calText(c))}</b>${full ? (c.done ? "" : `<button class="mv" type="button" data-go="calmv" data-v="${c.id}">${d < TODAY() ? "오늘로" : "내일로"}</button>`) + `<button class="mv" type="button" data-go="caldel" data-v="${c.id}">${delId === c.id ? "정말요?" : "지우기"}</button>` : `<small>${c.kind}</small>`}${full ? calBar(c) : ""}</li>`).join("");
function addCal(){ const i = $("#ci"), t = i.value.trim(); if(!t && !(addKind === "콘텐츠" && addBrand)) return i.focus(); putCal({id:"c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), day:calD, text:t || "블로그", kind:addKind, brand:addKind === "콘텐츠" ? addBrand : "", done:false, created:Date.now()}); i.value = ""; i.blur(); $("#view")._h = ""; render(); $("#ci")?.focus(); }
/* 왼쪽에서 덮이는 메뉴 */
function drawer(){
  const at = /^m:/.test(loc()) ? "graph" : loc().replace(/^p:/, ""), me = ofPh("me").length, row = (go0, v, i, n, num = "") => `<button class="dr1 ${at === (go0 === "graph" ? "graph" : v) ? "on" : ""}" type="button" data-go="${go0}" data-v="${v}">${ic(i)}<b>${n}</b>${num ? `<small>${num}</small>` : ""}</button>`, g = (t, h) => `<h4>${t}</h4>${h}`;
  return `<div class="drw">${row("refresh", "", "re", "새로고침", readAt())}${row("graph", "", "graph", "그래프")}${g("매일 보기", row("pg", "today", "check", "오늘") + row("pg", "month", "day", "월 업무 달력") + row("pg", "week", "week", "이번 주 스케줄") + row("pg", "work", "clock", "근무 현황"))}${g("일 챙기기", row("pg", "stop", "pause", "멈춘 일", me || "") + row("pg", "ai", "team", "AI 파트") + row("pg", "auto", "link", "자동화") + row("pg", "insight", "chart", "인사이트"))}${g("공부하기", row("pg", "ref", "grid", "레퍼런스") + row("pg", "pickle", "book", "Pickle 자료실"))}${g("내 생각", row("pg", "wish", "star", "하고 싶은 것") + row("create", "", "plus", "새 노트") + row("quick", "", "find", "찾기") + row("pane", "files", "files", "모든 노트"))}${g("내 시트", xsAll().map(x => row("pg", "x-" + x.id, "files", esc(x.name))).join("") + row("pg", "sheets", "plus", "시트 추가"))}${g("설정", row("color", "", "color", "색 바꾸기") + row("bye", "", "x", "구글 로그아웃"))}</div>`;
}
/* 진행 막대: 하는 중이거나 계획한 것에만 */
const STEPS = {"할 일":["시작", "절반", "마무리"], "콘텐츠":["주제", "원고", "이미지", "올리기"]}, stepOf = c => c.step ?? (c.kind === "콘텐츠" && c.text ? 1 : 0);
const segs = (d, n) => `<span class="pr">${Array.from({length:n}, (_, i) => `<i class="${i < d ? "y" : ""}"></i>`).join("")}<em>${d}/${n}</em></span>`;
const taskBar = t => { const n = +t.all || 0, p = phase(t); if(!n || p === "done" || p === "idea") return ""; const s = road(t).find(x => x.mark === "n") || road(t).find(x => x.mark === "w"); return segs(+t.did || 0, n) + (+t.did >= n ? "<small>단계는 다 했고, 끝났다는 표시만 남았어요</small>" : s ? `<small>${/대표님/.test(s.who) ? "대표님이 할 일: " : +t.did ? "다음: " : "첫 단계: "}${esc(plainCut(s.text.replace(/^\d+단계\s*/, "").replace(/^\[[^\]]*\]\s*/, ""), 50))}</small>` : ""); };
const calBar = c => { const S = STEPS[c.kind]; if(!S || c.done) return ""; const d = stepOf(c); return `<div class="stp" role="group" aria-label="진행 단계">${S.map((n, i) => `<button type="button" data-go="cstep" data-v="${c.id}|${i}" class="${i < d ? "y" : ""}" aria-pressed="${i < d}"><i></i>${n}</button>`).join("")}</div>`; };
const STOP = /^(만들기|하기|제작|정리|확인|올리기|업데이트하기|완료하기|시스템|하루|이번|관리|일정)$/;
function evTask(name){ // 일정 이름과 이어진, 아직 안 끝난 작업 찾기
  const b = BRAND.find(x => x[1].test(name)), w = name.split(/[\s·,()]+/).filter(x => x.length > 1 && !STOP.test(x) && !(b && b[1].test(x))); if(!w.length) return null;
  const L = H_().filter(t => ["go", "me", "todo"].includes(phase(t)) && (!b || home(t)[1] === b[0])).map(t => [t, w.reduce((n, x, i) => n + (t.title.includes(x) ? 1 + i * .1 : 0), 0) + (b ? 1 : 0)]).filter(x => x[1] >= 2).sort((x, y) => y[1] - x[1] || (+y[0].did || 0) - (+x[0].did || 0)); return L[0]?.[0] || null;
}
const barRow = (t, sub) => { const n = N.get("task:" + (t.id || t.title)); return `<li><button type="button" data-go="open" data-v="${esc(n?.key || "")}"><b>${esc(plainCut(n?.title || t.title, 60))}</b>${sub ? `<small>${esc(sub)}</small>` : ""}${taskBar(t)}</button></li>`; };
/* 조각 */
const bx = (k, icon, name, sub, c = "") => `<button class="bx ${c}" type="button" data-go="pg" data-v="${k}">${ic(icon)}<b>${name}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</button>`;
const card = (t, sub, html, c = "") => `<section class="cd ${c}"><h3><span>${t}</span>${sub ? `<small>${esc(sub)}</small>` : ""}</h3>${html}</section>`, none = s => `<p class="non">${s}</p>`;
const tRow = (t, sub) => { const n = N.get("task:" + (t.id || t.title)); return `<li><button type="button" data-go="open" data-v="${esc(n?.key || "")}"><b>${esc(plainCut(n?.title || t.title, 60))}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</button></li>`; };
const txt = a => `<ul class="ls">${a.map(x => `<li><b>${esc(tidy(x))}</b></li>`).join("")}</ul>`;
const cut = (id, a, n) => { const all = st.more["pg-" + id]; return `<ul class="ls">${a.slice(0, all ? 999 : n).join("")}</ul>${a.length > n && !all ? `<button class="mo" type="button" data-go="pgall" data-v="${id}">${a.length - n}개 더 보기</button>` : ""}`; };
const lateSplit = s => split(s, SLASH).map(x => x.replace(/^['"]|['"]$/g, ""));
function wkBar(){ const m = monday(TODAY()); return `<div class="wkb">${[0, 1, 2, 3, 4, 5, 6].map(i => { const d = shift(m, i), w = workOf(d); return `<button type="button" data-go="wday" data-v="${d}" class="${w?.kind === "근무" ? "w" : ""} ${d === TODAY() ? "t" : ""}" ${(wkSel || TODAY()) === d ? 'aria-pressed="true"' : ""}><b>${dowOf(d)}</b>${w ? w.kind : d > TODAY() ? "" : "없음"}</button>`; }).join("")}</div>`; }
function dayBox(){ // 고른 날의 내용과 적는 곳
  const d = calD, p = planOf(d), w = workOf(d), e = evRows(d), m = myRows(d, true), n = N.get("day:" + d), h = HOL.get(d), T1 = H_().filter(x => x.day === d);
  return `<section class="cd dbox"><h3><span>${dayName(d, true)}</span>${h ? `<small>${esc(h)}</small>` : ""}${small() ? ib("cclose", "x", "닫기") : ""}</h3><div class="wi"><input id="ci" class="fld" type="text" autocomplete="off" placeholder="${{"할 일":"할 일을 적으세요", "콘텐츠":"글 주제를 적으세요", "일정":"일정을 적으세요"}[addKind]}" aria-label="이 날에 적기"><button class="btn" type="button" data-go="cadd">적기</button></div><div class="chs sm">${KINDS.map(k => `<button type="button" data-go="ckind" data-v="${k}" aria-pressed="${addKind === k}">${k}</button>`).join("")}</div>${addKind === "콘텐츠" ? `<div class="chs sm br0">${CFG.write.map(k => `<button type="button" data-go="cbr" data-v="${k}" aria-pressed="${addBrand === k}">${k}</button>`).join("")}</div>` : ""}${m ? `<h5>적어 둔 것</h5><ul class="ls">${m}</ul>` : ""}${e ? `<h5>일정</h5><ul class="ls">${(EV.get(d) || []).map(x => { const t = evTask(x.n), k = t && N.get("task:" + (t.id || t.title)); return `<li class="evl"><b>${esc(x.n)}</b>${x.t ? `<small>${x.t}</small>` : ""}${t ? `<button type="button" class="lkd" data-go="open" data-v="${esc(k?.key || "")}">${k && k.title !== x.n ? `<small>이어진 일: ${esc(plainCut(k.title, 40))}</small>` : ""}${taskBar(t)}</button>` : ""}</li>`; }).join("")}</ul>` : ""}${xsBox(d)}${d <= TODAY() ? `<h5>근무${w ? `: ${w.kind}${w.out ? ", " + esc(w.out) : ""}` : ""}</h5><div class="chs sm"><button type="button" data-go="cwork" data-v="근무" aria-pressed="${w?.kind === "근무"}">근무했어요</button><button type="button" data-go="cwork" data-v="휴무" aria-pressed="${w?.kind === "휴무"}">쉬었어요</button></div>` : ""}${p?.real ? `<h5>한 일</h5>${txt(split(p.real, COMMA))}` : ""}${p?.late ? `<h5>못 끝낸 일</h5>${txt(lateSplit(p.late))}` : ""}${T1.length ? `<h5>이날 맡긴 일 ${T1.length}개</h5>${cut("cal" + d, T1.sort((x, y) => (["go", "me", "todo", "idea", "done"].indexOf(phase(x))) - (["go", "me", "todo", "idea", "done"].indexOf(phase(y)))).map(t => barRow(t, {go:"하는 중", me:"내 확인", todo:"계획", idea:"아이디어", done:"끝남"}[phase(t)])), 5)}` : ""}${n ? `<button class="btn g" type="button" data-go="open" data-v="${n.key}">그날 노트 열기</button>` : ""}</section>`;
}
const PAGE = {
  today(){
    const p = planOf(TODAY()), l = lastPlan(), go = ofPh("go").sort(newest), e = evRows(TODAY()) + myRows(TODAY());
    return `<div class="pg"><h1>${dayName(TODAY(), true)}</h1>${calNote()}<div class="cds">${card("오늘 일정", "", e ? `<ul class="ls">${e}</ul>` : none("일정이 없어요."), "on")}${p ? card("오늘 할 일", "", txt(split(p.plan, COMMA))) : ""}${l ? card("못 끝내고 넘어온 일", dayName(l.day), txt(lateSplit(l.late))) : ""}${card("지금 하고 있는 일", go.length + "건", cut("go", go.map(t => barRow(t, `${EN[base(t.ai)] || t.ai}${t.brand ? ", " + t.brand : ""}`)), 6))}${l ? card("최근에 한 일", dayName(l.day), txt(split(l.real, COMMA))) : ""}</div><button class="btn wide" type="button" data-go="today">오늘 노트에 생각 적기</button></div>`;
  },
  month(){
    const t = TODAY(); calM ||= t.slice(0, 7); calD ||= t; readCal(calM); readHol(calM.slice(0, 4)); const a = calM + "-01", off = (new Date(a + "T12:00:00Z").getUTCDay() + 6) % 7, wide = !small(), F = calF, on = k => F === "전체" || F === k, days = []; let c = "";
    for(let i = 0; i < 42; i++){ const d = shift(a, i - off), o = d.slice(0, 7) !== calM; if(i >= 28 && i % 7 === 0 && o && d > a) break; if(o){ c += "<span></span>"; continue; } days.push(d);
      const h = HOL.get(d), w = workOf(d), p = planOf(d), did = p?.real ? split(p.real, COMMA) : [], T1 = H_().filter(x => x.day === d).length, chips = [];
      if(on("일정")) for(const e of EV.get(d) || []) chips.push(["ev", (e.t && wide ? e.t + " " : "") + e.n]);
      for(const m of calOf(d)) if(on(m.kind)) chips.push([m.done ? "dn" : m.kind === "일정" ? "ev" : m.kind === "콘텐츠" ? "ct" : "td", m.brand && !wide ? m.brand.replace(new RegExp(CFG.short), "") : calText(m)]);
      if(on("일정")) for(const x of xsDay(d)) chips.push(["td", x.t]); if(F === "한 일") for(const x of did) chips.push(["td", x]); if(F === "근무" && w) chips.push(["ev", w.kind], ...(w.out ? [["td", w.out]] : []));
      const max = wide ? 4 : 3, foot = F === "전체" ? (did.length ? `한 일 ${did.length}` : T1 ? `${wide ? "맡긴 일" : "맡김"} ${T1}` : "") : "";
      c += `<button type="button" data-go="cday" data-v="${d}" class="${d === t ? "t" : ""} ${h || i % 7 === 6 ? "sun" : ""}" aria-pressed="${d === calD && (wide || calOpen)}" aria-label="${dayName(d, true)}"><b>${dnum(d)}${w?.kind === "근무" && on("근무") ? `<i>${wide ? "근무" : "근"}</i>` : ""}</b>${h && F === "전체" ? `<small class="ho">${esc(h)}</small>` : ""}${chips.slice(0, max).map(([k, x]) => `<small class="${k}">${esc(x)}</small>`).join("")}${chips.length > max ? `<small class="fo">+${chips.length - max}</small>` : ""}${foot ? `<small class="fo last">${foot}</small>` : ""}</button>`; }
    const wn = days.filter(d => workOf(d)?.kind === "근무").length, en = days.reduce((n, d) => n + (EV.get(d)?.length || 0) + calOf(d).filter(x => x.kind === "일정").length, 0), left = days.reduce((n, d) => n + calOf(d).filter(x => !x.done && x.kind !== "일정").length, 0);
    return `<div class="pg cal"><div class="mh"><h1>${calM.slice(0, 4) === t.slice(0, 4) ? "" : calM.slice(0, 4) + "년 "}${+calM.slice(5)}월</h1><button class="tdb" type="button" data-go="ctoday">오늘</button>${ib("cmon", "back", "이전 달", 'data-v="-1"')}${ib("cmon", "fwd", "다음 달", 'data-v="1"')}</div>${calNote()}<div class="flt" role="group" aria-label="골라 보기">${["전체", ...KINDS, "근무", "한 일"].map(k => `<button type="button" data-go="cflt" data-v="${k}" aria-pressed="${F === k}">${k}</button>`).join("")}</div><div class="cw"><div><div class="cg">${[..."월화수목금토일"].map(x => `<u>${x}</u>`).join("")}${c}</div><p class="csum">근무 ${wn}일, 일정 ${en}개${left ? `, 남은 할 일 ${left}개` : ""}</p></div>${wide || calOpen ? dayBox() : ""}</div></div>`;
  },
  work(){
    const d = wkSel || TODAY(), w = workOf(d), O = ["15:00", "16:00", "17:00", "18:00", "19:00", "20:00", "21:00"], lab = x => +x.slice(0, 2) - 12 + "시 퇴근", ds = [...Array(30)].map((_, i) => shift(TODAY(), -i)), had = ds.map(x => [x, workOf(x)]).filter(x => x[1]);
    return `<div class="pg"><h1>근무 현황</h1>${card("이번 주", "날짜를 눌러 고쳐요", wkBar())}${card(dayName(d, true), w ? w.kind + (w.out ? ", " + w.out : "") : "기록이 없어요", `<div class="chs"><button type="button" data-go="wset" data-v="근무" aria-pressed="${w?.kind === "근무"}">근무했어요</button><button type="button" data-go="wset" data-v="휴무" aria-pressed="${w?.kind === "휴무"}">쉬었어요</button>${works.get(d)?.kind ? '<button type="button" data-go="wset" data-v="">지우기</button>' : ""}</div>${w?.kind === "근무" ? `<h5>퇴근 시간</h5><div class="chs">${O.map(x => `<button type="button" data-go="wout" data-v="${lab(x)}" aria-pressed="${w.out === lab(x)}">${+x.slice(0, 2) - 12}시</button>`).join("")}</div>` : ""}`)}${card("지난 30일", `근무 ${had.filter(x => x[1].kind === "근무").length}일`, had.length ? `<ul class="ls">${had.map(([x, v]) => `<li><b>${dayName(x)}</b><small>${v.kind}${v.out ? ", " + esc(v.out) : ""}</small></li>`).join("")}</ul>` : none("아직 기록이 없어요."))}<p class="non">여기에 적은 근무는 이 앱에만 남고 시트는 바뀌지 않아요.</p></div>`;
  },
  ai(){
    const names = [...new Set([...Object.keys(EN), ...H_().map(t => base(t.ai))].filter(Boolean))];
    return `<div class="pg"><h1>AI 파트</h1><div class="cds">${names.map(n => { const T1 = H_().filter(t => base(t.ai) === n), go = T1.filter(t => phase(t) === "go").sort(newest), me = T1.filter(t => phase(t) === "me").length, r = (data.report || []).filter(x => base(x.ai) === n && !x.stat.includes("미작업")).sort(newest)[0]; if(!T1.length && !r) return ""; return `<section class="cd"><h3><button type="button" data-go="open" data-v="${esc("ai:" + n)}">${esc(EN[n] || n)}</button><small>하는 중 ${go.length}, 내 확인 ${me}</small></h3>${go.length ? `<ul class="ls">${go.slice(0, 3).map(t => tRow(t, t.brand)).join("")}</ul>` : none("지금 하는 일이 없어요.")}${r ? `<h5>${dayName(r.day)}에 한 일</h5><p class="tx">${esc(plainCut(lines(r.did)[0] || "", 90))}</p>` : ""}</section>`; }).join("")}</div></div>`;
  },
  week(){
    return `<div class="pg"><h1>이번 주 스케줄</h1><p class="non">오늘부터 7일이에요. 구글 캘린더에서 읽어요.</p>${calNote()}<div class="wl0">${[0, 1, 2, 3, 4, 5, 6].map(i => { const d = shift(TODAY(), i), e = evRows(d) + myRows(d); return `<section class="${i ? "" : "on"}"><h3><b>${dnum(d)}</b>${dowOf(d)}</h3>${e ? `<ul class="ls">${e}</ul>` : none("비어 있어요")}</section>`; }).join("")}</div></div>`;
  },
  insight(){
    const C = [["시작 전", "todo"], ["하는 중", "go"], ["내 확인", "me"], ["끝난 일", "done"]].map(([n, p]) => [n, ofPh(p).length, p]), mx = Math.max(1, ...C.map(c => c[1])), old = ofPh("me").sort((a, b) => a.day.localeCompare(b.day)), hr = Array(24).fill(0), P = (data.plan || []).filter(p => /\d:\d/.test(p.focus));
    for(const p of P){ const s = new Set(); for(const m of p.focus.matchAll(/(\d{1,2}):\d{2}\s*~\s*(\d{1,2}):(\d{2})/g)){ let a = +m[1] % 24, b = +m[2] % 24; for(let i = 0; i < 24; i++){ if(a !== b || i === 0 || +m[3] > 0) s.add(a); if(a === b) break; a = (a + 1) % 24; if(a === b && +m[3] === 0) break; } } s.forEach(h => hr[h]++); }
    const top = hr.map((n, h) => [n, h]).filter(x => x[0] && x[0] === Math.max(...hr)).map(x => x[1] + "시"), br = count(ofPh("me"), t => clean(t.brand)).slice(0, 5);
    return `<div class="pg"><h1>인사이트</h1><div class="cds">${card("일이 어디에 있나", `모두 ${H_().length}건`, `<p class="big0">${C[2][1] >= C[1][1] ? "하는 중인 일보다 대표님 확인을 기다리는 일이 더 많아요." : `대표님 확인을 기다리는 일이 ${C[2][1]}건이에요.`}</p>${C.map(c => `<div class="br"><span>${c[0]}</span><i class="${c[2]}" style="width:${c[1] / mx * 62}%"></i><b>${c[1]}</b></div>`).join("")}`)}${P.length ? card("집중한 시간", `${P.length}일 기록`, `<p class="big0">${top.slice(0, 4).join(", ")}에 가장 자주 집중했어요.</p><div class="hr">${hr.map((n, h) => `<i style="height:${6 + n / Math.max(...hr) * 74}px" class="${n === Math.max(...hr) ? "x" : ""}" title="${h}시 ${n}일"></i>`).join("")}</div><div class="hx"><span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div>`) : ""}${old.length ? card("가장 오래 기다린 확인", "", `<ul class="ls">${old.slice(0, 5).map(t => tRow(t, `${age(t)}일째`)).join("")}</ul>`) : ""}${br.length ? card("확인이 많이 쌓인 곳", "", `<ul class="ls">${br.map(([b, n]) => `<li><b>${esc(b)}</b><small>${n}건</small></li>`).join("")}</ul>`) : ""}</div></div>`;
  },
  stop(){
    const l = lastPlan(), me = ofPh("me").sort((a, b) => a.day.localeCompare(b.day)), old = ofPh("todo").sort((a, b) => a.day.localeCompare(b.day));
    return `<div class="pg"><h1>멈춘 일</h1><div class="cds">${l ? card("최근에 못 끝낸 일", dayName(l.day), txt(lateSplit(l.late)), "on") : ""}${card("대표님 확인을 기다려요", me.length + "건", cut("me", me.map(t => tRow(t, plainCut(t.etc || t.brand, 58))), 8))}${card("아직 시작 못 한 일", old.length + "건", cut("todo", old.map(t => tRow(t, `${age(t)}일 전에 적음`)), 6))}</div></div>`;
  },
  ref(){
    const T1 = H_().filter(t => clean(t.unit) === "레퍼런스").sort(newest), r = (data.report || []).filter(x => base(x.ai) === "뮤즈" && !x.stat.includes("미작업")).sort(newest).slice(0, 4);
    return `<div class="pg"><h1>레퍼런스</h1><div class="cds">${card("모아 둔 레퍼런스", T1.length + "개", cut("ref", T1.map(t => tRow(t, STAT[phase(t)])), 10))}${r.map(x => card("Muse가 한 일", dayName(x.day), `<ul class="ls">${lines(x.did).flatMap(y => /http/.test(y) ? [y] : split(tidy(y), COMMA)).map(y => `<li><p>${rich(y)}</p></li>`).join("")}</ul>${x.link ? `<p class="tx lk">${rich(x.link)}</p>` : ""}`)).join("")}</div></div>`;
  },
  pickle(){
    const r = (data.report || []).filter(x => base(x.ai) === "피클" && !x.stat.includes("미작업")).sort(newest);
    return `<div class="pg"><h1>Pickle 자료실</h1><p class="non">Pickle이 조사하고 정리한 것이 날짜별로 쌓여요.</p><div class="cds">${r.slice(0, 14).map(x => card(dayName(x.day), "", `<ul class="ls">${lines(x.did).flatMap(y => /http/.test(y) ? [y] : split(tidy(y), COMMA)).map(y => `<li><p>${rich(y)}</p></li>`).join("")}</ul>${x.link ? `<p class="tx lk">${rich(x.link)}</p>` : ""}`)).join("") || none("아직 없어요.")}</div></div>`;
  },
  wish(){
    const W = [...mine.values()].filter(m => !m.trashed && (m.folder || "").startsWith("하고 싶은 것")).sort((a, b) => b.created - a.created), on = W.filter(m => m.folder === "하고 싶은 것"), ok = W.filter(m => m.folder !== "하고 싶은 것"), row = m => `<li class="ck"><input type="checkbox" data-wish="${m.id}" ${m.folder === "하고 싶은 것" ? "" : "checked"} aria-label="해 봤어요"><button type="button" data-go="open" data-v="my:${m.id}"><b>${esc(m.title)}</b></button></li>`, id = ofPh("idea");
    return `<div class="pg"><h1>하고 싶은 것</h1><div class="wi"><input id="wi" class="fld" type="text" autocomplete="off" placeholder="떠오른 것을 적어 두세요" aria-label="하고 싶은 것"><button class="btn" type="button" data-go="wadd">담기</button></div><div class="cds">${card("담아 둔 것", on.length + "개", on.length ? `<ul class="ls">${on.map(row).join("")}</ul>` : none("아직 없어요. 위에 하나 적어 보세요."), on.length ? "" : "")}${ok.length ? card("해 본 것", ok.length + "개", `<ul class="ls">${ok.map(row).join("")}</ul>`) : ""}${id.length ? card("시트에 적어 둔 아이디어", id.length + "개", cut("idea", id.map(t => tRow(t, t.brand)), 10)) : ""}</div></div>`;
  }
};
const pgKey = l => l.startsWith("p:") && PAGE[l.slice(2)] ? l.slice(2) : "";
function addWish(){ const i = $("#wi"), t = i.value.trim(); if(!t) return i.focus(); const n = {id:"n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title:freeTitle(t.slice(0, 80)), body:t.length > 80 ? t : "", folder:"하고 싶은 것", created:Date.now()}; putNote(n, 100); build(); i.value = ""; i.blur(); $("#view")._h = ""; render(); $("#wi")?.focus(); }

/* ───────── 내 현황: 어제 한 일과 오늘 할 것을 글로만 ───────── */
const dayIn = s => { const m = String(s).match(/(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?!\d|\/)/); return m && +m[1] <= 12 && +m[2] <= 31 ? `${+m[1] < +TODAY().slice(5, 7) - 6 ? +TODAY().slice(0, 4) + 1 : TODAY().slice(0, 4)}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : ""; };
function short(s, n = 46){ // 시트의 긴 글을 한 줄로
  s = tidy(String(s).replace(/\s*[(（]([^()（）]*)[)）]/g, (_, x) => /\d ?(회|건|명|개|편)/.test(x) && x.length <= 14 ? ` (${x})` : "")).replace(/\s+([,.])/g, "$1").trim();
  if(s.replace(/[\u2060\u200b]/g, "").length <= n) return s; const cutAt = s.slice(0, n + 6).lastIndexOf(" "); return s.slice(0, cutAt > n / 2 ? cutAt : n).replace(/[\s,·\u2060\u200b]+$/, "") + "…";
}
const todo = s => String(s).replace(/^\s*\d{1,2}\/\d{1,2}\s+/, "").replace(/\s*→.*$/, "").replace(/\s*\([^()]*\)/g, "").trim().replace(/\s*(선택|결정)?\s*미정$/, " 정하기").replace(/\s*미결정$/, " 정하기").replace(/\s*여부\s*(미답변|미확인|미정)?$/, " 확인").replace(/\s*미(답변|확인|조치)$/, " 확인").replace(/\s*미(기록|입력|기재)$/, " 적기");
const wordsOf = s => [...new Set(String(s).replace(/[^\p{L}\d]+/gu, " ").split(" ").filter(x => x.length > 1 && !STOP.test(x) && !/^(여부|적기|정하기|오늘|내일)$/.test(x)))];
const alike = (a, b) => { const A = wordsOf(a), B = wordsOf(b), n = A.filter(x => B.some(y => y === x || (x.length > 2 && y.length > 2 && (y.startsWith(x) || x.startsWith(y))))).length; return n >= 2 || (n && n / Math.min(A.length, B.length) >= .5); };
function briefData(){
  const t = TODAY(), y = lastPlan(), tm = shift(t, 1), now = [], next = [], add = (a, x) => { if(x.t && ![...now, ...next].some(o => alike(o.t, x.t))) a.push(x); };
  const mineOn = calOf(t), seen = s => mineOn.some(c => c.text === s);
  for(const e of EV.get(t) || []) if(!seen(e.n)) add(now, {t:e.n, sub:e.t || "일정"});
  for(const x of planOf(t) ? split(planOf(t).plan, COMMA) : []) add(now, {t:todo(x)});
  for(const e of EV.get(tm) || []) add(next, {t:e.n, sub:e.t || "일정"}); for(const c of calOf(tm)) if(!c.done) add(next, {t:c.text});
  const late = y ? lateSplit(y.late) : [], put1 = x => { const to = x.includes("→") ? dayIn(x.split("→").pop()) : dayIn(x.slice(0, 7)); if(!to || to <= t) add(now, {t:todo(x)}); else if(to === tm) add(next, {t:todo(x)}); };
  for(const x of late) put1(x);
  if(y) for(const r of (data.report || []).filter(r => r.day === y.day)) for(const x of split(r.next, SLASH)) if(/^\d{1,2}\/\d{1,2}\s/.test(x)) put1(x);
  const real = y ? split(y.real, COMMA) : [], news = real.filter(x => !/변동 없음|잔여 0건/.test(x));
  return {y, did:news.length ? news : real, late:late.filter(x => !(x.includes("→") && dayIn(x.split("→").pop()) > t)), now:now.filter(x => !seen(x.t)), mineOn, next, me:ofPh("me").sort((a, b) => age(b) - age(a))};
}
function brief(){
  readCal(TODAY().slice(0, 7)); if(shift(TODAY(), 1).slice(0, 7) !== TODAY().slice(0, 7)) readCal(shift(TODAY(), 1).slice(0, 7));
  const B = briefData(), t = TODAY(), li = (s, sub = "") => `<li><span>${esc(s)}${sub ? ` <small>${esc(sub)}</small>` : ""}</span></li>`, ck = (c, s, sub, on) => `<li><label><input type="checkbox" ${c} ${on ? "checked" : ""}><span class="${on ? "off" : ""}">${esc(s)}${sub ? ` <small>${esc(sub)}</small>` : ""}</span></label></li>`;
  const some = (id, a, n) => { const all = st.more["pg-" + id]; return `<ul>${a.slice(0, all ? 99 : n).join("")}</ul>${a.length > n && !all ? `<button class="mo" type="button" data-go="pgall" data-v="${id}">${a.length - n}개 더 보기</button>` : ""}`; }, all = id => st.more["pg-" + id];
  const own = d => B.mineOn.filter(c => !!c.done === d).map(c => ck(`data-cal="${c.id}"`, calText(c), "", c.done)), now = [...own(false), ...B.now.map(x => ck(`data-todo="${esc(x.t)}"`, short(x.t, 60), x.sub)), ...own(true)];
  if(!data.plan && !data.hub) return `<div class="bf"><p class="bn">시트를 읽고 있어요.</p></div>`;
  return `<div class="bf">${B.y ? `<h2>${B.y.day === shift(t, -1) ? "어제" : "지난 기록"} <small>${dayName(B.y.day, true)}</small></h2><h3>한 일</h3>${B.did.length ? some("bd", B.did.map(x => li(all("bd") ? tidy(x) : short(x))), 5) : '<p class="bn">적힌 일이 없어요.</p>'}${B.late.length ? `<h3>못 끝낸 일</h3>${some("bl", B.late.map(x => li(short(todo(x)))), 5)}` : ""}` : ""}
<h2>오늘 할 것 <small>${dayName(t, true)}</small></h2>${now.length ? `<ul class="bc">${now.join("")}</ul>` : '<p class="bn">오늘 정해 둔 일이 없어요.</p>'}
${B.next.length ? `<h2>내일 <small>${dayName(shift(t, 1), true)}</small></h2><ul>${B.next.map(x => li(short(x.t, 60), x.sub)).join("")}</ul>` : ""}
${B.me.length ? `<h2>내 확인을 기다리는 일 <small>${B.me.length}건</small></h2><ul>${B.me.slice(0, 3).map(x => { const n = N.get("task:" + (x.id || x.title)); return `<li><button type="button" data-go="open" data-v="${esc(n?.key || "")}">${esc(plainCut(n?.title || x.title, 46))}${age(x) ? ` <small>${age(x)}일째</small>` : ""}</button></li>`; }).join("")}</ul><button class="mo" type="button" data-go="pg" data-v="stop">모두 보기</button>` : ""}</div>`;
}
const doTodo = s => { const o = calOf(TODAY()).find(c => c.text === s); putCal(o ? {...o, done:true, step:3} : {id:"c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), day:TODAY(), text:s, kind:"할 일", brand:"", done:true, step:3, created:Date.now()}); };
/* ───────── 마인드맵: 가운데 이름에서 일곱 갈래 ───────── */
const ME = "Agent", CAT = [["오늘", "day"], ["일", "check"], ["브랜드", "star"], ["AI", "team"], ["공부", "book"], ["나", "home"], ["자동화", "re"]];
const BRAND = CFG.brand.map(([n, r]) => [n, new RegExp(r)]);
const AUTO = new RegExp(CFG.auto);
const BLOG = CFG.blog.map(([n, r]) => [n, new RegExp(r)]);
const isAuto = t => AUTO.test(t.title), progress = t => `${+t.did || 0}/${+t.all || 0}`;
const RX = CFG.rx.map(r => new RegExp(r));
function home(t){ // 작업 하나가 사는 자리 (사업부 칸이 어긋난 것도 여기서 바로잡는다)
  const s = t.brand + " " + t.title, u = clean(t.unit);
  if(RX[0].test(t.brand)) return ["AI", "AI 전달사항"];
  if(RX[1].test(t.brand)) return ["나", CFG.kid];
  if(RX[2].test(t.brand)) return ["공부", "배울 것"];
  if(u === "레퍼런스") return ["공부", "레퍼런스"];
  if(u === "개인·생활" && !RX[3].test(t.brand)) return ["나", RX[4].test(s) ? "건강" : RX[5].test(s) ? "회사" : "집과 생활"];
  if(isAuto(t) && u === "시스템·운영") return ["자동화", ""];
  for(const [n, re] of BRAND) if(re.test(t.brand) || (u !== "시스템·운영" && re.test(s))) return u === "시스템·운영" && n === CFG.own ? ["AI", "도구와 스킬"] : ["브랜드", n];
  return u === "시스템·운영" ? ["AI", "도구와 스킬"] : ["브랜드", "여러 브랜드 공통"];
}
const autoPart = t => phase(t) === "done" ? "끝낸 것" : RX[6].test(t.title) ? "돌아가는 것" : +t.did > 0 ? "하다 만 것" : "시작 못 한 것";
function tree7(){ // 카테고리 → 갈래 → 작업 또는 페이지
  const H = H_(), S = Object.fromEntries(CAT.map(c => [c[0], []])), add = (c, name, x) => S[c].push({name, ...x}), pick = f => ({items:H.filter(f)});
  add("오늘", "오늘 할 일", {go:"p:today"}); add("오늘", "이번 주 스케줄", {go:"p:week"}); add("오늘", "월 업무 달력", {go:"p:month"}); add("오늘", "근무 현황", {go:"p:work"});
  for(const [n, p] of [["지금 하는 일", "go"], ["멈춘 일", "me"], ["시작 전", "todo"], ["한 일", "done"]]) add("일", n, pick(t => phase(t) === p)); add("일", "인사이트", {go:"p:insight"}); for(const x of xsAll()) add("일", x.name, {go:"p:x-" + x.id});
  const by = new Map(); for(const t of H){ const [c, s] = home(t), k = c + "/" + s; if(!by.has(k)) by.set(k, []); by.get(k).push(t); }
  for(const n of [...BRAND.map(b => b[0]), "여러 브랜드 공통"].sort((a, b) => (by.get("브랜드/" + b)?.length || 0) - (by.get("브랜드/" + a)?.length || 0))) if(by.get("브랜드/" + n)) add("브랜드", n, {items:by.get("브랜드/" + n)});
  for(const n of [...new Set(H.map(t => base(t.ai)).filter(Boolean))].sort((a, b) => H.filter(t => base(t.ai) === b).length - H.filter(t => base(t.ai) === a).length)) add("AI", EN[n] || n, pick(t => base(t.ai) === n));
  add("AI", "AI 전달사항", {notes:[...N.values()].filter(n => n.type === "notice"), items:by.get("AI/AI 전달사항") || []}); if(by.get("AI/도구와 스킬")) add("AI", "도구와 스킬", {items:by.get("AI/도구와 스킬")});
  add("공부", "Pickle 자료실", {go:"p:pickle"}); add("공부", "레퍼런스", {items:by.get("공부/레퍼런스") || []}); add("공부", "배울 것", {items:by.get("공부/배울 것") || []});
  add("나", "하고 싶은 것", {go:"p:wish"}); add("나", "내 노트", {notes:[...N.values()].filter(n => n.mine)}); for(const n of [CFG.kid, "건강", "회사", "집과 생활"]) if(by.get("나/" + n)) add("나", n, {items:by.get("나/" + n)});
  const A = H.filter(isAuto); for(const n of ["돌아가는 것", "하다 만 것", "시작 못 한 것", "끝낸 것"]) add("자동화", n, {items:A.filter(t => autoPart(t) === n)}); add("자동화", "진행 상황", {go:"p:auto"});
  return S;
}
const numOf = x => (x.items?.length || 0) + (x.notes?.length || 0);
/* 옵시디언처럼 움직이는 점: 가운데 이름 → 카테고리 → 갈래 → 작업 하나하나 */
const MPOS = new Map(WEB.pos()); WEB.map = MPOS;
const SPOT = {tall:{브랜드:[0,-1], 오늘:[-.9,-.47], 일:[1,-.45], 자동화:[-1,.14], 나:[1,.3], 공부:[-.85,.78], AI:[.45,.95]}, wide:{브랜드:[1,-.25], 오늘:[.12,-1], 일:[-.52,-.95], 나:[-1,-.12], 공부:[-.72,.88], AI:[.08,1], 자동화:[.72,.95]}}; // 세로·가로 화면에서 카테고리가 머무는 자리
function mindData(box){
  const S = tree7(), V = [], E = [], X = [], at = new Map(), nb = new Map(), kids = new Map(), show = t => st.g.mdone !== false || phase(t) !== "done";
  const put1 = (k, t, type, r, x, y, o = {}) => { const p = MPOS.get(k) || {x, y}; at.set(k, V.length); V.push({k, t, type, r, x:o.pin ? 0 : p.x, y:o.pin ? 0 : p.y, vx:0, vy:0, deg:0, ...o}); nb.set(k, new Set()); }, link = (a, b, len) => { (len ? E : X).push([at.get(a), at.get(b), len]); nb.get(a).add(b); nb.get(b).add(a); if(len){ V[at.get(a)].deg++; V[at.get(b)].deg++; } }, kid = (a, b) => { if(!kids.has(a)) kids.set(a, new Set()); kids.get(a).add(b); };
  const tall = box.height > box.width, rx = tall ? 175 : 430, ry = tall ? 580 : 270; put1("root", ME, "root", 25, 0, 0, {pin:true, big:true, w:1e5}); const late = [];
  CAT.forEach(([c], i) => { const [ux, uy] = SPOT[tall ? "tall" : "wide"][c], ax = ux * rx, ay = uy * ry, a = Math.atan2(ay, ax), ck = "c:" + c, ln = 66 + S[c].length * 4; put1(ck, c, "cat", 15, ax, ay, {big:true, w:5000, ax, ay}); link("root", ck, Math.hypot(ax, ay));
    S[c].forEach((s, j) => { const n = numOf(s), b = a + (j - (S[c].length - 1) / 2) * (S[c].length > 6 ? .52 : .6), sk = "s:" + c + "/" + s.name; put1(sk, s.name, "sub", 5.5 + Math.sqrt(n) * .8, ax + Math.cos(b) * 90, ay + Math.sin(b) * 90, {w:100 + n, go:s.go || "m:" + c + "/" + s.name, n}); link(ck, sk, ln); kid(ck, sk);
      const view = c === "일" || (c === "AI" && !["AI 전달사항", "도구와 스킬"].includes(s.name)) || (c === "자동화"); // 일·AI·자동화는 같은 작업을 다른 눈으로 본 것: 눌렀을 때만 선이 보인다
      (s.items || []).filter(show).forEach((t, q) => { const k = "task:" + (t.id || t.title); if(view){ late.push([sk, k, t, b, q, ax, ay, c === "자동화" ? 0 : 1]); return; } if(at.has(k)) return; const e = b + q * 2.4; put1(k, N.get(k)?.title || t.title, "m_" + phase(t), 3.6, ax + Math.cos(b) * 130 + Math.cos(e) * 30, ay + Math.sin(b) * 130 + Math.sin(e) * 30); link(sk, k, 34); kid(sk, k); kid(ck, k); });
      (s.notes || []).forEach((n0, q) => { if(at.has(n0.key)) return; const e = b + q * 2.4; put1(n0.key, n0.title, "note", 3.6, ax + Math.cos(b) * 130 + Math.cos(e) * 30, ay + Math.sin(b) * 130 + Math.sin(e) * 30); link(sk, n0.key, 34); kid(sk, n0.key); kid(ck, n0.key); }); }); });
  for(const [sk, k, t, b, q, ax, ay] of late.sort((x, y) => x[7] - y[7])){ if(!at.has(k)){ const e = b + q * 2.4; put1(k, N.get(k)?.title || t.title, "m_" + phase(t), 3.6, ax + Math.cos(b) * 130 + Math.cos(e) * 30, ay + Math.sin(b) * 130 + Math.sin(e) * 30); link(sk, k, 34); kid(sk, k); } else if(!nb.get(sk).has(k)) link(sk, k); }
  return {V, E, X, nb, at, kids};
}
function mindOpen(k){ if(k === "root") return G.clear(); if(k.startsWith("c:")) return G.focus(k), mindPick(k); if(k.startsWith("s:")){ const [c, ...s] = k.slice(2).split("/"), x = tree7()[c]?.find(y => y.name === s.join("/")); return go(x?.go || "m:" + c + "/" + s.join("/")); } go("n:" + k); }
function mindPick(k){ const p = $("#gp"); if(!p) return; if(!k || k === "root"){ p.innerHTML = ""; return; } const c = k.startsWith("c:"), s = k.startsWith("s:"), nm = c ? k.slice(2) : s ? k.slice(2).split("/").slice(1).join("/") : N.get(k)?.title || "", T7 = tree7(), sub = c ? T7[nm].map(x => x.name).join(", ") : s ? (x => x?.go ? "페이지 열기" : `${numOf(x || {})}개`)(T7[k.slice(2).split("/")[0]].find(y => y.name === nm)) : (N.get(k)?.tags || []).slice(0, 1).join("") || ""; p.innerHTML = `<div id="gpick"><b>${esc(plainCut(nm, 60))}<small>${esc(plainCut(sub, 60))}</small></b><button class="btn" type="button" data-go="mnode" data-v="${esc(k)}">${c ? "가까이" : "열기"}</button></div>`; }
function mindList(c, s){ // 갈래 하나의 목록
  const x = tree7()[c]?.find(k => k.name === s); if(!x) return `<div class="pg">${none("이 갈래를 찾을 수 없어요.")}</div>`;
  const O = ["me", "go", "todo", "idea", "done"], NM = {me:"대표님 확인", go:"하는 중", todo:"시작 전", idea:"아이디어", done:"끝난 일"}, it = x.items || [], g = O.map(p => [p, it.filter(t => phase(t) === p).sort(newest)]).filter(y => y[1].length);
  return `<div class="pg"><h1>${esc(s)}</h1><div class="cds">${x.notes?.length ? card("노트", x.notes.length + "개", `<ul class="ls">${x.notes.map(n => `<li><button type="button" data-go="open" data-v="${esc(n.key)}"><b>${esc(n.title)}</b></button></li>`).join("")}</ul>`) : ""}${g.map(([p, a]) => card(NM[p], a.length + "개", cut("m" + c + s + p, a.map(t => tRow(t, [c === "브랜드" ? EN[base(t.ai)] || t.ai : t.brand, +t.all ? progress(t) : ""].filter(Boolean).join(", "))), 8))).join("") || (x.notes?.length ? "" : none("아직 비어 있어요."))}</div></div>`;
}
/* 자동화 진행 상황 */
const nextStep = t => road(t).find(s => s.mark === "n") || road(t).find(s => s.mark === "w");
PG.auto = "자동화"; PAGE.auto = () => {
  const A = H_().filter(isAuto), blog = BLOG.map(([n, re]) => [n, A.filter(t => re.test(t.title)).sort((a, b) => (phase(a) === "done") - (phase(b) === "done"))[0]]), inBlog = t => BLOG.some(b => b[1].test(t.title)), of = p => A.filter(t => autoPart(t) === p && !inBlog(t));
  const row = t => { const n = N.get("task:" + (t.id || t.title)), s = nextStep(t), a = +t.all || 0, d = +t.did || 0, mine0 = s && /대표님/.test(s.who); return `<li><button type="button" data-go="open" data-v="${esc(n?.key || "")}"><b>${esc(plainCut(n?.title || t.title, 60))}</b>${a ? `<span class="pr">${Array.from({length:a}, (_, i) => `<i class="${i < d ? "y" : ""}"></i>`).join("")}<em>${d}/${a}</em></span>` : ""}${s && phase(t) !== "done" ? `<small class="${mine0 ? "mi" : ""}">${mine0 ? "대표님이 할 일: " : "다음: "}${esc(plainCut(s.text.replace(/^\d+단계\s*/, "").replace(/^\[[^\]]*\]\s*/, ""), 60))}</small>` : ""}</button></li>`; };
  const last = Object.keys(EN).map(k => [EN[k], (data.report || []).filter(r => base(r.ai) === k).sort(newest)[0]?.day]), y = shift(TODAY(), -1), box = (t, a, c) => a.length ? card(t, a.length + "개", `<ul class="ls">${a.map(row).join("")}</ul>`, c) : "";
  return `<div class="pg"><h1>자동화</h1><div class="cds">${card("블로그 자동화", "하나로 합쳐 봤어요", `<ol class="st">${blog.map(([n, t]) => `<li class="${t && +t.did ? "y" : ""}"><b>${n}</b><small>${t ? progress(t) : "없음"}</small></li>`).join("")}</ol><ul class="ls">${blog.filter(b => b[1]).map(b => row(b[1])).join("")}</ul>`)}${box("하다 만 것", of("하다 만 것"))}${box("돌아가는 것", of("돌아가는 것"))}${data.report ? card("AI 하루 보고", "매일 새벽", `<ul class="ls">${last.map(([n, d]) => `<li><b>${n}</b><small class="${d >= y ? "" : "mi"}">${d ? (d >= y ? "잘 들어와요" : `${dayName(d)}부터 멈췄어요`) : "보고가 없어요"}</small></li>`).join("")}</ul>`) : ""}${box("시작 못 한 것", of("시작 못 한 것"))}${box("끝낸 것", of("끝낸 것"))}</div><p class="non">시트에 적힌 단계를 그대로 보여 줘요. AI가 시트를 고치면 여기도 바뀌어요.</p></div>`;
};
/* ───────── 화면 상태 (이 기기에만 기억) ───────── */
const st = {dots:false, tone:"", dark:false, left:true, right:true, pane:"files", rpane:"links", open:["내 노트"], tabs:[{h:["graph"], i:0}], cur:0, edit:false, depth:1, gset:false, more:{}, g:{mdone:true, mine:true, task:true, done:false, brand:true, unit:true, ai:false, day:false, notice:false, tag:false, ghost:true, orphan:true, q:"", pull:.4, rep:.45, dist:.35, label:.6}};
try{ const o = JSON.parse(localStorage.getItem("mind-ui") || "{}"); Object.assign(st, o, {g:{...st.g, ...o.g, q:""}}); if(!Array.isArray(st.tabs) || !st.tabs.length) st.tabs = [{h:["graph"], i:0}]; }catch{}
if(st.v === 2) Object.assign(st, {v:3, dots:false}); else if(st.v !== 3) Object.assign(st, {v:3, tone:"jade", dark:true, toneDone:true, tabs:[{h:["graph"], i:0}], cur:0}); // 대표님이 정한 색: 초록 검정
st.dots = st.gset = false; const SIZE = [[1, "보통"], [.92, "조금 작게"], [.84, "작게"], [.76, "더 작게"], [.68, "아주 작게"], [.6, "가장 작게"]]; if(!SIZE.some(x => x[0] === st.mx)) st.mx = .6; delete st.tx; // 글자 크기는 마인드맵에만 쓴다
const keepUi = () => { try{ localStorage.setItem("mind-ui", JSON.stringify(st)); }catch{} };
const small = () => innerWidth < 900; st.left = false; st.pane = "menu"; if(small()) st.right = false;
const tab = () => st.tabs[st.cur] || (st.cur = 0, st.tabs[0]), loc = () => { const l = tab().h[tab().i]; return l === "new" || l === "p:menu" ? "graph" : l; }, cur = () => loc().startsWith("n:") ? N.get(loc().slice(2)) : null;
let q = "", G = null, LG = null, saving = 0, saveErr = false, loadedOnce = false;
const DUO = [["yellow","먹색 노랑","#101820","#FEE715"],["orange","주황 흰색","#F95700","#ffffff"],["jade","초록 먹색","#1A7A4C","#101820"],["blue","파랑 흰색","#2340FF","#ffffff"],["sky","남색 하늘","#0F1B3D","#8FD3FF"],["moss","베이지 숲","#F4EDE1","#0F4A38"]], isDuo = () => DUO.some(x => x[0] === st.tone);
const TONE = [["white","흰색","#ffffff,#dfe5ec 55%,#5b6b7c"],["obsidian","옵시디언","#1a1820,#3a2670 50%,#8a5cf0"],["claude","클로드","#fdf3ea,#efb899 50%,#c4633d"],["sea","바다","#d5f2ee,#2a9aa5 50%,#1f62b8"],["forest","숲","#e6f1cf,#6fa54c 50%,#14593a"],["night","밤바다","#12151e,#1d3d86 50%,#5f90f5"],["aurora","오로라","#111716,#0f5a52 50%,#3dbfa6"],["gold","금빛","#161411,#5a4413 50%,#c99f45"],["ember","노을","#171312,#6b2814 50%,#ee7447"],["silver","은빛","#15161a,#424d5e 50%,#a9b5c6"]], NIGHT = ["yellow","jade","sky","obsidian","night","aurora","gold","ember","silver"];
let toneOpen = !st.toneDone; // 닫기 전까지는 열 때마다 보인다
if(!st.tone) st.dark = false;
const tonePick = () => { let e = $("#tone"); if(!toneOpen) return e?.remove(); if(!e){ e = document.createElement("section"); e.id = "tone"; e.setAttribute("aria-label", "색 고르기"); document.body.append(e); } const top = $("#tone .all")?.scrollTop || 0, sw = (k, n, g) => `<button type="button" data-go="tone" data-v="${k}" aria-pressed="${(st.tone || "white") === k}"><i style="background:linear-gradient(${g})"></i>${n}</button>`; put(e, `<header><span>색 고르기</span>${ib("color", "x", "닫기")}</header><div class="all"><h5>두 가지 색</h5><div class="duo">${DUO.map(([k, n, x, y]) => sw(k, n, `90deg,${x} 50%,${y} 50%`)).join("")}</div><h5>그라데이션</h5><div>${TONE.map(([k, n, g]) => sw(k, n, "125deg," + g)).join("")}</div></div><button class="btn" type="button" data-go="toneOk">이 색으로 정하기</button>`); $("#tone .all").scrollTop = top; };
const I = {home:'<path d="M5 11l7-6 7 6v8h-5v-5h-4v5H5z"/>', check:'<circle cx="12" cy="12" r="7.500"/><path d="m8.500 12.300 2.400 2.400 4.600-5"/>', menu:'<rect x="5" y="5" width="5.500" height="5.500" rx="1.500"/><rect x="13.500" y="5" width="5.500" height="5.500" rx="1.500"/><rect x="5" y="13.500" width="5.500" height="5.500" rx="1.500"/><rect x="13.500" y="13.500" width="5.500" height="5.500" rx="1.500"/>', clock:'<circle cx="12" cy="12" r="7.500"/><path d="M12 8v4l3 2"/>', team:'<circle cx="12" cy="6.500" r="2.500"/><circle cx="6" cy="17" r="2.500"/><circle cx="18" cy="17" r="2.500"/><path d="M12 9v3M12 12l-4.500 3M12 12l4.500 3"/>', chart:'<path d="M5 19V9M10 19V5M15 19v-7M20 19H4"/>', pause:'<circle cx="12" cy="12" r="7.500"/><path d="M10 9.500v5M14 9.500v5"/>', week:'<path d="M5 7h14M5 12h14M5 17h9"/>', grid:'<rect x="4.500" y="4.500" width="6.500" height="9" rx="1.500"/><rect x="13" y="4.500" width="6.500" height="5" rx="1.500"/><rect x="13" y="12" width="6.500" height="7.500" rx="1.500"/><rect x="4.500" y="16" width="6.500" height="3.500" rx="1.500"/>', color:'<path d="M12 4.500c3 3.500 5.500 6 5.500 9a5.500 5.500 0 0 1-11 0c0-3 2.500-5.500 5.500-9z"/><path d="M12 16.500a3 3 0 0 0 3-3"/>', link:'<path d="M10 14a4 4 0 0 0 6 .3l2.500-2.500a4 4 0 0 0-5.700-5.700L11.500 7.400M14 10a4 4 0 0 0-6-.3l-2.500 2.500a4 4 0 0 0 5.700 5.700l1.300-1.300"/>', toc:'<path d="M5 7h14M8.500 12H19M12 17h7"/>', side:'<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M9.5 5v14"/>', sideR:'<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M14.5 5v14"/>', files:'<path d="M4 7a2 2 0 0 1 2-2h3.5l2 2.5H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>', find:'<circle cx="11" cy="11" r="6"/><path d="m19.5 19.5-4-4"/>', graph:'<circle cx="7" cy="7" r="2.4"/><circle cx="17.5" cy="9.5" r="2.4"/><circle cx="9.5" cy="17.5" r="2.4"/><path d="m9.3 7.6 5.8 1.3M7.6 9.4l1.3 5.7M15.8 11.2l-4.5 4.6"/>', star:'<path d="m12 4.5 2.3 4.8 5.2.7-3.8 3.6.9 5.2-4.6-2.5-4.6 2.5.9-5.2L4.500 10l5.200-.7z"/>', tag:'<path d="M9.500 4.500 8 19.500M16 4.500l-1.500 15M4.500 9h15.500M4 15h15.500"/>', plus:'<path d="M12 5v14M5 12h14"/>', day:'<rect x="4.500" y="5.500" width="15" height="14" rx="2.500"/><path d="M8.500 3.500v4M15.500 3.500v4M4.500 10.500h15"/>', cmd:'<path d="m6 8 4 4-4 4M12.500 16.500H18"/>', moon:'<path d="M19 14.500A7.500 7.500 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500z"/>', back:'<path d="M19 12H5M11 6l-6 6 6 6"/>', fwd:'<path d="M5 12h14M13 6l6 6-6 6"/>', pen:'<path d="m5 19 1-4L16 5l3 3L9 18z"/>', book:'<path d="M12 7c-2-1.500-4.500-2-8-2v13c3.500 0 6 .5 8 2 2-1.500 4.500-2 8-2V5c-3.500 0-6 .5-8 2zM12 7v13"/>', dots:'<path d="M12 6v.01M12 12v.01M12 18v.01" stroke-width="2.600"/>', x:'<path d="M7 7l10 10M17 7 7 17"/>', chev:'<path d="m9 6 6 6-6 6"/>', re:'<path d="M19 11.500a7 7 0 1 0-2 5.500M19 6v5.500h-5.500"/>', set:'<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>'};
const ic = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`, ib = (go, icon, label, extra = "") => `<button class="ib" type="button" data-go="${go}" title="${label}" aria-label="${label}" ${extra}>${ic(icon)}</button>`;
const toast = s => { const t = $("#toast"); t.textContent = s; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2600); };
const nameOf = l => l === "graph" ? (st.dots ? "내 현황" : "AI Map") : l.startsWith("m:") ? l.slice(2).split("/").pop() : l.startsWith("p:") ? PG[l.slice(2)] || "그래프" : N.get(l.slice(2))?.title || (loadedOnce ? "없는 노트" : "여는 중");

/* ───────── 저장: 노트 하나에 문서 하나, 한 번에 하나씩 ───────── */
const hashId = s => { let h = 5381; for(const c of s) h = (h * 33 ^ c.codePointAt(0)) >>> 0; return "m" + h.toString(36) + s.length; }, jobs = new Map();
const draft = (p, v) => { try{ v ? localStorage.setItem("mind-d-" + p, JSON.stringify(v)) : localStorage.removeItem("mind-d-" + p); }catch{} };
function store(path, val, wait = 700){ // 쓴 글은 먼저 이 기기에 두고, 이어서 저장소에 올린다
  const j = jobs.get(path) || {}; j.val = val; draft(path, val); clearTimeout(j.t); jobs.set(path, j); j.t = setTimeout(() => flush(path), wait); stat();
}
async function flush(path){
  const j = jobs.get(path); if(!j || j.busy || !db) return; clearTimeout(j.t); const v = j.val; j.busy = true; stat();
  try{ await db.doc(path).set(v); saveErr = false; j.busy = false; if(j.val === v){ jobs.delete(path); draft(path); } else flush(path); }
  catch{ j.busy = false; saveErr = true; j.t = setTimeout(() => flush(path), 8000); }
  stat();
}
const flushAll = () => { for(const p of jobs.keys()) flush(p); };
const putNote = (n, wait) => { n.updated = Date.now(); mine.set(n.id, n); store("notes/" + n.id, {id:n.id, title:n.title, body:n.body, folder:n.folder || "", created:n.created, updated:n.updated, trashed:!!n.trashed}, wait); };
const putMemo = (key, body, wait) => { const v = {key, body, updated:Date.now()}; memos.set(key, v); store("memos/" + hashId(key), v, wait); };
const putStars = () => store("state/stars", {keys:stars}, 200);
function recover(){ // 저장 전에 닫힌 글 되살리기
  try{ for(let i = 0; i < localStorage.length; i++){ const k = localStorage.key(i); if(!k?.startsWith("mind-d-")) continue; const p = k.slice(7), v = JSON.parse(localStorage.getItem(k)), m = p.startsWith("notes/"), old = m ? mine.get(v.id) : p.startsWith("memos/") ? memos.get(v.key) : null; if(p === "state/stars" || jobs.has(p)) continue; if(p.startsWith("cal/")){ if((cals.get(v.id)?.updated || 0) < v.updated){ cals.set(v.id, v); store(p, v, 100); } else draft(p); continue; } if(p.startsWith("work/")){ if((works.get(v.day)?.updated || 0) < v.updated){ works.set(v.day, v); store(p, v, 100); } else draft(p); continue; } if(!old || (old.updated || 0) < v.updated){ m ? mine.set(v.id, v) : memos.set(v.key, v); store(p, v, 100); } else draft(p); } }catch{}
}
const freeTitle = t => { t = clean(t) || "제목 없음"; let b = t, i = 2; while(T.has(low(t))) t = `${b} ${i++}`; return t; };
function create(title = "", body = "", folder = "", where = ""){
  const n = {id:"n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title:freeTitle(title), body, folder, created:Date.now()}; putNote(n, 100); build(); st.edit = true; go("n:my:" + n.id, where); if(!title) setTimeout(() => { const e = $("textarea.ttl"); e?.focus(); e?.select(); }, 40); else setTimeout(() => $(".ed")?.focus(), 40); return n;
}
function rename(n, to){ // 이름을 바꾸면 그 노트를 부르던 링크도 같이 바뀐다
  const m = mine.get(n.id), old = n.title; to = clean(to); if(!to || to === old) return false; T.delete(low(old)); to = freeTitle(to); m.title = to; putNote(m, 100);
  const re = new RegExp("\\[\\[\\s*" + old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*(?=[\\]|#])", "gi"); let c = 0;
  for(const x of mine.values()) if(re.test(x.body)){ re.lastIndex = 0; x.body = x.body.replace(re, "[[" + to); putNote(x, 100); c++; } for(const x of memos.values()) if((re.lastIndex = 0, re.test(x.body))){ re.lastIndex = 0; putMemo(x.key, x.body.replace(re, "[[" + to), 100); c++; }
  build(); if(c) toast(`이 노트를 부르던 ${c}곳도 바꿨어요`); return true;
}

/* ───────── 이동 ───────── */
function go(l, how = ""){ // how: tab 이면 새 탭
  commit(); closePop(); if(how === "tab"){ st.tabs.splice(st.cur + 1, 0, {h:[l], i:0}); st.cur++; } else if(loc() !== l){ const t = tab(); t.h = t.h.slice(0, t.i + 1).concat(l).slice(-40); t.i = t.h.length - 1; }
  st.left = false; if(small()) st.right = false; render(true);
}
const step = d => { const t = tab(), i = t.i + d; if(t.h[i] === undefined) return; commit(); t.i = i; render(true); };
function openLink(t, how){ const [a, h] = t.split("#"), k = find(a); if(k){ go("n:" + k, how); if(h) setTimeout(() => [...document.querySelectorAll("#view [data-h]")].find(e => low(e.textContent) === low(h))?.scrollIntoView(), 60); } else create(a, "", "", how); }
function commit(){ const e = $("textarea.ttl"), n = cur(); if(e && n?.mine && e.value !== n.title) rename(n, e.value); flushAll(); }

/* ───────── 그리기 ───────── */
const fileRow = n => `<button class="file ${loc() === "n:" + n.key ? "on" : ""} ${n.done ? "done" : ""}" type="button" data-go="open" data-v="${esc(n.key)}" title="${esc(n.title)}"><span>${esc(n.title)}</span>${n.type === "me" ? '<i class="me" title="대표님 확인"></i>' : ""}</button>`;
function tree(){
  const root = {sub:new Map(), files:[]}; for(const f of ["내 노트", "브랜드", "사업", "작업", "AI", "날짜", "전달"]) root.sub.set(f, {sub:new Map(), files:[]});
  for(const n of N.values()){ let d = root; for(const f of n.folder){ if(!d.sub.has(f)) d.sub.set(f, {sub:new Map(), files:[]}); d = d.sub.get(f); } d.files.push(n); }
  const num = d => d.files.length + [...d.sub.values()].reduce((a, x) => a + num(x), 0), ord = {me:0, go:1, todo:2, idea:3, done:4};
  const dir = (d, path) => [...d.sub].map(([f, x]) => { const p = path ? path + "/" + f : f, o = st.open.includes(p); return `<div class="fold ${o ? "open" : ""}"><button type="button" data-go="fold" data-v="${esc(p)}" aria-expanded="${o}">${ic("chev")}<span>${esc(f)}</span><i class="num">${num(x)}</i></button>${o ? `<div class="in">${dir(x, p)}${x.files.sort((a, b) => a.type === "day" ? b.title.localeCompare(a.title) : a.type === "mine" ? (b.at || 0) - (a.at || 0) : (ord[a.ph] ?? 0) - (ord[b.ph] ?? 0) || a.title.localeCompare(b.title, "ko")).map(fileRow).join("") || (p === "내 노트" ? '<p class="tip">아직 직접 쓴 노트가 없어요. 새 노트를 눌러 보세요.</p>' : "")}</div>` : ""}</div>`; }).join("");
  const gone = [...mine.values()].filter(m => m.trashed); return dir(root, "") + (gone.length ? `<div class="fold ${st.open.includes("_trash") ? "open" : ""}"><button type="button" data-go="fold" data-v="_trash">${ic("chev")}<span>휴지통</span><i>${gone.length}</i></button>${st.open.includes("_trash") ? `<div class="in">${gone.map(m => `<button class="file" type="button" data-go="restore" data-v="${m.id}"><span>${esc(m.title)}</span><i style="font-style:normal;color:var(--main)">되돌리기</i></button>`).join("")}</div>` : ""}</div>` : "");
}
const markup = (s, w) => { let t = esc(s); for(const x of w) if(x) t = t.replace(new RegExp(esc(x).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), m => `\u0005${m}\u0006`); return t.replace(/\u0005/g, "<mark>").replace(/\u0006/g, "</mark>"); };
const plain = s => s.replace(/!?\[\[([^\[\]|]+)\|([^\[\]]+)\]\]/g, "$2").replace(/!?\[\[([^\[\]]+)\]\]/g, "$1").replace(/^\s*[-*+]\s+(\[[ xX]\]\s*)?/, "").replace(/\*\*|==|^#+\s*/g, "");
function search(q){
  const W = low(q).split(/\s+/).filter(Boolean), tags = W.filter(w => /^(tag:|#)./.test(w)).map(w => w.replace(/^tag:#?|^#/, "")), path = W.filter(w => w.startsWith("path:")).map(w => w.slice(5)), w = W.filter(x => !/^(tag:|path:|#)/.test(x)), R = [];
  for(const n of N.values()){ if(tags.some(t => !n.tags.some(x => low(x) === t || low(x).startsWith(t + "/"))) || path.some(p => !low(n.folder.join("/")).includes(p))) continue; const text = n.props.map(p => p[1]).join(" ") + "\n" + n.body + "\n" + n.memo, all = low(n.title + "\n" + text); if(!w.every(x => all.includes(x))) continue; const l = w.length ? text.split("\n").find(l => w.some(x => low(l).includes(x))) : text.split("\n").find(l => l.trim() && !/^#/.test(l)); R.push([n, w.reduce((a, x) => a + (low(n.title).includes(x) ? 5 : 0), 0) + (n.mine ? 3 : 0) - (n.done ? 1 : 0), plain(l || "").trim().slice(0, 110)]); }
  return {R:R.sort((a, b) => b[1] - a[1]), w};
}
function leftPane(){
  const M = st.pane === "menu"; put($("#ltop"), M ? `<b>무엇을 도와드릴까요?</b>${ib("left", "x", "메뉴 닫기")}` : ib("pane", "back", "메뉴로", 'data-v="menu"') + ["files|파일", "find|검색", "star|별표", "tag|태그"].map(x => { const [k, n] = x.split("|"); return ib("pane", k, n, `data-v="${k}" aria-pressed="${st.pane === k}"`); }).join("") + '<span style="flex:1"></span>' + ib("left", "x", "메뉴 닫기"));
  if(M) return put($("#lbody"), drawer());
  const b = $("#lbody"); if(st.pane === "find"){ if(!$("#sq")){ b._h = ""; b.innerHTML = '<input id="sq" class="fld" type="search" placeholder="전체에서 찾기" aria-label="전체에서 찾기" autocomplete="off"><div id="sr"></div>'; $("#sq").value = q; } return results(); }
  put(b, st.pane === "files" ? tree() : st.pane === "star" ? stars.map(k => N.get(k)).filter(Boolean).map(fileRow).join("") || '<p class="tip">자주 보는 노트에 별표를 달아 두면 여기에 모여요. 노트 오른쪽 위 점 세 개를 눌러 보세요.</p>' : [...TAGS].sort((a, b) => b[1].length - a[1].length).map(([t, k]) => `<button class="tagb" type="button" data-go="tag" data-v="${esc(t)}"><span>#${esc(t)}</span><i class="num">${k.length}</i></button>`).join(""));
}
function results(){ const {R, w} = search(q); put($("#sr"), q.trim() ? `<p class="tip num">${R.length}개를 찾았어요</p>` + R.slice(0, 60).map(([n, , s]) => `<button class="hit" type="button" data-go="open" data-v="${esc(n.key)}"><b>${markup(n.title, w)}</b>${s ? `<small>${markup(s, w)}</small>` : ""}</button>`).join("") : '<p class="tip">낱말을 여러 개 적으면 모두 들어간 노트만 나와요.<br>#진행중 처럼 태그로 찾을 수 있고, path:브랜드 처럼 폴더 안에서만 찾을 수도 있어요.</p>'); }
function backs(n){ const o = {me:0, go:1, todo:2, idea:3, done:5}; return [...(BACK.get(n.key) || [])].map(([k, v]) => [N.get(k), v]).filter(x => x[0]).sort((a, b) => (a[0].mine ? -1 : o[a[0].ph] ?? 4) - (b[0].mine ? -1 : o[b[0].ph] ?? 4)); }
const linkRow = (n, v) => `<button class="hit" type="button" data-go="open" data-v="${esc(n.key)}" data-hov="${esc(n.key)}"><b>${esc(n.title)}</b><small>${esc([n.tags[0] && "#" + n.tags[0], v?.ctx?.length ? plain(v.ctx[0]).slice(0, 90) : v?.why].filter(Boolean).join(" · "))}</small></button>`;
const sect = (id, name, num, html) => { const o = st.more[id] !== false; return `<div class="sect"><button type="button" data-go="sect" data-v="${id}" aria-expanded="${o}"><span>${name}</span><i class="num">${num}</i></button>${o ? html : ""}</div>`; };
const cap = (id, a, n = 25) => { const all = st.more["all-" + id]; return a.slice(0, all ? 999 : n).join("") + (a.length > n && !all ? `<button class="tip" type="button" data-go="all" data-v="${id}">${a.length - n}개 더 보기</button>` : ""); };
function linkPanel(n){
  const B = backs(n), O = [...(OUT.get(n.key) || [])]; let un = "", U = [];
  if(st.more.un){ const w = low(n.title); if(w.length > 1) for(const x of N.values()){ if(x === n || BACK.get(n.key)?.has(x.key)) continue; const l = (x.body + "\n" + x.memo).split("\n").find(l => low(l).includes(w)); if(l) U.push([x, l]); } un = cap("un", U.map(([x, l]) => `<div style="display:flex;align-items:center">${linkRow(x, {ctx:[l]})}${x.mine || low(x.memo).includes(w) ? `<button class="btn g" type="button" data-go="tie" data-v="${esc(x.key)}">연결</button>` : ""}</div>`)) || '<p class="tip">없어요.</p>'; }
  return sect("back", "이 노트를 부른 노트", B.length, cap("back", B.map(x => linkRow(...x))) || '<p class="tip">아직 없어요. 다른 노트에서 이 이름을 [[ ]]로 감싸면 여기에 나와요.</p>') + `<div class="sect"><button type="button" data-go="un" aria-expanded="${!!st.more.un}"><span>연결 안 된 언급</span><i class="num">${st.more.un ? U.length : "찾기"}</i></button>${un}</div>` + sect("out", "이 노트가 부른 노트", O.length, O.map(([k, v]) => N.get(k) ? linkRow(N.get(k), {why:v.why}) : `<button class="hit" type="button" data-go="link" data-v="${esc(v.t)}"><b class="wl no">${esc(v.t)}</b><small>누르면 새로 만들어요</small></button>`).join("") || '<p class="tip">아직 없어요.</p>');
}
function rightPane(){
  const n = cur(); put($("#rtop"), `<b>${{links:"연결", toc:"목차", local:"둘레 그래프"}[st.rpane]}</b>` + ib("rpane", "link", "연결", `data-v="links" aria-pressed="${st.rpane === "links"}"`) + ib("rpane", "toc", "목차", `data-v="toc" aria-pressed="${st.rpane === "toc"}"`) + ib("rpane", "graph", "둘레 그래프", `data-v="local" aria-pressed="${st.rpane === "local"}"`) + (small() ? ib("right", "x", "닫기") : ""));
  const b = $("#rbody"); if(st.rpane !== "local" || !n || !st.right){ LG?.stop(); LG = null; }
  if(!n) return put(b, '<p class="tip">노트를 열면 여기에 연결된 노트가 나와요.</p>');
  if(st.rpane === "links") return put(b, linkPanel(n));
  if(st.rpane === "toc"){ const H = (n.body + "\n" + (n.mine ? "" : n.memo)).split("\n").map(l => l.match(/^(#{1,6})\s+(.*)$/)).filter(Boolean); return put(b, H.map((m, i) => `<button class="file" type="button" data-go="head" data-v="${i}" style="padding-left:${m[1].length * 13 - 5}px"><span>${esc(plain(m[2]))}</span></button>`).join("") || '<p class="tip">제목이 없는 노트예요. 줄 앞에 # 을 붙이면 제목이 돼요.</p>'); }
  if(!st.right) return; const id = n.key + st.depth; if(LG && b._id === id && $("#lg")) return LG.reload(); LG?.stop(); b._h = ""; b._id = id; b.innerHTML = `<div class="lg"><canvas id="lg" role="img" aria-label="이 노트 둘레의 연결"></canvas></div><label class="tip" style="display:flex;gap:10px;align-items:center"><span>몇 다리까지</span><input id="dep" type="range" min="1" max="3" step="1" value="${st.depth}" style="flex:1;accent-color:var(--main)"><b>${st.depth}</b></label>`; LG = graph($("#lg"), {center:n.key, depth:st.depth, open:(k, e) => openNode(k, e)});
}
const openNode = (k, e) => { const how = e && (e.ctrlKey || e.metaKey) ? "tab" : ""; if(k.startsWith("tag:")) return act.tag(k.slice(4)); if(k.startsWith("ghost:")) return create(GHOST.get(k)?.title || "", "", "", how); go("n:" + k, how); };
const TOOLS = '<div class="tools"><button type="button" data-ins="[[">[[ 연결 ]]</button><button type="button" data-ins="#"># 태그</button><button type="button" data-pre="- [ ] ">할 일</button><button type="button" data-pre="- ">목록</button><button type="button" data-pre="## ">제목</button><button type="button" data-wrap="**">굵게</button><button type="button" data-wrap="==">형광</button></div>';
const grow = e => { e.style.height = "auto"; e.style.height = e.scrollHeight + 2 + "px"; };
let shown = "";
const gtog = () => `<div id="gtog"><button type="button" data-go="gdot" data-v="" aria-pressed="${!st.dots}">마인드맵</button><button type="button" data-go="gdot" data-v="1" aria-pressed="${!!st.dots}">내 현황</button></div>`;
function view(fresh){
  const l = /^m:[^/]+$/.test(loc()) ? "graph" : loc(), n = cur(), v = $("#view"), id = l + (st.edit ? "e" : "r"); if(l !== "graph"){ G?.stop(); G = null; }
  const h = Object.keys(info).find(k => info[k].err), e = h && HELP[kind(info[h].err)], warn = e ? `<div class="note"><span>${esc(e[0])}${info[h].at ? " 지금은 마지막으로 읽은 내용이에요." : ""}</span>${e[1] ? `<button class="btn" type="button" data-go="ask" data-v="${h}">${esc(e[1])}</button>` : ""}</div>` : "";
  if(l.startsWith("m:")){ const [c, ...s] = l.slice(2).split("/"); shown = id; put(v, warn + mindList(c, s.join("/"))); if(fresh) v.scrollTop = 0; return; }
  if(l === "graph" && st.dots){ G?.stop(); G = null; shown = "brief"; put(v, `<div class="bw">${warn}${brief()}</div>${gtog()}`); if(fresh) v.scrollTop = 0; return; }
  if(l === "graph"){ if(G && $("#gc")) return G.reload(); v._h = ""; v.innerHTML = `<div id="gwrap"><canvas id="gc" role="img" aria-label="노트끼리의 연결 그래프"></canvas><div id="gui"></div><div id="gp"></div>${gtog()}</div>`; gui(); G = graph($("#gc"), {data:mindData, pos:MPOS, open:mindOpen, pick:mindPick}); shown = id; return; }
  const pk = pgKey(l); if(pk || l.startsWith("p:")){ if(!fresh && document.activeElement?.closest?.("#view .pg input[type=text]") && shown === id && document.activeElement.value) return; shown = id; put(v, warn + (PAGE[pk] || PAGE.today)()); if(fresh) v.scrollTop = 0; return; }
  if(!n){ shown = id; return put(v, `${warn}<div class="empty"><h2>${loadedOnce ? "노트를 찾을 수 없어요" : "노트를 불러오고 있어요"}</h2>${loadedOnce ? '<button class="btn" type="button" data-go="quick">다른 노트 찾기</button>' : ""}</div>`); }
  const ed = document.activeElement?.closest?.("#view textarea"); if(!fresh && ed && shown === id) return; // 쓰는 중에는 건드리지 않는다
  const top = v.scrollTop, same = shown === id, links = small() ? `<div class="links2">${linkPanel(n)}</div>` : "";
  const props = n.props.length || (n.tags.length && !n.mine) ? `<dl class="props" style="margin-top:0">${n.props.map(([k, x]) => `<div><dt>${esc(k)}</dt><dd>${inline(x)}</dd></div>`).join("")}${!n.mine && n.tags.length ? `<div><dt>태그</dt><dd>${n.tags.map(t => inline("#" + t)).join(" ")}</dd></div>` : ""}</dl>` : "";
  let html; if(n.mine) html = st.edit ? `<textarea class="ttl" rows="1" aria-label="노트 이름">${esc(n.title)}</textarea>${TOOLS}<textarea class="ed" data-to="body" aria-label="노트 내용" placeholder="여기에 적으세요. [[ 를 치면 다른 노트와 연결돼요.">${esc(n.body)}</textarea>` : `<div class="ttl">${esc(n.title)}</div><div class="md">${md(n.body, "body") || '<p style="color:var(--mute)">비어 있는 노트예요. 위의 연필을 누르고 적어 보세요.</p>'}</div>`;
  else html = `<div class="ttl">${esc(n.title)}</div>${props}<div class="md">${md(n.body)}</div><div class="memo"><h4><span>내 생각</span></h4>${st.edit ? `${TOOLS}<textarea class="ed" data-to="memo" aria-label="내 생각" placeholder="이 노트에 덧붙일 생각을 적으세요. 시트는 바뀌지 않아요." ${ready.memos || !db ? "" : "disabled"}>${esc(n.memo)}</textarea>` : n.memo ? `<div class="md">${md(n.memo, "memo")}</div>` : '<button class="btn g" type="button" data-go="mode">생각 적기</button>'}</div>`;
  v._h = ""; v.innerHTML = `${warn}<article class="doc">${html}${links}</article>`; shown = id; v.scrollTop = same ? top : 0; v.querySelectorAll("textarea").forEach(grow);
}
const SHOW = [["mine","내 노트"],["brand","브랜드"],["unit","사업"],["task","작업"],["done","끝난 작업"],["ai","AI"],["day","날짜"],["notice","전달"],["tag","태그"],["ghost","아직 없는 노트"],["orphan","혼자 있는 노트"]], PULL = [["label","이름 보이기"],["pull","가운데로 모으기"],["rep","서로 밀어내기"],["dist","선 길이"]];
function gui(){ const o = $("#gui"); if(!o) return; o.innerHTML = st.gset ? `<div id="gset"><div style="display:flex;align-items:center;margin:0 -8px 4px 0"><b style="flex:1">마인드맵 설정</b>${ib("gset", "x", "닫기")}</div><h4>글자 크기</h4><div class="msz" role="group" aria-label="글자 크기">${SIZE.map(([k, n]) => `<button type="button" data-go="tset" data-v="${k}" aria-pressed="${st.mx === k}">${n}</button>`).join("")}</div><h4>보일 것</h4><label><i style="background:var(--g-day)"></i><span>끝난 일</span><input type="checkbox" data-g="mdone" ${st.g.mdone ? "checked" : ""}></label><h4>모양</h4>${PULL.map(([k, n]) => `<label><span>${n}</span><input type="range" min="0" max="1" step=".05" data-g="${k}" value="${st.g[k]}"></label>`).join("")}<button class="btn g" type="button" data-go="fit" style="margin-top:12px;width:100%;justify-content:center">한 화면에 맞추기</button></div>` : ""; }
function chrome(){
  const n = cur(), t = tab(); document.documentElement.dataset.tone = st.tone || "white"; document.documentElement.toggleAttribute("data-duo", isDuo()); tonePick(); document.documentElement.dataset.themeX = st.dark ? "dark" : ""; $("#left").hidden = !st.left; $("#tabs").hidden = st.tabs.length < 2; $("#right").hidden = !st.right || !n; document.body.classList.toggle("dr", st.left || (small() && st.right && n));
  put($("#tabs"), st.tabs.map((x, i) => `<div class="tab ${i === st.cur ? "on" : ""}" role="tab" aria-selected="${i === st.cur}"><button type="button" data-go="tab" data-v="${i}">${esc(nameOf(x.h[x.i]))}</button><button class="x" type="button" data-go="untab" data-v="${i}" aria-label="탭 닫기">${ic("x")}</button></div>`).join("") + ib("newtab", "plus", "새 탭"));
  put($("#bar"), `<span class="bs">${ib("drawer", "side", "메뉴 열기", `aria-expanded="${st.left}"`)}${loc() === "graph" ? "" : ib("back", "back", "뒤로", t.i ? "" : "disabled")}</span><span id="crumb">${n && small() ? `<b>${esc(n.folder.at(-1) || "내 노트")}</b>` : `${n ? n.folder.map(esc).join(" › ") + " › " : ""}<b>${esc(nameOf(loc()))}</b>`}</span><span class="bs e">${n ? ib("mode", st.edit ? "book" : "pen", st.edit ? "읽기로 보기 (Ctrl+E)" : "고치기 (Ctrl+E)") + ib("menu", "dots", "더 보기") + ib("right", "sideR", "연결 보기") : loc() === "graph" && !st.dots ? ib("gset", "set", "마인드맵 설정") : ib("refresh", "re", "새로고침")}</span>`);
}
function stat(){ const n = cur(), s = !db ? "저장소에 닿지 않아 이 기기에만 있어요" : saveErr ? "저장하지 못해 다시 해 보고 있어요" : jobs.size ? "저장하는 중" : "저장됨"; put($("#stat"), `${n ? `<span>연결 ${backs(n).length}</span><span>${(n.body + n.memo).replace(/\s/g, "").length}자</span>` : `<span>노트 ${N.size}개</span>`}<span>${s}</span>`); if(saveErr && small() && !stat.w){ stat.w = 1; toast("저장하지 못했어요. 다시 해 보고 있어요."); } if(!saveErr) stat.w = 0; }
function render(fresh){ chrome(); leftPane(); view(fresh); rightPane(); stat(); keepUi(); }
let later = 0; const paint = () => { clearTimeout(later); later = setTimeout(() => { build(); if(data.hub && ready.notes) loadedOnce = true; render(); }, 60); };
const status = paint;

/* ───────── 빠르게 열기와 명령 ───────── */
const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ", cho = s => [...s].map(c => { const k = c.charCodeAt(0) - 44032; return k >= 0 && k < 11172 ? CHO[Math.floor(k / 588)] : c.toLowerCase(); }).join("");
function rank(q, t){ const a = low(q), b = low(t); if(!a) return 1; const i = b.indexOf(a); if(i >= 0) return 100 - i - b.length / 50; if(/^[ㄱ-ㅎ\s]+$/.test(a)){ const j = cho(b).replace(/\s/g, "").indexOf(a.replace(/\s/g, "")); return j >= 0 ? 60 - j : 0; } const w = a.split(/\s+/); if(w.length > 1 && w.every(x => b.includes(x))) return 50; let p = -1; for(const c of a.replace(/\s/g, "")){ p = b.indexOf(c, p + 1); if(p < 0) return 0; } return 12; }
const recent = () => [...new Set(st.tabs.flatMap(t => [...t.h].reverse()).filter(l => l.startsWith("n:")).map(l => l.slice(2)))];
const CMD = () => [["새 노트", () => create()], ...Object.keys(PG).map(k => [PG[k] + " 열기", () => act.pg(k)]), ["오늘 노트 열기", () => act.today()], ["그래프 열기", () => act.graph()], ["이 노트 둘레 그래프", () => { st.rpane = "local"; st.right = true; render(); }], ["읽기와 고치기 바꾸기", () => act.mode()], ["아무 노트나 열기", () => { const a = [...N.keys()]; go("n:" + a[Math.floor(Math.random() * a.length)]); }], ["전체에서 찾기", () => { st.pane = "find"; st.left = true; render(); $("#sq")?.focus(); }], ["새 탭", () => act.newtab()], ["색 고르기", () => act.color()], ["밝게, 어둡게 바꾸기", () => act.dark()], ["시트 새로 읽기", () => refresh()], ["왼쪽 칸 열고 닫기", () => act.left()], ["오른쪽 칸 열고 닫기", () => act.right()], ...(cur() ? [["이 노트 별표", () => act.star()], ["이 노트 이름 링크로 복사", () => act.copy()]] : [])];
let pal = null, palFrom = null;
function palette(mode, opt = {}){ // mode: note, cmd, folder
  closePop(); palFrom = document.activeElement; $("#pop").innerHTML = `<div id="veil" data-go="shut"></div><div id="pal" role="dialog" aria-modal="true" aria-label="${mode === "cmd" ? "명령" : "빠르게 열기"}"><input id="pq" type="text" autocomplete="off" aria-label="찾기" placeholder="${{note:"노트 이름, 초성도 돼요 (ㅇㄱㄹㅅ)", cmd:"하고 싶은 일", folder:"폴더 이름 (예: 아이디어/앱)"}[mode]}"><ul id="pl" role="listbox"></ul><footer>${{note:"Enter 열기, Ctrl+Enter 새 탭, Shift+Enter 새로 만들기", cmd:"위아래로 고르고 Enter", folder:"없는 이름을 적으면 새 폴더가 생겨요"}[mode]}</footer></div>`; pal = {mode, i:0, list:[], opt}; palList(); $("#pq").focus();
}
function palList(){
  const v = $("#pq").value.trim(); let L;
  if(pal.mode === "cmd") L = CMD().map(c => [rank(v, c[0]), c[0], "", c[1]]).filter(x => x[0]);
  else if(pal.mode === "folder"){ const F = [...new Set(["", ...[...mine.values()].map(m => m.folder || "")])]; L = F.map(f => [rank(v, f || "내 노트"), f || "내 노트", "", () => pal.opt.pick(f)]).filter(x => x[0]); if(v && !F.includes(v)) L.unshift([999, v, "새 폴더", () => pal.opt.pick(v.split("/").map(clean).filter(Boolean).join("/"))]); }
  else { const rc = recent(); L = [...N.values()].map(n => [(v ? Math.max((n.alias || []).some(a => low(a) === low(v)) ? 130 : 0, rank(v, n.title), rank(v, (n.key.split(":")[1] || "").replace(/^\w+_.*/, "")) * .9) : rc.includes(n.key) ? 60 - rc.indexOf(n.key) : n.mine ? 9 : n.type === "me" ? 4 : n.type === "brand" ? 3 : 0) + (v && n.mine ? 6 : 0) - (v && n.done ? 8 : 0), n.title, n.folder.join(" › "), how => go("n:" + n.key, how)]).filter(x => x[0] > 0); if(v && !T.has(low(v))) L.push([.1, v, "새 노트로 만들기", how => create(v, "", "", how)]); }
  pal.list = L.sort((a, b) => b[0] - a[0]).slice(0, 40); pal.i = Math.min(pal.i, Math.max(0, pal.list.length - 1)); $("#pl").innerHTML = pal.list.map((x, i) => `<li role="option" data-pi="${i}" aria-selected="${i === pal.i}"><span>${markup(x[1], [v])}</span><small>${esc(x[2])}</small></li>`).join("");
}
function runPal(i, how){ const x = pal?.list[i]; if(!x) return; closePop(); x[3](how); }
function closePop(){ $("#pop").innerHTML = ""; if(pal){ pal = null; } sug = null; clearTimeout(hovT); }

/* ───────── 글쓰기: [[ 와 # 를 치면 골라 넣기 ───────── */
let sug = null, hovT = 0;
function caret(e){ // 글상자 안 커서의 화면 위치
  const d = document.createElement("div"), s = getComputedStyle(e); for(const p of ["fontFamily","fontSize","fontWeight","lineHeight","letterSpacing","paddingTop","paddingLeft","paddingRight","wordBreak","overflowWrap"]) d.style[p] = s[p]; Object.assign(d.style, {position:"absolute", visibility:"hidden", whiteSpace:"pre-wrap", width:e.clientWidth + "px", top:0, left:0}); d.textContent = e.value.slice(0, e.selectionEnd); const m = document.createElement("span"); m.textContent = "\u200b"; d.append(m); document.body.append(d); const b = e.getBoundingClientRect(), r = {x:b.left + m.offsetLeft, y:b.top + m.offsetTop, h:parseFloat(s.lineHeight)}; d.remove(); return r;
}
function suggest(e){
  const b = e.value.slice(0, e.selectionEnd), m = b.match(/\[\[([^\[\]\n|#]*)$/), h = !m && b.match(/(?:^|\s)#([\p{L}\d_\/-]*)$/u); if(!m && !h){ if(sug){ sug = null; $("#sug")?.remove(); } return; }
  const w = (m || h)[1], L = m ? [...N.values()].filter(n => n.key !== cur()?.key).map(n => [w ? rank(w, n.title) + (n.mine ? 5 : 0) - (n.done ? 9 : 0) : n.mine ? 9 : n.type === "brand" ? 5 : n.type === "me" ? 3 : 1, n.title, n.folder.join(" › ")]).filter(x => x[0] > 0) : [...TAGS].map(([t, k]) => [w ? rank(w, t) : k.length, t, `${k.length}개`]).filter(x => x[0] > 0);
  L.sort((a, b) => b[0] - a[0]); L.splice(12); if(w && m && !T.has(low(w))) L.push([0, w, "새 노트"]); if(!L.length){ sug = null; $("#sug")?.remove(); return; }
  sug = {e, L, i:sug?.w === w ? sug.i : 0, w, len:w.length, end:m ? "]]" : " "}; const p = caret(e), up = p.y + p.h + 256 > innerHeight && p.y > 270; $("#sug")?.remove(); $("#pop").insertAdjacentHTML("beforeend", `<ul id="sug" role="listbox" style="left:${Math.max(12, Math.min(p.x, innerWidth - 342))}px;${up ? `bottom:${innerHeight - p.y + 4}px` : `top:${p.y + p.h + 2}px`}">${L.map((x, i) => `<li role="option" data-si="${i}" aria-selected="${i === sug.i}">${esc(x[1])}<small>${esc(x[2])}</small></li>`).join("")}</ul>`);
}
const type = (e, t) => { e.focus(); if(!document.execCommand("insertText", false, t)){ e.setRangeText(t, e.selectionStart, e.selectionEnd, "end"); e.dispatchEvent(new Event("input", {bubbles:true})); } };
function takeSug(i){ const {e, L, len, end} = sug, x = L[i]; if(!x) return; const p = e.selectionEnd; let to = p; if(end === "]]" && e.value.slice(p, p + 2) === "]]") to = p + 2; e.setSelectionRange(p - len, to); sug = null; $("#sug")?.remove(); type(e, x[1] + end); }
function linePre(e, pre){ const a = e.value.lastIndexOf("\n", e.selectionStart - 1) + 1, z = e.value.indexOf("\n", a) < 0 ? e.value.length : e.value.indexOf("\n", a), l = e.value.slice(a, z), bare = l.replace(/^\s*([-*+] (\[[ xX]\] )?|#{1,6} |\d+\. )/, ""); e.setSelectionRange(a, z); type(e, l.startsWith(pre) && l.slice(pre.length) === bare ? bare : pre + bare); }
document.addEventListener("input", e => {
  const t = e.target; if(t.matches("textarea.ttl")) return grow(t); if(t.id === "sq"){ q = t.value; return results(); } if(t.id === "pq"){ pal.i = 0; return palList(); } if(t.id === "gq"){ st.g.q = t.value; clearTimeout(gui.t); gui.t = setTimeout(() => G?.reload(), 250); return; }
  if(t.id === "dep"){ st.depth = +t.value; return rightPane(); }
  if(t.dataset.g){ st.g[t.dataset.g] = t.type === "checkbox" ? t.checked : +t.value; keepUi(); return t.type === "checkbox" ? G?.reload() : G?.kick(.5); }
  if(t.matches(".ed")){ grow(t); const n = cur(); if(!n) return; if(n.mine){ const m = mine.get(n.id); m.body = n.body = t.value; putNote(m); } else { n.memo = t.value; putMemo(n.key, t.value); } suggest(t); clearTimeout(suggest.t); suggest.t = setTimeout(() => { build(); leftPane(); rightPane(); stat(); }, 900); }
});
document.addEventListener("change", e => { const t = e.target; if(t.dataset.todo){ doTodo(t.dataset.todo); return render(); } if(t.dataset.cal){ { const c = cals.get(t.dataset.cal); putCal({...c, done:t.checked, step:t.checked ? (STEPS[c.kind]?.length || 0) : Math.min(stepOf(c), Math.max(0, (STEPS[c.kind]?.length || 1) - 1))}); } return render(); } if(t.dataset.wish){ const m = mine.get(t.dataset.wish); m.folder = t.checked ? "하고 싶은 것/해 본 것" : "하고 싶은 것"; putNote(m, 100); build(); return render(); } if(!t.dataset.line) return; const n = cur(), body = t.dataset.to === "body", L = (body ? n.body : n.memo).split("\n"), i = +t.dataset.line; L[i] = L[i].replace(/\[[ xX]\]/, t.checked ? "[x]" : "[ ]"); if(body){ const m = mine.get(n.id); m.body = L.join("\n"); putNote(m, 200); } else putMemo(n.key, L.join("\n"), 200); paint(); });
document.addEventListener("focusout", e => { if(e.target.matches?.("textarea.ttl")){ const n = cur(); if(n?.mine && rename(n, e.target.value)){ chrome(); leftPane(); rightPane(); } } if(e.target.matches?.("#view textarea")){ flushAll(); document.body.classList.remove("typing"); const was = e.target; setTimeout(() => { if(document.activeElement !== was && sug?.e === was){ $("#sug")?.remove(); sug = null; } }, 180); } });
document.addEventListener("focusin", e => { if(e.target.matches?.("#view textarea")) document.body.classList.add("typing"); });
document.addEventListener("pointerdown", e => { const s = e.target.closest("#sug li"); if(s){ e.preventDefault(); takeSug(+s.dataset.si); } const b = e.target.closest(".tools button"); if(b){ e.preventDefault(); const t = $(".ed"); if(b.dataset.ins){ t.focus(); type(t, (b.dataset.ins === "#" && /\S$/.test(t.value.slice(0, t.selectionStart)) ? " " : "") + b.dataset.ins); } else if(b.dataset.pre) linePre(t, b.dataset.pre); else { const w = b.dataset.wrap, s = t.value.slice(t.selectionStart, t.selectionEnd), p = t.selectionStart; type(t, w + s + w); if(!s) t.setSelectionRange(p + 2, p + 2); } } if(!e.target.closest("#menu") && $("#menu") && !e.target.closest("[data-go=menu]")) $("#menu").remove(); if(e.target === document.body && document.body.classList.contains("dr")){ st.left = false; if(small()) st.right = false; render(); } });
document.addEventListener("keydown", e => {
  if(e.isComposing) return; const t = e.target, k = e.key, c = e.ctrlKey || e.metaKey; if(t.id === "ci" && k === "Enter"){ e.preventDefault(); return addCal(); } if(t.id === "wi" && k === "Enter"){ e.preventDefault(); return addWish(); }
  if(sug && t === sug.e){ if(k === "ArrowDown" || k === "ArrowUp"){ e.preventDefault(); sug.i = (sug.i + (k === "ArrowDown" ? 1 : -1) + sug.L.length) % sug.L.length; $("#sug").querySelectorAll("li").forEach((x, i) => { x.setAttribute("aria-selected", i === sug.i); if(i === sug.i) x.scrollIntoView({block:"nearest"}); }); return; } if(k === "Enter" || k === "Tab"){ e.preventDefault(); return takeSug(sug.i); } if(k === "Escape"){ e.stopPropagation(); sug = null; $("#sug").remove(); return; } }
  if(pal){ if(k === "Escape"){ closePop(); palFrom?.focus?.(); } else if(k === "ArrowDown" || k === "ArrowUp"){ e.preventDefault(); pal.i = (pal.i + (k === "ArrowDown" ? 1 : -1) + pal.list.length) % (pal.list.length || 1); palList(); $("#pl [aria-selected=true]")?.scrollIntoView({block:"nearest"}); } else if(k === "Enter"){ e.preventDefault(); const v = $("#pq").value.trim(); if(e.shiftKey && pal.mode === "note" && v){ closePop(); create(v); } else runPal(pal.i, c ? "tab" : ""); } return; }
  if(k === "Escape"){ $("#menu")?.remove(); if(st.left || (small() && st.right)){ st.left = false; if(small()) st.right = false; render(); } }
  if(t.matches?.("textarea.ttl") && k === "Enter"){ e.preventDefault(); $(".ed")?.focus(); return; }
  if(t.matches?.(".ed")){ if(k === "Enter" && !e.shiftKey && !c){ const p = t.selectionStart, a = t.value.lastIndexOf("\n", p - 1) + 1, l = t.value.slice(a, p), m = l.match(/^(\s*)([-*+]|\d+\.)\s(\[[ xX]\]\s)?/); if(m && p === t.selectionEnd){ e.preventDefault(); if(l.trim() === m[0].trim()){ t.setSelectionRange(a, p); type(t, "\n"); } else type(t, "\n" + m[1] + (/\d/.test(m[2]) ? parseInt(m[2]) + 1 + "." : m[2]) + " " + (m[3] ? "[ ] " : "")); } } else if(k === "Tab" && /^\s*([-*+]|\d+\.)\s/.test(t.value.slice(t.value.lastIndexOf("\n", t.selectionStart - 1) + 1))){ e.preventDefault(); const a = t.value.lastIndexOf("\n", t.selectionStart - 1) + 1, p = t.selectionStart; if(e.shiftKey){ if(t.value.slice(a, a + 2) === "  "){ t.setSelectionRange(a, a + 2); document.execCommand("delete"); t.setSelectionRange(p - 2, p - 2); } } else { t.setSelectionRange(a, a); type(t, "  "); t.setSelectionRange(p + 2, p + 2); } } }
  if((k === "Enter" || k === " ") && t.matches?.("[role=link][data-go]")){ e.preventDefault(); t.click(); }
  if(!c) return; const f = {o:() => palette("note"), k:() => palette("note"), p:() => palette("cmd"), g:() => act.graph(), e:() => act.mode(), s:flushAll}[k.toLowerCase()]; if(e.altKey && k.toLowerCase() === "n" || e.altKey && e.code === "KeyN"){ e.preventDefault(); create(); } else if(f && !e.altKey && !e.shiftKey){ e.preventDefault(); f(); } else if(e.shiftKey && k.toLowerCase() === "f"){ e.preventDefault(); st.pane = "find"; st.left = true; render(); $("#sq")?.focus(); }
});

/* ───────── 누르기 ───────── */
const act = {
  mnode:v => mindOpen(v), gdot:v => { st.dots = !!v; G?.stop(); G = null; $("#view")._h = ""; render(true); }, mgo:v => go(v), drawer:() => { st.left = !st.left; st.pane = "menu"; if(small()) st.right = false; render(); }, tset:v => { st.mx = +v; keepUi(); gui(); G?.kick(); }, pg:v => go("p:" + v), pgall:v => { st.more["pg-" + v] = true; render(); }, cal:() => readCal(calM || TODAY().slice(0, 7), true), cday:v => { calOpen = !(calOpen && calD === v && small()); calD = v; delId = ""; render(); }, cclose:() => { calOpen = false; render(); }, ctoday:() => { calM = TODAY().slice(0, 7); calD = TODAY(); render(); }, cflt:v => { calF = v; render(); }, ckind:v => { const t = $("#ci").value; addKind = v; $("#view")._h = ""; render(true); $("#ci").value = t; }, cbr:v => { const t = $("#ci").value; addBrand = addBrand === v ? "" : v; $("#view")._h = ""; render(true); $("#ci").value = t; }, cadd:() => addCal(), cwork:v => { const w = workOf(calD); setWork(calD, w?.kind === v ? "" : v, v === "근무" ? w?.out : ""); }, calmv:v => { const c = {...cals.get(v)}; c.day = c.day < TODAY() ? TODAY() : shift(c.day, 1); putCal(c); render(); toast(dayName(c.day) + "로 옮겼어요"); }, cstep:v => { const [id, n] = v.split("|"), c = {...cals.get(id)}, k = +n + 1, all = STEPS[c.kind].length; c.step = stepOf(c) === k ? k - 1 : k; c.done = c.step >= all; putCal(c); render(); if(c.done) toast("다 끝냈어요"); }, caldel:v => { if(delId !== v){ delId = v; return render(); } delId = ""; putCal({...cals.get(v), gone:true}); render(); }, cmon:v => { const [y, m] = calM.split("-").map(Number), x = new Date(Date.UTC(y, m - 1 + +v, 1)); calM = x.toISOString().slice(0, 7); calD = calM === TODAY().slice(0, 7) ? TODAY() : calM + "-01"; render(); }, wday:v => { wkSel = v; render(); }, wset:v => { const d = wkSel || TODAY(); setWork(d, v, v === "근무" ? workOf(d)?.out : ""); }, wout:v => { const d = wkSel || TODAY(); setWork(d, "근무", workOf(d)?.out === v ? "" : v); }, wadd:() => addWish(), files:() => { st.pane = "files"; st.left = true; render(); },
  open:(v, e) => go("n:" + v, e?.ctrlKey || e?.metaKey ? "tab" : ""), link:(v, e) => openLink(v, e?.ctrlKey || e?.metaKey ? "tab" : ""), tag:v => { q = "#" + v; st.pane = "find"; st.left = true; st.right = small() ? false : st.right; render(); const s = $("#sq"); if(s){ s.value = q; results(); } },
  left:() => { st.left = !st.left; if(small()) st.right = false; render(); }, right:() => { st.right = !st.right; if(small()) st.left = false; render(); }, pane:v => { st.pane = v; render(); if(v === "find") $("#sq")?.focus(); }, rpane:v => { st.rpane = v; $("#rbody")._h = ""; rightPane(); keepUi(); },
  fold:v => { st.open = st.open.includes(v) ? st.open.filter(x => x !== v) : [...st.open, v]; leftPane(); keepUi(); }, create:() => create(), today:() => go("n:day:" + TODAY()), graph:(v, e) => go("graph", e?.ctrlKey ? "tab" : ""), quick:() => palette("note"), cmd:() => palette("cmd"), shut:closePop, back:() => step(-1), fwd:() => step(1), refresh:() => { refresh(); toast("시트를 새로 읽고 있어요"); }, ask:v => ask(v), toneOk:() => { st.tone ||= "white"; st.toneDone = true; toneOpen = false; render(); toast("이 색으로 정했어요. 위의 색 버튼으로 언제든 바꿀 수 있어요."); }, color:() => { toneOpen = !toneOpen; if(!st.tone) st.tone = "white"; if(small()) st.left = st.right = false; render(); }, tone:v => { st.tone = v; st.dark = NIGHT.includes(v); render(); G?.kick(); LG?.kick(); }, dark:() => { if(isDuo()) return toast("두 가지 색은 한 모습만 있어요. 그라데이션 색에서 바꿀 수 있어요."); st.dark = !st.dark; render(); G?.kick(); LG?.kick(); },
  tab:v => { commit(); st.cur = +v; render(true); }, untab:v => { commit(); st.tabs.splice(+v, 1); if(!st.tabs.length) st.tabs = [{h:["graph"], i:0}]; if(+v < st.cur || st.cur >= st.tabs.length) st.cur = Math.max(0, st.cur - 1); render(true); }, newtab:() => go("graph", "tab"),
  mode:() => { if(!cur()) return; commit(); st.edit = !st.edit; build(); render(true); if(st.edit){ const t = $(".ed"); t?.focus(); t?.setSelectionRange(t.value.length, t.value.length); } }, sect:v => { st.more[v] = st.more[v] === false; both(); }, un:() => { st.more.un = !st.more.un; both(); }, all:v => { st.more["all-" + v] = true; both(); },
  head:v => { if(small()){ st.right = false; chrome(); } if(st.edit && cur()?.mine){ const t = $(".ed"), H = [...t.value.matchAll(/^#{1,6}\s+.*$/gm)][+v]; t.focus(); t.setSelectionRange(H.index, H.index); } else document.querySelectorAll("#view [data-h]")[+v]?.scrollIntoView({behavior:"smooth"}); }, gset:() => { st.gset = !st.gset; $("#gp").innerHTML = ""; gui(); keepUi(); }, fit:() => G?.fit(), node:v => openNode(v),
  tie:v => { const x = N.get(v), n = cur(), re = new RegExp("(?<!\\[)" + n.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\])", "i"); if(x.mine){ const m = mine.get(x.id); m.body = m.body.replace(re, `[[${n.title}]]`); putNote(m, 100); } else putMemo(x.key, x.memo.replace(re, `[[${n.title}]]`), 100); build(); render(); toast("연결했어요"); },
  star:() => { const k = cur().key; stars = stars.includes(k) ? stars.filter(x => x !== k) : [...stars, k]; putStars(); $("#menu")?.remove(); leftPane(); toast(stars.includes(k) ? "별표를 달았어요" : "별표를 뗐어요"); }, copy:() => { $("#menu")?.remove(); navigator.clipboard.writeText(`[[${cur().title}]]`).then(() => toast("복사했어요. 다른 노트에 붙여 넣으세요."), () => toast("복사하지 못했어요")); }, dup:() => { const n = cur(); $("#menu")?.remove(); create(n.title + " 내 버전", n.mine ? n.body : `[[${n.title}]]에서 가져왔어요.\n\n${n.body}`); }, move:() => { const n = cur(); palette("folder", {pick:f => { const m = mine.get(n.id); m.folder = f; putNote(m, 100); st.open = [...new Set([...st.open, "내 노트", ...f.split("/").map((_, i, a) => "내 노트/" + a.slice(0, i + 1).join("/"))])]; build(); render(); }}); },
  trash:() => { const m = mine.get(cur().id); $("#menu")?.remove(); m.trashed = true; putNote(m, 100); build(); tab().h[tab().i] = "graph"; render(true); toast("휴지통으로 옮겼어요. 파일 맨 아래에서 되돌릴 수 있어요."); }, restore:v => { const m = mine.get(v); T.has(low(m.title)) && (m.title = freeTitle(m.title)); m.trashed = false; putNote(m, 100); build(); go("n:my:" + v); },
  menu:(v, e, b) => { if($("#menu")) return $("#menu").remove(); const n = cur(), r = b.getBoundingClientRect(), i = (g, t, c = "") => `<button type="button" class="${c}" data-go="${g}">${t}</button>`; $("#pop").innerHTML = `<div id="menu" style="right:${innerWidth - r.right}px;top:${r.bottom + 4}px">${i("star", stars.includes(n.key) ? "별표 떼기" : "별표 달기")}${i("copy", "이름을 링크로 복사")}${i("dup", n.mine ? "똑같이 하나 더" : "내 노트로 가져오기")}${n.mine ? i("move", "폴더 옮기기") + i("trash", "휴지통으로", "bad") : ""}</div>`; }
};
const both = () => { rightPane(); keepUi(); const l = $(".links2"); if(l) l.innerHTML = linkPanel(cur()); };
document.addEventListener("click", e => { const p = e.target.closest("#pl li"); if(p) return runPal(+p.dataset.pi, e.ctrlKey || e.metaKey ? "tab" : ""); const b = e.target.closest("[data-go]"); if(!b) return; if(b.tagName === "A" && !b.href) e.preventDefault(); $("#hov")?.remove(); act[b.dataset.go]?.(b.dataset.v, e, b); });
let sw = null; document.addEventListener("touchstart", e => { sw = e.target.closest?.(".cg") && e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, {passive:true}); document.addEventListener("touchend", e => { if(!sw) return; const dx = e.changedTouches[0].clientX - sw[0], dy = e.changedTouches[0].clientY - sw[1]; sw = null; if(Math.abs(dx) > 60 && Math.abs(dy) < 45) act.cmon(dx < 0 ? 1 : -1); }, {passive:true});
document.addEventListener("auxclick", e => { const b = e.button === 1 && e.target.closest("[data-go=open],[data-go=link]"); if(b){ e.preventDefault(); b.dataset.go === "open" ? go("n:" + b.dataset.v, "tab") : openLink(b.dataset.v, "tab"); } });
document.addEventListener("pointerover", e => { if(e.pointerType !== "mouse") return; const a = e.target.closest(".md .wl,.props .wl,[data-hov]"); clearTimeout(hovT); if(!a){ $("#hov")?.remove(); return; } hovT = setTimeout(() => { const n = N.get(a.dataset.hov || find(a.dataset.v)); if(!n || pal || !a.isConnected) return; $("#hov")?.remove(); const r = a.getBoundingClientRect(), up = r.bottom + 330 > innerHeight; $("#pop").insertAdjacentHTML("beforeend", `<div id="hov" style="left:${Math.max(10, Math.min(r.left, innerWidth - 402))}px;${up ? `bottom:${innerHeight - r.top + 6}px` : `top:${r.bottom + 6}px`}"><b>${esc(n.title)}</b><div class="md">${md(n.body || n.memo || n.props.map(p => p.join(": ")).join("\n"), "", 1)}</div></div>`); }, 420); });


/* ───────── 내 시트: 어떤 구글 시트든 골라서 연결 ───────── */
const xs = new Map(), XV = new Map(); let xPick = null, xDel = "";
const xsAll = () => [...xs.values()].filter(x => !x.gone).sort((a, b) => a.made - b.made);
function xDate(s){ s = String(s || "").trim(); let m = s.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/); if(!m){ m = s.match(/^(\d{1,2})\s*[\/월.]\s*(\d{1,2})\s*일?(?!\d)/); if(m) m = [0, TODAY().slice(0, 4), m[1], m[2]]; } if(!m || +m[2] > 12 || +m[2] < 1 || +m[3] > 31 || +m[3] < 1) return ""; return `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`; }
function xRead(v){ // 제목 줄을 찾고 날짜·제목·상태 칸을 알아본다
  v = v || []; const h = Math.max(0, v.slice(0, 12).findIndex(r => r.filter(c => String(c).trim()).length >= 2)), cols = (v[h] || []).map((c, i) => String(c).replace(/\s+/g, " ").trim() || `${i + 1}번째 칸`), rows = v.slice(h + 1).filter(r => r.some(c => String(c).trim()));
  const has = re => cols.findIndex(c => re.test(c)), filled = i => rows.filter(r => r[i]).length, isDate = i => { const a = rows.map(r => r[i]).filter(Boolean); return a.length && a.filter(xDate).length >= a.length * .6; };
  let d = has(/날짜|일자|마감|date/i); if(d < 0 || !isDate(d)) d = cols.findIndex((c, i) => isDate(i)); let t = has(/제목|작업명|할 ?일|주제|상호|업체|거래처|고객|이름|항목|title|name/i); if(t < 0 || t === d || filled(t) < rows.length / 2){ const len = cols.map((c, i) => i === d || filled(i) < rows.length / 2 ? -1 : rows.slice(0, 40).reduce((n, r) => n + (/^[\d\s.,:%/-]*$/.test(r[i] || "") ? 0 : Math.min(40, String(r[i] || "").length)), 0)); t = len.indexOf(Math.max(...len)); }
  return {cols, rows, d, t:Math.max(0, t), s:has(/상태|진행 ?상황|진행률|완료|status/i)};
}
const xSame = () => { for(const x of xsAll()){ PG["x-" + x.id] = x.name; PAGE["x-" + x.id] = () => xPage(x.id); } for(const k in PG) if(k.startsWith("x-") && !(xs.has(k.slice(2)) && !xs.get(k.slice(2)).gone)){ delete PG[k]; delete PAGE[k]; } };
async function xLoad(id, force){ const x = xs.get(id), o = XV.get(id); if(!x || x.gone || o?.busy || (!force && o?.at && Date.now() - o.at < 290000)) return; XV.set(id, {...o, busy:true}); try{ XV.set(id, {...xRead((await WEB.values(x.sid, x.tab + "!A1:Z3000")).values), at:Date.now()}); }catch(e){ XV.set(id, {...o, busy:false, err:e.code || "busy"}); } paint(); }
function xsStart(){
  db.collection("sheets").onSnapshot(s => { let n = false; for(const d of s.docs){ const v = d.data(), o = xs.get(v.id); if(!o || o.updated < v.updated){ xs.set(v.id, v); n = true; } } if(n){ xSame(); paint(); for(const x of xsAll()) xLoad(x.id); } });
  addEventListener("web-wake", () => { for(const x of xsAll()) xLoad(x.id); });
}
const xPut = x => { x.updated = Date.now(); xs.set(x.id, x); xSame(); db.doc("sheets/" + x.id).set({...x}).catch(() => toast("저장하지 못했어요. 다시 눌러 주세요.")); };
const xsDay = d => xsAll().filter(x => x.cal !== false).flatMap(x => { const v = XV.get(x.id); return v?.rows && v.d >= 0 ? v.rows.filter(r => xDate(r[v.d]) === d).map(r => ({x, t:tidy(r[v.t] || "내용 없음"), s:v.s >= 0 ? r[v.s] : ""})) : []; });
const xsBox = d => { const a = xsDay(d); return a.length ? `<h5>내 시트</h5><ul class="ls">${a.slice(0, 20).map(r => `<li><button type="button" data-go="pg" data-v="x-${r.x.id}"><b>${esc(plainCut(r.t, 60))}</b><small>${esc([r.x.name, r.s].filter(Boolean).join(", "))}</small></button></li>`).join("")}</ul>` : ""; };
function xPage(id){
  const x = xs.get(id), v = XV.get(id); if(!x) return ""; const all = st.more["pg-x" + id], top = `<div class="mh"><h1>${esc(x.name)}</h1></div>`;
  if(!v?.rows) return `<div class="pg">${top}${none(v?.err ? "시트를 읽지 못했어요. 이름이 바뀌었거나 지워졌는지 확인해 주세요." : "읽고 있어요.")}${xFoot(x, v)}</div>`;
  const R = v.rows.map((r, i) => [r, i]); if(v.d >= 0) R.sort((a, b) => xDate(b[0][v.d]).localeCompare(xDate(a[0][v.d])) || a[1] - b[1]); const n = all ? R.length : 40;
  return `<div class="pg">${top}<p class="non">모두 ${R.length}줄이에요. 누르면 전부 보여요.</p><section class="cd"><ul class="ls xl">${R.slice(0, n).map(([r, i]) => { const day = v.d >= 0 ? xDate(r[v.d]) : "", sub = [day && dayName(day), v.s >= 0 && r[v.s]].filter(Boolean); return `<li><details data-k="${id}-${i}"><summary><b>${esc(plainCut(r[v.t] || "내용 없음", 90))}</b>${sub.length ? `<small>${esc(sub.join(", "))}</small>` : ""}</summary><dl>${v.cols.map((c, j) => r[j] && j !== v.t ? `<dt>${esc(c)}</dt><dd>${rich(r[j])}</dd>` : "").join("")}</dl></details></li>`; }).join("") || `<li>${none("아직 내용이 없어요.")}</li>`}</ul>${R.length > n ? `<button class="mo" type="button" data-go="pgall" data-v="x${id}">${R.length - n}줄 더 보기</button>` : ""}</section>${xFoot(x, v)}</div>`;
}
const xFoot = (x, v) => `<div class="chs xf"><a class="btn g" href="https://docs.google.com/spreadsheets/d/${esc(x.sid)}/edit" target="_blank" rel="noopener">구글 시트 열기</a>${v?.d >= 0 ? `<button type="button" data-go="xcal" data-v="${x.id}" aria-pressed="${x.cal !== false}">달력에 보이기</button>` : ""}<button type="button" data-go="xdel" data-v="${x.id}">${xDel === x.id ? "한 번 더 누르면 연결이 끊겨요" : "연결 끊기"}</button></div>`;
PG.sheets = "내 시트";
PAGE.sheets = () => `<div class="pg"><h1>내 시트</h1>${xsAll().length ? card("연결한 시트", xsAll().length + "개", `<ul class="ls">${xsAll().map(x => `<li><button type="button" data-go="pg" data-v="x-${x.id}"><b>${esc(x.name)}</b><small>${XV.get(x.id)?.rows ? XV.get(x.id).rows.length + "줄" : XV.get(x.id)?.err ? "읽지 못했어요" : "읽는 중"}</small></button></li>`).join("")}</ul>`) : ""}<section class="cd"><h3><span>시트 추가</span></h3><p class="non">이름으로 찾거나 구글 시트 주소를 붙여넣으세요.</p><div class="wi"><input id="xq" class="fld" type="search" autocomplete="off" placeholder="시트 이름이나 주소" aria-label="시트 이름이나 주소"><button class="btn" type="button" data-go="xfind">찾기</button></div><div id="xr"></div></section></div>`;
const xOut = h => { const e = $("#xr"); if(e) e.innerHTML = h; };
async function xFind(){
  const s = $("#xq")?.value.trim() || "", m = s.match(/spreadsheets\/d\/([\w-]{20,})/); if(m) return act.xadd(m[1]); xOut(none("찾고 있어요."));
  try{ const a = await WEB.search(s); xOut(a.length ? `<h5>${s ? "찾은 시트" : "최근에 연 시트"}</h5><ul class="ls">${a.map(f => `<li><button type="button" data-go="xadd" data-v="${esc(f.id)}"><b>${esc(f.name)}</b><small>${dayName(dayKey(Date.parse(f.modifiedTime)))}에 고침</small></button></li>`).join("")}</ul>` : none("그런 이름의 시트가 없어요.")); }catch{ xOut(none("찾지 못했어요. 잠시 뒤 다시 눌러 주세요.")); }
}
const xMake = (sid, name, tab) => { const old = xsAll().find(x => x.sid === sid && x.tab === tab); if(old) return go("p:x-" + old.id); const x = {id:"s" + Date.now().toString(36), sid, name, tab, made:Date.now()}; xPut(x); xLoad(x.id); go("p:x-" + x.id); toast("시트를 연결했어요"); };
Object.assign(act, {
  xfind:xFind, xadd:async id => { xOut(none("여는 중이에요.")); try{ const j = await WEB.tabs(id); xPick = {id, ...j}; if(j.tabs.length === 1) return xMake(id, j.title, j.tabs[0]); xOut(`<h5>${esc(j.title)}에서 볼 탭을 골라 주세요</h5><div class="chs">${j.tabs.map((t, i) => `<button type="button" data-go="xtab" data-v="${i}">${esc(t)}</button>`).join("")}</div>`); $("#xr").scrollIntoView({block:"nearest"}); }catch{ xOut(none("이 시트는 열리지 않아요. 주소와 볼 수 있는 계정인지 확인해 주세요.")); } },
  xtab:i => xPick && xMake(xPick.id, `${xPick.title}, ${xPick.tabs[+i]}`, xPick.tabs[+i]), xcal:id => { const x = xs.get(id); x.cal = x.cal === false; xPut(x); render(); },
  xdel:id => { if(xDel !== id){ xDel = id; return render(); } xDel = ""; const x = xs.get(id); x.gone = true; xPut(x); go("p:sheets"); toast("연결을 끊었어요. 시트는 그대로 있어요."); }, bye:() => WEB.logout()
});
document.addEventListener("keydown", e => { if(e.key === "Enter" && !e.isComposing && e.target.id === "xq"){ e.preventDefault(); xFind(); } });

/* 새로고침: 메뉴 맨 위, 각 페이지 오른쪽 위, 아래로 당기기 */
let renewing = false;
act.refresh = async () => { if(renewing) return; renewing = true; document.body.classList.add("renew"); for(const x of xsAll()) xLoad(x.id, true); const t = await WEB.refresh().catch(() => "읽지 못했어요. 다시 눌러 주세요"); renewing = false; document.body.classList.remove("renew"); if(t) toast(t); render(); };
const readAt = () => { const t = WEB.at(); return t ? new Date(t).toLocaleTimeString("ko-KR", {hour:"numeric", minute:"2-digit"}) + " 확인" : ""; };
setTimeout(() => { const t = WEB.told(); if(t) toast(t); }, 400);
{ const v = $("#view"), p = document.createElement("div"); p.id = "pull"; p.innerHTML = ic("re"); document.body.append(p); let y0 = -1, d = 0; const end = () => { if(y0 >= 0 && d > 75) act.refresh(); y0 = -1; d = 0; p.style.cssText = ""; };
  v.addEventListener("touchstart", e => { y0 = e.touches.length === 1 && v.scrollTop <= 0 && !e.target.closest("canvas,.dbox,textarea,input") && !renewing ? e.touches[0].clientY : -1; d = 0; }, {passive:true});
  v.addEventListener("touchmove", e => { if(y0 < 0) return; if(v.scrollTop > 0){ y0 = -1; p.style.cssText = ""; return; } d = Math.min(110, (e.touches[0].clientY - y0) * .55); p.style.cssText = d > 8 ? `opacity:${Math.min(1, d / 75)};transform:translate(-50%,${d}px) rotate(${d * 3}deg)` : ""; }, {passive:true}); v.addEventListener("touchend", end); v.addEventListener("touchcancel", () => { d = 0; end(); }); }
/* ───────── 시작 ───────── */
function start(old){
  if(old?.tabs){ st.tabs = old.tabs; st.cur = old.cur; st.edit = old.edit; } else if(loc() !== "graph"){ const t = tab(); t.h = t.h.slice(0, t.i + 1).concat("graph").slice(-40); t.i = t.h.length - 1; } build(); render(true);
  const cl = window.claude, use = n => cl?.use ? cl.use(n).catch(() => null) : Promise.resolve(null);
  use("db").then(d => {
    db = d; if(!db){ ready.notes = ready.memos = true; recover(); return paint(); }
    const slow = setTimeout(() => { if(!ready.notes) toast("저장된 노트를 불러오는 데 오래 걸리고 있어요"); }, 10000);
    const sub = (name, map, key) => db.collection(name).limit(2000).onSnapshot(s => { clearTimeout(slow); const seen = new Set(); for(const x of s.docs){ const v = x.data(); if(!v?.[key]) continue; seen.add(v[key]); const j = jobs.get(name + "/" + (key === "id" ? v.id : hashId(v.key))), o = map.get(v[key]); if(j || (o && (o.updated || 0) > (v.updated || 0))) continue; map.set(v[key], {...v}); } if(!s.metadata?.fromCache){ if(!ready[name]){ ready[name] = true; if(ready.notes && ready.memos) recover(); const t = $(".ed[disabled]"); if(t) shown = ""; } } paint(); }, () => { toast("저장된 노트를 읽지 못했어요. 앱을 다시 열어 주세요."); });
    sub("notes", mine, "id"); sub("memos", memos, "key"); db.collection("cal").limit(2000).onSnapshot(s => { for(const x of s.docs){ const v = x.data(), o = cals.get(v?.id); if(v?.id && !jobs.has("cal/" + v.id) && (o?.updated || 0) <= (v.updated || 0)) cals.set(v.id, {...v}); } paint(); }, () => {}); db.collection("work").limit(2000).onSnapshot(s => { for(const x of s.docs){ const v = x.data(), o = works.get(v?.day); if(v?.day && !jobs.has("work/" + v.day) && (o?.updated || 0) <= (v.updated || 0)) works.set(v.day, {...v}); } paint(); }, () => {}); db.doc("state/stars").onSnapshot(s => { if(s.exists && !jobs.has("state/stars")){ stars = [...(s.data().keys || [])]; paint(); } }, () => {});
    for(const k in SRC) restore(k); xsStart();
  });
  use("mcp").then(m => { mcp = m; if(!m) for(const k in SRC) fail(k, 0, {code:"off"}); else for(const k in SRC) watch(k, 0); if(m) readCal(TODAY().slice(0, 7)); });
  addEventListener("pagehide", commit); document.addEventListener("visibilitychange", () => { if(document.hidden) flushAll(); }); let w = small(); addEventListener("resize", () => { if(w !== small()){ w = small(); st.left = false; if(w) st.right = false; render(true); } });
}
const hot = window.claude?.hot; hot?.snapshot?.(() => { commit(); return {tabs:st.tabs, cur:st.cur, edit:st.edit}; }); hot?.ready ? hot.ready(start) : start(hot?.data);
}
