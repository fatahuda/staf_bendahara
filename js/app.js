const DEFAULT_GAS_WEBAPP_URL = "https://script.google.com/macros/s/AKfycbx8eJVgR8Ij_BZoFhZ6lUiiBR-OffchJ_DikYBhZiSAIWBHFqlwwBIif2AbNm9_qGJb/exec";

const GAS_URL_STORAGE = "kas_gas_webapp_url_v1";
const SESSION_KEY = "kas_app_session_v3";
const LOCAL_USERS_KEY = "kas_app_local_users_v3";
const DEFAULT_CATEGORIES = [
  "Operasional",
  "Konsumsi",
  "Transport",
  "Listrik/Token",
  "ATK",
  "Honor",
  "SPP/Iuran"
];

let currentAccount = null;
let transactions = [];
let syncQueue = [];
let activeFilter = "all";
let searchQuery = "";
let activeMonthFilter = "all";
let autoSyncTimer = null;
let isFlushingQueue = false;
let acknowledgedDuplicateKey = "";

function getSheetUrl() {
  return (localStorage.getItem(GAS_URL_STORAGE) || DEFAULT_GAS_WEBAPP_URL || "").trim();
}

function updateAuthSyncBadge() {
  const indicator = document.getElementById("authSyncIndicator");
  if (!indicator) return;
  const url = getSheetUrl();
  if (url && url.startsWith("https://script.google.com/")) {
    indicator.classList.add("connected");
    indicator.innerHTML = '<span>Cloud Google Sheets</span><span style="font-weight:800;">● Aktif</span>';
  } else {
    indicator.classList.remove("connected");
    indicator.innerHTML = '<span>Penyimpanan Lokal Browser</span><span style="font-weight:800;">● Offline</span>';
  }
}

async function callSheetApi(payload) {
  const url = getSheetUrl();
  if (!url) throw new Error("URL Google Sheets belum diatur.");

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error("Server Google Sheets merespons status " + response.status);
  }

  const data = await response.json();
  if (!data.ok) {
    throw new Error(data.error || "Permintaan ke Google Sheets gagal.");
  }
  return data;
}

function formatRupiah(num) {
  const value = Number(num) || 0;
  const prefix = value < 0 ? "-Rp " : "Rp ";
  return prefix + Math.abs(value).toLocaleString("id-ID");
}

function formatShortDate(dateStr) {
  const raw = String(dateStr || "").trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return raw || "-";
  return `${match[3]}.${match[2]}.${match[1].slice(-2)}`;
}

function formatMonthHeading(dateStr) {
  const monthsId = [
    "JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI",
    "JULI", "AGUSTUS", "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER"
  ];
  const match = String(dateStr || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "BULAN LAINNYA";
  const monthName = monthsId[Number(match[2]) - 1] || match[2];
  return `BULAN ${monthName} ${match[1]}`;
}

function formatMonthOptionLabel(ymKey) {
  const monthsId = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  const match = String(ymKey || "").trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return ymKey;
  const monthName = monthsId[Number(match[2]) - 1] || match[2];
  return `${monthName} ${match[1]}`;
}

function getMonthGroupKey(dateStr) {
  const match = String(dateStr || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "9999-99";
  return `${match[1]}-${match[2]}`;
}

function parseRupiahInput(str) {
  const digits = String(str || "").replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

function formatInputRupiah(num) {
  const cleanNum = Math.abs(Number(num) || 0);
  if (!cleanNum) return "";
  return "Rp " + cleanNum.toLocaleString("id-ID");
}

function getAccountSlug(account) {
  return (account?.id || account?.email || account?.accountName || "default")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "_");
}

function getCategorySuggestions() {
  const seenLower = new Set();
  const result = [];

  const addCandidate = (rawVal) => {
    const clean = String(rawVal || "").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenLower.has(key)) return;
    seenLower.add(key);
    result.push(clean);
  };

  transactions.forEach((t) => addCandidate(t.category));
  DEFAULT_CATEGORIES.forEach((cat) => addCandidate(cat));

  return result.slice(0, 10);
}

function renderCategoryChips() {
  const inputEl = document.getElementById("txCategory");
  const datalistEl = document.getElementById("categorySuggestionsList");
  const chipsEl = document.getElementById("categoryChipsContainer");
  if (!inputEl || !chipsEl) return;

  const suggestions = getCategorySuggestions();
  const currentVal = String(inputEl.value || "").trim().toLowerCase();

  if (datalistEl) {
    datalistEl.innerHTML = suggestions
      .map((cat) => `<option value="${escapeHtml(cat)}"></option>`)
      .join("");
  }

  chipsEl.innerHTML = suggestions
    .map((cat) => {
      const isActive = currentVal === cat.toLowerCase();
      return `<button type="button" class="category-chip ${isActive ? "active" : ""}" onclick="selectCategoryChip('${escapeHtml(cat)}')">${escapeHtml(cat)}</button>`;
    })
    .join("");
}

function selectCategoryChip(categoryName) {
  const inputEl = document.getElementById("txCategory");
  if (!inputEl) return;
  if (String(inputEl.value || "").trim().toLowerCase() === String(categoryName || "").toLowerCase()) {
    inputEl.value = "";
  } else {
    inputEl.value = categoryName;
  }
  renderCategoryChips();
  inputEl.focus();
}

function normalizeTextForMatch(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function findSimilarTransactions({ type, description, amount, tx_date }) {
  const cleanDesc = normalizeTextForMatch(description);
  const cleanAmount = Number(amount) || 0;
  const cleanDate = String(tx_date || "").slice(0, 10);

  if (!cleanAmount || cleanAmount <= 0 || (!cleanDesc && !cleanDate)) return [];

  return transactions
    .filter((tx) => {
      if (tx.type !== type) return false;
      if ((Number(tx.amount) || 0) !== cleanAmount) return false;
      const sameDate = Boolean(cleanDate) && String(tx.tx_date || "").slice(0, 10) === cleanDate;
      const sameDesc =
        Boolean(cleanDesc) &&
        (normalizeTextForMatch(tx.description) === cleanDesc ||
          (cleanDesc.length >= 4 && normalizeTextForMatch(tx.description).includes(cleanDesc)) ||
          (normalizeTextForMatch(tx.description).length >= 4 &&
            cleanDesc.includes(normalizeTextForMatch(tx.description))));
      return sameDate && sameDesc;
    })
    .slice(0, 3);
}

function buildDraftSignature(draft) {
  return [
    draft.type,
    normalizeTextForMatch(draft.description),
    Number(draft.amount) || 0,
    String(draft.tx_date || "").slice(0, 10)
  ].join("|");
}

function updateDuplicateWarningUI() {
  const editId = document.getElementById("txEditId").value.trim();
  const warningBox = document.getElementById("duplicateWarningBox");
  const submitBtn = document.getElementById("modalSubmitBtn");
  if (!warningBox || !submitBtn) return;

  const isEdit = Boolean(editId);
  const draft = {
    type: document.getElementById("txTypeSelect").value,
    description: document.getElementById("txDesc").value.trim(),
    amount: parseRupiahInput(document.getElementById("txAmount").value),
    tx_date: document.getElementById("txDate").value
  };

  const sig = buildDraftSignature(draft);
  if (acknowledgedDuplicateKey && acknowledgedDuplicateKey !== sig) {
    acknowledgedDuplicateKey = "";
  }

  const matches = isEdit ? [] : findSimilarTransactions(draft);

  if (!matches.length) {
    warningBox.classList.add("hidden");
    warningBox.innerHTML = "";
    submitBtn.textContent = isEdit ? "Simpan Perubahan" : "Simpan Transaksi";
    return;
  }

  const itemsHtml = matches
    .map((m) => {
      const catText = m.category ? ` • ${escapeHtml(m.category)}` : "";
      return `<li>${escapeHtml(m.description || "-")} (${formatRupiah(m.amount)}, ${escapeHtml(m.tx_date || "-")}${catText})</li>`;
    })
    .join("");

  const alreadyConfirmed = acknowledgedDuplicateKey === sig;

  warningBox.innerHTML = `
    <strong>⚠️ Ditemukan Transaksi Serupa</strong>
    <div>Nominal, tanggal, dan keterangan mirip dengan data yang sudah tercatat:</div>
    <ul class="duplicate-matches">${itemsHtml}</ul>
  `;
  warningBox.classList.remove("hidden");

  submitBtn.textContent = alreadyConfirmed
    ? "Tetap Simpan Transaksi Ini"
    : "Konfirmasi & Tetap Simpan";
}

function onTxDraftChange() {
  syncTxModalAccent();
  updateDuplicateWarningUI();
}

function onTxAmountInput(inputEl) {
  const rawValue = parseRupiahInput(inputEl.value);
  inputEl.value = rawValue > 0 ? formatInputRupiah(rawValue) : "";
  updateDuplicateWarningUI();
}

function getTxStorageKey(account) {
  return "kas_app_tx_v3_" + getAccountSlug(account);
}

function getSyncQueueStorageKey(account) {
  return "kas_app_sync_queue_v3_" + getAccountSlug(account);
}

function saveSyncQueueLocal() {
  if (!currentAccount) return;
  localStorage.setItem(getSyncQueueStorageKey(currentAccount), JSON.stringify(syncQueue));
  renderQueueBadge();
}

function loadSyncQueueLocal() {
  if (!currentAccount) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(getSyncQueueStorageKey(currentAccount)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function renderQueueBadge() {
  const badge = document.getElementById("queueStatusBadge");
  if (!badge) return;
  if (!syncQueue.length || !currentAccount || currentAccount.mode !== "sheet") {
    badge.classList.add("hidden");
    return;
  }
  badge.textContent = `${syncQueue.length} antrean`;
  badge.classList.remove("hidden");
}

function enqueueSyncOperation(op) {
  if (!currentAccount || !getSheetUrl() || currentAccount.mode !== "sheet") return;

  const entry = { ...op, queued_at: new Date().toISOString() };

  if (entry.action === "save_wa_templates") {
    syncQueue = syncQueue.filter((q) => q.action !== "save_wa_templates");
    syncQueue.push(entry);
    saveSyncQueueLocal();
    return;
  }

  if (entry.action === "clear_transactions") {
    syncQueue = syncQueue.filter((q) => q.action === "save_wa_templates");
    syncQueue.push(entry);
    saveSyncQueueLocal();
    return;
  }

  if (entry.action === "update_transaction" && entry.transaction?.id) {
    const targetId = String(entry.transaction.id);
    const pendingAddIdx = syncQueue.findIndex(
      (q) => q.action === "add_transaction" && String(q.transaction?.id) === targetId
    );
    if (pendingAddIdx !== -1) {
      syncQueue[pendingAddIdx] = {
        ...syncQueue[pendingAddIdx],
        transaction: entry.transaction,
        queued_at: entry.queued_at
      };
      saveSyncQueueLocal();
      return;
    }

    syncQueue = syncQueue.filter(
      (q) => !(q.action === "update_transaction" && String(q.transaction?.id) === targetId)
    );
  }

  if (entry.action === "delete_transaction" && entry.id) {
    const targetId = String(entry.id);
    const hadPendingAdd = syncQueue.some(
      (q) => q.action === "add_transaction" && String(q.transaction?.id) === targetId
    );
    syncQueue = syncQueue.filter(
      (q) =>
        !(
          (q.action === "add_transaction" || q.action === "update_transaction") &&
          String(q.transaction?.id) === targetId
        )
    );
    if (hadPendingAdd) {
      saveSyncQueueLocal();
      return;
    }
  }

  syncQueue.push(entry);
  saveSyncQueueLocal();
}

async function executeSyncOperation(op) {
  if (op.action === "save_wa_templates") {
    await callSheetApi({
      action: "save_wa_templates",
      user_id: op.user_id,
      wa_templates: op.wa_templates,
      updated_at: op.updated_at
    });
    return;
  }

  if (op.action === "update_transaction") {
    try {
      await callSheetApi({ action: "update_transaction", transaction: op.transaction });
    } catch {
      await callSheetApi({
        action: "delete_transaction",
        id: op.transaction.id,
        user_id: op.transaction.user_id
      });
      await callSheetApi({ action: "add_transaction", transaction: op.transaction });
    }
    return;
  }

  if (op.action === "add_transaction") {
    await callSheetApi({ action: "add_transaction", transaction: op.transaction });
    return;
  }

  if (op.action === "delete_transaction") {
    await callSheetApi({
      action: "delete_transaction",
      id: op.id,
      user_id: op.user_id
    });
    return;
  }

  if (op.action === "clear_transactions") {
    await callSheetApi({ action: "clear_transactions", user_id: op.user_id });
  }
}

async function flushSyncQueue(showMsg = false) {
  if (!currentAccount || !getSheetUrl() || currentAccount.mode !== "sheet") return true;
  if (!syncQueue.length) {
    renderQueueBadge();
    return true;
  }
  if (!navigator.onLine) {
    if (showMsg) showToast("Koneksi offline. Antrean akan dikirim otomatis saat online.");
    return false;
  }
  if (isFlushingQueue) return false;

  isFlushingQueue = true;
  const initialCount = syncQueue.length;
  let sentCount = 0;

  try {
    while (syncQueue.length > 0) {
      await executeSyncOperation(syncQueue[0]);
      syncQueue.shift();
      sentCount += 1;
      saveSyncQueueLocal();
    }
    if (showMsg && sentCount > 0) {
      showToast(`${sentCount} antrean sinkronisasi berhasil dikirim ke Sheet.`);
    }
    return true;
  } catch {
    if (showMsg) {
      showToast(`Masih ada ${syncQueue.length} antrean tertunda (${sentCount}/${initialCount} terkirim).`);
    }
    return false;
  } finally {
    isFlushingQueue = false;
    renderQueueBadge();
  }
}

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 2800);
}

function switchAuthTab(tab) {
  const isLogin = tab === "login";
  document.getElementById("authTabLogin").classList.toggle("active", isLogin);
  document.getElementById("authTabRegister").classList.toggle("active", !isLogin);
  document.getElementById("loginForm").classList.toggle("hidden", !isLogin);
  document.getElementById("registerForm").classList.toggle("hidden", isLogin);
}

function getLocalUsers() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveLocalUsers(users) {
  localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
}

function saveTransactionsLocal() {
  if (!currentAccount) return;
  localStorage.setItem(getTxStorageKey(currentAccount), JSON.stringify(transactions));
}

function loadTransactionsLocal() {
  if (!currentAccount) return [];
  try {
    return JSON.parse(localStorage.getItem(getTxStorageKey(currentAccount)) || "[]");
  } catch {
    return [];
  }
}

function startAutoSync() {
  stopAutoSync();
  if (!currentAccount || !getSheetUrl() || currentAccount.mode !== "sheet") return;
  autoSyncTimer = setInterval(() => {
    if (!document.hidden && navigator.onLine) {
      syncWithSheet(false);
    }
  }, 30000);
}

function stopAutoSync() {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
}

function openSheetConfigModal() {
  document.getElementById("gasUrlInput").value = getSheetUrl();
  document.getElementById("sheetConfigModal").classList.remove("hidden");
  document.getElementById("accountDropdown")?.classList.add("hidden");
}

function closeSheetConfigModal() {
  document.getElementById("sheetConfigModal").classList.add("hidden");
}

document.getElementById("sheetConfigForm")?.addEventListener("submit", async function (e) {
  e.preventDefault();
  const url = document.getElementById("gasUrlInput").value.trim();

  if (url) {
    localStorage.setItem(GAS_URL_STORAGE, url);
  } else {
    localStorage.removeItem(GAS_URL_STORAGE);
  }

  updateAuthSyncBadge();
  closeSheetConfigModal();

  if (url) {
    showToast("Menguji koneksi Google Sheets...");
    try {
      await callSheetApi({ action: "ping" });
      showToast("Berhasil terhubung ke Google Sheets!");
      startAutoSync();
      await flushSyncQueue(true);
    } catch (err) {
      showToast("URL tersimpan, cek izin akses script: " + err.message);
    }
  } else {
    stopAutoSync();
    showToast("Mode penyimpanan lokal aktif.");
  }
});

document.getElementById("registerForm")?.addEventListener("submit", async function (e) {
  e.preventDefault();
  const accountName = document.getElementById("regAccountName").value.trim();
  const email = document.getElementById("regEmail").value.trim().toLowerCase();
  const password = document.getElementById("regPassword").value;

  if (!accountName || !email || !password) return;

  const btn = document.getElementById("btnRegisterSubmit");
  btn.disabled = true;
  btn.textContent = "Mendaftarkan Akun...";

  try {
    if (getSheetUrl()) {
      const res = await callSheetApi({
        action: "register",
        account_name: accountName,
        email,
        password
      });

      currentAccount = {
        id: res.account.id,
        accountName: res.account.accountName,
        email: res.account.email,
        mode: "sheet"
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(currentAccount));
      transactions = [];
      syncQueue = [];
      waTemplates = cloneDefaultTemplates();
      waTemplatesUpdatedAt = "";
      saveTransactionsLocal();
      saveSyncQueueLocal();
      showToast("Akun berhasil dibuat di Google Sheets!");
      enterDashboard();
    } else {
      const users = getLocalUsers();
      const duplicate = users.some(
        (u) =>
          u.email.toLowerCase() === email ||
          u.accountName.toLowerCase() === accountName.toLowerCase()
      );
      if (duplicate) {
        showToast("Email atau nama akun sudah terdaftar di lokal.");
        return;
      }

      const newUser = { id: "local_" + Date.now(), accountName, email, password };
      users.push(newUser);
      saveLocalUsers(users);

      currentAccount = { id: newUser.id, accountName, email, mode: "local" };
      localStorage.setItem(SESSION_KEY, JSON.stringify(currentAccount));
      transactions = loadTransactionsLocal();
      syncQueue = [];
      waTemplates = loadWaTemplates();
      showToast("Akun lokal berhasil dibuat!");
      enterDashboard();
    }
  } catch (err) {
    showToast("Gagal daftar: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Daftar & Buka Buku Kas";
  }
});

document.getElementById("loginForm")?.addEventListener("submit", async function (e) {
  e.preventDefault();
  const identifier = document.getElementById("loginIdentifier").value.trim();
  const password = document.getElementById("loginPassword").value;

  if (!identifier || !password) return;

  const btn = document.getElementById("btnLoginSubmit");
  btn.disabled = true;
  btn.textContent = "Memeriksa Akun...";

  try {
    if (getSheetUrl()) {
      const res = await callSheetApi({ action: "login", identifier, password });

      currentAccount = {
        id: res.account.id,
        accountName: res.account.accountName,
        email: res.account.email,
        mode: "sheet"
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(currentAccount));
      showToast("Berhasil masuk!");
      enterDashboard();
    } else {
      const users = getLocalUsers();
      const found = users.find(
        (u) =>
          (u.email.toLowerCase() === identifier.toLowerCase() ||
            u.accountName.toLowerCase() === identifier.toLowerCase()) &&
          u.password === password
      );
      if (!found) {
        throw new Error("Nama akun/email atau kata sandi tidak cocok.");
      }

      currentAccount = {
        id: found.id,
        accountName: found.accountName,
        email: found.email,
        mode: "local"
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(currentAccount));
      transactions = loadTransactionsLocal();
      syncQueue = [];
      waTemplates = loadWaTemplates();
      showToast("Berhasil masuk (mode lokal)!");
      enterDashboard();
    }
  } catch (err) {
    showToast("Gagal masuk: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Masuk";
  }
});

function enterDashboard() {
  if (!currentAccount) return;
  document.getElementById("authView").classList.add("hidden");
  document.getElementById("dashboardView").classList.remove("hidden");

  document.getElementById("accountHeaderTitle").textContent = currentAccount.accountName;
  document.getElementById("dropdownName").textContent = currentAccount.accountName;
  document.getElementById("dropdownEmail").textContent = currentAccount.email;

  transactions = loadTransactionsLocal();
  syncQueue = loadSyncQueueLocal();
  waTemplates = loadWaTemplates();
  renderAll();

  if (getSheetUrl() && currentAccount.mode === "sheet") {
    syncWithSheet(false);
    startAutoSync();
  }
}

function logoutAccount() {
  stopAutoSync();
  document.getElementById("accountDropdown").classList.add("hidden");
  localStorage.removeItem(SESSION_KEY);
  currentAccount = null;
  transactions = [];
  syncQueue = [];
  waTemplates = cloneDefaultTemplates();
  waTemplatesUpdatedAt = "";
  renderQueueBadge();
  document.getElementById("dashboardView").classList.add("hidden");
  document.getElementById("authView").classList.remove("hidden");
  showToast("Anda telah keluar dari akun.");
}

document.addEventListener("visibilitychange", function () {
  if (!document.hidden && currentAccount && getSheetUrl() && currentAccount.mode === "sheet") {
    syncWithSheet(false);
  }
});

window.addEventListener("online", function () {
  if (currentAccount && getSheetUrl() && currentAccount.mode === "sheet") {
    syncWithSheet(true);
  }
});

document.getElementById("menuToggleBtn")?.addEventListener("click", function (e) {
  e.stopPropagation();
  document.getElementById("accountDropdown").classList.toggle("hidden");
});

document.addEventListener("click", function () {
  document.getElementById("accountDropdown")?.classList.add("hidden");
});

function syncTxModalAccent() {
  const type = document.getElementById("txTypeSelect").value;
  const isEdit = Boolean(document.getElementById("txEditId").value);
  const titleEl = document.getElementById("modalTitle");
  const btnEl = document.getElementById("modalSubmitBtn");

  if (type === "in") {
    titleEl.textContent = isEdit ? "Edit Uang Masuk" : "Catat Uang Masuk";
    titleEl.className = "modal-title in";
    btnEl.className = "modal-submit in";
  } else {
    titleEl.textContent = isEdit ? "Edit Uang Keluar" : "Catat Uang Keluar";
    titleEl.className = "modal-title out";
    btnEl.className = "modal-submit out";
  }
}

function openTxModal(type) {
  acknowledgedDuplicateKey = "";
  document.getElementById("txForm").reset();
  document.getElementById("txEditId").value = "";
  document.getElementById("txTypeSelect").value = type === "out" ? "out" : "in";
  document.getElementById("txDate").value = new Date().toISOString().slice(0, 10);
  document.getElementById("modalSubmitBtn").textContent = "Simpan Transaksi";
  syncTxModalAccent();
  renderCategoryChips();
  updateDuplicateWarningUI();

  document.getElementById("txModal").classList.remove("hidden");
  document.getElementById("txDesc").focus();
}

function openEditTxModal(id) {
  const target = transactions.find((t) => String(t.id) === String(id));
  if (!target) {
    showToast("Transaksi tidak ditemukan.");
    return;
  }

  acknowledgedDuplicateKey = "";
  document.getElementById("txForm").reset();
  document.getElementById("txEditId").value = target.id;
  document.getElementById("txTypeSelect").value = target.type === "out" ? "out" : "in";
  document.getElementById("txDesc").value = target.description || "";
  document.getElementById("txCategory").value = target.category || "";
  document.getElementById("txAmount").value = formatInputRupiah(target.amount);
  document.getElementById("txDate").value =
    String(target.tx_date || "").slice(0, 10) || new Date().toISOString().slice(0, 10);
  document.getElementById("modalSubmitBtn").textContent = "Simpan Perubahan";
  syncTxModalAccent();
  renderCategoryChips();
  updateDuplicateWarningUI();

  document.getElementById("txModal").classList.remove("hidden");
  document.getElementById("txDesc").focus();
}

function closeTxModal() {
  acknowledgedDuplicateKey = "";
  document.getElementById("txModal").classList.add("hidden");
}

document.getElementById("txForm")?.addEventListener("submit", async function (e) {
  e.preventDefault();
  if (!currentAccount) return;

  const editId = document.getElementById("txEditId").value.trim();
  const type = document.getElementById("txTypeSelect").value;
  const description = document.getElementById("txDesc").value.trim();
  const category = document.getElementById("txCategory").value.trim();
  const amount = parseRupiahInput(document.getElementById("txAmount").value);
  const tx_date = document.getElementById("txDate").value;

  if (!description || !amount || amount <= 0 || !tx_date) {
    showToast("Pastikan keterangan, nominal, dan tanggal sudah diisi.");
    return;
  }

  if (editId) {
    const idx = transactions.findIndex((t) => String(t.id) === editId);
    if (idx === -1) {
      showToast("Transaksi yang diedit tidak ditemukan.");
      return;
    }

    const updatedTx = {
      ...transactions[idx],
      user_id: currentAccount.id,
      type,
      description,
      category: category || "",
      amount,
      tx_date,
      updated_at: new Date().toISOString()
    };

    transactions[idx] = updatedTx;
    saveTransactionsLocal();
    enqueueSyncOperation({ action: "update_transaction", transaction: updatedTx });
    renderAll();
    closeTxModal();
    showToast("Perubahan transaksi disimpan.");

    if (getSheetUrl() && currentAccount.mode === "sheet") {
      const flushed = await flushSyncQueue(false);
      if (!flushed) {
        showToast("Tersimpan lokal & masuk antrean sinkronisasi otomatis.");
      }
    }
    return;
  }

  const similarMatches = findSimilarTransactions({ type, description, amount, tx_date });
  const draftSig = buildDraftSignature({ type, description, amount, tx_date });
  if (similarMatches.length > 0 && acknowledgedDuplicateKey !== draftSig) {
    acknowledgedDuplicateKey = draftSig;
    updateDuplicateWarningUI();
    showToast("Transaksi serupa terdeteksi. Klik sekali lagi untuk tetap menyimpan.");
    return;
  }

  acknowledgedDuplicateKey = "";
  const newTx = {
    id: "tx_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
    user_id: currentAccount.id,
    type,
    description,
    category: category || "",
    amount,
    tx_date,
    created_at: new Date().toISOString()
  };

  transactions.unshift(newTx);
  saveTransactionsLocal();
  enqueueSyncOperation({ action: "add_transaction", transaction: newTx });
  renderAll();
  closeTxModal();
  showToast(type === "in" ? "Uang masuk tercatat." : "Uang keluar tercatat.");

  if (getSheetUrl() && currentAccount.mode === "sheet") {
    const flushed = await flushSyncQueue(false);
    if (!flushed) {
      showToast("Tersimpan lokal & masuk antrean sinkronisasi otomatis.");
    }
  }
});

async function deleteTx(id) {
  if (!confirm("Hapus transaksi ini?")) return;
  transactions = transactions.filter((item) => item.id !== id);
  saveTransactionsLocal();
  enqueueSyncOperation({
    action: "delete_transaction",
    id,
    user_id: currentAccount.id
  });
  renderAll();
  showToast("Transaksi dihapus.");

  if (getSheetUrl() && currentAccount?.mode === "sheet") {
    const flushed = await flushSyncQueue(false);
    if (!flushed) {
      showToast("Dihapus lokal & masuk antrean sinkronisasi otomatis.");
    }
  }
}

async function clearAllTransactions() {
  document.getElementById("accountDropdown").classList.add("hidden");
  if (!confirm("Hapus SEMUA riwayat transaksi pada akun ini?")) return;
  transactions = [];
  saveTransactionsLocal();
  enqueueSyncOperation({
    action: "clear_transactions",
    user_id: currentAccount.id
  });
  renderAll();
  showToast("Semua transaksi dihapus.");

  if (getSheetUrl() && currentAccount?.mode === "sheet") {
    const flushed = await flushSyncQueue(false);
    if (!flushed) {
      showToast("Dibersihkan lokal & masuk antrean sinkronisasi otomatis.");
    }
  }
}

async function handleManualRefresh() {
  if (syncQueue.length > 0 && getSheetUrl() && currentAccount?.mode === "sheet") {
    await flushSyncQueue(false);
  }
  await syncWithSheet(true);
}

function reconcileWithPendingQueue(remoteList) {
  if (!syncQueue.length) return remoteList;

  const map = new Map();
  (remoteList || []).forEach((tx) => {
    if (tx && tx.id) map.set(String(tx.id), tx);
  });

  syncQueue.forEach((op) => {
    if (op.action === "clear_transactions") {
      map.clear();
    } else if (op.action === "add_transaction" || op.action === "update_transaction") {
      if (op.transaction?.id) {
        map.set(String(op.transaction.id), op.transaction);
      }
    } else if (op.action === "delete_transaction" && op.id) {
      map.delete(String(op.id));
    }
  });

  return Array.from(map.values()).sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || ""))
  );
}

async function syncWithSheet(showMsg = true) {
  if (!currentAccount) return;
  if (!getSheetUrl() || currentAccount.mode !== "sheet") {
    renderAll();
    if (showMsg) showToast("Mode lokal aktif (belum terhubung Sheet).");
    return;
  }

  if (syncQueue.length > 0 && navigator.onLine) {
    await flushSyncQueue(false);
  }

  const btn = document.getElementById("btnSyncNow");
  if (btn) btn.disabled = true;

  try {
    const res = await callSheetApi({
      action: "get_transactions",
      user_id: currentAccount.id
    });
    transactions = reconcileWithPendingQueue(res.transactions || []);
    saveTransactionsLocal();

    const templateUpdated = reconcileWaTemplatesFromRemote(
      res.wa_templates,
      res.wa_templates_updated_at
    );
    if (templateUpdated && !document.getElementById("waModal")?.classList.contains("hidden")) {
      refreshWaPreview();
    }

    renderAll();
    if (showMsg) {
      if (syncQueue.length > 0) {
        showToast(`Data diperbarui (${syncQueue.length} antrean masih menunggu).`);
      } else {
        showToast("Data & template WA berhasil di-refresh dari Google Sheets.");
      }
    }
  } catch (err) {
    if (showMsg) showToast("Gagal refresh: " + err.message);
  } finally {
    if (btn) btn.disabled = false;
    renderQueueBadge();
  }
}

function setFilter(filter) {
  activeFilter = filter;
  document.getElementById("tabAll").classList.toggle("active", filter === "all");
  document.getElementById("tabIn").classList.toggle("active", filter === "in");
  document.getElementById("tabOut").classList.toggle("active", filter === "out");
  renderTransactions();
}

function onSearchOrMonthChange() {
  const searchEl = document.getElementById("txSearchInput");
  const monthEl = document.getElementById("txMonthFilter");
  searchQuery = String(searchEl?.value || "").trim().toLowerCase();
  activeMonthFilter = monthEl?.value || "all";

  document.getElementById("btnClearSearch")?.classList.toggle("hidden", !searchQuery);
  renderTransactions();
}

function clearSearchInput() {
  const searchEl = document.getElementById("txSearchInput");
  if (searchEl) searchEl.value = "";
  onSearchOrMonthChange();
  searchEl?.focus();
}

function resetHistoryFilters() {
  activeFilter = "all";
  searchQuery = "";
  activeMonthFilter = "all";

  document.getElementById("tabAll").classList.add("active");
  document.getElementById("tabIn").classList.remove("active");
  document.getElementById("tabOut").classList.remove("active");

  const searchEl = document.getElementById("txSearchInput");
  const monthEl = document.getElementById("txMonthFilter");
  if (searchEl) searchEl.value = "";
  if (monthEl) monthEl.value = "all";

  document.getElementById("btnClearSearch")?.classList.add("hidden");
  renderTransactions();
}

function refreshMonthFilterOptions() {
  const selectEl = document.getElementById("txMonthFilter");
  if (!selectEl) return;

  const uniqueMonths = Array.from(
    new Set(
      transactions
        .map((t) => getMonthGroupKey(t.tx_date))
        .filter((k) => /^\d{4}-\d{2}$/.test(k))
    )
  ).sort((a, b) => b.localeCompare(a));

  if (activeMonthFilter !== "all" && !uniqueMonths.includes(activeMonthFilter)) {
    activeMonthFilter = "all";
  }

  const optionsHtml = [
    '<option value="all">Semua Bulan</option>',
    ...uniqueMonths.map(
      (ym) => `<option value="${ym}">${escapeHtml(formatMonthOptionLabel(ym))}</option>`
    )
  ];
  selectEl.innerHTML = optionsHtml.join("");
  selectEl.value = activeMonthFilter;
}

function buildActiveFilterCaption() {
  const parts = [];
  if (activeMonthFilter !== "all") {
    parts.push(`Bulan ${formatMonthOptionLabel(activeMonthFilter)}`);
  }
  if (activeFilter === "in") {
    parts.push("Transaksi Masuk");
  } else if (activeFilter === "out") {
    parts.push("Transaksi Keluar");
  }
  if (searchQuery) {
    parts.push(`Kata kunci "${searchQuery}"`);
  }
  return parts.length > 0 ? `Ringkasan: ${parts.join(" • ")}` : "Ringkasan Semua Data";
}

function renderFilterSummary(filteredList, hasAnyFilter) {
  const box = document.getElementById("filterSummaryBar");
  const labelEl = document.getElementById("filterSummaryLabel");
  const inEl = document.getElementById("filterSumIn");
  const outEl = document.getElementById("filterSumOut");
  const netEl = document.getElementById("filterSumNet");

  if (!box || !inEl || !outEl || !netEl) return;

  if (!hasAnyFilter) {
    box.classList.add("hidden");
    return;
  }

  let sumIn = 0;
  let sumOut = 0;
  filteredList.forEach((t) => {
    const amt = Number(t.amount) || 0;
    if (t.type === "in") sumIn += amt;
    else if (t.type === "out") sumOut += amt;
  });

  if (labelEl) {
    labelEl.textContent = buildActiveFilterCaption();
  }
  inEl.textContent = formatRupiah(sumIn);
  outEl.textContent = formatRupiah(sumOut);
  netEl.textContent = formatRupiah(sumIn - sumOut);
  box.classList.remove("hidden");
}

function renderSummary() {
  const totalIn = transactions
    .filter((t) => t.type === "in")
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const totalOut = transactions
    .filter((t) => t.type === "out")
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  document.getElementById("totalInDisplay").textContent = formatRupiah(totalIn);
  document.getElementById("totalOutDisplay").textContent = formatRupiah(totalOut);
  document.getElementById("balanceDisplay").textContent = formatRupiah(totalIn - totalOut);
}

function renderTransactions() {
  refreshMonthFilterOptions();

  const container = document.getElementById("txListContainer");
  const badge = document.getElementById("txCountBadge");
  const resetBtn = document.getElementById("btnResetAllFilters");

  const hasAnyFilter =
    activeFilter !== "all" || Boolean(searchQuery) || activeMonthFilter !== "all";
  resetBtn?.classList.toggle("hidden", !hasAnyFilter);

  const filtered = transactions.filter((t) => {
    if (activeFilter !== "all" && t.type !== activeFilter) return false;
    if (activeMonthFilter !== "all" && getMonthGroupKey(t.tx_date) !== activeMonthFilter) {
      return false;
    }
    if (searchQuery) {
      const haystack = [
        t.description || "",
        t.category || "",
        t.tx_date || "",
        formatShortDate(t.tx_date),
        String(t.amount || "")
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(searchQuery)) return false;
    }
    return true;
  });

  renderFilterSummary(filtered, hasAnyFilter);

  badge.textContent = hasAnyFilter
    ? `${filtered.length} / ${transactions.length} transaksi`
    : `${filtered.length} transaksi`;

  if (filtered.length === 0) {
    container.innerHTML = hasAnyFilter
      ? '<div class="empty-state">Tidak ada transaksi yang cocok dengan filter/pencarian.</div>'
      : '<div class="empty-state">Belum ada transaksi tercatat.</div>';
    return;
  }

  container.innerHTML = filtered
    .map((t) => {
      const isIn = t.type === "in";
      const sign = isIn ? "+" : "−";
      const metaParts = [t.tx_date || "-"];
      if (t.category) metaParts.push(t.category);

      return `
        <div class="tx-item">
          <div class="tx-left">
            <div class="${t.type}">${sign}</div>
            <div class="tx-info">
              <div class="tx-desc">${escapeHtml(t.description)}</div>
              <div class="tx-meta">${escapeHtml(metaParts.join(" • "))}</div>
            </div>
          </div>
          <div class="tx-right">
            <div class="${t.type}">${sign} ${formatRupiah(t.amount)}</div>
            <div class="tx-actions">
              <button type="button" class="btn-edit-tx" onclick="openEditTxModal('${escapeHtml(t.id)}')">Edit</button>
              <button type="button" class="btn-del-tx" onclick="deleteTx('${escapeHtml(t.id)}')">Hapus</button>
            </div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderAll() {
  renderSummary();
  renderTransactions();
  renderDesktopWaPreview();
  renderQueueBadge();
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
}

registerServiceWorker();
updateAuthSyncBadge();
try {
  const savedSession = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  if (savedSession) {
    currentAccount = savedSession;
    enterDashboard();
  }
} catch {
  // Abaikan jika sesi rusak
}
