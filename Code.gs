/**
 * SpotMi3 License Server + ToyyPay
 * Versi dikemas kini: konfigurasi, ujian selamat dan pengesahan pembayaran.
 * Kekalkan 6 kolum asal Senarai_Pelanggan.
 *
 * Script Properties (Project Settings > Script Properties):
 * TOYYIBPAY_SECRET_KEY
 * TOYYIBPAY_CATEGORY_CODE
 */

const SHEET_NAME = "Senarai_Pelanggan";
const PAYMENT_SHEET_NAME = "SpotMi3_Pembayaran";
const TOYYIBPAY_API = "https://toyyibpay.com/index.php/api/";

const PRICE_SEN = 1000; // RM10
const TRIAL_DAYS = 4;
const PRO_DAYS = 30;
const WARNING_DAYS = 5;
const BILL_DAYS = 3;
const DAY_MS = 86400000;

/**
 * Endpoint semakan lesen.
 * Pengguna baharu diberi percubaan 4 hari.
 */
function doGet(e) {
  try {
    const p = e && e.parameter ? e.parameter : {};

    if (p.billcode && p.order_id && p.status_id) {
      return returnPage_(p.status_id);
    }

    const email = String(p.email || "").trim().toLowerCase();
    const name = String(p.name || "Pengguna").trim();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json_({ status: "ERROR", message: "Alamat e-mel tidak sah." });
    }

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);

    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sh = customerSheet_(ss);
      const pay = paymentSheet_(ss);
      let row = customerRow_(sh, email);
      const now = new Date();

      if (row < 0) {
        const expiry = new Date(now.getTime() + TRIAL_DAYS * DAY_MS);
        sh.appendRow([now, name, email, "", "trial", expiry]);

        return json__({
          status: "ACTIVE",
          type: "TRIAL",
          name: name,
          expiryDate: expiry.toISOString(),
          daysLeft: TRIAL_DAYS,
          paymentLink: ""
        });
      }

      const c = sh.getRange(row, 1, 1, 6).getValues()[0];
      const savedName = String(c[1] || "");
      const status = String(c[4] || "").toLowerCase().trim();
      const expiry = c[5] ? new Date(c[5]) : new Date(0);

      if (name && name !== "Pengguna" && name !== savedName) {
        sh.getRange(row, 2).setValue(name);
      }

      const validDate = !isNaN(expiry.getTime());
      const expired = !validDate || expiry <= now || status === "block";
      const daysLeft = validDate ? Math.ceil((expiry - now) / DAY_MS) : -1;

      let paymentLink = "";
      if (expired || daysLeft <= WARNING_DAYS) {
        try {
          paymentLink = paymentLink_(pay, email, name === "Pengguna" ? savedName : name, now);
        } catch (paymentError) {
          console.error("Payment link generation failed:", paymentError);
        }
      }

      if (expired) {
        if (status !== "block") sh.getRange(row, 5).setValue("block");
        return json_({
          status: "EXPIRED",
          name: savedName,
          expiryDate: validDate ? expiry.toISOString() : "",
          daysLeft: 0,
          paymentLink: paymentLink
        });
      }

      return json_({
        status: "ACTIVE",
        type: status === "pro" ? "PRO" : "TRIAL",
        name: savedName,
        expiryDate: expiry.toISOString(),
        daysLeft: daysLeft,
        paymentLink: paymentLink
      });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    console.error("doGet error:", err);
    return json_({ status: "ERROR", message: "Ralat server. Sila cuba semula." });
  }
}

/**
 * Callback ToyyPay. Status lesen hanya dinaik taraf selepas hash dan transaksi
 * disahkan semula melalui API ToyyPay.
 */
function doPost(e) {
  const p = e && e.parameter ? e.parameter : {};
  const status = String(p.status || "");
  const order = String(p.order_id || "");
  const refno = String(p.refno || "");
  const bill = String(p.billcode || "");
  const received = String(p.hash || "").toLowerCase();

  if (status !== "1") return text_("IGNORED");
  if (!order || !refno || !bill || !received) return text_("ERROR: incomplete callback");

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const cfg = config_();
    const expected = md5_(cfg.key + status + order + refno + "ok");

    if (!constantEqual_(received, expected)) return text_("ERROR: invalid hash");

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = customerSheet_(ss);
    const pay = paymentSheet_(ss);
    const pr = paymentRow_(pay, order);
    if (pr < 0) return text_("ERROR: unknown order");

    const r = pay.getRange(pr, 1, 1, 8).getValues()[0];
    const email = String(r[1] || "").toLowerCase().trim();

    if (String(r[2]) !== bill) return text_("ERROR: bill mismatch");
    if (String(r[5]).toUpperCase() === "PAID") return text_("OK: already processed");
    if (String(r[5]).toUpperCase() !== "PENDING") return text_("ERROR: payment not pending");

    const verified = verifyPayment_(bill, order, email, cfg);
    if (!verified.ok) {
      console.warn("Payment verification failed:", verified.reason);
      return text_("ERROR: transaction verification failed");
    }

    const cr = customerRow_(sh, email);
    if (cr < 0) return text_("ERROR: customer not found");

    const current = sh.getRange(cr, 6).getValue();
    const oldExpiry = current ? new Date(current) : new Date(0);
    const now = new Date();
    const base = !isNaN(oldExpiry.getTime()) && oldExpiry > now ? oldExpiry : now;
    const newExpiry = new Date(base.getTime());
    newExpiry.setDate(newExpiry.getDate() + PRO_DAYS);

    // Kolum D-F sahaja dikemas kini; enam kolum asal dikekalkan.
    sh.getRange(cr, 4, 1, 3).setValues([[bill, "pro", newExpiry]]);
    pay.getRange(pr, 5, 1, 4).setValues([[refno, "PAID", verified.amount, now]]);

    try {
      receipt_(
        email,
        String(sh.getRange(cr, 2).getValue() || "Pelanggan"),
        bill,
        newExpiry
      );
    } catch (mailErr) {
      console.error("Receipt email failed:", mailErr);
    }

    return text_("OK");
  } catch (err) {
    console.error("doPost error:", err);
    return text_("ERROR: processing failed");
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/** Pastikan helaian pelanggan wujud dengan enam kolum asal. */
function customerSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(["Tarikh Daftar", "Nama", "E-mel", "BillCode", "Status", "Tarikh Luput"]);
  }
  return sh;
}

/** Helaian transaksi pembayaran. */
function paymentSheet_(ss) {
  let sh = ss.getSheetByName(PAYMENT_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(PAYMENT_SHEET_NAME);
    sh.appendRow(["Order ID", "E-mel", "BillCode", "Tarikh Cipta", "RefNo", "Status", "Amaun RM", "Tarikh Disahkan"]);
  }
  return sh;
}

function customerRow_(sh, email) {
  const n = sh.getLastRow();
  if (n < 2) return -1;
  const values = sh.getRange(2, 3, n - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0] || "").trim().toLowerCase() === email) return i + 2;
  }
  return -1;
}

function paymentRow_(sh, order) {
  const n = sh.getLastRow();
  if (n < 2) return -1;
  const values = sh.getRange(2, 1, n - 1, 1).getValues();
  for (let i = values.length - 1; i >= 0; i--) {
    if (String(values[i][0] || "") === order) return i + 2;
  }
  return -1;
}

/** Guna semula bil pending yang masih sah; jika tiada, cipta bil baharu. */
function paymentLink_(pay, email, name, now) {
  const n = pay.getLastRow();
  if (n >= 2) {
    const values = pay.getRange(2, 1, n - 1, 8).getValues();
    for (let i = values.length - 1; i >= 0; i--) {
      const r = values[i];
      const created = r[3] ? new Date(r[3]) : new Date(0);
      const age = (now - created) / DAY_MS;
      if (
        String(r[1] || "").toLowerCase().trim() === email &&
        String(r[5]).toUpperCase() === "PENDING" &&
        r[2] && age >= 0 && age < BILL_DAYS
      ) {
        return "https://toyyibpay.com/" + r[2];
      }
    }
  }

  const bill = createBill_(email, name);
  if (!bill) return "";

  pay.appendRow([bill.order, email, bill.code, now, "", "PENDING", "", ""]);
  return "https://toyyibpay.com/" + bill.code;
}

/** Cipta bil RM10 di ToyyPay. */
function createBill_(email, name) {
  const cfg = config_();
  const webUrl = ScriptApp.getService().getUrl();
  if (!webUrl) throw new Error("Web App URL tidak tersedia. Deploy sebagai Web App dahulu.");

  const order = "SM3-" + Utilities.getUuid().replace(/-/g, "");
  const payload = {
    userSecretKey: cfg.key,
    categoryCode: cfg.category,
    billName: "SpotMi3 PRO License",
    billDescription: "SpotMi3_PRO_License",
    billPriceSetting: 1,
    billPayorInfo: 1,
    billAmount: PRICE_SEN,
    billReturnUrl: webUrl,
    billCallbackUrl: webUrl,
    billExternalReferenceNo: order,
    billTo: String(name || "Pelanggan SpotMi3").substring(0, 50),
    billEmail: email,
    billPhone: "0123456789",
    billSplitPayment: 0,
    billPaymentChannel: "0",
    billContentEmail: "Terima kasih kerana melanggan SpotMi3 PRO.",
    billExpiryDays: BILL_DAYS
  };

  const res = UrlFetchApp.fetch(TOYYIBPAY_API + "createBill", {
    method: "post",
    payload: payload,
    muteHttpExceptions: true
  });

  const body = res.getContentText();
  let data;
  try {
    data = JSON.parse(body);
  } catch (err) {
    console.error("ToyyPay createBill returned non-JSON:", body.substring(0, 500));
    throw new Error("Respons ToyyPay bukan JSON. HTTP " + res.getResponseCode());
  }

  const code = Array.isArray(data) && data[0] ? String(data[0].BillCode || "") : "";
  if (!code) {
    console.error("ToyyPay createBill rejected:", body.substring(0, 500));
    throw new Error("ToyyPay tidak memulangkan BillCode. HTTP " + res.getResponseCode());
  }
  return { order: order, code: code };
}

/** Sahkan transaksi terus dengan API ToyyPay. */
function verifyPayment_(bill, order, email, cfg) {
  const res = UrlFetchApp.fetch(TOYYIBPAY_API + "getBillTransactions", {
    method: "post",
    payload: {
      userSecretKey: cfg.key,
      billCode: bill,
      billpaymentStatus: "1"
    },
    muteHttpExceptions: true
  });

  let list;
  try {
    list = JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, reason: "Invalid API response" };
  }
  if (!Array.isArray(list)) return { ok: false, reason: "No transaction list" };

  for (const t of list) {
    const amount = Math.round(Number(t.billpaymentAmount) * 100);
    if (
      String(t.billpaymentStatus) === "1" &&
      String(t.billExternalReferenceNo) === order &&
      String(t.billEmail || "").trim().toLowerCase() === email &&
      amount === PRICE_SEN
    ) {
      return { ok: true, amount: Number(t.billpaymentAmount) };
    }
  }
  return { ok: false, reason: "Order/email/status/amount mismatch" };
}

/** Baca Script Properties; jangan sekali-kali log nilai rahsia. */
function config_() {
  const p = PropertiesService.getScriptProperties();
  const key = String(p.getProperty("TOYYIBPAY_SECRET_KEY") || "").trim();
  const category = String(p.getProperty("TOYYIBPAY_CATEGORY_CODE") || "").trim();

  if (!key || !category) {
    throw new Error("Script Properties TOYYIBPAY_SECRET_KEY / TOYYIBPAY_CATEGORY_CODE belum ditetapkan.");
  }
  return { key: key, category: category };
}

/** Ujian konfigurasi tanpa mencipta bil atau membuat caj. */
function testCreateBill() {
  const cfg = config_();
  Logger.log("UJIAN KONFIGURASI SPOTMI3");
  Logger.log("Secret Key tersedia: " + Boolean(cfg.key));
  Logger.log("Category Code tersedia: " + Boolean(cfg.category));
  Logger.log("Panjang Secret Key: " + cfg.key.length);
  Logger.log("Panjang Category Code: " + cfg.category.length);
  Logger.log("KONFIGURASI BERJAYA — tiada bil dicipta.");
}

/** Semakan konfigurasi selamat. */
function checkToyyibPayConfig() {
  const p = PropertiesService.getScriptProperties();
  const key = String(p.getProperty("TOYYIBPAY_SECRET_KEY") || "").trim();
  const category = String(p.getProperty("TOYYIBPAY_CATEGORY_CODE") || "").trim();

  Logger.log("SECRET KEY: " + (key ? "ADA" : "TIADA"));
  Logger.log("CATEGORY CODE: " + (category ? "ADA" : "TIADA"));
  Logger.log("PANJANG SECRET KEY: " + key.length);
  Logger.log("PANJANG CATEGORY CODE: " + category.length);
  Logger.log(key && category ? "STATUS: LENGKAP" : "STATUS: BELUM LENGKAP");
}

/** Hash MD5 untuk semakan callback. */
function md5_(s) {
  return Utilities.computeDigest(
    Utilities.DigestAlgorithm.MD5,
    s,
    Utilities.Charset.UTF_8
  ).map(function(b) {
    return (b < 0 ? b + 256 : b).toString(16).padStart(2, "0");
  }).join("");
}

function constantEqual_(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

/** Hantar resit selepas pembayaran disahkan. */
function receipt_(email, name, bill, expiry) {
  const date = Utilities.formatDate(expiry, Session.getScriptTimeZone(), "dd MMMM yyyy");
  GmailApp.sendEmail(
    email,
    "[SpotMi3] Pengesahan Pembayaran & Pembaharuan Lesen",
    "Hai " + name + ",\n\n" +
    "Pembayaran SpotMi3 PRO telah disahkan.\n\n" +
    "Kod Bil: " + bill + "\n" +
    "Status Lesen: PRO\n" +
    "Tarikh Luput Baharu: " + date +
    "\n\nSalam mesra,\nPasukan SpotMi3"
  );
}

/** Halaman selepas pengguna kembali daripada ToyyPay. */
function returnPage_(statusId) {
  let msg = "Pembayaran sedang diproses. Status lesen dikemas kini selepas pengesahan server.";
  if (String(statusId) === "1") {
    msg = "Pembayaran diterima untuk pengesahan akhir. Status lesen akan dikemas kini selepas callback disahkan.";
  }
  if (String(statusId) === "3") msg = "Pembayaran tidak berjaya. Sila cuba semula.";

  return HtmlService.createHtmlOutput(
    "<html><meta name='viewport' content='width=device-width,initial-scale=1'>" +
    "<body style='font-family:Arial;max-width:560px;margin:48px auto;padding:20px'>" +
    "<h2>SpotMi3</h2><p>" + msg + "</p></body></html>"
  );
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}

function text_(s) {
  return ContentService.createTextOutput(s);
}
