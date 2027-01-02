(() => {
  document.documentElement.classList.add("enhanced");
  const buttons = [...document.querySelectorAll("[data-key]")];
  const charts = [...document.querySelectorAll("[data-metric]")];
  function selectMetric(key) {
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.key === key));
    for (const chart of charts) chart.hidden = key !== "all" && chart.dataset.metric !== key;
    document.querySelector(".metric-gallery").dataset.focus = String(key !== "all");
  }
  for (const button of buttons) button.addEventListener("click", () => selectMetric(button.dataset.key));
  selectMetric("all");
  const phaseButtons=[...document.querySelectorAll("[data-phase-key]")];
  function selectPlatform(key) {
    for(const panel of document.querySelectorAll("[data-phase]")) panel.hidden=panel.dataset.phase!==key;
    for(const b of phaseButtons) b.setAttribute("aria-pressed",String(b.dataset.phaseKey===key));
  }
  for(const b of phaseButtons) b.addEventListener("click",()=>selectPlatform(b.dataset.phaseKey));
  selectPlatform("win");

  const selects = [...document.querySelectorAll("[data-field]")];
  const rows = [...document.querySelectorAll("tr[data-os]")];
  function filterRows() {
    let visible = 0;
    for (const row of rows) {
      row.hidden = !selects.every(s => !s.value || row.dataset[s.dataset.field] === s.value);
      if (!row.hidden) visible++;
    }
    document.querySelector("#match-count").textContent = visible ? visible + "개 측정 행 표시" : "이 조건에 해당하는 측정 행이 없습니다.";
  }
  for (const select of selects) select.addEventListener("change", filterRows);
  filterRows();

  let collapsed = [];
  window.addEventListener("beforeprint", () => {
    collapsed = [...document.querySelectorAll("details:not([open])")];
    for (const item of collapsed) item.open = true;
  });
  window.addEventListener("afterprint", () => {
    for (const item of collapsed) item.open = false;
  });
})();

