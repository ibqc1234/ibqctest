const sampleData = `부서,거래처,제품군,매출액(원),전월매출(원)
영업1팀,A 병원,장비류 A,85000000,76000000
영업1팀,B 의원,소모품류,42000000,43300000
영업1팀,C 클리닉,장비류 B,61500000,58000000
영업1팀,D 센터,소모품류,28000000,24000000
영업2팀,E 의료원,장비류 A,67000000,62000000
영업2팀,F 병원,장비류 C,31000000,24800000
영업2팀,G 클리닉,소모품류,19500000,20100000
영업2팀,H 센터,장비류 B,53000000,49000000
영업3팀,I 의료원,장비류 C,58000000,55200000
영업3팀,J 병원,소모품류,34000000,31500000
영업3팀,K 클리닉,장비류 A,47000000,44000000
영업3팀,L 센터,소모품류,22500000,21000000`;

const fileInput = document.querySelector("#fileInput");
const uploadBox = document.querySelector("#uploadBox");
const fileMeta = document.querySelector("#fileMeta");
const dataPreview = document.querySelector("#dataPreview");
const sampleButton = document.querySelector("#sampleButton");
const analyzeButton = document.querySelector("#analyzeButton");
const apiKeyButton = document.querySelector("#apiKeyButton");
const clearButton = document.querySelector("#clearButton");
const metricsTitle = document.querySelector("#metricsTitle");
const metrics = document.querySelector("#metrics");
const rowCount = document.querySelector("#rowCount");
const departmentFilter = document.querySelector("#departmentFilter");
const clientFilter = document.querySelector("#clientFilter");
const productFilter = document.querySelector("#productFilter");
const chartLabel = document.querySelector("#chartLabel");
const insightLabel = document.querySelector("#insightLabel");
const insights = document.querySelector("#insights");
const report = document.querySelector("#report");
const copyReportButton = document.querySelector("#copyReportButton");
const downloadReportButton = document.querySelector("#downloadReportButton");
const downloadChartButton = document.querySelector("#downloadChartButton");
const chartCanvas = document.querySelector("#chartCanvas");
const runStatus = document.querySelector("#runStatus");
const apiKeyStatus = document.querySelector("#apiKeyStatus");
const apiKeyDialog = document.querySelector("#apiKeyDialog");
const apiKeyInput = document.querySelector("#apiKeyInput");
const closeApiDialogButton = document.querySelector("#closeApiDialogButton");
const saveApiKeyButton = document.querySelector("#saveApiKeyButton");
const removeApiKeyButton = document.querySelector("#removeApiKeyButton");

const GEMINI_API_KEY_STORAGE = "insight-os-gemini-api-key";

let currentTableText = "";
let currentFileName = "";
let lastReportText = "";
let currentRecords = [];
let currentHeaders = [];
let currentColumns = null;

function getGeminiApiKey() {
  return localStorage.getItem(GEMINI_API_KEY_STORAGE) || "";
}

function maskApiKey(key) {
  if (!key) return "";
  if (key.length <= 10) return "저장됨";
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

function updateApiKeyStatus() {
  const key = getGeminiApiKey();
  apiKeyStatus.textContent = key
    ? `Gemini API 키 설정됨: ${maskApiKey(key)}`
    : "Gemini API 키가 아직 설정되지 않았습니다.";
}

function parseTable(text) {
  const delimiter = text.includes("\t") ? "\t" : ",";
  const rows = text
    .trim()
    .split(/\n+/)
    .map((line) => parseDelimitedLine(line, delimiter))
    .filter((row) => row.some(Boolean));

  if (rows.length < 2) {
    throw new Error("헤더와 데이터 행이 필요합니다.");
  }

  const headers = rows[0];
  const records = rows.slice(1).map((row) =>
    headers.reduce((entry, header, index) => {
      entry[header || `열${index + 1}`] = row[index] ?? "";
      return entry;
    }, {})
  );

  return { headers, records };
}

function parseDelimitedLine(line, delimiter) {
  const cells = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];

    if (char === '"' && next === '"') {
      cell += '"';
      index += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (char === delimiter && !inQuotes) {
      cells.push(cell.trim());
      cell = "";
      continue;
    }

    cell += char;
  }

  cells.push(cell.trim());
  return cells;
}

function toNumber(value) {
  if (typeof value !== "string") return Number(value);
  const cleaned = value.replace(/[,%₩$\s]/g, "");
  return cleaned === "" ? Number.NaN : Number(cleaned);
}

function normalizeHeader(header) {
  return String(header).replace(/\s|\(|\)|원|%/g, "").toLowerCase();
}

function findColumn(headers, candidates) {
  const normalizedCandidates = candidates.map(normalizeHeader);
  return headers.find((header) => normalizedCandidates.includes(normalizeHeader(header)));
}

function getSalesColumns(headers) {
  const department = findColumn(headers, ["부서", "팀", "영업팀"]);
  const client = findColumn(headers, ["거래처", "고객", "고객사", "병원"]);
  const product = findColumn(headers, ["제품군", "제품", "품목군", "카테고리"]);
  const sales = findColumn(headers, ["매출액", "매출", "당월매출", "현재매출"]);
  const previousSales = findColumn(headers, ["전월매출", "전월매출액", "전월", "이전매출"]);

  const missing = [
    ["부서", department],
    ["거래처", client],
    ["제품군", product],
    ["매출액", sales],
    ["전월매출", previousSales],
  ]
    .filter(([, value]) => !value)
    .map(([label]) => label);

  if (missing.length) {
    throw new Error(`필수 컬럼을 찾지 못했습니다: ${missing.join(", ")}`);
  }

  return { department, client, product, sales, previousSales };
}

function sum(records, column) {
  return records.reduce((total, record) => total + (toNumber(record[column]) || 0), 0);
}

function growthRate(current, previous) {
  if (!previous) return 0;
  return ((current - previous) / previous) * 100;
}

function aggregateBy(records, groupColumn, salesColumn, previousColumn) {
  const groups = new Map();

  records.forEach((record) => {
    const key = record[groupColumn] || "미분류";
    const existing = groups.get(key) || { label: key, sales: 0, previous: 0 };
    existing.sales += toNumber(record[salesColumn]) || 0;
    existing.previous += toNumber(record[previousColumn]) || 0;
    groups.set(key, existing);
  });

  return [...groups.values()]
    .map((group) => ({
      ...group,
      difference: group.sales - group.previous,
      growth: growthRate(group.sales, group.previous),
    }))
    .sort((a, b) => b.sales - a.sales);
}

function uniqueValues(records, column) {
  return [...new Set(records.map((record) => record[column]).filter(Boolean))].sort((a, b) =>
    String(a).localeCompare(String(b), "ko")
  );
}

function populateSelect(select, values) {
  const currentValue = select.value;
  select.innerHTML = `<option value="">전체</option>${values
    .map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`)
    .join("")}`;
  if (values.includes(currentValue)) {
    select.value = currentValue;
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function updateFilterOptions(records, columns) {
  populateSelect(departmentFilter, uniqueValues(records, columns.department));
  populateSelect(clientFilter, uniqueValues(records, columns.client));
  populateSelect(productFilter, uniqueValues(records, columns.product));
}

function getFilteredRecords(records, columns) {
  return records.filter((record) => {
    const departmentMatches = !departmentFilter.value || record[columns.department] === departmentFilter.value;
    const clientMatches = !clientFilter.value || record[columns.client] === clientFilter.value;
    const productMatches = !productFilter.value || record[columns.product] === productFilter.value;
    return departmentMatches && clientMatches && productMatches;
  });
}

function getMetricScopeLabel() {
  return [departmentFilter.value, clientFilter.value, productFilter.value].filter(Boolean).join(" - ");
}

function chooseChartGrouping(columns) {
  if (!departmentFilter.value) {
    return { column: columns.department, label: "부서별" };
  }

  if (!clientFilter.value) {
    return { column: columns.client, label: "거래처별" };
  }

  if (!productFilter.value) {
    return { column: columns.product, label: "제품별" };
  }

  return { column: null, label: "선택 항목" };
}

function formatNumber(value) {
  return new Intl.NumberFormat("ko-KR", {
    maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 1,
  }).format(value);
}

function formatCurrency(value) {
  return `${formatNumber(value)}원`;
}

function formatCompactCurrency(value) {
  if (Math.abs(value) >= 100000000) {
    return `${formatNumber(value / 100000000)}억원`;
  }

  if (Math.abs(value) >= 10000) {
    return `${formatNumber(value / 10000)}만원`;
  }

  return `${formatNumber(value)}원`;
}

function formatPercent(value) {
  return `${formatNumber(value)}%`;
}

function updateStatus(state, detail = {}) {
  if (state === "idle") {
    runStatus.textContent = "대기 중";
    return;
  }

  if (state === "loaded") {
    runStatus.textContent = "파일 준비";
    return;
  }

  if (state === "done") {
    runStatus.textContent = "완료";
    return;
  }

  runStatus.textContent = "확인 필요";
}

function renderPreview(text) {
  dataPreview.textContent = text
    .split(/\n/)
    .slice(0, 8)
    .join("\n");
}

function setLoadedFile(name, text) {
  currentFileName = name;
  currentTableText = text;
  fileMeta.textContent = `${name} · ${text.split(/\n/).filter(Boolean).length - 1}개 데이터 행`;
  renderPreview(text);
  updateStatus("loaded", { name });
}

function readTextFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("파일을 읽지 못했습니다."));
    reader.readAsText(file, "utf-8");
  });
}

function readWorkbookFile(file) {
  return new Promise((resolve, reject) => {
    if (!window.XLSX) {
      reject(new Error("엑셀 파서가 아직 로드되지 않았습니다. 잠시 후 다시 시도하거나 CSV 파일을 사용해 주세요."));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const workbook = window.XLSX.read(reader.result, { type: "array" });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        resolve(window.XLSX.utils.sheet_to_csv(worksheet));
      } catch {
        reject(new Error("엑셀 파일을 표 데이터로 변환하지 못했습니다."));
      }
    };
    reader.onerror = () => reject(new Error("파일을 읽지 못했습니다."));
    reader.readAsArrayBuffer(file);
  });
}

async function handleFile(file) {
  if (!file) return;

  const extension = file.name.split(".").pop().toLowerCase();
  const isWorkbook = ["xlsx", "xls"].includes(extension);
  const isTextTable = ["csv", "tsv", "txt"].includes(extension);

  try {
    if (!isWorkbook && !isTextTable) {
      throw new Error("지원하지 않는 파일 형식입니다. XLSX, XLS, CSV, TSV 파일을 올려주세요.");
    }

    const text = isWorkbook ? await readWorkbookFile(file) : await readTextFile(file);
    setLoadedFile(file.name, text);
  } catch (error) {
    currentTableText = "";
    currentFileName = "";
    fileMeta.textContent = error.message;
    dataPreview.textContent = "파일을 다시 선택해 주세요.";
    updateStatus("error");
  }
}

function renderMetrics(totals, recordCount) {
  const trend = totals.difference >= 0 ? "증가" : "감소";
  metrics.innerHTML = `
    <div class="metric">
      <b>전체 매출액 합계</b>
      <strong>${formatCurrency(totals.sales)}</strong>
      <em>${recordCount}개 행 기준</em>
    </div>
    <div class="metric">
      <b>전월매출액 합계</b>
      <strong>${formatCurrency(totals.previous)}</strong>
      <em>전체 부서 기준</em>
    </div>
    <div class="metric">
      <b>전월 대비</b>
      <strong>${formatPercent(Math.abs(totals.growth))}</strong>
      <em>${trend} · ${formatCurrency(Math.abs(totals.difference))}</em>
    </div>
  `;
}

function renderFilteredMetrics() {
  if (!currentColumns || !currentRecords.length) return;

  const filteredRecords = getFilteredRecords(currentRecords, currentColumns);
  const sales = sum(filteredRecords, currentColumns.sales);
  const previous = sum(filteredRecords, currentColumns.previousSales);
  const totals = {
    sales,
    previous,
    difference: sales - previous,
    growth: growthRate(sales, previous),
  };
  const label = getMetricScopeLabel();

  metricsTitle.textContent = label ? `핵심 수치 [${label}]` : "핵심 수치";
  rowCount.textContent = `${filteredRecords.length}개 행`;
  renderMetrics(totals, filteredRecords.length);

  const grouping = chooseChartGrouping(currentColumns);
  const chartGroups = grouping.column
    ? aggregateBy(filteredRecords, grouping.column, currentColumns.sales, currentColumns.previousSales)
    : [
        {
          label: label || "전체",
          sales: totals.sales,
          previous: totals.previous,
          difference: totals.difference,
          growth: totals.growth,
        },
      ];

  drawChart(chartGroups, `${grouping.label} 매출액 / 전월매출 비교`);
  chartLabel.textContent = `${grouping.label} 합계 기준`;
}

function drawChart(groups, title) {
  const context = chartCanvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const width = chartCanvas.clientWidth * ratio;
  const height = chartCanvas.clientHeight * ratio;

  chartCanvas.width = width;
  chartCanvas.height = height;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);

  const canvasWidth = chartCanvas.clientWidth;
  const canvasHeight = chartCanvas.clientHeight;
  const padding = { top: 54, right: 30, bottom: 52, left: 92 };
  const plotWidth = canvasWidth - padding.left - padding.right;
  const plotHeight = canvasHeight - padding.top - padding.bottom;
  const labels = groups.map((group) => group.label);
  const values = groups.map((group) => group.sales);
  const previousValues = groups.map((group) => group.previous);
  const allValues = [...values, ...previousValues];
  const max = Math.max(...allValues) * 1.12 || 1;
  const min = 0;

  context.clearRect(0, 0, canvasWidth, canvasHeight);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvasWidth, canvasHeight);

  if (!groups.length) {
    context.fillStyle = "#66707d";
    context.font = "14px Segoe UI, sans-serif";
    context.textAlign = "center";
    context.fillText("선택한 조건에 해당하는 데이터가 없습니다.", canvasWidth / 2, canvasHeight / 2);
    return;
  }

  context.strokeStyle = "#e5e8ef";
  context.lineWidth = 1;
  context.fillStyle = "#66707d";
  context.font = "12px Segoe UI, sans-serif";
  for (let i = 0; i <= 4; i += 1) {
    const y = padding.top + (plotHeight / 4) * i;
    const tickValue = max - ((max - min) / 4) * i;

    context.beginPath();
    context.moveTo(padding.left, y);
    context.lineTo(canvasWidth - padding.right, y);
    context.stroke();

    context.textAlign = "right";
    context.fillText(formatCompactCurrency(tickValue), padding.left - 10, y + 4);
  }

  const groupGap = 16;
  const groupWidth = Math.max(44, (plotWidth - groupGap * (values.length - 1)) / values.length);
  const barWidth = Math.max(14, (groupWidth - 8) / 2);

  values.forEach((value, index) => {
    const groupX = padding.left + index * (groupWidth + groupGap);
    const prevValue = previousValues[index];
    const barHeight = ((value - min) / (max - min || 1)) * plotHeight;
    const prevBarHeight = ((prevValue - min) / (max - min || 1)) * plotHeight;
    const y = padding.top + plotHeight - barHeight;
    const prevY = padding.top + plotHeight - prevBarHeight;

    context.fillStyle = "#2f6ce5";
    context.fillRect(groupX, y, barWidth, barHeight);

    context.fillStyle = "#179c88";
    context.fillRect(groupX + barWidth + 8, prevY, barWidth, prevBarHeight);

    context.fillStyle = "#17212f";
    context.font = "11px Segoe UI, sans-serif";
    context.textAlign = "center";
    context.fillText(formatCompactCurrency(value), groupX + barWidth / 2, Math.max(42, y - 8));
    context.fillText(
      formatCompactCurrency(prevValue),
      groupX + barWidth + 8 + barWidth / 2,
      Math.max(42, prevY - 8)
    );

    context.fillStyle = "#66707d";
    context.font = "12px Segoe UI, sans-serif";
    context.textAlign = "center";
    context.fillText(labels[index] ?? `${index + 1}`, groupX + groupWidth / 2, canvasHeight - 20);
  });

  context.fillStyle = "#17212f";
  context.font = "700 16px Segoe UI, sans-serif";
  context.textAlign = "left";
  context.fillText(title, padding.left, 22);

  context.fillStyle = "#2f6ce5";
  context.fillRect(canvasWidth - 150, 12, 10, 10);
  context.fillStyle = "#17212f";
  context.font = "12px Segoe UI, sans-serif";
  context.fillText("매출액", canvasWidth - 134, 22);
  context.fillStyle = "#179c88";
  context.fillRect(canvasWidth - 82, 12, 10, 10);
  context.fillStyle = "#17212f";
  context.fillText("전월", canvasWidth - 66, 22);
}

function renderSummaryTable(title, rows) {
  return `
    <section class="summary-block">
      <h3>${title}</h3>
      <div class="table-wrap">
        <table class="summary-table">
          <thead>
            <tr>
              <th>구분</th>
              <th>매출액 합계</th>
              <th>전월매출 합계</th>
              <th>증감액</th>
              <th>전월대비</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (row) => `
                  <tr>
                    <td>${row.label}</td>
                    <td>${formatCurrency(row.sales)}</td>
                    <td>${formatCurrency(row.previous)}</td>
                    <td>${formatCurrency(row.difference)}</td>
                    <td>${formatPercent(row.growth)}</td>
                  </tr>
                `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderInsights(analysis) {
  const topDepartment = analysis.byDepartment[0];
  const topClient = analysis.byClient[0];
  const topProduct = analysis.byProduct[0];

  insights.innerHTML = `
    <div class="insight-card">
      <strong>최고 부서</strong>
      ${topDepartment.label} 매출액 합계가 ${formatCurrency(topDepartment.sales)}로 가장 큽니다.
    </div>
    <div class="insight-card">
      <strong>최고 거래처</strong>
      ${topClient.label} 매출액 합계가 ${formatCurrency(topClient.sales)}입니다.
    </div>
    <div class="insight-card">
      <strong>최고 제품군</strong>
      ${topProduct.label} 매출액 합계가 ${formatCurrency(topProduct.sales)}입니다.
    </div>
  `;
}

function buildReport(headers, records, analysis) {
  const trend = analysis.totals.difference >= 0 ? "증가" : "감소";
  const topDepartment = analysis.byDepartment[0];
  const topClient = analysis.byClient[0];
  const topProduct = analysis.byProduct[0];
  lastReportText = [
    "매출 데이터 요약 보고서",
    "",
    `파일: ${currentFileName || "샘플 데이터"}`,
    `분석 대상은 ${records.length}개 행, ${headers.length}개 열로 구성되어 있습니다.`,
    `전체 매출액 합계는 ${formatCurrency(analysis.totals.sales)}, 전월매출액 합계는 ${formatCurrency(analysis.totals.previous)}입니다.`,
    `전월 대비 ${formatCurrency(Math.abs(analysis.totals.difference))} ${trend}했고, 전월대비율은 ${formatPercent(analysis.totals.growth)}입니다.`,
    `부서별 최고 매출은 ${topDepartment.label}, 거래처별 최고 매출은 ${topClient.label}, 제품군별 최고 매출은 ${topProduct.label}입니다.`,
    "",
    "부서별 집계",
    ...analysis.byDepartment.map((row) => `${row.label}: 매출 ${formatCurrency(row.sales)} / 전월 ${formatCurrency(row.previous)} / 전월대비 ${formatPercent(row.growth)}`),
    "",
    "거래처별 집계",
    ...analysis.byClient.map((row) => `${row.label}: 매출 ${formatCurrency(row.sales)} / 전월 ${formatCurrency(row.previous)} / 전월대비 ${formatPercent(row.growth)}`),
    "",
    "제품군별 집계",
    ...analysis.byProduct.map((row) => `${row.label}: 매출 ${formatCurrency(row.sales)} / 전월 ${formatCurrency(row.previous)} / 전월대비 ${formatPercent(row.growth)}`),
  ].join("\n");

  report.innerHTML = `
    <h3>매출 데이터 요약 보고서</h3>
    <p>파일: <strong>${currentFileName || "샘플 데이터"}</strong></p>
    <p>분석 대상은 <strong>${records.length}개 행</strong>, <strong>${headers.length}개 열</strong>로 구성되어 있습니다.</p>
    <ul>
      <li>전체 매출액 합계는 <strong>${formatCurrency(analysis.totals.sales)}</strong>, 전월매출액 합계는 <strong>${formatCurrency(analysis.totals.previous)}</strong>입니다.</li>
      <li>전월 대비 ${formatCurrency(Math.abs(analysis.totals.difference))} ${trend}했고, 전월대비율은 ${formatPercent(analysis.totals.growth)}입니다.</li>
      <li>부서별 최고 매출은 ${topDepartment.label}, 거래처별 최고 매출은 ${topClient.label}, 제품군별 최고 매출은 ${topProduct.label}입니다.</li>
    </ul>
    ${renderSummaryTable("부서별 합계", analysis.byDepartment)}
    ${renderSummaryTable("거래처별 합계", analysis.byClient)}
    ${renderSummaryTable("제품군별 합계", analysis.byProduct)}
  `;
}

function analyzeSales(records, columns) {
  const sales = sum(records, columns.sales);
  const previous = sum(records, columns.previousSales);
  const totals = {
    sales,
    previous,
    difference: sales - previous,
    growth: growthRate(sales, previous),
  };

  return {
    totals,
    byDepartment: aggregateBy(records, columns.department, columns.sales, columns.previousSales),
    byClient: aggregateBy(records, columns.client, columns.sales, columns.previousSales),
    byProduct: aggregateBy(records, columns.product, columns.sales, columns.previousSales),
  };
}

function analyze() {
  try {
    if (!currentTableText.trim()) {
      throw new Error("먼저 데이터 파일을 업로드해 주세요.");
    }

    const { headers, records } = parseTable(currentTableText);
    const columns = getSalesColumns(headers);
    const analysis = analyzeSales(records, columns);
    currentHeaders = headers;
    currentRecords = records;
    currentColumns = columns;
    updateFilterOptions(records, columns);

    renderMetrics(analysis.totals, records.length);
    drawChart(analysis.byDepartment, "부서별 매출액 / 전월매출 비교");
    renderInsights(analysis);
    buildReport(headers, records, analysis);

    rowCount.textContent = `${records.length}개 행`;
    metricsTitle.textContent = "핵심 수치";
    chartLabel.textContent = "부서별 합계 기준";
    insightLabel.textContent = "생성 완료";
    updateStatus("done");
  } catch (error) {
    metrics.innerHTML = `<div class="empty-state">${error.message}</div>`;
    insights.innerHTML = `<p>${error.message}</p>`;
    report.innerHTML = `<p>${error.message}</p>`;
    rowCount.textContent = "확인 필요";
    insightLabel.textContent = "입력 확인";
    updateStatus("error");
  }
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

fileInput.addEventListener("change", () => handleFile(fileInput.files[0]));

apiKeyButton.addEventListener("click", () => {
  apiKeyInput.value = getGeminiApiKey();
  apiKeyDialog.showModal();
  apiKeyInput.focus();
});

closeApiDialogButton.addEventListener("click", () => {
  apiKeyDialog.close();
});

saveApiKeyButton.addEventListener("click", () => {
  const key = apiKeyInput.value.trim();
  if (!key) {
    apiKeyInput.focus();
    return;
  }

  localStorage.setItem(GEMINI_API_KEY_STORAGE, key);
  updateApiKeyStatus();
  apiKeyDialog.close();
});

removeApiKeyButton.addEventListener("click", () => {
  localStorage.removeItem(GEMINI_API_KEY_STORAGE);
  apiKeyInput.value = "";
  updateApiKeyStatus();
  apiKeyDialog.close();
});

uploadBox.addEventListener("dragover", (event) => {
  event.preventDefault();
  uploadBox.classList.add("is-dragging");
});

uploadBox.addEventListener("dragleave", () => {
  uploadBox.classList.remove("is-dragging");
});

uploadBox.addEventListener("drop", (event) => {
  event.preventDefault();
  uploadBox.classList.remove("is-dragging");
  const file = event.dataTransfer.files[0];
  fileInput.files = event.dataTransfer.files;
  handleFile(file);
});

sampleButton.addEventListener("click", () => {
  setLoadedFile("sample-sales.csv", sampleData);
});

analyzeButton.addEventListener("click", analyze);

clearButton.addEventListener("click", () => {
  fileInput.value = "";
  currentTableText = "";
  currentFileName = "";
  lastReportText = "";
  currentRecords = [];
  currentHeaders = [];
  currentColumns = null;
  departmentFilter.innerHTML = `<option value="">전체</option>`;
  clientFilter.innerHTML = `<option value="">전체</option>`;
  productFilter.innerHTML = `<option value="">전체</option>`;
  fileMeta.textContent = "아직 선택된 파일이 없습니다.";
  dataPreview.textContent = "파일을 선택하면 데이터 미리보기가 표시됩니다.";
  metrics.innerHTML = `<div class="empty-state">데이터 파일을 업로드하고 “한 번에 정리”를 누르세요.</div>`;
  insights.innerHTML = `<p>분석이 끝나면 핵심 변화, 최고/최저 구간, 다음 확인 포인트가 표시됩니다.</p>`;
  report.innerHTML = `<p>보고서 초안이 여기에 생성됩니다.</p>`;
  rowCount.textContent = "0개 행";
  metricsTitle.textContent = "핵심 수치";
  chartLabel.textContent = "첫 번째 숫자 열 기준";
  insightLabel.textContent = "요약 대기";
  updateStatus("idle");
  drawChart(
    [
      { label: "영업1팀", sales: 216500000, previous: 201300000 },
      { label: "영업2팀", sales: 170500000, previous: 155900000 },
      { label: "영업3팀", sales: 161500000, previous: 151700000 },
    ],
    "부서별 매출액 / 전월매출 비교"
  );
});

[departmentFilter, clientFilter, productFilter].forEach((select) => {
  select.addEventListener("change", renderFilteredMetrics);
});

copyReportButton.addEventListener("click", async () => {
  if (!lastReportText) return;
  await navigator.clipboard.writeText(lastReportText);
  copyReportButton.textContent = "복사됨";
  window.setTimeout(() => {
    copyReportButton.textContent = "복사";
  }, 1200);
});

downloadReportButton.addEventListener("click", () => {
  if (!lastReportText) analyze();
  if (lastReportText) download("insight-report.txt", lastReportText, "text/plain;charset=utf-8");
});

downloadChartButton.addEventListener("click", () => {
  const link = document.createElement("a");
  link.download = "insight-chart.png";
  link.href = chartCanvas.toDataURL("image/png");
  link.click();
});

drawChart(
  [
    { label: "영업1팀", sales: 216500000, previous: 201300000 },
    { label: "영업2팀", sales: 170500000, previous: 155900000 },
    { label: "영업3팀", sales: 161500000, previous: 151700000 },
  ],
  "부서별 매출액 / 전월매출 비교"
);
updateApiKeyStatus();
