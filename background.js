// Memastikan PC tidak "tidur" supaya alarm boleh berfungsi
chrome.power.requestKeepAwake('system');


// Status untuk Floating Buddy
function formatActionLabel(actionName) {
    const labels = {
        daftarMasuk: 'Daftar Masuk', daftarKeluar: 'Daftar Keluar',
        p1: 'Pergerakan 1', p2: 'Pergerakan 2', p3: 'Pergerakan 3',
        p4: 'Pergerakan 4', p5: 'Pergerakan 5', p6: 'Pergerakan 6', p7: 'Pergerakan 7'
    };
    return labels[actionName] || actionName;
}
function setLiveStatus(patch) {
    chrome.storage.local.get(['liveStatus'], (res) => {
        const prev = res.liveStatus || {};
        chrome.storage.local.set({ liveStatus: {
            ...prev, ...patch,
            updatedAt: new Date().toLocaleTimeString('ms-MY', { hour12: false })
        }});
    });
}

const GAS_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbzcNd7EcLGEBxuwl4CYmjqLbdJpsRXJM4D709lvCFY3IN-HE4Z8Fm_KdQuO111nJnHM/exec";

// Segerakkan status lesen ketika Chrome bermula atau extension dikemas kini.
async function refreshLicenseStatus() {
    const res = await chrome.storage.local.get(["userEmail", "userName"]);
    const email = (res.userEmail || "").trim();
    if (!email) {
        await chrome.storage.local.set({ licenseStatus: "UNKNOWN" });
        return;
    }

    try {
        const response = await fetch(`${GAS_WEB_APP_URL}?email=${encodeURIComponent(email)}&name=${encodeURIComponent(res.userName || "Pengguna Baru")}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();

        if (data.status !== "ACTIVE" && data.status !== "EXPIRED") {
            throw new Error(data.message || "Respons status lesen tidak sah");
        }

        await chrome.storage.local.set({
            licenseStatus: data.status,
            licenseType: data.type || "",
            licenseExpiry: data.expiryDate || "",
            licenseCheckedAt: Date.now()
        });
    } catch (error) {
        await chrome.storage.local.set({ licenseStatus: "UNKNOWN", licenseCheckedAt: Date.now() });
        console.error("[SPOT-MI3] Gagal menyegerakkan status lesen:", error);
    }
}

// 1. Fungsi Utama: Menjadualkan Semua Alarm (Dengan Jitter Saat Rawak)
function scheduleAllAlarms() {
    chrome.storage.local.get(null, (res) => {
        if (!res) return;

        const upcoming = [];
        const tasks = [
            { name: 'daftarMasuk', time: res.time_masuk },
            { name: 'daftarKeluar', time: res.time_keluar },
            { name: 'p1', time: res.p1 },
            { name: 'p2', time: res.p2 },
            { name: 'p3', time: res.p3 },
            { name: 'p4', time: res.p4 },
            { name: 'p5', time: res.p5 },
            { name: 'p6', time: res.p6 },
            { name: 'p7', time: res.p7 }
        ];

        tasks.forEach(task => {
            if (task.time) {
                const [jam, minit] = task.time.split(':');
                const now = new Date();
                let targetDate = new Date();
                targetDate.setHours(parseInt(jam), parseInt(minit), 0, 0);

                // Jika waktu sudah lepas untuk hari ini, set untuk esok
                if (targetDate <= now) {
                    targetDate.setDate(targetDate.getDate() + 1);
                }

                // JITTER: Jam & Minit tepat, hanya saat diubah secara rawak (0 - 59 saat)
                const jitterMs = Math.floor(Math.random() * 59 * 1000);
                const finalTime = targetDate.getTime() + jitterMs;

                chrome.alarms.create(task.name, { when: finalTime });
                upcoming.push({ name: task.name, when: finalTime });
                console.log(`[SPOT-MI3] Alarm ${task.name} diset untuk: ${new Date(finalTime).toLocaleString()}`);
            }
        });
        upcoming.sort((a, b) => a.when - b.when);
        const nextText = upcoming[0]
            ? `${formatActionLabel(upcoming[0].name)} pukul ${new Date(upcoming[0].when).toLocaleTimeString('ms-MY', { hour12: false })}`
            : 'Tiada jadual';
        chrome.storage.local.set({ nextWaiting: nextText });
    });
}

// 2. Setup Awal
chrome.runtime.onInstalled.addListener(() => {
    chrome.power.requestKeepAwake('system');
    chrome.alarms.clearAll();
    scheduleAllAlarms();
    refreshLicenseStatus();
});

chrome.runtime.onStartup.addListener(() => {
    chrome.power.requestKeepAwake('system');
    scheduleAllAlarms();
    refreshLicenseStatus();
});

// 3. Listener untuk Update Tetapan dari Popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "reportStatus") {
        setLiveStatus({ lastText: request.message, state: request.state || 'info' });
        if (sendResponse) sendResponse({ status: "ok" });
    } else if (request.action === "updateSettings") {
        console.log("[SPOT-MI3] Tetapan dikemaskini, menjadualkan semula...");
        chrome.alarms.clearAll();
        scheduleAllAlarms();
        if (sendResponse) sendResponse({ status: "success" });
    }
});

// 4. Listener apabila Alarm berbunyi (Semak lesen setiap automasi)
chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === 'midnightReset') return;

    const action = alarm.name;
    const finalAction = (action.startsWith('p')) ? 'daftarPergerakan' : action;
    console.log(`[SPOT-MI3] Alarm berbunyi: ${action}. Melakukan: ${finalAction}`);

    chrome.storage.local.get(null, async (res) => {
        const email = (res.userEmail || "").trim();

        if (!email) {
            chrome.storage.local.set({ licenseStatus: "UNKNOWN" });
            setLiveStatus({ lastText: 'Sila daftar SpotMi3 terlebih dahulu', state: 'error' });
            return;
        }

        setLiveStatus({ lastText: `Mengesahkan lesen sebelum ${formatActionLabel(action)}...`, state: 'running' });

        try {
            // Semak terus dengan server pada setiap alarm; cache lama tidak digunakan untuk membenarkan automasi.
            const response = await fetch(`${GAS_WEB_APP_URL}?email=${encodeURIComponent(email)}&name=${encodeURIComponent(res.userName || "Pengguna Baru")}`, {
                cache: "no-store"
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            const checkedAt = Date.now();

            if (data.status === "ACTIVE") {
                await chrome.storage.local.set({
                    licenseStatus: "ACTIVE",
                    licenseType: data.type || "TRIAL",
                    licenseExpiry: data.expiryDate || "",
                    licenseCheckedAt: checkedAt
                });

                if (data.expiryDate) {
                    const diffDays = Math.ceil((new Date(data.expiryDate).getTime() - Date.now()) / 86400000);
                    if (diffDays <= 3 && diffDays >= 0) {
                        chrome.notifications.create({
                            type: 'basic',
                            iconUrl: 'icon.png',
                            title: 'SpotMi3: Langganan Hampir Tamat',
                            message: `Langganan anda akan tamat dalam ${diffDays} hari lagi. Sila buat pembaharuan segera.`,
                            priority: 2
                        });
                    }
                }
            } else if (data.status === "EXPIRED") {
                await chrome.storage.local.set({
                    licenseStatus: "EXPIRED",
                    licenseType: "",
                    licenseExpiry: data.expiryDate || "",
                    licenseCheckedAt: checkedAt
                });
                setLiveStatus({ lastText: 'Langganan tamat. Automasi dihentikan.', state: 'error' });
                console.warn("[SPOT-MI3] Lesen tamat. Automasi dibatalkan.");
                return;
            } else {
                throw new Error(data.message || "Status lesen tidak sah daripada server");
            }
        } catch (err) {
            // Fail closed: jika status tidak dapat disahkan, jangan jalankan automasi.
            await chrome.storage.local.set({ licenseStatus: "UNKNOWN", licenseCheckedAt: Date.now() });
            setLiveStatus({ lastText: 'Lesen tidak dapat disahkan. Automasi dihentikan.', state: 'error' });
            console.error("[SPOT-MI3] Gagal mengesahkan lesen; automasi dibatalkan:", err);
            return;
        }

        triggerAutomation(finalAction, res);
    });

    setTimeout(() => {
        scheduleAllAlarms();
    }, 5000);
});

// 5. Fungsi Automasi
function triggerAutomation(action, data) {
    chrome.tabs.query({ url: "*://spotme.jdn.gov.my/*" }, (tabs) => {
        if (tabs.length === 0) {
            setLiveStatus({ lastText: 'Tab SpotMe tidak dibuka', state: 'error' });
            return;
        }
        
        const tabId = tabs[0].id;
        chrome.tabs.update(tabId, { active: true }, () => {
            executeScriptAndSend(tabId, action, data);
        });
    });
}

function executeScriptAndSend(tabId, action, data) {
    chrome.tabs.sendMessage(tabId, { action: action, data: data }, (response) => {
        if (chrome.runtime.lastError) {
            chrome.scripting.executeScript({
                target: { tabId: tabId },
                files: ['content.js']
            }, () => {
                setTimeout(() => {
                    chrome.tabs.sendMessage(tabId, { action: action, data: data });
                }, 1000);
            });
        }
    });
}