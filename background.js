// Pastikan PC tidak tidur supaya alarm boleh berfungsi.
chrome.power.requestKeepAwake('display');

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
const WARNING_DAYS = 5;

function localDateKey(date) {
    return date.getFullYear() + '-' +
        String(date.getMonth() + 1).padStart(2, '0') + '-' +
        String(date.getDate()).padStart(2, '0');
}

function expiryTimestamp(value) {
    if (!value) return NaN;
    // Tarikh tanpa masa dianggap sah sehingga hujung hari tempatan.
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999).getTime();
    return new Date(value).getTime();
}

function licenseIsLocallyValid(data, now) {
    if (data.licenseStatus !== 'ACTIVE' || !data.licenseExpiry) return false;
    const expiry = expiryTimestamp(data.licenseExpiry);
    return Number.isFinite(expiry) && expiry >= now.getTime();
}

async function refreshLicense(email, currentMonth, reason) {
    const url = GAS_WEB_APP_URL + '?email=' + encodeURIComponent(email);
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (!data || !['ACTIVE', 'EXPIRED'].includes(data.status)) {
        throw new Error('Respons status lesen tidak sah');
    }

    const snapshot = {
        licenseStatus: data.status,
        licenseType: data.type || '',
        licenseExpiry: data.expiryDate || '',
        paymentLink: data.paymentLink || '',
        licenseCheckedAt: Date.now(),
        lastCheckMonth: currentMonth,
        lastLicenseCheckReason: reason,
        lastLicenseAttemptDate: localDateKey(new Date())
    };
    await chrome.storage.local.set(snapshot);
    return { ...data, ...snapshot };
}

function scheduleAllAlarms() {
    chrome.storage.local.get(null, (res) => {
        if (!res) return;
        const tasks = [
            { name: 'daftarMasuk', time: res.time_masuk },
            { name: 'daftarKeluar', time: res.time_keluar },
            { name: 'p1', time: res.p1 }, { name: 'p2', time: res.p2 },
            { name: 'p3', time: res.p3 }, { name: 'p4', time: res.p4 },
            { name: 'p5', time: res.p5 }, { name: 'p6', time: res.p6 },
            { name: 'p7', time: res.p7 }
        ];
        const upcoming = [];
        tasks.forEach(task => {
            if (!task.time) return;
            const parts = task.time.split(':');
            const targetDate = new Date();
            targetDate.setHours(parseInt(parts[0], 10), parseInt(parts[1], 10), 0, 0);
            if (targetDate <= new Date()) targetDate.setDate(targetDate.getDate() + 1);
            const finalTime = targetDate.getTime() + Math.floor(Math.random() * 59 * 1000);
            chrome.alarms.create(task.name, { when: finalTime });
            upcoming.push({ name: task.name, when: finalTime });
            console.log('[SPOT-MI3] Alarm ' + task.name + ' diset: ' + new Date(finalTime).toLocaleString());
        });
        upcoming.sort((a, b) => a.when - b.when);
        const nextText = upcoming[0]
            ? formatActionLabel(upcoming[0].name) + ' pukul ' + new Date(upcoming[0].when).toLocaleTimeString('ms-MY', { hour12: false })
            : 'Tiada jadual';
        chrome.storage.local.set({ nextWaiting: nextText });
    });
}

chrome.runtime.onInstalled.addListener(() => {
    chrome.power.requestKeepAwake('system');
    chrome.alarms.clearAll();
    scheduleAllAlarms();
});

chrome.runtime.onStartup.addListener(() => {
    chrome.power.requestKeepAwake('system');
    scheduleAllAlarms();
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'reportStatus') {
        setLiveStatus({ lastText: request.message, state: request.state || 'info' });
        if (sendResponse) sendResponse({ status: 'ok' });
    } else if (request.action === 'updateSettings') {
        console.log('[SPOT-MI3] Tetapan dikemaskini, menjadualkan semula...');
        chrome.alarms.clearAll();
        scheduleAllAlarms();
        if (sendResponse) sendResponse({ status: 'success' });
    }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === 'midnightReset') return;
    const action = alarm.name;
    const finalAction = action.startsWith('p') ? 'daftarPergerakan' : action;

    chrome.storage.local.get(null, async (res) => {
        setLiveStatus({ lastText: 'Sedang proses ' + formatActionLabel(action) + '...', state: 'running' });
        const email = String(res.userEmail || '').trim();
        const now = new Date();
        const todayKey = localDateKey(now);
        const currentMonth = todayKey.slice(0, 7);

        if (!email) {
            setLiveStatus({ lastText: 'Pendaftaran lesen diperlukan', state: 'error' });
            return;
        }

        let license = { ...res };
        const cachedExpiry = expiryTimestamp(license.licenseExpiry);
        const locallyExpired = !Number.isFinite(cachedExpiry) || cachedExpiry < now.getTime();
        const monthNeedsCheck = license.lastCheckMonth !== currentMonth;
        const expiredRetryDue = locallyExpired && license.lastExpiredRefreshDate !== todayKey;
        const dailyRetryDue = license.lastLicenseAttemptDate !== todayKey;
        const daysUntilExpiry = Number.isFinite(cachedExpiry)
            ? Math.ceil((cachedExpiry - now.getTime()) / 86400000)
            : -1;
        const renewalWindowCheckDue = daysUntilExpiry <= WARNING_DAYS && dailyRetryDue;

        if ((monthNeedsCheck && dailyRetryDue) || expiredRetryDue || renewalWindowCheckDue || (!license.licenseCheckedAt && dailyRetryDue)) {
            try {
                console.log('[SPOT-MI3] Semakan lesen server (' + (monthNeedsCheck ? 'bulanan' : 'pengesahan') + ')...');
                const data = await refreshLicense(email, currentMonth, monthNeedsCheck ? 'monthly' : 'expired-refresh');
                license = { ...license, ...data };
                if (data.status === 'EXPIRED' || !licenseIsLocallyValid(license, now)) {
                    await chrome.storage.local.set({ lastExpiredRefreshDate: todayKey });
                }
            } catch (err) {
                console.error('[SPOT-MI3] Semakan lesen gagal; menggunakan cache yang masih sah sahaja:', err);
                await chrome.storage.local.set({
                    lastLicenseAttemptDate: todayKey,
                    ...(locallyExpired ? { lastExpiredRefreshDate: todayKey } : {})
                });
                if (locallyExpired) {
                    setLiveStatus({ lastText: 'Lesen tamat / tidak dapat disahkan. Automasi dihentikan.', state: 'error' });
                    return;
                }
            }
        }

        const valid = licenseIsLocallyValid(license, now);
        if (!valid) {
            setLiveStatus({ lastText: 'Lesen tidak aktif atau telah tamat. Automasi dihentikan.', state: 'error' });
            console.warn('[SPOT-MI3] Automasi disekat: lesen tidak sah.');
            return;
        }

        const expiry = expiryTimestamp(license.licenseExpiry);
        const daysLeft = Math.ceil((expiry - now.getTime()) / 86400000);
        if (daysLeft >= 0 && daysLeft <= WARNING_DAYS && license.lastExpiryWarningDate !== todayKey) {
            chrome.notifications.create({
                type: 'basic',
                iconUrl: 'icon.png',
                title: 'SpotMi3: Langganan Hampir Tamat',
                message: 'Langganan anda akan tamat dalam ' + daysLeft + ' hari lagi. Sila buat pembaharuan.',
                priority: 2
            });
            await chrome.storage.local.set({ lastExpiryWarningDate: todayKey });
        }

        triggerAutomation(finalAction, res);
    });

    // Jadualkan alarm seterusnya terus; jangan bergantung pada setTimeout
    // kerana Manifest V3 boleh menamatkan service worker ketika idle.
    scheduleAllAlarms();
});

function triggerAutomation(action, data) {
    chrome.tabs.query({ url: '*://spotme.jdn.gov.my/*' }, (tabs) => {
        if (!tabs || tabs.length === 0) {
            setLiveStatus({ lastText: 'Tab SpotMe tidak dibuka', state: 'error' });
            return;
        }
        // Jalankan pada tab SpotMe tanpa menjadikannya tab aktif.
        // Pengguna boleh terus bekerja pada tab lain.
        const target = tabs.find(tab => tab.status === 'complete') || tabs[0];
        executeScriptAndSend(target.id, action, data);
    });
}

function executeScriptAndSend(tabId, action, data) {
    chrome.tabs.sendMessage(tabId, { action: action, data: data }, () => {
        if (chrome.runtime.lastError) {
            chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['content.js'] }, () => {
                if (chrome.runtime.lastError) {
                    setLiveStatus({ lastText: 'Gagal memuatkan modul automasi', state: 'error' });
                    return;
                }
                setTimeout(() => chrome.tabs.sendMessage(tabId, { action: action, data: data }), 1000);
            });
        }
    });
}
