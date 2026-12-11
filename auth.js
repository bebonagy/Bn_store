// auth.js
import { auth, db, appId, ADMIN_UID } from './firebase-config.js';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  sendPasswordResetEmail,
  GoogleAuthProvider,
  signInWithPopup
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { setDoc, doc, getDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

export let currentUserProfile = null;
export const checkIsAdmin = () => Boolean(auth.currentUser && auth.currentUser.uid === ADMIN_UID);

let tempSecurePassword = null;
let otpResendTimer = null;
let isCreatingEmailAccount = false;
let otpFailedAttempts = 0;
const MAX_OTP_ATTEMPTS = 5;

const parseTempReg = () => {
  const raw = sessionStorage.getItem('bn_temp_reg');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    sessionStorage.removeItem('bn_temp_reg');
    return null;
  }
};

const generateSecureOTP = () => {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
};

const generateSessionSalt = () => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
};

const EMAILJS_PUBLIC_KEY = ["T5Irys8", "GSHX5X1", "a63"].join("");
const EMAILJS_SERVICE_ID = "service_01wl99f";
const EMAILJS_TEMPLATE_ID = "template_gx1ra8k";
const EMAILJS_CDN_URL = "https://cdn.jsdelivr.net/npm/@emailjs/browser@4/dist/email.min.js";
let emailJsInitDone = false;
let emailJsLoadPromise = null;

export const ensureEmailJsReady = async () => {
  if (typeof window.emailjs === 'undefined') {
    if (!emailJsLoadPromise) {
      emailJsLoadPromise = new Promise((resolve, reject) => {
        const existing = document.querySelector('script[src*="@emailjs/browser"]');
        if (existing && typeof window.emailjs !== 'undefined') {
          resolve(window.emailjs);
          return;
        }
        const script = document.createElement('script');
        script.src = EMAILJS_CDN_URL;
        script.async = true;
        const timeoutId = setTimeout(() => {
          emailJsLoadPromise = null;
          reject(new Error('EmailJS CDN timeout'));
        }, 10000);
        script.onload = () => {
          clearTimeout(timeoutId);
          if (typeof window.emailjs !== 'undefined') {
            resolve(window.emailjs);
          } else {
            emailJsLoadPromise = null;
            reject(new Error('EmailJS CDN unavailable'));
          }
        };
        script.onerror = () => {
          clearTimeout(timeoutId);
          emailJsLoadPromise = null;
          reject(new Error('EmailJS CDN unavailable'));
        };
        document.head.appendChild(script);
      });
    }
    await emailJsLoadPromise;
  }
  if (typeof window.emailjs === 'undefined') {
    throw new Error('EmailJS CDN unavailable');
  }
  if (!emailJsInitDone) {
    try {
      window.emailjs.init({ publicKey: EMAILJS_PUBLIC_KEY });
    } catch (_) {}
    emailJsInitDone = true;
  }
  return window.emailjs;
};

const fallbackHashHex = (input) => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0')) + ((h2 >>> 0).toString(16).padStart(8, '0'));
};

const hashOTP = async (otp, email, sessionSalt) => {
  const payload = `${otp}:${String(email || '').trim().toLowerCase()}:${sessionSalt}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    try {
      const msgUint8 = new TextEncoder().encode(payload);
      const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (_) {}
  }
  return fallbackHashHex(payload);
};

const clearResendCooldown = () => {
  if (otpResendTimer) {
    clearInterval(otpResendTimer);
    otpResendTimer = null;
  }
  const btn = document.getElementById('resendOtpBtn');
  if (btn) btn.disabled = false;
};

const startResendCooldown = (btn, getLang, seconds = 60) => {
  if (!btn) return;
  if (otpResendTimer) clearInterval(otpResendTimer);
  let remaining = seconds;
  btn.disabled = true;
  const updateLabel = () => {
    const isAr = getLang() === 'ar';
    if (remaining > 0) {
      btn.textContent = isAr ? `إعادة إرسال الكود (${remaining}ث)` : `Resend Code (${remaining}s)`;
    } else {
      btn.textContent = isAr ? 'إعادة إرسال الكود' : 'Resend Code';
    }
  };
  updateLabel();
  otpResendTimer = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(otpResendTimer);
      otpResendTimer = null;
      btn.disabled = false;
    }
    updateLabel();
  }, 1000);
};

export const initAuth = (translations, initialLang, onUserChangeCallback) => {
  const getLang = () => (typeof window.getCurrentLang === 'function' ? window.getCurrentLang() : initialLang);

  const runPendingPostLogin = () => {
    if (typeof window.pendingPostLoginAction === 'function') {
      const action = window.pendingPostLoginAction;
      window.pendingPostLoginAction = null;
      setTimeout(() => action(), 120);
    }
  };

  const ensureUserDoc = async (user, fallbackName = 'مستخدم') => {
    const userDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'users', user.uid);
    const userDocSnap = await getDoc(userDocRef);
    const activeLang = getLang();
    const safeEmail = String(user.email || '').trim().toLowerCase();
    const fallbackSafeName = String(user.displayName || fallbackName || 'مستخدم').slice(0, 120);

    if (userDocSnap.exists()) {
      const data = userDocSnap.data();
      return {
        uid: user.uid,
        email: safeEmail || String(data.email || '').toLowerCase(),
        photoURL: user.photoURL || '',
        wishlist: [],
        ...data,
        name: String(data.name || fallbackSafeName).slice(0, 120)
      };
    }

    const newProfile = {
      uid: user.uid,
      name: fallbackSafeName,
      email: safeEmail,
      wishlist: [],
      language: activeLang,
      createdAt: serverTimestamp()
    };
    await setDoc(userDocRef, newProfile, { merge: true });
    return { ...newProfile, photoURL: user.photoURL || '' };
  };

  onAuthStateChanged(auth, async (user) => {
    if (isCreatingEmailAccount) return;
    if (user) {
      let userData = {
        uid: user.uid,
        email: user.email,
        name: user.displayName || 'مستخدم',
        photoURL: user.photoURL || '',
        wishlist: []
      };
      try {
        userData = await ensureUserDoc(user);
      } catch (err) {
        console.error("Error fetching user profile:", err);
      }
      currentUserProfile = userData;
      if (onUserChangeCallback) onUserChangeCallback(user, currentUserProfile);
    } else {
      currentUserProfile = null;
      if (onUserChangeCallback) onUserChangeCallback(null, null);
    }
  });

  const authModal = document.getElementById('authModal');
  const showAuthView = (viewId, titleText) => {
    ['authViewLogin', 'authViewRegister', 'authViewReset', 'authViewOTP'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = id === viewId ? 'block' : 'none';
    });
    const titleEl = document.getElementById('authModalTitle');
    if (titleEl && titleText) titleEl.textContent = titleText;
  };

  document.getElementById('loginBtnNav')?.addEventListener('click', () => {
    if (currentUserProfile) {
      const accountModal = document.getElementById('userAccountModal');
      if (accountModal) accountModal.style.display = 'flex';
      if (typeof window.renderUserOrders === 'function') window.renderUserOrders();
      if (typeof window.markOrdersAsSeen === 'function') window.markOrdersAsSeen();
      return;
    }

    if (authModal) authModal.style.display = 'flex';
    const lang = getLang();
    const isAr = lang === 'ar';

    const parsedTempReg = parseTempReg();
    if (parsedTempReg && parsedTempReg.expiresAt && Date.now() > parsedTempReg.expiresAt) {
      sessionStorage.removeItem('bn_temp_reg');
    }

    const activeTempReg = parseTempReg();
    if (activeTempReg) {
      showAuthView('authViewOTP', translations[lang].create_account);
      if (!tempSecurePassword) {
        const recoveryGroup = document.getElementById('recoveryPassGroup');
        if (recoveryGroup) recoveryGroup.style.display = 'block';
        const msgDisplay = document.getElementById('otpMessageDisplay');
        if (msgDisplay) {
          msgDisplay.textContent = isAr
            ? 'لأمانك، يرجى تأكيد كلمة المرور لإكمال إنشاء الحساب.'
            : 'For your security, please confirm your password to complete registration.';
          msgDisplay.style.color = 'var(--danger)';
        }
      }
    } else {
      showAuthView('authViewLogin', translations[lang].auth_title);
    }
  });

  // 🔵 تسجيل الدخول السريع عبر Google
  document.getElementById('googleLoginBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('googleLoginBtn');
    const origHTML = btn.innerHTML;
    btn.disabled = true;
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
      if (authModal) authModal.style.display = 'none';
      window.showToast(getLang() === 'ar' ? 'تم تسجيل الدخول بحساب Google بنجاح!' : 'Signed in with Google!', 'success');
      runPendingPostLogin();
    } catch (e) {
      if (e?.code !== 'auth/popup-closed-by-user') {
        window.showToast(getLang() === 'ar' ? 'تعذر تسجيل الدخول عبر Google، حاول بالبريد الإلكتروني.' : 'Google sign-in failed, please try email.', 'error');
      }
    } finally {
      btn.innerHTML = origHTML;
      btn.disabled = false;
    }
  });

  const handleLoginSubmit = async () => {
    const isAr = getLang() === 'ar';
    const email = document.getElementById('loginEmail')?.value.trim();
    const pass = document.getElementById('loginPass')?.value;
    if (!email || !pass) return window.showToast(isAr ? 'أدخل البريد وكلمة المرور!' : 'Enter email and password!', 'error');
    const btn = document.getElementById('doLoginBtn');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = isAr ? 'جاري الدخول...' : 'Signing in...';
    try {
      await signInWithEmailAndPassword(auth, email, pass);
      if (authModal) authModal.style.display = 'none';
      window.showToast(isAr ? 'تم تسجيل الدخول بنجاح!' : 'Logged in successfully!', 'success');
      runPendingPostLogin();
    } catch (e) {
      console.error('Login error:', e?.code, e?.message);
      const code = e?.code || '';
      let msg = isAr ? 'البيانات غير صحيحة!' : 'Invalid credentials!';
      if (code === 'auth/unauthorized-domain') {
        msg = isAr ? 'هذا الدومين غير مصرح به في إعدادات Firebase Auth!' : 'Domain not authorized in Firebase Auth settings!';
      } else if (code === 'auth/too-many-requests') {
        msg = isAr ? 'تم حظر المحاولات مؤقتاً لكثرة الأخطاء، حاول لاحقاً.' : 'Too many failed attempts, please try again later.';
      } else if (code === 'auth/network-request-failed') {
        msg = isAr ? 'تعذر الاتصال بسيرفر المصادقة، تحقق من الإنترنت أو الإضافات.' : 'Network error connecting to auth server.';
      } else if (code && code !== 'auth/invalid-credential' && code !== 'auth/wrong-password' && code !== 'auth/user-not-found' && code !== 'auth/invalid-email') {
        msg = isAr ? `تعذر الدخول (${code})` : `Sign-in failed (${code})`;
      }
      window.showToast(msg, 'error');
    } finally {
      btn.textContent = origText;
      btn.disabled = false;
    }
  };

  document.getElementById('doLoginBtn')?.addEventListener('click', handleLoginSubmit);
  document.getElementById('loginPass')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleLoginSubmit(); }
  });

  document.getElementById('resetPassBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    const isAr = getLang() === 'ar';
    showAuthView('authViewReset', isAr ? 'استعادة كلمة المرور | BN MAX' : 'Reset Password | BN MAX');
  });

  document.getElementById('backToLoginFromReset')?.addEventListener('click', (e) => {
    e.preventDefault();
    showAuthView('authViewLogin', translations[getLang()].auth_title);
  });

  const handleResetSubmit = async () => {
    const isAr = getLang() === 'ar';
    const email = document.getElementById('resetEmailInput')?.value.trim();
    if (!email) return window.showToast(isAr ? 'أدخل البريد الإلكتروني أولاً!' : 'Enter your email first!', 'error');
    const btn = document.getElementById('doSendResetBtn');
    const origText = btn.textContent;
    btn.disabled = true;
    try {
      await sendPasswordResetEmail(auth, email);
      window.showToast(isAr ? '✉️ تم إرسال رابط استعادة كلمة المرور بنجاح!' : '✉️ Password reset link sent!', 'success');
      showAuthView('authViewLogin', translations[getLang()].auth_title);
    } catch (err) {
      window.showToast(isAr ? 'حدث خطأ، تأكد من صحة البريد.' : 'Error sending reset email.', 'error');
    } finally {
      btn.textContent = origText;
      btn.disabled = false;
    }
  };

  document.getElementById('doSendResetBtn')?.addEventListener('click', handleResetSubmit);
  document.getElementById('resetEmailInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleResetSubmit(); }
  });

  document.getElementById('showRegisterBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    showAuthView('authViewRegister', translations[getLang()].create_account);
  });

  document.getElementById('showLoginBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    showAuthView('authViewLogin', translations[getLang()].btn_login);
  });

  const resetOtpUiState = (lang = getLang()) => {
    const otpInput = document.getElementById('regOTP');
    if (otpInput) otpInput.value = '';
    const recoveryGroup = document.getElementById('recoveryPassGroup');
    if (recoveryGroup) recoveryGroup.style.display = 'none';
    const recoveryPass = document.getElementById('regPassRecovery');
    if (recoveryPass) recoveryPass.value = '';
    const msgDisplay = document.getElementById('otpMessageDisplay');
    if (msgDisplay) {
      msgDisplay.textContent = translations[lang]?.otp_sent_msg || 'تم إرسال كود التفعيل (OTP) إلى بريدك الإلكتروني بنجاح.';
      msgDisplay.style.color = 'var(--success)';
    }
  };

  document.getElementById('backToRegFromOTP')?.addEventListener('click', () => {
    clearResendCooldown();
    sessionStorage.removeItem('bn_temp_reg');
    tempSecurePassword = null;
    otpFailedAttempts = 0;
    const lang = getLang();
    showAuthView('authViewRegister', translations[lang].create_account);
    resetOtpUiState(lang);
  });

  const sendOtpForRegistration = async (name, email, btn) => {
    const isAr = getLang() === 'ar';
    const origText = btn ? btn.textContent : '';
    const resendBtn = document.getElementById('resendOtpBtn');
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const safeName = String(name || '').trim().slice(0, 120);
    if (btn) { btn.textContent = isAr ? 'جاري الإرسال ⏳...' : 'Sending ⏳...'; btn.disabled = true; }
    if (resendBtn) resendBtn.disabled = true;
    try {
      const otpCode = generateSecureOTP();
      const sessionSalt = generateSessionSalt();
      const otpHash = await hashOTP(otpCode, normalizedEmail, sessionSalt);
      const expiresAt = Date.now() + 10 * 60 * 1000;

      const mailer = await ensureEmailJsReady();
      const customMessage = `كود التفعيل الخاص بك هو:<div class="otp-box">${otpCode}</div>صالح لمدة 10 دقائق. لا تشارك هذا الكود مع أحد.`;
      await mailer.send(
        EMAILJS_SERVICE_ID,
        EMAILJS_TEMPLATE_ID,
        {
          to_name: safeName,
          to_email: normalizedEmail,
          custom_message: customMessage
        },
        { publicKey: EMAILJS_PUBLIC_KEY }
      );

      otpFailedAttempts = 0;
      sessionStorage.setItem('bn_temp_reg', JSON.stringify({
        name: safeName,
        email: normalizedEmail,
        otpHash,
        sessionSalt,
        expiresAt
      }));
      resetOtpUiState(getLang());
      showAuthView('authViewOTP', translations[getLang()].create_account);
      startResendCooldown(resendBtn, getLang, 60);
      window.showToast(isAr ? '✉️ تم إرسال كود التفعيل إلى بريدك!' : '✉️ Verification code sent!', 'success');
    } catch (e) {
      console.error('EmailJS OTP send error:', e?.status, e?.text, e);
      if (resendBtn) resendBtn.disabled = false;
      const status = Number(e?.status || 0);
      let errMsg = isAr
        ? 'حدث خطأ أثناء إرسال الكود، حاول مرة أخرى.'
        : 'Failed to send code, try again.';
      if (e?.message === 'EmailJS CDN unavailable' || e?.message === 'EmailJS CDN timeout') {
        errMsg = isAr
          ? 'تعذر تحميل خدمة البريد، تأكد من الاتصال أو عطّل مانع الإعلانات وحاول مجدداً.'
          : 'Unable to load email service. Check your connection or disable ad blockers.';
      } else if (status === 412) {
        errMsg = isAr
          ? 'فشل إرسال الكود (412): يرجى إعادة ربط خدمة البريد في لوحة EmailJS.'
          : 'Send failed (412): Please reconnect Gmail/Email service in EmailJS.';
      } else if (status === 426 || status === 429) {
        errMsg = isAr
          ? 'تم تجاوز حد الإرسال المؤقت لخدمة البريد، حاول مرة أخرى لاحقاً.'
          : 'Email sending quota or rate limit exceeded. Try again later.';
      } else if (status > 0) {
        errMsg = isAr
          ? `فشل إرسال الكود (كود ${status})، يرجى مراجعة إعدادات البريد.`
          : `Failed to send code (status ${status}).`;
      }
      window.showToast(errMsg, 'error');
    } finally {
      if (btn) { btn.textContent = origText; btn.disabled = false; }
    }
  };

  const handleRegisterSubmit = async () => {
    const isAr = getLang() === 'ar';
    const rawName = document.getElementById('regName')?.value.trim() || '';
    const name = window.sanitizeText ? window.sanitizeText(rawName, 100) : rawName.slice(0, 100);
    const email = (document.getElementById('regEmail')?.value.trim() || '').toLowerCase();
    const pass = document.getElementById('regPass')?.value || '';
    const passConfirm = document.getElementById('regPassConfirm')?.value || '';

    if (!name || !email || !pass) return window.showToast(isAr ? 'أكمل جميع البيانات!' : 'Please fill all fields!', 'error');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return window.showToast(isAr ? 'أدخل بريداً إلكترونياً صحيحاً!' : 'Enter a valid email address!', 'error');
    if (pass.length < 6) return window.showToast(isAr ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل!' : 'Password must be at least 6 characters!', 'error');
    if (pass !== passConfirm) return window.showToast(isAr ? 'كلمة المرور غير متطابقة!' : 'Passwords do not match!', 'error');

    tempSecurePassword = pass;
    await sendOtpForRegistration(name, email, document.getElementById('doRegisterBtn'));
  };

  document.getElementById('doRegisterBtn')?.addEventListener('click', handleRegisterSubmit);
  document.getElementById('regPassConfirm')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleRegisterSubmit(); }
  });

  document.getElementById('resendOtpBtn')?.addEventListener('click', async () => {
    const isAr = getLang() === 'ar';
    const parsed = parseTempReg();
    if (!parsed) return window.showToast(isAr ? 'انتهت الجلسة، يرجى التسجيل مجدداً.' : 'Session expired, please register again.', 'error');
    await sendOtpForRegistration(parsed.name, parsed.email, null);
  });

  const handleVerifyOtp = async () => {
    const isAr = getLang() === 'ar';
    const inputOTP = document.getElementById('regOTP')?.value.trim() || '';
    if (!inputOTP) return window.showToast(isAr ? 'أدخل كود التفعيل!' : 'Enter the verification code!', 'error');

    const tempRegistrationData = parseTempReg();
    if (!tempRegistrationData) return window.showToast(isAr ? 'انتهت الجلسة، يرجى التسجيل مجدداً.' : 'Session expired, please register again.', 'error');

    if (tempRegistrationData.expiresAt && Date.now() > tempRegistrationData.expiresAt) {
      return window.showToast(isAr ? 'انتهت صلاحية الكود، اضغط إعادة إرسال الكود.' : 'Code expired, please resend.', 'error');
    }

    if (!tempSecurePassword) {
      const recoveryInput = document.getElementById('regPassRecovery');
      if (recoveryInput && recoveryInput.value) {
        tempSecurePassword = recoveryInput.value;
      } else {
        document.getElementById('recoveryPassGroup').style.display = 'block';
        const msgDisplay = document.getElementById('otpMessageDisplay');
        if (msgDisplay) {
          msgDisplay.textContent = isAr
            ? 'لأمانك، يرجى تأكيد كلمة المرور لإكمال إنشاء الحساب.'
            : 'For your security, please confirm your password to complete registration.';
          msgDisplay.style.color = 'var(--danger)';
        }
        return window.showToast(isAr ? 'يرجى إدخال كلمة المرور للتأكيد.' : 'Please enter your password to confirm.', 'error');
      }
    }

    const inputHash = await hashOTP(inputOTP, tempRegistrationData.email, tempRegistrationData.sessionSalt || '');
    if (inputHash !== tempRegistrationData.otpHash) {
      otpFailedAttempts += 1;
      if (document.getElementById('recoveryPassGroup').style.display === 'block') {
        tempSecurePassword = null;
        document.getElementById('regPassRecovery').value = '';
      }
      if (otpFailedAttempts >= MAX_OTP_ATTEMPTS) {
        sessionStorage.removeItem('bn_temp_reg');
        tempSecurePassword = null;
        otpFailedAttempts = 0;
        clearResendCooldown();
        const lang = getLang();
        resetOtpUiState(lang);
        showAuthView('authViewRegister', translations[lang].create_account);
        return window.showToast(isAr ? 'تم تجاوز الحد الأقصى للمحاولات الخاطئة، يرجى إعادة التسجيل.' : 'Too many invalid attempts. Please register again.', 'error');
      }
      return window.showToast(isAr ? `❌ الكود غير صحيح! (متبقي ${MAX_OTP_ATTEMPTS - otpFailedAttempts} محاولات)` : `❌ Invalid code! (${MAX_OTP_ATTEMPTS - otpFailedAttempts} attempts left)`, 'error');
    }

    const btn = document.getElementById('doVerifyOTPBtn');
    const origText = btn.textContent;
    btn.textContent = isAr ? 'جاري الإنشاء ⏳...' : 'Creating account ⏳...';
    btn.disabled = true;

    const regEmail = String(tempRegistrationData.email || '').trim().toLowerCase();
    const regName = String(tempRegistrationData.name || 'مستخدم').trim().slice(0, 120);

    isCreatingEmailAccount = true;
    try {
      let userObj = null;
      if (auth.currentUser && String(auth.currentUser.email || '').toLowerCase() === regEmail) {
        userObj = auth.currentUser;
      } else {
        const cred = await createUserWithEmailAndPassword(auth, regEmail, tempSecurePassword);
        userObj = cred.user;
      }
      try {
        await updateProfile(userObj, { displayName: regName });
      } catch (_) {}

      const newUserDoc = {
        uid: userObj.uid,
        name: regName,
        email: regEmail,
        wishlist: [],
        language: getLang(),
        createdAt: serverTimestamp()
      };
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'users', userObj.uid), newUserDoc, { merge: true });

      currentUserProfile = {
        uid: userObj.uid,
        name: regName,
        email: regEmail,
        photoURL: userObj.photoURL || '',
        wishlist: [],
        language: getLang()
      };
      isCreatingEmailAccount = false;
      if (onUserChangeCallback) onUserChangeCallback(userObj, currentUserProfile);

      if (authModal) authModal.style.display = 'none';
      window.showToast(isAr ? '🎉 تم إنشاء الحساب وتفعيله بنجاح!' : '🎉 Account created and verified!', 'success');

      ensureEmailJsReady()
        .then((mailer) => {
          const welcomeMessage = `حسابك دلوقتي جاهز ومفعل بنجاح.<br>تقدر تتصفح أحدث العروض، وتضيف منتجاتك المفضلة، وتتابع طلباتك بكل سهولة وأمان.<br><br><div class="btn-container"><a href="https://bn-max.com" class="btn">تصفح العروض الآن 🚀</a></div>`;
          return mailer.send(
            EMAILJS_SERVICE_ID,
            EMAILJS_TEMPLATE_ID,
            {
              to_name: regName,
              to_email: regEmail,
              custom_message: welcomeMessage
            },
            { publicKey: EMAILJS_PUBLIC_KEY }
          );
        })
        .catch(() => {});

      clearResendCooldown();
      sessionStorage.removeItem('bn_temp_reg');
      tempSecurePassword = null;
      otpFailedAttempts = 0;
      resetOtpUiState(getLang());
      runPendingPostLogin();
    } catch (e) {
      isCreatingEmailAccount = false;
      console.error('Register verification error:', e?.code, e);
      let errMsg = isAr
        ? 'خطأ! ربما البريد مستخدم مسبقاً أو كلمة المرور غير صحيحة.'
        : 'Error! Email may already exist or password is invalid.';
      if (e?.code === 'auth/email-already-in-use') {
        errMsg = isAr ? 'هذا البريد مسجل مسبقاً، يمكنك تسجيل الدخول مباشرة.' : 'This email is already registered. Please sign in.';
      } else if (e?.code === 'auth/weak-password') {
        errMsg = isAr ? 'كلمة المرور ضعيفة جداً (6 أحرف على الأقل).' : 'Password is too weak (at least 6 characters).';
      } else if (e?.code === 'auth/network-request-failed') {
        errMsg = isAr ? 'مشكلة في الاتصال بالشبكة، حاول مرة أخرى.' : 'Network error, please try again.';
      }
      window.showToast(errMsg, 'error');
      if (document.getElementById('recoveryPassGroup').style.display === 'block') {
        tempSecurePassword = null;
      }
    } finally {
      btn.textContent = origText;
      btn.disabled = false;
    }
  };

  document.getElementById('doVerifyOTPBtn')?.addEventListener('click', handleVerifyOtp);
  document.getElementById('regOTP')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleVerifyOtp(); }
  });

  document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    try {
      await signOut(auth);
      const accountModal = document.getElementById('userAccountModal');
      if (accountModal) accountModal.style.display = 'none';
      window.showToast(getLang() === 'ar' ? 'تم تسجيل الخروج!' : 'Logged out!', 'success');
    } catch (e) {}
  });
};
