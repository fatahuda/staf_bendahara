let exportPeriodMode = "day";

function openExportModal() {
  document.getElementById("accountDropdown")?.classList.add("hidden");
  const today = new Date().toISOString().slice(0, 10);
  const thisMonth = today.slice(0, 7);

  if (!document.getElementById("expStartDate").value) document.getElementById("expStartDate").value = today;
  if (!document.getElementById("expEndDate").value) document.getElementById("expEndDate").value = today;
  if (!document.getElementById("expStartMonth").value) document.getElementById("expStartMonth").value = thisMonth;
  if (!document.getElementById("expEndMonth").value) document.getElementById("expEndMonth").value = thisMonth;

  onExportOptionChange();
  document.getElementById("exportModal").classList.remove("hidden");
}

function closeExportModal() {
  document.getElementById("exportModal").classList.add("hidden");
}

function getSelectedExportMode() {
  return document.querySelector('input[name="exportMode"]:checked')?.value || "all";
}

function onExportOptionChange() {
  const mode = getSelectedExportMode();
  const periodSection = document.getElementById("periodFilterSection");
  const allTimeBtn = document.getElementById("periodTabAllTime");

  if (mode === "all") {
    periodSection.classList.add("hidden");
    return;
  }

  periodSection.classList.remove("hidden");

  if (mode === "range") {
    allTimeBtn.classList.add("hidden");
    setPeriodMode(exportPeriodMode === "all_time" ? "day" : exportPeriodMode);
  } else {
    allTimeBtn.classList.remove("hidden");
    setPeriodMode(exportPeriodMode);
  }
}

function setPeriodMode(mode) {
  exportPeriodMode = mode;
  document.getElementById("periodTabDay").classList.toggle("active", mode === "day");
  document.getElementById("periodTabMonth").classList.toggle("active", mode === "month");
  document.getElementById("periodTabAllTime").classList.toggle("active", mode === "all_time");

  document.getElementById("dayRangeInputs").classList.toggle("hidden", mode !== "day");
  document.getElementById("monthRangeInputs").classList.toggle("hidden", mode !== "month");
}

function filterTransactionsByPeriod(list, mode, startDate, endDate, startMonth, endMonth) {
  if (mode === "all_time") return list;

  if (mode === "day") {
    if (!startDate || !endDate) {
      throw new Error("Silakan pilih tanggal awal dan tanggal akhir.");
    }
    const [minD, maxD] = startDate <= endDate ? [startDate, endDate] : [endDate, startDate];
    return list.filter((t) => {
      const d = String(t.tx_date || "").slice(0, 10);
      return d && d >= minD && d <= maxD;
    });
  }

  if (mode === "month") {
    if (!startMonth || !endMonth) {
      throw new Error("Silakan pilih bulan awal dan bulan akhir.");
    }
    const [minM, maxM] = startMonth <= endMonth ? [startMonth, endMonth] : [endMonth, startMonth];
    return list.filter((t) => {
      const m = String(t.tx_date || "").slice(0, 7);
      return m && m >= minM && m <= maxM;
    });
  }

  return list;
}

document.getElementById("exportForm")?.addEventListener("submit", function (e) {
  e.preventDefault();
  try {
    const mode = getSelectedExportMode();
    exportExcelReport({
      mode,
      periodMode: mode === "all" ? "all_time" : exportPeriodMode,
      startDate: document.getElementById("expStartDate").value,
      endDate: document.getElementById("expEndDate").value,
      startMonth: document.getElementById("expStartMonth").value,
      endMonth: document.getElementById("expEndMonth").value
    });
    closeExportModal();
  } catch (err) {
    showToast(err.message);
  }
});

function exportExcelReport(options = { mode: "all", periodMode: "all_time" }) {
  const accountTitle = currentAccount?.accountName || "Buku Kas";
  const accountEmail = currentAccount?.email || "-";
  const printDate = new Date().toLocaleDateString("id-ID");

  const sortedAll = [...transactions].sort((a, b) => {
    const dA = String(a.tx_date || "");
    const dB = String(b.tx_date || "");
    if (dA !== dB) return dA.localeCompare(dB);
    return String(a.created_at || "").localeCompare(String(b.created_at || ""));
  });

  let filtered = filterTransactionsByPeriod(
    sortedAll,
    options.periodMode,
    options.startDate,
    options.endDate,
    options.startMonth,
    options.endMonth
  );

  if (options.mode === "in") {
    filtered = filtered.filter((t) => t.type === "in");
  } else if (options.mode === "out") {
    filtered = filtered.filter((t) => t.type === "out");
  }

  let periodeLabel = "Semua Waktu";
  if (options.periodMode === "day") {
    const [minD, maxD] =
      options.startDate <= options.endDate
        ? [options.startDate, options.endDate]
        : [options.endDate, options.startDate];
    periodeLabel = minD === maxD ? `Tanggal ${minD}` : `${minD} s/d ${maxD}`;
  } else if (options.periodMode === "month") {
    const [minM, maxM] =
      options.startMonth <= options.endMonth
        ? [options.startMonth, options.endMonth]
        : [options.endMonth, options.startMonth];
    periodeLabel = minM === maxM ? `Bulan ${minM}` : `Bulan ${minM} s/d ${maxM}`;
  }

  let jenisLabel = "Semua Transaksi";
  if (options.mode === "in") jenisLabel = "Total Uang Masuk";
  else if (options.mode === "out") jenisLabel = "Total Uang Keluar";

  let totalIn = 0;
  let totalOut = 0;
  filtered.forEach((t) => {
    const amt = Number(t.amount) || 0;
    if (t.type === "in") totalIn += amt;
    else if (t.type === "out") totalOut += amt;
  });
  const finalBalance = totalIn - totalOut;

  const sheetRows = [
    ["", "", `LAPORAN ${accountTitle}`, "", "", "", "", ""],
    ["", "", "", "", "", "", "", ""],
    ["", "Nama Buku Kas", "", accountTitle, "", "", "", ""],
    ["", "Email Akun", "", accountEmail, "", "", "", ""],
    ["", "Tanggal Cetak", "", printDate, "", "", "", ""],
    ["", "Jenis / Periode", "", `${jenisLabel} (${periodeLabel})`, "", "", "", ""],
    ["", "RINGKASAN SALDO", "", "", "Nominal (Rp)", "", "", ""],
    ["", "Total Uang Masuk", "", "", totalIn, "", "", ""],
    ["", "Total Uang Keluar", "", "", totalOut, "", "", ""],
    ["", "Sisa Saldo Akhir", "", "", finalBalance, "", "", ""],
    ["", "", "", "", "", "", "", ""],
    [
      "", "No", "Tanggal", "Uraian / Keterangan",
      "Kategori", "Uang Masuk (Rp)", "Uang Keluar (Rp)", "Saldo Berjalan (Rp)"
    ]
  ];

  let runningBalance = 0;
  if (filtered.length === 0) {
    sheetRows.push(["", 1, "-", "Tidak ada transaksi pada pilihan ini", "-", 0, 0, 0]);
  } else {
    filtered.forEach((t, idx) => {
      const amt = Number(t.amount) || 0;
      const masuk = t.type === "in" ? amt : 0;
      const keluar = t.type === "out" ? amt : 0;
      runningBalance += masuk - keluar;

      sheetRows.push([
        "",
        idx + 1,
        t.tx_date || "-",
        t.description || "",
        t.category || "-",
        masuk,
        keluar,
        runningBalance
      ]);
    });
  }

  sheetRows.push(["", "", "", "Total", "", totalIn, totalOut, finalBalance]);

  const safeAccountSlug =
    accountTitle.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "buku_kas";
  const fileName = `Laporan_${safeAccountSlug}_${options.mode}_${options.periodMode}.xlsx`;
  const rpFormat = '"Rp "#,##0;-"Rp "#,##0;"Rp "0"';

  if (typeof XLSX !== "undefined" && XLSX.utils && typeof XLSX.writeFile === "function") {
    const ws = XLSX.utils.aoa_to_sheet(sheetRows);
    ws["!merges"] = [
      { s: { r: 0, c: 2 }, e: { r: 0, c: 7 } },
      { s: { r: 2, c: 1 }, e: { r: 2, c: 2 } },
      { s: { r: 2, c: 3 }, e: { r: 2, c: 4 } },
      { s: { r: 3, c: 1 }, e: { r: 3, c: 2 } },
      { s: { r: 3, c: 3 }, e: { r: 3, c: 4 } },
      { s: { r: 4, c: 1 }, e: { r: 4, c: 2 } },
      { s: { r: 4, c: 3 }, e: { r: 4, c: 4 } },
      { s: { r: 5, c: 1 }, e: { r: 5, c: 2 } },
      { s: { r: 5, c: 3 }, e: { r: 5, c: 4 } },
      { s: { r: 6, c: 1 }, e: { r: 6, c: 3 } },
      { s: { r: 7, c: 1 }, e: { r: 7, c: 3 } },
      { s: { r: 8, c: 1 }, e: { r: 8, c: 3 } },
      { s: { r: 9, c: 1 }, e: { r: 9, c: 3 } }
    ];

    ws["!cols"] = [
      { wch: 4 }, { wch: 7 }, { wch: 15 }, { wch: 34 },
      { wch: 16 }, { wch: 19 }, { wch: 19 }, { wch: 21 }
    ];

    ["E8", "E9", "E10"].forEach((ref) => {
      if (ws[ref]) {
        ws[ref].t = "n";
        ws[ref].z = rpFormat;
      }
    });

    for (let r = 12; r < sheetRows.length; r++) {
      [5, 6, 7].forEach((c) => {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (ws[ref]) {
          ws[ref].t = "n";
          ws[ref].z = rpFormat;
        }
      });
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Laporan");
    XLSX.writeFile(wb, fileName);
    showToast("File Excel (.xlsx) berhasil diunduh.");
    return;
  }

  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csvFallback = "\uFEFF" + sheetRows.map((r) => r.map(esc).join(",")).join("\r\n");
  const blob = new Blob([csvFallback], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName.replace(/\.xlsx$/i, ".csv");
  a.click();
  URL.revokeObjectURL(url);
  showToast("Pustaka Excel offline, file CSV diunduh sebagai cadangan.");
}

function exportJSON() {
  document.getElementById("accountDropdown")?.classList.add("hidden");
  const payload = JSON.stringify(
    {
      account: currentAccount,
      exportedAt: new Date().toISOString(),
      transactions,
      pendingQueue: syncQueue,
      waTemplates
    },
    null,
    2
  );
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${currentAccount?.accountName || "buku_kas"}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
