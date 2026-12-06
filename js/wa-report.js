const DEFAULT_WA_TEMPLATES = {
  out: {
    header: "Rekap Pengeluaran {account} :",
    item: "{no}. {tanggal} {keterangan} {nominal}",
    subtotal: "Subtotal {bulan_heading}: {subtotal}",
    grandTotal: "GRAND TOTAL PENGELUARAN {account}: {grand_total}",
    empty: "Rekap Pengeluaran {account} :\n\nBelum ada data pengeluaran pada pilihan ini."
  },
  in: {
    header: "Rekap Uang Masuk {account} :",
    item: "{no}. {tanggal} {keterangan} {nominal}",
    subtotal: "Subtotal uang masuk {bulan_heading}: {subtotal}",
    grandTotal: "GRAND TOTAL UANG MASUK {account}: {grand_total}",
    empty: "Rekap Uang Masuk {account} :\n\nBelum ada data uang masuk pada pilihan ini."
  }
};

let waTemplates = cloneDefaultTemplates();
let waTemplatesUpdatedAt = "";
let waReportType = "out";
let waPeriodMode = "day";
let desktopWaPreviewType = "out";
let editingTemplateType = "out";

function cloneDefaultTemplates() {
  return {
    out: { ...DEFAULT_WA_TEMPLATES.out },
    in: { ...DEFAULT_WA_TEMPLATES.in }
  };
}

function normalizeWaTemplatesPayload(raw) {
  const defaults = cloneDefaultTemplates();
  if (!raw || typeof raw !== "object") return defaults;
  return {
    out: { ...defaults.out, ...(raw.out || {}) },
    in: { ...defaults.in, ...(raw.in || {}) }
  };
}

function getWaTemplateStorageKey(account) {
  return "kas_app_wa_templates_v1_" + getAccountSlug(account);
}

function getWaTemplateMetaStorageKey(account) {
  return "kas_app_wa_templates_meta_v1_" + getAccountSlug(account);
}

function loadWaTemplatesMeta() {
  if (!currentAccount) return "";
  return String(localStorage.getItem(getWaTemplateMetaStorageKey(currentAccount)) || "");
}

function loadWaTemplates() {
  const defaults = cloneDefaultTemplates();
  waTemplatesUpdatedAt = loadWaTemplatesMeta();
  if (!currentAccount) return defaults;
  try {
    const raw = JSON.parse(localStorage.getItem(getWaTemplateStorageKey(currentAccount)) || "null");
    return normalizeWaTemplatesPayload(raw);
  } catch {
    return defaults;
  }
}

function saveWaTemplatesLocalOnly(nextTemplates, updatedAt = "") {
  waTemplates = normalizeWaTemplatesPayload(nextTemplates);
  waTemplatesUpdatedAt = String(updatedAt || new Date().toISOString());
  if (currentAccount) {
    localStorage.setItem(getWaTemplateStorageKey(currentAccount), JSON.stringify(waTemplates));
    localStorage.setItem(getWaTemplateMetaStorageKey(currentAccount), waTemplatesUpdatedAt);
  }
}

async function saveWaTemplates(nextTemplates, syncToCloud = true) {
  const updatedAt = new Date().toISOString();
  saveWaTemplatesLocalOnly(nextTemplates, updatedAt);

  if (!syncToCloud || !currentAccount || !getSheetUrl() || currentAccount.mode !== "sheet") {
    return true;
  }

  enqueueSyncOperation({
    action: "save_wa_templates",
    user_id: currentAccount.id,
    wa_templates: waTemplates,
    updated_at: updatedAt
  });

  if (navigator.onLine) {
    return await flushSyncQueue(false);
  }
  return false;
}

function reconcileWaTemplatesFromRemote(remoteTemplates, remoteUpdatedAt) {
  if (!remoteTemplates || typeof remoteTemplates !== "object") return false;

  const hasPendingTemplateSave = syncQueue.some((q) => q.action === "save_wa_templates");
  if (hasPendingTemplateSave) return false;

  const remoteTs = String(remoteUpdatedAt || "");
  const localTs = String(waTemplatesUpdatedAt || loadWaTemplatesMeta() || "");

  if (!localTs || (remoteTs && remoteTs > localTs)) {
    saveWaTemplatesLocalOnly(remoteTemplates, remoteTs || new Date().toISOString());
    return true;
  }
  return false;
}

const MONTHS_ID_LOWER = [
  "januari", "februari", "maret", "april", "mei", "juni",
  "juli", "agustus", "september", "oktober", "november", "desember"
];

function formatFullIndonesianDate(dateStr) {
  const match = String(dateStr || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return String(dateStr || "").trim();
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const dayNum = Number(match[3]);
  const monthName = MONTHS_ID_LOWER[monthIdx] || match[2];
  return `${dayNum} ${monthName} ${year}`;
}

function formatMonthYearLower(ymKey) {
  const match = String(ymKey || "").trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return String(ymKey || "").trim();
  const monthIdx = Number(match[2]) - 1;
  const monthName = MONTHS_ID_LOWER[monthIdx] || match[2];
  return `${monthName} ${match[1]}`;
}

function formatDateSpanLabel(firstDate, lastDate) {
  const d1 = String(firstDate || "").trim();
  const d2 = String(lastDate || "").trim();
  if (!d1 && !d2) return "";
  if (d1 && (!d2 || d1 === d2)) {
    return `tanggal ${formatFullIndonesianDate(d1)}`;
  }
  if (!d1 && d2) {
    return `sampai ${formatFullIndonesianDate(d2)}`;
  }

  const m1 = d1.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const m2 = d2.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m1 && m2 && m1[1] === m2[1] && m1[2] === m2[2]) {
    const monthName = MONTHS_ID_LOWER[Number(m1[2]) - 1] || m1[2];
    return `tanggal ${Number(m1[3])}-${Number(m2[3])} ${monthName} ${m1[1]}`;
  }
  return `${formatFullIndonesianDate(d1)} - ${formatFullIndonesianDate(d2)}`;
}

function getSortedValidDates(txList = []) {
  return (txList || [])
    .map((t) => String(t.tx_date || "").slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
}

function buildRangeLabel(periodMeta = null, txList = []) {
  const validDates = getSortedValidDates(txList);

  if (!periodMeta || periodMeta.mode !== "range") {
    if (!validDates.length) {
      return "semua transaksi";
    }
    const span = formatDateSpanLabel(validDates[0], validDates[validDates.length - 1]);
    return span ? `semua transaksi (${span})` : "semua transaksi";
  }

  if (periodMeta.periodMode === "month") {
    const startM = String(periodMeta.startMonth || "").trim();
    const endM = String(periodMeta.endMonth || "").trim();
    const normalized = startM && endM && startM > endM ? [endM, startM] : [startM, endM];
    const [a, b] = normalized;

    if (a && b && a === b) {
      return `bulan ${formatMonthYearLower(a)}`;
    }
    if (a && b) {
      const mA = a.match(/^(\d{4})-(\d{2})$/);
      const mB = b.match(/^(\d{4})-(\d{2})$/);
      if (mA && mB && mA[1] === mB[1]) {
        const nameA = MONTHS_ID_LOWER[Number(mA[2]) - 1] || mA[2];
        const nameB = MONTHS_ID_LOWER[Number(mB[2]) - 1] || mB[2];
        return `bulan ${nameA}-${nameB} ${mA[1]}`;
      }
      return `bulan ${formatMonthYearLower(a)} - ${formatMonthYearLower(b)}`;
    }
    if (a) return `mulai bulan ${formatMonthYearLower(a)}`;
    if (b) return `sampai bulan ${formatMonthYearLower(b)}`;
    return "";
  }

  const startD = String(periodMeta.startDate || "").trim();
  const endD = String(periodMeta.endDate || "").trim();
  const normalizedDates = startD && endD && startD > endD ? [endD, startD] : [startD, endD];
  const [d1, d2] = normalizedDates;

  if (d1 && d2 && d1 === d2) {
    return `tanggal ${formatFullIndonesianDate(d1)}`;
  }
  if (d1 && d2) {
    const m1 = d1.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const m2 = d2.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m1 && m2 && m1[1] === m2[1] && m1[2] === m2[2]) {
      const monthName = MONTHS_ID_LOWER[Number(m1[2]) - 1] || m1[2];
      return `${Number(m1[3])}-${Number(m2[3])} ${monthName} ${m1[1]}`;
    }
    return `${formatFullIndonesianDate(d1)} - ${formatFullIndonesianDate(d2)}`;
  }
  if (d1) return `mulai ${formatFullIndonesianDate(d1)}`;
  if (d2) return `sampai ${formatFullIndonesianDate(d2)}`;

  if (validDates.length) {
    const first = validDates[0];
    const last = validDates[validDates.length - 1];
    return first === last
      ? `tanggal ${formatFullIndonesianDate(first)}`
      : `${formatFullIndonesianDate(first)} - ${formatFullIndonesianDate(last)}`;
  }
  return "";
}

function appendRangeToText(baseText, rangeLabel) {
  const cleanBase = String(baseText || "").trim();
  const cleanRange = String(rangeLabel || "").trim();
  if (!cleanRange) return cleanBase;

  const endsWithColon = cleanBase.endsWith(":");
  const core = endsWithColon ? cleanBase.slice(0, -1).trimEnd() : cleanBase;
  const suffix = endsWithColon ? ":" : "";
  return `${core} ${cleanRange}${suffix}`;
}

function formatGrandTotalWithRangeAtEnd(tplGrandTotal, vars, rangeLabel, formattedGrandTotal) {
  const rawTpl = String(tplGrandTotal || "").trim();
  const cleanRange = String(rangeLabel || "").trim();
  const hasManualRangeVar = /\{(rentang_waktu|periode)\}/i.test(rawTpl);

  // If template already defines {rentang_waktu} or {periode}, render directly
  if (hasManualRangeVar) {
    return applyTemplateVars(rawTpl, vars).trim();
  }

  // If template places {grand_total} at/near the end (e.g. "GRAND TOTAL ...: {grand_total}")
  // insert the range label right before the colon / nominal so the nominal always sits at the very end.
  if (/\{grand_total\}/i.test(rawTpl)) {
    const idx = rawTpl.search(/\{grand_total\}/i);
    const beforeToken = rawTpl.slice(0, idx).trimEnd();
    const afterToken = rawTpl.slice(idx + "{grand_total}".length).trim();

    const renderedBefore = applyTemplateVars(beforeToken, vars).trim();
    const renderedAfter = applyTemplateVars(afterToken, vars).trim();

    if (!cleanRange) {
      return `${renderedBefore} ${formattedGrandTotal}${renderedAfter ? " " + renderedAfter : ""}`.trim();
    }

    const hasColon = renderedBefore.endsWith(":");
    const labelCore = hasColon ? renderedBefore.slice(0, -1).trimEnd() : renderedBefore;
    const colonPart = hasColon ? ":" : ":";
    return `${labelCore} ${cleanRange}${colonPart} ${formattedGrandTotal}${renderedAfter ? " " + renderedAfter : ""}`.trim();
  }

  // Fallback if template omitted {grand_total}: append range then nominal at the very end
  const renderedBase = applyTemplateVars(rawTpl, vars).trim();
  if (!cleanRange) {
    return `${renderedBase}: ${formattedGrandTotal}`.trim();
  }
  const hasColon = renderedBase.endsWith(":");
  const baseCore = hasColon ? renderedBase.slice(0, -1).trimEnd() : renderedBase;
  return `${baseCore} ${cleanRange}: ${formattedGrandTotal}`.trim();
}

function applyTemplateVars(templateStr, vars) {
  return String(templateStr || "").replace(/\{([a-z0-9_]+)\}/gi, (_, key) => {
    const cleanKey = String(key || "").toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, cleanKey) ? String(vars[cleanKey] ?? "") : `{${key}}`;
  });
}

function formatWaCashReport(
  accountTitle,
  reportType,
  txList,
  customTemplateOverride = null,
  periodMeta = null
) {
  const normalizedType = reportType === "in" ? "in" : "out";
  const baseDefaults = DEFAULT_WA_TEMPLATES[normalizedType];
  const tpl = {
    ...baseDefaults,
    ...(waTemplates[normalizedType] || {}),
    ...(customTemplateOverride || {})
  };

  const rangeLabel = buildRangeLabel(periodMeta, txList);
  const hasManualRangeVar = /\{(rentang_waktu|periode)\}/i.test(tpl.header);
  const rawHeader = applyTemplateVars(tpl.header, {
    account: accountTitle,
    rentang_waktu: rangeLabel,
    periode: rangeLabel
  });
  const headerText = hasManualRangeVar ? rawHeader : appendRangeToText(rawHeader, rangeLabel);

  if (!txList.length) {
    const hasManualEmptyVar = /\{(rentang_waktu|periode)\}/i.test(tpl.empty);
    const rawEmpty = applyTemplateVars(tpl.empty, {
      account: accountTitle,
      rentang_waktu: rangeLabel,
      periode: rangeLabel
    });
    return hasManualEmptyVar ? rawEmpty : appendRangeToText(rawEmpty, rangeLabel);
  }

  const separator = "----------------------------------------------------";
  const groups = [];
  const groupMap = new Map();
  let grandTotal = 0;

  txList.forEach((tx) => {
    const key = getMonthGroupKey(tx.tx_date);
    if (!groupMap.has(key)) {
      const group = {
        key,
        heading: formatMonthHeading(tx.tx_date),
        items: [],
        subtotal: 0
      };
      groupMap.set(key, group);
      groups.push(group);
    }
    const amt = Math.abs(Number(tx.amount) || 0);
    groupMap.get(key).items.push(tx);
    groupMap.get(key).subtotal += amt;
    grandTotal += amt;
  });

  let runningNumber = 0;
  const groupBlocks = groups.map((group) => {
    const lines = group.items.map((t) => {
      runningNumber += 1;
      const tglShort = formatShortDate(t.tx_date);
      const desc = String(t.description || "").trim();
      const cat = String(t.category || "").trim() || "-";
      const nom = formatRupiah(Math.abs(Number(t.amount) || 0));
      return applyTemplateVars(tpl.item, {
        no: runningNumber,
        tanggal: tglShort,
        keterangan: desc,
        kategori: cat,
        nominal: nom,
        account: accountTitle,
        bulan_heading: group.heading,
        rentang_waktu: rangeLabel,
        periode: rangeLabel
      }).trim();
    });

    const subtotalLine = applyTemplateVars(tpl.subtotal, {
      account: accountTitle,
      bulan_heading: group.heading,
      subtotal: formatRupiah(group.subtotal),
      grand_total: formatRupiah(grandTotal),
      rentang_waktu: rangeLabel,
      periode: rangeLabel
    }).trim();

    return `${group.heading}\n\n${lines.join("\n")}\n\n${subtotalLine}`;
  });

  const formattedGrandTotal = formatRupiah(grandTotal);
  const grandTotalLine = formatGrandTotalWithRangeAtEnd(
    tpl.grandTotal,
    {
      account: accountTitle,
      grand_total: formattedGrandTotal,
      rentang_waktu: rangeLabel,
      periode: rangeLabel
    },
    rangeLabel,
    formattedGrandTotal
  );

  return `${headerText}\n\n${groupBlocks.join(`\n\n${separator}\n`)}\n\n${separator}\n${grandTotalLine}`;
}

function getSortedTransactionsByType(reportType) {
  const targetType = reportType === "in" ? "in" : "out";
  return [...transactions]
    .filter((t) => t.type === targetType)
    .sort((a, b) => {
      const dA = String(a.tx_date || "");
      const dB = String(b.tx_date || "");
      if (dA !== dB) return dA.localeCompare(dB);
      return String(a.created_at || "").localeCompare(String(b.created_at || ""));
    });
}

function setDesktopWaPreviewType(type) {
  desktopWaPreviewType = type === "in" ? "in" : "out";
  document.getElementById("desktopWaTabOut")?.classList.toggle("active", desktopWaPreviewType === "out");
  document.getElementById("desktopWaTabIn")?.classList.toggle("active", desktopWaPreviewType === "in");
  renderDesktopWaPreview();
}

function renderDesktopWaPreview() {
  const desktopBox = document.getElementById("desktopWaPreview");
  if (!desktopBox) return;
  const accountTitle = currentAccount?.accountName || "Buku Kas";
  const sortedList = getSortedTransactionsByType(desktopWaPreviewType);
  desktopBox.textContent = formatWaCashReport(
    accountTitle,
    desktopWaPreviewType,
    sortedList,
    null,
    { mode: "all" }
  );
}

function copyDesktopWaPreview() {
  const text = document.getElementById("desktopWaPreview")?.textContent || "";
  if (!text || !navigator.clipboard?.writeText) return;
  navigator.clipboard
    .writeText(text)
    .then(() => showToast("Teks rekap WA berhasil disalin."))
    .catch(() => showToast("Gagal menyalin teks."));
}

function openWaModal(reportType = "out") {
  document.getElementById("accountDropdown")?.classList.add("hidden");
  const today = new Date().toISOString().slice(0, 10);
  const thisMonth = today.slice(0, 7);

  if (!document.getElementById("waStartDate").value) document.getElementById("waStartDate").value = today;
  if (!document.getElementById("waEndDate").value) document.getElementById("waEndDate").value = today;
  if (!document.getElementById("waStartMonth").value) document.getElementById("waStartMonth").value = thisMonth;
  if (!document.getElementById("waEndMonth").value) document.getElementById("waEndMonth").value = thisMonth;

  setWaReportType(reportType === "in" ? "in" : "out");
  document.getElementById("waModal").classList.remove("hidden");
}

function closeWaModal() {
  document.getElementById("waModal").classList.add("hidden");
}

function setWaReportType(type) {
  waReportType = type === "in" ? "in" : "out";
  const isIn = waReportType === "in";
  document.getElementById("waTypeTabOut")?.classList.toggle("active", !isIn);
  document.getElementById("waTypeTabIn")?.classList.toggle("active", isIn);

  const titleEl = document.getElementById("waModalTitle");
  const scopeLabelEl = document.getElementById("waScopeLabel");
  const allLabelEl = document.getElementById("waRadioAllLabel");

  if (titleEl) {
    titleEl.textContent = isIn ? "Kirim Rekap Uang Masuk (WA)" : "Kirim Rekap Pengeluaran (WA)";
  }
  if (scopeLabelEl) {
    scopeLabelEl.textContent = isIn ? "Pilihan Cakupan Uang Masuk" : "Pilihan Cakupan Pengeluaran";
  }
  if (allLabelEl) {
    allLabelEl.textContent = isIn ? "Semua transaksi uang masuk" : "Semua transaksi pengeluaran";
  }

  refreshWaPreview();
}

function getSelectedWaMode() {
  return document.querySelector('input[name="waMode"]:checked')?.value || "all";
}

function onWaOptionChange() {
  const mode = getSelectedWaMode();
  document.getElementById("waPeriodSection").classList.toggle("hidden", mode !== "range");
  refreshWaPreview();
}

function setWaPeriodMode(mode) {
  waPeriodMode = mode;
  document.getElementById("waPeriodTabDay").classList.toggle("active", mode === "day");
  document.getElementById("waPeriodTabMonth").classList.toggle("active", mode === "month");
  document.getElementById("waDayRangeInputs").classList.toggle("hidden", mode !== "day");
  document.getElementById("waMonthRangeInputs").classList.toggle("hidden", mode !== "month");
  refreshWaPreview();
}

function buildWaCashMessage() {
  const accountTitle = currentAccount?.accountName || "Buku Kas";
  const mode = getSelectedWaMode();
  const startDate = document.getElementById("waStartDate").value;
  const endDate = document.getElementById("waEndDate").value;
  const startMonth = document.getElementById("waStartMonth").value;
  const endMonth = document.getElementById("waEndMonth").value;

  const sortedList = getSortedTransactionsByType(waReportType);
  const filteredList =
    mode === "range"
      ? filterTransactionsByPeriod(sortedList, waPeriodMode, startDate, endDate, startMonth, endMonth)
      : sortedList;

  const periodMeta = {
    mode,
    periodMode: waPeriodMode,
    startDate,
    endDate,
    startMonth,
    endMonth
  };

  return formatWaCashReport(accountTitle, waReportType, filteredList, null, periodMeta);
}

function refreshWaPreview() {
  const previewEl = document.getElementById("waMessagePreview");
  if (!previewEl) return;
  try {
    previewEl.textContent = buildWaCashMessage();
  } catch (err) {
    previewEl.textContent = err.message;
  }
}

document.getElementById("waForm")?.addEventListener("submit", function (e) {
  e.preventDefault();
  try {
    const message = buildWaCashMessage();
    const waUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
    closeWaModal();
    window.open(waUrl, "_blank", "noopener,noreferrer");
    showToast(
      waReportType === "in"
        ? "Membuka WhatsApp dengan rekap uang masuk."
        : "Membuka WhatsApp dengan rekap pengeluaran."
    );
  } catch (err) {
    showToast(err.message);
  }
});

function openWaTemplateModal() {
  document.getElementById("accountDropdown")?.classList.add("hidden");
  switchTemplateEditTab(waReportType === "in" ? "in" : "out");
  document.getElementById("waTemplateModal").classList.remove("hidden");
}

function closeWaTemplateModal() {
  document.getElementById("waTemplateModal").classList.add("hidden");
}

function fillTemplateFormFields(type) {
  const defaults = DEFAULT_WA_TEMPLATES[type];
  const current = { ...defaults, ...(waTemplates[type] || {}) };
  document.getElementById("tplHeaderInput").value = current.header;
  document.getElementById("tplItemInput").value = current.item;
  document.getElementById("tplSubtotalInput").value = current.subtotal;
  document.getElementById("tplGrandTotalInput").value = current.grandTotal;
  document.getElementById("tplEmptyInput").value = current.empty;
}

function switchTemplateEditTab(type) {
  editingTemplateType = type === "in" ? "in" : "out";
  document.getElementById("tplTabOut")?.classList.toggle("active", editingTemplateType === "out");
  document.getElementById("tplTabIn")?.classList.toggle("active", editingTemplateType === "in");
  fillTemplateFormFields(editingTemplateType);
  renderTemplateLivePreview();
}

function getDraftTemplateFromForm() {
  const defaults = DEFAULT_WA_TEMPLATES[editingTemplateType];
  return {
    header: document.getElementById("tplHeaderInput").value.trim() || defaults.header,
    item: document.getElementById("tplItemInput").value.trim() || defaults.item,
    subtotal: document.getElementById("tplSubtotalInput").value.trim() || defaults.subtotal,
    grandTotal: document.getElementById("tplGrandTotalInput").value.trim() || defaults.grandTotal,
    empty: document.getElementById("tplEmptyInput").value.trim() || defaults.empty
  };
}

function renderTemplateLivePreview() {
  const previewEl = document.getElementById("tplLivePreview");
  if (!previewEl) return;
  const accountTitle = currentAccount?.accountName || "Buku Kas";
  const sampleTx = getSortedTransactionsByType(editingTemplateType);
  const draftTpl = getDraftTemplateFromForm();
  previewEl.textContent = formatWaCashReport(
    accountTitle,
    editingTemplateType,
    sampleTx,
    draftTpl,
    { mode: "all" }
  );
}

function onTemplateDraftChange() {
  renderTemplateLivePreview();
}

function resetCurrentWaTemplate() {
  const defaults = DEFAULT_WA_TEMPLATES[editingTemplateType];
  waTemplates[editingTemplateType] = { ...defaults };
  fillTemplateFormFields(editingTemplateType);
  renderTemplateLivePreview();
  showToast("Template dikembalikan ke format bawaan.");
}

document.getElementById("waTemplateForm")?.addEventListener("submit", async function (e) {
  e.preventDefault();
  const next = {
    ...waTemplates,
    [editingTemplateType]: getDraftTemplateFromForm()
  };

  const isSheetMode = Boolean(currentAccount && getSheetUrl() && currentAccount.mode === "sheet");
  const synced = await saveWaTemplates(next, true);

  renderDesktopWaPreview();
  if (!document.getElementById("waModal")?.classList.contains("hidden")) {
    refreshWaPreview();
  }
  closeWaTemplateModal();

  if (isSheetMode) {
    showToast(
      synced
        ? "Template format WA disimpan & tersinkron ke Google Sheets."
        : "Template disimpan lokal & masuk antrean sinkronisasi Sheet."
    );
  } else {
    showToast("Template format WA berhasil disimpan.");
  }
});
