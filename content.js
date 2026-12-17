// Idempotent: Elakkan double listener
if (!window.hasSpotMeListener) {
    window.hasSpotMeListener = true;

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        const validActions = ['daftarMasuk', 'daftarKeluar', 'daftarPergerakan'];

        if (validActions.includes(request.action)) {
            console.log("[SpotMi3] Mesej diterima:", request.action);
            processAutomation(request.action, request.data || {});
        } else {
            console.log("[SpotMi3] Mesej diabaikan (Action tidak sah):", request.action);
        }

        sendResponse({ status: "ok" });
        return true;
    });
}

function isPegawaiDashboard() {
    return window.location.pathname.includes('/dashboard/pegawai');
}

// --- BUDDY TERAPUNG DI LUAR PAPARAN (KANAN BAWAH /dashboard/pegawai) ---
function injectFloatingBuddyStyle() {
    if (document.getElementById('spotmi3-buddy-style')) return;
    const style = document.createElement('style');
    style.id = 'spotmi3-buddy-style';
    style.textContent = `
        @keyframes spotmi3Float {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-4px); }
        }
        @keyframes spotmi3Bounce {
          0%, 100% { transform: translateY(0px) scale(1); }
          40% { transform: translateY(-7px) scale(1.06); }
          70% { transform: translateY(-2px) scale(0.98); }
        }
        @keyframes spotmi3Spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        @keyframes spotmi3Shake {
          0%, 100% { transform: translateX(0); }
          25% { transform: translateX(-4px) rotate(-4deg); }
          75% { transform: translateX(4px) rotate(4deg); }
        }

        #spotmi3-page-buddy {
          position: fixed;
          right: 18px;
          bottom: 18px;
          z-index: 2147483647;
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          max-width: 280px;
          font-family: 'Segoe UI', sans-serif;
          pointer-events: none;
        }

        #spotmi3-page-bubble {
          pointer-events: auto;
          background: #ffffff;
          border: 1px solid #d0d7de;
          border-radius: 12px 12px 2px 12px;
          padding: 9px 12px;
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
          font-size: 12px;
          line-height: 1.45;
          color: #222;
          margin-bottom: 8px;
          cursor: pointer;
        }

        #spotmi3-page-bubble.spotmi3-hidden {
          display: none;
        }

        #spotmi3-page-btn {
          pointer-events: auto;
          width: 48px;
          height: 48px;
          border-radius: 50%;
          border: none;
          padding: 0;
          margin: 0;
          font-size: 22px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background: #4a90e2;
          color: #fff;
          cursor: pointer;
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
        }

        #spotmi3-page-btn.anim-waiting { animation: spotmi3Float 2.4s ease-in-out infinite; }
        #spotmi3-page-btn.anim-running { animation: spotmi3Spin 1.1s linear infinite; }
        #spotmi3-page-btn.anim-success { animation: spotmi3Bounce 1.2s ease-in-out 2; }
        #spotmi3-page-btn.anim-error { animation: spotmi3Shake 0.45s ease-in-out 2; }
    `;
    (document.head || document.documentElement).appendChild(style);
}

function removeFloatingBuddy() {
    const existing = document.getElementById('spotmi3-page-buddy');
    if (existing) existing.remove();
}

function ensureFloatingBuddy() {
    if (!isPegawaiDashboard()) {
        removeFloatingBuddy();
        return;
    }
    if (!document.body) return;
    injectFloatingBuddyStyle();
    if (document.getElementById('spotmi3-page-buddy')) return;

    const wrap = document.createElement('div');
    wrap.id = 'spotmi3-page-buddy';
    wrap.innerHTML = `
        <div id="spotmi3-page-bubble" title="Klik untuk kemaskini status">
            <div id="spotmi3-buddy-state" style="font-weight: 700; color: #856404;">Status: Menunggu pengesahan</div>
            <div id="spotmi3-buddy-done" style="color: #444; margin-top: 2px;">Selesai: Belum ada</div>
            <div id="spotmi3-buddy-next" style="color: #444; margin-top: 2px;">Menunggu: -</div>
        </div>
        <button type="button" id="spotmi3-page-btn" class="anim-waiting" title="Klik untuk buka/tutup info buddy">⏳</button>
    `;
    document.body.appendChild(wrap);

    const btn = document.getElementById('spotmi3-page-btn');
    const bubble = document.getElementById('spotmi3-page-bubble');

    if (btn && bubble) {
        btn.addEventListener('click', () => {
            bubble.classList.toggle('spotmi3-hidden');
            renderFloatingBuddy();
        });
        bubble.addEventListener('click', () => {
            renderFloatingBuddy();
        });
    }
}

function setFloatingBuddyAnim(el, animClass) {
    if (!el) return;
    el.classList.remove('anim-waiting', 'anim-running', 'anim-success', 'anim-error');
    if (animClass) {
        void el.offsetWidth;
        el.classList.add(animClass);
    }
}

let buddyRouteTimer = null;
let buddyContextInvalid = false;

function stopBuddyMonitor() {
    buddyContextInvalid = true;
    if (buddyRouteTimer) {
        clearInterval(buddyRouteTimer);
        buddyRouteTimer = null;
    }
}

function renderFloatingBuddy() {
    if (buddyContextInvalid) return;
    ensureFloatingBuddy();
    if (!isPegawaiDashboard()) return;

    try {
        if (!chrome || !chrome.storage || !chrome.storage.local) {
            stopBuddyMonitor();
            return;
        }

        chrome.storage.local.get(['nextWaiting', 'liveStatus', 'licenseStatus', 'licenseType'], (st) => {
            try {
                if (chrome.runtime.lastError) {
                    stopBuddyMonitor();
                    return;
                }
            } catch (e) {
                stopBuddyMonitor();
                return;
            }

            const btn = document.getElementById('spotmi3-page-btn');
        const stateEl = document.getElementById('spotmi3-buddy-state');
        const doneEl = document.getElementById('spotmi3-buddy-done');
        const nextEl = document.getElementById('spotmi3-buddy-next');
        if (!btn || !stateEl || !doneEl || !nextEl) return;

        const live = st.liveStatus || {};
        const nextText = st.nextWaiting || 'Tiada jadual';

        let emoji = '⏳';
        let animClass = 'anim-waiting';
        let doneText = 'Selesai: Belum ada';
        let doneColor = '#666';
        let bgColor = '#4a90e2';

        if (live.state === 'running') {
            emoji = '⚙️';
            animClass = 'anim-running';
            doneText = `Proses: ${live.lastText || 'Sedang berjalan'}`;
            doneColor = '#0c5460';
            bgColor = '#17a2b8';
        } else if (live.state === 'error') {
            emoji = '⚠️';
            animClass = 'anim-error';
            doneText = `Gagal: ${live.lastText || 'Ralat'}${live.updatedAt ? ` (${live.updatedAt})` : ''}`;
            doneColor = '#c82333';
            bgColor = '#d9534f';
        } else if (live.lastText) {
            emoji = '☠️';
            animClass = 'anim-success';
            doneText = `Selesai: ${live.lastText}${live.updatedAt ? ` (${live.updatedAt})` : ''}`;
            doneColor = '#1e7e34';
            bgColor = '#28a745';
        }

        btn.textContent = emoji;
        btn.style.background = bgColor;
        setFloatingBuddyAnim(btn, animClass);

        const licenseLabels = {
            ACTIVE: st.licenseType === 'PRO' ? 'Status: Aktif (PRO)' : 'Status: Aktif (Percubaan)',
            EXPIRED: 'Status: Langganan Tamat',
            UNKNOWN: 'Status: Tidak Dapat Disahkan'
        };
        const licenseStatus = st.licenseStatus || 'UNKNOWN';
        stateEl.textContent = licenseLabels[licenseStatus] || 'Status: Menunggu Pengesahan';
        stateEl.style.color = licenseStatus === 'ACTIVE' ? '#1e7e34' : (licenseStatus === 'EXPIRED' ? '#c82333' : '#856404');
        doneEl.textContent = doneText;
        doneEl.style.color = doneColor;
            nextEl.textContent = `Menunggu: ${nextText}`;
        });
    } catch (error) {
        // Extension mungkin telah di-Reload ketika tab SpotMe masih terbuka.
        stopBuddyMonitor();
    }
}

// Pantau navigasi SPA (Angular router pushState / popstate / hashchange)
let lastBuddyUrl = window.location.href;
function checkRouteForBuddy() {
    if (window.location.href !== lastBuddyUrl) {
        lastBuddyUrl = window.location.href;
        renderFloatingBuddy();
    } else if (isPegawaiDashboard() && !document.getElementById('spotmi3-page-buddy')) {
        renderFloatingBuddy();
    } else if (!isPegawaiDashboard() && document.getElementById('spotmi3-page-buddy')) {
        removeFloatingBuddy();
    }
}

const origPushState = history.pushState;
history.pushState = function (...args) {
    const ret = origPushState.apply(this, args);
    setTimeout(checkRouteForBuddy, 50);
    return ret;
};

const origReplaceState = history.replaceState;
history.replaceState = function (...args) {
    const ret = origReplaceState.apply(this, args);
    setTimeout(checkRouteForBuddy, 50);
    return ret;
};

window.addEventListener('popstate', () => setTimeout(checkRouteForBuddy, 50));
window.addEventListener('hashchange', () => setTimeout(checkRouteForBuddy, 50));
buddyRouteTimer = setInterval(() => {
    if (buddyContextInvalid) return;
    try {
        checkRouteForBuddy();
    } catch (error) {
        stopBuddyMonitor();
    }
}, 1000);

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderFloatingBuddy);
} else {
    renderFloatingBuddy();
}

try {
    if (chrome && chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
            if (!buddyContextInvalid && area === 'local' && (changes.liveStatus || changes.nextWaiting || changes.licenseStatus || changes.licenseType)) {
                renderFloatingBuddy();
            }
        });
    }
} catch (error) {
    stopBuddyMonitor();
}

function notifyStatus(message, state = 'info') {
    try {
        chrome.runtime.sendMessage({ action: "reportStatus", message, state }, () => {
            if (chrome.runtime.lastError) {}
        });
    } catch (e) {}
}

function processAutomation(action, data) {
    if (window.spotMeInterval) clearInterval(window.spotMeInterval);

    const btnMap = {
        'daftarMasuk': 'Daftar Masuk',
        'daftarKeluar': 'Daftar Keluar',
        'daftarPergerakan': 'Daftar Pergerakan'
    };

    const targetBtn = btnMap[action];
    const actionLabel = data._actionLabel || targetBtn;

    if (!document.querySelector('mat-dialog-container')) {
        const trigger = Array.from(document.querySelectorAll('button')).find(b =>
            b.innerText && b.innerText.includes(targetBtn)
        );

        if (trigger) {
            console.log(`[SpotMi3] Menekan butang pembuka: ${targetBtn}`);
            trigger.click();
        } else {
            console.log(`[SpotMi3] Butang ${targetBtn} tidak dijumpai di halaman.`);
            notifyStatus(`Butang ${targetBtn} tiada`, 'error');
            return;
        }
    }

    // Tunggu modal muncul (Polling 10 saat)
    let attempts = 0;
    window.spotMeInterval = setInterval(() => {
        const modal = document.querySelector('mat-dialog-container');
        attempts++;

        if (modal) {
            console.log("[SpotMi3] Modal ditemui!");
            clearInterval(window.spotMeInterval);
            executeFill(modal, data, actionLabel);
        } else if (attempts >= 20) {
            console.log("[SpotMi3] Gagal mengesan modal dalam tempoh masa yang ditetapkan.");
            clearInterval(window.spotMeInterval);
            notifyStatus(`Modal ${actionLabel} tidak muncul`, 'error');
        }
    }, 500);
}

function executeFill(modal, data, actionLabel) {
    const clean = (text) => text ? text.replace(/:/g, '').trim().toLowerCase() : "";

    // Beri masa 1 saat untuk Angular Material selesai merender elemen dalam dialog
    setTimeout(() => {
        const mapping = {
            "Ulasan": data.ulasan,
            "Sebab Bekerja Dari Rumah": data.sebab_bdr,
            "Sebab Lewat": data.sebab_lewat,
            "Sebab Tidak Cukup Jam": data.sebab_kurang_jam
        };

        // --- PROSES 1: MENGISI MEDAN INPUT/TEXTAREA ANGULAR ---
        const fields = modal.querySelectorAll('.mat-mdc-form-field, .mat-form-field');

        fields.forEach(field => {
            const label = field.querySelector('label, mat-label');
            if (!label) return;
            const labelText = clean(label.innerText);

            for (let key in mapping) {
                if (labelText.includes(clean(key))) {
                    const input = field.querySelector('textarea, input');

                    if (input && mapping[key]) {
                        console.log(`[SpotMi3] Mengisi Input: ${key} dengan nilai: ${mapping[key]}`);

                        input.focus();

                        // Gunakan Native Setter supaya Angular Reactive Forms mengesan perubahan nilai
                        const nativeSetter = Object.getOwnPropertyDescriptor(
                            input.constructor.prototype, "value"
                        )?.set || Object.getOwnPropertyDescriptor(
                            window.HTMLInputElement.prototype, "value"
                        )?.set;

                        if (nativeSetter) {
                            nativeSetter.call(input, mapping[key]);
                        } else {
                            input.value = mapping[key];
                        }

                        // Tembak event penuh untuk mencetuskan pengesahan Angular
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                        input.dispatchEvent(new Event('change', { bubbles: true }));
                        input.dispatchEvent(new Event('blur', { bubbles: true }));
                    }
                }
            }
        });

        // --- PROSES 2: MENGISI CATATAN TUGASAN (CKEDITOR) ---
        if (data.catatan_tugasan) {
            const editorDiv = modal.querySelector('.ck-editor__editable[contenteditable="true"]');

            if (editorDiv) {
                console.log("[SpotMi3] CKEditor ditemui, menyuntik nota tugas...");
                editorDiv.focus();

                const dataTransfer = new DataTransfer();
                dataTransfer.setData('text/plain', data.catatan_tugasan);

                const pasteEvent = new ClipboardEvent('paste', {
                    clipboardData: dataTransfer,
                    bubbles: true,
                    cancelable: true
                });

                editorDiv.dispatchEvent(pasteEvent);
                editorDiv.dispatchEvent(new Event('input', { bubbles: true }));
                editorDiv.dispatchEvent(new Event('change', { bubbles: true }));
                editorDiv.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
            }
        }

        // --- PROSES 3: MENEKAN BUTANG HANTAR / SIMPAN ---
        setTimeout(() => {
            const allButtons = Array.from(modal.querySelectorAll('button'));
            const btn = allButtons.find(b =>
                b.innerText &&
                ['daftar', 'simpan', 'keluar', 'hantar', 'kemaskini'].some(k => b.innerText.toLowerCase().includes(k)) &&
                !b.innerText.toLowerCase().includes('batal')
            );

            if (btn) {
                console.log("[SpotMi3] Status butang hantar (disabled):", btn.disabled);
                if (!btn.disabled) {
                    console.log("[SpotMi3] Butang hantar/simpan ditekan.");
                    btn.click();
                } else {
                    console.log("[SpotMi3] Butang masih disabled. Membuang sekatan atribut secara paksa...");
                    btn.removeAttribute('disabled');
                    btn.classList.remove('mat-button-disabled', 'mdc-button--disabled');
                    btn.click();
                }
                notifyStatus(`${actionLabel} selesai`, 'success');
            } else {
                console.log("[SpotMi3] Butang hantar/simpan tidak dijumpai.");
                notifyStatus(`Butang hantar ${actionLabel} tiada`, 'error');
            }
        }, 1500);

    }, 1000);
}