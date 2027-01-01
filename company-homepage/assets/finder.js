// 메인 페이지(index·main) 규격 검색기 — 데이터·공통 규칙은 spec-data.js
const MAX_RESULTS = 200;
const TOLERANCE = 0.51; // mm — absorbs typing an integer against an x.5 nominal value

const fType = document.getElementById("fType");
const fName = document.getElementById("fName");
const fD = document.getElementById("fD");
const fOD = document.getElementById("fOD");
const fH = document.getElementById("fH");
const fDLabel = document.getElementById("fDLabel");
const fODLabel = document.getElementById("fODLabel");
const fHLabel = document.getElementById("fHLabel");
const fTypeNote = document.getElementById("fTypeNote");
const finderResults = document.getElementById("finderResults");
const resultCount = document.getElementById("resultCount");

resultCount.textContent = SPEC_DATA.length;

// 다국어 — 검색기 입력칸·결과 영역은 i18n.js 자동 번역에서 제외되어 있어 여기서 직접 번역한다
// (사전은 i18n/common.json, 한국어 모드이거나 사전에 없으면 원문 그대로)
const tr = (ko) => (window.I18N && window.I18N.t ? window.I18N.t(ko) : ko);
// 테이퍼 핀 수TP/암TP — 수(수나사)·암(암나사) 접두어는 TP에 붙어 있어 사전 대신 여기서 번역
const SEX_TP = { ENG: { "수": "Male ", "암": "Female " }, JPN: { "수": "オス", "암": "メス" }, CHN: { "수": "外螺纹", "암": "内螺纹" } };
const trModel = (m) => {
  const map = SEX_TP[window.I18N && window.I18N.getSaved ? window.I18N.getSaved() : "KOR"];
  const s = map ? (m || "").replace(/^([수암])(?=TP)/, (k) => map[k]) : (m || "");
  return s.replace(/[가-힣]+(?: [가-힣]+)*/g, (ko) => tr(ko));
};
const trLabel = (s) => s.replace(/^(.*?)( \(mm\))?$/, (all, ko, mm) => tr(ko) + (mm || ""));
const finderLabels = [...document.querySelectorAll(".finder-fields label")].map((el) => [el, el.textContent]);
const finderPlaceholders = [...document.querySelectorAll(".finder-fields input[placeholder]")].map((el) => [el, el.getAttribute("placeholder")]);

for (const g of GROUP_ORDER) {
  const opt = document.createElement("option");
  opt.value = g;
  opt.textContent = tr(g);
  fType.appendChild(opt);
}

// 제품 유형별 d/D/H 칸 이름·안내 — assets/spec-data.js의 GROUP_FIELDS(메인 페이지 검색기와 같은 표)
const DEFAULT_LABELS = GROUP_FIELDS_DEFAULT;
const TYPE_FIELD_LABELS = GROUP_FIELDS;

// 고른 제품 유형 이름을 상자에 줄바꿈해 전부 보여줌(긴 이름이 잘리지 않도록 — 실제 선택은 투명한 select가 받음)
const fTypeShow = document.getElementById("fTypeShow");
function updateFieldLabels() {
  fTypeShow.textContent = fType.options[fType.selectedIndex] ? fType.options[fType.selectedIndex].textContent : "";
  const labels = TYPE_FIELD_LABELS[fType.value] || DEFAULT_LABELS;
  fDLabel.textContent = `${tr(labels.d)} (mm)`;
  fODLabel.textContent = `${tr(labels.D)} (mm)`;
  fHLabel.textContent = `${tr(labels.h)} (mm)`;
  if (labels.note) {
    fTypeNote.textContent = "※ " + tr(labels.note);
    fTypeNote.style.display = "";
  } else {
    fTypeNote.style.display = "none";
  }
}

// 메인 페이지 등 다른 화면에서 ?d=20&D=47&h=14&type=... 형태로 넘어온 값을 채워준다.
const params = new URLSearchParams(location.search);
if (params.has("name")) fName.value = params.get("name");
if (params.has("d")) fD.value = params.get("d");
if (params.has("D")) fOD.value = params.get("D");
if (params.has("h")) fH.value = params.get("h");
const typeParam = params.has("type") ? specAlias(params.get("type")) : "";
if (typeParam && GROUP_ORDER.includes(typeParam)) fType.value = typeParam;
updateFieldLabels();

const EXACT_TOL = 0.001;
function matchNum(value, input, tol) {
  if (input === null) return true;
  if (value === null || value === undefined) return false;
  return Math.abs(value - input) < (tol === undefined ? TOLERANCE : tol);
}

function renderResults() {
  const type = fType.value;
  const name = specAlias(fName.value.trim()).toUpperCase();
  const d = fD.value !== "" ? Number(fD.value) : null;
  const od = fOD.value !== "" ? Number(fOD.value) : null;
  // 두께는 "6/6.5"처럼 두 값으로도 입력 가능 — 적은 값이 모두 들어 있는 규격
  const hVals = (fH.value.match(/\d+(?:\.\d+)?|\.\d+/g) || []).map(Number);
  const h = hVals.length ? hVals : null;

  if (type === "" && name === "" && d === null && od === null && h === null) {
    finderResults.innerHTML = `<p class="no-result">${tr("제품명(형번) 또는 내경·외경·두께 중 하나 이상을 입력하면 등록된 규격에서 바로 찾아드립니다.")}</p>`;
    return;
  }

  // 형번은 띄어쓰기·하이픈·×/x·실드 기호(ZZ·2RS·UU …) 차이를 무시하고 찾음 — 챗봇과 같은 규칙(spec-data.js specFindModel)
  const byName = name ? specFindModel(SPEC_DATA, fName.value.trim(), trModel) : SPEC_DATA;
  // 치수는 정확히 맞는 규격을 먼저 찾고, 없을 때만 가까운 규격(±0.5mm)을 안내와 함께 보여줌
  const pick = (list, dd, oo, hh, tol) => specDedupe(list.filter((item) => {
    if (type && PAGE_GROUP[item.p] !== type) return false;
    if (!matchNum(item.d, dd, tol)) return false;
    if (!matchNum(item.D, oo, tol)) return false;
    if (hh !== null && ![].concat(hh).every((v) => specHs(item).some((x) => matchNum(x, v, tol)))) return false;
    return true;
  }));
  let rows = pick(byName, d, od, h, EXACT_TOL);
  let finderNote = "";
  const hasDim = d !== null || od !== null || h !== null;
  // 형번 칸에 숫자만 넣고 치수를 한 칸씩 밀려 쓴 경우(형번 21 · d 35 · D 8 → 21×35×8) 치수로 다시 찾음
  const nameNum = /^\d+(\.\d+)?$/.test(fName.value.trim()) ? Number(fName.value.trim()) : null;
  if (rows.length === 0 && nameNum !== null && h === null && (d !== null || od !== null)) {
    const alt = pick(SPEC_DATA, nameNum, d, od, EXACT_TOL);
    if (alt.length) { rows = alt; finderNote = tr("입력하신 숫자를 내경·외경·두께 순서로 바꿔 찾았습니다."); }
  }
  if (rows.length === 0 && hasDim) {
    rows = pick(byName, d, od, h, TOLERANCE);
    if (rows.length) finderNote = tr("정확히 일치하는 규격이 없어 가까운 규격(±0.5mm)을 보여드립니다.");
  }

  if (rows.length === 0) {
    finderResults.innerHTML = `<p class="no-result">${tr("조건에 맞는 규격을 찾지 못했습니다. 담당자에게 견적 문의를 남겨주시면 확인해드립니다.")}</p>`;
    return;
  }

  const shown = rows.slice(0, MAX_RESULTS);
  const tableRows = shown
    .map(
      (item) => `
        <tr data-p="${item.p}" data-c="${item.c}" data-m="${item.m}">
          <td class="type-cell">${tr(item.c)}</td>
          <td>${trModel(item.m)}${item.n ? `<span class="stock-ask" style="display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 4px; font-size: 11px; font-weight: 700; color: var(--accent); border: 1px solid var(--accent); white-space: nowrap;">${tr("비표준 · 문의 필요")}</span>` : item.q ? `<span class="stock-ask" style="display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 4px; font-size: 11px; font-weight: 700; color: var(--accent); border: 1px solid var(--accent); white-space: nowrap;">${tr("재고 문의")}</span>` : ""}</td>
          <td>${item.d ?? "-"}</td>
          <td>${item.D ?? "-"}</td>
          <td>${specH(item) ?? "-"}</td>
          <td class="quote-cell"><button type="button" class="quote-add">${tr("담기")}</button></td>
        </tr>`
    )
    .join("");

  const moreNote =
    rows.length > MAX_RESULTS
      ? `<p class="finder-tip">${tr("검색된 {n}건 중 {max}건만 표시했습니다. 조건을 좁혀보세요.").replace("{n}", rows.length).replace("{max}", MAX_RESULTS)}</p>`
      : "";

  const colLabels = TYPE_FIELD_LABELS[type] || DEFAULT_LABELS;

  finderResults.innerHTML = `
    <table class="spec-table">
      <thead>
        <tr>
          <th>${tr("제품유형")}</th>
          <th>${tr("제품명")}</th>
          <th>${tr(colLabels.d)} mm</th>
          <th>${tr(colLabels.D)} mm</th>
          <th>${tr(colLabels.h)} mm</th>
          <th>${tr("견적")}</th>
        </tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table>
    ${moreNote}
  `;
  if (finderNote) finderResults.insertAdjacentHTML("afterbegin", `<p class="finder-tip" style="color: var(--accent); font-weight: 600;">※ ${finderNote}</p>`);
}

fType.addEventListener("input", updateFieldLabels);
[fType, fName, fD, fOD, fH].forEach((el) => el.addEventListener("input", renderResults));
renderResults();

// 언어가 바뀔 때마다(페이지 진입 시 저장된 언어 복원 포함) 라벨·옵션·결과를 현재 언어로 다시 그림
function applyFinderLang() {
  finderLabels.forEach(([el, ko]) => (el.textContent = trLabel(ko)));
  finderPlaceholders.forEach(([el, ko]) => el.setAttribute("placeholder", tr(ko)));
  fType.querySelectorAll("option").forEach((opt) => (opt.textContent = tr(opt.value || "전체")));
  updateFieldLabels();
  renderResults();
}
window.addEventListener("i18n:applied", applyFinderLang);
