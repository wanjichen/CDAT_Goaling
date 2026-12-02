// Test Modules page script (isolated).
// Intentionally does not depend on index.js to avoid coupling.

const TEST_DATA_ROW_SELECTOR = '#testTable tbody tr:not(.empty-state-row)';

// --- Autosave (in-place) helpers ---
// Debounce per-row+field so typing doesn't spam the server.
const _testAutoSaveTimers = new Map();

function _testAutoSaveKey(rowId, type) {
  return `${rowId}|${type}`;
}

function scheduleTestAutoSave(row, type, delayMs = 650) {
  if (!row) return;
  const rowId = row.getAttribute('data-id');
  if (!rowId) return;

  const key = _testAutoSaveKey(rowId, type);
  if (_testAutoSaveTimers.has(key)) {
    clearTimeout(_testAutoSaveTimers.get(key));
  }

  _testAutoSaveTimers.set(key, setTimeout(async () => {
    const input = (type === 'goal')
      ? row.querySelector('.goal-input')
      : (type === 'comment')
        ? row.querySelector('.comment-input')
        : row.querySelector('.cellqty-input');
    if (!input) return;

    const current = String(input.value ?? '');
    const original = String(input.getAttribute('data-original') ?? '');
    if (current === original) return;

    await saveTestRowInternal(row, type, { silent: true });
  }, delayMs));
}

function getAppBasePath() {
  const match = window.location.pathname.match(/^(.*)\/(index\.html|test\.html|test)$/i);
  if (match && match[1]) return match[1];
  // Also handle /CDAT_Goaling/test.html?...
  const idx = window.location.pathname.toLowerCase().lastIndexOf('/test.html');
  if (idx > 0) return window.location.pathname.substring(0, idx);
  // Also handle /CDAT_Goaling/test?...
  const idx2 = window.location.pathname.toLowerCase().lastIndexOf('/test');
  if (idx2 > 0) return window.location.pathname.substring(0, idx2);
  return '';
}

function apiUrl(path) {
  return `${getAppBasePath()}${path}`;
}

// If this row belongs to a collapsed/expanded group (STHI/HDMx grouping view),
// recalculate that group's header aggregates so they stay in sync with edits.
function refreshGroupHeaderIfNeeded(row) {
  if (typeof window.refreshGroupAggregatesForRow === 'function') {
    window.refreshGroupAggregatesForRow(row);
  }
}

function getCurrentTestPageFromUrl() {
  const u = new URL(window.location.href);
  return (u.searchParams.get('page') || 'BI').trim();
}

function showToast(message, type = 'info', timeoutMs = 2800) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);

  setTimeout(() => {
    el.classList.add('toast-hide');
    setTimeout(() => el.remove(), 250);
  }, timeoutMs);
}

function getVisibleTestRows() {
  return getTestDataRows().filter(r => r.style.display !== 'none');
}

function getCellTextForCsv(cell) {
  if (!cell) return '';
  const input = cell.querySelector('input, textarea');
  if (input) return String(input.value ?? '').trim();
  return String(cell.textContent ?? '').trim();
}

function escapeCsv(value) {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

window.exportTestToCSV = function exportTestToCSV() {
  const table = document.getElementById('testTable');
  if (!table) return;

  const headers = Array.from(table.querySelectorAll('thead tr th')).map(th => (th.textContent || '').trim());
  const rows = getVisibleTestRows().map(tr => {
    const cells = Array.from(tr.querySelectorAll('td'));
    return cells.map(getCellTextForCsv);
  });

  const lines = [];
  lines.push(headers.map(escapeCsv).join(','));
  rows.forEach(r => lines.push(r.map(escapeCsv).join(',')));

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const page = getCurrentTestPageFromUrl();
  a.href = url;
  a.download = `test_${page}_export.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

// Save-all batch editing is intentionally removed: edits auto-save in-place now.

window.openTestModal = function openTestModal() {
  const overlay = document.getElementById('testModalOverlay');
  if (overlay) overlay.classList.add('active');
};

window.closeTestModal = function closeTestModal() {
  const overlay = document.getElementById('testModalOverlay');
  if (overlay) overlay.classList.remove('active');
};

window.submitNewTestGoal = async function submitNewTestGoal() {
  const btn = document.getElementById('btn-test-modal-submit');
  const originalText = btn ? btn.innerText : '';

  const pg3 = (document.getElementById('t_pg3')?.value || '').trim();
  const dlcpEl = document.getElementById('t_dlcp');
  const dlcp = dlcpEl ? (dlcpEl.value || '').trim().toUpperCase() : '';
  const oper = (document.getElementById('t_oper')?.value || '').trim();
  const goal = (document.getElementById('t_goal')?.value || '').trim();
  const cellQtyRaw = (document.getElementById('t_cellqty')?.value || '').trim();
  const page = getCurrentTestPageFromUrl();

  if (!pg3 || !oper || !goal || cellQtyRaw === '') {
    showToast('Please fill in all required fields (*)', 'error');
    return;
  }

  // HDMx: integer-only (>= 0). STHI/BI/V8: allow up to 1 decimal place (>= 0).
  if (page === 'HDMx') {
    if (!/^\d+$/.test(cellQtyRaw)) {
      showToast('Cell Qty must be an integer >= 0', 'error');
      return;
    }
  } else {
    if (!/^\d+(\.\d)?$/.test(cellQtyRaw) || Number(cellQtyRaw) < 0) {
      showToast('Link Qty must be a number >= 0 (max 1 decimal place)', 'error');
      return;
    }
  }

  if (btn) { btn.innerText = '...'; btn.disabled = true; }
  try {
    const payload = { prodgroup3: pg3, operation: oper, goal: goal, cell_qty: cellQtyRaw, page: page };
    if (dlcp) {
      payload.dlcp = dlcp;
    }
    const res = await fetch(apiUrl('/api/test/add-new-goal'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (!res.ok || json.status !== 'success') {
      throw new Error(json.message || `HTTP ${res.status}`);
    }
    // Server may return MOR/Capacity/TR if it could infer MOR from existing rows.
    if (json && (typeof json.capacity !== 'undefined' || typeof json.mor !== 'undefined')) {
      const cap = (json.capacity === null || json.capacity === undefined) ? 'N/A' : Number(json.capacity).toFixed(1);
      const mor = (json.mor === null || json.mor === undefined) ? 'N/A' : String(json.mor);
      showToast(`New goal added. MOR=${mor}, Capacity=${cap}.`, 'success');
    } else {
      showToast('New goal added.', 'success');
    }
    closeTestModal();
    // Keep existing behavior (simple + safe): reload so the row appears and grouping logic applies.
    // NOTE: If you ever switch to in-place insert, you can remove this reload.
    window.location.reload();
  } catch (e) {
    showToast(String(e.message || e), 'error');
  } finally {
    if (btn) { btn.innerText = originalText; btn.disabled = false; }
  }
};

function setInputDirtyState(input, isDirty) {
  if (!input) return;
  if (isDirty) input.classList.add('input-dirty');
  else input.classList.remove('input-dirty');
}

function showActions(actionGroup) {
  if (!actionGroup) return;
  actionGroup.classList.add('show-actions');
}

function hideActions(actionGroup) {
  if (!actionGroup) return;
  actionGroup.classList.remove('show-actions');
}

function getTestDataRows() {
  return Array.from(document.querySelectorAll(TEST_DATA_ROW_SELECTOR));
}

function getTestCellValue(td, toLower = true) {
  if (!td) return '';
  const input = td.querySelector('input.table-input, textarea.table-input');
  let val = input ? String(input.value ?? '').trim() : String(td.textContent ?? '').trim();
  return toLower ? val.toLowerCase() : val;
}

function parseTestNumber(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  const n = parseFloat(s);
  return Number.isNaN(n) ? 0 : n;
}

function calculateUniqueTestCommitTotals(rows) {
  const groups = new Map();

  rows.forEach(row => {
    const prodgroup3 = (row.getAttribute('data-group') ||
      getTestCellValue(row.querySelector('td[data-col="prodgroup3"]'), false)).trim();
    const dlcp = getTestCellValue(row.querySelector('td[data-col="dlcp"]'), false);
    const commit1 = parseTestNumber(getTestCellValue(row.querySelector('td[data-col="commit1"]'), false));
    const commit2 = parseTestNumber(getTestCellValue(row.querySelector('td[data-col="commit2"]'), false));

    if (!groups.has(prodgroup3)) groups.set(prodgroup3, new Map());
    const commitments = groups.get(prodgroup3);
    const existing = commitments.get(dlcp);
    commitments.set(dlcp, {
      commit1: existing ? Math.max(existing.commit1, commit1) : commit1,
      commit2: existing ? Math.max(existing.commit2, commit2) : commit2
    });
  });

  const totals = { commit1: 0, commit2: 0 };
  groups.forEach(commitments => {
    commitments.forEach(values => {
      totals.commit1 += values.commit1;
      totals.commit2 += values.commit2;
    });
  });
  return totals;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function formatPercent(pct) {
  if (!Number.isFinite(pct)) return '';
  return `${Math.round(pct)}%`;
}

function ensureProgressCell(td) {
  if (!td) return null;
  if (td.querySelector('.progress-wrap')) return td;

  td.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'progress-wrap';

  const track = document.createElement('div');
  track.className = 'progress-track';

  const fill = document.createElement('div');
  fill.className = 'progress-fill';
  track.appendChild(fill);

  const label = document.createElement('span');
  label.className = 'progress-label';
  label.textContent = '';

  wrap.appendChild(track);
  wrap.appendChild(label);
  td.appendChild(wrap);
  return td;
}

function setProgress(td, outputVal, goalVal) {
  if (!td) return;
  ensureProgressCell(td);

  const fill = td.querySelector('.progress-fill');
  const label = td.querySelector('.progress-label');
  if (!fill || !label) return;

  const outN = parseTestNumber(outputVal);
  const goalN = parseTestNumber(goalVal);

  let pct = 0;
  if (goalN > 0) pct = (outN / goalN) * 100;

  const pctClamped = (window.ProgressScale && window.ProgressScale.clamp)
    ? window.ProgressScale.clamp(pct, 0, 200)
    : clamp(pct, 0, 200);

  const pctForWidth = (window.ProgressScale && window.ProgressScale.clamp)
    ? window.ProgressScale.clamp(pctClamped, 0, 100)
    : clamp(pctClamped, 0, 100);
  fill.style.width = `${pctForWidth}%`;

  // Gradual fill color (red→orange→green). Keep class thresholds for semantics.
  if (window.ProgressScale && typeof window.ProgressScale.fillGradientCss === 'function') {
    fill.style.background = window.ProgressScale.fillGradientCss(pct);
  } else {
    fill.style.background = '';
  }

  fill.classList.remove('is-ok', 'is-warn', 'is-bad');
  const cls = (window.ProgressScale && window.ProgressScale.classifyProgress)
    ? window.ProgressScale.classifyProgress(pct, outN, goalN)
    : (goalN <= 0 && outN <= 0 ? '' : (pct >= 100 ? 'is-ok' : (pct >= 50 ? 'is-warn' : 'is-bad')));
  if (cls) fill.classList.add(cls);

  label.textContent = goalN > 0 ? formatPercent(pct) : '';
  td.title = goalN > 0 ? `${outN} / ${goalN} (${pct.toFixed(1)}%)` : `${outN} / ${goalN}`;
}

function updateTestProgressBars() {
  // Per-row progress
  getTestDataRows().forEach(row => {
    const tdProgress = row.querySelector('td[data-col="progress"]');
    if (!tdProgress) return;

    const tdOut = row.querySelector('td[data-col="output"]');
    const outVal = getTestCellValue(tdOut, false);

    const tdGoal = row.querySelector('td[data-col="goal"]');
    const goalVal = getTestCellValue(tdGoal, false);

    setProgress(tdProgress, outVal, goalVal);
  });

  // Footer total progress
  const footerProgress = document.getElementById('test-total-progress');
  const footerOut = document.getElementById('test-total-output');
  const footerGoal = document.getElementById('test-total-goal');
  if (footerProgress && footerOut && footerGoal) {
    setProgress(footerProgress, footerOut.textContent, footerGoal.textContent);
  }
}

// Update QPS1 warning highlight for STHI tab (goal < qps1)
function updateQps1Warnings() {
  // Only apply on STHI page
  if (getCurrentTestPageFromUrl() !== 'STHI') return;
  
  getTestDataRows().forEach(row => {
    const tdQps1 = row.querySelector('td[data-col="qps1"]');
    if (!tdQps1) return;
    
    const qps1Val = parseTestNumber(getTestCellValue(tdQps1, false));
    const tdGoal = row.querySelector('td[data-col="goal"]');
    const goalVal = parseTestNumber(getTestCellValue(tdGoal, false));
    
    // Add or remove warning class based on comparison (qps1 > goal means goal < qps1)
    // Skip if QPS1 is negative
    if (qps1Val >= 0 && goalVal < qps1Val) {
      tdQps1.classList.add('qps1-warning');
    } else {
      tdQps1.classList.remove('qps1-warning');
    }
  });
}

function formatTestGoal(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function setTotalText(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  if (id === 'test-total-goal') {
    el.textContent = value === 0 ? '' : formatTestGoal(value);
    return;
  }
  const ONE_DECIMAL_IDS = ['test-total-tr', 'test-total-link_cell_qty', 'test-total-capacity', 'test-total-output'];
  const decimals = ONE_DECIMAL_IDS.includes(id) ? 1 : 3;
  el.textContent = value === 0 ? '' : String(Number(value.toFixed(decimals)));
}

function calculateTestTotals() {
  const rows = getTestDataRows();
  const page = getCurrentTestPageFromUrl();
  const deduplicateCommits = page === 'HDMx' || page === 'STHI';
  const commitRows = [];

  let totalShiftStartWip = 0;
  let totalSfgiWip = 0;
  let totalStartWipOnhold = 0;
  let totalCommit1 = 0;
  let totalCommit2 = 0;
  let totalQps1 = 0;
  let totalMor = 0;
  // TR is display-only (DB value). We still sum the displayed TR values for the footer.
  let totalTr = 0;
  let totalCellQty = 0;
  let totalCapacity = 0;
  let totalGoal = 0;
  let totalOutput = 0;

  rows.forEach(row => {
    if (row.style.display === 'none') return;
    // Skip group header rows (STHI/HDMx grouping view) - they only display
    // aggregated summary values, not real data. Their child rows are still
    // included below (even collapsed ones), so counting the header too
    // would double-count every group's totals.
    if (row.classList.contains('group-header-row')) return;

    const getVal = (col) => {
      const td = row.querySelector(`td[data-col="${col}"]`);
      if (!td) return 0;
      return parseTestNumber(getTestCellValue(td, false));
    };

    totalShiftStartWip += getVal('shift_start_wip');
    totalSfgiWip += getVal('sfgi_wip');
    totalStartWipOnhold += getVal('start_wip_onhold');
    if (deduplicateCommits) {
      commitRows.push(row);
    } else {
      totalCommit1 += getVal('commit1');
      totalCommit2 += getVal('commit2');
    }
    totalQps1 += getVal('qps1');
    totalMor += getVal('mor');
    totalTr += getVal('tr');
    totalCellQty += getVal('link_cell_qty');
    totalCapacity += getVal('capacity');

    // Goal is editable: read from the input if present.
    const goalTd = row.querySelector('td[data-col="goal"]');
    if (goalTd) {
      totalGoal += parseTestNumber(getTestCellValue(goalTd, false));
    }

    totalOutput += getVal('output');
  });

  if (deduplicateCommits) {
    const commitTotals = calculateUniqueTestCommitTotals(commitRows);
    totalCommit1 = commitTotals.commit1;
    totalCommit2 = commitTotals.commit2;
  }

  setTotalText('test-total-shift_start_wip', totalShiftStartWip);
  setTotalText('test-total-sfgi_wip', totalSfgiWip);
  setTotalText('test-total-start_wip_onhold', totalStartWipOnhold);
  setTotalText('test-total-commit1', totalCommit1);
  setTotalText('test-total-commit2', totalCommit2);
  setTotalText('test-total-tr', totalTr);
  setTotalText('test-total-link_cell_qty', totalCellQty);
  setTotalText('test-total-capacity', totalCapacity);
  setTotalText('test-total-qps1', totalQps1);
  setTotalText('test-total-goal', totalGoal);
  setTotalText('test-total-output', totalOutput);

  // Highlight total QPS1 in red if it exceeds total Goal (STHI only)
  if (getCurrentTestPageFromUrl() === 'STHI') {
    const qps1TotalEl = document.getElementById('test-total-qps1');
    if (qps1TotalEl && totalQps1 > 0 && totalGoal > 0 && totalQps1 > totalGoal) {
      qps1TotalEl.classList.add('qps1-warning');
    } else if (qps1TotalEl) {
      qps1TotalEl.classList.remove('qps1-warning');
    }
  }

  updateTestProgressBars();
}

window.sortTestTable = function sortTestTable(thElement, colName) {
  const table = document.getElementById('testTable');
  if (!table) return;
  const tbody = table.querySelector('tbody');
  if (!tbody) return;

  const rows = Array.from(tbody.querySelectorAll('tr:not(.empty-state-row)'));
  if (rows.length === 0) return;

  let dir = 'asc';
  if (thElement.getAttribute('data-sort') === 'asc') dir = 'desc';

  table.querySelectorAll('th.sortable').forEach(el => {
    el.setAttribute('data-sort', '');
    const icon = el.querySelector('.sort-icon');
    if (icon) icon.innerText = '⇕';
  });

  thElement.setAttribute('data-sort', dir);
  const icon = thElement.querySelector('.sort-icon');
  if (icon) icon.innerText = dir === 'asc' ? '⇑' : '⇓';

  const numericCols = [
    'shift_start_wip',
    'sfgi_wip',
    'start_wip_onhold',
    'commit1',
    'commit2',
  'qtg1',
    'qps1',
  'stg1',
  'qtg2',
  'qps2',
  'stg2',
    'mor',
    'tr',
    'link_cell_qty',
    'capacity',
    'goal',
    'output',
    'progress',
  ];
  const isNumeric = numericCols.includes(colName);

  rows.sort((a, b) => {
    // Progress is computed: output/goal percentage.
    if (colName === 'progress') {
      const outA = parseTestNumber(getTestCellValue(a.querySelector('td[data-col="output"]'), false));
      const goalA = parseTestNumber(getTestCellValue(a.querySelector('td[data-col="goal"]'), false));
      const outB = parseTestNumber(getTestCellValue(b.querySelector('td[data-col="output"]'), false));
      const goalB = parseTestNumber(getTestCellValue(b.querySelector('td[data-col="goal"]'), false));

      const pctA = goalA > 0 ? (outA / goalA) : -1;
      const pctB = goalB > 0 ? (outB / goalB) : -1;

      return dir === 'asc' ? (pctA - pctB) : (pctB - pctA);
    }

    const tdA = a.querySelector(`td[data-col="${colName}"]`);
    const tdB = b.querySelector(`td[data-col="${colName}"]`);

    let valA = getTestCellValue(tdA);
    let valB = getTestCellValue(tdB);

    if (isNumeric) {
      const nA = parseTestNumber(valA);
      const nB = parseTestNumber(valB);
      return dir === 'asc' ? (nA - nB) : (nB - nA);
    }

    return dir === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
  });

  rows.forEach(r => tbody.appendChild(r));
  calculateTestTotals();
  // Columns can reflow slightly after DOM operations; keep pinned offsets correct.
  const tableEl = document.getElementById('testTable');
  if (tableEl) {
    const evt = new Event('resize');
    window.dispatchEvent(evt);
  }
};

window.applyTestFilters = function applyTestFilters() {
  const table = document.getElementById('testTable');
  if (!table) return;

  const filterInputs = Array.from(table.querySelectorAll('thead tr.filter-row input.filter-input-field'));
  const filters = filterInputs
    .map(inp => ({
      col: inp.getAttribute('data-filter-col'),
      val: String(inp.value ?? '').trim().toLowerCase(),
    }))
    .filter(f => f.col && f.val !== '');

  const rows = getTestDataRows();
  rows.forEach(row => {
    let isMatch = true;

    for (const f of filters) {
      const td = row.querySelector(`td[data-col="${f.col}"]`);
      const cellVal = getTestCellValue(td, true);
      if (!cellVal.includes(f.val)) {
        isMatch = false;
        break;
      }
    }

    row.style.display = isMatch ? '' : 'none';
  });

  calculateTestTotals();
  // Filtering can change scrollbar presence and widths.
  const evt = new Event('resize');
  window.dispatchEvent(evt);
  
  // Reapply row striping after filtering (for grouped views)
  if (typeof window.applyRowStriping === 'function') {
    window.applyRowStriping();
  }
};

// Shift View dropdown uses a GET form submit (same as assembly), so no JS is needed.

window.handleTestInput = function handleTestInput(input, type) {
  const row = input.closest('tr');
  const rowId = row.getAttribute('data-id');
  // Enforce integer-only for Cell Qty at the UI level (HDMx only; STHI/BI/V8 allow decimals).
  if (type === 'cellqty') {
    const currentPage = getCurrentTestPageFromUrl();
    const raw = String(input.value ?? '');
    if (currentPage === 'HDMx') {
      // Keep only digits (no decimals or negatives) for HDMx. Empty is allowed (means NULL).
      const sanitized = raw.replace(/[^0-9]/g, '');
      if (sanitized !== raw) input.value = sanitized;
    } else {
      // Allow one decimal place for STHI, BI, V8 Link Qty
      const sanitized = raw.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
      if (sanitized !== raw) input.value = sanitized;
    }
  }

  const val = input.value;
  const original = input.getAttribute('data-original');
  setInputDirtyState(input, String(val) !== String(original));

  let actionGroup;
  if (type === 'goal') {
    actionGroup = document.getElementById(`group-goal-${rowId}`);
    const goalInput = row.querySelector('.goal-input');
    const isGoalDirty = String(goalInput.value) !== String(goalInput.getAttribute('data-original'));
  if (isGoalDirty) showActions(actionGroup);
    else hideActions(actionGroup);

  // Keep totals live as the user types.
  calculateTestTotals();
  refreshGroupHeaderIfNeeded(row);
  // Update QPS1 warning highlight when goal changes (STHI only)
  updateQps1Warnings();
  scheduleTestAutoSave(row, 'goal');
  } else if (type === 'comment') {
    actionGroup = document.getElementById(`group-comment-${rowId}`);
    const commentInput = row.querySelector('.comment-input');
    const isDirty = String(commentInput.value) !== String(commentInput.getAttribute('data-original'));
    if (isDirty) showActions(actionGroup);
    else hideActions(actionGroup);

  scheduleTestAutoSave(row, 'comment', 900);
  } else if (type === 'cellqty') {
    actionGroup = document.getElementById(`group-cellqty-${rowId}`);
    const qtyInput = row.querySelector('.cellqty-input');
    const isDirty = String(qtyInput.value) !== String(qtyInput.getAttribute('data-original'));
    if (isDirty) showActions(actionGroup);
    else hideActions(actionGroup);

    // Live-preview Capacity as the user types, before the server round-trip
    // (same formula the backend uses in /api/test/update-cellqty):
    //   STHI, BI, V8: capacity = mor * qty
    //   HDMx (and others): capacity = mor * qty / 30
    previewTestCapacity(row);

    calculateTestTotals();
    refreshGroupHeaderIfNeeded(row);
  scheduleTestAutoSave(row, 'cellqty');
  }
};

// Recalculate and display the Capacity cell client-side from the row's
// current MOR and the in-progress Cell Qty input value. This is purely a
// preview - the server remains the source of truth and overwrites this
// value once the autosave round-trip completes (see saveTestRowInternal).
function previewTestCapacity(row) {
  if (!row) return;
  const capTd = row.querySelector('td[data-col="capacity"]');
  const qtyInput = row.querySelector('.cellqty-input');
  const morTd = row.querySelector('td[data-col="mor"]');
  if (!capTd || !qtyInput) return;

  const rawQty = String(qtyInput.value ?? '').trim();
  if (rawQty === '') {
    capTd.textContent = '0';
    return;
  }

  const qtyVal = parseFloat(rawQty);
  const morVal = parseFloat((morTd?.textContent || '').trim()) || 0;
  if (!Number.isFinite(qtyVal)) return;

  const currentPage = getCurrentTestPageFromUrl();
  const capacityVal = (currentPage === 'STHI' || currentPage === 'BI' || currentPage === 'V8')
    ? morVal * qtyVal
    : (morVal * qtyVal) / 30.0;

  capTd.textContent = Number.isFinite(capacityVal) ? capacityVal.toFixed(1) : '';
}

window.cancelTestRow = function cancelTestRow(btn, type) {
  const row = btn.closest('tr');
  if (type === 'goal') {
    const goalInput = row.querySelector('.goal-input');
    goalInput.value = goalInput.getAttribute('data-original') || '';
    setInputDirtyState(goalInput, false);
    hideActions(document.getElementById(`group-goal-${row.getAttribute('data-id')}`));
  calculateTestTotals();
  refreshGroupHeaderIfNeeded(row);
  } else if (type === 'comment') {
    const c = row.querySelector('.comment-input');
    c.value = c.getAttribute('data-original') || '';
    setInputDirtyState(c, false);
    hideActions(document.getElementById(`group-comment-${row.getAttribute('data-id')}`));
  } else if (type === 'cellqty') {
    const qty = row.querySelector('.cellqty-input');
    qty.value = qty.getAttribute('data-original') || '';
    setInputDirtyState(qty, false);
    hideActions(document.getElementById(`group-cellqty-${row.getAttribute('data-id')}`));
    previewTestCapacity(row);
    calculateTestTotals();
    refreshGroupHeaderIfNeeded(row);
  }
};

async function saveTestRowInternal(row, type, options = {}) {
  const { silent = false } = options;
  const id = row.getAttribute('data-id');

  const url = (type === 'goal')
    ? apiUrl('/api/test/update-goal')
    : (type === 'cellqty')
      ? apiUrl('/api/test/update-cellqty')
    : apiUrl('/api/test/update-comment');

  const payload = { id: id };

  if (type === 'goal') {
    const rawGoal = row.querySelector('.goal-input').value;

    // Keep semantics: empty means NULL.
    payload.manual_goal = rawGoal === '' ? null : rawGoal;
  } else if (type === 'cellqty') {
    const rawQty = String(row.querySelector('.cellqty-input').value ?? '').trim();
    payload.cell_qty = rawQty === '' ? null : rawQty;
    payload.module = getCurrentTestPageFromUrl();  // Send module so backend knows STHI allows decimals
  } else if (type === 'comment') {
    payload.comment = row.querySelector('.comment-input').value;
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    // Backend should always return JSON, but if IIS/proxy returns HTML (500/502/etc)
    // res.json() throws "Unexpected end of JSON input". Read text first and parse safely.
    const raw = await res.text();
    let data;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }

    if (!res.ok || !data || data.status !== 'success') {
      const msg = (data && data.message)
        ? data.message
        : (raw ? raw.slice(0, 240) : `HTTP ${res.status}`);
      throw new Error(msg);
    }

    const newId = data.new_id;
    if (newId) row.setAttribute('data-id', newId);

    if (type === 'goal') {
      const goalInput = row.querySelector('.goal-input');
      // Sync from server (supports fallback-to-original behavior when input is blank).
      if (data && typeof data.goal !== 'undefined') {
        goalInput.value = data.goal === null ? '' : formatTestGoal(Number(data.goal));
      }
      goalInput.setAttribute('data-original', goalInput.value);
      setInputDirtyState(goalInput, false);
      hideActions(document.getElementById(`group-goal-${id}`));

  // TR is display-only on the client. Do not overwrite it here.

  if (!silent) showToast('Saved.', 'success');
  calculateTestTotals();
  refreshGroupHeaderIfNeeded(row);
    } else if (type === 'cellqty') {
      const qtyInput = row.querySelector('.cellqty-input');
      // Sync from server in case the backend coerces/normalizes the value.
      if (data && typeof data.link_cell_qty !== 'undefined') {
        const qtyVal = data.link_cell_qty;
        if (qtyVal === null || qtyVal === undefined) {
          qtyInput.value = '';
        } else {
          // For STHI/BI/V8: show as integer if whole, else 1 decimal place.
          const currentPage = getCurrentTestPageFromUrl();
          if (currentPage === 'HDMx') {
            qtyInput.value = String(qtyVal);
          } else {
            const n = Number(qtyVal);
            qtyInput.value = Number.isInteger(n) ? String(n) : n.toFixed(1);
          }
        }
      }
      qtyInput.setAttribute('data-original', String(qtyInput.value ?? ''));
      setInputDirtyState(qtyInput, false);
      hideActions(document.getElementById(`group-cellqty-${id}`));

      // Goal is NOT updated when Cell Qty changes (for both HDMx and STHI).
      // Only Capacity is auto-calculated.

  // TR is display-only on the client. Do not overwrite it here.

      // Update capacity cell from server response.
      const capTd = row.querySelector('td[data-col="capacity"]');
      if (capTd && data && typeof data.capacity !== 'undefined') {
        if (data.capacity === null || data.capacity === undefined || data.capacity === '') {
          capTd.textContent = '';
        } else {
          const n = Number(data.capacity);
          capTd.textContent = Number.isFinite(n) ? n.toFixed(1) : String(data.capacity);
        }
      }

      // Debug: show module in toast if available
      if (!silent) {
        const debugModule = data.debug_module || 'unknown';
        showToast(`Saved. (module=${debugModule}, capacity=${data.capacity})`, 'success');
      }
      calculateTestTotals();
      refreshGroupHeaderIfNeeded(row);
    } else {
      const c = row.querySelector('.comment-input');
      c.setAttribute('data-original', c.value);
      setInputDirtyState(c, false);
      hideActions(document.getElementById(`group-comment-${id}`));
      if (!silent) showToast('Saved.', 'success');
    }
  } catch (e) {
    showToast(String(e.message || e), 'error');
  }
}

// --- Row deletion (soft-delete) ---
async function confirmDeleteTestGroup(btnEl, headerRow, prodgroup3) {
  const childRows = getTestDataRows().filter(row =>
    row.classList.contains('child-row') && row.getAttribute('data-group') === prodgroup3
  );
  const id = childRows[0]?.getAttribute('data-id');
  if (!id) {
    showToast('Cannot delete group: row ID is missing.', 'error');
    return;
  }
  const msg = `Delete all rows for Prodgroup3: ${prodgroup3}?\n\nAll DLCP rows in this group will be deleted.`;
  if (!window.confirm(msg)) return;

  btnEl.disabled = true;
  try {
    const res = await fetch(apiUrl('/api/test/delete-group'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id })
    });
    const raw = await res.text();
    let data;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
    if (!res.ok || !data || data.status !== 'success') {
      const message = (data && data.message) ? data.message : (raw ? raw.slice(0, 240) : `HTTP ${res.status}`);
      throw new Error(message);
    }

    headerRow.remove();
    childRows.forEach(row => row.remove());
    calculateTestTotals();
    showToast('Group deleted.', 'success');
  } catch (e) {
    showToast(String(e.message || e), 'error');
  } finally {
    btnEl.disabled = false;
  }
}

window.confirmDeleteTestRow = async function confirmDeleteTestRow(btnEl) {
  const row = btnEl && btnEl.closest ? btnEl.closest('tr') : null;
  const id = row ? row.getAttribute('data-id') : null;
  if (!row || !id) return;

  const pg3 = (row.querySelector('td[data-col="prodgroup3"]')?.textContent || '').trim();
  const oper = (row.querySelector('td[data-col="operation"]')?.textContent || '').trim();

  const msg = `Delete this row?\n\nProdgroup3: ${pg3}\nOperation: ${oper}\n\nThis will delete the record.`;
  if (!window.confirm(msg)) return;

  btnEl.disabled = true;
  try {
    const res = await fetch(apiUrl('/api/test/delete-row'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id })
    });

    const raw = await res.text();
    let data;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }

    if (!res.ok || !data || data.status !== 'success') {
      const msg = (data && data.message) ? data.message : (raw ? raw.slice(0, 240) : `HTTP ${res.status}`);
      throw new Error(msg);
    }

    row.remove();
    refreshGroupHeaderIfNeeded(row);
    calculateTestTotals();
    showToast('Row deleted.', 'success');
  } catch (e) {
    showToast(String(e.message || e), 'error');
  } finally {
    btnEl.disabled = false;
  }
};

window.saveTestRow = async function saveTestRow(btn, type) {
  const row = btn.closest('tr');
  try {
    btn.disabled = true;
    await saveTestRowInternal(row, type, { silent: false });
  } finally {
    btn.disabled = false;
  }
};

document.addEventListener('DOMContentLoaded', () => {
  // Cell Qty: enforce integer-only even while typing (HDMx only).
  // STHI, BI, and V8 allow one decimal place for Link Qty.
  // Some browsers allow '.', 'e', '+', '-' temporarily on <input type="number">.
  const currentPage = getCurrentTestPageFromUrl();
  document.querySelectorAll('#testTable input.cellqty-input').forEach((el) => {
    el.addEventListener('keydown', (ev) => {
      if (currentPage === 'HDMx') {
        // Block all non-integer characters for HDMx
        const blocked = ['.', ',', 'e', 'E', '+', '-'];
        if (blocked.includes(ev.key)) ev.preventDefault();
      } else {
        // Allow decimal point for STHI, BI, V8; block others
        const blocked = [',', 'e', 'E', '+', '-'];
        if (blocked.includes(ev.key)) ev.preventDefault();
      }
    });
  });

  function updateTestPinnedOffsets() {
    const table = document.getElementById('testTable');
    if (!table) return;

    const headerRow = table.querySelector('thead tr:first-child');
    if (!headerRow) return;

    const getWidth = (colName) => {
      const th = headerRow.querySelector(`th[data-col="${colName}"]`);
      if (!th) return 0;
      if (th.style.display === 'none') return 0;
      return th.offsetWidth || 0;
    };

    const currentPage = getCurrentTestPageFromUrl();

    // Calculate offsets based on the current page
    if (currentPage === 'STHI') {
      // STHI has 6 pinned columns
      const w1 = getWidth('prodgroup3');
      const w2 = getWidth('operation');
      const w3 = getWidth('dlcp');
      const w4 = getWidth('shift_start_wip');
      const w5 = getWidth('sfgi_wip');
      const w6 = getWidth('commit1');

      const left1 = 0;
      const left2 = left1 + w1;
      const left3 = left2 + w2;
      const left4 = left3 + w3;
      const left5 = left4 + w4;
      const left6 = left5 + w5;

      table.style.setProperty('--test-pinned-left-1', `${left1}px`);
      table.style.setProperty('--test-pinned-left-2', `${left2}px`);
      table.style.setProperty('--test-pinned-left-3', `${left3}px`);
      table.style.setProperty('--test-pinned-left-4', `${left4}px`);
      table.style.setProperty('--test-pinned-left-5', `${left5}px`);
      table.style.setProperty('--test-pinned-left-6', `${left6}px`);
    } else if (currentPage === 'OLB') {
      // OLB has 3 pinned columns: prodgroup3, operation, shift_start_wip
      const w1 = getWidth('prodgroup3');
      const w2 = getWidth('operation');
      const w3 = getWidth('shift_start_wip');

      const left1 = 0;
      const left2 = left1 + w1;
      const left3 = left2 + w2;

      table.style.setProperty('--test-pinned-left-1', `${left1}px`);
      table.style.setProperty('--test-pinned-left-2', `${left2}px`);
      table.style.setProperty('--test-pinned-left-3', `${left3}px`);
    } else if (currentPage === 'PHVI') {
      // PHVI has 3 pinned columns: prodgroup3, operation, shift_start_wip
      const w1 = getWidth('prodgroup3');
      const w2 = getWidth('operation');
      const w3 = getWidth('shift_start_wip');

      const left1 = 0;
      const left2 = left1 + w1;
      const left3 = left2 + w2;

      table.style.setProperty('--test-pinned-left-1', `${left1}px`);
      table.style.setProperty('--test-pinned-left-2', `${left2}px`);
      table.style.setProperty('--test-pinned-left-3', `${left3}px`);
    } else if (currentPage === 'HDMx') {
      // HDMx has 5 pinned columns: prodgroup3, operation, dlcp, shift_start_wip, commit1
      const w1 = getWidth('prodgroup3');
      const w2 = getWidth('operation');
      const w3 = getWidth('dlcp');
      const w4 = getWidth('shift_start_wip');
      const w6 = getWidth('commit1');

      const left1 = 0;
      const left2 = left1 + w1;
      const left3 = left2 + w2;
      const left4 = left3 + w3;
      const left6 = left4 + w4;

      table.style.setProperty('--test-pinned-left-1', `${left1}px`);
      table.style.setProperty('--test-pinned-left-2', `${left2}px`);
      table.style.setProperty('--test-pinned-left-3', `${left3}px`);
      table.style.setProperty('--test-pinned-left-4', `${left4}px`);
      table.style.setProperty('--test-pinned-left-6', `${left6}px`);
    } else {
      // Other tabs (BI, V8) have 3 or 2 pinned columns
      const w1 = getWidth('prodgroup3');
      const w2 = getWidth('operation');
      const w3 = getWidth('dlcp');

      const left1 = 0;
      const left2 = left1 + w1;
      const left3 = left2 + w2;

      table.style.setProperty('--test-pinned-left-1', `${left1}px`);
      table.style.setProperty('--test-pinned-left-2', `${left2}px`);
      table.style.setProperty('--test-pinned-left-3', `${left3}px`);
    }

    updateTestPinnedLastDivider(table);
  }

  function updateTestPinnedLastDivider(table) {
    if (!table) return;

    table.querySelectorAll('.pinned-last').forEach(el => el.classList.remove('pinned-last'));

    const currentPage = getCurrentTestPageFromUrl();
    
    if (currentPage === 'STHI') {
      // STHI: divider after the 6th pinned column (commit1)
      table.querySelectorAll('.pinned-col.pinned-6').forEach(el => {
        el.classList.add('pinned-last');
      });
    } else if (currentPage === 'OLB') {
      // OLB: divider after the 3rd pinned column (shift_start_wip)
      table.querySelectorAll('.pinned-col.pinned-3').forEach(el => {
        el.classList.add('pinned-last');
      });
    } else if (currentPage === 'PHVI') {
      // PHVI: divider after the 3rd pinned column (shift_start_wip)
      table.querySelectorAll('.pinned-col.pinned-3').forEach(el => {
        el.classList.add('pinned-last');
      });
    } else if (currentPage === 'HDMx') {
      // HDMx: divider after the 5th pinned column (commit1, which is pinned-6)
      table.querySelectorAll('.pinned-col.pinned-6').forEach(el => {
        el.classList.add('pinned-last');
      });
    } else {
      // Other tabs (BI, V8): divider after the 3rd pinned column (dlcp or operation if no dlcp)
      table.querySelectorAll('.pinned-col.pinned-3').forEach(el => {
        el.classList.add('pinned-last');
      });
    }
  }

  // Highlight active tab in the nav-tabs (same behavior as assembly).
  const links = document.querySelectorAll('.nav-tabs a.tab-link[href]');
  links.forEach(link => {
    const href = link.getAttribute('href') || '';
    if (href.includes(`page=${encodeURIComponent(currentPage)}`) || href.endsWith(`page=${currentPage}`)) {
      link.classList.add('active');
    }
  });

  // Keep sticky pinned offsets correct.
  // - Run once immediately
  // - Run again after the browser has laid out fonts/styles
  // - Run on resize
  updateTestPinnedOffsets();
  requestAnimationFrame(() => updateTestPinnedOffsets());
  setTimeout(() => updateTestPinnedOffsets(), 250);
  window.addEventListener('resize', () => updateTestPinnedOffsets());

  // Ensure action buttons start hidden.
  getTestDataRows().forEach(row => {
    hideActions(document.getElementById(`group-goal-${row.getAttribute('data-id')}`));
    hideActions(document.getElementById(`group-comment-${row.getAttribute('data-id')}`));
  hideActions(document.getElementById(`group-cellqty-${row.getAttribute('data-id')}`));
  });

  // Initial totals.
  calculateTestTotals();
  
  // Initial QPS1 warning highlights (STHI only).
  updateQps1Warnings();

  // Defer so table-layout: fixed / fonts settle before measuring.
  setTimeout(updateTestPinnedOffsets, 0);
  setTimeout(updateTestPinnedOffsets, 200);

  window.addEventListener('resize', () => {
  window.requestAnimationFrame(updateTestPinnedOffsets);
  });
});
