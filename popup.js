const GAS_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbzcNd7EcLGEBxuwl4CYmjqLbdJpsRXJM4D709lvCFY3IN-HE4Z8Fm_KdQuO111nJnHM/exec";

document.addEventListener('DOMContentLoaded', async () => {
    // 1. Senarai Nilai Asal SpotMi3
    const defaults = {
        'userEmail': '',
        'userName': '',
        'ulasan': 'HBH',
        'sebab_bdr': 'Hari Bekerja Hibrid (HBH)',
        'sebab_lewat': 'Tiada',
        'sebab_kurang_jam': 'Tiada',
        'catatan_tugasan': 'Menyediakan reka bentuk grafik mengikut arahan dan tempoh pelaksanaan yang ditetapkan',
        'time_masuk': '07:30',
        'time_keluar': '16:30',
        'p1': '08:30', 'p2': '09:30', 'p3': '10:30',
        'p4': '11:30', 'p5': '12:30', 'p6': '14:30', 'p7': '15:30'
    };

    const ids = Object.keys(defaults);

    // 2. Semak pendaftaran pengguna
    chrome.storage.local.get(ids, async (data) => {
        // Migrasi nilai lalai lama kepada nilai HBH baharu tanpa menimpa tetapan tersuai.
        const migrated = {};
        const oldUlasan = String(data.ulasan || '').trim().toUpperCase();
        const oldSebab = String(data.sebab_bdr || '').trim().toLowerCase();
        if (oldUlasan === 'BDR') migrated.ulasan = defaults.ulasan;
        if (oldSebab.includes('jarak perjalanan yang jauh ke pejabat')) {
            migrated.sebab_bdr = defaults.sebab_bdr;
        }
        if (Object.keys(migrated).length) {
            await chrome.storage.local.set(migrated);
            Object.assign(data, migrated);
        }

        const savedEmail = data.userEmail;

        if (!savedEmail) {
            // Pemasangan baru: Tunjuk borang daftar
            document.getElementById('registerView').classList.remove('hidden');
            document.getElementById('mainView').classList.add('hidden');
        } else {
            // Pengguna sedia ada: Tunjuk menu asal
            document.getElementById('registerView').classList.add('hidden');
            document.getElementById('mainView').classList.remove('hidden');
            
            // Isikan data ke borang asal
            ids.forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    el.value = (data[id] !== undefined && data[id] !== "") ? data[id] : defaults[id];
                }
            });
            
            // Semak status lesen di latar belakang
            await checkAndUpdateLicenseStatus(savedEmail, data.userName || '');
        }
    });

    // 3. Butang Daftar (Pendaftaran Pertama Kali)
    const btnSubmitReg = document.getElementById('btnSubmitReg');
    if (btnSubmitReg) {
        btnSubmitReg.addEventListener('click', async () => {
            const name = document.getElementById('regName').value.trim();
            const email = document.getElementById('regEmail').value.trim();

            if (!name || !email) {
                alert("Sila isi nama dan e-mel dengan lengkap!");
                return;
            }

            // Simpan maklumat ke storage
            chrome.storage.local.set({ userEmail: email, userName: name }, async () => {
                try {
                    const response = await fetch(`${GAS_WEB_APP_URL}?email=${encodeURIComponent(email)}&name=${encodeURIComponent(name)}`, { cache: "no-store" });
                    if (!response.ok) throw new Error("HTTP " + response.status);
                    const license = await response.json();
                    if (!license || !["ACTIVE", "EXPIRED"].includes(license.status)) throw new Error("Respons lesen tidak sah");
                    const today = new Date();
                    const todayKey = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-" + String(today.getDate()).padStart(2, "0");
                    await chrome.storage.local.set({
                        licenseStatus: license.status,
                        licenseType: license.type || "",
                        licenseExpiry: license.expiryDate || "",
                        paymentLink: license.paymentLink || "",
                        licenseCheckedAt: Date.now(),
                        lastCheckMonth: todayKey.slice(0, 7),
                        lastLicenseAttemptDate: todayKey
                    });
                } catch (e) {
                    await chrome.storage.local.set({ licenseStatus: "UNKNOWN" });
                    console.warn("[SpotMi3] Pendaftaran server gagal:", e);
                }

                document.getElementById('registerView').classList.add('hidden');
                document.getElementById('mainView').classList.remove('hidden');
                location.reload();
            });
        });
    }

    // 4. Paparkan status lesen daripada cache tempatan (tiada fetch setiap popup dibuka)
    function expiryTimestamp(value) {
        if (!value) return NaN;
        const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999).getTime();
        return new Date(value).getTime();
    }

    function isValidPaymentLink(value) {
        try {
            const url = new URL(String(value || ""));
            return url.protocol === "https:" && /(^|\.)toyyibpay\.com$/i.test(url.hostname);
        } catch (_) {
            return false;
        }
    }

    async function checkAndUpdateLicenseStatus(email, name) {
        const footerEmail = document.getElementById("footerEmail");
        const footerStatus = document.getElementById("footerStatus");
        const alertBanner = document.getElementById("alertBanner");
        if (footerEmail) { footerEmail.textContent = email; footerEmail.href = "mailto:" + email; }
        if (alertBanner) alertBanner.style.display = "none";
        let cached = await chrome.storage.local.get(["licenseStatus", "licenseType", "licenseExpiry"]);
        try {
            const response = await fetch(`${GAS_WEB_APP_URL}?email=${encodeURIComponent(email)}&name=${encodeURIComponent(name || "")}`, { cache: "no-store" });
            if (!response.ok) throw new Error("HTTP " + response.status);
            const license = await response.json();
            if (!license || !["ACTIVE", "EXPIRED"].includes(license.status)) throw new Error("Respons lesen tidak sah");
            const refreshed = { licenseStatus: license.status, licenseType: license.type || "", licenseExpiry: license.expiryDate || "", licenseCheckedAt: Date.now() };
            await chrome.storage.local.set(refreshed);
            cached = { ...cached, ...refreshed };
        } catch (error) { console.warn("[SpotMi3] Gagal menyegarkan status lesen:", error); }
        const expiryTime = expiryTimestamp(cached.licenseExpiry);
        let status = cached.licenseStatus || "UNKNOWN";
        if (status === "ACTIVE" && (!Number.isFinite(expiryTime) || expiryTime < Date.now())) { status = "EXPIRED"; await chrome.storage.local.set({ licenseStatus: "EXPIRED" }); }
        if (!footerStatus) return;
        footerStatus.replaceChildren();
        if (status === "ACTIVE") { footerStatus.textContent = cached.licenseType === "PRO" ? "Berbayar" : "Percubaan"; return; }
        if (status === "EXPIRED") {
            footerStatus.append(document.createTextNode("Langganan tamat · "));
            const link = document.createElement("a"); link.href = "#"; link.textContent = "Langgan Bulanan RM10";
            link.style.cssText = "color:#2676c9;text-decoration:underline;cursor:pointer;";
            link.addEventListener("click", async (event) => {
                event.preventDefault(); link.textContent = "Sedang mendapatkan pautan..."; link.style.pointerEvents = "none";
                try {
                    const response = await fetch(`${GAS_WEB_APP_URL}?action=create_bill&email=${encodeURIComponent(email)}&name=${encodeURIComponent(name || "")}`, { cache: "no-store" });
                    if (!response.ok) throw new Error("HTTP " + response.status);
                    const result = await response.json();
                    if (!["OK", "PENDING"].includes(String(result.status || "").toUpperCase()) || !isValidPaymentLink(result.paymentLink)) throw new Error(result.message || "Pautan pembayaran tidak tersedia.");
                    await chrome.tabs.create({ url: result.paymentLink }); link.textContent = "Langgan Bulanan RM10";
                } catch (error) { console.error("[SpotMi3] Gagal mendapatkan bil:", error); link.textContent = "Gagal — cuba lagi"; alert(error.message || "Pautan pembayaran tidak dapat diperoleh."); }
                finally { link.style.pointerEvents = "auto"; }
            });
            footerStatus.append(link); return;
        }
        footerStatus.textContent = "Status lesen belum dapat disahkan";
    }
    // 5. Simpan Tetapan Asal
    const saveBtn = document.getElementById('saveBtn');
    if (saveBtn) {
        saveBtn.addEventListener('click', () => {
            const data = {};
            ids.forEach(id => {
                const el = document.getElementById(id);
                if (el) data[id] = el.value;
            });

            chrome.storage.local.set(data, () => {
                try {
                    chrome.runtime.sendMessage({ action: "updateSettings" }, (response) => {
                        if (chrome.runtime.lastError) {}
                    });
                } catch (e) { }

                const status = document.getElementById('status');
                if (status) {
                    status.textContent = "Tetapan Berjaya Disimpan!";
                    setTimeout(() => { status.textContent = ""; }, 2000);
                }
            });
        });
    }


    // 6. Semakan kemas kini dipaparkan pada baris versi di footer
    const SPOTMI3_VERSION = chrome.runtime.getManifest().version;
    const VERSION_URL = "https://raw.githubusercontent.com/fahmieabdrahim/SpotMi3/main/version.json";
    const UPDATER_URL = "https://raw.githubusercontent.com/fahmieabdrahim/SpotMi3/main/SpotMi3-Update.ps1";
    const versionLink = document.getElementById("versionLink");
    let updateAvailable = false;

    function compareVersions(a, b) {
        const aa = String(a).split(".").map(Number);
        const bb = String(b).split(".").map(Number);
        for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
            const x = aa[i] || 0, y = bb[i] || 0;
            if (x !== y) return x - y;
        }
        return 0;
    }

    async function checkSpotMi3Update() {
        if (!versionLink) return;
        versionLink.textContent = "Versi " + SPOTMI3_VERSION;
        versionLink.style.color = "#888";
        versionLink.style.cursor = "default";
        versionLink.title = "";
        try {
            const response = await fetch(VERSION_URL + "?t=" + Date.now(), { cache: "no-store" });
            if (!response.ok) throw new Error("HTTP " + response.status);
            const info = await response.json();
            if (!info.version) throw new Error("Maklumat versi tidak sah");
            if (compareVersions(info.version, SPOTMI3_VERSION) > 0) {
                updateAvailable = true;
                versionLink.textContent = "Versi " + info.version + " tersedia — klik untuk kemas kini";
                versionLink.style.color = "#2676c9";
                versionLink.style.cursor = "pointer";
                versionLink.style.fontWeight = "bold";
                versionLink.title = "Muat turun kemas kini SpotMi3";
            }
        } catch (error) {
            console.warn("[SpotMi3] Gagal menyemak versi:", error);
        }
    }

    if (versionLink) {
        versionLink.addEventListener("click", async () => {
            if (!updateAvailable) return;
            versionLink.textContent = "Memuat turun updater...";
            try {
                await chrome.downloads.download({
                    url: UPDATER_URL,
                    filename: "SpotMi3-Update.ps1",
                    saveAs: true
                });
                versionLink.textContent = "Updater dimuat turun — jalankan fail untuk kemas kini";
                versionLink.style.cursor = "default";
            } catch (error) {
                versionLink.textContent = "Muat turun gagal — cuba lagi";
            }
        });
    }
    checkSpotMi3Update();

});