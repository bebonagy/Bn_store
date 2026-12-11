// app.js
import { db, appId } from './firebase-config.js';
import { initAuth, checkIsAdmin, sendStoreEmail } from './auth.js';
import { uploadImageToImgBB } from './media-utils.js';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  runTransaction
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

window.checkIsAdmin = checkIsAdmin;
let adminModulePromise = null;
const ensureAdminModuleLoaded = async () => {
  if (!window.checkIsAdmin()) return false;
  if (!adminModulePromise) {
    adminModulePromise = import('./admin.js');
  }
  await adminModulePromise;
  return true;
};

window.escapeHtml = (str) => String(str ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

window.sanitizeText = (val, maxLen = 500) => String(val ?? '').replace(/[<>]/g, '').trim().slice(0, maxLen);

window.safeUrl = (url, fallback = '') => {
  const raw = String(url ?? '').trim();
  if (!raw) return fallback;
  if (/^https?:\/\//i.test(raw) || raw.startsWith('/') || raw === 'Bn-max.jpg') {
    return raw.replace(/["'<>]/g, '');
  }
  return fallback;
};

const linkify = (text) => {
  const raw = String(text ?? '').trim().slice(0, 5000);
  const urlRe = /(https?:\/\/[^\s<>"']+)/g;
  let out = '';
  let lastIndex = 0;
  let m;
  while ((m = urlRe.exec(raw)) !== null) {
    out += window.escapeHtml(raw.slice(lastIndex, m.index));
    const safeHref = window.safeUrl(m[0]);
    if (safeHref) {
      out += `<a href="${window.escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" style="color: var(--accent-neon); text-decoration: underline;">${window.escapeHtml(m[0])}</a>`;
    } else {
      out += window.escapeHtml(m[0]);
    }
    lastIndex = urlRe.lastIndex;
  }
  out += window.escapeHtml(raw.slice(lastIndex));
  return out;
};

const copyTextSafe = (txt, okMsg) => {
  if (!navigator.clipboard?.writeText) return Promise.resolve(false);
  return navigator.clipboard.writeText(String(txt ?? '')).then(() => {
    if (okMsg) window.showToast(okMsg, 'success');
    return true;
  }).catch(() => false);
};

window.formatDate = (timestamp) => {
  if (!timestamp) return '';
  const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
  return date.toLocaleDateString(currentLang === 'ar' ? 'ar-EG' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

window.showConfirmDialog = (message, title = 'تأكيد الإجراء') => {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirmDialogModal');
    const titleEl = document.getElementById('confirmDialogTitle');
    const msgEl = document.getElementById('confirmDialogMessage');
    const acceptBtn = document.getElementById('confirmDialogAcceptBtn');
    const cancelBtn = document.getElementById('confirmDialogCancelBtn');
    if (!modal || !acceptBtn || !cancelBtn) {
      resolve(window.confirm(message));
      return;
    }
    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    modal.style.display = 'flex';

    const cleanup = (result) => {
      modal.style.display = 'none';
      acceptBtn.removeEventListener('click', onAccept);
      cancelBtn.removeEventListener('click', onCancel);
      resolve(result);
    };
    const onAccept = () => cleanup(true);
    const onCancel = () => cleanup(false);

    acceptBtn.addEventListener('click', onAccept);
    cancelBtn.addEventListener('click', onCancel);
  });
};

const triggerOrderCelebration = async () => {
  const run = () => {
    if (typeof confetti !== 'function') return;
    confetti({ particleCount: 110, spread: 80, origin: { y: 0.6 }, colors: ['#00e5ff', '#a855f7', '#10b981', '#ffffff'] });
    setTimeout(() => {
      confetti({ particleCount: 60, angle: 60, spread: 55, origin: { x: 0 } });
      confetti({ particleCount: 60, angle: 120, spread: 55, origin: { x: 1 } });
    }, 250);
  };
  if (typeof confetti === 'function') {
    run();
    return;
  }
  try {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/canvas-confetti@1.6.0/dist/confetti.browser.min.js';
    s.onload = run;
    document.head.appendChild(s);
  } catch (e) {}
};

const loadCachedState = () => {
  try {
    const cachedProds = localStorage.getItem('bn_cache_products');
    const cachedCart = localStorage.getItem('bn_cart');
    const cachedWish = localStorage.getItem('bn_wishlist');
    if (cachedProds) window.storeState.products = JSON.parse(cachedProds);
    if (cachedCart) window.storeState.cart = JSON.parse(cachedCart);
    if (cachedWish) window.storeState.wishlist = JSON.parse(cachedWish);
  } catch (e) {}
};

window.storeState = {
  bannerAr: "",
  bannerEn: "",
  bannerExpiry: "",
  announcementEnabled: true,
  whatsapp: "201200898990",
  heroConfig: { titleAr: "", titleEn: "", descAr: "", descEn: "", btnTextAr: "تسوق الآن", btnTextEn: "Shop Now", bgUrl: "" },
  rates: { SAR: 13.0, AED: 13.5, USD: 50.0 },
  payments: { instapay: "", vodafone: "", orange: "", cryptoTRC20: "", cryptoBEP20: "" },
  promos: [],
  products: [],
  orders: [],
  reviews: [],
  slides: [],
  users: [],
  categories: [
    { id: 'games', nameAr: 'ألعاب', name: 'Games', icon: '🎮' },
    { id: 'keys', nameAr: 'مفاتيح رقمية', name: 'Digital Keys', icon: '🔑' },
    { id: 'software', nameAr: 'برامج', name: 'Software', icon: '💻' },
    { id: 'subs', nameAr: 'اشتراكات', name: 'Subscriptions', icon: '📺' },
    { id: 'gifts', nameAr: 'بطاقات هدايا', name: 'Gift Cards', icon: '🎁' },
    { id: 'deals', nameAr: 'عروض', name: 'Deals', icon: '🔥' }
  ],
  wishlist: [],
  cart: []
};

loadCachedState();

let currentUserProfile = null;
window.editingProductId = null;
window.adminOrdersLimit = 20;
window.currentProductId = null;
window.currentSelectedVariant = null;
window.detailSelectedQty = 1;
window.pendingPostLoginAction = null;

let activePromo = null;
let savedCartPromo = null;
const t = (ar, en) => (currentLang === 'ar' ? ar : en);

const getRecentlyViewedIds = () => {
  try {
    const arr = JSON.parse(localStorage.getItem('bn_recent_products') || '[]');
    return Array.isArray(arr) ? arr.slice(0, 6) : [];
  } catch (e) {
    return [];
  }
};

const recordRecentlyViewed = (prodId) => {
  if (!prodId) return;
  try {
    const next = [prodId, ...getRecentlyViewedIds().filter(x => x !== prodId)].slice(0, 6);
    localStorage.setItem('bn_recent_products', JSON.stringify(next));
  } catch (e) {}
};
let unsubscribeOrders = null;
let unsubscribeReviews = null;
let unsubscribeUsers = null;
let countdownInterval = null;
let currentSlideIndex = 0;
let slideInterval = null;
let isDataLoaded = window.storeState.products.length > 0;
let initialAuthDone = false;
let pendingProductRouteId = null;
let currentCategory = 'all';
let currentPlatformFilter = 'all';
let currentPage = 1;
const itemsPerPage = 12;
let reviewsSummaryMap = {};
window.showAllGridMode = false;

const getCategorySvg = (id) => {
  const key = String(id || '').toLowerCase();
  if (key === 'all') return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>`;
  if (key === 'bundles') return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/></svg>`;
  if (key.includes('game')) return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="6" x2="10" y1="12" y2="12"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="15" x2="15.01" y1="13" y2="13"/><line x1="18" x2="18.01" y1="11" y2="11"/><rect width="20" height="12" x="2" y="6" rx="2"/></svg>`;
  if (key.includes('key')) return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>`;
  if (key.includes('soft')) return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>`;
  if (key.includes('sub')) return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
  if (key.includes('gift')) return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>`;
  if (key.includes('deal')) return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`;
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>`;
};

window.isBuyNowCheckout = false;
window.buyNowItem = null;
let currentGalleryItems = [];
let currentGalleryIndex = 0;

window.showToast = (msg, type = 'normal') => {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast-msg ${type}`;
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
};

const rebuildReviewsSummary = (reviewsList) => {
  const map = {};
  (reviewsList || []).forEach(r => {
    if (!r.productId) return;
    if (!map[r.productId]) map[r.productId] = { sum: 0, count: 0 };
    map[r.productId].sum += Number(r.rating) || 5;
    map[r.productId].count += 1;
  });
  Object.keys(map).forEach(pid => {
    map[pid].avg = (map[pid].sum / map[pid].count).toFixed(1);
  });
  reviewsSummaryMap = map;
};

const DEFAULT_SITE_META = {
  title: 'BN MAX | Digital Marketplace - متجر الألعاب والاشتراكات والخدمات الرقمية',
  desc: 'BN MAX - متجرك الموثوق لشراء وشحن الألعاب (Steam, PlayStation, Xbox, Epic)، مفاتيح تفعيل الويندوز والبرامج، اشتراكات الذكاء الاصطناعي والمنصات الترفيهية، وبطاقات الهدايا بتسليم فوري وأمان 100%.',
  image: 'https://bn-max.com/Bn-max.jpg'
};
const customSeoMeta = { title: '', desc: '' };

window.goHomeReset = () => {
  const searchInput = document.getElementById('searchInput');
  if (searchInput) searchInput.value = '';
  const dd = document.getElementById('liveSearchDropdown');
  if (dd) dd.style.display = 'none';
  currentCategory = 'all';
  currentPlatformFilter = 'all';
  currentPage = 1;
  window.showAllGridMode = false;
  window.renderCategoriesBar();
  window.renderProducts();
  window.navigate('home');
};

window.navigate = async (view, id = null, pushState = true) => {
  if (view === 'admin') {
    if (!window.checkIsAdmin()) {
      window.showToast(t('غير مصرح', 'Unauthorized'), 'error');
      view = 'home';
    } else {
      await ensureAdminModuleLoaded();
      if (typeof window.injectAdminDashboard === 'function') {
        window.injectAdminDashboard();
      }
    }
  }

  const homeView = document.getElementById('homeView');
  const productDetailsView = document.getElementById('productDetailsView');
  const adminView = document.getElementById('adminView');
  if (homeView) homeView.style.display = view === 'home' ? 'block' : 'none';
  if (productDetailsView) productDetailsView.style.display = view === 'details' ? 'block' : 'none';
  if (adminView) adminView.style.display = view === 'admin' ? 'block' : 'none';
  if (view !== 'details') {
    document.getElementById('stickyMobileBuyBar')?.classList.remove('visible');
    document.body.classList.remove('sticky-buy-active');
    const schemaScript = document.getElementById('dynamicProductSchema');
    if (schemaScript) schemaScript.textContent = '';
  }

  const header = document.querySelector('.main-header');
  const footer = document.querySelector('.main-footer');
  if (view === 'admin') {
    if (header) header.style.display = 'none';
    if (footer) footer.style.display = 'none';
  } else {
    if (header) header.style.display = 'flex';
    if (footer) footer.style.display = 'block';
  }

  let canonicalUrl = "https://bn-max.com/";
  let ogUrl = "https://bn-max.com/";
  let pageTitle = customSeoMeta.title || DEFAULT_SITE_META.title;
  let pageDesc = customSeoMeta.desc || DEFAULT_SITE_META.desc;
  let pageImage = DEFAULT_SITE_META.image;

  if (view === 'home') {
    document.querySelectorAll('.bottom-nav-item').forEach(b => {
      b.classList.toggle('active', b.dataset.bottomNav === 'home');
    });
  } else {
    document.querySelectorAll('.bottom-nav-item').forEach(b => b.classList.remove('active'));
  }

  if (view === 'details' && id) {
    canonicalUrl = `https://bn-max.com/?product=${id}`;
    ogUrl = canonicalUrl;
    const prod = window.storeState.products.find(p => p.id === id);
    if (prod) {
      const prodTitle = currentLang === 'ar' ? (prod.titleAr || prod.title) : (prod.titleEn || prod.title);
      const prodDesc = currentLang === 'ar' ? (prod.descAr || prod.desc) : (prod.descEn || prod.desc);
      pageTitle = `${prodTitle} | BN MAX`;
      if (prodDesc) pageDesc = window.sanitizeText(prodDesc, 180);
      const imgCand = window.safeUrl(prod.imgUrl || prod.bannerUrl);
      if (imgCand) pageImage = imgCand;
    }
  } else if (view === 'admin') {
    canonicalUrl = `https://bn-max.com/?admin=true`;
    ogUrl = canonicalUrl;
    pageTitle = 'لوحة التحكم | BN MAX';
  } else {
    const params = [];
    if (currentCategory && currentCategory !== 'all') params.push(`cat=${currentCategory}`);
    if (currentPage > 1) params.push(`page=${currentPage}`);
    if (params.length > 0) {
      canonicalUrl += '?' + params.join('&');
      ogUrl = canonicalUrl;
    }
  }

  const canonicalEl = document.getElementById('canonicalLink');
  if (canonicalEl) canonicalEl.setAttribute('href', canonicalUrl);
  const ogUrlEl = document.getElementById('metaOgUrl');
  if (ogUrlEl) ogUrlEl.setAttribute('content', ogUrl);
  const ogTitleEl = document.getElementById('metaOgTitle');
  if (ogTitleEl) ogTitleEl.setAttribute('content', pageTitle);
  const ogDescEl = document.getElementById('metaOgDesc');
  if (ogDescEl) ogDescEl.setAttribute('content', pageDesc);
  const ogImgEl = document.getElementById('metaOgImage');
  if (ogImgEl) ogImgEl.setAttribute('content', pageImage);
  document.title = pageTitle;

  if (pushState) {
    let url = window.location.pathname;
    if (view === 'details' && id) {
      url = `?product=${id}`;
      history.pushState({ view: 'details', id, cat: currentCategory, page: currentPage }, '', url);
    } else if (view === 'admin') {
      url = `?admin=true`;
      history.pushState({ view: 'admin' }, '', url);
    } else {
      const params = [];
      if (currentCategory && currentCategory !== 'all') params.push(`cat=${currentCategory}`);
      if (currentPage > 1) params.push(`page=${currentPage}`);
      if (params.length > 0) url += '?' + params.join('&');
      history.pushState({ view: 'home', cat: currentCategory, page: currentPage }, '', url);
    }
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

window.addEventListener('popstate', (e) => {
  if (e.state) {
    if (e.state.view === 'details' && e.state.id) {
      window.openProductDetails(e.state.id, false);
    } else if (e.state.view === 'admin') {
      window.navigate('admin', null, false);
    } else {
      currentCategory = e.state.cat || 'all';
      currentPage = e.state.page || 1;
      window.renderCategoriesBar();
      window.renderProducts();
      window.navigate('home', null, false);
    }
  } else {
    handleUrlRouting();
  }
});

const handleUrlRouting = () => {
  const params = new URLSearchParams(window.location.search);
  if (params.has('product')) {
    const pid = params.get('product');
    const found = window.storeState.products.find(p => p.id === pid);
    if (found) {
      pendingProductRouteId = null;
      window.openProductDetails(pid, false);
    } else {
      pendingProductRouteId = pid;
    }
  } else if (params.has('admin')) {
    window.navigate('admin', null, false);
  } else if (params.has('search')) {
    const searchVal = params.get('search');
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = searchVal;
    currentCategory = 'all';
    currentPlatformFilter = 'all';
    currentPage = 1;
    window.renderCategoriesBar();
    window.renderProducts();
    window.navigate('home', null, false);
  } else {
    currentCategory = params.get('cat') || 'all';
    currentPage = Number(params.get('page')) || 1;
    window.renderCategoriesBar();
    window.renderProducts();
    window.navigate('home', null, false);
  }
};

const translations = {
  ar: {
    nav_home: "الرئيسية", nav_games: "ألعاب", nav_keys: "مفاتيح رقمية", nav_software: "برامج",
    nav_subs: "اشتراكات", nav_gifts: "بطاقات هدايا", nav_deals: "عروض", nav_bundles: "عروض الباندل",
    nav_account: "حسابي", search_placeholder: "ابحث عن ألعاب، مفاتيح، برامج...",
    hero_badge: "🛡️ متجرك الرقمي الموثوق",
    hero_title: "BN MAX<br>أكثر من <span>مجرد مفاتيح</span>",
    hero_desc: "ألعاب، برامج، بطاقات هدايا، واشتراكات رقمية...<br>كل ما تحتاجه في مكان واحد بسرعة وأمان وضمان كامل.",
    btn_shop_now: "تسوق الآن", hero_stat_1: "تسليم فوري", hero_stat_2: "100% أمان", hero_stat_3: "دعم 24/7",
    cat_all: "الكل", best_sellers: "المنتجات المميزة", best_sellers_sub: "منتجاتنا الأكثر مبيعاً", view_all: "عرض الكل",
    instant_delivery_badge: "تسليم فوري",
    sort_default: "الترتيب الافتراضي", sort_cheap: "الأرخص أولاً", sort_expensive: "الأغلى أولاً",
    btn_back: "← رجوع", availability: "التوفر:", qty_label: "الكمية:", faq_title: "💡 أسئلة شائعة",
    btn_add_to_cart: "إضافة للسلة", btn_buy_now: "شراء سريع",
    you_may_like: "قد يعجبك أيضاً", reviews_title: "تقييمات العملاء", add_review: "أضف تقييمك",
    rating: "التقييم", btn_submit_review: "إرسال التقييم", support: "الدعم الفني",
    cart_title: "🛒 سلة المشتريات", cart_suggestion: "🔥 ضيف ده لطلبك ووفر:", total: "الإجمالي:",
    btn_checkout: "إتمام الشراء الآن", auth_title: "تسجيل الدخول / إنشاء حساب",
    btn_google_login: "المتابعة باستخدام Google", or_email: "أو بالبريد الإلكتروني",
    email: "البريد الإلكتروني", password: "كلمة المرور", btn_login: "تسجيل الدخول",
    forgot_password: "نسيت كلمة المرور؟", no_account: "ليس لديك حساب؟", create_account: "إنشاء حساب جديد",
    full_name: "الاسم الكامل", confirm_password: "تأكيد كلمة المرور", btn_send_otp: "إرسال كود التفعيل",
    otp_label: "كود التفعيل", otp_sent_msg: "تم إرسال كود التفعيل (OTP) إلى بريدك الإلكتروني بنجاح. برجاء تفقد صندوق الوارد أو البريد المزعج (Spam).",
    btn_verify_otp: "تأكيد وإنشاء الحساب", btn_resend_otp: "إعادة إرسال الكود", btn_back_reg: "رجوع وتعديل البيانات",
    btn_register: "إنشاء الحساب", have_account: "لديك حساب بالفعل؟",
    btn_close: "إغلاق", my_account: "👤 حسابي الشخصي", welcome: "مرحباً بك،",
    tab_orders: "📦 طلباتي", tab_wishlist: "🤍 المفضلة", btn_logout: "تسجيل الخروج",
    checkout_title: "إتمام الطلب", step_review: "المراجعة والبيانات", step_payment: "الدفع والتأكيد",
    selected_products: "المنتجات المختارة", promo_code: "كود الخصم (اختياري)", btn_apply: "تطبيق",
    btn_next_payment: "متابعة إلى الدفع ←", payment_method: "اختر طريقة الدفع",
    transfer_to: "يرجى تحويل المبلغ إلى الحساب التالي:", btn_copy: "نسخ",
    sender_info: "رقم / حساب التحويل", tx_id: "رقم العملية (Transaction ID)",
    receive_data: "بيانات الاستلام", receipt_img: "صورة إيصال التحويل (سكرين شوت)",
    dropzone_hint: "اسحب الصورة هنا أو اضغط للاختيار (يتم ضغطها تلقائياً لتسريع الرفع)",
    btn_prev: "السابق", btn_confirm_order: "تأكيد الطلب", btn_whatsapp_order: "💬 تأكيد وإرسال عبر الواتساب",
    btn_cancel: "إلغاء", out_of_stock: "نفذت الكمية", details_btn: "عرض التفاصيل",
    available: "متاح", piece: "قطعة", no_products: "لا توجد منتجات مطابقة حالياً.",
    promo_1_sub: "عرض لفترة محدودة", promo_1_title: "خصم يصل إلى 50%", promo_1_desc: "على ألعاب ومفاتيح مختارة",
    promo_2_title: "احصل على أفضل العروض", promo_2_desc: "عروض حصرية لأعضائنا", btn_join_now: "انضم الآن",
    promo_3_title: "طلبات الجملة؟", promo_3_desc: "للشركات والموزعين", btn_contact: "تواصل معنا",
    ft_about: "من نحن", ft_contact: "اتصل بنا", ft_terms: "الشروط والأحكام", ft_privacy: "سياسة الخصوصية",
    ft_copy: "© 2026 BN MAX. جميع الحقوق محفوظة.", ft_slogan: "عالمك الرقمي... مهمتنا",
    how_title: "كيف تشتري من BN MAX في 3 خطوات؟", how_sub: "تجربة شراء سريعة وآمنة بضمان كامل",
    how_1_title: "اختر المنتج والباقة", how_1_desc: "تصفح الألعاب والاشتراكات واختر الباقة المناسبة لك.",
    how_2_title: "حوّل بأمان", how_2_desc: "ادفع عبر إنستاباي أو فودافون كاش أو أورنج أو USDT وأرفق الإيصال.",
    how_3_title: "استلم تفعيلك فوراً", how_3_desc: "بعد المراجعة السريعة يظهر كودك أو بيانات التفعيل داخل حسابك فوراً.",
    footer_brand_desc: "وجهتك الموثوقة لشحن الألعاب، المفاتيح الأصلية، البرامج، والاشتراكات الرقمية بتسليم سريع وضمان كامل.",
    footer_cats_title: "أقسام المتجر", footer_support_title: "الدعم والسياسات", footer_payments_title: "طرق الدفع المعتمدة",
    footer_secure_note: "مدفوعات مراجعة وضمان حقيقي 100%",
    reset_pass_desc: "أدخل بريدك الإلكتروني المسجل وسنرسل لك رابطاً لاستعادة كلمة المرور مباشرة.",
    btn_send_reset: "إرسال رابط الاستعادة", back_to_login: "رجوع لتسجيل الدخول",
    nav_categories: "الأقسام", nav_search: "بحث", nav_wishlist: "المفضلة",
    qi_account: "نوع الحساب", qi_warranty: "الضمان", qi_region: "التفعيل", sys_req: "متطلبات التشغيل",
    select_variant: "اختر الباقة / النسخة:", btn_select_variant: "اختيار الباقة", filter_all: "كل المنصات",
    trust_1: "دفع آمن ومراجع", trust_2: "تسليم رقمي سريع", trust_3: "ضمان حسب الباقة",
    recently_viewed: "شاهدتها مؤخراً", pay_instapay: "إنستا باي (InstaPay)", pay_vodafone: "فودافون كاش (Vodafone Cash)",
    pay_orange: "أورنج كاش (Orange Cash)", pay_crypto: "عملات رقمية (USDT)",
    choose_network: "-- اختر شبكة التحويل (Network) --", btn_confirm: "تأكيد"
  },
  en: {
    nav_home: "Home", nav_games: "Games", nav_keys: "Digital Keys", nav_software: "Software",
    nav_subs: "Subscriptions", nav_gifts: "Gift Cards", nav_deals: "Deals", nav_bundles: "Bundle Deals",
    nav_account: "Account", search_placeholder: "Search for games, keys, software...",
    hero_badge: "🛡️ YOUR TRUSTED DIGITAL STORE",
    hero_title: "BN MAX<br>MORE THAN <span>JUST KEYS</span>",
    hero_desc: "Games, Software, Gift Cards, Subscriptions and More...<br>All in One Place — Fast, Secure, Reliable.",
    btn_shop_now: "Shop Now", hero_stat_1: "Instant Delivery", hero_stat_2: "100% Secure", hero_stat_3: "24/7 Support",
    cat_all: "All", best_sellers: "Featured Products", best_sellers_sub: "Our most popular products", view_all: "View All",
    instant_delivery_badge: "Instant Delivery",
    sort_default: "Default Sorting", sort_cheap: "Lowest Price", sort_expensive: "Highest Price",
    btn_back: "← Back", availability: "Availability:", qty_label: "Quantity:", faq_title: "💡 FAQ",
    btn_add_to_cart: "Add to Cart", btn_buy_now: "Buy Now",
    you_may_like: "You May Also Like", reviews_title: "Customer Reviews", add_review: "Add your review",
    rating: "Rating", btn_submit_review: "Submit Review", support: "Support",
    cart_title: "🛒 Shopping Cart", cart_suggestion: "🔥 Add this and save:", total: "Total:",
    btn_checkout: "Checkout Now", auth_title: "Login / Register",
    btn_google_login: "Continue with Google", or_email: "or with email",
    email: "Email", password: "Password", btn_login: "Login",
    forgot_password: "Forgot Password?", no_account: "Don't have an account?", create_account: "Create an account",
    full_name: "Full Name", confirm_password: "Confirm Password", btn_send_otp: "Send Verification Code",
    otp_label: "Verification Code", otp_sent_msg: "A verification code (OTP) has been sent to your email. Please check your inbox or spam folder.",
    btn_verify_otp: "Verify & Create Account", btn_resend_otp: "Resend Code", btn_back_reg: "Back & Edit Details",
    btn_register: "Register", have_account: "Already have an account?",
    btn_close: "Close", my_account: "👤 My Account", welcome: "Welcome,",
    tab_orders: "📦 My Orders", tab_wishlist: "🤍 Wishlist", btn_logout: "Logout",
    checkout_title: "Checkout", step_review: "Review & Info", step_payment: "Payment & Confirm",
    selected_products: "Selected Products", promo_code: "Promo Code", btn_apply: "Apply",
    btn_next_payment: "Continue to Payment →", payment_method: "Payment Method",
    transfer_to: "Please transfer the amount to:", btn_copy: "Copy",
    sender_info: "Sender Number/Account", tx_id: "Transaction ID",
    receive_data: "Receive Data (ID/Email)", receipt_img: "Transfer Receipt",
    dropzone_hint: "Drag & drop receipt image here or click to browse (auto-compressed)",
    btn_prev: "Back", btn_confirm_order: "Confirm Order", btn_whatsapp_order: "💬 Confirm via WhatsApp",
    btn_cancel: "Cancel", out_of_stock: "Sold Out", details_btn: "View Details",
    available: "Available", piece: "pcs", no_products: "No matching products found.",
    promo_1_sub: "Limited Time Offer", promo_1_title: "Up to 50% OFF", promo_1_desc: "On Selected Games & Keys",
    promo_2_title: "Get the Best Deals", promo_2_desc: "Exclusive offers for our members", btn_join_now: "Join Now",
    promo_3_title: "Bulk Orders?", promo_3_desc: "For Businesses & Resellers", btn_contact: "Contact Us",
    ft_about: "About Us", ft_contact: "Contact", ft_terms: "Terms & Conditions", ft_privacy: "Privacy Policy",
    ft_copy: "© 2026 BN MAX. All rights reserved.", ft_slogan: "Your Digital World... Our Mission",
    how_title: "How to Buy from BN MAX in 3 Steps?", how_sub: "Fast, secure checkout with full warranty",
    how_1_title: "Choose Product & Plan", how_1_desc: "Browse games and subscriptions and pick the plan that fits you.",
    how_2_title: "Transfer Securely", how_2_desc: "Pay via InstaPay, Vodafone Cash, Orange Cash, or USDT and attach your receipt.",
    how_3_title: "Receive Instantly", how_3_desc: "After quick verification, your code or activation details appear in your account.",
    footer_brand_desc: "Your trusted marketplace for game top-ups, genuine keys, software licenses, and digital subscriptions with fast delivery.",
    footer_cats_title: "Store Categories", footer_support_title: "Support & Policies", footer_payments_title: "Accepted Payments",
    footer_secure_note: "100% Verified Payments & Warranty",
    reset_pass_desc: "Enter your registered email and we will send you a password reset link.",
    btn_send_reset: "Send Reset Link", back_to_login: "Back to Login",
    nav_categories: "Categories", nav_search: "Search", nav_wishlist: "Wishlist",
    qi_account: "Account Type", qi_warranty: "Warranty", qi_region: "Region", sys_req: "System Requirements",
    select_variant: "Select Variant:", btn_select_variant: "Select Variant", filter_all: "All Platforms",
    trust_1: "Verified Manual Payment", trust_2: "Fast Digital Delivery", trust_3: "Package Warranty",
    recently_viewed: "Recently Viewed", pay_instapay: "InstaPay", pay_vodafone: "Vodafone Cash",
    pay_orange: "Orange Cash", pay_crypto: "Cryptocurrency (USDT)",
    choose_network: "-- Select Transfer Network --", btn_confirm: "Confirm"
  }
};

const _savedLang = localStorage.getItem('bn_lang');
let currentLang = (_savedLang === 'ar' || _savedLang === 'en') ? _savedLang : 'ar';
window.getCurrentLang = () => currentLang;

const applyLanguage = () => {
  document.documentElement.lang = currentLang;
  document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
  const switchBtn = document.getElementById('langSwitchBtn');
  if (switchBtn) switchBtn.textContent = currentLang === 'ar' ? '🌐 EN' : '🌐 AR';

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (translations[currentLang][key]) {
      el.innerHTML = translations[currentLang][key];
    }
  });
  const searchInput = document.getElementById('searchInput');
  if (searchInput) searchInput.placeholder = translations[currentLang].search_placeholder;
  const cartPromoInput = document.getElementById('cartPromoCodeInput');
  if (cartPromoInput) cartPromoInput.placeholder = t('كود الخصم (اختياري)', 'Promo code (optional)');
  const reviewTxt = document.getElementById('reviewCommentText');
  if (reviewTxt) reviewTxt.placeholder = t('اكتب تجربتك هنا...', 'Write your review here...');
  const custDataIn = document.getElementById('customerData');
  if (custDataIn) custDataIn.placeholder = t('أدخل الآيدي أو الإيميل', 'Enter ID or Email');
  const senderIn = document.getElementById('senderInfo');
  if (senderIn) senderIn.placeholder = t('رقم محفظتك أو حسابك', 'Your wallet or account number');
  const txIn = document.getElementById('transactionIdInput');
  if (txIn) txIn.placeholder = t('رقم العملية', 'Transaction ID');

  const isAr = currentLang === 'ar';
  const setAria = (sel, arTxt, enTxt) => {
    const el = document.querySelector(sel);
    if (el) el.setAttribute('aria-label', isAr ? arTxt : enTxt);
  };
  setAria('#shareBtn', 'مشاركة المتجر', 'Share store');
  setAria('#currencySelect', 'العملة', 'Currency');
  setAria('#cartBtnNav', 'سلة المشتريات', 'Shopping cart');
  setAria('.top-nav-links', 'أقسام المتجر', 'Store categories');
  setAria('#sortSelect', 'ترتيب المنتجات', 'Sort products');
  setAria('#mobileMenuToggleBtn', 'القائمة', 'Menu');
  setAria('#mobileSearchTrigger', 'بحث', 'Search');
  setAria('#mobileCartBtn', 'السلة', 'Cart');
  setAria('#toggleWishlistBtn', 'إضافة للمفضلة', 'Toggle wishlist');
  setAria('#shareProductBtn', 'مشاركة المنتج', 'Share product');
  setAria('#detailQtyMinus', 'إنقاص', 'Decrease');
  setAria('#detailQtyPlus', 'زيادة', 'Increase');
  setAria('#themeToggleBtn', 'تبديل المظهر', 'Toggle theme');
  setAria('#mobileThemeToggleBtn', 'تبديل المظهر', 'Toggle theme');
  setAria('.mobile-bottom-nav', 'تنقل الموبايل', 'Mobile navigation');

  window.renderAnnouncementBar();
  window.renderPromoSlider();
  window.renderCategoriesBar();
  window.renderProducts();
  if (typeof window.renderCartModal === 'function') window.renderCartModal();
  if (window.currentProductId && document.getElementById('productDetailsView')?.style.display === 'block') {
    window.openProductDetails(window.currentProductId, false);
  }
};

const applyTheme = (theme) => {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', safeTheme);
  localStorage.setItem('bn_theme', safeTheme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', safeTheme === 'light' ? '#f4f7fb' : '#07080d');
};

document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});
document.getElementById('mobileThemeToggleBtn')?.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

window.renderAnnouncementBar = () => {
  const bar = document.getElementById('topAnnouncementBar');
  const textEl = document.getElementById('topAnnouncementText');
  const timerEl = document.getElementById('topAnnouncementTimer');
  if (!bar || !textEl) return;

  if (countdownInterval) clearInterval(countdownInterval);
  const dismissed = sessionStorage.getItem('bn_hide_announcement') === '1';
  const enabled = window.storeState.announcementEnabled !== false;
  const msg = currentLang === 'ar'
    ? (window.storeState.bannerAr || '').trim()
    : (window.storeState.bannerEn || window.storeState.bannerAr || '').trim();
  const expiryStr = window.storeState.bannerExpiry || '';
  const expiryTime = expiryStr ? new Date(expiryStr).getTime() : NaN;
  const isExpired = expiryStr && !isNaN(expiryTime) && expiryTime <= Date.now();

  if (dismissed || !enabled || !msg || isExpired) {
    bar.style.display = 'none';
    if (timerEl) timerEl.style.display = 'none';
    return;
  }

  textEl.textContent = msg;
  bar.style.display = 'block';

  if (timerEl && expiryStr && !isNaN(expiryTime)) {
    timerEl.style.display = 'inline-block';
    const tick = () => {
      const distance = expiryTime - Date.now();
      if (distance <= 0) {
        clearInterval(countdownInterval);
        bar.style.display = 'none';
        return;
      }
      const days = Math.floor(distance / (1000 * 60 * 60 * 24));
      const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((distance % (1000 * 60)) / 1000);
      let timeString = '';
      if (days > 0) timeString += `${days}${currentLang === 'ar' ? 'ي ' : 'd '}`;
      timeString += `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
      timerEl.textContent = timeString;
    };
    tick();
    countdownInterval = setInterval(tick, 1000);
  } else if (timerEl) {
    timerEl.style.display = 'none';
  }
};

document.getElementById('closeAnnouncementBtn')?.addEventListener('click', () => {
  sessionStorage.setItem('bn_hide_announcement', '1');
  const bar = document.getElementById('topAnnouncementBar');
  if (bar) bar.style.display = 'none';
});

document.getElementById('langSwitchBtn')?.addEventListener('click', () => {
  currentLang = currentLang === 'ar' ? 'en' : 'ar';
  localStorage.setItem('bn_lang', currentLang);
  applyLanguage();
  if (currentUserProfile?.uid) {
    updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'users', currentUserProfile.uid), {
      language: currentLang,
      updatedAt: serverTimestamp()
    }).catch(() => {});
  }
});

const initCountdown = (expiryString) => {
  const bannerEl = document.getElementById('flashSaleBanner');
  if (bannerEl) bannerEl.style.display = 'none';
  window.storeState.bannerExpiry = expiryString || '';
  window.renderAnnouncementBar();
};

window.renderPromoSlider = () => {
  const container = document.getElementById('promoSlider');
  const track = document.getElementById('sliderTrack');
  const dotsContainer = document.getElementById('sliderDots');
  const heroBanner = document.getElementById('mainHeroBanner');
  const showcaseGrid = document.getElementById('heroShowcaseGrid');
  if (!container || !track || !dotsContainer) return;

  const hasSlides = window.storeState.slides && window.storeState.slides.length > 0;
  if (showcaseGrid) showcaseGrid.classList.toggle('has-slider', hasSlides);

  if (hasSlides) {
    container.style.display = 'block';
    track.replaceChildren();
    dotsContainer.replaceChildren();
    window.storeState.slides.forEach((slide, idx) => {
      const slideDiv = document.createElement('div');
      slideDiv.className = `slider-slide ${idx === 0 ? 'active' : ''}`;
      const slideImgSrc = window.safeUrl(slide.imgUrl, 'Bn-max.jpg');
      slideDiv.style.setProperty('--slide-bg', `url('${slideImgSrc}')`);
      const img = document.createElement('img');
      img.src = slideImgSrc;
      img.alt = window.sanitizeText(slide.title);
      img.loading = idx === 0 ? 'eager' : 'lazy';
      slideDiv.appendChild(img);

      if (slide.link) {
        slideDiv.style.cursor = 'pointer';
        slideDiv.onclick = (e) => {
          e.stopPropagation();
          let url = slide.link.trim();
          if (url.includes('?product=')) {
            const prodId = url.split('?product=')[1].split('&')[0];
            if (prodId) { window.openProductDetails(prodId); return; }
          }
          if (url.includes('?cat=')) {
            const catVal = decodeURIComponent(url.split('?cat=')[1].split('&')[0] || 'all');
            currentCategory = catVal;
            currentPlatformFilter = 'all';
            currentPage = 1;
            window.showAllGridMode = false;
            window.renderCategoriesBar();
            window.renderProducts();
            window.navigate('home');
            return;
          }
          if (url.includes('?search=')) {
            const sVal = decodeURIComponent(url.split('?search=')[1].split('&')[0] || '');
            const sInp = document.getElementById('searchInput');
            if (sInp) sInp.value = sVal;
            currentCategory = 'all';
            currentPage = 1;
            window.renderCategoriesBar();
            window.renderProducts();
            window.navigate('home');
            return;
          }
          if (url && !url.startsWith('http') && !url.startsWith('/')) url = 'https://' + url;
          const safeTarget = window.safeUrl(url);
          if (safeTarget) window.open(safeTarget, '_blank', 'noopener,noreferrer');
        };
      }
      track.appendChild(slideDiv);

      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = `slider-dot ${idx === 0 ? 'active' : ''}`;
      dot.setAttribute('aria-label', `Slide ${idx + 1}`);
      dot.onclick = (e) => { e.stopPropagation(); currentSlideIndex = idx; updateSliderPosition(); };
      dotsContainer.appendChild(dot);
    });

    const restartSliderAutoplay = () => {
      if (slideInterval) clearInterval(slideInterval);
      if (window.storeState.slides.length > 1) {
        slideInterval = setInterval(() => {
          if (document.getElementById('homeView')?.style.display === 'none') return;
          currentSlideIndex = (currentSlideIndex + 1) % window.storeState.slides.length;
          updateSliderPosition();
        }, 4500);
      }
    };

    dotsContainer.querySelectorAll('.slider-dot').forEach((dotEl, idx) => {
      dotEl.onclick = (e) => {
        e.stopPropagation();
        currentSlideIndex = idx;
        updateSliderPosition();
        restartSliderAutoplay();
      };
    });

    if (slideInterval) clearInterval(slideInterval);
    const prevSlideBtn = document.getElementById('sliderPrevBtn');
    const nextSlideBtn = document.getElementById('sliderNextBtn');
    const hasMultiSlides = window.storeState.slides.length > 1;
    if (prevSlideBtn) prevSlideBtn.style.display = hasMultiSlides ? 'flex' : 'none';
    if (nextSlideBtn) nextSlideBtn.style.display = hasMultiSlides ? 'flex' : 'none';
    restartSliderAutoplay();

    let startX = 0, startY = 0;
    track.ontouchstart = (e) => { startX = e.touches[0].clientX; startY = e.touches[0].clientY; };
    track.ontouchend = (e) => {
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const diffX = startX - endX;
      const diffY = startY - endY;
      if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 40) {
        if (diffX > 0) currentSlideIndex = (currentSlideIndex + 1) % window.storeState.slides.length;
        else currentSlideIndex = (currentSlideIndex - 1 + window.storeState.slides.length) % window.storeState.slides.length;
        updateSliderPosition();
        restartSliderAutoplay();
      }
    };
  } else {
    container.style.display = 'none';
  }

  if (heroBanner) {
    const cfg = window.storeState.heroConfig || {};
    const title = currentLang === 'ar' ? (cfg.titleAr || translations.ar.hero_title) : (cfg.titleEn || cfg.titleAr || translations.en.hero_title);
    const desc = currentLang === 'ar' ? (cfg.descAr || translations.ar.hero_desc) : (cfg.descEn || cfg.descAr || translations.en.hero_desc);
    const rawBtnText = currentLang === 'ar' ? (cfg.btnTextAr || translations.ar.btn_shop_now) : (cfg.btnTextEn || cfg.btnTextAr || translations.en.btn_shop_now);
    const btnText = String(rawBtnText || '').replace(/[\s➔➜→←]+$/g, '').trim() || translations[currentLang].btn_shop_now;

    const titleEl = heroBanner.querySelector('.hero-title');
    const descEl = heroBanner.querySelector('.hero-desc');
    const btnEl = heroBanner.querySelector('.hero-btn span');
    if (titleEl) titleEl.innerHTML = title;
    if (descEl) descEl.innerHTML = desc;
    if (btnEl) btnEl.textContent = btnText;

    const bg = window.safeUrl(cfg.bgUrl);
    heroBanner.classList.toggle('has-bg', Boolean(bg));
    heroBanner.style.setProperty('--hero-bg', bg ? `url('${bg}')` : 'none');
  }
};

const updateSliderPosition = () => {
  const track = document.getElementById('sliderTrack');
  const dots = document.querySelectorAll('.slider-dot');
  if (!track || !window.storeState.slides.length) return;
  track.style.transform = `translateX(-${currentSlideIndex * 100}%)`;
  dots.forEach((dot, idx) => dot.classList.toggle('active', idx === currentSlideIndex));
};

window.renderCategoriesBar = () => {
  const bar = document.getElementById('categoriesBar');
  const selectCat = document.getElementById('newProdCat');
  const topNav = document.querySelector('.top-nav-links');

  const getCatIcon = (c) => {
    if (c.icon) return c.icon;
    const id = (c.id || '').toLowerCase();
    if (id.includes('game')) return '🎮';
    if (id.includes('key')) return '🔑';
    if (id.includes('soft')) return '💻';
    if (id.includes('sub')) return '📺';
    if (id.includes('gift')) return '🎁';
    if (id.includes('deal')) return '🔥';
    return '✨';
  };

  const getCatLabel = (c) => {
    if (currentLang === 'ar') {
      if (c.nameAr) return c.nameAr;
      const map = { games: 'nav_games', keys: 'nav_keys', software: 'nav_software', subs: 'nav_subs', gifts: 'nav_gifts', deals: 'nav_deals' };
      return map[c.id] ? translations.ar[map[c.id]] : c.name;
    }
    return c.name || c.nameAr;
  };

  const closeMobileMenu = () => {
    document.getElementById('desktopHeaderWrapper')?.classList.remove('show-mobile-menu');
    document.getElementById('mobileMenuBackdrop')?.classList.remove('active');
  };

  const selectCategory = (catId, showAllGrid = false) => {
    currentCategory = catId;
    currentPlatformFilter = 'all';
    currentPage = 1;
    window.showAllGridMode = Boolean(showAllGrid);
    window.renderCategoriesBar();
    window.renderProducts();
    window.navigate('home');
    closeMobileMenu();
  };

  const activeProducts = (window.storeState.products || []).filter(p => p.isActive !== false);
  const cats = window.storeState.categories || [];
  const bundleProdsCount = activeProducts.filter(p => p.bundleProductId && p.bundleDiscount > 0).length;

  if (bar) {
    bar.replaceChildren();
    const makeCatBtn = (id, label, count) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `category-box ${currentCategory === id ? 'active' : ''}`.trim();
      btn.dataset.cat = id;
      btn.innerHTML = `<span class="category-info"><span class="category-icon">${getCategorySvg(id)}</span><span class="category-name">${window.escapeHtml(window.sanitizeText(label, 40))}</span><span class="category-count">${count}</span></span>`;
      btn.onclick = (e) => { e.preventDefault(); selectCategory(id, false); };
      return btn;
    };

    bar.appendChild(makeCatBtn('all', translations[currentLang].cat_all, activeProducts.length));
    if (bundleProdsCount > 0) {
      bar.appendChild(makeCatBtn('bundles', translations[currentLang].nav_bundles, bundleProdsCount));
    }
    cats.forEach(c => {
      const count = activeProducts.filter(p => p.category === c.id).length;
      if (count > 0 || currentCategory === c.id) {
        bar.appendChild(makeCatBtn(c.id, getCatLabel(c), count));
      }
    });
  }

  if (topNav) {
    topNav.replaceChildren();
    const homeA = document.createElement('a');
    homeA.href = '?';
    homeA.className = `nav-link ${currentCategory === 'all' ? 'active' : ''}`;
    homeA.textContent = translations[currentLang].nav_home;
    homeA.onclick = (e) => { e.preventDefault(); selectCategory('all'); };
    topNav.appendChild(homeA);

    cats.forEach(c => {
      const a = document.createElement('a');
      a.href = `?cat=${encodeURIComponent(c.id)}`;
      a.className = `nav-link ${currentCategory === c.id ? 'active' : ''}`;
      a.textContent = getCatLabel(c);
      a.onclick = (e) => { e.preventDefault(); selectCategory(c.id); };
      topNav.appendChild(a);
    });
  }

  if (selectCat) {
    const prevVal = selectCat.value;
    selectCat.replaceChildren();
    cats.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = `${c.nameAr || c.name} (${c.name})`;
      selectCat.appendChild(opt);
    });
    if (prevVal) selectCat.value = prevVal;
  }
};

window.renderSkeletons = () => {
  const grid = document.getElementById('productGrid');
  if (!grid) return;
  grid.innerHTML = Array(8).fill().map(() => `
    <div class="skeleton-card">
      <div class="skeleton" style="height:145px; width:100%;"></div>
      <div class="skeleton" style="height:16px; width:75%;"></div>
      <div class="skeleton" style="height:14px; width:40%;"></div>
      <div class="skeleton" style="height:36px; width:100%; margin-top:auto;"></div>
    </div>`).join('');
};

window.renderPlatformFilters = () => {
  const container = document.getElementById('platformFiltersContainer');
  const list = document.getElementById('platformFiltersList');
  if (!container || !list) return;
  if (currentCategory === 'games') {
    container.style.display = 'block';
    list.replaceChildren();
    const platformsData = [
      { id: 'all', name: translations[currentLang].filter_all, icon: '' },
      { id: 'steam', name: 'Steam', icon: 'https://upload.wikimedia.org/wikipedia/commons/8/83/Steam_icon_logo.svg' },
      { id: 'epic', name: 'Epic Games', icon: 'https://upload.wikimedia.org/wikipedia/commons/3/31/Epic_Games_logo.svg' },
      { id: 'playstation', name: 'PlayStation', icon: 'https://upload.wikimedia.org/wikipedia/commons/0/00/PlayStation_logo.svg' },
      { id: 'xbox', name: 'Xbox', icon: 'https://upload.wikimedia.org/wikipedia/commons/d/d7/Xbox_logo_%282019%29.svg' },
      { id: 'battlenet', name: 'Battle.net', icon: 'https://upload.wikimedia.org/wikipedia/commons/2/22/Battle.net_Icon.svg' }
    ];
    platformsData.forEach(pf => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `platform-filter-btn ${currentPlatformFilter === pf.id ? 'active' : ''}`;
      if (pf.icon) {
        const img = document.createElement('img');
        img.src = pf.icon;
        img.alt = pf.name;
        btn.appendChild(img);
      }
      btn.appendChild(document.createTextNode(pf.name));
      btn.onclick = () => {
        currentPlatformFilter = pf.id;
        currentPage = 1;
        window.renderPlatformFilters();
        window.renderProducts();
      };
      list.appendChild(btn);
    });
  } else {
    container.style.display = 'none';
    currentPlatformFilter = 'all';
  }
};

const isProductAvailable = (prod) => {
  if (!prod || prod.isActive === false) return false;
  if (prod.variants && prod.variants.length > 0) {
    return prod.variants.some(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0);
  }
  return Boolean(prod.inStock && (prod.stockQuantity === null || prod.stockQuantity === undefined || prod.stockQuantity > 0));
};

const getItemMaxStock = (prod, variantId) => {
  if (!prod) return 0;
  if (variantId && prod.variants && prod.variants.length > 0) {
    const v = prod.variants.find(x => (x.id || x.nameEn) === variantId);
    if (!v) return 0;
    return (v.stockQuantity === null || v.stockQuantity === undefined) ? Infinity : Number(v.stockQuantity);
  }
  return (prod.stockQuantity === null || prod.stockQuantity === undefined) ? Infinity : Number(prod.stockQuantity);
};

const getBundleTargetVariant = (sourceProd, targetProd) => {
  if (!targetProd?.variants?.length) return null;
  if (sourceProd?.bundleTargetVariantId) {
    const chosen = targetProd.variants.find(v => (v.id || v.nameEn) === sourceProd.bundleTargetVariantId);
    if (chosen && (chosen.stockQuantity === null || chosen.stockQuantity === undefined || chosen.stockQuantity > 0)) {
      return chosen;
    }
  }
  return targetProd.variants.find(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0) || targetProd.variants[0];
};

const createProductCardElement = (prod, currency, rate) => {
  const title = currentLang === 'ar' ? (prod.titleAr || prod.title) : (prod.titleEn || prod.title);
  const badge = currentLang === 'ar' ? (prod.badgeAr || prod.badge) : (prod.badgeEn || prod.badge);
  let displayPrice = Number(prod.price || 0);
  if (prod.variants && prod.variants.length > 0) displayPrice = Math.min(...prod.variants.map(v => Number(v.price || 0)));
  const convertedPrice = currency === 'EGP' ? displayPrice.toFixed(0) : (displayPrice / rate).toFixed(2);
  const oldNum = Number(prod.oldPrice || 0);
  const convertedOld = (oldNum > displayPrice)
    ? (currency === 'EGP' ? oldNum.toFixed(0) : (oldNum / rate).toFixed(2))
    : '';

  const hasVariants = Boolean(prod.variants && prod.variants.length > 0);
  const inStock = isProductAvailable(prod);
  const isWished = window.storeState.wishlist.includes(prod.id);
  const discountPercent = (oldNum > displayPrice) ? Math.round(((oldNum - displayPrice) / oldNum) * 100) : 0;
  const hasBundle = Boolean(prod.bundleProductId && prod.bundleDiscount > 0);

  const revStat = reviewsSummaryMap[prod.id];
  const ratingHTML = revStat
    ? `⭐ ${revStat.avg} <span style="color:var(--text-muted); font-weight:normal;">(${revStat.count})</span>`
    : `<span class="product-new-tag">${currentLang === 'ar' ? 'جديد' : 'New'}</span>`;

  const btnIcon = hasVariants
    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="20" y1="21" y2="21"/><line x1="4" x2="20" y1="14" y2="14"/><line x1="4" x2="20" y1="7" y2="7"/><circle cx="10" cy="7" r="2"/><circle cx="16" cy="14" r="2"/><circle cx="8" cy="21" r="2"/></svg>`
    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>`;

  const btnText = inStock
    ? (hasVariants ? translations[currentLang].btn_select_variant : translations[currentLang].btn_add_to_cart)
    : translations[currentLang].out_of_stock;

  const heartSvg = isWished
    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`
    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`;

  const card = document.createElement('article');
  card.className = 'product-card';
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', window.sanitizeText(title, 120));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      if (e.target === card) { e.preventDefault(); window.openProductDetails(prod.id); }
    }
  });
  card.addEventListener('click', (e) => {
    if (e.target.closest('.wishlist-icon-btn') || e.target.closest('.buy-btn')) return;
    window.openProductDetails(prod.id);
  });

  const safeImg = window.safeUrl(prod.imgUrl);
  const statusHtml = inStock
    ? `<span class="product-live-status"><span class="pulse-dot"></span>${translations[currentLang].instant_delivery_badge}</span>`
    : `<span class="product-live-status" style="color:var(--danger);">${translations[currentLang].out_of_stock}</span>`;

  card.innerHTML = `
    <div class="product-card-top">
      <button type="button" class="wishlist-icon-btn ${isWished ? 'active' : ''}" aria-label="${currentLang === 'ar' ? 'المفضلة' : 'Wishlist'}">${heartSvg}</button>
      ${discountPercent > 0 ? `<span class="product-discount-badge">-${discountPercent}%</span>` : ''}
      <div class="product-img" ${safeImg ? `style="--card-img: url('${safeImg}');"` : ''}>
        ${safeImg ? `<img src="${safeImg}" alt="${window.escapeHtml(window.sanitizeText(title, 100))}" loading="lazy" onerror="this.onerror=null; this.src='Bn-max.jpg';">` : window.escapeHtml(window.sanitizeText(prod.imgText || title, 40))}
      </div>
    </div>
    <div class="product-card-body">
      <div>
        ${(badge || prod.platform || hasBundle) ? `
          <div class="product-meta-row">
            ${badge ? `<span class="product-badge">${window.escapeHtml(window.sanitizeText(badge, 32))}</span>` : ''}
            ${prod.platform ? `<span class="product-platform-chip">${window.escapeHtml(window.sanitizeText(prod.platform, 20))}</span>` : ''}
            ${hasBundle ? `<span class="product-bundle-pill">${currentLang === 'ar' ? `باندل -${prod.bundleDiscount}%` : `Bundle -${prod.bundleDiscount}%`}</span>` : ''}
          </div>` : ''}
        <h3 class="product-title">${window.escapeHtml(window.sanitizeText(title, 120))}</h3>
        <div class="product-status-row">
          ${statusHtml}
          <div class="product-rating">${ratingHTML}</div>
        </div>
      </div>
      <div>
        <div class="product-price-box">
          <span class="product-price price-ltr">${convertedPrice} ${currency}</span>
          ${convertedOld ? `<span class="old-price price-ltr">${convertedOld} ${currency}</span>` : ''}
        </div>
        <button type="button" class="buy-btn ${inStock ? '' : 'out-of-stock-badge'}" style="display:flex; align-items:center; justify-content:center; gap:7px;" ${inStock ? '' : 'disabled'}>${inStock ? btnIcon : ''}<span>${btnText}</span></button>
      </div>
    </div>
  `;

  card.querySelector('.wishlist-icon-btn')?.addEventListener('click', (e) => window.toggleWishlist(prod.id, e));
  const actionBtn = card.querySelector('.buy-btn');
  if (actionBtn && inStock) {
    actionBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (hasVariants) window.openProductDetails(prod.id);
      else window.addToCartDirect(prod.id, e);
    });
  }

  return card;
};

const renderStorefrontRows = (activeProducts, currency, rate) => {
  const rowsContainer = document.getElementById('storefrontRowsContainer');
  if (!rowsContainer) return;
  rowsContainer.replaceChildren();

  const arrowSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" class="rtl-flip"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`;

  const addRow = (id, titleText, items, onViewAll) => {
    if (!items.length) return;
    const sec = document.createElement('section');
    sec.className = 'storefront-row-section';

    const hdr = document.createElement('div');
    hdr.className = 'storefront-row-header';
    hdr.innerHTML = `
      <div class="storefront-row-title-wrap">
        <span class="storefront-row-icon">${getCategorySvg(id)}</span>
        <h2 class="storefront-row-title">${window.escapeHtml(titleText)}</h2>
      </div>
      <button type="button" class="view-all-row-btn"><span>${translations[currentLang].view_all}</span>${arrowSvg}</button>
    `;
    hdr.querySelector('.view-all-row-btn').onclick = onViewAll;

    const rowGrid = document.createElement('div');
    rowGrid.className = 'storefront-row-grid';
    items.slice(0, 4).forEach(prod => rowGrid.appendChild(createProductCardElement(prod, currency, rate)));

    sec.appendChild(hdr);
    sec.appendChild(rowGrid);
    rowsContainer.appendChild(sec);
  };

  const featuredItems = activeProducts.filter(p => p.isFeatured);
  const topFeatured = featuredItems.length > 0 ? featuredItems : activeProducts.slice(0, 4);
  addRow('deals', translations[currentLang].best_sellers, topFeatured, () => {
    window.showAllGridMode = true;
    window.renderProducts();
    document.getElementById('catalogHeaderBar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  (window.storeState.categories || []).forEach(c => {
    const catItems = activeProducts.filter(p => p.category === c.id);
    if (!catItems.length) return;
    const label = currentLang === 'ar' ? (c.nameAr || c.name) : (c.name || c.nameAr);
    addRow(c.id, label, catItems, () => {
      currentCategory = c.id;
      currentPlatformFilter = 'all';
      currentPage = 1;
      window.showAllGridMode = false;
      window.renderCategoriesBar();
      window.renderProducts();
      document.getElementById('catalogHeaderBar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
};

const matchesSearchQuery = (prod, q) => {
  if (!q) return true;
  const titleAr = String(prod.titleAr || prod.title || '').toLowerCase();
  const titleEn = String(prod.titleEn || prod.title || '').toLowerCase();
  const descAr = String(prod.descAr || prod.desc || '').toLowerCase();
  const descEn = String(prod.descEn || '').toLowerCase();
  const platform = String(prod.platform || '').toLowerCase();
  const tags = prod.tags ? prod.tags.join(' ').toLowerCase() : '';
  return titleAr.includes(q) || titleEn.includes(q) || descAr.includes(q) || descEn.includes(q) || platform.includes(q) || tags.includes(q);
};

const renderRecentlyViewed = (activeProducts, currency, rate) => {
  const sec = document.getElementById('recentlyViewedSection');
  const grid = document.getElementById('recentlyViewedGrid');
  if (!sec || !grid) return;
  const recentIds = getRecentlyViewedIds();
  const items = recentIds
    .map(id => activeProducts.find(p => p.id === id))
    .filter(Boolean)
    .slice(0, 4);
  if (!items.length) {
    sec.style.display = 'none';
    grid.replaceChildren();
    return;
  }
  grid.replaceChildren();
  items.forEach(p => grid.appendChild(createProductCardElement(p, currency, rate)));
  sec.style.display = 'flex';
};

window.renderProducts = () => {
  const grid = document.getElementById('productGrid');
  const rowsContainer = document.getElementById('storefrontRowsContainer');
  const currencySelect = document.getElementById('currencySelect');
  const searchInput = document.getElementById('searchInput');
  const sortSelect = document.getElementById('sortSelect');
  const paginationControls = document.getElementById('paginationControls');
  const catalogHeaderBar = document.getElementById('catalogHeaderBar');
  const catalogTitleEl = document.getElementById('catalogSectionTitle');
  const catalogSubEl = document.getElementById('catalogSectionSubtitle');
  if (!grid || !currencySelect) return;

  if (!isDataLoaded) {
    if (rowsContainer) rowsContainer.style.display = 'none';
    grid.style.display = 'grid';
    window.renderSkeletons();
    return;
  }
  window.renderPlatformFilters();

  const currency = currencySelect.value;
  const rate = currency === 'EGP' ? 1 : (window.storeState.rates[currency] || 1);
  const searchVal = searchInput?.value.trim().toLowerCase() || '';
  const sortVal = sortSelect?.value || 'default';

  const activeProducts = window.storeState.products.filter(p => p.isActive !== false);

  const isStorefrontMode = Boolean(
    rowsContainer &&
    currentCategory === 'all' &&
    !searchVal &&
    sortVal === 'default' &&
    currentPage === 1 &&
    !window.showAllGridMode
  );

  if (catalogHeaderBar) catalogHeaderBar.classList.toggle('storefront-compact', isStorefrontMode);
  renderRecentlyViewed(activeProducts, currency, rate);

  if (catalogTitleEl && catalogSubEl) {
    if (currentCategory === 'all') {
      catalogTitleEl.textContent = translations[currentLang].best_sellers;
      catalogSubEl.textContent = translations[currentLang].best_sellers_sub;
    } else if (currentCategory === 'bundles') {
      catalogTitleEl.textContent = translations[currentLang].nav_bundles;
      catalogSubEl.textContent = '';
    } else {
      const catObj = (window.storeState.categories || []).find(c => c.id === currentCategory);
      catalogTitleEl.textContent = catObj ? (currentLang === 'ar' ? (catObj.nameAr || catObj.name) : catObj.name) : currentCategory;
      catalogSubEl.textContent = '';
    }
  }

  if (isStorefrontMode) {
    rowsContainer.style.display = 'flex';
    grid.style.display = 'none';
    if (paginationControls) paginationControls.innerHTML = '';
    renderStorefrontRows(activeProducts, currency, rate);
    return;
  }

  if (rowsContainer) rowsContainer.style.display = 'none';
  grid.style.display = 'grid';

  const filtered = activeProducts.filter(prod => {
    if (currentCategory === 'bundles') {
      if (!(prod.bundleProductId && prod.bundleDiscount > 0)) return false;
    } else if (currentCategory !== 'all' && prod.category !== currentCategory) {
      return false;
    }
    if (currentCategory === 'games' && currentPlatformFilter !== 'all' && prod.platform !== currentPlatformFilter) return false;
    return matchesSearchQuery(prod, searchVal);
  });

  filtered.sort((a, b) => {
    if (sortVal === 'default') {
      if (a.isFeatured && !b.isFeatured) return -1;
      if (!a.isFeatured && b.isFeatured) return 1;
      return 0;
    }
    const pA = (a.variants && a.variants.length > 0) ? Math.min(...a.variants.map(v => v.price)) : a.price;
    const pB = (b.variants && b.variants.length > 0) ? Math.min(...b.variants.map(v => v.price)) : b.price;
    if (sortVal === 'price_asc') return pA - pB;
    if (sortVal === 'price_desc') return pB - pA;
    return 0;
  });

  const totalPages = Math.ceil(filtered.length / itemsPerPage);
  if (currentPage > totalPages && totalPages > 0) currentPage = 1;
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedItems = filtered.slice(startIndex, startIndex + itemsPerPage);

  grid.replaceChildren();
  if (!paginatedItems.length) {
    grid.innerHTML = `<div class="empty-products-msg"><div style="font-size:36px; margin-bottom:8px;">🔍</div><p>${translations[currentLang].no_products}</p></div>`;
    if (paginationControls) paginationControls.innerHTML = '';
    return;
  }

  paginatedItems.forEach(prod => grid.appendChild(createProductCardElement(prod, currency, rate)));

  if (paginationControls) {
    paginationControls.replaceChildren();
    if (totalPages > 1) {
      for (let i = 1; i <= totalPages; i++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = i;
        if (i === currentPage) btn.className = 'active-page';
        btn.onclick = () => {
          currentPage = i;
          window.navigate('home', null, true);
          window.scrollTo({ top: document.getElementById('productGrid').offsetTop - 90, behavior: 'smooth' });
          window.renderProducts();
        };
        paginationControls.appendChild(btn);
      }
    }
  }
};

window.toggleWishlist = (prodId, event) => {
  if (event) event.stopPropagation();
  if (!currentUserProfile) {
    document.getElementById('loginBtnNav')?.click();
    return window.showToast(t('يجب تسجيل الدخول لإضافة المنتجات للمفضلة!', 'Please sign in to add items to your wishlist!'), 'error');
  }
  let wl = window.storeState.wishlist || [];
  if (wl.includes(prodId)) {
    wl = wl.filter(id => id !== prodId);
    window.showToast(t('تمت الإزالة من المفضلة 💔', 'Removed from wishlist 💔'), 'normal');
  } else {
    if (wl.length >= 100) {
      return window.showToast(t('وصلت للحد الأقصى للمفضلة (100 منتج)!', 'Wishlist limit reached (100 items)!'), 'error');
    }
    wl = [...wl, prodId];
    window.showToast(t('تمت الإضافة للمفضلة ❤️', 'Added to wishlist ❤️'), 'success');
  }
  window.storeState.wishlist = wl;
  localStorage.setItem('bn_wishlist', JSON.stringify(wl));
  window.renderProducts();
  window.updateDetailWishlistBtn();
  if (document.getElementById('userWishlistSection')?.style.display === 'block') window.renderUserWishlist();
  updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'users', currentUserProfile.uid), {
    wishlist: wl,
    updatedAt: serverTimestamp()
  }).catch(() => {});
};

window.updateDetailWishlistBtn = () => {
  const btn = document.getElementById('toggleWishlistBtn');
  if (!btn || !window.currentProductId) return;
  const isWished = window.storeState.wishlist.includes(window.currentProductId);
  btn.textContent = isWished ? '❤️' : '🤍';
  btn.style.color = isWished ? 'var(--danger)' : 'var(--text-main)';
  btn.style.borderColor = isWished ? 'var(--danger)' : 'var(--border-color)';
};

window.loadProductReviews = (prodId) => {
  const addReviewBox = document.getElementById('addReviewBox');
  if (addReviewBox) {
    let hasCompletedOrder = false;
    if (currentUserProfile && window.storeState.orders) {
      hasCompletedOrder = window.storeState.orders.some(o => o.uid === currentUserProfile.uid && o.status === 'completed' && (o.productIds?.includes(prodId) || o.productId === prodId));
    }
    addReviewBox.style.display = (hasCompletedOrder || window.checkIsAdmin()) ? 'block' : 'none';
  }
  const list = document.getElementById('productReviewsList');
  if (!list) return;
  list.replaceChildren();
  const revs = (window.storeState.reviews || [])
    .filter(r => r.productId === prodId)
    .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

  const detailBadge = document.getElementById('detailBadge');
  if (revs.length > 0 && detailBadge && (!detailBadge.textContent || detailBadge.dataset.isAutoRating === '1')) {
    const avgRating = (revs.reduce((sum, r) => sum + (Number(r.rating) || 5), 0) / revs.length).toFixed(1);
    detailBadge.textContent = `⭐ ${avgRating} (${revs.length})`;
    detailBadge.dataset.isAutoRating = '1';
    detailBadge.style.display = 'inline-block';
  } else if (revs.length === 0 && detailBadge && detailBadge.dataset.isAutoRating === '1') {
    detailBadge.textContent = '';
    delete detailBadge.dataset.isAutoRating;
    detailBadge.style.display = 'none';
  }

  if (!revs.length) {
    list.innerHTML = `<p style="color: var(--text-muted); font-size: 13px;">${t('لا توجد تقييمات لهذا المنتج حتى الآن.', 'No reviews for this product yet.')}</p>`;
    return;
  }

  revs.forEach(r => {
    const item = document.createElement('div');
    item.style.cssText = 'background: var(--surface-1); border: 1px solid var(--border-color); padding: 14px; border-radius: 10px; margin-bottom: 10px; font-size: 13.5px; position: relative;';
    const verifiedTag = r.verifiedBuyer ? `<span style="font-size:10.5px; background:rgba(16,185,129,0.14); color:var(--success); padding:2px 7px; border-radius:99px; margin-inline-start:6px; font-weight:700;">✓ ${t('مشترٍ موثق', 'Verified')}</span>` : '';
    item.innerHTML = `
      <div style="display:flex; justify-content:space-between; margin-bottom:6px; gap:10px; flex-wrap:wrap;">
        <strong style="color:var(--accent-neon);">${window.escapeHtml(window.sanitizeText(r.userName || t('مستخدم', 'User')))}${verifiedTag} <span style="font-size:11px; color:var(--text-muted); font-weight:normal;">- ${window.formatDate(r.createdAt)}</span></strong>
        <span>${'⭐'.repeat(Math.min(5, Math.max(1, Number(r.rating) || 5)))}</span>
      </div>
      <p style="color: var(--text-main); line-height: 1.6;">${window.escapeHtml(window.sanitizeText(r.comment))}</p>
    `;
    if (window.checkIsAdmin()) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'delete-btn';
      delBtn.style.cssText = 'margin-top:8px; padding:4px 10px; font-size:11px;';
      delBtn.textContent = 'حذف 🗑️';
      delBtn.onclick = () => window.deleteReview(r.id);
      item.appendChild(delBtn);
    }
    list.appendChild(item);
  });
};

window.deleteReview = async (reviewId) => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح', 'error');
  const confirmed = await window.showConfirmDialog('هل أنت متأكد من حذف هذا التقييم نهائياً؟', 'حذف التقييم');
  if (!confirmed) return;
  try {
    await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'reviews', reviewId));
    window.showToast('تم حذف التقييم بنجاح', 'success');
  } catch (e) {
    window.showToast('فشل حذف التقييم', 'error');
  }
};

window.updateMainDisplay = (index) => {
  currentGalleryIndex = index;
  const item = currentGalleryItems[index];
  if (!item) return;
  const mainImg = document.getElementById('detailMainImage');
  const trailerBox = document.getElementById('trailerContainer');
  document.querySelectorAll('.gallery-thumb').forEach((thumb, i) => thumb.classList.toggle('active-thumb', i === index));
  if (item.type === 'youtube') {
    mainImg.style.display = 'none';
    trailerBox.style.display = 'block';
    const nextUrl = window.safeUrl(item.url);
    if (trailerBox.dataset.activeUrl !== nextUrl) {
      trailerBox.dataset.activeUrl = nextUrl;
      trailerBox.innerHTML = `<iframe src="${nextUrl}?autoplay=1&mute=1&rel=0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    }
  } else {
    trailerBox.style.display = 'none';
    trailerBox.dataset.activeUrl = '';
    trailerBox.innerHTML = '';
    mainImg.style.display = 'block';
    mainImg.onerror = () => {
      mainImg.onerror = null;
      mainImg.src = 'Bn-max.jpg';
    };
    mainImg.src = window.safeUrl(item.url, 'Bn-max.jpg');
  }
};

document.getElementById('prevGalleryBtn')?.addEventListener('click', () => {
  if (currentGalleryItems.length > 1) {
    const newIdx = currentGalleryIndex - 1 < 0 ? currentGalleryItems.length - 1 : currentGalleryIndex - 1;
    window.updateMainDisplay(newIdx);
  }
});
document.getElementById('nextGalleryBtn')?.addEventListener('click', () => {
  if (currentGalleryItems.length > 1) {
    window.updateMainDisplay((currentGalleryIndex + 1) % currentGalleryItems.length);
  }
});
document.getElementById('detailMainImage')?.addEventListener('click', () => {
  const item = currentGalleryItems[currentGalleryIndex];
  if (item && item.type === 'image') {
    document.getElementById('lightboxImg').src = window.safeUrl(item.url);
    document.getElementById('lightboxModal').style.display = 'flex';
  }
});

const parseYouTubeId = (url) => {
  if (!url) return '';
  let videoId = '';
  if (url.includes('youtu.be/')) videoId = url.split('youtu.be/')[1]?.split('?')[0]?.split('&')[0];
  else if (url.includes('youtube.com/embed/')) videoId = url.split('youtube.com/embed/')[1]?.split('?')[0]?.split('&')[0];
  else if (url.includes('youtube.com/shorts/')) videoId = url.split('youtube.com/shorts/')[1]?.split('?')[0]?.split('&')[0];
  else if (url.includes('watch?v=')) videoId = url.split('watch?v=')[1]?.split('&')[0];
  return videoId ? `https://www.youtube-nocookie.com/embed/${videoId.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
};

window.openProductDetails = (id, pushState = true) => {
  const prod = window.storeState.products.find(p => p.id === id);
  if (!prod) return;
  const isSameProductRefresh = !pushState && window.currentProductId === id;
  const prevVariantId = isSameProductRefresh && window.currentSelectedVariant
    ? (window.currentSelectedVariant.id || window.currentSelectedVariant.nameEn || null)
    : null;
  const prevQty = isSameProductRefresh ? Math.max(1, Number(window.detailSelectedQty) || 1) : 1;
  const prevGalIdx = isSameProductRefresh ? currentGalleryIndex : 0;

  window.currentProductId = id;
  window.currentSelectedVariant = null;
  window.detailSelectedQty = prevQty;
  const qtyValEl = document.getElementById('detailQtyVal');
  if (qtyValEl) qtyValEl.textContent = String(prevQty);
  window.updateDetailWishlistBtn();
  recordRecentlyViewed(id);

  const title = currentLang === 'ar' ? (prod.titleAr || prod.title) : (prod.titleEn || prod.title);
  const desc = currentLang === 'ar' ? (prod.descAr || prod.desc) : (prod.descEn || prod.desc);
  const badge = currentLang === 'ar' ? (prod.badgeAr || prod.badge) : (prod.badgeEn || prod.badge);
  const inStock = isProductAvailable(prod);

  const breadcrumb = document.getElementById('detailBreadcrumb');
  if (breadcrumb) {
    const catObj = (window.storeState.categories || []).find(c => c.id === prod.category);
    const catLabel = catObj ? (currentLang === 'ar' ? (catObj.nameAr || catObj.name) : catObj.name) : (prod.category || '');
    breadcrumb.replaceChildren();
    const homeLink = document.createElement('a');
    homeLink.href = '?';
    homeLink.textContent = translations[currentLang].nav_home;
    homeLink.onclick = (e) => { e.preventDefault(); currentCategory = 'all'; window.showAllGridMode = false; window.renderCategoriesBar(); window.renderProducts(); window.navigate('home'); };
    breadcrumb.appendChild(homeLink);

    if (catLabel) {
      breadcrumb.appendChild(document.createTextNode(' / '));
      const catLink = document.createElement('a');
      catLink.href = `?cat=${encodeURIComponent(prod.category)}`;
      catLink.textContent = catLabel;
      catLink.onclick = (e) => { e.preventDefault(); currentCategory = prod.category; window.renderCategoriesBar(); window.renderProducts(); window.navigate('home'); };
      breadcrumb.appendChild(catLink);
    }
    breadcrumb.appendChild(document.createTextNode(` / ${window.sanitizeText(title, 60)}`));
  }

  const schemaScript = document.getElementById('dynamicProductSchema');
  if (schemaScript) {
    const prodPrice = (prod.variants && prod.variants.length > 0) ? Math.min(...prod.variants.map(v => v.price)) : prod.price;
    schemaScript.textContent = JSON.stringify({
      "@context": "https://schema.org/",
      "@type": "Product",
      "name": title,
      "image": window.safeUrl(prod.imgUrl, "https://bn-max.com/Bn-max.jpg"),
      "description": desc || "متجر BN MAX للخدمات الرقمية وشحن الألعاب",
      "offers": {
        "@type": "Offer",
        "priceCurrency": "EGP",
        "price": prodPrice,
        "availability": inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
        "url": `https://bn-max.com/?product=${prod.id}`
      }
    });
  }

  const currency = document.getElementById('currencySelect').value;
  const rate = currency === 'EGP' ? 1 : (window.storeState.rates[currency] || 1);

  document.getElementById('detailTitle').textContent = title;
  const detailBadgeEl = document.getElementById('detailBadge');
  if (detailBadgeEl) {
    detailBadgeEl.dataset.isAutoRating = badge ? '0' : '1';
    detailBadgeEl.textContent = badge || '';
    detailBadgeEl.style.display = badge ? 'inline-block' : 'none';
  }

  currentGalleryItems = [];
  if (prod.trailerUrl) {
    const parsedEmbed = parseYouTubeId(prod.trailerUrl);
    if (parsedEmbed) currentGalleryItems.push({ type: 'youtube', url: parsedEmbed });
  }
  const safeBanner = window.safeUrl(prod.bannerUrl);
  const safeCover = window.safeUrl(prod.imgUrl);
  if (safeBanner) currentGalleryItems.push({ type: 'image', url: safeBanner });
  if (safeCover) currentGalleryItems.push({ type: 'image', url: safeCover });
  if (prod.gallery && Array.isArray(prod.gallery)) {
    prod.gallery.forEach(img => {
      const safeGal = window.safeUrl(img);
      if (safeGal) currentGalleryItems.push({ type: 'image', url: safeGal });
    });
  }
  currentGalleryItems = currentGalleryItems.filter((item, index, self) => index === self.findIndex((t) => t.url === item.url));
  if (currentGalleryItems.length === 0) {
    currentGalleryItems.push({ type: 'image', url: 'Bn-max.jpg' });
  }

  const galleryBox = document.getElementById('detailImageGallery');
  const prevBtn = document.getElementById('prevGalleryBtn');
  const nextBtn = document.getElementById('nextGalleryBtn');
  if (galleryBox) {
    galleryBox.replaceChildren();
    if (currentGalleryItems.length > 1) {
      prevBtn.style.display = 'flex';
      nextBtn.style.display = 'flex';
      currentGalleryItems.forEach((item, idx) => {
        const thumb = document.createElement('div');
        thumb.className = 'gallery-thumb';
        thumb.style.position = 'relative';
        let thumbSrc = window.safeUrl(item.url, 'Bn-max.jpg');
        if (item.type === 'youtube') {
          const videoId = item.url.split('/embed/')[1];
          thumbSrc = videoId ? `https://img.youtube.com/vi/${videoId}/hqdefault.jpg` : thumbSrc;
          thumb.innerHTML = `<img src="${thumbSrc}" style="width:100%; height:100%; object-fit:cover; border-radius:6px;"><div style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(0,0,0,0.4);"><span style="color:#ff0000; font-size:20px;">▶</span></div>`;
        } else {
          thumb.innerHTML = `<img src="${thumbSrc}" style="width:100%; height:100%; object-fit:cover; border-radius:6px;" onerror="this.onerror=null; this.src='Bn-max.jpg';">`;
        }
        thumb.onclick = () => window.updateMainDisplay(idx);
        galleryBox.appendChild(thumb);
      });
    } else {
      prevBtn.style.display = 'none';
      nextBtn.style.display = 'none';
    }
    const startIdx = (prevGalIdx >= 0 && prevGalIdx < currentGalleryItems.length) ? prevGalIdx : 0;
    window.updateMainDisplay(startIdx);
  }

  const variantsContainer = document.getElementById('detailVariantsContainer');
  const variantsList = document.getElementById('detailVariants');
  const addBtn = document.getElementById('detailAddToCartBtn');
  const buyNowBtn = document.getElementById('detailBuyNowBtn');

  let currentDisplayPrice = (prod.variants && prod.variants.length > 0)
    ? Math.min(...prod.variants.map(v => Number(v.price || 0)))
    : Number(prod.price || 0);

  window.renderBundleOfferBox = (product) => {
    const bundleBox = document.getElementById('detailBundleContainer');
    if (!bundleBox) return;
    if (product.bundleProductId && product.bundleDiscount > 0 && isProductAvailable(product)) {
      const bundleTargetProd = window.storeState.products.find(x => x.id === product.bundleProductId && isProductAvailable(x));
      if (bundleTargetProd) {
        const targetTitle = currentLang === 'ar' ? (bundleTargetProd.titleAr || bundleTargetProd.title) : (bundleTargetProd.titleEn || bundleTargetProd.title);
        const defaultAvailVar1 = (product.variants && product.variants.length > 0)
          ? (product.variants.find(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0) || product.variants[0])
          : null;
        const activeVar1 = window.currentSelectedVariant || defaultAvailVar1;
        const basePrice = activeVar1 ? activeVar1.price : product.price;
        const availVar2 = getBundleTargetVariant(product, bundleTargetProd);
        const targetPrice = availVar2 ? availVar2.price : bundleTargetProd.price;
        const combinedOriginal = basePrice + targetPrice;
        const combinedFinal = combinedOriginal - (combinedOriginal * (product.bundleDiscount / 100));
        const convOrig = currency === 'EGP' ? combinedOriginal.toFixed(0) : (combinedOriginal / rate).toFixed(2);
        const convFinal = currency === 'EGP' ? combinedFinal.toFixed(0) : (combinedFinal / rate).toFixed(2);

        bundleBox.style.display = 'block';
        bundleBox.innerHTML = `
          <div class="bundle-header">
            <span style="font-size: 13px; font-weight: bold; color: var(--text-main);">🎁 ${currentLang === 'ar' ? 'عرض التوفير الثنائي (Bundle Deal)' : 'Bundle Deal'}</span>
            <span class="bundle-badge-tag">${currentLang === 'ar' ? `وفر ${product.bundleDiscount}%` : `Save ${product.bundleDiscount}%`}</span>
          </div>
          <div class="bundle-items-row">
            <div class="bundle-prod-mini">
              <img src="${window.safeUrl(product.imgUrl, 'Bn-max.jpg')}" alt="1">
              <span class="bundle-prod-mini-title">${window.escapeHtml(window.sanitizeText(title))} ${activeVar1 ? '(' + window.escapeHtml(window.sanitizeText(currentLang === 'ar' ? (activeVar1.nameAr || activeVar1.nameEn) : (activeVar1.nameEn || activeVar1.nameAr))) + ')' : ''}</span>
            </div>
            <span class="bundle-plus-sign">+</span>
            <div class="bundle-prod-mini bundle-target-link" style="cursor:pointer;">
              <img src="${window.safeUrl(bundleTargetProd.imgUrl, 'Bn-max.jpg')}" alt="2">
              <span class="bundle-prod-mini-title" style="color:var(--accent-neon); text-decoration:underline;">${window.escapeHtml(window.sanitizeText(targetTitle))} ${availVar2 ? '(' + window.escapeHtml(window.sanitizeText(currentLang === 'ar' ? (availVar2.nameAr || availVar2.nameEn) : (availVar2.nameEn || availVar2.nameAr))) + ')' : ''}</span>
            </div>
          </div>
          <div class="bundle-footer-row">
            <div style="display:flex; align-items:baseline; gap:10px; flex-wrap:wrap;">
              <span class="price-ltr" style="font-size: 18px; font-weight: 800; color: var(--accent-neon);">${convFinal} ${currency}</span>
              <span class="price-ltr" style="font-size: 12px; color: var(--text-muted); text-decoration: line-through;">${convOrig} ${currency}</span>
            </div>
            <button type="button" class="submit-btn bundle-add-btn" style="padding: 8px 16px; font-size: 12px;">${currentLang === 'ar' ? 'أضف العرض للسلة' : 'Add Bundle'}</button>
          </div>
        `;
        bundleBox.querySelector('.bundle-target-link')?.addEventListener('click', () => window.openProductDetails(bundleTargetProd.id));
        bundleBox.querySelector('.bundle-add-btn')?.addEventListener('click', () => window.addBundleToCart(product.id, bundleTargetProd.id, product.bundleDiscount));
        return;
      }
    }
    bundleBox.style.display = 'none';
  };

  if (prod.variants && prod.variants.length > 0) {
    variantsContainer.style.display = 'block';
    variantsList.replaceChildren();
    if (buyNowBtn) buyNowBtn.style.display = 'flex';

    const selectVariantOption = (v, btnEl) => {
      document.querySelectorAll('.variant-btn').forEach(b => b.classList.remove('active'));
      btnEl.classList.add('active');
      window.currentSelectedVariant = v;
      const vPrice = currency === 'EGP' ? v.price.toFixed(0) : (v.price / rate).toFixed(2);
      document.getElementById('detailPrice').textContent = `${vPrice} ${currency}`;
      const stickyPriceEl = document.getElementById('stickyBarPrice');
      if (stickyPriceEl) stickyPriceEl.textContent = `${vPrice} ${currency}`;
      const vOld = v.oldPrice && v.oldPrice > v.price ? (currency === 'EGP' ? v.oldPrice.toFixed(0) : (v.oldPrice / rate).toFixed(2)) : '';
      document.getElementById('detailOldPrice').textContent = vOld ? `${vOld} ${currency}` : '';
      const stockEl = document.getElementById('detailStock');
      if (stockEl) {
        stockEl.textContent = (v.stockQuantity !== null && v.stockQuantity !== undefined) ? `${v.stockQuantity} ${translations[currentLang].piece}` : translations[currentLang].available;
        stockEl.style.color = 'var(--success)';
      }
      const varMax = (v.stockQuantity !== null && v.stockQuantity !== undefined) ? Number(v.stockQuantity) : Infinity;
      if (window.detailSelectedQty > varMax) {
        window.detailSelectedQty = Math.max(1, varMax);
        const qEl = document.getElementById('detailQtyVal');
        if (qEl) qEl.textContent = String(window.detailSelectedQty);
      }
      if (addBtn) {
        addBtn.textContent = translations[currentLang].btn_add_to_cart;
        addBtn.classList.remove('requires-variant', 'shake-alert');
      }
      if (buyNowBtn) buyNowBtn.classList.remove('requires-variant', 'shake-alert');
      if (prod.bundleProductId && prod.bundleDiscount > 0) window.renderBundleOfferBox(prod);
    };

    let firstAvailableBtn = null;
    let firstAvailableVar = null;
    let matchedPrevBtn = null;
    let matchedPrevVar = null;

    prod.variants.forEach((v) => {
      const vInStock = v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0;
      const vBtnPrice = currency === 'EGP' ? Number(v.price || 0).toFixed(0) : (Number(v.price || 0) / rate).toFixed(2);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'variant-btn';
      btn.innerHTML = `<span>${window.escapeHtml(currentLang === 'ar' ? (v.nameAr || v.nameEn) : (v.nameEn || v.nameAr))}</span><span class="variant-btn-price">${vBtnPrice} ${currency}</span>`;
      if (!vInStock) {
        btn.style.opacity = '0.45';
        btn.style.textDecoration = 'line-through';
        btn.disabled = true;
        btn.title = translations[currentLang].out_of_stock;
      } else {
        if (!firstAvailableBtn) { firstAvailableBtn = btn; firstAvailableVar = v; }
        if (prevVariantId && (v.id || v.nameEn) === prevVariantId) {
          matchedPrevBtn = btn;
          matchedPrevVar = v;
        }
        btn.onclick = () => selectVariantOption(v, btn);
      }
      variantsList.appendChild(btn);
    });

    if (matchedPrevBtn && matchedPrevVar) {
      selectVariantOption(matchedPrevVar, matchedPrevBtn);
    } else if (firstAvailableBtn && firstAvailableVar) {
      selectVariantOption(firstAvailableVar, firstAvailableBtn);
    } else {
      const convertedPrice = currency === 'EGP' ? currentDisplayPrice.toFixed(0) : (currentDisplayPrice / rate).toFixed(2);
      document.getElementById('detailPrice').textContent = `${convertedPrice} ${currency}`;
      document.getElementById('detailOldPrice').textContent = '';
      const stickyPriceEl = document.getElementById('stickyBarPrice');
      if (stickyPriceEl) stickyPriceEl.textContent = `${convertedPrice} ${currency}`;
    }
  } else {
    variantsContainer.style.display = 'none';
    if (addBtn) addBtn.classList.remove('requires-variant');
    if (buyNowBtn) {
      buyNowBtn.style.display = 'flex';
      buyNowBtn.classList.remove('requires-variant');
    }
    const convertedPrice = currency === 'EGP' ? currentDisplayPrice.toFixed(0) : (currentDisplayPrice / rate).toFixed(2);
    const convertedOld = (prod.oldPrice && prod.oldPrice > currentDisplayPrice)
      ? (currency === 'EGP' ? prod.oldPrice.toFixed(0) : (prod.oldPrice / rate).toFixed(2))
      : '';
    document.getElementById('detailPrice').textContent = `${convertedPrice} ${currency}`;
    document.getElementById('detailOldPrice').textContent = convertedOld ? `${convertedOld} ${currency}` : '';
    const stickyPriceEl = document.getElementById('stickyBarPrice');
    if (stickyPriceEl) stickyPriceEl.textContent = `${convertedPrice} ${currency}`;
  }

  window.renderBundleOfferBox(prod);

  const platformDiv = document.getElementById('detailPlatform');
  const platformLogo = document.getElementById('detailPlatformLogo');
  const platformName = document.getElementById('detailPlatformName');
  const platformsData = {
    steam: { name: 'Steam', icon: 'https://upload.wikimedia.org/wikipedia/commons/8/83/Steam_icon_logo.svg' },
    epic: { name: 'Epic Games', icon: 'https://upload.wikimedia.org/wikipedia/commons/3/31/Epic_Games_logo.svg' },
    playstation: { name: 'PlayStation', icon: 'https://upload.wikimedia.org/wikipedia/commons/0/00/PlayStation_logo.svg' },
    xbox: { name: 'Xbox', icon: 'https://upload.wikimedia.org/wikipedia/commons/d/d7/Xbox_logo_%282019%29.svg' },
    nintendo: { name: 'Nintendo', icon: 'https://upload.wikimedia.org/wikipedia/commons/0/0d/Nintendo.svg' },
    ubisoft: { name: 'Ubisoft', icon: 'https://upload.wikimedia.org/wikipedia/commons/7/78/Ubisoft_logo.svg' },
    ea: { name: 'EA App', icon: 'https://upload.wikimedia.org/wikipedia/commons/0/0d/Electronic-Arts-Logo.svg' },
    battlenet: { name: 'Battle.net', icon: 'https://upload.wikimedia.org/wikipedia/commons/2/22/Battle.net_Icon.svg' }
  };
  if (prod.platform && platformsData[prod.platform] && prod.category === 'games') {
    platformDiv.style.display = 'flex';
    platformLogo.src = platformsData[prod.platform].icon;
    platformName.textContent = platformsData[prod.platform].name;
  } else {
    platformDiv.style.display = 'none';
  }

  const quickInfoBox = document.getElementById('detailQuickInfo');
  if (prod.quickInfo && (prod.quickInfo.accountAr || prod.quickInfo.accountEn || prod.quickInfo.warrantyAr || prod.quickInfo.warrantyEn || prod.quickInfo.regionAr || prod.quickInfo.regionEn)) {
    quickInfoBox.style.display = 'flex';
    document.getElementById('qiAccountVal').textContent = currentLang === 'ar' ? (prod.quickInfo.accountAr || '-') : (prod.quickInfo.accountEn || '-');
    document.getElementById('qiWarrantyVal').textContent = currentLang === 'ar' ? (prod.quickInfo.warrantyAr || '-') : (prod.quickInfo.warrantyEn || '-');
    document.getElementById('qiRegionVal').textContent = currentLang === 'ar' ? (prod.quickInfo.regionAr || '-') : (prod.quickInfo.regionEn || '-');
  } else {
    quickInfoBox.style.display = 'none';
  }

  const deliveryBadge = document.getElementById('detailDeliveryBadge');
  if (deliveryBadge) {
    if (prod.deliveryTime) {
      deliveryBadge.textContent = `⏳ ${window.sanitizeText(prod.deliveryTime)}`;
      deliveryBadge.style.display = 'inline-flex';
    } else {
      deliveryBadge.style.display = 'none';
    }
  }

  const reqContainer = document.getElementById('detailRequirementsContainer');
  const reqContent = document.getElementById('detailRequirementsContent');
  const reqText = currentLang === 'ar' ? prod.reqAr : (prod.reqEn || prod.reqAr);
  if (prod.category === 'games' && reqText) {
    reqContainer.style.display = 'block';
    reqContent.innerHTML = linkify(reqText).replace(/\n/g, '<br>');
  } else {
    reqContainer.style.display = 'none';
  }

  const descContainer = document.getElementById('detailDescContainer');
  if (descContainer) {
    descContainer.replaceChildren();
    const descLines = (desc || '').split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
    if (descLines.length > 1 || (descLines.length === 1 && descLines[0].startsWith('-'))) {
      const ul = document.createElement('ul');
      ul.style.cssText = 'padding-inline-start: 20px; line-height: 1.8; color: var(--text-main);';
      descLines.forEach(line => {
        const li = document.createElement('li');
        li.innerHTML = linkify(line.replace(/^[-*•]\s*/, ''));
        ul.appendChild(li);
      });
      descContainer.appendChild(ul);
    } else {
      const p = document.createElement('p');
      p.innerHTML = linkify(desc || '');
      descContainer.appendChild(p);
    }
  }

  const faqContainer = document.getElementById('detailFaqContainer');
  const faqList = document.getElementById('detailFaqList');
  if (prod.faqText && prod.faqText.trim()) {
    faqList.replaceChildren();
    const blocks = prod.faqText.trim().split(/\n\n+/);
    let faqCount = 0;
    blocks.forEach(block => {
      const lines = block.split('\n').filter(l => l.trim());
      if (lines.length >= 2) {
        const q = lines[0].replace(/^(سؤال|س|Q):\s*/i, '');
        const a = lines.slice(1).map(l => linkify(l.replace(/^(إجابة|ج|جواب|A):\s*/i, ''))).join('<br>');
        const item = document.createElement('div');
        item.className = 'faq-item';
        item.innerHTML = `<button type="button" class="faq-question"><span>${window.escapeHtml(window.sanitizeText(q))}</span><span>+</span></button><div class="faq-answer">${a}</div>`;
        const qBtn = item.querySelector('.faq-question');
        qBtn.onclick = () => { qBtn.classList.toggle('active'); qBtn.nextElementSibling.classList.toggle('open'); };
        faqList.appendChild(item);
        faqCount += 1;
      }
    });
    if (faqCount === 0) {
      const item = document.createElement('div');
      item.className = 'faq-item';
      const fallbackHtml = prod.faqText.trim().split('\n').filter(l => l.trim()).map(l => linkify(l)).join('<br>');
      item.innerHTML = `<div class="faq-answer open" style="display:block; padding:12px;">${fallbackHtml}</div>`;
      faqList.appendChild(item);
    }
    faqContainer.style.display = 'block';
  } else {
    faqContainer.style.display = 'none';
  }

  const relatedGrid = document.getElementById('relatedProductsGrid');
  const relatedWrapper = document.getElementById('relatedSectionWrapper');
  if (relatedGrid && relatedWrapper) {
    const related = window.storeState.products.filter(p => p.id !== prod.id && p.category === prod.category && p.isActive !== false).slice(0, 4);
    if (related.length > 0) {
      relatedWrapper.style.display = 'block';
      relatedGrid.replaceChildren();
      related.forEach(rProd => relatedGrid.appendChild(createProductCardElement(rProd, currency, rate)));
    } else {
      relatedWrapper.style.display = 'none';
    }
  }

  const stockEl = document.getElementById('detailStock');
  const qtyRow = document.getElementById('detailQtyRow');
  if (stockEl && addBtn && buyNowBtn) {
    if (inStock) {
      let qtyText = translations[currentLang].available;
      if (window.currentSelectedVariant && window.currentSelectedVariant.stockQuantity !== null && window.currentSelectedVariant.stockQuantity !== undefined) {
        qtyText = `${window.currentSelectedVariant.stockQuantity} ${translations[currentLang].piece}`;
      } else if (!window.currentSelectedVariant && prod.stockQuantity !== null && prod.stockQuantity !== undefined) {
        qtyText = `${prod.stockQuantity} ${translations[currentLang].piece}`;
      }
      stockEl.textContent = qtyText;
      stockEl.style.color = 'var(--success)';
      if (qtyRow) qtyRow.style.display = 'flex';
      addBtn.disabled = false;
      buyNowBtn.disabled = false;
      addBtn.textContent = translations[currentLang].btn_add_to_cart;
      addBtn.classList.remove('out-of-stock-badge');
      buyNowBtn.classList.remove('out-of-stock-badge');
    } else {
      stockEl.textContent = translations[currentLang].out_of_stock;
      stockEl.style.color = 'var(--danger)';
      if (qtyRow) qtyRow.style.display = 'none';
      addBtn.textContent = translations[currentLang].out_of_stock;
      addBtn.disabled = true;
      addBtn.classList.add('out-of-stock-badge');
      buyNowBtn.disabled = true;
      buyNowBtn.classList.add('out-of-stock-badge');
    }
  }

  const stickyTitleEl = document.getElementById('stickyBarTitle');
  const stickyPriceEl = document.getElementById('stickyBarPrice');
  const stickyBuyBtn = document.getElementById('stickyBarBuyBtn');
  if (stickyTitleEl) stickyTitleEl.textContent = title;
  if (stickyPriceEl) stickyPriceEl.textContent = document.getElementById('detailPrice')?.textContent || '';
  if (stickyBuyBtn) {
    stickyBuyBtn.disabled = !inStock;
    stickyBuyBtn.textContent = inStock ? translations[currentLang].btn_buy_now : translations[currentLang].out_of_stock;
  }

  window.loadProductReviews(id);
  window.navigate('details', id, pushState);
};

window.updateCartBadge = () => {
  const totalItems = window.storeState.cart.reduce((sum, item) => sum + (item.quantity || 1), 0);
  const badge = document.getElementById('cartCountBadge');
  const badgeMobile = document.getElementById('cartCountBadgeMobile');
  if (badge) { badge.textContent = totalItems; badge.style.display = totalItems > 0 ? 'flex' : 'none'; }
  if (badgeMobile) { badgeMobile.textContent = totalItems; badgeMobile.style.display = totalItems > 0 ? 'flex' : 'none'; }
  localStorage.setItem('bn_cart', JSON.stringify(window.storeState.cart));
  document.querySelectorAll('#cartBtnNav, #mobileCartBtn').forEach(btn => {
    btn.classList.remove('cart-bounce');
    void btn.offsetWidth;
    btn.classList.add('cart-bounce');
  });
};

const getCartQtyForItem = (prodId, variantId) => {
  return window.storeState.cart
    .filter(item => item.id === prodId && (item.variantId || null) === (variantId || null))
    .reduce((sum, item) => sum + (item.quantity || 1), 0);
};

window.addToCartDirect = (prodId, event) => {
  if (event) event.stopPropagation();
  const prod = window.storeState.products.find(p => p.id === prodId);
  const addBtn = document.getElementById('detailAddToCartBtn');
  if (!event && addBtn && addBtn.classList.contains('requires-variant') && window.currentProductId === prodId) {
    addBtn.classList.remove('shake-alert'); void addBtn.offsetWidth; addBtn.classList.add('shake-alert');
    document.getElementById('detailBuyNowBtn')?.classList.add('shake-alert');
    window.showToast(t('الرجاء اختيار الباقة أولاً!', 'Please select a package first!'), 'error');
    return;
  }
  if (prod && isProductAvailable(prod)) {
    const isFromDetail = !event && window.currentProductId === prodId && document.getElementById('productDetailsView')?.style.display === 'block';
    const qtyToAdd = isFromDetail ? Math.max(1, Number(window.detailSelectedQty) || 1) : 1;
    const selectedVar = (!event && window.currentSelectedVariant && window.currentProductId === prodId)
      ? window.currentSelectedVariant
      : (prod.variants && prod.variants.length > 0 ? (prod.variants.find(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0) || prod.variants[0]) : null);
    const variantId = selectedVar ? (selectedVar.id || selectedVar.nameEn) : null;
    const maxStock = getItemMaxStock(prod, variantId);
    const totalAlreadyInCart = getCartQtyForItem(prod.id, variantId);

    if (totalAlreadyInCart + qtyToAdd > maxStock) {
      return window.showToast(t(`الحد الأقصى المتاح بالمخزون هو ${maxStock} فقط!`, `Maximum available stock is ${maxStock}!`), 'error');
    }

    const existingItem = window.storeState.cart.find(item => item.id === prod.id && (item.variantId || null) === (variantId || null) && !item.bundleSourceId);
    if (existingItem) {
      existingItem.quantity = (existingItem.quantity || 1) + qtyToAdd;
    } else {
      if (maxStock < qtyToAdd) return window.showToast(t('نفذت الكمية!', 'Out of stock!'), 'error');
      const cartItem = JSON.parse(JSON.stringify(prod));
      cartItem.cartItemId = Date.now() + Math.random();
      cartItem.quantity = qtyToAdd;
      cartItem.variantId = variantId || null;
      if (selectedVar) {
        cartItem.price = Number(selectedVar.price || 0);
        cartItem.titleAr = (prod.titleAr || prod.title) + ` - ${selectedVar.nameAr || selectedVar.nameEn}`;
        cartItem.titleEn = (prod.titleEn || prod.title) + ` - ${selectedVar.nameEn || selectedVar.nameAr}`;
      }
      window.storeState.cart.push(cartItem);
    }
    window.updateCartBadge();
    window.showToast('🛒 ' + translations[currentLang].btn_add_to_cart, 'success');
  }
};

window.addBundleToCart = (prodId1, prodId2, discountPercent) => {
  const p1 = window.storeState.products.find(x => x.id === prodId1);
  const p2 = window.storeState.products.find(x => x.id === prodId2);
  if (!p1 || !p2 || !isProductAvailable(p1) || !isProductAvailable(p2)) {
    return window.showToast(t('أحد منتجات العرض غير متوفر حالياً!', 'One of the bundle items is currently unavailable!'), 'error');
  }

  const activeVar = (window.currentSelectedVariant && window.currentProductId === prodId1)
    ? window.currentSelectedVariant
    : (p1.variants && p1.variants.length > 0 ? (p1.variants.find(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0) || p1.variants[0]) : null);
  const varId1 = activeVar ? (activeVar.id || activeVar.nameEn) : null;

  const targetVar = getBundleTargetVariant(p1, p2);
  const varId2 = targetVar ? (targetVar.id || targetVar.nameEn) : null;

  const max1 = getItemMaxStock(p1, varId1);
  const max2 = getItemMaxStock(p2, varId2);
  if (getCartQtyForItem(p1.id, varId1) + 1 > max1 || getCartQtyForItem(p2.id, varId2) + 1 > max2) {
    return window.showToast(t('الكمية المتاحة في المخزون لأحد منتجات العرض لا تكفي!', 'Insufficient stock for one of the bundle products!'), 'error');
  }

  const bundlePairId = `bnd_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
  const item1 = JSON.parse(JSON.stringify(p1));
  item1.cartItemId = Date.now() + Math.random();
  item1.quantity = 1;
  item1.bundleSourceId = p1.id;
  item1.bundlePairId = bundlePairId;

  const baseItemPrice = activeVar ? activeVar.price : p1.price;
  item1.price = baseItemPrice * (1 - discountPercent / 100);
  item1.titleAr = (p1.titleAr || p1.title) + (activeVar ? ` - ${activeVar.nameAr || activeVar.nameEn}` : '') + ` [باندل مخفض]`;
  item1.titleEn = (p1.titleEn || p1.title) + (activeVar ? ` - ${activeVar.nameEn || activeVar.nameAr}` : '') + ` [Bundle]`;
  if (varId1) item1.variantId = varId1;

  const item2 = JSON.parse(JSON.stringify(p2));
  item2.cartItemId = Date.now() + Math.random() + 1;
  item2.quantity = 1;
  item2.bundleSourceId = p1.id;
  item2.bundlePairId = bundlePairId;

  const targetBasePrice = targetVar ? targetVar.price : p2.price;
  item2.price = targetBasePrice * (1 - discountPercent / 100);
  item2.titleAr = (p2.titleAr || p2.title) + (targetVar ? ` - ${targetVar.nameAr || targetVar.nameEn}` : '') + ` [باندل مخفض]`;
  item2.titleEn = (p2.titleEn || p2.title) + (targetVar ? ` - ${targetVar.nameEn || targetVar.nameAr}` : '') + ` [Bundle]`;
  if (varId2) item2.variantId = varId2;

  window.storeState.cart.push(item1, item2);
  window.updateCartBadge();
  window.showToast(t('🎁 تمت إضافة عرض الباندل المخفض للسلة بنجاح!', '🎁 Bundle deal added to cart!'), 'success');
};

const openCheckoutModalFresh = () => {
  document.getElementById('cartModal').style.display = 'none';
  const promoInput = document.getElementById('promoCodeInput');
  const promoMsg = document.getElementById('promoMsg');
  if (promoInput) promoInput.value = activePromo ? activePromo.code : '';
  if (promoMsg) {
    if (activePromo) {
      promoMsg.textContent = t(`تم تطبيق خصم ${activePromo.discount}% ✅`, `${activePromo.discount}% discount applied ✅`);
      promoMsg.style.color = 'var(--success)';
    } else {
      promoMsg.textContent = '';
    }
  }
  setCheckoutStep(1);
  updateCheckoutPriceDisplay();
  updatePaymentInfoBox();
  document.getElementById('checkoutModal').style.display = 'flex';
};

window.buyNowDirect = (prodId) => {
  const prod = window.storeState.products.find(p => p.id === prodId);
  const buyNowBtn = document.getElementById('detailBuyNowBtn');
  if (buyNowBtn && buyNowBtn.classList.contains('requires-variant') && window.currentProductId === prodId) {
    buyNowBtn.classList.remove('shake-alert'); void buyNowBtn.offsetWidth; buyNowBtn.classList.add('shake-alert');
    document.getElementById('detailAddToCartBtn')?.classList.add('shake-alert');
    window.showToast(t('الرجاء اختيار الباقة أولاً!', 'Please select a package first!'), 'error');
    return;
  }
  if (prod && isProductAvailable(prod)) {
    const startBuyNow = () => {
      const qtyToBuy = Math.max(1, Number(window.detailSelectedQty) || 1);
      const cartItem = JSON.parse(JSON.stringify(prod));
      cartItem.cartItemId = Date.now() + Math.random();
      const defaultAvailVar = (prod.variants && prod.variants.length > 0)
        ? (prod.variants.find(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0) || prod.variants[0])
        : null;
      const selectedVar = (window.currentSelectedVariant && window.currentProductId === prodId) ? window.currentSelectedVariant : defaultAvailVar;
      const variantId = selectedVar ? (selectedVar.id || selectedVar.nameEn) : null;
      const maxStock = getItemMaxStock(prod, variantId);
      if (qtyToBuy > maxStock) {
        return window.showToast(t(`الحد الأقصى المتاح بالمخزون هو ${maxStock} فقط!`, `Maximum available stock is ${maxStock}!`), 'error');
      }
      cartItem.quantity = qtyToBuy;
      if (selectedVar) {
        cartItem.price = selectedVar.price;
        cartItem.titleAr = (prod.titleAr || prod.title) + ` - ${selectedVar.nameAr || selectedVar.nameEn}`;
        cartItem.titleEn = (prod.titleEn || prod.title) + ` - ${selectedVar.nameEn || selectedVar.nameAr}`;
        cartItem.variantId = variantId;
      }
      window.buyNowItem = cartItem;
      window.isBuyNowCheckout = true;
      savedCartPromo = activePromo;
      activePromo = null;
      openCheckoutModalFresh();
    };

    if (!currentUserProfile) {
      window.pendingPostLoginAction = startBuyNow;
      document.getElementById('loginBtnNav')?.click();
      window.showToast(t('سجّل دخولك أولاً وسنكمل عملية الشراء تلقائياً!', 'Sign in first and we will resume checkout automatically!'), 'normal');
      return;
    }
    startBuyNow();
  }
};

window.addToCartCross = (id) => {
  const p = window.storeState.products.find(x => x.id === id);
  if (p) { window.addToCartDirect(id); window.renderCartModal(); }
};

window.changeCartQuantity = (index, delta) => {
  const item = window.storeState.cart[index];
  if (!item) return;
  if (item.bundlePairId && delta < 0) {
    window.storeState.cart = window.storeState.cart.filter(x => x.bundlePairId !== item.bundlePairId);
  } else if (item.bundlePairId && delta > 0) {
    return window.showToast(t('عروض الباندل تضاف كحزمة واحدة.', 'Bundle offers are added as a fixed pair.'), 'normal');
  } else {
    const nextQty = (item.quantity || 1) + delta;
    if (delta > 0) {
      const liveProd = window.storeState.products.find(p => p.id === item.id) || item;
      const maxStock = getItemMaxStock(liveProd, item.variantId);
      const totalInCartForItem = getCartQtyForItem(item.id, item.variantId);
      if (totalInCartForItem + delta > maxStock) {
        return window.showToast(t(`الحد الأقصى المتاح بالمخزون هو ${maxStock} فقط!`, `Maximum available stock is ${maxStock}!`), 'error');
      }
    }
    if (nextQty <= 0) window.storeState.cart.splice(index, 1);
    else item.quantity = nextQty;
  }
  window.updateCartBadge();
  window.renderCartModal();
};

window.removeFromCart = (index) => {
  const item = window.storeState.cart[index];
  if (!item) return;
  if (item.bundlePairId) {
    window.storeState.cart = window.storeState.cart.filter(x => x.bundlePairId !== item.bundlePairId);
  } else {
    window.storeState.cart.splice(index, 1);
  }
  window.updateCartBadge();
  window.renderCartModal();
};

const reconcileCartWithLiveProducts = () => {
  if (!Array.isArray(window.storeState.cart) || !window.storeState.cart.length) return;
  const products = window.storeState.products || [];
  if (!products.length) return;
  const productsMap = {};
  products.forEach(p => { productsMap[p.id] = p; });
  let changed = false;

  const filtered = window.storeState.cart.filter(item => {
    const dbProd = productsMap[item.id];
    if (!dbProd || dbProd.isActive === false) {
      changed = true;
      return false;
    }
    return true;
  });
  if (filtered.length !== window.storeState.cart.length) {
    window.storeState.cart = filtered;
    window.updateCartBadge();
  }

  window.storeState.cart.forEach(item => {
    const dbProd = productsMap[item.id];
    if (!dbProd) return;
    let basePrice = Number(dbProd.price || 0);
    let varNameAr = '';
    let varNameEn = '';
    if (item.variantId && Array.isArray(dbProd.variants)) {
      const dbVar = dbProd.variants.find(v => (v.id || v.nameEn) === item.variantId);
      if (dbVar) {
        basePrice = Number(dbVar.price || 0);
        varNameAr = dbVar.nameAr || dbVar.nameEn || '';
        varNameEn = dbVar.nameEn || dbVar.nameAr || '';
      }
    }
    const disc = item.bundlePairId ? getVerifiedBundleDiscount(item, window.storeState.cart, productsMap) : 0;
    const isActiveBundle = Boolean(item.bundlePairId && disc > 0);
    if (item.bundlePairId && disc <= 0) {
      delete item.bundlePairId;
      delete item.bundleSourceId;
      changed = true;
    }
    const nextPrice = isActiveBundle ? Number((basePrice * (1 - disc / 100)).toFixed(2)) : basePrice;
    const bundleTagAr = isActiveBundle ? ' [باندل مخفض]' : '';
    const bundleTagEn = isActiveBundle ? ' [Bundle]' : '';
    const nextTitleAr = (dbProd.titleAr || dbProd.title || '') + (varNameAr ? ` - ${varNameAr}` : '') + bundleTagAr;
    const nextTitleEn = (dbProd.titleEn || dbProd.title || '') + (varNameEn ? ` - ${varNameEn}` : '') + bundleTagEn;
    if (item.price !== nextPrice || item.titleAr !== nextTitleAr || item.titleEn !== nextTitleEn || item.imgUrl !== dbProd.imgUrl) {
      item.price = nextPrice;
      item.titleAr = nextTitleAr;
      item.titleEn = nextTitleEn;
      item.imgUrl = dbProd.imgUrl;
      item.crossSellIds = dbProd.crossSellIds;
      item.requireData = dbProd.requireData;
      changed = true;
    }
  });

  if (changed) {
    try { localStorage.setItem('bn_cart', JSON.stringify(window.storeState.cart)); } catch (e) {}
  }
};

window.renderCartModal = () => {
  reconcileCartWithLiveProducts();
  const list = document.getElementById('cartItemsList');
  const crossSellSection = document.getElementById('cartCrossSellSection');
  const crossSellList = document.getElementById('cartCrossSellList');
  const totalDisplay = document.getElementById('cartTotalPriceDisplay');
  const currency = document.getElementById('currencySelect').value;
  const rate = currency === 'EGP' ? 1 : (window.storeState.rates[currency] || 1);
  const proceedBtn = document.getElementById('proceedToCheckoutBtn');

  if (!window.storeState.cart.length) {
    list.innerHTML = `<p style="text-align:center; color:var(--text-muted); padding:32px 0;">${t('السلة فارغة حالياً.', 'Your cart is empty.')}</p>`;
    totalDisplay.textContent = `0 ${currency}`;
    if (proceedBtn) proceedBtn.disabled = true;
    if (crossSellSection) crossSellSection.style.display = 'none';
    const cartPromoBox = document.getElementById('cartPromoBox');
    if (cartPromoBox) cartPromoBox.style.display = 'none';
    return;
  }

  const cartPromoBox = document.getElementById('cartPromoBox');
  if (cartPromoBox) cartPromoBox.style.display = 'block';
  if (proceedBtn) proceedBtn.disabled = false;
  list.replaceChildren();
  let total = 0;
  let totalDiscount = 0;
  const currentCartIds = [];

  window.storeState.cart.forEach((p, idx) => {
    const title = currentLang === 'ar' ? (p.titleAr || p.title) : (p.titleEn || p.title);
    currentCartIds.push(p.id);
    const qty = p.quantity || 1;
    const itemPrice = currency === 'EGP' ? Number(p.price || 0) : (Number(p.price || 0) / rate);
    const lineTotal = itemPrice * qty;
    total += lineTotal;
    if (activePromo && (!activePromo.productId || activePromo.productId === p.id)) {
      totalDiscount += lineTotal * (activePromo.discount / 100);
    }

    const row = document.createElement('div');
    row.className = 'cart-item';
    row.innerHTML = `
      <div class="cart-item-info">
        <div class="cart-item-title">${window.escapeHtml(window.sanitizeText(title))}</div>
        <div class="cart-item-price">${lineTotal.toFixed(currency === 'EGP' ? 0 : 2)} ${currency}</div>
      </div>
      <div class="cart-qty-controls">
        <button type="button" class="qty-btn qty-minus" aria-label="${t('إنقاص', 'Decrease')}">−</button>
        <span class="qty-val">${qty}</span>
        <button type="button" class="qty-btn qty-plus" aria-label="${t('زيادة', 'Increase')}">+</button>
      </div>
      <button type="button" class="remove-cart-btn" title="${t('حذف', 'Remove')}">🗑️</button>
    `;
    row.querySelector('.qty-minus').onclick = () => window.changeCartQuantity(idx, -1);
    row.querySelector('.qty-plus').onclick = () => window.changeCartQuantity(idx, 1);
    row.querySelector('.remove-cart-btn').onclick = () => window.removeFromCart(idx);
    list.appendChild(row);
  });

  const finalCartTotal = Math.max(0, total - totalDiscount);
  totalDisplay.textContent = totalDiscount > 0
    ? `${finalCartTotal.toFixed(currency === 'EGP' ? 0 : 2)} ${currency} (${t('وفّرت', 'Saved')} ${totalDiscount.toFixed(currency === 'EGP' ? 0 : 2)})`
    : `${total.toFixed(currency === 'EGP' ? 0 : 2)} ${currency}`;

  if (crossSellSection && crossSellList) {
    let suggestions = [];
    window.storeState.cart.forEach(p => { if (p.crossSellIds) suggestions.push(...p.crossSellIds); });
    suggestions = [...new Set(suggestions)].filter(id => !currentCartIds.includes(id));

    if (suggestions.length > 0) {
      crossSellList.replaceChildren();
      suggestions.forEach(sId => {
        const sProd = window.storeState.products.find(x => x.id === sId && isProductAvailable(x));
        if (sProd) {
          const sTitle = currentLang === 'ar' ? (sProd.titleAr || sProd.title) : (sProd.titleEn || sProd.title);
          const sDisplayPrice = (sProd.variants && sProd.variants.length > 0)
            ? Math.min(...sProd.variants.map(v => Number(v.price || 0)))
            : Number(sProd.price || 0);
          const sPrice = currency === 'EGP' ? sDisplayPrice.toFixed(0) : (sDisplayPrice / rate).toFixed(2);
          const item = document.createElement('div');
          item.className = 'cross-sell-item';
          item.style.cssText = 'min-width: 145px; background: var(--bg-color); border: 1px solid var(--border-color); border-radius: 10px; padding: 8px; text-align: center;';
          const safeImg = window.safeUrl(sProd.imgUrl, 'Bn-max.jpg');
          item.innerHTML = `<div style="height: 55px; display:flex; align-items:center; justify-content:center; border-radius: 6px; margin-bottom: 6px; overflow:hidden; background:var(--surface-1);"><img src="${safeImg}" alt="" style="max-width:100%; max-height:100%; object-fit:contain;"></div><div style="font-size: 11.5px; font-weight:600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 4px;">${window.escapeHtml(window.sanitizeText(sTitle))}</div><div class="price-ltr" style="font-size: 12px; color: var(--accent-neon); font-weight: bold; margin-bottom: 6px;">+${sPrice} ${currency}</div><button type="button" class="submit-btn" style="padding: 5px 10px; font-size: 11px; width:100%;">${t('إضافة', 'Add')}</button>`;
          item.querySelector('button').onclick = () => window.addToCartCross(sProd.id);
          crossSellList.appendChild(item);
        }
      });
      crossSellSection.style.display = crossSellList.children.length > 0 ? 'block' : 'none';
    } else {
      crossSellSection.style.display = 'none';
    }
  }
};

window.copyDeliveredCode = (encodedCode) => {
  let codeText = encodedCode;
  try { codeText = decodeURIComponent(encodedCode); } catch (e) {}
  copyTextSafe(codeText, t('📋 تم نسخ الكود بنجاح', '📋 Code copied'));
};

window.reorderFromOrder = (orderId) => {
  const order = (window.storeState.orders || []).find(o => o.id === orderId);
  if (!order) return;
  const rawItems = (Array.isArray(order.items) && order.items.length)
    ? order.items
    : (order.productIds ? order.productIds.map(id => ({ id, variantId: null })) : []);
  if (!rawItems.length) return;

  const grouped = new Map();
  rawItems.forEach(it => {
    const key = `${it.id}__${it.variantId || 'main'}__${it.bundlePairId || 'single'}`;
    if (!grouped.has(key)) grouped.set(key, { id: it.id, variantId: it.variantId || null, bundleSourceId: it.bundleSourceId || null, bundlePairId: it.bundlePairId || null, qty: 0 });
    grouped.get(key).qty += 1;
  });

  const productsMap = {};
  (window.storeState.products || []).forEach(p => { productsMap[p.id] = p; });

  let addedCount = 0;
  grouped.forEach(({ id, variantId, bundleSourceId, bundlePairId, qty }) => {
    const prod = window.storeState.products.find(p => p.id === id && isProductAvailable(p));
    if (!prod) return;
    let selectedVar = null;
    if (variantId && Array.isArray(prod.variants)) {
      selectedVar = prod.variants.find(v => (v.id || v.nameEn) === variantId);
      if (!selectedVar || (selectedVar.stockQuantity !== null && selectedVar.stockQuantity !== undefined && selectedVar.stockQuantity <= 0)) return;
    }
    const maxStock = getItemMaxStock(prod, variantId);
    const alreadyInCart = getCartQtyForItem(prod.id, variantId);
    const qtyToAdd = Math.min(qty, maxStock - alreadyInCart);
    if (qtyToAdd <= 0) return;

    const existing = !bundlePairId && window.storeState.cart.find(c => c.id === prod.id && (c.variantId || null) === (variantId || null) && !c.bundleSourceId);
    if (existing) {
      existing.quantity = (existing.quantity || 1) + qtyToAdd;
    } else {
      const cartItem = JSON.parse(JSON.stringify(prod));
      cartItem.cartItemId = Date.now() + Math.random();
      cartItem.quantity = qtyToAdd;
      cartItem.variantId = variantId || null;
      if (bundleSourceId) cartItem.bundleSourceId = bundleSourceId;
      if (bundlePairId) cartItem.bundlePairId = bundlePairId;
      const baseUnit = selectedVar ? Number(selectedVar.price || 0) : Number(prod.price || 0);
      const disc = bundlePairId ? getVerifiedBundleDiscount(cartItem, rawItems, productsMap) : 0;
      cartItem.price = disc > 0 ? Number((baseUnit * (1 - disc / 100)).toFixed(2)) : baseUnit;
      const bTagAr = bundlePairId ? ' [باندل مخفض]' : '';
      const bTagEn = bundlePairId ? ' [Bundle]' : '';
      if (selectedVar) {
        cartItem.titleAr = (prod.titleAr || prod.title) + ` - ${selectedVar.nameAr || selectedVar.nameEn}` + bTagAr;
        cartItem.titleEn = (prod.titleEn || prod.title) + ` - ${selectedVar.nameEn || selectedVar.nameAr}` + bTagEn;
      } else if (bundlePairId) {
        cartItem.titleAr = (prod.titleAr || prod.title) + bTagAr;
        cartItem.titleEn = (prod.titleEn || prod.title) + bTagEn;
      }
      window.storeState.cart.push(cartItem);
    }
    addedCount += qtyToAdd;
  });

  if (addedCount > 0) {
    window.updateCartBadge();
    document.getElementById('userAccountModal').style.display = 'none';
    const cartModal = document.getElementById('cartModal');
    if (cartModal) cartModal.style.display = 'flex';
    window.renderCartModal();
    window.showToast(t('🛒 تمت إعادة إضافة منتجات الطلب للسلة!', '🛒 Order items added to cart!'), 'success');
  } else {
    window.showToast(t('المنتجات المطلوبة غير متوفرة حالياً.', 'Ordered items are currently unavailable.'), 'error');
  }
};

window.markOrdersAsSeen = () => {
  if (!currentUserProfile) return;
  const myOrders = window.storeState.orders.filter(o => o.uid === currentUserProfile.uid);
  const completedIds = myOrders.filter(o => o.status === 'completed').map(o => o.id);
  localStorage.setItem('bn_seen_orders', JSON.stringify(completedIds));
  const hasPendingAdmin = window.checkIsAdmin() && window.storeState.orders.some(o => o.status === 'pending');
  const dotDisp = hasPendingAdmin ? 'inline-block' : 'none';
  const notifDot = document.getElementById('notificationDot');
  if (notifDot) notifDot.style.display = dotDisp;
  const notifDotMob = document.getElementById('notificationDotMobile');
  if (notifDotMob) notifDotMob.style.display = dotDisp;
};

window.renderUserOrders = () => {
  const list = document.getElementById('userOrdersList');
  if (!list) return;
  list.replaceChildren();
  const myOrders = window.storeState.orders.filter(o => currentUserProfile && o.uid === currentUserProfile.uid);
  if (!myOrders.length) {
    list.innerHTML = `<p style="text-align:center; color:var(--text-muted); padding:20px;">${t('لا توجد طلبات سابقة حتى الآن.', 'No orders yet.')}</p>`;
    return;
  }
  myOrders.forEach(o => {
    const div = document.createElement('div');
    div.style.cssText = 'background: var(--bg-color); border: 1px solid var(--border-color); border-radius: 10px; padding: 14px; margin-bottom: 14px;';
    const statusSafe = window.escapeHtml(o.status || 'pending');
    const trackerHTML = `<div class="order-tracker"><div class="tracker-step ${statusSafe === 'pending' || statusSafe === 'completed' ? 'active' : ''} ${statusSafe === 'cancelled' ? 'cancelled' : ''}"><span>1</span><div class="tracker-label">${t('مراجعة', 'Review')}</div></div><div class="tracker-step ${statusSafe === 'completed' ? 'completed' : ''} ${statusSafe === 'cancelled' ? 'cancelled' : ''}"><span>2</span><div class="tracker-label">${statusSafe === 'cancelled' ? t('ملغي', 'Cancelled') : t('مكتمل', 'Done')}</div></div></div>`;
    let deliveryDataHTML = '';
    if (o.status === 'completed') {
      if (o.deliveredCode) {
        const encodedCode = encodeURIComponent(o.deliveredCode);
        deliveryDataHTML += `<div style="background: rgba(16,185,129,.08); border: 1px solid var(--success); padding: 10px; border-radius: 8px; margin-top: 24px; font-family: monospace; color: var(--success); word-break: break-all; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;"><span>🎁 ${t('بيانات التفعيل:', 'Activation:')} <strong>${window.escapeHtml(window.sanitizeText(o.deliveredCode, 2000))}</strong></span><button type="button" class="copy-code-btn" data-copy-code="${encodedCode}">📋 ${t('نسخ الكود', 'Copy')}</button></div>`;
      }
      if (o.externalLink) {
        deliveryDataHTML += `<div style="margin-top: 10px; text-align: center;"><a href="${window.safeUrl(o.externalLink)}" target="_blank" rel="noopener noreferrer" class="submit-btn" style="text-decoration:none; display:inline-flex; font-size:12px; width:100%;">📥 ${t('اضغط هنا لتحميل طلبك', 'Download Order')}</a></div>`;
      }
    }
    const safePriceText = window.escapeHtml(`${Number(o.finalPrice || 0)} ${o.currency || 'EGP'}`);
    div.innerHTML = `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:5px;"><strong>${window.escapeHtml(window.sanitizeText(o.productName))} <span class="price-ltr">(${safePriceText})</span></strong><button type="button" class="cancel-btn reorder-btn" style="padding:4px 10px; font-size:11.5px;">↻ ${t('إعادة الطلب', 'Reorder')}</button></div><div style="font-size:12px; color:var(--text-muted); margin-bottom:10px;">${window.escapeHtml(window.formatDate(o.createdAt))}</div>${trackerHTML}${deliveryDataHTML}`;
    div.querySelector('[data-copy-code]')?.addEventListener('click', (e) => {
      window.copyDeliveredCode(e.currentTarget.getAttribute('data-copy-code'));
    });
    div.querySelector('.reorder-btn')?.addEventListener('click', () => window.reorderFromOrder(o.id));
    list.appendChild(div);
  });

  if (document.getElementById('userAccountModal')?.style.display === 'flex') {
    window.markOrdersAsSeen();
  }
};

window.renderUserWishlist = () => {
  const grid = document.getElementById('userWishlistGrid');
  if (!grid) return;
  grid.replaceChildren();
  const wishedProducts = window.storeState.products.filter(p => window.storeState.wishlist.includes(p.id));
  if (!wishedProducts.length) {
    grid.innerHTML = `<p style="grid-column:1/-1; text-align:center; color:var(--text-muted); padding:20px;">${t('لا توجد منتجات في المفضلة.', 'No wishlist items yet.')}</p>`;
    return;
  }
  const currency = document.getElementById('currencySelect').value;
  const rate = currency === 'EGP' ? 1 : (window.storeState.rates[currency] || 1);
  wishedProducts.forEach(prod => {
    const card = createProductCardElement(prod, currency, rate);
    card.addEventListener('click', (e) => {
      if (!e.target.closest('.wishlist-icon-btn')) {
        const modal = document.getElementById('userAccountModal');
        if (modal) modal.style.display = 'none';
      }
    }, true);
    grid.appendChild(card);
  });
};

const getVerifiedBundleDiscount = (cartItem, allCartItems, productsMap) => {
  if (!cartItem.bundleSourceId && !cartItem.bundlePairId) return 0;

  if (cartItem.bundlePairId) {
    const pairItems = allCartItems.filter(i => i.bundlePairId === cartItem.bundlePairId);
    const sourceProd = productsMap[cartItem.bundleSourceId];
    if (sourceProd && sourceProd.bundleProductId && sourceProd.bundleDiscount > 0) {
      const hasSource = pairItems.some(i => i.id === sourceProd.id);
      const hasPartner = pairItems.some(i => i.id === sourceProd.bundleProductId);
      if (hasSource && hasPartner) return Number(sourceProd.bundleDiscount) || 0;
    }
    return 0;
  }

  const cartProductIds = new Set(allCartItems.map(i => i.id));
  for (const pid of cartProductIds) {
    const sourceProd = productsMap[pid];
    if (sourceProd && sourceProd.bundleProductId && sourceProd.bundleDiscount > 0) {
      const partnerId = sourceProd.bundleProductId;
      if (cartProductIds.has(partnerId) && (cartItem.id === pid || cartItem.id === partnerId)) {
        return Number(sourceProd.bundleDiscount) || 0;
      }
    }
  }
  return 0;
};

const setCheckoutStep = (step) => {
  const s1 = document.getElementById('checkoutStep1');
  const s2 = document.getElementById('checkoutStep2');
  const i1 = document.getElementById('checkoutStepIndicator1');
  const i2 = document.getElementById('checkoutStepIndicator2');
  if (!s1 || !s2) return;
  if (step === 1) {
    s1.style.display = 'block';
    s2.style.display = 'none';
    i1?.classList.add('active');
    i1?.classList.remove('done');
    i2?.classList.remove('active');
  } else {
    s1.style.display = 'none';
    s2.style.display = 'block';
    i1?.classList.remove('active');
    i1?.classList.add('done');
    i2?.classList.add('active');
  }
};

const updateCheckoutPriceDisplay = () => {
  const targetCart = window.isBuyNowCheckout ? [window.buyNowItem] : window.storeState.cart;
  if (!targetCart || !targetCart.length) return;

  const currency = document.getElementById('currencySelect').value;
  const rate = currency === 'EGP' ? 1 : (window.storeState.rates[currency] || 1);
  let totalPrice = 0;
  const titles = [];
  let totalDiscountVal = 0;
  let requiresData = false;

  const productsMap = {};
  window.storeState.products.forEach(prod => { productsMap[prod.id] = prod; });

  targetCart.forEach(p => {
    const qty = p.quantity || 1;
    const title = currentLang === 'ar' ? (p.titleAr || p.title) : (p.titleEn || p.title);
    const dbProd = productsMap[p.id];
    if (dbProd) {
      if (dbProd.requireData !== false) requiresData = true;
      let realPriceEGP = dbProd.price;
      if (p.variantId && dbProd.variants) {
        const dbVar = dbProd.variants.find(v => (v.id || v.nameEn) === p.variantId);
        if (dbVar) realPriceEGP = dbVar.price;
      }
      const verifiedBundleDisc = getVerifiedBundleDiscount(p, targetCart, productsMap);
      if (verifiedBundleDisc > 0) realPriceEGP = realPriceEGP * (1 - verifiedBundleDisc / 100);
      const itemPrice = currency === 'EGP' ? realPriceEGP : (realPriceEGP / rate);
      if (activePromo && (!activePromo.productId || activePromo.productId === p.id)) {
        totalDiscountVal += (itemPrice * qty) * (activePromo.discount / 100);
      }
      totalPrice += (itemPrice * qty);
    }
    titles.push(`${title} (x${qty})`);
  });

  const customerDataGroup = document.getElementById('customerDataGroup');
  const customerDataInput = document.getElementById('customerData');
  if (customerDataGroup && customerDataInput) {
    if (requiresData) {
      customerDataGroup.style.display = 'block';
      customerDataInput.setAttribute('required', 'true');
    } else {
      customerDataGroup.style.display = 'none';
      customerDataInput.removeAttribute('required');
      customerDataInput.value = '';
    }
  }

  const minFloor = totalPrice > 0 ? (currency === 'EGP' ? 1 : 0.01) : 0;
  const finalPrice = Math.max(minFloor, totalPrice - totalDiscountVal).toFixed(currency === 'EGP' ? 0 : 2);
  const discountText = activePromo ? ` (${t('وفّرت', 'Saved')}: ${totalDiscountVal.toFixed(currency === 'EGP' ? 0 : 2)} ${currency})` : '';
  const selectedProductInput = document.getElementById('selectedProduct');
  if (selectedProductInput) {
    selectedProductInput.value = `${titles.join(' + ')}\n${t('الإجمالي:', 'Total:')} (${finalPrice} ${currency})${discountText}`;
  }
  const miniTotal = document.getElementById('checkoutTotalSummary');
  if (miniTotal) {
    miniTotal.textContent = `💰 ${t('الإجمالي المطلوب تحويله:', 'Amount to transfer:')} ${finalPrice} ${currency}${discountText}`;
  }
};

const updatePaymentInfoBox = () => {
  const methodSelect = document.getElementById('paymentMethod');
  const cryptoNetworkSelect = document.getElementById('cryptoNetworkSelect');
  if (!methodSelect) return;
  const method = methodSelect.value;
  const payments = window.storeState.payments || {};
  let targetVal = "";
  if (cryptoNetworkSelect) cryptoNetworkSelect.style.display = method === 'crypto' ? 'block' : 'none';

  if (method === 'vodafone') targetVal = payments.vodafone || t("رقم فودافون كاش غير مضاف حالياً", "Vodafone Cash number not configured");
  else if (method === 'instapay') targetVal = payments.instapay || t("حساب إنستا باي غير مضاف حالياً", "InstaPay account not configured");
  else if (method === 'orange') targetVal = payments.orange || payments.vodafone || t("رقم أورنج كاش غير مضاف حالياً", "Orange Cash number not configured");
  else if (method === 'crypto') {
    const network = cryptoNetworkSelect ? cryptoNetworkSelect.value : '';
    if (network === 'trc20') targetVal = payments.cryptoTRC20 || t("عنوان محفظة TRC20 غير مضاف حالياً", "TRC20 address not configured");
    else if (network === 'bep20') targetVal = payments.cryptoBEP20 || t("عنوان محفظة BEP20 غير مضاف حالياً", "BEP20 address not configured");
    else targetVal = t("يرجى اختيار شبكة التحويل (Network) أولاً لعرض العنوان", "Select transfer network first");
  }
  const addressDisplay = document.getElementById('paymentAddressDisplay');
  if (addressDisplay) addressDisplay.textContent = targetVal;
};

const resolveValidatedPromo = (targetCart) => {
  const rawInput = (document.getElementById('promoCodeInput')?.value || '').trim().toLowerCase();
  if (!activePromo || !rawInput || activePromo.code.toLowerCase() !== rawInput) return null;
  const livePromo = (window.storeState.promos || []).find(p => p.code.toLowerCase() === rawInput);
  if (!livePromo) return null;
  if (livePromo.expiry && new Date(livePromo.expiry) <= new Date()) return null;
  if (livePromo.productId && !targetCart.some(item => item.id === livePromo.productId)) return null;
  return livePromo;
};

let isSubmittingCheckout = false;
const processCheckout = async (isWhatsApp) => {
  if (isSubmittingCheckout) return;
  const targetCart = window.isBuyNowCheckout ? [window.buyNowItem] : window.storeState.cart;
  if (!currentUserProfile || !targetCart || !targetCart.length) return;

  const receiptFileInput = document.getElementById('receiptFileInput');
  if (!isWhatsApp && (!receiptFileInput || !receiptFileInput.files[0])) {
    return window.showToast(t('برجاء إرفاق صورة الإيصال!', 'Please attach your payment receipt!'), 'error');
  }

  const senderInfo = window.sanitizeText(document.getElementById('senderInfo').value);
  const transactionId = window.sanitizeText(document.getElementById('transactionIdInput').value);
  const customerDataInput = document.getElementById('customerData');
  const customerData = window.sanitizeText(customerDataInput.value);
  if (customerDataInput.hasAttribute('required') && !customerData) {
    setCheckoutStep(1);
    return window.showToast(t('برجاء إدخال بيانات الاستلام (الآيدي/الإيميل)', 'Please enter delivery details (ID/Email)'), 'error');
  }
  if (!senderInfo || !transactionId) {
    return window.showToast(t('برجاء إكمال جميع البيانات الأساسية للتحويل', 'Please complete all transfer details'), 'error');
  }

  const methodValue = document.getElementById('paymentMethod').value;
  if (methodValue === 'crypto') {
    const cryptoSelect = document.getElementById('cryptoNetworkSelect');
    if (!cryptoSelect || !cryptoSelect.value) return window.showToast(t('يرجى اختيار شبكة التحويل (TRC20 / BEP20) أولاً!', 'Please select a crypto network first!'), 'error');
  }

  const totalUnitCount = targetCart.reduce((s, p) => s + (p.quantity || 1), 0);
  if (totalUnitCount > 50) {
    return window.showToast(t('الحد الأقصى للطلب الواحد هو 50 قطعة.', 'Maximum 50 items per order.'), 'error');
  }

  const btn = isWhatsApp ? document.getElementById('whatsappCheckoutBtn') : document.getElementById('confirmOrderBtn');
  const origHTML = btn.innerHTML;
  isSubmittingCheckout = true;
  btn.innerHTML = t('جاري الإرسال ⏳...', 'Submitting ⏳...');
  btn.disabled = true;

  try {
    const dupOrder = (window.storeState.orders || []).find(o => o.uid === currentUserProfile.uid && String(o.transactionId || '').trim() === transactionId && o.status !== 'cancelled');
    if (dupOrder) {
      const proceedDup = await window.showConfirmDialog(
        t('تم استخدام رقم العملية هذا في طلب سابق، هل أنت متأكد من المتابعة؟', 'This Transaction ID was used in a previous order. Continue anyway?'),
        t('تنبيه تكرار رقم العملية', 'Duplicate Transaction ID')
      );
      if (!proceedDup) return;
    }
    let receiptUrl = '';
    if (receiptFileInput && receiptFileInput.files[0]) {
      receiptUrl = await uploadImageToImgBB(receiptFileInput.files[0], { isReceipt: true, preset: 'receipt' });
    }

    const currency = document.getElementById('currencySelect').value;
    const rate = currency === 'EGP' ? 1 : (window.storeState.rates[currency] || 1);

    const productTitles = [];
    const productIds = [];
    const cartItemsDetails = [];

    for (const p of targetCart) {
      const qty = p.quantity || 1;
      const title = currentLang === 'ar' ? (p.titleAr || p.title || '') : (p.titleEn || p.title || '');
      productTitles.push(`${title} (x${qty})`);
      for (let i = 0; i < qty; i++) {
        productIds.push(p.id);
        cartItemsDetails.push({
          id: p.id,
          variantId: p.variantId || null,
          title: title || 'Product',
          titleAr: p.titleAr || p.title || '',
          titleEn: p.titleEn || p.title || '',
          bundleSourceId: p.bundleSourceId || null,
          bundlePairId: p.bundlePairId || null
        });
      }
    }

    let paymentMethodText = document.getElementById('paymentMethod').options[document.getElementById('paymentMethod').selectedIndex].text;
    if (methodValue === 'crypto') {
      const cryptoSelect = document.getElementById('cryptoNetworkSelect');
      if (cryptoSelect) paymentMethodText = `USDT (${cryptoSelect.options[cryptoSelect.selectedIndex].text})`;
    }

    const validatedPromo = resolveValidatedPromo(targetCart);
    activePromo = validatedPromo;
    const promoCode = validatedPromo ? validatedPromo.code : "";
    const newOrderRef = doc(collection(db, 'artifacts', appId, 'public', 'data', 'orders'));

    let finalSecurePriceEGP = 0;
    let finalSecureSelectedCurrency = 0;
    let finalExternalLink = '';

    await runTransaction(db, async (transaction) => {
      const uniqueProductIds = [...new Set(cartItemsDetails.map(item => item.id))];
      const dbProductsData = {};

      for (const pid of uniqueProductIds) {
        const prodRef = doc(db, 'artifacts', appId, 'public', 'data', 'products', pid);
        const snap = await transaction.get(prodRef);
        if (!snap.exists()) throw new Error(t('المنتج غير موجود!', 'Product not found!'));
        const pInfo = snap.data();
        if (pInfo.isActive === false) throw new Error(t(`المنتج (${pInfo.titleAr || pInfo.title || pid}) غير متاح حالياً!`, `Product (${pInfo.titleEn || pInfo.title || pid}) is unavailable!`));
        dbProductsData[pid] = pInfo;
        if (typeof pInfo.externalLink === 'string' && pInfo.externalLink && !finalExternalLink) {
          finalExternalLink = pInfo.externalLink;
        }
      }

      let secureTotalRealPriceEGP = 0;
      let secureTotalDiscountValEGP = 0;
      const requestedCounts = {};

      for (const item of cartItemsDetails) {
        const pData = dbProductsData[item.id];
        let unitPriceEGP = Number(pData.price || 0);
        const countKey = `${item.id}_${item.variantId || 'main'}`;
        requestedCounts[countKey] = (requestedCounts[countKey] || 0) + 1;

        if (item.variantId && pData.variants && pData.variants.length > 0) {
          const dbVar = pData.variants.find(v => (v.id || v.nameEn) === item.variantId);
          if (!dbVar) throw new Error(t('باقة غير صالحة!', 'Invalid variant!'));
          unitPriceEGP = Number(dbVar.price || 0);
          if (dbVar.stockQuantity !== undefined && dbVar.stockQuantity !== null && requestedCounts[countKey] > dbVar.stockQuantity) {
            throw new Error(t(`نفذت كمية الباقة (${dbVar.nameAr || dbVar.nameEn})!`, `Variant (${dbVar.nameEn || dbVar.nameAr}) out of stock!`));
          }
        } else {
          if (pData.inStock === false && (pData.stockQuantity === undefined || pData.stockQuantity === null)) {
            throw new Error(t('نفذت الكمية!', 'Out of stock!'));
          }
          if (pData.stockQuantity !== undefined && pData.stockQuantity !== null && requestedCounts[countKey] > pData.stockQuantity) {
            throw new Error(t('نفذت الكمية!', 'Out of stock!'));
          }
        }

        const verifiedBundleDiscount = getVerifiedBundleDiscount(item, cartItemsDetails, dbProductsData);
        if (verifiedBundleDiscount > 0) unitPriceEGP = unitPriceEGP * (1 - verifiedBundleDiscount / 100);

        item.price = Number(unitPriceEGP.toFixed(2));
        secureTotalRealPriceEGP += unitPriceEGP;

        if (validatedPromo && (!validatedPromo.productId || validatedPromo.productId === item.id)) {
          secureTotalDiscountValEGP += unitPriceEGP * (validatedPromo.discount / 100);
        }
      }

      finalSecurePriceEGP = Math.max(1, Number((secureTotalRealPriceEGP - secureTotalDiscountValEGP).toFixed(0)));
      finalSecureSelectedCurrency = currency === 'EGP'
        ? finalSecurePriceEGP
        : Math.max(0.01, Number(((secureTotalRealPriceEGP - secureTotalDiscountValEGP) / rate).toFixed(2)));

      transaction.set(newOrderRef, {
        uid: currentUserProfile.uid,
        userEmail: window.auth?.currentUser?.email || currentUserProfile.email,
        items: cartItemsDetails,
        productIds,
        productId: productIds[0],
        productName: productTitles.join(' + ').slice(0, 480),
        finalPrice: Number(finalSecureSelectedCurrency),
        finalPriceEGP: finalSecurePriceEGP,
        currency,
        discountApplied: validatedPromo ? Number(validatedPromo.discount) : 0,
        promoCodeUsed: promoCode,
        paymentMethod: paymentMethodText,
        senderInfo,
        transactionId,
        customerData,
        receiptImage: receiptUrl,
        externalLink: finalExternalLink,
        status: 'pending',
        deliveredCode: '',
        createdAt: serverTimestamp()
      });
    });

    const appliedPromoSnapshot = validatedPromo;
    await sendStoreEmail({
      type: 'order_received',
      orderId: newOrderRef.id,
      customerName: currentUserProfile?.name || currentUserProfile?.email || 'عميلنا العزيز',
      productName: productTitles.join(' + ').slice(0, 480),
      finalPrice: Number(finalSecureSelectedCurrency),
      finalPriceEGP: finalSecurePriceEGP,
      currency,
      paymentMethod: paymentMethodText,
      senderInfo,
      transactionId,
      customerData
    }).catch((mailErr) => {
      console.warn('Order received email error:', mailErr?.status, mailErr?.message);
    });
    if (window.isBuyNowCheckout) {
      window.buyNowItem = null;
      window.isBuyNowCheckout = false;
      activePromo = savedCartPromo;
      savedCartPromo = null;
    } else {
      window.storeState.cart = [];
      window.updateCartBadge();
      activePromo = null;
      savedCartPromo = null;
    }

    document.getElementById('checkoutModal').style.display = 'none';
    document.getElementById('checkoutForm').reset();
    const previewImg = document.getElementById('receiptPreview');
    if (previewImg) { previewImg.style.display = 'none'; previewImg.src = ''; }
    const cartPromoIn = document.getElementById('cartPromoCodeInput');
    if (cartPromoIn && !activePromo) cartPromoIn.value = '';
    if (!activePromo) ['promoMsg', 'cartPromoMsg'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = ''; });
    window.renderCartModal();
    setCheckoutStep(1);
    triggerOrderCelebration();

    if (isWhatsApp) {
      const whatsappNumber = window.storeState.whatsapp || '201200898990';
      const finalPriceText = `${finalSecureSelectedCurrency} ${currency} (≈ ${finalSecurePriceEGP} EGP)`;
      const message = `السلام عليكم، لقد قمت بطلب جديد من متجر BN MAX 🚀:\n\n📦 *المنتجات:* ${productTitles.join(' + ')}\n💰 *الإجمالي:* ${finalPriceText}\n${appliedPromoSnapshot ? `🎟️ *كوبون:* ${promoCode} (خصم ${appliedPromoSnapshot.discount}%)\n` : ''}💳 *طريقة الدفع:* ${paymentMethodText}\n🔢 *العملية:* ${transactionId}\n📱 *رقم التحويل:* ${senderInfo}\n${customerData ? `👤 *بيانات الاستلام:* ${customerData}\n` : ''}\nيرجى مراجعة الطلب!`;
      const waUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
      const waWin = window.open(waUrl, '_blank', 'noopener,noreferrer');
      window.showToast(t('🎉 تم تسجيل وحفظ طلبك بنجاح!', '🎉 Order saved successfully!'), 'success');
      if (!waWin) {
        window.showConfirmDialog(
          t('تم حفظ طلبك بنجاح! منع المتصفح فتح واتساب تلقائياً — اضغط تأكيد للانتقال إلى واتساب.', 'Order saved! Browser blocked popup — press Confirm to open WhatsApp.'),
          'WhatsApp'
        ).then(ok => { if (ok) window.location.href = waUrl; });
      }
    } else {
      window.showToast(t('🎉 تم إرسال طلبك بنجاح! راجع "حسابي" لمتابعة الحالة.', '🎉 Order submitted! Check My Account to track status.'), 'success');
    }
  } catch (err) {
    window.showToast(err.message || t('حدث خطأ، تأكد من اتصالك.', 'An error occurred, check your connection.'), 'error');
  } finally {
    isSubmittingCheckout = false;
    btn.innerHTML = origHTML;
    btn.disabled = false;
  }
};

document.getElementById('checkoutNextStepBtn')?.addEventListener('click', () => {
  const customerDataInput = document.getElementById('customerData');
  if (customerDataInput?.hasAttribute('required') && !customerDataInput.value.trim()) {
    customerDataInput.focus();
    return window.showToast('برجاء إدخال بيانات الاستلام أولاً!', 'error');
  }
  setCheckoutStep(2);
});
document.getElementById('checkoutPrevStepBtn')?.addEventListener('click', () => setCheckoutStep(1));
document.getElementById('checkoutForm')?.addEventListener('submit', (e) => { e.preventDefault(); processCheckout(false); });
document.getElementById('whatsappCheckoutBtn')?.addEventListener('click', () => processCheckout(true));

const handleShare = async (title, text, url) => {
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); } catch (err) {}
  } else {
    copyTextSafe(url, t('تم نسخ الرابط! 📋', 'Link copied! 📋'));
  }
};
document.getElementById('shareBtn')?.addEventListener('click', () => handleShare('BN MAX Store', 'أفضل متجر للخدمات الرقمية!', window.location.href));
document.getElementById('shareProductBtn')?.addEventListener('click', () => {
  const title = document.getElementById('detailTitle').textContent;
  handleShare(title, `شاهد هذا المنتج على BN MAX: ${title}`, window.location.href);
});

const loadSeoFromDB = (data) => {
  if (data.seo) {
    if (data.seo.title) {
      customSeoMeta.title = data.seo.title;
      document.getElementById('metaTitle').textContent = data.seo.title;
      document.getElementById('metaOgTitle').content = data.seo.title;
      if (document.getElementById('homeView')?.style.display !== 'none') {
        document.title = data.seo.title;
      }
    }
    if (data.seo.desc) {
      customSeoMeta.desc = data.seo.desc;
      document.getElementById('metaDesc').content = data.seo.desc;
      document.getElementById('metaOgDesc').content = data.seo.desc;
    }
    if (data.seo.keywords) document.getElementById('metaKeywords').content = data.seo.keywords;
  }
};

const openPolicyModal = (type) => {
  const modal = document.getElementById('policyModal');
  const titleEl = document.getElementById('policyModalTitle');
  const bodyEl = document.getElementById('policyModalBody');
  if (!modal || !titleEl || !bodyEl) return;

  const isAr = currentLang === 'ar';
  const policies = {
    about: {
      title: isAr ? 'من نحن | BN MAX' : 'About Us | BN MAX',
      html: isAr
        ? '<h4>متجر BN MAX للخدمات الرقمية</h4><p>نقدم ألعاب الكمبيوتر والكونسول، مفاتيح التفعيل الأصلية، برامج الإنتاجية، الاشتراكات، وبطاقات الهدايا بأسعار منافسة وتسليم سريع.</p><h4>لماذا يثق بنا العملاء؟</h4><p>مراجعة دقيقة لكل طلب، خزنة أكواد مؤمّنة، ودعم فني مباشر عبر واتساب على مدار الساعة.</p>'
        : '<h4>BN MAX Digital Marketplace</h4><p>We provide PC & console games, genuine activation keys, software licenses, subscriptions, and gift cards with fast delivery and transparent pricing.</p><h4>Why Choose Us?</h4><p>Carefully verified orders, secured key delivery, and direct 24/7 WhatsApp support.</p>'
    },
    terms: {
      title: isAr ? 'الشروط والأحكام' : 'Terms & Conditions',
      html: isAr
        ? '<h4>المنتجات الرقمية والأكواد</h4><p>جميع المنتجات رقمية وتُسلم إلكترونياً عبر حسابك في الموقع. بمجرد تسليم كود التفعيل أو تفعيل الحساب لا يمكن استرجاعه إلا في حالة وجود مشكلة فنية مثبتة في الكود.</p><h4>مراجعة التحويلات</h4><p>يُرجى التأكد من إدخال رقم العملية وإرفاق صورة واضحة للإيصال لتفادي تأخر تفعيل الطلب.</p>'
        : '<h4>Digital Products & Keys</h4><p>All products are delivered digitally via your account. Once a key is delivered or an account is activated, refunds apply only if the delivered key is verified defective.</p><h4>Payment Verification</h4><p>Please provide an accurate Transaction ID and clear transfer receipt to avoid delays.</p>'
    },
    privacy: {
      title: isAr ? 'سياسة الخصوصية' : 'Privacy Policy',
      html: isAr
        ? '<h4>البيانات التي نجمعها</h4><p>نجمع فقط البيانات اللازمة لإنشاء حسابك وتسليم طلباتك (الاسم، البريد الإلكتروني، وبيانات الاستلام التي تدخلها عند الطلب).</p><h4>حماية بياناتك</h4><p>نستخدم خدمات مصادقة وحماية Firestore ولا نشارك بياناتك الشخصية مع أي أطراف تسويقية خارجية.</p>'
        : '<h4>Data We Collect</h4><p>We collect only the information required to manage your account and fulfill your orders (name, email, and order delivery details).</p><h4>Security</h4><p>Your data is protected by Firebase Authentication and Firestore Security Rules, and is never sold or shared with third-party marketers.</p>'
    }
  };

  const entry = policies[type] || policies.about;
  titleEl.textContent = entry.title;
  bodyEl.innerHTML = entry.html;
  modal.style.display = 'flex';
};

const setupUIInteractions = () => {
  const headerWrapper = document.getElementById('desktopHeaderWrapper');
  const backdrop = document.getElementById('mobileMenuBackdrop');
  const openMobileMenu = () => {
    headerWrapper?.classList.add('show-mobile-menu');
    backdrop?.classList.add('active');
  };
  const closeMobileMenu = () => {
    headerWrapper?.classList.remove('show-mobile-menu');
    backdrop?.classList.remove('active');
  };

  document.getElementById('mobileMenuToggleBtn')?.addEventListener('click', openMobileMenu);
  document.getElementById('mobileMenuCloseBtn')?.addEventListener('click', closeMobileMenu);
  backdrop?.addEventListener('click', closeMobileMenu);

  document.getElementById('mobileSearchTrigger')?.addEventListener('click', () => {
    openMobileMenu();
    setTimeout(() => document.getElementById('searchInput')?.focus(), 180);
  });

  document.getElementById('mobileCartBtn')?.addEventListener('click', () => {
    document.getElementById('cartBtnNav')?.click();
  });

  document.querySelectorAll('[data-bottom-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.bottom-nav-item').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const action = btn.dataset.bottomNav;
      if (action === 'home') {
        window.navigate('home');
      } else if (action === 'categories') {
        window.navigate('home', null, false);
        setTimeout(() => document.getElementById('categoriesBar')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100);
      } else if (action === 'search') {
        openMobileMenu();
        setTimeout(() => document.getElementById('searchInput')?.focus(), 200);
      } else if (action === 'wishlist') {
        if (!currentUserProfile) {
          window.pendingPostLoginAction = () => {
            const acc = document.getElementById('userAccountModal');
            if (acc) acc.style.display = 'flex';
            document.getElementById('tabBtnWishlist')?.click();
          };
          document.getElementById('loginBtnNav')?.click();
        } else {
          document.getElementById('loginBtnNav')?.click();
          setTimeout(() => document.getElementById('tabBtnWishlist')?.click(), 120);
        }
      } else if (action === 'account') {
        document.getElementById('loginBtnNav')?.click();
      }
    });
  });

  document.querySelectorAll('[data-policy]').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      openPolicyModal(link.getAttribute('data-policy'));
    });
  });

  const closeModalEl = (modal) => {
    if (!modal) return;
    modal.style.display = 'none';
    if (modal.id === 'authModal') {
      window.pendingPostLoginAction = null;
    }
    if (modal.id === 'checkoutModal' && window.isBuyNowCheckout) {
      window.isBuyNowCheckout = false;
      window.buyNowItem = null;
      activePromo = savedCartPromo || null;
      savedCartPromo = null;
      const cartPromoIn = document.getElementById('cartPromoCodeInput');
      const cartPromoMsg = document.getElementById('cartPromoMsg');
      if (cartPromoIn) cartPromoIn.value = activePromo ? activePromo.code : '';
      if (cartPromoMsg) {
        cartPromoMsg.textContent = activePromo ? t(`تم تطبيق خصم ${activePromo.discount}% ✅`, `${activePromo.discount}% discount applied ✅`) : '';
        cartPromoMsg.style.color = activePromo ? 'var(--success)' : '';
      }
      window.renderCartModal();
    }
  };

  document.querySelectorAll('.close-modal-btn').forEach(btn => {
    btn.addEventListener('click', () => closeModalEl(btn.closest('.modal')));
  });

  document.querySelectorAll('.modal').forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (modal.id === 'lightboxModal') {
        if (e.target.id === 'lightboxModal' || e.target.classList.contains('lightbox-wrapper')) {
          closeModalEl(modal);
        }
        return;
      }
      if (e.target === modal && modal.id !== 'confirmDialogModal') {
        closeModalEl(modal);
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMobileMenu();
      const openModals = [...document.querySelectorAll('.modal')].filter(m => m.style.display === 'flex');
      if (openModals.length > 0) {
        const topModal = openModals[openModals.length - 1];
        if (topModal.id === 'confirmDialogModal') {
          document.getElementById('confirmDialogCancelBtn')?.click();
        } else {
          closeModalEl(topModal);
        }
      }
    }
  });

  const dropZone = document.getElementById('receiptDropZone');
  const receiptFileInput = document.getElementById('receiptFileInput');
  const receiptPreview = document.getElementById('receiptPreview');
  const renderReceiptPreview = (file) => {
    if (!receiptPreview) return;
    if (file) {
      const reader = new FileReader();
      reader.onload = (ev) => { receiptPreview.src = ev.target.result; receiptPreview.style.display = 'block'; };
      reader.readAsDataURL(file);
    } else {
      receiptPreview.style.display = 'none';
      receiptPreview.src = '';
    }
  };
  if (receiptFileInput) {
    receiptFileInput.addEventListener('change', (e) => renderReceiptPreview(e.target.files[0]));
  }
  if (dropZone && receiptFileInput) {
    ['dragenter', 'dragover'].forEach(evt => dropZone.addEventListener(evt, (e) => { e.preventDefault(); dropZone.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach(evt => dropZone.addEventListener(evt, (e) => { e.preventDefault(); dropZone.classList.remove('dragover'); }));
    dropZone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        const dt = new DataTransfer();
        dt.items.add(file);
        receiptFileInput.files = dt.files;
        renderReceiptPreview(file);
      }
    });
  }
};

const initApp = () => {
  setupUIInteractions();
  applyLanguage();

  const initWaDef = document.getElementById('whatsappBtn');
  if (initWaDef) initWaDef.href = `https://wa.me/${window.storeState.whatsapp}?text=${encodeURIComponent('استفسار:')}`;
  const initFooterWa = document.getElementById('footerContactBtn');
  if (initFooterWa) initFooterWa.href = `https://wa.me/${window.storeState.whatsapp}?text=${encodeURIComponent('استفسار من قسم اتصل بنا:')}`;

  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  unsubscribeReviews = onSnapshot(collection(db, 'artifacts', appId, 'public', 'data', 'reviews'), snap => {
    const allRevs = [];
    snap.forEach(d => allRevs.push({ id: d.id, ...d.data() }));
    window.storeState.reviews = allRevs;
    rebuildReviewsSummary(allRevs);
    if (isDataLoaded) window.renderProducts();
    if (window.currentProductId && document.getElementById('productDetailsView')?.style.display === 'block') {
      window.loadProductReviews(window.currentProductId);
    }
  });

  onSnapshot(collection(db, 'artifacts', appId, 'public', 'data', 'products'), snap => {
    const products = [];
    snap.forEach(d => products.push({ id: d.id, ...d.data() }));
    window.storeState.products = products;
    try { localStorage.setItem('bn_cache_products', JSON.stringify(products)); } catch (e) {}
    reconcileCartWithLiveProducts();
    isDataLoaded = true;
    window.renderCategoriesBar();
    window.renderProducts();
    if (document.getElementById('cartModal')?.style.display === 'flex') window.renderCartModal();
    if (window.checkIsAdmin() && window.renderAdminProducts) {
      window.renderAdminProducts();
    } else if (window.populateBundleProductSelect && document.getElementById('newProdBundleId')) {
      window.populateBundleProductSelect(
        document.getElementById('newProdBundleId').value || '',
        document.getElementById('newProdBundleTargetVariant')?.value || '',
        window.editingProductId || null
      );
    }

    if (pendingProductRouteId) {
      const found = products.find(p => p.id === pendingProductRouteId);
      if (found) {
        const targetId = pendingProductRouteId;
        pendingProductRouteId = null;
        window.openProductDetails(targetId, false);
      }
    } else if (window.currentProductId && document.getElementById('productDetailsView')?.style.display === 'block') {
      const stillExists = products.find(p => p.id === window.currentProductId);
      if (stillExists) window.openProductDetails(window.currentProductId, false);
    }
  });

  onSnapshot(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'main'), snap => {
    if (snap.exists()) {
      const data = snap.data();
      window.storeState.whatsapp = data.whatsapp || "201200898990";
      if (data.rates) window.storeState.rates = data.rates;
      window.storeState.payments = data.payments || { instapay: "", vodafone: "", orange: "", cryptoTRC20: "", cryptoBEP20: "" };
      window.storeState.bannerAr = data.bannerAr || "";
      window.storeState.bannerEn = data.bannerEn || "";
      window.storeState.bannerExpiry = data.bannerExpiry || "";
      window.storeState.announcementEnabled = data.announcementEnabled !== false;
      window.storeState.heroConfig = data.heroConfig || {};
      window.storeState.promos = data.promos || [];
      if (data.promoCode && data.promoDiscount) window.storeState.promos.push({ code: data.promoCode, discount: data.promoDiscount });
      if (data.slides) window.storeState.slides = data.slides;
      if (data.categories && data.categories.length > 0) window.storeState.categories = data.categories;

      loadSeoFromDB(data);
      initCountdown(window.storeState.bannerExpiry);
      updatePaymentInfoBox();
      window.renderPromoSlider();
      window.renderCategoriesBar();

      if (isDataLoaded) window.renderProducts();

      const whatsappBtn = document.getElementById('whatsappBtn');
      if (whatsappBtn) whatsappBtn.href = `https://wa.me/${window.storeState.whatsapp}?text=${encodeURIComponent('استفسار:')}`;
      const footerContactBtn = document.getElementById('footerContactBtn');
      if (footerContactBtn) footerContactBtn.href = `https://wa.me/${window.storeState.whatsapp}?text=${encodeURIComponent('استفسار من قسم اتصل بنا:')}`;
    }
  });

  let unsubscribePendingOrders = null;
  let recentOrdersCache = [];
  let pendingOrdersCache = [];
  const mergeAndRenderOrders = (userUid) => {
    const map = new Map();
    recentOrdersCache.forEach(o => map.set(o.id, o));
    pendingOrdersCache.forEach(o => map.set(o.id, o));
    const ords = Array.from(map.values()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    window.storeState.orders = ords;
    window.renderUserOrders();

    const seenOrders = JSON.parse(localStorage.getItem('bn_seen_orders') || '[]');
    const myCompletedOrders = ords.filter(o => o.uid === userUid && o.status === 'completed');
    const hasUnseenCompleted = myCompletedOrders.some(o => !seenOrders.includes(o.id));
    const hasPendingAdmin = window.checkIsAdmin() && ords.some(o => o.status === 'pending');
    const showDot = (hasUnseenCompleted || hasPendingAdmin) ? 'inline-block' : 'none';
    const notifDot = document.getElementById('notificationDot');
    if (notifDot) notifDot.style.display = showDot;
    const notifDotMob = document.getElementById('notificationDotMobile');
    if (notifDotMob) notifDotMob.style.display = showDot;

    if (window.checkIsAdmin()) {
      if (window.renderAdminOrders) window.renderAdminOrders();
      if (window.renderAdminStats) window.renderAdminStats();
    }
  };

  const subscribeToOrders = (userUid) => {
    if (unsubscribeOrders) unsubscribeOrders();
    if (unsubscribePendingOrders) { unsubscribePendingOrders(); unsubscribePendingOrders = null; }
    recentOrdersCache = [];
    pendingOrdersCache = [];
    const q = window.checkIsAdmin()
      ? query(collection(db, 'artifacts', appId, 'public', 'data', 'orders'), orderBy('createdAt', 'desc'), limit(window.adminOrdersLimit))
      : query(collection(db, 'artifacts', appId, 'public', 'data', 'orders'), where('uid', '==', userUid));

    unsubscribeOrders = onSnapshot(q, snap => {
      recentOrdersCache = [];
      snap.forEach(d => recentOrdersCache.push({ id: d.id, ...d.data() }));
      mergeAndRenderOrders(userUid);
    });

    if (window.checkIsAdmin()) {
      const pq = query(collection(db, 'artifacts', appId, 'public', 'data', 'orders'), where('status', '==', 'pending'));
      unsubscribePendingOrders = onSnapshot(pq, snap => {
        pendingOrdersCache = [];
        snap.forEach(d => pendingOrdersCache.push({ id: d.id, ...d.data() }));
        mergeAndRenderOrders(userUid);
      });
    }
  };

  window.loadMoreAdminOrders = () => {
    window.adminOrdersLimit += 20;
    if (currentUserProfile) subscribeToOrders(currentUserProfile.uid);
  };

  let prevAuthUid = null;
  initAuth(translations, currentLang, async (user, profile) => {
    currentUserProfile = profile;
    const loginBtn = document.getElementById('loginBtnNav');
    const avatarImg = document.getElementById('userAvatarHeader');
    const loginIcon = document.getElementById('loginIconHeader');

    if (user) {
      prevAuthUid = user.uid;
      const safeAvatar = window.safeUrl(user.photoURL || profile?.photoURL);
      if (avatarImg && safeAvatar) {
        avatarImg.src = safeAvatar;
        avatarImg.style.display = 'inline-block';
        if (loginIcon) loginIcon.style.display = 'none';
      } else {
        if (avatarImg) avatarImg.style.display = 'none';
        if (loginIcon) loginIcon.style.display = 'inline-block';
      }
      if (loginBtn) loginBtn.style.color = 'var(--accent-neon)';
      if (document.getElementById('accountUserName')) document.getElementById('accountUserName').textContent = profile.name;

      window.storeState.wishlist = profile.wishlist || [];
      localStorage.setItem('bn_wishlist', JSON.stringify(window.storeState.wishlist));
      window.updateDetailWishlistBtn();
      window.renderProducts();

      if (window.checkIsAdmin()) {
        document.getElementById('adminBtnNav').style.display = 'inline-flex';
        await ensureAdminModuleLoaded();
        if (window.injectAdminDashboard) window.injectAdminDashboard();

        if (!document.getElementById('adminBtnInModal')) {
          const accountModalContent = document.querySelector('#userAccountModal .modal-content');
          if (accountModalContent) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'adminBtnInModal';
            btn.className = 'submit-btn';
            btn.style.cssText = 'width:100%; margin-bottom:15px; background:var(--accent-purple); color:#fff; font-size:15px;';
            btn.innerHTML = '⚙️ الدخول للوحة تحكم الإدارة';
            btn.onclick = () => { document.getElementById('userAccountModal').style.display = 'none'; window.navigate('admin'); };
            accountModalContent.insertBefore(btn, accountModalContent.querySelector('.user-tabs-container'));
          }
        }
        if (unsubscribeUsers) unsubscribeUsers();
        unsubscribeUsers = onSnapshot(collection(db, 'artifacts', appId, 'public', 'data', 'users'), snap => {
          const usrs = [];
          snap.forEach(d => usrs.push({ id: d.id, ...d.data() }));
          window.storeState.users = usrs;
          if (window.renderAdminUsers) window.renderAdminUsers();
        });
      } else {
        document.getElementById('adminBtnNav').style.display = 'none';
      }
      subscribeToOrders(user.uid);
    } else {
      const wasSignedIn = prevAuthUid !== null;
      prevAuthUid = null;
      if (avatarImg) avatarImg.style.display = 'none';
      if (loginIcon) loginIcon.style.display = 'inline-block';
      if (loginBtn) loginBtn.style.color = '';
      document.getElementById('adminBtnNav').style.display = 'none';
      document.getElementById('adminBtnInModal')?.remove();
      if (unsubscribeUsers) { unsubscribeUsers(); unsubscribeUsers = null; }
      if (unsubscribeOrders) { unsubscribeOrders(); unsubscribeOrders = null; }
      if (unsubscribePendingOrders) { unsubscribePendingOrders(); unsubscribePendingOrders = null; }
      recentOrdersCache = [];
      pendingOrdersCache = [];
      window.storeState.orders = [];
      if (wasSignedIn) {
        window.storeState.wishlist = [];
      }
      const notifDot = document.getElementById('notificationDot');
      if (notifDot) notifDot.style.display = 'none';
      const notifDotMob = document.getElementById('notificationDotMobile');
      if (notifDotMob) notifDotMob.style.display = 'none';
      window.renderUserOrders();
      window.renderUserWishlist();
      if (document.getElementById('cartModal')) window.renderCartModal();
      window.renderProducts();
    }

    if (!initialAuthDone) {
      initialAuthDone = true;
      handleUrlRouting();
    }
  });

  document.querySelectorAll('[data-cat-link]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const cat = e.currentTarget.getAttribute('data-cat-link') || 'all';
      currentCategory = cat;
      currentPlatformFilter = 'all';
      currentPage = 1;
      window.renderCategoriesBar();
      window.renderProducts();
      window.navigate('home', null, true);
    });
  });

  const updateDetailQty = (delta) => {
    const prod = window.storeState.products.find(p => p.id === window.currentProductId);
    const variantId = window.currentSelectedVariant ? (window.currentSelectedVariant.id || window.currentSelectedVariant.nameEn) : null;
    const maxStock = prod ? getItemMaxStock(prod, variantId) : Infinity;
    const next = Math.max(1, (window.detailSelectedQty || 1) + delta);
    if (next > maxStock) {
      return window.showToast(t(`الحد الأقصى المتاح بالمخزون هو ${maxStock} فقط!`, `Maximum available stock is ${maxStock}!`), 'error');
    }
    window.detailSelectedQty = next;
    const valEl = document.getElementById('detailQtyVal');
    if (valEl) valEl.textContent = String(next);
  };
  document.getElementById('detailQtyMinus')?.addEventListener('click', () => updateDetailQty(-1));
  document.getElementById('detailQtyPlus')?.addEventListener('click', () => updateDetailQty(1));

  document.getElementById('adminBtnNav')?.addEventListener('click', () => { if (window.checkIsAdmin()) window.navigate('admin'); });
  document.getElementById('detailAddToCartBtn')?.addEventListener('click', () => window.addToCartDirect(window.currentProductId));
  document.getElementById('detailBuyNowBtn')?.addEventListener('click', () => window.buyNowDirect(window.currentProductId));
  document.getElementById('sortSelect')?.addEventListener('change', () => { currentPage = 1; window.renderProducts(); });
  document.getElementById('currencySelect')?.addEventListener('change', () => {
    window.renderProducts();
    window.renderCartModal();
    if (window.currentProductId && document.getElementById('productDetailsView')?.style.display === 'block') {
      window.openProductDetails(window.currentProductId, false);
    }
  });
  document.getElementById('paymentMethod')?.addEventListener('change', updatePaymentInfoBox);
  document.getElementById('cryptoNetworkSelect')?.addEventListener('change', updatePaymentInfoBox);
  document.getElementById('backToHomeBtn')?.addEventListener('click', () => window.navigate('home'));
  document.getElementById('toggleWishlistBtn')?.addEventListener('click', (e) => window.toggleWishlist(window.currentProductId, e));

  document.getElementById('proceedToCheckoutBtn')?.addEventListener('click', () => {
    if (!window.storeState.cart.length) return;
    const proceed = () => {
      window.isBuyNowCheckout = false;
      window.buyNowItem = null;
      openCheckoutModalFresh();
    };
    if (!currentUserProfile) {
      window.pendingPostLoginAction = proceed;
      document.getElementById('cartModal').style.display = 'none';
      document.getElementById('loginBtnNav')?.click();
      return window.showToast(t('سجّل دخولك أولاً وسنفتح لك الدفع تلقائياً!', 'Sign in first and we will open checkout automatically!'), 'normal');
    }
    proceed();
  });

  const applyPromoCodeFrom = (inputId, msgId) => {
    const inputEl = document.getElementById(inputId);
    const msgEl = document.getElementById(msgId);
    const input = inputEl?.value.trim().toLowerCase() || '';
    if (!input) {
      activePromo = null;
      if (msgEl) msgEl.textContent = '';
      updateCheckoutPriceDisplay();
      window.renderCartModal();
      return;
    }
    const promo = window.storeState.promos?.find(p => p.code.toLowerCase() === input);
    const targetIds = window.isBuyNowCheckout ? ['promoMsg'] : ['promoMsg', 'cartPromoMsg'];
    const targetInputIds = window.isBuyNowCheckout ? ['promoCodeInput'] : ['promoCodeInput', 'cartPromoCodeInput'];
    const setMsgs = (text, color) => {
      targetIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.textContent = text; el.style.color = color; }
      });
    };

    if (promo && (!promo.expiry || new Date(promo.expiry) > new Date())) {
      if (promo.productId) {
        const targetCart = window.isBuyNowCheckout ? [window.buyNowItem] : window.storeState.cart;
        const isInCart = targetCart.some(item => item.id === promo.productId);
        if (!isInCart) {
          activePromo = null;
          setMsgs(t('الكود غير مخصص للسلة ❌', 'Promo code is not valid for items in cart ❌'), 'var(--danger)');
          updateCheckoutPriceDisplay();
          window.renderCartModal();
          return;
        }
      }
      activePromo = promo;
      targetInputIds.forEach(id => {
        const el = document.getElementById(id);
        if (el && el.value.trim().toLowerCase() !== input) el.value = promo.code;
      });
      setMsgs(t(`تم تطبيق خصم ${promo.discount}% ✅`, `${promo.discount}% discount applied ✅`), 'var(--success)');
    } else {
      activePromo = null;
      setMsgs(t('الكود غير صحيح أو منتهي! ❌', 'Invalid or expired promo code! ❌'), 'var(--danger)');
    }
    updateCheckoutPriceDisplay();
    window.renderCartModal();
  };

  document.getElementById('applyPromoBtn')?.addEventListener('click', () => applyPromoCodeFrom('promoCodeInput', 'promoMsg'));
  document.getElementById('cartApplyPromoBtn')?.addEventListener('click', () => {
    window.isBuyNowCheckout = false;
    applyPromoCodeFrom('cartPromoCodeInput', 'cartPromoMsg');
  });

  document.getElementById('copyBtnText')?.addEventListener('click', () => {
    const addressText = document.getElementById('paymentAddressDisplay')?.textContent;
    if (addressText && (addressText.includes('غير مضاف') || addressText.includes('not configured'))) return window.showToast(t('لا يوجد عنوان', 'No address configured'), 'error');
    if (addressText) copyTextSafe(addressText, t('📋 تم النسخ', '📋 Copied'));
  });

  document.getElementById('submitReviewBtn')?.addEventListener('click', async () => {
    if (!currentUserProfile) return window.showToast(t('سجل دخولك أولاً!', 'Please sign in first!'), 'error');
    if (!window.currentProductId) return;
    const comment = window.sanitizeText(document.getElementById('reviewCommentText').value);
    const rating = document.getElementById('reviewRating').value;
    if (!comment) return window.showToast(t('اكتب تعليقاً!', 'Write a comment!'), 'error');
    const submitBtn = document.getElementById('submitReviewBtn');
    const origBtnText = submitBtn.textContent;
    submitBtn.textContent = t('جاري الإرسال...', 'Sending...');
    submitBtn.disabled = true;
    try {
      const hasBought = (window.storeState.orders || []).some(o => o.uid === currentUserProfile.uid && o.status === 'completed' && (o.productIds?.includes(window.currentProductId) || o.productId === window.currentProductId));
      await setDoc(doc(collection(db, 'artifacts', appId, 'public', 'data', 'reviews')), {
        productId: window.currentProductId,
        uid: currentUserProfile.uid,
        userName: currentUserProfile.name,
        rating: Number(rating),
        comment,
        verifiedBuyer: hasBought,
        createdAt: serverTimestamp()
      });
      document.getElementById('reviewCommentText').value = '';
      window.showToast(t('⭐ تمت الإضافة!', '⭐ Review submitted!'), 'success');
    } catch (e) {
      window.showToast(t('خطأ في الإرسال', 'Failed to submit review'), 'error');
    } finally {
      submitBtn.textContent = origBtnText;
      submitBtn.disabled = false;
    }
  });

  document.getElementById('tabBtnOrders')?.addEventListener('click', () => {
    document.getElementById('tabBtnOrders').classList.add('active');
    document.getElementById('tabBtnWishlist').classList.remove('active');
    document.getElementById('userOrdersSection').style.display = 'block';
    document.getElementById('userWishlistSection').style.display = 'none';
    window.markOrdersAsSeen();
  });
  document.getElementById('tabBtnWishlist')?.addEventListener('click', () => {
    document.getElementById('tabBtnWishlist').classList.add('active');
    document.getElementById('tabBtnOrders').classList.remove('active');
    document.getElementById('userWishlistSection').style.display = 'block';
    document.getElementById('userOrdersSection').style.display = 'none';
    window.renderUserWishlist();
  });

  document.getElementById('shopNowBtn')?.addEventListener('click', () => {
    document.getElementById('categoriesBar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('sliderPrevBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const len = window.storeState.slides?.length || 0;
    if (len > 1) {
      currentSlideIndex = (currentSlideIndex - 1 + len) % len;
      updateSliderPosition();
    }
  });
  document.getElementById('sliderNextBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const len = window.storeState.slides?.length || 0;
    if (len > 1) {
      currentSlideIndex = (currentSlideIndex + 1) % len;
      updateSliderPosition();
    }
  });

  document.getElementById('stickyBarBuyBtn')?.addEventListener('click', () => {
    document.getElementById('detailBuyNowBtn')?.click();
  });

  const syncStickyMobileBuyBar = () => {
    const detailsView = document.getElementById('productDetailsView');
    const stickyBar = document.getElementById('stickyMobileBuyBar');
    if (!detailsView || !stickyBar) return;
    const showSticky = detailsView.style.display === 'block' && window.innerWidth <= 900 && window.scrollY > 300;
    stickyBar.classList.toggle('visible', showSticky);
    document.body.classList.toggle('sticky-buy-active', showSticky);
  };
  window.addEventListener('scroll', syncStickyMobileBuyBar, { passive: true });
  window.addEventListener('resize', syncStickyMobileBuyBar, { passive: true });

  const renderLiveSearchDropdown = (queryStr) => {
    const dropdown = document.getElementById('liveSearchDropdown');
    if (!dropdown) return;
    const q = queryStr.trim().toLowerCase();
    if (!q) {
      dropdown.style.display = 'none';
      dropdown.replaceChildren();
      return;
    }
    const currency = document.getElementById('currencySelect')?.value || 'EGP';
    const rate = currency === 'EGP' ? 1 : (window.storeState.rates[currency] || 1);
    const matches = (window.storeState.products || [])
      .filter(p => p.isActive !== false && matchesSearchQuery(p, q))
      .slice(0, 6);

    dropdown.replaceChildren();
    if (!matches.length) {
      dropdown.innerHTML = `<div style="padding:12px; text-align:center; font-size:12.5px; color:var(--text-muted);">${translations[currentLang].no_products}</div>`;
      dropdown.style.display = 'block';
      return;
    }

    matches.forEach(p => {
      const title = currentLang === 'ar' ? (p.titleAr || p.title) : (p.titleEn || p.title);
      const baseP = (p.variants && p.variants.length > 0) ? Math.min(...p.variants.map(v => Number(v.price || 0))) : Number(p.price || 0);
      const convP = currency === 'EGP' ? baseP.toFixed(0) : (baseP / rate).toFixed(2);
      const safeImg = window.safeUrl(p.imgUrl, 'Bn-max.jpg');
      const item = document.createElement('div');
      item.className = 'live-search-item';
      item.setAttribute('role', 'option');
      item.innerHTML = `
        <img class="live-search-thumb" src="${safeImg}" alt="" onerror="this.onerror=null; this.src='Bn-max.jpg';">
        <div class="live-search-meta">
          <div class="live-search-title">${window.escapeHtml(window.sanitizeText(title, 80))}</div>
          <div class="live-search-sub">${window.escapeHtml(p.platform || p.category || '')}</div>
        </div>
        <span class="live-search-price">${convP} ${currency}</span>
      `;
      item.onclick = () => {
        dropdown.style.display = 'none';
        document.getElementById('desktopHeaderWrapper')?.classList.remove('show-mobile-menu');
        document.getElementById('mobileMenuBackdrop')?.classList.remove('active');
        window.openProductDetails(p.id);
      };
      dropdown.appendChild(item);
    });
    dropdown.style.display = 'block';
  };

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.global-search-container')) {
      const dd = document.getElementById('liveSearchDropdown');
      if (dd) dd.style.display = 'none';
    }
  });

  let searchDebounce = null;
  const searchInputEl = document.getElementById('searchInput');
  searchInputEl?.addEventListener('input', (e) => {
    const val = e.target.value;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      currentPage = 1;
      window.renderProducts();
      renderLiveSearchDropdown(val);
    }, 150);
  });
  searchInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(searchDebounce);
      currentPage = 1;
      window.renderProducts();
      const dd = document.getElementById('liveSearchDropdown');
      if (dd) dd.style.display = 'none';
      document.getElementById('desktopHeaderWrapper')?.classList.remove('show-mobile-menu');
      document.getElementById('mobileMenuBackdrop')?.classList.remove('active');
      searchInputEl.blur();
      window.navigate('home');
    }
  });

  document.getElementById('closeLightboxBtn')?.addEventListener('click', () => {
    document.getElementById('lightboxModal').style.display = 'none';
  });

  document.querySelectorAll('#interactiveStars .star').forEach(star => {
    star.addEventListener('click', (e) => {
      const val = Number(e.target.getAttribute('data-value'));
      document.getElementById('reviewRating').value = val;
      document.querySelectorAll('#interactiveStars .star').forEach(s => {
        s.classList.toggle('active', Number(s.getAttribute('data-value')) <= val);
      });
    });
  });
};

initApp();
window.updateCartBadge();
document.getElementById('cartBtnNav')?.addEventListener('click', () => {
  const cartModal = document.getElementById('cartModal');
  if (cartModal) {
    cartModal.style.display = 'flex';
    window.renderCartModal();
  }
});
