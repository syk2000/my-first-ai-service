// 카카오톡 챗봇 스킬 서버 — 카카오 i 오픈빌더의 "스킬"이 이 주소(/api/kakao)로 손님 메시지를 보내면
// 홈페이지 규격 데이터(company-homepage/assets/spec-data.js)에서 찾아 카카오 응답 형식(v2.0)으로 돌려줍니다.
//   형번 검색: "6205", "UC205", "NK8/12"
//   치수 검색: "25 52", "25*52*15", "25x52" (내경 외경 두께 순, 일부만 입력 가능)
const { PHONE, FAX, ADDRESS, OLD_FAQ_QUESTIONS } = require("./_faq-data");

// 카드의 홈페이지 링크 — 요청이 들어온 주소 기준(Cloudflare는 handle()에서 바꿈)
let SITE = "https://sws-bearing.com/";
// 견적·발주 접수 메일 — 홈페이지 견적문의와 같은 FormSubmit 받는 주소
const FORMSUBMIT_URL = "https://formsubmit.co/ajax/06c8bd050147ba661797f96176c179f7";
const TOLERANCE = 0.51; // 홈페이지 규격 검색과 같은 허용오차(정수 입력으로 x.5 치수도 찾기)
const MAX_CARDS = 10; // 카카오 캐러셀 최대 카드 수

let DATA = null;
function load() {
  if (DATA) return DATA;
  DATA = require("../company-homepage/assets/spec-data.js");
  return DATA;
}

const fmt = (v) => (v === null || v === undefined || v === "" ? "-" : String(v));
// 형번 정규화·실드 기호 떼기는 홈페이지와 같은 함수(company-homepage/assets/spec-data.js)
const norm = (s) => load().specNorm(s);

// 메시지를 형번 검색 또는 치수 검색으로 해석
function parse(text) {
  const t = text.trim().replace(/[×xX*＊]/g, " ").replace(/,/g, " ");
  // 두께를 "6/6.5"처럼 두 값으로 적은 오일씰은 앞 값으로 찾음
  const nums = t.split(/\s+/).filter(Boolean).map((n, i) => (i === 2 ? n.replace(/^(\d+(?:\.\d+)?)(?:\/\d+(?:\.\d+)?)+$/, "$1") : n));
  if (nums.length >= 2 && nums.length <= 3 && nums.every((n) => /^\d+(\.\d+)?$/.test(n))) {
    const [d, D, h] = nums.map(Number);
    return { kind: "dim", d, D, h: h === undefined ? null : h };
  }
  return { kind: "model", q: text.trim() };
}

// 같은 조건이면 베어링 → 어댑터 … 홈페이지 분류 순서로 보여줌
function groupRank(r) {
  const { PAGE_GROUP, GROUP_ORDER } = load();
  const i = GROUP_ORDER.indexOf(PAGE_GROUP[r.p]);
  return i < 0 ? 99 : i;
}

// 한 줄에 여러 이름을 적은 형번(MR63 · 673 · L-630)은 이름마다 따로 비교
const names = (r) => [norm(r.m), ...load().specTokKeys(r).map(norm)];
const isName = (r, x) => names(r).includes(x);

// 패킹 형번 글자(IDI · KUS · T605 · D-6 …) + 치수("KOS 40 55 10", "U패킹 KUS 40*50*8") — 그 형번 안에서 치수로 찾음
// PCS는 오일씰 형식 이름이기도 해서 아래 오일씰 규칙에 맡김(SCB는 더스트씰 표에 그 치수가 없을 때만)
// 글자 없이 "U패킹 40 50 8"이면 패킹 전체에서 치수로. 해당하지 않으면 null
// 앞에 붙는 오일씰 형식("TC 25*52*7") — MG1 25·S2 25는 메카니컬 씰 MG1·S2라서 제외
const SEAL_TYPE_RE = /^(TCV|TCN|TCS|TC|SC|TB|SB|VC|VB|TA|SA|MG(?!1(?:[\s\-\/]|$))|SM|DM|DA|DC|PCS|SCB|S(?!2(?:[\s\-\/]|$))|D|V)[\s\-]*(?=\d)/i;
const isPack = (r) => /^(u_packing|packing_)/.test(r.p);
function packQuery(s) {
  const word = /(우레탄|고무|인치)?\s*[UＵ유]?\s*-?\s*패킹\s*/i;
  const t = s.replace(word, " ").replace(/형(?=\s|\d|$)/g, " ").trim().toUpperCase();
  const pre = [...new Set(load().SPEC_DATA.filter(isPack).map((r) => r.m.toUpperCase().split(/\s|-(?=\d{2})/)[0]))]
    .filter((x) => /^[A-Z]/.test(x) && x !== "PCS" && t.startsWith(x)).sort((a, b) => b.length - a.length)[0];
  if (!pre && !word.test(s)) return null;
  const rest = t.slice(pre ? pre.length : 0).replace(/^[\s-]+/, "").replace(/(\d)\s*-\s*(?=\d)/g, "$1 ");
  const inPre = (r) => isPack(r) && (!pre || (r.m.toUpperCase().startsWith(pre) && !/^-?[A-Z]/i.test(r.m.slice(pre.length))));
  if (!rest && pre) return { dim: null, pre, rows: load().SPEC_DATA.filter(inPre) };
  const dim = parse(rest);
  return dim.kind === "dim" ? { dim, pre, rows: search(dim).filter(inPre) } : null;
}

function search(query) {
  const { SPEC_DATA } = load();
  const near = (v, x) => x === null || (v !== null && v !== undefined && Math.abs(v - x) < TOLERANCE);
  const offD = (r) => [[r.d, query.d], [r.D, query.D]].reduce((n, [v, x]) => n + (v == null || x == null ? 0 : Math.abs(v - x)), 0);
  const offH = (r) => (query.h == null || r.h == null ? 0 : Math.min(...load().specHs(r).map((v) => Math.abs(v - query.h))));
  if (query.kind === "dim") {
    return SPEC_DATA.filter((r) => near(r.d, query.d) && near(r.D, query.D) && (near(r.h, query.h) || load().specHs(r).some((v) => near(v, query.h))))
      .sort((a, b) => groupRank(a) - groupRank(b) || offD(a) + offH(a) - offD(b) - offH(b)); // 같은 분류 안에서는 치수가 더 가까운 것부터
  }
  const q = norm(query.q);
  if (!q) return [];
  const hits = SPEC_DATA.filter((r) => norm(r.m).includes(q));
  // 정확히 같은 형번 → 앞부분 일치 → 나머지 순
  // 띄어쓰기만 다른 똑같은 표기(R14ZZ)를 정규화로만 같은 표기(R1-4ZZ)보다 앞에
  const lit = (s) => String(s || "").toUpperCase().replace(/\s+/g, "");
  const rank = (r) => (lit(r.m) === lit(query.q) || String(r.m).split(" · ").some((t) => lit(t) === lit(query.q)) ? -1 : isName(r, q) ? 0 : names(r).some((x) => x.startsWith(q)) ? 1 : 2);
  return hits.sort((a, b) => rank(a) - rank(b) || groupRank(a) - groupRank(b));
}

// "2548"처럼 숫자를 붙여 쓴 치수 — 나눠 볼 수 있는 모든 경우(25×48, 25×52×8 …) 중 등록 규격이 있는 것만
function splitDims(s) {
  const ok = (p) => p !== "" && !/^0\d/.test(p);
  const out = [];
  for (let i = 1; i < s.length; i++) {
    const a = s.slice(0, i), b = s.slice(i);
    if (ok(a) && ok(b) && +a < +b) out.push({ kind: "dim", d: +a, D: +b, h: null });
    for (let j = i + 1; j < s.length; j++) {
      const c = s.slice(i, j), e = s.slice(j);
      if (ok(a) && ok(c) && ok(e) && +a < +c && +e < +c) out.push({ kind: "dim", d: +a, D: +c, h: +e });
    }
  }
  return out.map((q) => ({ q, rows: dedupe(search(q)) })).filter((x) => x.rows.length);
}
const dimLabel = (q) => [q.d, q.D, q.h].filter((v) => v !== null).join("×");

// 치수·형태가 같은 규격은 한 번만 — 홈페이지 규격 검색과 같은 규칙(spec-data.js의 specDedupe)
const dedupe = (rows) => load().specDedupe(rows);

// 양식에 넣을 품번 표기 — 기호(○ 등)는 빼고, 오일씰은 "오일씰 TC 25×52×10"처럼
function cardName(r) {
  // "FUN05SC · … (= FU05SC · …)"처럼 옛 표기를 함께 적은 형번은 카드 제목에서 뒤쪽을 떼고 설명에 따로 보여 줌
  const m = String(r.m).replace(/[○●△⬠★☆◎]/g, "").replace(/\s*\(=.*\)\s*$/, "").replace(/\s+/g, " ").trim();
  return (r.c === "오일씰" && !/^오일씰/.test(m) ? "오일씰 " : "") + m;
}

// 볼 베어링은 같은 형번이라도 실드 형식(개방·ZZ·DD)이 달라서, 견적·발주 양식 안내에 형식을 적도록 알려 줌
const SHIELD_CATS = { "깊은 홈 볼 베어링": 1, "미니어처 볼 베어링": 1 };
// 실드·실 표기(메이커별): 철판 Z·ZZ / 고무 D·DD(국산), DU·DDU·V·VV(NSK), LU·LLU·LB·LLB·LH·LLH(NTN), RS·2RS(공통), NSE·2NSE(NACHI)
const hasShield = (m) => /(ZZ|2Z|Z|DDU|DU|DD|D|VV|V|LLU|LU|LLB|LB|LLH|LH|2RS\w*|RS|2RU|RU|2NSE|NSE)$/i.test(m.replace(/\s+/g, ""));
const needsShield = (r) => SHIELD_CATS[r.c] && !hasShield(String(r.m));
// 양식에 들어갈 품번이 실드 표기 없는 볼 베어링 형번인지 (예: "6205" → true, "6205ZZ" → false)
function shieldItem(item) {
  if (!item) return false;
  const n = norm(item);
  return load().SPEC_DATA.some((r) => isName(r, n) && needsShield(r));
}

// 손님 말에 들어 있는 품목 이름 → [찾을 때 뗄 말, 분류(r.c) 조건, 안내용 이름, (품목 이름만 왔을 때 찾을 말)]
const CATEGORY_WORDS = [
  [/스러스트|thrust/i, /스러스트/, "스러스트 베어링"],
  [/스테인리스\s*(?:롤러\s*)?체인|스텐\s*체인/i, /스테인리스 롤러 체인/, "스테인리스 롤러 체인"],
  [/(?:롤러\s*)?체인|roller\s*chains?|chains?/i, /체인/, "체인"],
  [/컴팩트\s*씰|콤팩트\s*씰|compact\s*seals?/i, /컴팩트 씰/, "컴팩트 씰"],
  [/쿼드\s*링|X\s*-?\s*링|X-?rings?|quad\s*-?\s*rings?/i, /쿼드링/, "쿼드링(X링)"],
  [/웨어\s*링|웨어\s*밴드|밴드\s*웨어링|wear\s*-?\s*rings?|가이드\s*링/i, /웨어링/, "웨어링"],
  [/그랜드\s*패킹|글랜드\s*패킹|gland\s*-?\s*packings?|편조\s*패킹|braided\s*packings?/i, /그랜드 패킹/, "그랜드 패킹", "그랜드 패킹"],
  // "오일씰 30 52 7"·"리데나 30 52 7" — 같은 치수의 베어링 등은 빼고 오일씰(막힘 리데나 포함)만
  // (뒤에서 '리데나'를 먼저 떼므로 '막힘'만 남아도 분류어로 뗌)
  [/막힘(?:\s*리데나)?|엔드\s*캡|end\s*-?\s*caps?/i, /막힘 리데나/, "막힘 리데나(엔드캡)"],
  [/오일\s*씰|리데나|oil\s*-?\s*seals?/i, /^오일씰$|리데나/, "오일씰"],
  [/E\s*링|이\s*링|E형\s*멈춤\s*링/i, /E형 멈춤링/, "E형 멈춤링"],
  [/C형\s*멈춤\s*링|스냅\s*링|멈춤\s*링|C\s*링|씨\s*링|스톱\s*링/i, /멈춤링|스냅링|스톱링/, "스냅링·멈춤링"],
  [/줄\s*오링|줄\s*O\s*링|오링\s*코드|o-?ring\s*cords?/i, /줄오링/, "줄오링", "줄오링"],
  [/오링|O\s*링|o-?ring/i, /오링/, "오링"],
  [/스프링\s*핀|핀/, /핀/, "핀"],
  [/로크\s*너트|록\s*너트|너트/, /너트/, "너트"],
  [/와셔|와샤/, /와셔/, "와셔"],
  [/반달\s*키|사각\s*키|라운드\s*키|키\s*홈|(^|\s)키(?=\s|\d|$)/, /키/, "키"],
  [/금형\s*스프링|접시\s*스프링|스프링/, /스프링/, "스프링"],
  [/부쉬|부시|부싱/, /부쉬|부시|부싱/, "부시"],
  [/하우징/, /하우징/, "하우징"],
];

// 형번 뒤에 붙는 실드·틈새 표기(6205ZZ, 6205-2RS, 6205 C3 …)를 떼어 기본 형번을 찾음
// (리니어 부시: UU 양쪽 실, U 한쪽 실, OP 개방형, AJ 조정형 — LM20UU, LM20U, LM20UU-OP, LMF20LUU)
const stripSuffix = (q) => load().specStripSuffix(q);

// 정확히 맞는 규격이 없을 때 가까운 규격(치수는 차이가 작은 순, 형번은 앞부분이 많이 같은 순)
function approx(query) {
  const { SPEC_DATA } = load();
  if (query.kind === "dim") {
    const rel = (v, x) => (x === null ? 0 : v === null || v === undefined ? 9 : Math.abs(v - x) / Math.max(x, 1));
    return dedupe(SPEC_DATA.filter((r) => r.d != null && r.D != null)
      .map((r) => ({ r, s: rel(r.d, query.d) + rel(r.D, query.D) + Math.min(rel(r.h, query.h), ...load().specHs(r).map((v) => rel(v, query.h))) }))
      .filter((x) => x.s < 0.6)
      .sort((a, b) => a.s - b.s || groupRank(a.r) - groupRank(b.r))
      .slice(0, 40).map((x) => x.r));
  }
  const q = norm(query.q);
  const common = (m) => { let i = 0; while (i < m.length && i < q.length && m[i] === q[i]) i++; return i; };
  return dedupe(SPEC_DATA.map((r) => ({ r, n: norm(r.m), c: common(norm(r.m)) }))
    .filter((x) => x.c >= Math.max(2, Math.ceil(q.length * 0.5)))
    .sort((a, b) => b.c - a.c || Math.abs(a.n.length - q.length) - Math.abs(b.n.length - q.length) || groupRank(a.r) - groupRank(b.r))
    .slice(0, 40).map((x) => x.r));
}

function searchUrl(query) {
  const p = new URLSearchParams();
  if (query.kind === "dim") {
    p.set("d", query.d);
    p.set("D", query.D);
    if (query.h !== null) p.set("h", query.h);
  } else p.set("name", query.q);
  return SITE + "index.html?" + p.toString() + "#finder";
}

const QUICK = [
  { label: "처음으로", action: "message", messageText: "처음" },
  { label: "규격 검색 방법", action: "message", messageText: "도움말" },
  { label: "자주 하는 질문", action: "message", messageText: "자주 하는 질문" },
];

// outputs 배열, 또는 { outputs, quick }(바로가기 버튼을 바꿀 때)
function reply(x) {
  const outputs = Array.isArray(x) ? x : x.outputs;
  const quick = Array.isArray(x) ? QUICK : x.quick;
  return { version: "2.0", template: { outputs, quickReplies: quick } };
}
const text = (t) => ({ simpleText: { text: t } });

const HELP =
  "SWS TECH 규격 검색 챗봇입니다.\n\n" +
  "■ 형번으로 찾기\n예) 6205, UC205, NK8/12\n\n" +
  "■ 치수로 찾기 (내경 외경 두께)\n예) 25 52 15  또는  25*52\n\n" +
  "찾는 규격이 없으면 '견적 문의'를 눌러 주세요.";

// 첫인사 — 오픈빌더 "웰컴 블록"(채팅방에 처음 들어왔을 때)에서 보냄
const WELCOME =
  "안녕하세요, SWS TECH입니다 😊\n" +
  "베어링·오일씰·키·스냅링 등 규격을 바로 찾아드려요.\n\n" +
  "■ 형번으로 찾기\n예) 6205, UC205, NK8/12\n\n" +
  "■ 치수로 찾기 (내경 외경 두께)\n예) 25 52 15\n\n" +
  "견적이나 상담은 아래 '견적 문의' 버튼을 눌러 주세요.";

// ── 견적·발주 양식: 손님이 길게 눌러 복사 → 채워서 보내면 메일(FormSubmit, 홈페이지 견적문의와 같은 받는 주소)로 접수
const FORMS = {
  quote: {
    tag: "[견적 문의서]",
    name: "견적 문의서",
    fields: ["회사명/담당자", "품번/규격", "수량", "비고"],
    required: ["회사명/담당자", "품번/규격"],
  },
  order: {
    tag: "[발주서]",
    name: "발주서",
    fields: ["회사명/담당자", "연락처", "품번/규격", "수량", "희망 납기", "비고"],
    required: ["회사명/담당자", "연락처", "품번/규격"],
  },
};

// 같은 치수·형번이라도 형식이 여러 가지인 품목 — 카드에서 묻지 않고, 양식 안내에서 비고에 적도록 알려 줌
function formNote(item) {
  const t = (item || "").replace(/\s+/g, "");
  if (/^오일씰/.test(t)) {
    return "※ 오일씰은 같은 치수라도 형식(립·스프링·외주 구조)이 여러 가지예요. 사용 중인 제품의 형식이나 품번을 아시면 비고에 적어 주세요. 모르시면 담당자가 확인해 맞는 형식을 안내드려요.";
  }
  // 볼 베어링(실드 표기 없는 형번)
  if (shieldItem(item)) {
    return "※ 볼 베어링은 실드 형식에 따라 품번이 달라요. 비고에 OPEN(개방형)·Z/ZZ(한쪽/양쪽 철판 실드)·D/DD(한쪽/양쪽 고무 실) 중 필요한 형식을 적어 주세요. 메이커 표기(NTN LU·LLU, NSK DU·DDU, 2RS 등)로 적으셔도 돼요. 모르시면 담당자가 확인해 안내드려요.";
  }
  // 리니어 부시(LM·LMF·LMK·LMH, 실 표기 없음)
  if (/^LM[FKH]?\d/i.test(t) && !/\d+L?(UU|U|OP|AJ)/i.test(t)) {
    return "※ 리니어 부시는 실 형식에 따라 품번이 달라요. 비고에 OPEN(실 없음)·UU(양쪽 고무 실)·U(한쪽 고무 실) 중 필요한 형식을 적어 주세요. 모르시면 담당자가 확인해 안내드려요.";
  }
  return "";
}

function formIntro(form, item, qty) {
  const note = formNote(item);
  return [
    text(
      `${form.name} 양식이에요.\n` +
      "아래 말풍선을 길게 눌러 복사한 뒤 내용을 채워서 이 채팅방에 보내 주세요.\n\n" +
      "품목이 여러 개면 품번/규격 칸에 '6205 10개, 6206 5개'처럼 이어서 적으시면 돼요." +
      (note ? "\n\n" + note : "")
    ),
    // 말풍선에는 ':' 없이 "항목 이름 + 띄어쓰기"만 — 손님은 이름 뒤에 바로 내용을 적으면 됨
    text(form.tag + "\n" + form.fields.map((f) => f + " " + ((f === "품번/규격" && item) || (f === "수량" && qty) || "")).join("\n")),
  ];
}

// 양식을 채워 보낸 메시지인지 확인하고 항목별로 나눔
function parseForm(u) {
  const form = Object.values(FORMS).find((f) => u.startsWith(f.tag));
  if (!form) return null;
  const values = {};
  // "회사명/담당자: 홍길동", "회사명/담당자 홍길동", "회사명/담당자홍길동" 모두 인식(':' 없어도 됨)
  const fields = form.fields.slice().sort((a, b) => b.length - a.length);
  for (const line of u.split(/\r?\n/).slice(1)) {
    const t = line.trim();
    const f = fields.find((name) => t.replace(/\s+/g, "").startsWith(name.replace(/\s+/g, "")));
    if (f) {
      // 항목 이름 글자 수만큼(공백 무시) 앞에서 떼고 나머지를 값으로
      let i = 0, k = 0;
      const key = f.replace(/\s+/g, "");
      while (i < t.length && k < key.length) { if (!/\s/.test(t[i])) k++; i++; }
      values[f] = t.slice(i).replace(/^[\s:：\-=]+/, "").trim();
      continue;
    }
    const m = t.match(/^([^:：]+)[:：]\s*(.*)$/);
    if (m) values[m[1].trim()] = m[2].trim();
  }
  const missing = form.required.filter((k) => !values[k]);
  return { form, values, missing };
}

async function sendFormMail(parsed, userId) {
  const { form, values } = parsed;
  const now = new Date(Date.now() + 9 * 3600 * 1000); // 한국 시간
  const stamp = now.toISOString().slice(0, 16).replace("T", " ");
  const docNo = (form === FORMS.order ? "O-" : "Q-") + stamp.replace(/[-: ]/g, "").slice(0, 12);
  const payload = {
    _subject: `[SWS 카카오톡] ${form.name} - ${values["회사명/담당자"] || values["회사명"] || values["담당자"] || "손님"}`,
    _template: "table",
    _captcha: "false",
    "문서 구분": form.name + " (카카오톡 챗봇 접수)",
    "문서번호": docNo,
    "접수일시": stamp,
  };
  form.fields.forEach((f) => (payload[f] = values[f] || "-"));
  // 손님이 양식에 "이메일: …" 줄을 직접 덧붙였으면 메일 답장 주소로
  if (values["이메일"] || values["이메일(세금계산서)"]) payload._replyto = values["이메일"] || values["이메일(세금계산서)"];
  payload["카카오 사용자 ID"] = userId || "-";
  const { ok } = await postMail(payload);
  return { ok, docNo };
}

async function postMail(payload) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500); // 카카오는 5초 안에 답해야 함
  try {
    const r = await fetch(FORMSUBMIT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Referer: SITE + "board.html", Origin: new URL(SITE).origin },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const res = await r.json().catch(() => ({}));
    return { ok: r.ok && String(res.success) === "true" };
  } catch (e) {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

// 손님이 채팅방에 사진·파일을 보내면(카카오가 주소로 전달) 챗봇은 받지 않고 1:1 상담으로 안내
function isImage(u) {
  return /^https?:\/\/\S+$/i.test(u) && /(kakaocdn|kakao\.com|\.(jpe?g|png|gif|webp|heic|pdf)(\?|$))/i.test(u);
}

// 영업시간(평일 09:00~18:00, 한국 시간) 밖이면 안내 한 줄
// 공휴일(평일에 걸린 날만, 대체공휴일 포함) — 해마다 인사혁신처 공휴일 발표에 맞춰 추가
const HOLIDAYS = {
  "2026-01-01": "신정", "2026-02-16": "설날 연휴", "2026-02-17": "설날", "2026-02-18": "설날 연휴",
  "2026-03-02": "삼일절 대체공휴일", "2026-05-01": "노동절", "2026-05-05": "어린이날", "2026-05-25": "부처님오신날 대체공휴일",
  "2026-06-03": "지방선거일", "2026-07-17": "제헌절", "2026-08-17": "광복절 대체공휴일",
  "2026-09-24": "추석 연휴", "2026-09-25": "추석", "2026-10-05": "개천절 대체공휴일", "2026-10-09": "한글날", "2026-12-25": "성탄절",
  "2027-01-01": "신정", "2027-02-08": "설날 연휴", "2027-02-09": "설날 대체공휴일", "2027-03-01": "삼일절",
  "2027-05-03": "노동절 대체공휴일", "2027-05-05": "어린이날", "2027-05-13": "부처님오신날", "2027-07-19": "제헌절 대체공휴일",
  "2027-08-16": "광복절 대체공휴일", "2027-09-14": "추석 연휴", "2027-09-15": "추석", "2027-09-16": "추석 연휴",
  "2027-10-04": "개천절 대체공휴일", "2027-10-11": "한글날 대체공휴일", "2027-12-27": "성탄절 대체공휴일",
};

function closedNote() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const day = now.getUTCDay();
  const h = now.getUTCHours();
  const holiday = HOLIDAYS[now.toISOString().slice(0, 10)];
  if (holiday) return `\n\n오늘은 휴무일(${holiday})이에요. 다음 영업일 오전부터 순서대로 답변드릴게요.`;
  if (day >= 1 && day <= 5 && h >= 9 && h < 18) return "";
  return "\n\n지금은 영업시간(평일 09:00~18:00)이 아니에요. 다음 영업일 오전부터 순서대로 답변드릴게요.";
}

async function submitForm(parsed, userId) {
  const { form, missing, values } = parsed;
  if (missing.length) {
    return reply([text(`${form.name}에 ${missing.map((m) => "'" + m + "'").join(", ")} 항목이 비어 있어요.\n채워서 다시 보내 주세요.`)]);
  }
  const { ok, docNo } = await sendFormMail(parsed, userId);
  if (ok && form === FORMS.quote) {
    // 견적 접수 안내에 [발주하기] — 견적서를 받은 뒤 이 버튼으로 같은 품번·수량이 채워진 발주서를 바로 열 수 있음
    const item = values["품번/규격"];
    const qty = values["수량"];
    return reply([{
      textCard: {
        title: `견적 문의서가 접수되었어요`,
        description: (`접수번호 ${docNo}\n담당자가 확인 후 이 카카오톡으로 견적서를 보내드릴게요.\n견적서를 받고 주문하실 때 아래 [발주하기]를 눌러 주세요.` + closedNote()).slice(0, 400),
        buttons: [
          { action: "message", label: "발주하기", messageText: "발주 문의: " + item + (qty ? " | 수량 " + qty : "") },
          { action: "phone", label: "전화 문의", phoneNumber: PHONE },
        ],
      },
    }]);
  }
  if (ok) {
    return reply([text(`${form.name}가 접수되었어요. (접수번호 ${docNo})\n${values["연락처"] ? "담당자가 확인 후 적어 주신 연락처로 빠르게 회신드릴게요." : "담당자가 확인 후 이 카카오톡으로 빠르게 회신드릴게요."}\n급하시면 ${PHONE}으로 전화 주세요.` +
      closedNote())]);
  }
  return reply([{
    textCard: {
      title: "자동 접수가 되지 않았어요",
      description: `일시적인 문제로 ${form.name}를 메일로 전달하지 못했어요.\n번거로우시겠지만 전화 또는 카톡 상담으로 알려 주세요.`,
      buttons: [
        { action: "phone", label: "전화 상담", phoneNumber: PHONE },
        { action: "message", label: "카톡 상담", messageText: "카톡 상담" },
      ],
    },
  }]);
}

// ── 상담: 카톡 상담 / 전화 상담
const KAKAO_CONSULT =
  "카톡 상담은 채팅 입력창 아래의 '상담 연결' 버튼을 누르면 담당자와 1:1 대화로 연결돼요.\n" +
  "연결된 뒤 문의 내용을 남겨 주시면 확인 후 답변드릴게요.";
function consult() {
  return [{
    textCard: {
      title: "상담 방법을 선택해 주세요",
      description: `• 카톡 상담: 담당자와 1:1 채팅\n• 전화 상담: ${PHONE}` + closedNote(),
      buttons: [
        { action: "message", label: "카톡 상담", messageText: "카톡 상담" },
        { action: "phone", label: "전화 상담", phoneNumber: PHONE },
      ],
    },
  }];
}

// ── 자주 하는 질문 (질문·답변 내용은 _faq-data.js)
// 자주 하는 질문: 챗봇에서는 답하지 않고 홈페이지 FAQ의 두 탭으로 바로 보냄
// (챗봇은 견적·발주·규격 찾기만 맡음)
function faqMenu() {
  return {
    outputs: [{
      textCard: {
        title: "자주 하는 질문",
        description: "자주 하는 질문은 홈페이지에서 보실 수 있어요.\n\n" +
          "■ 자주 하는 문의 — 회사 안내·견적·주문·결제·배송·반품\n" +
          "■ 제품 문의 — 품목별 질문",
        buttons: [
          { action: "webLink", label: "자주 하는 문의", webLinkUrl: SITE + "faq.html#common" },
          { action: "webLink", label: "제품 문의", webLinkUrl: SITE + "faq.html#product" },
        ],
      },
    }],
    quick: [QUICK[0], QUICK[1]],
  };
}

// 직접 적은 질문("반품 되나요?", "영업시간" 등)이면 홈페이지 FAQ로 안내
const FREE_FAQ = [
  /주문\s*제작|제작\s*(되|가능|해)|샘플/,
  /반품|교환|환불/,
  /성적서|인증서|정품/,
  /결제|카드|계좌|입금|세금\s*계산서|현금\s*영수증/,
  /배송|택배|배달|퀵|화물/,
  /방문|직접\s*(받|가지|가서|사러)|수령|픽업/,
  /할인|낱개|소량|(한|1)\s*개만/,
  /영업\s*시간|운영\s*시간|몇\s*시|휴무|쉬는\s*날|주말|토요일|일요일|공휴일/,
  /견적.*(언제|얼마나|오래)|(언제|얼마나).*견적/,
  /카탈로그|카다록|카달로그/,
  /납기|재고|가격|단가/,
  /브랜드|메이커|어떤\s*제품|취급/,
];

function answer(utterance, blockName) {
  const u = (utterance || "").trim();
  if (/웰컴|welcome/i.test(blockName || "")) return reply([text(WELCOME)]);
  // 인사·메뉴 요청은 첫인사와 같은 안내로(이미 대화한 적 있는 손님은 웰컴 블록이 다시 나오지 않음)
  if (!u || /^(안녕|하이|시작|처음|메뉴|hi|hello)/i.test(u)) return reply([text(WELCOME)]);
  if (/^(도움말|사용법|규격 ?검색 ?방법)/.test(u)) return reply([text(HELP)]);
  // 예전 FAQ 버튼·분류 이름이나 직접 적은 질문("반품 되나요?", "영업시간")도 홈페이지 FAQ로 안내
  // — 숫자가 있으면 형번 검색이 우선
  const qkey = u.replace(/\s+/g, "").replace(/^Q\.?/, "");
  const isFaqQ = OLD_FAQ_QUESTIONS.some((q) => q.replace(/\s+/g, "") === qkey);
  if (isFaqQ || /^(일반\s*질문|구매\s*·?\s*배송(\s*질문)?|제품\s*(질문|FAQ|문의|관련\s*질문)(\s*\d|\s*[:：].*)?|자주\s*하는\s*문의)$/i.test(u)) return reply(faqMenu());
  if (!/\d/.test(u) && FREE_FAQ.some((re) => re.test(u))) return reply(faqMenu());
  // 채팅방 하단 메뉴 [규격&품번] 등 — 숫자 없이 "규격/품번/형번/검색"만 오면 입력 안내
  if (!/\d/.test(u) && /규격|품번|형번|검색/.test(u)) {
    return reply([text(
      "찾으시는 형번이나 치수를 입력해 주세요.\n\n" +
      "■ 형번\n예) 6205, UC205, NK8/12\n\n" +
      "■ 치수 (내경 외경 두께)\n예) 25 52 15  또는  25*52"
    )]);
  }
  // "근사치: 25 48" — 정확한 규격이 없을 때 가까운 규격 보여주기
  const near = u.match(/^근사치\s*[:：]\s*(.+)$/);
  if (near) {
    const nq = near[1].trim();
    return showResults(approx(parse(nq)), parse(nq), `'${nq}'에 정확히 맞는 규격은 없어서 가까운 규격을 보여드려요.\n`, nq, true);
  }
  // 규격 카드의 [견적 문의]/[발주 문의] 버튼 → 품번이 채워진 양식
  const pick = u.match(/^(견적|발주)\s*문의\s*[:：]\s*(.+)$/);
  if (pick) {
    // "발주 문의: 6205 | 수량 10" — 견적 접수 후 [발주하기] 버튼은 수량까지 넘김
    const [item, qty] = pick[2].split(/\s*\|\s*수량\s*/);
    return reply(formIntro(pick[1] === "발주" ? FORMS.order : FORMS.quote, item.trim(), qty && qty.trim()));
  }
  const compact = u.replace(/\s+/g, "");
  // 숫자 없이 "발주…"·"견적…"으로 시작하면 양식 안내(메뉴 오타 "발주문화" 등도 허용)
  if (!/\d/.test(compact) && /^(발주|주문)/.test(compact)) return reply(formIntro(FORMS.order));
  if ((!/\d/.test(compact) && /^견적/.test(compact)) || /^문의(하기)?$/.test(compact)) return reply(formIntro(FORMS.quote));
  if (/^카톡상담$/.test(compact)) return reply([text(KAKAO_CONSULT + closedNote())]);
  if (/^(고객)?(상담|상담문의|상담하기|전화상담)$/.test(compact)) return reply(consult());
  if (/^(FAQ|자주(하는|묻는)질문)$/i.test(compact)) return reply(faqMenu());
  if (/연락처|전화|위치|주소|오시는|팩스/.test(u)) {
    return reply([{
      textCard: {
        title: "SWS TECH 연락처",
        description: `TEL ${PHONE} · FAX ${FAX}\n${ADDRESS}`,
        buttons: [
          { action: "phone", label: "전화 걸기", phoneNumber: PHONE },
          { action: "webLink", label: "찾아오시는 길", webLinkUrl: SITE + "introduce.html#directions" },
        ],
      },
    }]);
  }

  // 인사·대답·잡담(숫자·영문 없음)은 검색하지 않고 안내
  if (/감사|고맙|수고/.test(u) && !/\d/.test(u)) {
    return reply([text("감사합니다 😊\n더 필요하신 규격이 있으면 형번이나 치수를 보내 주세요.")]);
  }
  // "6205 10개", "베어링 6205 재고 있나요?", "SKF 6205", "내경 25 외경 52", "25 52 15mm"처럼
  // 붙은 말·수량·브랜드·단위는 떼고 검색 (수량은 견적·발주 양식에 채워 줌)
  // 품목 이름이 함께 오면("스냅링 20", "오링 P20", "E링 5") 그 분류 안에서 찾음
  const cat = CATEGORY_WORDS.find(([re]) => re.test(u)) || (/^\s*씰\s*\d/.test(u) ? [/씰/, /^오일씰$|리데나|더스트/, "씰"] : undefined);
  // 예전 카탈로그 표기(아답타·와샤·숫TP 등)를 지금 표기로 바꿔서 찾음
  let work = load().specAlias(u).replace(/[^\p{L}\p{N}\s\-\/.*×"'()#+,~]/gu, " ").replace(/(\d)\s*(mm|㎜)/gi, "$1");
  // "줄오링 3"은 아래에서 '오링'만 떼면 '줄 3'이 되므로 분류어를 먼저 뗌
  if (cat && cat[2] === "줄오링") work = work.replace(cat[0], " ");
  let qty = null;
  const qm = work.match(/(\d+)\s*(개|ea|pcs|세트|set|박스|box|본|롤)(?![a-z])/i);
  if (qm) { qty = qm[1] + qm[2]; work = work.replace(qm[0], " "); }
  work = work.replace(/(규격|품번|형번|치수|사이즈|검색|견적|발주|주문|문의(?:드립니다|드려요)?|찾아\s*줘|찾아\s*주세요|알려\s*줘|알려\s*주세요|부탁(?:드립니다|드려요|합니다|해요)?|해\s*주세요|주세요|있어요|있나요|있습니까|있을까요|재고|가격|단가|얼마(?:예요|인가요|에요)?|필요(?:합니다|해요)?|구매|구입|요청|혹시|수량|내경|외경|두께|폭|높이|볼\s*베어링|베어링|오일\s*씰|리데나|오링|O링|유니트|유닛|\?|!)/gi, " ");
  work = work.replace(/(^|\s)(NACHI|SKF|NSK|NTN|FAG|KOYO|JTEKT|NMB|IKO|THK|TIMKEN|INA|KBC|JIB|WBC|IBC|TYB|ILJIN|ASAHI|FYH|EZO|KYK|JNS|ISC|NOK|일진|나치|bearings?|oil\s*seals?|seals?|o-?rings?|price|stock|please|quote|order|need|want|qty)(?=\s|$)/gi, " ");
  // 분류 이름(스냅링·멈춤링·E링·키·핀 …)도 검색어에서는 뗌 — 위에서 분류로 따로 걸러 줌
  if (cat) work = work.replace(cat[0], " ");
  work = work.replace(/\s+/g, " ").trim();
  // 품목 이름만 보낸 경우(분류어를 떼면 빈 검색어) — 분류에 네 번째 값이 있으면 그 품목 전체를 찾음
  const catAll = !work && cat && cat[3];
  if (catAll) work = cat[3];
  // "25-52-15"처럼 숫자만 '-'로 이은 것은 치수
  if (/^\d+(\.\d+)?(\s*-\s*\d+(\.\d+)?){1,2}$/.test(work)) work = work.replace(/\s*-\s*/g, " ");
  if (!catAll && (!work || !/[0-9a-z]/i.test(work) || work.replace(/\s+/g, "").length < 2 && !/^\d$/.test(work))) {
    return reply([text("찾으시는 형번이나 치수를 보내 주시면 바로 찾아드려요.\n예) 6205, UC205, 25 52 15\n\n담당자와 대화하시려면 채팅 입력창 아래 '상담 연결'을 눌러 주세요." + closedNote())]);
  }
  // "25 37 6/6.5", "TC 25-37-6/6.5", "GA 10 16 3/4.5"처럼 두께를 두 값으로 적은 규격은 바로 그 규격으로
  const two = dedupe(load().specTwoThick(load().SPEC_DATA, /씰|리데나|seal/i.test(u) && !/[A-Za-z]/.test(work) ? "씰 " + work : work));
  if (two.length) {
    const st = (work.match(SEAL_TYPE_RE) || ["", ""])[1].toUpperCase();
    const nm = cardName(two[0]), tt = st && two[0].c === "오일씰" ? { base: nm, full: nm.replace("오일씰 ", "오일씰 " + st + " ") } : null;
    return showResults(two, { kind: "model", q: work }, tt ? `${nm} 규격이 있어요. 견적·발주 양식에는 ${st} 형식으로 들어가요.\n` : "", work, false, tt, qty);
  }
  const pack = packQuery(u.replace(/(\d)\s*(mm|㎜)/gi, "$1").replace(qm ? qm[0] : "", " ").trim()) || packQuery(work);
  if (pack && pack.rows.length) return showResults(dedupe(pack.rows), pack.dim || { kind: "model", q: pack.pre }, "", pack.pre ? work : u, false, null, qty);
  // "TC 25*52*7"처럼 오일씰 형식 + 치수 — 홈페이지 오일씰 표는 형식 구분이 없으므로 형식은 떼고 오일씰 안에서 치수로 찾고,
  // 견적·발주 양식에는 손님이 적은 형식을 그대로 넣음
  let sealType = null;
  const sm = work.match(SEAL_TYPE_RE);
  if (sm && /^\d+(\.\d+)?([\s×xX*]+\d+(\.\d+)?){1,2}(\/\d+(\.\d+)?)?$/.test(work.slice(sm[0].length).trim())) {
    sealType = sm[1].toUpperCase();
    work = work.slice(sm[0].length).trim();
  }
  const cleaned = work;
  let query = parse(cleaned);
  let rows = dedupe(search(query));
  if (sealType) rows = rows.filter((r) => /^oilseal/.test(r.p));
  let note = "";
  // 숫자만 붙여 쓴 경우: 그 숫자로 시작하는 형번이 없으면 치수로 나눠서 찾아봄 (2548 → 25×48)
  if (query.kind === "model" && /^\d{3,8}$/.test(cleaned) && !rows.some((r) => names(r).some((x) => x.startsWith(cleaned)))) {
    const tries = splitDims(cleaned);
    if (tries.length === 1) {
      ({ q: query, rows } = tries[0]);
      note = `'${cleaned}'에 맞는 형번이 없어서 ${dimLabel(query)} 치수로 찾았어요.\n`;
    } else if (tries.length > 1) {
      return reply({
        outputs: [text(`'${cleaned}'에 맞는 형번이 없어요. 어떤 치수를 찾으세요?\n다음부터는 '25 48'처럼 띄어 쓰면 바로 찾을 수 있어요.`)],
        quick: [...tries.slice(0, 9).map((x) => ({ label: dimLabel(x.q) + ` (${x.rows.length}건)`, action: "message", messageText: dimLabel(x.q) })), QUICK[0]],
      });
    }
  }
  // 분류 이름이 있었으면 그 분류 결과만 — 없으면 "스냅링 20"처럼 숫자를 그 분류의 호칭(축·구멍 지름)이나 형번 숫자로 찾음
  if (cat) {
    if (/^\d+(\.\d+)?$/.test(cleaned)) {
      // 숫자 하나: 호칭(d)이 같거나 형번에 그 숫자가 따로 들어간 것만 (20 → S-20, R-20 / 120·200은 제외)
      const n = Number(cleaned);
      const numRe = new RegExp(`(^|[^0-9.])${cleaned.replace(".", "\\.")}([^0-9.]|$)`);
      rows = dedupe(load().SPEC_DATA.filter((r) => cat[1].test(r.c) && ((r.d != null && Math.abs(r.d - n) < 0.01) || numRe.test(r.m))))
        .sort((a, b) => groupRank(a) - groupRank(b));
      if (rows.length) note = `${cat[2]} 중 ${cleaned} 규격을 찾았어요.\n`;
      query = { kind: "model", q: cleaned };
    } else {
      let inCat = rows.filter((r) => cat[1].test(r.c));
      // "반달키 3*10"처럼 치수가 그 분류의 호칭(형번)인 경우 — 형번으로 다시 찾음
      if (!inCat.length && query.kind === "dim") {
        inCat = dedupe(search({ kind: "model", q: dimLabel(query) })).filter((r) => cat[1].test(r.c) && norm(r.m).startsWith(norm(dimLabel(query))));
      }
      if (inCat.length) rows = inCat;
    }
  }
  // "6205 6206 6207"처럼 여러 형번을 한 번에 보내면 형번마다 찾아서 모아 보여줌
  // (숫자만 여러 개면 치수로 먼저 찾고, 치수로 없을 때 형번 여러 개로 봄)
  if (!rows.length && !(pack && pack.pre) && cleaned.split(/[\s,]+/).filter(Boolean).length > 1) {
    const parts = cleaned.split(/[\s,]+/).filter((p) => p.length >= 2);
    const found = parts.flatMap((p) => {
      const q = norm(p);
      return dedupe(search({ kind: "model", q: p })).filter((r) => isName(r, q)).slice(0, 2);
    });
    if (found.length) { rows = found; query = { kind: "model", q: cleaned }; note = `보내 주신 형번 ${parts.length}개 중 등록된 규격을 모았어요.\n`; }
  }
  // "6205ZZ", "6205-2RS"처럼 실드·틈새 표기가 붙어 정확한 형번이 없으면 표기를 떼고 기본 형번으로 찾음
  let typed = null;
  // 미니어처 플랜지형(F681ZZ · MF63 · LF-630 · FL693)·실드형(681ZZ) → 기본 줄, 두께 B1 (홈페이지 규격 찾기와 같은 규칙)
  // 글자 뒤 숫자의 앞자리 0은 무시하고 같은 형번으로 (E04 = ETW-4, AN2 = AN 02) — 홈페이지 규격 찾기와 같은 규칙
  if (query.kind === "model" && /[A-Za-z]/.test(cleaned) && !rows.some((r) => isName(r, norm(cleaned)))) {
    const lq = load().specLoose(norm(cleaned));
    const lr = load().SPEC_DATA.filter((r) => (!cat || cat[1].test(r.c)) && names(r).some((x) => load().specLoose(x) === lq));
    if (lr.length) rows = dedupe(lr);
  }
  let miniV = null;
  const litU = (x) => String(x || "").toUpperCase().replace(/\s+/g, "");
  if (query.kind === "model" && !rows.some((r) => [r.m, ...String(r.m).split(" · ")].some((t) => litU(t) === litU(cleaned)))) {
    miniV = load().specMiniVariant(load().SPEC_DATA, cleaned);
    if (miniV) rows = dedupe(miniV.concat(rows.filter((r) => isName(r, norm(cleaned)))));
  }
  if (query.kind === "model" && !miniV && !rows.some((r) => isName(r, norm(cleaned)))) {
    const st = stripSuffix(cleaned);
    if (st) {
      let baseRows = dedupe(search({ kind: "model", q: st.base })).filter((r) => isName(r, norm(st.base)));
      // 676ZZ → 676이 없으면 표의 NSK 표기 676A·681X처럼 끝에 A·X가 붙은 형번 (홈페이지 규격 찾기와 같은 규칙)
      if (!baseRows.length) baseRows = dedupe(search({ kind: "model", q: st.base })).filter((r) => isName(r, norm(st.base) + "A") || isName(r, norm(st.base) + "X"));
      if (baseRows.length) {
        rows = baseRows;
        typed = { base: st.base, full: cleaned.trim() };
        note = `'${cleaned}'에서 ${st.sfx} 표기를 떼고 ${st.base.trim()} 규격을 보여드려요. 견적·발주 양식에는 ${typed.full}로 들어가요.\n`;
      }
    }
  }
  // 메이커 고유 기호(7204BEP · 22210E · 23122CC/W33 · FAG6204 · 61804) → 기본 형번 (홈페이지 규격 찾기와 같은 규칙)
  if (query.kind === "model" && !miniV && !typed && !rows.some((r) => isName(r, norm(cleaned)))) {
    const mk = load().specMakerBase(load().SPEC_DATA, cleaned);
    if (mk) {
      rows = dedupe(mk.rows);
      typed = { base: mk.base, full: cleaned.trim() };
      note = (mk.sfx ? `'${cleaned}'에서 메이커 기호 ${mk.sfx}를 떼고 ${mk.base} 규격을 보여드려요.` : `'${cleaned}'는 ${mk.base}와 같은 규격이에요.`) + ` 견적·발주 양식에는 ${typed.full}로 들어가요.\n`;
    }
  }
  // 인발 슬리브: AH240/600 ↔ AHX240/600 처럼 X 유무만 다르게 적은 경우 (홈페이지 규격 찾기와 같은 규칙)
  if (query.kind === "model" && /^\s*AHX?\s*\d/i.test(cleaned) && !rows.some((r) => isName(r, norm(cleaned)))) {
    const sw = cleaned.replace(/^(\s*AH)(X?)/i, (m0, p, x) => p + (x ? "" : "X"));
    const swRows = dedupe(search({ kind: "model", q: sw })).filter((r) => isName(r, norm(sw)));
    if (swRows.length) { rows = swRows; query = { kind: "model", q: sw }; }
  }
  // 미니어처 볼 베어링처럼 메이커별 형번을 한 줄에 적은 표는 같은 줄의 다른 메이커 형번도 함께 (676A = MR106 = L-1060)
  if (query.kind === "model" && rows.length && !miniV) rows = dedupe(load().specSameSize(load().SPEC_DATA, rows));
  if (sealType && rows.length) {
    const r = rows[0], dims = `${r.d}×${r.D}×${load().specH(r)}`;
    typed = { base: `오일씰 ${dims}`, full: `오일씰 ${sealType} ${dims}` };
    note = `오일씰 ${dims} 규격이 있어요. 견적·발주 양식에는 ${sealType} 형식으로 들어가요.\n`;
  }
  // 형번 + 치수를 같이 쓴 것(SDR 60-68-6.5)·오일씰 치수를 붙여 쓴 것(리데나 40588)은 치수로 다시 찾음 — 홈페이지 규격 찾기와 같은 규칙
  if (!rows.length) {
    for (const s of [cleaned, u]) {
      const found = dedupe(load().specPackedSeal(load().SPEC_DATA, s));
      if (found.length) { rows = found; note = `'${u}'에 맞는 형번이 없어서 치수로 찾았어요.
`; break; }
    }
  }
  if (!rows.length) {
    // 정확한 규격이 없으면 가까운 규격을 보여줄지 묻고, 바로 견적 문의도 할 수 있게
    const hasNear = approx(query).length > 0;
    return reply({
      outputs: [text(`'${u}'에 맞는 등록 규격을 찾지 못했어요.` +
        (hasNear ? "\n비슷한 규격을 찾아 드릴까요? 아래 [근사치 보기]를 눌러 주세요." : "\n형번은 일부만, 치수는 '내경 외경 두께' 순서로 입력해 보세요.") +
        "\n찾는 품목을 바로 문의하시려면 [이 품번으로 견적 문의]를 눌러 주세요.")],
      quick: [
        ...(hasNear ? [{ label: "근사치 보기", action: "message", messageText: "근사치: " + cleaned }] : []),
        { label: "이 품번으로 견적 문의", action: "message", messageText: "견적 문의: " + cleaned + (qty ? " | 수량 " + qty : "") },
        QUICK[0],
      ],
    });
  }
  return showResults(rows, query, note, cleaned, false, typed, qty);
}

// 카드에 보일 치수 — 키는 b(너비)·h(높이)·L(길이), 반달키는 d0(축 지름)·h, 베어링은 폭 B
function dimText(r) {
  // 치수가 일부만 등록된 품목(오일레스 UC = 축 지름만, 슬라이딩 라이너·웨어 플레이트 = 형번만)은 있는 값만
  if (r.d == null && r.D == null && r.h == null) return "";
  if (r.D == null && r.h == null) return `d ${fmt(r.d)}`;
  if (/사각키|라운드 키/.test(r.c)) return `b ${fmt(r.d)} · h ${fmt(r.D)} · L ${fmt(r.h)}`;
  if (r.c === "컴팩트 씰") return `D ${fmt(r.d)} · d ${fmt(r.D)} · L ${fmt(r.h)}`;
  if (r.c === "쿼드링 (X링)" || r.c === "웨어링") return `d ${fmt(r.d)} · D ${fmt(r.D)} · W ${fmt(r.h)}`;
  if (r.c === "밴드 웨어링") return `t ${fmt(r.h)}`;
  if (r.c === "그랜드 패킹") return `S ${fmt(r.h)}`;
  if (r.c === "줄오링") return `Ø ${fmt(r.h)}`;
  if (load().PAGE_GROUP[r.p] === "체인") return `P ${fmt(r.h)}${r.D == null ? "" : ` · Dr ${fmt(r.D)}`} · d ${fmt(r.d)}`;
  if (r.c === "반달키") return `d0 ${fmt(r.d)} · h ${fmt(r.h)}`;
  if (r.c === "테이퍼 핀" || r.c === "평행 핀") return `d ${fmt(r.d)} · L ${fmt(r.h)}`;
  if (load().PAGE_GROUP[r.p] === "커플링") return `${r.d == null ? "" : `d ${fmt(r.d)} · `}A ${fmt(r.D)} · W ${fmt(r.h)}`;
  return `d ${fmt(r.d)} · D ${fmt(r.D)} · ${load().PAGE_GROUP[r.p] === "베어링" ? "B" : "H"} ${fmt(load().specH(r))}`;
}

// 규격 카드 목록 — [견적 문의]·[발주 문의]·[상세 보기]
function showResults(rows, query, note, q, isApprox, typed, qty) {
  if (!rows.length) {
    return reply({
      outputs: [text(`'${q}'에 가까운 등록 규격도 찾지 못했어요.\n[이 품번으로 견적 문의]를 누르면 담당자가 확인해 드릴게요.`)],
      quick: [{ label: "이 품번으로 견적 문의", action: "message", messageText: "견적 문의: " + q }, QUICK[0]],
    });
  }
  // 오일씰은 형식(TC·SC·D …)을 알리지 않고 "그 치수 규격이 있다"는 것만 — 같은 치수는 카드 하나로
  const seen = {};
  rows = rows.flatMap((r) => {
    if (r.c !== "오일씰") return [r];
    const key = [r.d, r.D, load().specH(r)].join("|");
    if (seen[key]) return [];
    seen[key] = 1;
    return [Object.assign({}, r, { m: `오일씰 ${r.d}×${r.D}×${load().specH(r)}`, p: "oilseal_types.html", alts: [], seal: true })];
  });
  const cards = rows.slice(0, MAX_CARDS).map((r) => {
    // 손님이 "6205ZZ"처럼 실드까지 적었으면 그 형번 그대로 양식에 넣음
    const name = typed && isName(r, norm(typed.base)) ? typed.full : cardName(r);
    // 볼 베어링 실드 형식은 카드에서 묻지 않고, 양식 안내에서 비고에 적도록 함(오일씰 형식과 같은 방식)
    const btn = (kind) => ({ action: "message", label: kind + " 문의", messageText: `${kind} 문의: ${name}` + (qty ? ` | 수량 ${qty}` : "") });
    return {
      title: name.slice(0, 50),
      description: (r.seal
        ? `오일씰\nd ${fmt(r.d)} · D ${fmt(r.D)} · H ${r.h2 === undefined ? fmt(r.h) : load().specH(r)} (mm)\n등록된 규격이 있어요.`
        : `${r.c}${dimText(r) ? "\n" + dimText(r) + " (mm)" : ""}` + (r.q ? " · 비표준 길이(재고 문의)" : "") + (String(r.m).match(/\(=.*\)\s*$/) || [""]).map((a) => (a ? "\n" + a.trim() : ""))[0] +
          r.alts.map((a) => "\n" + a).join("")).slice(0, 230),
      // 카드에서 바로 견적·발주, 상세 보기는 홈페이지 규격 페이지
      buttons: [btn("견적"), btn("발주"), { action: "webLink", label: "상세 보기", webLinkUrl: SITE + r.p }],
    };
  });
  const head = note + (
    rows.length > MAX_CARDS
      ? `${rows.length}건을 찾았어요. 앞의 ${MAX_CARDS}건을 보여드려요.`
      : `${rows.length}건을 찾았어요.`);
  const outputs = [text(head), { carousel: { type: "textCard", items: cards } }];
  if (rows.length > MAX_CARDS && !isApprox) {
    outputs.push({
      textCard: {
        title: "전체 결과 보기",
        description: "홈페이지 규격 검색에서 전체 결과를 볼 수 있어요.",
        buttons: [{ action: "webLink", label: "전체 결과", webLinkUrl: searchUrl(query) }],
      },
    });
  }
  return reply(outputs);
}

// 카카오 요청 본문 → 응답 JSON (Cloudflare 함수 functions/api/kakao.js가 호출)
async function handle(body, site) {
  if (site) SITE = site;
  body = body || {};
  const utterance = body.userRequest ? body.userRequest.utterance : "";
  const userId = body.userRequest && body.userRequest.user ? body.userRequest.user.id : "";
  const blockName = (body.userRequest && body.userRequest.block && body.userRequest.block.name) ||
    (body.intent && body.intent.name) || "";
  try {
    const u = (utterance || "").trim();
    const parsed = parseForm(u);
    if (parsed) return await submitForm(parsed, userId);
    if (isImage(u)) return reply([text("사진·파일은 챗봇이 받을 수 없어요. 채팅 입력창 아래 '상담 연결'을 누른 뒤 담당자에게 보내 주세요.")]);
    return answer(utterance, blockName);
  } catch (e) {
    return reply([text(`일시적인 오류로 답변하지 못했어요. 잠시 후 다시 시도하거나 ${PHONE}으로 연락 주세요.`)]);
  }
}

// 통계용 분류(익명) — 견적·발주 양식 내용은 남기지 않고 종류만
//   kform: 양식 접수 / kpick: 카드의 [견적 문의]·[발주 문의] 버튼(품번) / ksearch: 형번·치수 검색(찾은 건수) / kmenu: 메뉴·질문
function classify(body, out) {
  const u = String((body && body.userRequest && body.userRequest.utterance) || "").trim();
  if (!u) return null;
  const form = parseForm(u);
  if (form) return { t: "kform", k: form.form.name };
  if (isImage(u)) return null;
  const pick = u.match(/^(견적|발주)\s*문의\s*[:：]\s*(.+)$/);
  if (pick) return { t: "kpick", k: pick[2].split(/\s*\|\s*수량\s*/)[0].trim(), n: pick[1] === "발주" ? 1 : 0 };
  const outs = (out && out.template && out.template.outputs) || [];
  const cards = outs.reduce((a, o) => a + (o.carousel && o.carousel.items ? o.carousel.items.length : 0), 0);
  const first = outs[0] && outs[0].simpleText ? outs[0].simpleText.text : "";
  const found = first.match(/^(\d+)건을 찾았어요/);
  if (cards || /\d/.test(u)) {
    const q = parse(u);
    const k = q.kind === "dim" ? [q.d, q.D, q.h].filter((v) => v != null).join("×") : u.toUpperCase();
    return { t: "ksearch", k, n: found ? Number(found[1]) : cards };
  }
  return { t: "kmenu", k: u.slice(0, 30) };
}
module.exports = { answer, handle, classify };
