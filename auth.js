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

const hashOTP = async (otp, email, sessionSalt) => {
  const msgUint8 = new TextEncoder().encode(`${otp}:${email.toLowerCase()}:${sessionSalt}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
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

    if (userDocSnap.exists()) {
      const data = userDocSnap.data();
      return {
        uid: user.uid,
        email: user.email,
        photoURL: user.photoURL || '',
        wishlist: [],
        ...data,
        name: data.name || user.displayName || fallbackName
      };
    }

    const newProfile = {
      uid: user.uid,
      name: user.displayName || fallbackName,
      email: user.email || '',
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

    if (parseTempReg()) {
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

  document.getElementById('backToRegFromOTP')?.addEventListener('click', () => {
    clearResendCooldown();
    sessionStorage.removeItem('bn_temp_reg');
    tempSecurePassword = null;
    const lang = getLang();
    showAuthView('authViewRegister', translations[lang].create_account);
    const recoveryGroup = document.getElementById('recoveryPassGroup');
    if (recoveryGroup) recoveryGroup.style.display = 'none';
    const recoveryPass = document.getElementById('regPassRecovery');
    if (recoveryPass) recoveryPass.value = '';
    const msgDisplay = document.getElementById('otpMessageDisplay');
    if (msgDisplay) {
      msgDisplay.textContent = translations[lang].otp_sent_msg || 'تم إرسال كود التفعيل (OTP) إلى بريدك الإلكتروني بنجاح.';
      msgDisplay.style.color = 'var(--success)';
    }
  });

  const sendOtpForRegistration = async (name, email, btn) => {
    const isAr = getLang() === 'ar';
    const origText = btn ? btn.textContent : '';
    const resendBtn = document.getElementById('resendOtpBtn');
    if (btn) { btn.textContent = isAr ? 'جاري الإرسال ⏳...' : 'Sending ⏳...'; btn.disabled = true; }
    if (resendBtn) resendBtn.disabled = true;
    try {
      const otpCode = generateSecureOTP();
      const sessionSalt = generateSessionSalt();
      const otpHash = await hashOTP(otpCode, email, sessionSalt);
      const expiresAt = Date.now() + 10 * 60 * 1000;
      otpFailedAttempts = 0;

      sessionStorage.setItem('bn_temp_reg', JSON.stringify({ name, email, otpHash, sessionSalt, expiresAt }));

      if (typeof emailjs === 'undefined') {
        throw new Error('EmailJS unavailable');
      }
      const customMessage = `كود التفعيل الخاص بك هو:<div class="otp-box">${otpCode}</div>صالح لمدة 10 دقائق. لا تشارك هذا الكود مع أحد.`;
      await emailjs.send("service_01wl99f", "template_gx1ra8k", {
        to_name: name,
        to_email: email,
        custom_message: customMessage
      });
      showAuthView('authViewOTP', translations[getLang()].create_account);
      startResendCooldown(resendBtn, getLang, 60);
      window.showToast(isAr ? '✉️ تم إرسال كود التفعيل إلى بريدك!' : '✉️ Verification code sent!', 'success');
    } catch (e) {
      if (resendBtn) resendBtn.disabled = false;
      window.showToast(isAr ? 'حدث خطأ أثناء إرسال الكود، حاول مرة أخرى.' : 'Failed to send code, try again.', 'error');
    } finally {
      if (btn) { btn.textContent = origText; btn.disabled = false; }
    }
  };

  const handleRegisterSubmit = async () => {
    const isAr = getLang() === 'ar';
    const rawName = document.getElementById('regName')?.value.trim() || '';
    const name = window.sanitizeText ? window.sanitizeText(rawName, 100) : rawName;
    const email = document.getElementById('regEmail')?.value.trim() || '';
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
        showAuthView('authViewRegister', translations[getLang()].create_account);
        return window.showToast(isAr ? 'تم تجاوز الحد الأقصى للمحاولات الخاطئة، يرجى إعادة التسجيل.' : 'Too many invalid attempts. Please register again.', 'error');
      }
      return window.showToast(isAr ? `❌ الكود غير صحيح! (متبقي ${MAX_OTP_ATTEMPTS - otpFailedAttempts} محاولات)` : `❌ Invalid code! (${MAX_OTP_ATTEMPTS - otpFailedAttempts} attempts left)`, 'error');
    }

    const btn = document.getElementById('doVerifyOTPBtn');
    const origText = btn.textContent;
    btn.textContent = isAr ? 'جاري الإنشاء ⏳...' : 'Creating account ⏳...';
    btn.disabled = true;

    isCreatingEmailAccount = true;
    try {
      const cred = await createUserWithEmailAndPassword(auth, tempRegistrationData.email, tempSecurePassword);
      await updateProfile(cred.user, { displayName: tempRegistrationData.name });

      const newUserDoc = {
        uid: cred.user.uid,
        name: tempRegistrationData.name,
        email: tempRegistrationData.email,
        wishlist: [],
        language: getLang(),
        createdAt: serverTimestamp()
      };
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'users', cred.user.uid), newUserDoc);

      currentUserProfile = {
        uid: cred.user.uid,
        name: tempRegistrationData.name,
        email: tempRegistrationData.email,
        photoURL: '',
        wishlist: [],
        language: getLang()
      };
      isCreatingEmailAccount = false;
      if (onUserChangeCallback) onUserChangeCallback(cred.user, currentUserProfile);

      if (authModal) authModal.style.display = 'none';
      window.showToast(isAr ? '🎉 تم إنشاء الحساب وتفعيله بنجاح!' : '🎉 Account created and verified!', 'success');

      if (typeof emailjs !== 'undefined') {
        const welcomeMessage = `حسابك دلوقتي جاهز ومفعل بنجاح.<br>تقدر تتصفح أحدث العروض، وتضيف منتجاتك المفضلة، وتتابع طلباتك بكل سهولة وأمان.<br><br><div class="btn-container"><a href="https://bn-max.com" class="btn">تصفح العروض الآن 🚀</a></div>`;
        emailjs.send("service_01wl99f", "template_gx1ra8k", {
          to_name: tempRegistrationData.name,
          to_email: tempRegistrationData.email,
          custom_message: welcomeMessage
        }).catch(() => {});
      }

      clearResendCooldown();
      sessionStorage.removeItem('bn_temp_reg');
      tempSecurePassword = null;
      document.getElementById('regOTP').value = '';
      document.getElementById('regPassRecovery').value = '';
      document.getElementById('recoveryPassGroup').style.display = 'none';
      runPendingPostLogin();
    } catch (e) {
      isCreatingEmailAccount = false;
      window.showToast(isAr ? 'خطأ! ربما البريد مستخدم مسبقاً أو كلمة المرور غير صحيحة.' : 'Error! Email may already exist or password is invalid.', 'error');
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
