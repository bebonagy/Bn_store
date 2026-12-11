// api/send-email.js — Vercel Serverless Function for BN MAX Transactional Emails via Resend
const crypto = require("crypto");

const FIREBASE_PROJECT_ID = "bn-store-4f0c0";
const FIREBASE_WEB_API_KEY = "AIzaSyBkt-5W1vLcGvWgJTv95KbpbrnMf7Rm0JU";
const ADMIN_UID = "CLdxfaDVBGMzQke9sjBXPIctBFQ2";
const STORE_URL = "https://bn-max.com";
const GOOGLE_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

const ALLOWED_ORIGINS = [
  "https://bn-max.com",
  "https://www.bn-max.com"
];

let cachedCerts = null;
let cachedCertsExpiresAt = 0;
const otpRateBuckets = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const decodeBase64Url = (str = "") => {
  const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, "base64");
};

const escapeHtml = (val = "") =>
  String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const sanitizeSingleLine = (val = "", max = 200) =>
  String(val).replace(/[\r\n]+/g, " ").trim().slice(0, max);

const isValidEmail = (email = "") => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim());

const parseRequestBody = async (req) => {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch (_) { return {}; }
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  try { return JSON.parse(raw || "{}"); } catch (_) { return {}; }
};

const isAllowedOrigin = (req) => {
  const origin = req.headers.origin || "";
  const referer = req.headers.referer || "";
  if (!origin && !referer) return false;
  const candidate = origin || (() => {
    try { return new URL(referer).origin; } catch (_) { return ""; }
  })();
  if (ALLOWED_ORIGINS.includes(candidate)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(candidate)) return true;
  return /^https:\/\/(bn-store-eg|bn-max)[a-z0-9-]*\.vercel\.app$/i.test(candidate);
};

const getGoogleFirebaseCerts = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCertsExpiresAt) return cachedCerts;
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) throw new Error(`Certs fetch failed: ${resp.status}`);
  const cc = resp.headers.get("cache-control") || "";
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = await resp.json();
  cachedCertsExpiresAt = now + Math.max(60, ttlSec) * 1000;
  return cachedCerts;
};

const verifyFirebaseJwtLocally = async (idToken) => {
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  let header;
  let payload;
  try {
    header = JSON.parse(decodeBase64Url(parts[0]).toString("utf8"));
    payload = JSON.parse(decodeBase64Url(parts[1]).toString("utf8"));
  } catch (_) {
    return null;
  }
  if (header?.alg !== "RS256" || !header?.kid) return null;

  let certs = await getGoogleFirebaseCerts(false);
  let certPem = certs?.[header.kid];
  if (!certPem) {
    certs = await getGoogleFirebaseCerts(true);
    certPem = certs?.[header.kid];
    if (!certPem) throw new Error("Unknown Firebase cert kid");
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const sigBuf = decodeBase64Url(parts[2]);
  if (!verifier.verify(certPem, sigBuf)) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) return null;
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
  if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 128) return null;
  if (Number(payload.exp || 0) <= nowSec - 60) return null;
  if (Number(payload.iat || 0) > nowSec + 300) return null;

  return {
    uid: payload.sub,
    email: String(payload.email || "").trim().toLowerCase()
  };
};

const verifyFirebaseIdToken = async (idToken) => {
  if (!idToken || typeof idToken !== "string") return null;
  try {
    return await verifyFirebaseJwtLocally(idToken);
  } catch (certErr) {
    console.warn("Firebase cert verify fallback:", certErr?.message || certErr);
  }
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Referer: STORE_URL
        },
        body: JSON.stringify({ idToken })
      }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const user = data?.users?.[0];
    if (!user || !user.localId) return null;
    return {
      uid: user.localId,
      email: String(user.email || "").trim().toLowerCase()
    };
  } catch (_) {
    return null;
  }
};

const checkOtpRateLimit = (req, email) => {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  if (otpRateBuckets.size > 500) {
    for (const [k, list] of otpRateBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < windowMs);
      if (fresh.length) otpRateBuckets.set(k, fresh);
      else otpRateBuckets.delete(k);
    }
    while (otpRateBuckets.size > 500) {
      const firstKey = otpRateBuckets.keys().next().value;
      if (firstKey === undefined) break;
      otpRateBuckets.delete(firstKey);
    }
  }

  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ipKey = `ip:${forwarded || req.socket?.remoteAddress || "unknown"}`;
  const emailKey = `em:${email}`;

  const hit = (key, maxHits) => {
    const prev = (otpRateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (prev.length >= maxHits) return false;
    prev.push(now);
    otpRateBuckets.set(key, prev);
    return true;
  };

  const emailAllowed = hit(emailKey, 5);
  const ipAllowed = hit(ipKey, 12);
  return emailAllowed && ipAllowed;
};

const sendViaResend = async (apiKey, { from, to, subject, html }, attempt = 1) => {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      from,
      to: Array.isArray(to) ? to : [to],
      subject,
      html
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.status === 429 && attempt < 3) {
    await sleep(750 * attempt);
    return sendViaResend(apiKey, { from, to, subject, html }, attempt + 1);
  }
  if (!resp.ok) {
    const err = new Error(data?.message || `Resend API error ${resp.status}`);
    err.status = resp.status;
    err.details = data;
    throw err;
  }
  return data;
};

const renderBrandedEmail = ({
  preheader = "",
  badge = "",
  badgeBg = "#e0f2fe",
  badgeColor = "#0369a1",
  heading = "",
  bodyHtml = "",
  ctaText = "",
  ctaUrl = STORE_URL,
  footerNote = "شكراً لاختيارك BN MAX — متجرك الموثوق للألعاب والاشتراكات الرقمية."
}) => `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#0f172a;direction:rtl;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#07080d 0%,#0f172a 100%);padding:22px 26px;text-align:center;border-bottom:3px solid #00f2fe;">
              <div style="font-size:24px;font-weight:900;letter-spacing:1.5px;color:#ffffff;">
                BN <span style="color:#00f2fe;">MAX</span>
              </div>
              <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Digital Gaming &amp; Subscriptions Store</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 26px;text-align:right;line-height:1.8;font-size:15px;color:#1e293b;">
              ${badge ? `<div style="display:inline-block;background:${badgeBg};color:${badgeColor};padding:5px 14px;border-radius:999px;font-size:12px;font-weight:700;margin-bottom:14px;">${escapeHtml(badge)}</div>` : ""}
              <h1 style="margin:0 0 14px 0;font-size:20px;font-weight:800;color:#0f172a;">${escapeHtml(heading)}</h1>
              ${bodyHtml}
              ${ctaText ? `
              <div style="text-align:center;margin:26px 0 8px;">
                <a href="${escapeHtml(ctaUrl)}" target="_blank" style="display:inline-block;background:#0284c7;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 28px;border-radius:10px;">
                  ${escapeHtml(ctaText)}
                </a>
              </div>` : ""}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;padding:18px 24px;text-align:center;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;line-height:1.6;">
              <div>${escapeHtml(footerNote)}</div>
              <div style="margin-top:6px;">
                <a href="${STORE_URL}" style="color:#0284c7;text-decoration:none;font-weight:700;">bn-max.com</a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

const formatSummaryRow = (label, valueHtml) => `
  <tr>
    <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#64748b;width:36%;font-weight:700;">${escapeHtml(label)}</td>
    <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13.5px;color:#0f172a;font-weight:600;word-break:break-word;">${valueHtml}</td>
  </tr>`;

const formatDeliveredCodeHtml = (deliveredCode = "") => {
  const parts = String(deliveredCode)
    .split(" || ")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return "";
  return parts
    .map(
      (part) =>
        `<div style="background:#ffffff;border:1px solid #86efac;border-radius:8px;padding:10px 12px;margin-top:8px;font-family:Consolas,Monaco,monospace;font-size:14px;font-weight:700;color:#065f46;direction:ltr;text-align:left;word-break:break-all;">${escapeHtml(part)}</div>`
    )
    .join("");
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    const origin = req.headers.origin || "";
    if (isAllowedOrigin(req)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    }
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  if (!isAllowedOrigin(req)) {
    return res.status(403).json({ error: "Forbidden origin" });
  }

  const origin = req.headers.origin || "";
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);

  const apiKey = (process.env.RESEND_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(500).json({ error: "Missing RESEND_API_KEY configuration" });
  }

  const fromAddress = (process.env.RESEND_FROM_EMAIL || "BN MAX <noreply@bn-max.com>").trim();
  const adminAlertEmail = (process.env.ADMIN_ALERT_EMAIL || "").trim();

  try {
    const body = await parseRequestBody(req);
    const type = String(body.type || "").trim();
    const authHeader = req.headers.authorization || "";
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const bearerToken = bearerMatch ? bearerMatch[1].trim() : "";

    // 1) OTP verification email (before user account is created in Firebase Auth)
    if (type === "otp") {
      const email = String(body.email || "").trim().toLowerCase();
      const name = sanitizeSingleLine(body.name || "عميلنا العزيز", 100) || "عميلنا العزيز";
      const otp = String(body.otp || "").trim();

      if (!isValidEmail(email) || !/^\d{6}$/.test(otp)) {
        return res.status(400).json({ error: "Invalid email or OTP format" });
      }
      if (!checkOtpRateLimit(req, email)) {
        return res.status(429).json({ error: "Too many OTP requests, please try again later." });
      }

      const html = renderBrandedEmail({
        preheader: `كود تفعيل حسابك في BN MAX هو ${otp}`,
        badge: "تأكيد البريد الإلكتروني",
        badgeBg: "#e0f2fe",
        badgeColor: "#0369a1",
        heading: `أهلاً بك يا ${name} 👋`,
        bodyHtml: `
          <p style="margin:0 0 14px;">شكراً لتسجيلك في متجر <strong>BN MAX</strong>. استخدم كود التفعيل التالي لإتمام إنشاء حسابك:</p>
          <div style="background:#f0f9ff;border:2px dashed #0284c7;border-radius:12px;padding:18px;text-align:center;margin:18px 0;">
            <div style="font-size:32px;font-weight:900;letter-spacing:10px;color:#0369a1;font-family:Consolas,Monaco,monospace;direction:ltr;">${escapeHtml(otp)}</div>
          </div>
          <p style="margin:0;font-size:13.5px;color:#475569;">⏳ هذا الكود صالح لمدة <strong>10 دقائق</strong> فقط. حفاظاً على أمان حسابك، لا تشارك هذا الكود مع أي شخص.</p>
        `,
        footerNote: "إذا لم تقم بطلب إنشاء حساب في BN MAX يمكنك تجاهل هذه الرسالة بأمان."
      });

      await sendViaResend(apiKey, {
        from: fromAddress,
        to: email,
        subject: `🔐 كود التفعيل الخاص بك (${otp}) — BN MAX`,
        html
      });
      return res.status(200).json({ ok: true });
    }

    // All remaining email types require a valid Firebase Auth ID token
    const verifiedUser = await verifyFirebaseIdToken(bearerToken);
    if (!verifiedUser) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    // 2) Welcome email after OTP account verification
    if (type === "welcome") {
      const targetEmail = verifiedUser.email || String(body.email || "").trim().toLowerCase();
      if (!isValidEmail(targetEmail)) {
        return res.status(400).json({ error: "Invalid email" });
      }
      const name = sanitizeSingleLine(body.name || "عميلنا العزيز", 100) || "عميلنا العزيز";

      const html = renderBrandedEmail({
        preheader: "تم تفعيل حسابك بنجاح في BN MAX!",
        badge: "حسابك جاهز ومفعّل ✅",
        badgeBg: "#dcfce7",
        badgeColor: "#15803d",
        heading: `مرحباً بك في عائلة BN MAX يا ${name} 🎉`,
        bodyHtml: `
          <p style="margin:0 0 14px;">تم إنشاء وتفعيل حسابك بنجاح! يمكنك الآن الاستمتاع بكافة خدمات المتجر:</p>
          <ul style="margin:0 0 14px;padding-right:20px;color:#334155;">
            <li style="margin-bottom:6px;">استلام أكواد الألعاب والاشتراكات الرقمية مباشرة على حسابك وبريدك.</li>
            <li style="margin-bottom:6px;">حفظ منتجاتك المفضلة ومتابعة حالة طلباتك لحظة بلحظة.</li>
            <li>الاستفادة من الباقات الحصرية وكوبونات الخصم.</li>
          </ul>
        `,
        ctaText: "تصفح العروض الآن 🚀",
        ctaUrl: STORE_URL
      });

      await sendViaResend(apiKey, {
        from: fromAddress,
        to: targetEmail,
        subject: "🎉 أهلاً بك في BN MAX — تم تفعيل حسابك بنجاح!",
        html
      });
      return res.status(200).json({ ok: true });
    }

    // 3) Customer order confirmation + 5) Admin new order alert
    if (type === "order_received") {
      const targetEmail = verifiedUser.email;
      if (!isValidEmail(targetEmail)) {
        return res.status(400).json({ error: "Verified user email missing" });
      }

      const orderId = sanitizeSingleLine(body.orderId || "", 60);
      const customerName = sanitizeSingleLine(body.customerName || "عميلنا العزيز", 100);
      const productName = sanitizeSingleLine(body.productName || "منتج رقمي", 480);
      const finalPrice = sanitizeSingleLine(body.finalPrice ?? "", 30);
      const currency = sanitizeSingleLine(body.currency || "EGP", 10);
      const finalPriceEGP = sanitizeSingleLine(body.finalPriceEGP ?? "", 30);
      const paymentMethod = sanitizeSingleLine(body.paymentMethod || "", 120);
      const senderInfo = sanitizeSingleLine(body.senderInfo || "", 150);
      const transactionId = sanitizeSingleLine(body.transactionId || "", 150);
      const customerData = sanitizeSingleLine(body.customerData || "", 300);

      const priceDisplay =
        currency === "EGP" || !finalPriceEGP
          ? `${escapeHtml(finalPrice)} ${escapeHtml(currency)}`
          : `${escapeHtml(finalPrice)} ${escapeHtml(currency)} (≈ ${escapeHtml(finalPriceEGP)} EGP)`;

      const customerHtml = renderBrandedEmail({
        preheader: `تم استلام طلبك #${orderId.slice(0, 8)} وهو قيد المراجعة`,
        badge: "تم استلام الطلب ⏳",
        badgeBg: "#fef3c7",
        badgeColor: "#b45309",
        heading: `شكراً لطلبك يا ${customerName} 🙌`,
        bodyHtml: `
          <p style="margin:0 0 14px;">تم تسجيل طلبك بنجاح في متجر <strong>BN MAX</strong> وجارٍ مراجعة بيانات الدفع لتسليمك في أسرع وقت:</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;border-collapse:collapse;margin:14px 0;">
            ${orderId ? formatSummaryRow("رقم الطلب", `<span style="font-family:monospace;direction:ltr;">#${escapeHtml(orderId.slice(0, 12))}</span>`) : ""}
            ${formatSummaryRow("المنتجات", escapeHtml(productName))}
            ${formatSummaryRow("الإجمالي", `<span style="color:#0284c7;">${priceDisplay}</span>`)}
            ${paymentMethod ? formatSummaryRow("طريقة الدفع", escapeHtml(paymentMethod)) : ""}
            ${transactionId ? formatSummaryRow("رقم العملية", `<span style="font-family:monospace;">${escapeHtml(transactionId)}</span>`) : ""}
            ${customerData ? formatSummaryRow("بيانات الاستلام", escapeHtml(customerData)) : ""}
            ${formatSummaryRow("الحالة الحالية", `<span style="color:#b45309;">قيد المراجعة والتجهيز ⏳</span>`)}
          </table>
          <p style="margin:0;font-size:13.5px;color:#475569;">سيصلك إيميل آخر فور إكمال الطلب وتسليم الكود أو تفعيل الخدمة.</p>
        `,
        ctaText: "متابعة طلباتي في المتجر",
        ctaUrl: STORE_URL
      });

      await sendViaResend(apiKey, {
        from: fromAddress,
        to: targetEmail,
        subject: `🧾 تأكيد استلام طلبك #${orderId ? orderId.slice(0, 8) : ""} — BN MAX`,
        html: customerHtml
      });

      let adminAlertSent = false;
      if (isValidEmail(adminAlertEmail)) {
        await sleep(600);
        const adminHtml = renderBrandedEmail({
          preheader: `طلب جديد بقيمة ${finalPrice} ${currency}`,
          badge: "طلب جديد وصل للمتجر 🔔",
          badgeBg: "#dbeafe",
          badgeColor: "#1d4ed8",
          heading: "تنبيه: طلب شراء جديد بانتظار المراجعة",
          bodyHtml: `
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;border-collapse:collapse;margin:12px 0;">
              ${orderId ? formatSummaryRow("رقم الطلب", `<span style="font-family:monospace;">${escapeHtml(orderId)}</span>`) : ""}
              ${formatSummaryRow("إيميل العميل", escapeHtml(targetEmail))}
              ${formatSummaryRow("المنتجات", escapeHtml(productName))}
              ${formatSummaryRow("الإجمالي", `<strong style="color:#0284c7;">${priceDisplay}</strong>`)}
              ${paymentMethod ? formatSummaryRow("طريقة الدفع", escapeHtml(paymentMethod)) : ""}
              ${senderInfo ? formatSummaryRow("محول من", escapeHtml(senderInfo)) : ""}
              ${transactionId ? formatSummaryRow("رقم العملية", escapeHtml(transactionId)) : ""}
              ${customerData ? formatSummaryRow("بيانات الاستلام", escapeHtml(customerData)) : ""}
            </table>
          `,
          ctaText: "فتح لوحة الإدارة",
          ctaUrl: STORE_URL
        });

        try {
          await sendViaResend(apiKey, {
            from: fromAddress,
            to: adminAlertEmail,
            subject: `🔔 طلب جديد: ${productName.slice(0, 45)} (${finalPrice} ${currency})`,
            html: adminHtml
          });
          adminAlertSent = true;
        } catch (adminErr) {
          console.error("Admin alert email failed:", adminErr?.status, adminErr?.message || adminErr);
        }
      }

      return res.status(200).json({ ok: true, adminAlertSent });
    }

    // 4) Admin marks order as completed (with delivered code) or cancelled
    if (type === "order_status") {
      if (verifiedUser.uid !== ADMIN_UID) {
        return res.status(403).json({ error: "Admin permission required" });
      }

      const customerEmail = String(body.customerEmail || "").trim().toLowerCase();
      if (!isValidEmail(customerEmail)) {
        return res.status(400).json({ error: "Invalid customer email" });
      }

      const status = body.status === "completed" ? "completed" : body.status === "cancelled" ? "cancelled" : "";
      if (!status) {
        return res.status(400).json({ error: "Invalid order status" });
      }

      const orderId = sanitizeSingleLine(body.orderId || "", 60);
      const productName = sanitizeSingleLine(body.productName || "المنتج", 480);
      const finalPrice = sanitizeSingleLine(body.finalPrice ?? "", 30);
      const currency = sanitizeSingleLine(body.currency || "EGP", 10);
      const deliveredCode = String(body.deliveredCode || "").trim().slice(0, 8000);
      const externalLink = String(body.externalLink || "").trim();
      const safeExternalUrl = /^https?:\/\//i.test(externalLink) ? externalLink : STORE_URL;

      if (status === "completed") {
        const codeHtml = formatDeliveredCodeHtml(deliveredCode);
        const html = renderBrandedEmail({
          preheader: `تم إكمال طلبك #${orderId.slice(0, 8)} بنجاح!`,
          badge: "تم تنفيذ الطلب بنجاح 🎉",
          badgeBg: "#dcfce7",
          badgeColor: "#15803d",
          heading: "تم تسليم طلبك بنجاح ✅",
          bodyHtml: `
            <p style="margin:0 0 14px;">تمت مراجعة طلبك وتنفيذه بنجاح من إدارة متجر <strong>BN MAX</strong>:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;border-collapse:collapse;margin:12px 0;">
              ${orderId ? formatSummaryRow("رقم الطلب", `<span style="font-family:monospace;">#${escapeHtml(orderId.slice(0, 12))}</span>`) : ""}
              ${formatSummaryRow("المنتج", escapeHtml(productName))}
              ${finalPrice ? formatSummaryRow("القيمة", `${escapeHtml(finalPrice)} ${escapeHtml(currency)}`) : ""}
            </table>
            ${
              codeHtml
                ? `<div style="background:#f0fdf4;border:1px solid #86efac;border-radius:12px;padding:14px 16px;margin:16px 0;">
                     <div style="font-size:13.5px;font-weight:800;color:#166534;margin-bottom:4px;">🔑 بيانات التسليم / كود التفعيل:</div>
                     ${codeHtml}
                   </div>`
                : `<p style="margin:12px 0 0;font-size:14px;color:#15803d;font-weight:700;">تم تفعيل/شحن طلبك على البيانات المرسلة بنجاح.</p>`
            }
          `,
          ctaText: safeExternalUrl !== STORE_URL ? "فتح رابط التفعيل 🔗" : "عرض الطلب في حسابي",
          ctaUrl: safeExternalUrl
        });

        await sendViaResend(apiKey, {
          from: fromAddress,
          to: customerEmail,
          subject: `✅ تم تسليم طلبك #${orderId ? orderId.slice(0, 8) : ""} بنجاح — BN MAX`,
          html
        });
        return res.status(200).json({ ok: true });
      }

      const cancelHtml = renderBrandedEmail({
        preheader: `تحديث بخصوص طلبك #${orderId.slice(0, 8)}`,
        badge: "تحديث حالة الطلب",
        badgeBg: "#fee2e2",
        badgeColor: "#b91c1c",
        heading: "تم إلغاء الطلب ❌",
        bodyHtml: `
          <p style="margin:0 0 14px;">نأسف لإبلاغك بأنه تم إلغاء الطلب التالي من متجر <strong>BN MAX</strong> (قد يكون بسبب بيانات دفع غير مكتملة أو نفاد الكمية):</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;border-collapse:collapse;margin:12px 0;">
            ${orderId ? formatSummaryRow("رقم الطلب", `<span style="font-family:monospace;">#${escapeHtml(orderId.slice(0, 12))}</span>`) : ""}
            ${formatSummaryRow("المنتج", escapeHtml(productName))}
          </table>
          <p style="margin:0;font-size:13.5px;color:#475569;">إذا كنت قد قمت بالتحويل بالفعل، يرجى التواصل مع الدعم الفني فوراً عبر زر الواتساب في المتجر لمراجعة الإيصال.</p>
        `,
        ctaText: "التواصل مع المتجر",
        ctaUrl: STORE_URL
      });

      await sendViaResend(apiKey, {
        from: fromAddress,
        to: customerEmail,
        subject: `❌ تحديث حول طلبك #${orderId ? orderId.slice(0, 8) : ""} — BN MAX`,
        html: cancelHtml
      });
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: "Unsupported email type" });
  } catch (err) {
    console.error("send-email error:", err?.status || "", err?.message || err);
    return res.status(Number(err?.status) || 500).json({
      error: err?.message || "Failed to send email"
    });
  }
};
