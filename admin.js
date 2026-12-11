// admin.js
import { db, appId } from './firebase-config.js';
import { uploadImageToImgBB, formatImageBytes } from './media-utils.js';
import { sendStoreEmail } from './auth.js';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  runTransaction
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

window.tempGalleryUrls = [];
window.vaultCountsCache = {};
window.adminProductFilter = 'all';

const escapeHtml = (str) => String(str ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const safeUrlLocal = (url) => {
  if (typeof window.safeUrl === 'function') return window.safeUrl(url);
  const raw = String(url ?? '').trim();
  return /^https?:\/\//i.test(raw) || raw.startsWith('/') ? raw.replace(/["'<>]/g, '') : '';
};

const askConfirm = async (msg, title = 'تأكيد الإجراء') => {
  if (typeof window.showConfirmDialog === 'function') {
    return window.showConfirmDialog(msg, title);
  }
  return window.confirm(msg);
};

const countVaultLines = (txt) => String(txt || '').split('\n').map(s => s.trim()).filter(Boolean).length;

const translateChunk = async (chunk) => {
  const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=ar|en`);
  const data = await res.json();
  return data?.responseData?.translatedText || chunk;
};

window.translateArToEn = async (text) => {
  const clean = String(text || '').trim();
  if (!clean) return '';
  try {
    if (clean.length <= 450) {
      return await translateChunk(clean);
    }
    const lines = clean.split('\n');
    const out = [];
    let buffer = '';
    for (const line of lines) {
      if ((buffer + '\n' + line).length > 430) {
        if (buffer) out.push(await translateChunk(buffer));
        buffer = line.length > 430 ? line.slice(0, 430) : line;
      } else {
        buffer = buffer ? `${buffer}\n${line}` : line;
      }
    }
    if (buffer) out.push(await translateChunk(buffer));
    return out.join('\n');
  } catch (e) {
    console.error("Translation Error:", e);
  }
  return clean;
};

window.autoTranslateProductFields = async () => {
  const btn = document.getElementById('autoTranslateBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'جاري الترجمة ⏳...'; }
  try {
    const pairs = [
      ['newProdTitleAr', 'newProdTitleEn'],
      ['newProdDescAr', 'newProdDescEn'],
      ['newProdReqAr', 'newProdReqEn'],
      ['newProdBadgeAr', 'newProdBadgeEn']
    ];
    const tasks = [];
    for (const [arId, enId] of pairs) {
      const arEl = document.getElementById(arId);
      const enEl = document.getElementById(enId);
      if (arEl && enEl && arEl.value.trim() && !enEl.value.trim()) {
        tasks.push(window.translateArToEn(arEl.value.trim()).then(res => { enEl.value = res; }));
      }
    }
    const varRows = document.querySelectorAll('#variantsList .variant-row');
    for (const row of varRows) {
      const arInput = row.querySelector('.var-ar');
      const enInput = row.querySelector('.var-en');
      if (arInput && enInput && arInput.value.trim() && !enInput.value.trim()) {
        tasks.push(window.translateArToEn(arInput.value.trim()).then(res => { enInput.value = res; }));
      }
    }
    await Promise.all(tasks);
    window.showToast('✅ تمت الترجمة التلقائية بنجاح!', 'success');
  } catch (e) {
    window.showToast('حدث خطأ أثناء الترجمة.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🌐 ترجمة تلقائية للإنجليزي'; }
  }
};

window.uploadImageToImgBB = uploadImageToImgBB;

window.previewGalleryFiles = (inputElement) => {
  window.renderGalleryPreview(window.tempGalleryUrls || [], inputElement?.files);
};

window.previewImage = (inputElement, previewBoxId) => {
  const box = document.getElementById(previewBoxId);
  if (!box) return;
  if (inputElement.files && inputElement.files[0]) {
    const reader = new FileReader();
    reader.onload = (e) => {
      box.innerHTML = `<img src="${e.target.result}" style="max-width:100%; max-height:100%; object-fit:contain;" alt="Preview">`;
    };
    reader.readAsDataURL(inputElement.files[0]);
  } else {
    box.innerHTML = '<span style="color:var(--text-muted); font-size:12px;">معاينة الصورة</span>';
  }
};

window.initAdminTabs = () => {
  const tabBtns = document.querySelectorAll('#adminTabs .tab-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('#adminDashboardView .tab-content').forEach(c => c.classList.remove('active-tab'));
      document.getElementById(btn.dataset.target)?.classList.add('active-tab');
    });
  });
};

window.copyCustomerData = (encodedText) => {
  let decoded = encodedText;
  try { decoded = decodeURIComponent(encodedText); } catch (e) {}
  navigator.clipboard?.writeText(decoded).then(() => window.showToast('تم النسخ 📋', 'success')).catch(() => {});
};

window.addVariantInput = (v = { id: '', nameAr: '', nameEn: '', price: '', oldPrice: '', stockQuantity: '', vaultCodes: '' }) => {
  const list = document.getElementById('variantsList');
  if (!list) return;
  const variantUniqueId = v.id || v.nameEn || `v_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
  const div = document.createElement('div');
  div.className = 'admin-item-row variant-row';
  div.style.flexDirection = 'column';
  div.style.alignItems = 'stretch';
  div.dataset.variantId = variantUniqueId;

  div.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; border-bottom:1px dashed var(--border-color); padding-bottom:8px;">
      <strong style="color:var(--accent-neon); font-size:13px;">📦 تفاصيل الباقة</strong>
      <button type="button" class="delete-btn remove-variant-btn" style="padding: 4px 10px; font-size:11px;">حذف ✕</button>
    </div>
    <div class="grid-2">
      <div class="form-group" style="margin-bottom:10px;"><label>الاسم (عربي)</label><input type="text" class="var-ar" placeholder="مثال: شهر" value="${escapeHtml(v.nameAr)}"></div>
      <div class="form-group" style="margin-bottom:10px;"><label>الاسم (En - اختياري)</label><input type="text" class="var-en" placeholder="يترجم تلقائياً لو فارغ" value="${escapeHtml(v.nameEn)}"></div>
      <div class="form-group" style="margin-bottom:10px;"><label>السعر (EGP)</label><input type="number" class="var-price" value="${escapeHtml(v.price)}"></div>
      <div class="form-group" style="margin-bottom:10px;"><label>السعر القديم (اختياري)</label><input type="number" class="var-old" placeholder="لعمل خصم" value="${escapeHtml(v.oldPrice || '')}"></div>
      <div class="form-group" style="margin-bottom:10px;"><label>الكمية (اختياري)</label><input type="number" class="var-stock" placeholder="غير محدود" value="${v.stockQuantity !== undefined && v.stockQuantity !== null ? escapeHtml(v.stockQuantity) : ''}"></div>
    </div>
    <div class="form-group" style="margin-bottom:0;"><label>🏦 خزنة الأكواد الخاصة بالباقة (كود في كل سطر)</label><textarea class="var-vault" style="font-family: monospace; direction: ltr; background: var(--bg-color); color: var(--text-main);" rows="2" placeholder="أكواد هذه الباقة فقط...">${escapeHtml(v.vaultCodes || '')}</textarea></div>
  `;
  div.querySelector('.remove-variant-btn').onclick = () => div.remove();
  list.appendChild(div);
};

window.addPromoInput = (p = { code: '', discount: '', expiry: '', productId: '' }) => {
  const list = document.getElementById('promosList');
  if (!list) return;
  const div = document.createElement('div');
  div.className = 'admin-item-row promo-row';
  div.style.alignItems = 'flex-end';
  div.innerHTML = `
    <div class="form-group" style="margin-bottom:0; flex:1;"><label>الكود</label><input type="text" class="promo-code" placeholder="MAX50" value="${escapeHtml(p.code)}"></div>
    <div class="form-group" style="margin-bottom:0; flex:1;"><label>الخصم (%)</label><input type="number" class="promo-disc" placeholder="10" value="${escapeHtml(p.discount)}"></div>
    <div class="form-group" style="margin-bottom:0; flex:1.5;"><label>ينتهي في</label><input type="datetime-local" class="promo-exp" style="background:var(--bg-color); color:var(--text-main); padding:10px; border-radius:8px; border:1px solid var(--border-color); width:100%;" value="${escapeHtml(p.expiry)}"></div>
    <div class="form-group" style="margin-bottom:0; flex:1.5;"><label>ID المنتج (للكل = فارغ)</label><input type="text" class="promo-prod" placeholder="فارغ = الكل" value="${escapeHtml(p.productId || '')}"></div>
    <button type="button" class="delete-btn remove-promo-btn" style="margin-bottom:2px; padding: 11px 14px;">✕</button>`;
  div.querySelector('.remove-promo-btn').onclick = () => div.remove();
  list.appendChild(div);
};

window.addCategoryInput = (c = { id: '', nameAr: '', name: '', icon: '✨' }) => {
  const list = document.getElementById('categoriesAdminList');
  if (!list) return;
  const div = document.createElement('div');
  div.className = 'admin-item-row category-admin-row';
  div.style.alignItems = 'flex-end';
  div.innerHTML = `
    <div class="form-group" style="margin-bottom:0; flex:1;"><label>ID (إنجليزي بدون مسافات)</label><input type="text" class="cat-id" placeholder="مثال: ai_tools" value="${escapeHtml(c.id)}"></div>
    <div class="form-group" style="margin-bottom:0; flex:1.2;"><label>الاسم (عربي)</label><input type="text" class="cat-ar" placeholder="أدوات ذكاء اصطناعي" value="${escapeHtml(c.nameAr || c.name)}"></div>
    <div class="form-group" style="margin-bottom:0; flex:1.2;"><label>الاسم (En)</label><input type="text" class="cat-en" placeholder="AI Tools" value="${escapeHtml(c.name)}"></div>
    <div class="form-group" style="margin-bottom:0; flex:0.6;"><label>الأيقونة</label><input type="text" class="cat-icon" placeholder="🤖" value="${escapeHtml(c.icon || '✨')}"></div>
    <button type="button" class="delete-btn remove-cat-btn" style="margin-bottom:2px; padding: 11px 14px;">✕</button>`;
  div.querySelector('.remove-cat-btn').onclick = () => div.remove();
  list.appendChild(div);
};

window.handleSelectChange = (selectEl, customInputId) => {
  const customInput = document.getElementById(customInputId);
  if (!customInput) return;
  if (selectEl.value === 'other') {
    customInput.style.display = 'block';
    customInput.value = '';
  } else {
    customInput.style.display = 'none';
    customInput.value = selectEl.value;
  }
};

window.exportOrdersCSV = () => {
  if (!window.checkIsAdmin()) return;
  const merged = new Map();
  if (window.adminAllOrdersMap instanceof Map) {
    window.adminAllOrdersMap.forEach((v, k) => merged.set(k, v));
  }
  (window.storeState.orders || []).forEach(o => merged.set(o.id, o));
  const orders = Array.from(merged.values()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  if (!orders.length) return window.showToast('لا توجد طلبات للتصدير.', 'error');
  const headers = ['OrderID', 'Date', 'Status', 'Email', 'Products', 'FinalPrice', 'Currency', 'FinalPriceEGP', 'PromoCode', 'PaymentMethod', 'TransactionID', 'SenderInfo', 'CustomerData', 'DeliveredCode'];
  const csvEscape = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = orders.map(o => [
    o.id,
    window.formatDate(o.createdAt),
    o.status,
    o.userEmail,
    o.productName,
    o.finalPrice,
    o.currency || 'EGP',
    o.finalPriceEGP || '',
    o.promoCodeUsed || '',
    o.paymentMethod,
    o.transactionId,
    o.senderInfo,
    o.customerData,
    o.deliveredCode || ''
  ].map(csvEscape).join(','));

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bnmax-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  window.showToast('✅ تم تصدير ملف الطلبات CSV', 'success');
};

window.injectAdminDashboard = () => {
  const container = document.getElementById('adminSectionsContainer');
  if (!container || container.dataset.injected === '1') return;
  container.dataset.injected = '1';

  container.innerHTML = `
    <div id="tab-dashboard" class="tab-content active-tab">
      <div class="admin-section">
        <h4>📊 إحصائيات المبيعات والمخزون</h4>
        <div class="admin-stats-grid" id="adminStatsGrid"></div>
        <div id="adminLowStockAlert"></div>
      </div>
      <div class="admin-section"><h4>🖼️ إدارة كافر الموقع الثابت (Hero Banner)</h4><div class="grid-2"><div class="form-group"><label>عنوان (عربي)</label><input type="text" id="heroTitleAr"></div><div class="form-group"><label>عنوان (En)</label><input type="text" id="heroTitleEn"></div></div><div class="form-group"><label>وصف (عربي)</label><textarea id="heroDescAr" rows="2"></textarea></div><div class="form-group"><label>وصف (En)</label><textarea id="heroDescEn" rows="2"></textarea></div><div class="grid-2"><div class="form-group"><label>نص الزر (عربي)</label><input type="text" id="heroBtnAr"></div><div class="form-group"><label>نص الزر (En)</label><input type="text" id="heroBtnEn"></div></div><div class="form-group"><label>صورة خلفية</label><input type="file" id="heroBgFileInput" accept="image/*" class="file-input-styled"></div><button type="button" class="submit-btn" style="width:100%;" onclick="window.saveHeroConfig()">💾 حفظ إعدادات الكافر</button></div>
      <div class="admin-section">
        <h4>⚡ إعدادات شريط الإعلانات العلوي والعروض</h4>
        <div class="toggle-row" style="margin-bottom:12px;"><label class="switch"><input type="checkbox" id="admAnnouncementEnabled" checked><span class="slider"></span></label><span>إظهار شريط الإعلانات في أعلى الموقع</span></div>
        <div class="grid-2">
          <div class="form-group"><label>نص الإعلان (عربي)</label><input type="text" id="admBannerAr" placeholder="اتركه فارغاً لإخفاء الشريط تلقائياً"></div>
          <div class="form-group"><label>نص الإعلان (En - اختياري)</label><input type="text" id="admBannerEn" placeholder="Leave blank to use Arabic text"></div>
        </div>
        <div class="form-group"><label>موعد انتهاء العد التنازلي (اختياري)</label><input type="datetime-local" id="admBannerExpiry" class="file-input-styled"></div>
        <button type="button" class="submit-btn" style="width:100%;" onclick="window.saveBannerSettings()">💾 حفظ إعدادات الإعلان</button>
      </div>
      <div class="admin-section"><h4>🖼️ إدارة السلايدر المتحرك (أقصى حد 6)</h4><div class="form-group"><label>العنوان</label><input type="text" id="slideTitleInput"></div><div class="form-group"><label>الوصف</label><input type="text" id="slideDescInput"></div><div class="form-group"><label>الرابط (اختياري)</label><input type="text" id="slideLinkInput" placeholder="?product=123"></div><div class="form-group"><label>الصورة</label><input type="file" id="slideImgFileInput" accept="image/*" class="file-input-styled"></div><button type="button" class="submit-btn" id="saveSlideBtn" style="width:100%; margin-bottom:15px;" onclick="window.addSlide()">➕ إضافة للسلايدر</button><div id="adminSlidesList"></div></div>
    </div>

    <div id="tab-orders" class="tab-content">
      <div class="admin-section">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <h4 style="margin:0;">⏳ طلبات جديدة</h4>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <select id="adminOrderStatusFilter" class="admin-search-bar" style="width:auto; margin:0;" onchange="window.renderAdminOrders()">
              <option value="all">كل الحالات</option>
              <option value="completed">المكتملة فقط</option>
              <option value="cancelled">الملغية فقط</option>
            </select>
            <button type="button" class="submit-btn" style="padding:8px 14px; font-size:12px;" onclick="window.exportOrdersCSV()">📥 تصدير CSV</button>
          </div>
        </div>
        <input type="search" id="adminOrderSearch" class="admin-search-bar" placeholder="بحث برقم العملية، الإيميل، أو اسم المنتج..." oninput="window.renderAdminOrders()">
        <div id="adminOrdersPending" style="max-height:360px; overflow-y:auto;"></div>
      </div>
      <div class="admin-section" style="margin-top: 20px;"><h4>🗄️ أرشيف الطلبات</h4><div id="adminOrdersArchived" style="max-height:360px; overflow-y:auto;"></div></div>
    </div>

    <div id="tab-products" class="tab-content">
      <div class="admin-section-grid" id="productFormSection">
        <div class="admin-sub-section">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px; border-bottom:1px dashed var(--border-color); padding-bottom:8px;">
            <h5 style="margin:0; border:none; padding:0;">📁 المعلومات الأساسية</h5>
            <button type="button" id="autoTranslateBtn" class="submit-btn" style="padding:6px 14px; font-size:12px;" onclick="window.autoTranslateProductFields()">🌐 ترجمة تلقائية للإنجليزي</button>
          </div>
          <div class="grid-2">
            <div class="toggle-row"><label class="switch"><input type="checkbox" id="newProdActive" checked><span class="slider"></span></label><span>منتج مفعل (يظهر للعملاء)</span></div>
            <div class="toggle-row"><label class="switch"><input type="checkbox" id="newProdFeatured"><span class="slider"></span></label><span style="color:var(--accent-neon);">⭐ تثبيت في أعلى الصفحة</span></div>
          </div>
          <div class="grid-2">
            <div class="form-group"><label>الاسم (عربي)</label><input type="text" id="newProdTitleAr"></div>
            <div class="form-group"><label>الاسم (إنجليزي - يترجم تلقائياً لو فارغ)</label><input type="text" id="newProdTitleEn"></div>
            <div class="form-group"><label>القسم</label><select id="newProdCat"></select></div>
            <div class="form-group"><label>المنصة (للألعاب)</label><select id="newProdPlatform"><option value="">-- بدون --</option><option value="steam">Steam</option><option value="epic">Epic Games</option><option value="playstation">PlayStation</option><option value="xbox">Xbox</option><option value="nintendo">Nintendo</option><option value="ubisoft">Ubisoft</option><option value="ea">EA App</option><option value="battlenet">Battle.net</option></select></div>
          </div>
          <div class="form-group" style="margin-bottom:0;"><label>كلمات البحث (Tags) - افصل بفاصلة</label><input type="text" id="newProdTags" placeholder="مثال: كورة, قدم, فيفا, fifa"></div>
        </div>

        <div class="admin-sub-section">
          <h5>💰 التسعير والباقات (Variants)</h5>
          <p style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">إذا أضفت باقات، سيتم عرض سعر أرخص باقة كسعر أساسي للمنتج تلقائياً.</p>
          <div class="grid-2" id="mainPriceFields">
            <div class="form-group"><label>السعر الأساسي (EGP)</label><input type="number" id="newProdPrice"></div>
            <div class="form-group"><label>السعر القديم (EGP)</label><input type="number" id="newProdOldPrice"></div>
          </div>
          <div class="form-group" id="mainStockField"><label>الكمية العامة</label><input type="number" id="newProdStock" placeholder="فارغ = غير محدود"></div>
          <div id="variantsList" style="display:flex; flex-direction:column; gap:10px; margin-bottom: 14px;"></div>
          <button type="button" class="submit-btn" style="background:transparent; border:1px dashed var(--accent-neon); color:var(--accent-neon); width:100%;" onclick="window.addVariantInput()">+ إضافة باقة / نسخة جديدة</button>
        </div>

        <div class="admin-sub-section">
          <h5 style="color: var(--accent-purple);">🎁 عروض الباندل المزدوج (Bundle Deals)</h5>
          <div class="grid-2">
            <div class="form-group"><label>المنتج الإضافي للباندل</label><select id="newProdBundleId" onchange="window.onBundleProductChange()"><option value="">-- بدون باندل --</option></select></div>
            <div class="form-group"><label>باقة المنتج الإضافي (اختياري)</label><select id="newProdBundleTargetVariant" onchange="window.updateBundleAdminPreview()"><option value="">-- أول باقة متاحة --</option></select></div>
          </div>
          <div class="grid-2">
            <div class="form-group"><label>نسبة خصم الباندل (%)</label><input type="number" id="newProdBundleDiscount" placeholder="مثال: 15" oninput="window.updateBundleAdminPreview()"></div>
            <div class="form-group"><label>معاينة سعر الباندل</label><div id="bundleAdminPreviewBox" style="padding:10px; border-radius:8px; background:var(--bg-color); border:1px solid var(--border-color); font-size:12.5px; color:var(--text-muted);">اختر المنتج ونسبة الخصم للمعاينة.</div></div>
          </div>
        </div>

        <div class="admin-sub-section">
          <h5>📦 التوصيل والاستلام</h5>
          <div class="toggle-row" style="margin-bottom:12px;"><label class="switch"><input type="checkbox" id="newProdRequireData" checked><span class="slider"></span></label><span>يطلب بيانات العميل (آيدي/إيميل) وقت الدفع</span></div>
          <div class="grid-2">
            <div class="form-group">
              <label>وقت التسليم</label>
              <select id="newProdDeliverySelect" onchange="window.handleSelectChange(this, 'newProdDeliveryTime')"><option value="">-- بدون --</option><option value="⚡ تسليم فوري">⚡ تسليم فوري</option><option value="⏱️ من 5 إلى 15 دقيقة">⏱️ من 5 إلى 15 دقيقة</option><option value="⏳ خلال ساعة">⏳ خلال ساعة</option><option value="📅 خلال 24 ساعة">📅 خلال 24 ساعة</option><option value="other">كتابة يدوية...</option></select>
              <input type="text" id="newProdDeliveryTime" style="display:none; margin-top:6px;" placeholder="اكتب وقت التسليم...">
            </div>
            <div class="form-group"><label>رابط تسليم خارجي (للبرامج)</label><input type="text" id="newProdExternalLink" placeholder="https://..."></div>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:6px;">
            <label style="margin:0;">🏦 الخزنة العامة للأكواد (للمنتج بدون باقات - كود في كل سطر)</label>
            <button type="button" class="cancel-btn" style="padding:4px 10px; font-size:11.5px;" onclick="window.syncStockFromVault()">🔄 مطابقة المخزون مع الخزنة</button>
          </div>
          <div class="form-group" style="margin-bottom:0;"><textarea id="newProdVault" style="font-family: monospace; direction: ltr;" rows="3" placeholder="كود في كل سطر..."></textarea></div>
        </div>

        <div class="admin-sub-section">
          <h5>⚡ المعلومات السريعة (تظهر بجوار السعر)</h5>
          <div class="grid-2">
            <div class="form-group">
              <label>نوع الحساب</label>
              <select id="qiAccountSelect" onchange="window.handleSelectChange(this, 'qiAccountCustom')"><option value="">-- اختار --</option><option value="حساب خاص | Private Account">حساب خاص | Private</option><option value="حساب مشترك | Shared Account">حساب مشترك | Shared</option><option value="مفتاح تفعيل | CD Key">مفتاح تفعيل | CD Key</option><option value="شحن مباشر | Direct Top-up">شحن مباشر | Direct Top-up</option><option value="other">أخرى...</option></select>
              <input type="text" id="qiAccountCustom" style="display:none; margin-top:6px;" placeholder="عربي | إنجليزي">
            </div>
            <div class="form-group">
              <label>الضمان</label>
              <select id="qiWarrantySelect" onchange="window.handleSelectChange(this, 'qiWarrantyCustom')"><option value="">-- اختار --</option><option value="مدى الحياة | Lifetime">مدى الحياة | Lifetime</option><option value="سنة كاملة | 1 Year">سنة كاملة | 1 Year</option><option value="30 يوم | 30 Days">30 يوم | 30 Days</option><option value="بدون ضمان | No Warranty">بدون ضمان | No</option><option value="other">أخرى...</option></select>
              <input type="text" id="qiWarrantyCustom" style="display:none; margin-top:6px;" placeholder="عربي | إنجليزي">
            </div>
            <div class="form-group">
              <label>التفعيل/المنطقة</label>
              <select id="qiRegionSelect" onchange="window.handleSelectChange(this, 'qiRegionCustom')"><option value="">-- اختار --</option><option value="عالمي | Global">عالمي | Global</option><option value="تركي | Turkey">تركي | Turkey</option><option value="أرجنتيني | Argentina">أرجنتيني | Argentina</option><option value="مصري | Egypt">مصري | Egypt</option><option value="other">أخرى...</option></select>
              <input type="text" id="qiRegionCustom" style="display:none; margin-top:6px;" placeholder="عربي | إنجليزي">
            </div>
          </div>
        </div>

        <div class="admin-sub-section">
          <h5>🖼️ الوسائط والصور</h5>
          <div class="form-group"><label>رابط فيديو يوتيوب (Trailer)</label><input type="text" id="newProdTrailer" placeholder="https://youtube.com/watch?v=..."></div>
          <div class="grid-2">
            <div>
              <div style="display:flex; justify-content:space-between; align-items:center;"><label>صورة الغلاف (مربع)</label><button type="button" class="delete-btn" style="padding:2px 8px; font-size:11px;" onclick="window.clearProductImageField('cover')">حذف ✕</button></div>
              <input type="file" id="newProdImgFileInput" accept="image/*" class="file-input-styled" onchange="window.previewImage(this, 'previewCover')">
              <input type="text" id="newProdImgUrlInput" placeholder="أو الصق رابط صورة مباشر (https://...)" style="margin-top:6px;" oninput="window.syncImageUrlPreview('newProdImgUrlInput', 'previewCover')">
              <div id="previewCover" class="image-preview-box"><span>معاينة الغلاف</span></div>
            </div>
            <div>
              <div style="display:flex; justify-content:space-between; align-items:center;"><label>البانر الداخلي (مستطيل)</label><button type="button" class="delete-btn" style="padding:2px 8px; font-size:11px;" onclick="window.clearProductImageField('banner')">حذف ✕</button></div>
              <input type="file" id="newProdBannerFileInput" accept="image/*" class="file-input-styled" onchange="window.previewImage(this, 'previewBanner')">
              <input type="text" id="newProdBannerUrlInput" placeholder="أو الصق رابط بانر مباشر (https://...)" style="margin-top:6px;" oninput="window.syncImageUrlPreview('newProdBannerUrlInput', 'previewBanner')">
              <div id="previewBanner" class="image-preview-box"><span>معاينة البانر</span></div>
            </div>
          </div>
          <div class="form-group" style="margin-top:15px;"><label>معرض الصور الإضافية (Gallery)</label><input type="file" id="newProdGallery" multiple accept="image/*" class="file-input-styled" onchange="window.previewGalleryFiles(this)"><div id="previewGallery" class="gallery-preview-grid"></div></div>
        </div>

        <div class="admin-sub-section">
          <h5>📝 التفاصيل والوصف</h5>
          <div class="grid-2">
            <div class="form-group"><label>الوصف (عربي)</label><textarea id="newProdDescAr" rows="3"></textarea></div>
            <div class="form-group"><label>الوصف (إنجليزي - يترجم تلقائياً لو فارغ)</label><textarea id="newProdDescEn" rows="3"></textarea></div>
            <div class="form-group"><label>متطلبات التشغيل (عربي)</label><textarea id="newProdReqAr" rows="2"></textarea></div>
            <div class="form-group"><label>متطلبات التشغيل (إنجليزي - يترجم تلقائياً لو فارغ)</label><textarea id="newProdReqEn" rows="2"></textarea></div>
          </div>
          <div class="form-group"><label>❓ الأسئلة الشائعة</label><textarea id="newProdFaq" rows="2"></textarea></div>
          <div class="grid-2"><div class="form-group"><label>شارة عربي</label><input type="text" id="newProdBadgeAr" placeholder="🔥 عرض حصري"></div><div class="form-group"><label>شارة En (تترجم تلقائياً لو فارغة)</label><input type="text" id="newProdBadgeEn" placeholder="🔥 Exclusive"></div></div>
          <div class="form-group" style="margin-bottom:0;"><label>🛒 اقتراحات السلة (IDs)</label><input type="text" id="newProdCrossSell" placeholder="مثال: 171234, 175678"></div>
        </div>

        <button type="button" class="submit-btn" id="saveProductBtn" style="width:100%; font-size:15px; padding:16px;" onclick="window.saveProduct()">➕ حفظ المنتج ونشره</button>
        <button type="button" class="cancel-btn" id="cancelEditBtn" style="width:100%; margin-top:5px; display:none;" onclick="window.cancelEdit()">إلغاء التعديل والتراجع</button>
      </div>
      <div class="admin-section" style="margin-top:25px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <h4 style="margin:0;">📦 المنتجات الحالية</h4>
          <small id="adminProductStatsSummary" style="color:var(--text-muted); font-weight:600;"></small>
        </div>
        <div id="adminProductFilterBar" style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
          <button type="button" class="tab-btn active" data-prod-filter="all" onclick="window.setAdminProductFilter('all', this)">الكل</button>
          <button type="button" class="tab-btn" data-prod-filter="no_image" onclick="window.setAdminProductFilter('no_image', this)">🖼️ بدون صورة</button>
          <button type="button" class="tab-btn" data-prod-filter="hidden" onclick="window.setAdminProductFilter('hidden', this)">👁️ مخفي</button>
          <button type="button" class="tab-btn" data-prod-filter="low_stock" onclick="window.setAdminProductFilter('low_stock', this)">⚠️ مخزون منخفض</button>
        </div>
        <input type="search" id="adminProductSearch" class="admin-search-bar" placeholder="بحث بالاسم أو ID المنتج..." oninput="window.renderAdminProducts(true)">
        <div id="adminProductsList" style="max-height:420px; overflow-y:auto;"></div>
      </div>
    </div>

    <div id="tab-users" class="tab-content"><div class="admin-section"><h4>👥 قائمة المستخدمين</h4><input type="search" id="adminUserSearch" class="admin-search-bar" placeholder="بحث بالاسم أو البريد الإلكتروني..." oninput="window.renderAdminUsers()"><div id="adminUsersList" style="max-height:420px; overflow-y:auto;"></div></div></div>

    <div id="tab-settings" class="tab-content">
      <div class="admin-section">
        <h4 style="color: var(--accent-purple);">🗂️ إدارة أقسام المتجر (تظهر في الهيدر والشريط الرئيسي)</h4>
        <div id="categoriesAdminList" style="display:flex; flex-direction:column; gap:10px; margin-bottom: 15px;"></div>
        <button type="button" class="submit-btn" style="background:transparent; border:1px dashed var(--accent-purple); color:var(--accent-purple); width:100%;" onclick="window.addCategoryInput()">+ إضافة قسم جديد</button>
      </div>
      <div class="admin-section"><h4 style="color: var(--accent-neon);">🎁 إعدادات الكوبونات الديناميكية</h4><div id="promosList" style="display:flex; flex-direction:column; gap:10px; margin-bottom: 15px;"></div><button type="button" class="submit-btn" style="background:transparent; border:1px dashed var(--accent-neon); color:var(--accent-neon); width:100%;" onclick="window.addPromoInput()">+ إضافة كوبون جديد</button></div>
      <div class="admin-section"><div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px;"><h4 style="margin:0;">💱 أسعار الصرف</h4><button type="button" id="autoCurrencyBtn" onclick="window.autoUpdateCurrencies()" class="submit-btn" style="padding:6px 12px; font-size:12px;">تحديث 🔄</button></div><div class="grid-2"><div class="form-group"><label>SAR</label><input type="number" step="0.001" id="admRateSAR"></div><div class="form-group"><label>AED</label><input type="number" step="0.001" id="admRateAED"></div><div class="form-group"><label>USD</label><input type="number" step="0.0001" id="admRateUSD"></div></div></div>
      <div class="admin-section">
        <h4>📢 الدفع والواتساب</h4>
        <div class="form-group"><label>رقم الواتساب</label><input type="text" id="admWhatsapp"></div>
        <div class="grid-2">
          <div class="form-group"><label>إنستا باي</label><input type="text" id="admInstapay"></div>
          <div class="form-group"><label>فودافون كاش</label><input type="text" id="admVodafone"></div>
          <div class="form-group"><label>أورنج كاش (Orange Cash)</label><input type="text" id="admOrange"></div>
          <div class="form-group"><label>USDT (TRC20)</label><input type="text" id="admCryptoTRC20"></div>
          <div class="form-group"><label>USDT (BEP20)</label><input type="text" id="admCryptoBEP20"></div>
        </div>
        <button type="button" id="saveConfigBtn" class="submit-btn" style="width:100%; margin-top:15px;" onclick="window.saveGeneralSettings()">💾 حفظ الإعدادات والأقسام</button>
      </div>
    </div>

    <div id="tab-seo" class="tab-content"><div class="admin-section"><h4>🔍 مدير السيو (SEO)</h4><div class="form-group"><label>عنوان الموقع</label><input type="text" id="seoTitle"></div><div class="form-group"><label>الوصف</label><textarea id="seoDesc" rows="3"></textarea></div><div class="form-group"><label>كلمات مفتاحية</label><textarea id="seoKeywords" rows="2"></textarea></div><button type="button" class="submit-btn" style="width:100%;" onclick="window.saveSeoSettings()">💾 حفظ</button></div></div>
  `;
  window.initAdminTabs();
  if (window.renderCategoriesBar) window.renderCategoriesBar();
  window.loadAdminData();
};

window.loadAdminData = async () => {
  const s = window.storeState;
  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ''; };
  const hydrateConfigFields = (cfg) => {
    if (!cfg) return;
    const annEl = document.getElementById('admAnnouncementEnabled');
    if (annEl) annEl.checked = cfg.announcementEnabled !== false;
    setVal('admBannerAr', cfg.bannerAr);
    setVal('admBannerEn', cfg.bannerEn);
    setVal('admBannerExpiry', cfg.bannerExpiry);
    setVal('admWhatsapp', cfg.whatsapp);
    if (cfg.heroConfig) {
      setVal('heroTitleAr', cfg.heroConfig.titleAr);
      setVal('heroTitleEn', cfg.heroConfig.titleEn);
      setVal('heroDescAr', cfg.heroConfig.descAr);
      setVal('heroDescEn', cfg.heroConfig.descEn);
      setVal('heroBtnAr', cfg.heroConfig.btnTextAr);
      setVal('heroBtnEn', cfg.heroConfig.btnTextEn);
    }
    const pList = document.getElementById('promosList');
    if (pList) { pList.replaceChildren(); if (cfg.promos) cfg.promos.forEach(p => window.addPromoInput(p)); }
    const cList = document.getElementById('categoriesAdminList');
    if (cList) { cList.replaceChildren(); if (cfg.categories) cfg.categories.forEach(c => window.addCategoryInput(c)); }
    if (cfg.payments) {
      setVal('admInstapay', cfg.payments.instapay);
      setVal('admVodafone', cfg.payments.vodafone);
      setVal('admOrange', cfg.payments.orange);
      setVal('admCryptoTRC20', cfg.payments.cryptoTRC20);
      setVal('admCryptoBEP20', cfg.payments.cryptoBEP20);
    }
    if (cfg.rates) {
      setVal('admRateSAR', cfg.rates.SAR);
      setVal('admRateAED', cfg.rates.AED);
      setVal('admRateUSD', cfg.rates.USD);
    }
    if (cfg.seo) {
      setVal('seoTitle', cfg.seo.title);
      setVal('seoDesc', cfg.seo.desc);
      setVal('seoKeywords', cfg.seo.keywords);
    }
  };

  hydrateConfigFields(s);

  try {
    const cfgSnap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'main'));
    if (cfgSnap.exists()) {
      hydrateConfigFields(cfgSnap.data());
    }
  } catch (e) {}

  try {
    if (window.checkIsAdmin()) {
      const [vaultSnap, allOrdersSnap] = await Promise.all([
        getDocs(collection(db, 'artifacts', appId, 'public', 'data', 'vault')),
        getDocs(collection(db, 'artifacts', appId, 'public', 'data', 'orders'))
      ]);
      const counts = {};
      vaultSnap.forEach(d => {
        const v = d.data() || {};
        let total = countVaultLines(v.generalVaultCodes);
        if (v.variantsVaultCodes && typeof v.variantsVaultCodes === 'object') {
          Object.values(v.variantsVaultCodes).forEach(txt => { total += countVaultLines(txt); });
        }
        counts[d.id] = total;
      });
      window.vaultCountsCache = counts;

      const fullOrdersMap = new Map();
      allOrdersSnap.forEach(d => fullOrdersMap.set(d.id, { id: d.id, ...d.data() }));
      window.adminAllOrdersMap = fullOrdersMap;
    }
  } catch (e) {}

  window.populateBundleProductSelect?.('', '', window.editingProductId || null);
  window.renderAdminProducts();
  window.renderAdminOrders();
  window.renderAdminSlides();
  window.renderAdminStats();
  window.renderAdminUsers();
};

window.saveBannerSettings = async () => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  try {
    const announcementEnabled = document.getElementById('admAnnouncementEnabled')?.checked !== false;
    const bannerAr = document.getElementById('admBannerAr')?.value || '';
    const bannerEn = document.getElementById('admBannerEn')?.value || '';
    const bannerExpiry = document.getElementById('admBannerExpiry')?.value || '';
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'main'), {
      announcementEnabled,
      bannerAr,
      bannerEn,
      bannerExpiry
    }, { merge: true });
    window.storeState.announcementEnabled = announcementEnabled;
    window.storeState.bannerAr = bannerAr;
    window.storeState.bannerEn = bannerEn;
    window.storeState.bannerExpiry = bannerExpiry;
    if (window.renderAnnouncementBar) window.renderAnnouncementBar();
    window.showToast('✅ تم حفظ إعدادات الإعلان بنجاح!', 'success');
  } catch (e) {
    window.showToast('فشل حفظ إعدادات الإعلان', 'error');
  }
};

window.saveHeroConfig = async () => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  try {
    const bgInput = document.getElementById('heroBgFileInput');
    let bgUrl = window.storeState.heroConfig?.bgUrl || '';
    if (bgInput && bgInput.files[0]) {
      bgUrl = await window.uploadImageToImgBB(bgInput.files[0], { isReceipt: false, preset: 'hero' });
    }
    const heroConfig = {
      titleAr: document.getElementById('heroTitleAr').value.trim(),
      titleEn: document.getElementById('heroTitleEn').value.trim(),
      descAr: document.getElementById('heroDescAr').value.trim(),
      descEn: document.getElementById('heroDescEn').value.trim(),
      btnTextAr: document.getElementById('heroBtnAr').value.trim(),
      btnTextEn: document.getElementById('heroBtnEn').value.trim(),
      bgUrl
    };
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'main'), { heroConfig }, { merge: true });
    window.storeState.heroConfig = heroConfig;
    window.renderPromoSlider();
    window.showToast('✅ تم حفظ إعدادات الكافر بنجاح!', 'success');
  } catch (e) {
    window.showToast(e?.message || 'فشل حفظ إعدادات الكافر', 'error');
  }
};

window.autoUpdateCurrencies = async () => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  const btn = document.getElementById('autoCurrencyBtn');
  const origText = btn.innerHTML;
  btn.innerHTML = 'جاري التحديث...';
  btn.disabled = true;
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/EGP');
    if (!res.ok) throw new Error('API Error');
    const data = await res.json();
    if (data && data.rates && data.rates.SAR) {
      document.getElementById('admRateSAR').value = (1 / data.rates.SAR).toFixed(4);
      document.getElementById('admRateAED').value = (1 / data.rates.AED).toFixed(4);
      document.getElementById('admRateUSD').value = (1 / data.rates.USD).toFixed(4);
      window.showToast('تم تحديث الأسعار! اضغط حفظ الإعدادات.', 'success');
    } else throw new Error('Invalid Data');
  } catch (e) {
    window.showToast('فشل جلب الأسعار، حدثها يدوياً.', 'error');
  } finally {
    btn.innerHTML = origText;
    btn.disabled = false;
  }
};

window.renderAdminUsers = () => {
  const list = document.getElementById('adminUsersList');
  if (!list) return;
  const searchVal = (document.getElementById('adminUserSearch')?.value || '').trim().toLowerCase();
  const users = (window.storeState.users || []).filter(u => {
    if (!searchVal) return true;
    return String(u.name || '').toLowerCase().includes(searchVal) || String(u.email || '').toLowerCase().includes(searchVal);
  });
  if (!users.length) {
    list.innerHTML = '<p style="color:var(--text-muted); font-size:13px; text-align:center;">لا يوجد مستخدمون مطابقون.</p>';
    return;
  }
  list.innerHTML = users.map(u => `
    <div class="admin-item-row" style="display:flex; justify-content:space-between;">
      <div><strong style="color:var(--accent-neon);">${escapeHtml(u.name)}</strong><br><small style="color:var(--text-muted);">${escapeHtml(u.email)}</small></div>
      <small style="color:var(--text-muted);">${window.formatDate(u.createdAt)}</small>
    </div>`).join('');
};

window.renderAdminStats = () => {
  const statsGrid = document.getElementById('adminStatsGrid');
  const alertBox = document.getElementById('adminLowStockAlert');
  if (!statsGrid) return;

  const liveOrders = window.storeState.orders || [];
  let orders = liveOrders;
  if (window.adminAllOrdersMap instanceof Map && window.adminAllOrdersMap.size > 0) {
    liveOrders.forEach(o => window.adminAllOrdersMap.set(o.id, o));
    orders = Array.from(window.adminAllOrdersMap.values());
  }
  const totalOrders = orders.length;
  const pendingOrders = orders.filter(o => o.status === 'pending').length;
  const completedOrders = orders.filter(o => o.status === 'completed').length;

  let totalRevenueEGP = 0;
  let todayRevenueEGP = 0;
  const todayStr = new Date().toDateString();

  orders.forEach(o => {
    if (o.status === 'completed') {
      let amountEGP = 0;
      if (o.finalPriceEGP) amountEGP = Number(o.finalPriceEGP);
      else {
        const price = Number(o.finalPrice || 0);
        const currency = o.currency || 'EGP';
        const rate = currency === 'EGP' ? 1 : (window.storeState.rates[currency] || 1);
        amountEGP = price * rate;
      }
      totalRevenueEGP += amountEGP;
      const oDate = o.createdAt?.toDate ? o.createdAt.toDate() : (o.createdAt ? new Date(o.createdAt) : null);
      if (oDate && oDate.toDateString() === todayStr) todayRevenueEGP += amountEGP;
    }
  });

  statsGrid.innerHTML = `
    <div class="admin-stat-card"><div style="font-size:19px; font-weight:800; color:var(--accent-neon);">${totalOrders}</div><div style="font-size:12px; color:var(--text-muted); margin-top:4px;">إجمالي الطلبات</div></div>
    <div class="admin-stat-card"><div style="font-size:19px; font-weight:800; color:var(--warning);">${pendingOrders}</div><div style="font-size:12px; color:var(--text-muted); margin-top:4px;">طلبات معلقة ⏳</div></div>
    <div class="admin-stat-card"><div style="font-size:19px; font-weight:800; color:var(--success);">${completedOrders}</div><div style="font-size:12px; color:var(--text-muted); margin-top:4px;">مكتملة ✅</div></div>
    <div class="admin-stat-card"><div class="price-ltr" style="font-size:17px; font-weight:800; color:var(--accent-neon);">${todayRevenueEGP.toFixed(0)} EGP</div><div style="font-size:11.5px; color:var(--text-muted); margin-top:4px;">مبيعات اليوم</div></div>
    <div class="admin-stat-card"><div class="price-ltr" style="font-size:17px; font-weight:800; color:var(--accent-purple);">${totalRevenueEGP.toFixed(0)} EGP</div><div style="font-size:11.5px; color:var(--text-muted); margin-top:4px;">إجمالي المبيعات</div></div>
  `;

  if (alertBox) {
    const lowStockProds = (window.storeState.products || []).filter(p => {
      if (p.isActive === false) return false;
      if (p.variants && p.variants.length > 0) {
        return p.variants.some(v => v.stockQuantity !== null && v.stockQuantity !== undefined && v.stockQuantity <= 3);
      }
      return p.stockQuantity !== null && p.stockQuantity !== undefined && p.stockQuantity <= 3;
    });
    if (lowStockProds.length > 0) {
      const names = lowStockProds.slice(0, 5).map(p => escapeHtml(p.titleAr || p.title)).join('، ');
      alertBox.innerHTML = `<div class="admin-alert-box">⚠️ تنبيه مخزون منخفض أو منتهي في (${lowStockProds.length}) منتج: <strong>${names}</strong>${lowStockProds.length > 5 ? '...' : ''}</div>`;
    } else {
      alertBox.innerHTML = '';
    }
  }
};

window.renderAdminOrders = () => {
  const pendingList = document.getElementById('adminOrdersPending');
  const archivedList = document.getElementById('adminOrdersArchived');
  const searchInput = document.getElementById('adminOrderSearch');
  const statusFilter = document.getElementById('adminOrderStatusFilter')?.value || 'all';
  if (!pendingList || !archivedList) return;
  [pendingList, archivedList].forEach(el => {
    if (el.dataset.copyBound !== '1') {
      el.dataset.copyBound = '1';
      el.addEventListener('click', (ev) => {
        const copyBtn = ev.target.closest('[data-copy-customer]');
        if (copyBtn) window.copyCustomerData(copyBtn.getAttribute('data-copy-customer') || '');
      });
    }
  });
  pendingList.replaceChildren();
  archivedList.replaceChildren();

  const searchVal = searchInput ? searchInput.value.trim().toLowerCase() : '';
  const orders = window.storeState.orders || [];

  const filteredOrders = orders.filter(o => {
    if (!searchVal) return true;
    const matchName = String(o.productName || '').toLowerCase().includes(searchVal);
    const matchEmail = String(o.userEmail || '').toLowerCase().includes(searchVal);
    const matchTx = String(o.transactionId || '').toLowerCase().includes(searchVal);
    const matchSender = String(o.senderInfo || '').toLowerCase().includes(searchVal);
    return matchName || matchEmail || matchTx || matchSender;
  });

  const pendingOrders = filteredOrders.filter(o => o.status === 'pending');
  const archivedOrders = filteredOrders.filter(o => o.status !== 'pending' && (statusFilter === 'all' || o.status === statusFilter));

  if (!pendingOrders.length) pendingList.innerHTML = '<p style="color:var(--text-muted); font-size:13px; text-align:center; padding:12px;">لا توجد طلبات معلقة مطابقة.</p>';
  if (!archivedOrders.length) archivedList.innerHTML = '<p style="color:var(--text-muted); font-size:13px; text-align:center; padding:12px;">الأرشيف فارغ.</p>';

  const createOrderHTML = (o, isArchived) => {
    const safeProductName = escapeHtml(o.productName);
    const safeEmail = escapeHtml(o.userEmail);
    const safeSender = escapeHtml(o.senderInfo);
    const safeTxId = escapeHtml(o.transactionId || 'غير مسجل');
    const safeCustomerData = escapeHtml(o.customerData);
    const encodedCustomerData = encodeURIComponent(o.customerData || '');
    const safePaymentMethod = escapeHtml(o.paymentMethod || 'EGP');
    const safeDiscount = Number(o.discountApplied) > 0 ? `<span style="color:var(--success); font-weight:bold;">[خصم ${escapeHtml(o.discountApplied)}%]</span>` : '';
    const safePrice = escapeHtml(o.finalPrice);
    const safeCurrency = escapeHtml(o.currency || 'EGP');
    const safePriceEgp = o.finalPriceEGP ? `(≈ ${escapeHtml(o.finalPriceEGP)} EGP)` : '';
    const safeStatus = escapeHtml(o.status || 'pending');
    const receiptView = o.receiptImage
      ? `<div style="margin-top:8px;"><a href="${safeUrlLocal(o.receiptImage)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-neon); text-decoration:underline;">📄 عرض الإيصال</a></div>`
      : `<div style="margin-top:6px;"><small style="color:var(--warning);">📲 لم يُرفق إيصال بالموقع (تحقق من واتساب)</small></div>`;
    const deleteBtn = isArchived ? `<button type="button" class="delete-btn" style="position:absolute; bottom:10px; inset-inline-end:10px; padding:4px 8px; font-size:11px;" onclick="window.deleteAdminOrder('${escapeHtml(o.id)}')">حذف نهائي 🗑️</button>` : '';

    let html = `<div class="admin-item-row" style="flex-direction:column; align-items:flex-start; position:relative; padding-bottom: ${isArchived ? '42px' : '12px'}"><div style="width:100%; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;"><strong>الطلب: <span style="color:var(--accent-neon);">${safeProductName}</span></strong><span style="font-size:11px; color:var(--text-muted);">${escapeHtml(window.formatDate(o.createdAt))}</span></div><div style="width:100%; margin-bottom:8px; line-height:1.65;"><strong>الإيميل:</strong> ${safeEmail}<br><small><strong>السعر:</strong> <span class="price-ltr" style="color:var(--accent-neon);">${safePrice} ${safeCurrency}</span> ${safePriceEgp} ${safeDiscount}</small><br><small><strong>طريقة الدفع:</strong> ${safePaymentMethod} | <strong>محول من:</strong> ${safeSender} | <strong style="color:var(--accent-neon);">رقم العملية:</strong> ${safeTxId}<br><strong style="color:var(--accent-neon);">بيانات الاستلام:</strong> ${safeCustomerData} <button type="button" data-copy-customer="${encodedCustomerData}" style="background:var(--accent-neon); color:#000; border:none; padding:2px 7px; border-radius:4px; font-size:10.5px; font-weight:bold; cursor:pointer;">نسخ</button></small><br>${receiptView}<small style="display:block; margin-top:5px;"><strong>الحالة:</strong> <span style="color:${o.status === 'completed' ? 'var(--success)' : o.status === 'cancelled' ? 'var(--danger)' : 'var(--warning)'}">${safeStatus}</span></small>${isArchived && o.deliveredCode ? `<small style="display:block; color:var(--success);"><strong>الكود المُسلم:</strong> ${escapeHtml(o.deliveredCode)}</small>` : ''}</div>${deleteBtn}`;
    if (!isArchived) {
      html += `<div style="display:flex; gap:8px; width:100%; flex-wrap:wrap; margin-top:5px; border-top:1px dashed var(--border-color); padding-top:10px;"><input type="text" id="code_${escapeHtml(o.id)}" placeholder="اكتب كود التفعيل هنا (أو اتركه فارغاً للسحب من الخزنة)..." value="${escapeHtml(o.deliveredCode || '')}" style="flex:1; min-width:200px; padding:9px; border-radius:8px; background:var(--surface-1); color:var(--text-main); border:1px solid var(--border-color);"><button type="button" class="submit-btn" style="padding:8px 14px;" onclick="window.updateOrderStatus('${escapeHtml(o.id)}', 'completed', this)">إكمال ✅</button><button type="button" class="delete-btn" onclick="window.updateOrderStatus('${escapeHtml(o.id)}', 'cancelled', this)">إلغاء ❌</button></div>`;
    }
    html += `</div>`;
    return html;
  };

  pendingOrders.forEach(o => pendingList.insertAdjacentHTML('beforeend', createOrderHTML(o, false)));
  archivedOrders.forEach(o => archivedList.insertAdjacentHTML('beforeend', createOrderHTML(o, true)));
  if (orders.length >= window.adminOrdersLimit && !searchVal) {
    archivedList.insertAdjacentHTML('beforeend', `<button type="button" class="load-more-btn" style="width:100%; padding:10px; background:transparent; color:var(--accent-neon); border:1px dashed var(--accent-neon); border-radius:8px; cursor:pointer;" onclick="window.loadMoreAdminOrders()">عرض المزيد ⬇️</button>`);
  }
};

window.refundOrderStock = async (order) => {
  if (!order) return;
  let itemsToRefund = [];
  if (order.items && Array.isArray(order.items)) itemsToRefund = order.items;
  else if (order.productIds) itemsToRefund = order.productIds.map(pid => ({ id: pid, title: order.productName || 'منتج' }));
  if (itemsToRefund.length === 0) return;

  const grouped = itemsToRefund.reduce((acc, item) => {
    const key = `${item.id}_${item.variantId || 'none'}`;
    if (!acc[key]) acc[key] = { id: item.id, variantId: item.variantId || null, qty: 0, title: item.title || order.productName };
    acc[key].qty += 1;
    return acc;
  }, {});

  const knownTitles = Object.values(grouped)
    .map(g => String(g.title || '').trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  const parsedDelivered = {};
  if (order.deliveredCode) {
    String(order.deliveredCode).split(' || ').forEach(part => {
      const matchedTitle = knownTitles.find(t => part.startsWith(`${t}: `));
      if (matchedTitle) {
        const codeVal = part.slice(matchedTitle.length + 2).trim();
        if (codeVal) {
          if (!parsedDelivered[matchedTitle]) parsedDelivered[matchedTitle] = [];
          parsedDelivered[matchedTitle].push(codeVal);
        }
        return;
      }
      const idx = part.indexOf(': ');
      if (idx > 0) {
        const tKey = part.slice(0, idx).trim();
        const codeVal = part.slice(idx + 2).trim();
        if (codeVal) {
          if (!parsedDelivered[tKey]) parsedDelivered[tKey] = [];
          parsedDelivered[tKey].push(codeVal);
        }
      }
    });
  }

  const uniquePids = [...new Set(itemsToRefund.map(i => i.id))];

  await runTransaction(db, async (transaction) => {
    const orderRef = doc(db, 'artifacts', appId, 'public', 'data', 'orders', order.id);
    const liveOrdSnap = order.id ? await transaction.get(orderRef) : null;
    if (liveOrdSnap && liveOrdSnap.exists() && liveOrdSnap.data().status !== 'completed') return;

    const prodSnaps = {};
    const vaultSnaps = {};
    for (const pid of uniquePids) {
      const pRef = doc(db, 'artifacts', appId, 'public', 'data', 'products', pid);
      const vRef = doc(db, 'artifacts', appId, 'public', 'data', 'vault', pid);
      const [pSnap, vSnap] = await Promise.all([transaction.get(pRef), transaction.get(vRef)]);
      if (pSnap.exists()) prodSnaps[pid] = { ref: pRef, data: pSnap.data() };
      if (vSnap.exists()) vaultSnaps[pid] = { ref: vRef, data: vSnap.data(), dirty: false };
    }

    for (const key in grouped) {
      const { id, variantId, qty, title } = grouped[key];
      if (prodSnaps[id]) {
        const pData = prodSnaps[id].data;
        if (variantId && pData.variants) {
          const vIndex = pData.variants.findIndex(v => (v.id || v.nameEn) === variantId);
          if (vIndex !== -1 && pData.variants[vIndex].stockQuantity !== undefined && pData.variants[vIndex].stockQuantity !== null) {
            pData.variants[vIndex].stockQuantity += qty;
          }
        } else if (pData.stockQuantity !== undefined && pData.stockQuantity !== null) {
          pData.stockQuantity += qty;
        }
      }

      const vInfo = vaultSnaps[id];
      const returnCodes = parsedDelivered[title] ? parsedDelivered[title].splice(0, qty) : [];
      if (vInfo && returnCodes.length > 0) {
        const vd = vInfo.data;
        if (variantId && vd.variantsVaultCodes && Object.prototype.hasOwnProperty.call(vd.variantsVaultCodes, variantId)) {
          const existing = String(vd.variantsVaultCodes[variantId] || '').split('\n').map(s => s.trim()).filter(Boolean);
          vd.variantsVaultCodes[variantId] = [...returnCodes, ...existing].join('\n');
          vInfo.dirty = true;
        } else if (vd.hasGeneralVault) {
          const existing = String(vd.generalVaultCodes || '').split('\n').map(s => s.trim()).filter(Boolean);
          vd.generalVaultCodes = [...returnCodes, ...existing].join('\n');
          vInfo.dirty = true;
        }
      }
    }

    for (const pid of uniquePids) {
      if (prodSnaps[pid]) {
        const { ref, data } = prodSnaps[pid];
        if (data.variants && data.variants.length > 0) {
          const anyVarAvailable = data.variants.some(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0);
          transaction.update(ref, { variants: data.variants, inStock: anyVarAvailable });
        } else if (data.stockQuantity !== undefined && data.stockQuantity !== null) {
          transaction.update(ref, { stockQuantity: data.stockQuantity, inStock: data.stockQuantity > 0 });
        }
      }
      if (vaultSnaps[pid]?.dirty) {
        transaction.update(vaultSnaps[pid].ref, {
          generalVaultCodes: vaultSnaps[pid].data.generalVaultCodes || '',
          variantsVaultCodes: vaultSnaps[pid].data.variantsVaultCodes || {}
        });
      }
    }
  });
};

window.deleteAdminOrder = async (orderId) => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  const confirmed = await askConfirm('تأكيد الحذف النهائي لهذا الطلب؟', 'حذف الطلب');
  if (!confirmed) return;
  try {
    const order = (window.adminAllOrdersMap?.get(orderId)) || window.storeState.orders.find(o => o.id === orderId);
    if (order && order.status === 'completed') await window.refundOrderStock(order);
    await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'orders', orderId));
    window.adminAllOrdersMap?.delete(orderId);
    window.showToast('🗑️ تم الحذف', 'success');
    window.renderAdminStats?.();
  } catch (e) {
    window.showToast('فشل الحذف', 'error');
  }
};

window._updatingOrderIds = window._updatingOrderIds || new Set();

window.updateOrderStatus = async (orderId, status, triggerBtn = null) => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح لك بتنفيذ هذا الإجراء!', 'error');
  if (window._updatingOrderIds.has(orderId)) return;
  const codeInput = document.getElementById(`code_${orderId}`);
  const order = (window.adminAllOrdersMap?.get(orderId)) || window.storeState.orders.find(o => o.id === orderId);
  const origText = triggerBtn?.textContent;
  window._updatingOrderIds.add(orderId);
  if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = '⏳...'; }

  try {
    const orderRef = doc(db, 'artifacts', appId, 'public', 'data', 'orders', orderId);
    let codeToDeliver = codeInput ? codeInput.value.trim() : (order?.deliveredCode || '');

    if (status === 'cancelled') {
      let targetOrder = order;
      if (!targetOrder?.userEmail) {
        try {
          const liveSnap = await getDoc(orderRef);
          if (liveSnap.exists()) targetOrder = { id: liveSnap.id, ...liveSnap.data() };
        } catch (_) {}
      }
      if (targetOrder) await window.refundOrderStock(targetOrder);
      await updateDoc(orderRef, { status, deliveredCode: codeToDeliver, updatedAt: serverTimestamp() });
      if (targetOrder?.userEmail) {
        sendStoreEmail({
          type: 'order_status',
          status: 'cancelled',
          orderId,
          customerEmail: targetOrder.userEmail,
          productName: targetOrder.productName || ''
        }).catch((mailErr) => {
          console.warn('Order cancellation email failed:', mailErr?.status, mailErr?.message);
        });
      }
      window.showToast('تم إلغاء الطلب!', 'success');
    } else if (status === 'completed') {
      const updatedVaultCounts = {};
      let completedOrderMeta = null;
      await runTransaction(db, async (transaction) => {
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists()) throw new Error('الطلب غير موجود!');
        const dbOrder = orderSnap.data();
        if (dbOrder.status === 'completed') throw new Error('هذا الطلب مكتمل بالفعل!');
        completedOrderMeta = {
          customerEmail: dbOrder.userEmail || order?.userEmail || '',
          productName: dbOrder.productName || order?.productName || '',
          finalPrice: dbOrder.finalPrice ?? order?.finalPrice ?? '',
          currency: dbOrder.currency || order?.currency || 'EGP',
          externalLink: dbOrder.externalLink || order?.externalLink || ''
        };

        const multiCodesArr = [];
        const itemsList = dbOrder.items ? dbOrder.items : (dbOrder.productIds ? dbOrder.productIds.map(id => ({ id })) : []);
        const groupedItems = itemsList.reduce((acc, item) => {
          const key = `${item.id}_${item.variantId || 'main'}`;
          if (!acc[key]) acc[key] = { id: item.id, variantId: item.variantId || null, qty: 0, title: item.title || dbOrder.productName };
          acc[key].qty += 1;
          return acc;
        }, {});

        const uniquePids = [...new Set(itemsList.map(i => i.id))];
        const prodSnapshots = {};
        const vaultSnapshots = {};

        for (const pid of uniquePids) {
          const pRef = doc(db, 'artifacts', appId, 'public', 'data', 'products', pid);
          const pSnap = await transaction.get(pRef);
          if (pSnap.exists()) prodSnapshots[pid] = { ref: pRef, data: pSnap.data() };

          if (!codeToDeliver) {
            const vRef = doc(db, 'artifacts', appId, 'public', 'data', 'vault', pid);
            vaultSnapshots[pid] = { ref: vRef, snap: await transaction.get(vRef) };
          }
        }

        for (const key of Object.keys(groupedItems)) {
          const req = groupedItems[key];
          if (!prodSnapshots[req.id]) continue;
          const pData = prodSnapshots[req.id].data;
          if (req.variantId && pData.variants && pData.variants.length > 0) {
            const vIndex = pData.variants.findIndex(v => (v.id || v.nameEn) === req.variantId);
            if (vIndex !== -1 && pData.variants[vIndex].stockQuantity !== undefined && pData.variants[vIndex].stockQuantity !== null) {
              if (pData.variants[vIndex].stockQuantity < req.qty) {
                throw new Error(`مخزون الباقة (${req.title}) غير كافٍ: المتوفر ${pData.variants[vIndex].stockQuantity}.`);
              }
              pData.variants[vIndex].stockQuantity -= req.qty;
            }
          } else if (pData.stockQuantity !== undefined && pData.stockQuantity !== null) {
            if (pData.stockQuantity < req.qty) {
              throw new Error(`مخزون المنتج (${req.title}) غير كافٍ: المتوفر ${pData.stockQuantity}.`);
            }
            pData.stockQuantity -= req.qty;
          }
        }

        for (const pid of uniquePids) {
          if (!prodSnapshots[pid]) continue;
          const { ref, data } = prodSnapshots[pid];
          if (data.variants && data.variants.length > 0) {
            const anyVarAvailable = data.variants.some(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0);
            transaction.update(ref, { variants: data.variants, inStock: anyVarAvailable });
          } else if (data.stockQuantity !== undefined && data.stockQuantity !== null) {
            transaction.update(ref, { stockQuantity: data.stockQuantity, inStock: data.stockQuantity > 0 });
          }
        }

        if (!codeToDeliver && itemsList.length > 0) {
          for (const key of Object.keys(groupedItems)) {
            const req = groupedItems[key];
            const vaultInfo = vaultSnapshots[req.id];
            if (!vaultInfo || !vaultInfo.snap.exists()) continue;

            const vData = vaultInfo.snap.data();
            const isVariantReq = Boolean(req.variantId);
            const hasVariantSlot = isVariantReq && vData.variantsVaultCodes && Object.prototype.hasOwnProperty.call(vData.variantsVaultCodes, req.variantId);
            const usedVarList = Array.isArray(vData.usedVariantIds) ? vData.usedVariantIds : [];
            const expectsVault = isVariantReq
              ? (hasVariantSlot || usedVarList.includes(req.variantId))
              : Boolean(vData.hasGeneralVault || String(vData.generalVaultCodes || '').trim());

            if (!expectsVault) continue;

            const targetCodesStr = isVariantReq
              ? (hasVariantSlot ? String(vData.variantsVaultCodes[req.variantId] || '') : '')
              : String(vData.generalVaultCodes || '');

            const codes = targetCodesStr.split('\n').map(c => c.trim()).filter(Boolean);
            if (codes.length < req.qty) {
              throw new Error(`الأكواد في خزنة (${req.title}) غير كافية: المتوفر ${codes.length} والمطلوب ${req.qty}.`);
            }
            for (let i = 0; i < req.qty; i++) {
              const extractedCode = codes.shift();
              multiCodesArr.push(`${req.title}: ${extractedCode}`);
            }
            if (isVariantReq) {
              vData.variantsVaultCodes = vData.variantsVaultCodes || {};
              vData.variantsVaultCodes[req.variantId] = codes.join('\n');
              transaction.update(vaultInfo.ref, { variantsVaultCodes: vData.variantsVaultCodes });
            } else {
              vData.generalVaultCodes = codes.join('\n');
              transaction.update(vaultInfo.ref, { generalVaultCodes: vData.generalVaultCodes });
            }

            let remainingTotal = countVaultLines(vData.generalVaultCodes);
            if (vData.variantsVaultCodes && typeof vData.variantsVaultCodes === 'object') {
              Object.values(vData.variantsVaultCodes).forEach(txt => { remainingTotal += countVaultLines(txt); });
            }
            updatedVaultCounts[req.id] = remainingTotal;
          }
          if (multiCodesArr.length > 0) codeToDeliver = multiCodesArr.join(' || ');
        }

        transaction.update(orderRef, { status, deliveredCode: codeToDeliver, updatedAt: serverTimestamp() });
      });

      Object.keys(updatedVaultCounts).forEach(pid => { window.vaultCountsCache[pid] = updatedVaultCounts[pid]; });
      if (Object.keys(updatedVaultCounts).length > 0) window.renderAdminProducts?.(true);
      if (completedOrderMeta?.customerEmail) {
        sendStoreEmail({
          type: 'order_status',
          status: 'completed',
          orderId,
          ...completedOrderMeta,
          deliveredCode: codeToDeliver
        }).catch((mailErr) => {
          console.warn('Order completion email failed:', mailErr?.status, mailErr?.message);
        });
      }
      window.showToast('تم إكمال الطلب، خصم المخزون، وتسليم الكود بنجاح! ✅', 'success');
    }
  } catch (e) {
    console.error(e);
    window.showToast(e?.message || 'خطأ في التحديث', 'error');
  } finally {
    window._updatingOrderIds.delete(orderId);
    if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = origText; }
  }
};

window.removeGalleryImage = (idx) => {
  window.tempGalleryUrls.splice(idx, 1);
  window.renderGalleryPreview(window.tempGalleryUrls);
};

window.renderGalleryPreview = (urls, newFiles = null) => {
  const box = document.getElementById('previewGallery');
  if (!box) return;
  const savedHtml = (urls || []).map((url, i) => `
    <div class="gallery-preview-item">
      <img src="${safeUrlLocal(url)}" style="max-width:100%; max-height:100%; object-fit:contain;">
      <button type="button" class="delete-img-btn" onclick="window.removeGalleryImage(${i})">✕</button>
    </div>`).join('');
  box.innerHTML = savedHtml;

  const filesArr = newFiles ? Array.from(newFiles) : Array.from(document.getElementById('newProdGallery')?.files || []);
  filesArr.forEach(file => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const wrap = document.createElement('div');
      wrap.className = 'gallery-preview-item';
      wrap.title = 'صورة جديدة جاهزة للرفع عند الحفظ';
      wrap.innerHTML = `<img src="${e.target.result}" style="max-width:100%; max-height:100%; object-fit:contain;"><span style="position:absolute; bottom:2px; inset-inline-start:4px; font-size:10px; background:rgba(0,229,255,0.85); color:#000; padding:1px 4px; border-radius:4px; font-weight:700;">جديد</span>`;
      box.appendChild(wrap);
    };
    reader.readAsDataURL(file);
  });
};

window.populateBundleProductSelect = (selectedId = '', selectedVarId = '', excludeProdId = null) => {
  const sel = document.getElementById('newProdBundleId');
  if (!sel) return;
  const products = window.storeState?.products || [];
  sel.innerHTML = '<option value="">-- بدون باندل --</option>';
  products
    .filter(p => p.id !== excludeProdId)
    .forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      const baseP = (p.variants && p.variants.length > 0) ? Math.min(...p.variants.map(v => v.price)) : Number(p.price || 0);
      opt.textContent = `${p.titleAr || p.title} (${baseP} EGP)`;
      sel.appendChild(opt);
    });
  sel.value = selectedId || '';
  window.onBundleProductChange(selectedVarId || '');
};

window.onBundleProductChange = (presetVarId = '') => {
  const prodSel = document.getElementById('newProdBundleId');
  const varSel = document.getElementById('newProdBundleTargetVariant');
  if (!varSel) return;
  const targetId = prodSel?.value || '';
  const targetProd = (window.storeState?.products || []).find(p => p.id === targetId);
  varSel.innerHTML = '<option value="">-- أول باقة متاحة --</option>';
  if (targetProd && Array.isArray(targetProd.variants) && targetProd.variants.length > 0) {
    targetProd.variants.forEach(v => {
      const val = v.id || v.nameEn || '';
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = `${v.nameAr || v.nameEn} (${v.price} EGP)`;
      varSel.appendChild(opt);
    });
    varSel.disabled = false;
  } else {
    varSel.disabled = true;
  }
  varSel.value = typeof presetVarId === 'string' ? presetVarId : '';
  window.updateBundleAdminPreview();
};

window.updateBundleAdminPreview = () => {
  const box = document.getElementById('bundleAdminPreviewBox');
  if (!box) return;
  const targetId = document.getElementById('newProdBundleId')?.value || '';
  const targetVarId = document.getElementById('newProdBundleTargetVariant')?.value || '';
  const disc = Number(document.getElementById('newProdBundleDiscount')?.value) || 0;
  if (!targetId) {
    box.textContent = 'اختر المنتج ونسبة الخصم للمعاينة.';
    return;
  }
  const targetProd = (window.storeState?.products || []).find(p => p.id === targetId);
  if (!targetProd) {
    box.textContent = 'المنتج المختار غير موجود.';
    return;
  }
  const varPrices = Array.from(document.querySelectorAll('#variantsList .var-price'))
    .map(i => Number(i.value))
    .filter(n => n > 0);
  const currentPrice = varPrices.length > 0
    ? Math.min(...varPrices)
    : (Number(document.getElementById('newProdPrice')?.value) || 0);

  let targetPrice = Number(targetProd.price || 0);
  let targetVarLabel = '';
  if (Array.isArray(targetProd.variants) && targetProd.variants.length > 0) {
    const chosenVar = targetVarId
      ? targetProd.variants.find(v => (v.id || v.nameEn) === targetVarId)
      : (targetProd.variants.find(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0) || targetProd.variants[0]);
    if (chosenVar) {
      targetPrice = Number(chosenVar.price || 0);
      targetVarLabel = ` (${chosenVar.nameAr || chosenVar.nameEn})`;
    }
  }
  const origTotal = currentPrice + targetPrice;
  const finalTotal = Math.max(0, origTotal - (origTotal * (disc / 100)));
  const savings = Math.max(0, origTotal - finalTotal);
  box.innerHTML = `<span dir="ltr" style="display:inline-block; font-weight:700; color:var(--success);">${finalTotal.toFixed(0)} EGP</span> <s dir="ltr" style="color:var(--text-muted); margin-inline-start:6px;">${origTotal.toFixed(0)} EGP</s> <span style="display:block; margin-top:2px; font-size:11.5px; color:var(--text-muted);">مع: ${escapeHtml(targetProd.titleAr || targetProd.title)}${escapeHtml(targetVarLabel)} (توفير ${savings.toFixed(0)} EGP)</span>`;
};

window.syncStockFromVault = () => {
  const vaultTxt = document.getElementById('newProdVault')?.value || '';
  const stockInput = document.getElementById('newProdStock');
  if (stockInput) stockInput.value = countVaultLines(vaultTxt);
  let syncedVariants = 0;
  document.querySelectorAll('#variantsList .variant-row').forEach(row => {
    const vVault = row.querySelector('.var-vault')?.value || '';
    const vStock = row.querySelector('.var-stock');
    if (vStock && vVault.trim()) {
      vStock.value = countVaultLines(vVault);
      syncedVariants++;
    }
  });
  window.showToast(
    syncedVariants > 0
      ? `تمت مطابقة المخزون العام و ${syncedVariants} باقة من الخزنة ✅`
      : 'تمت مطابقة المخزون العام مع عدد الأكواد ✅',
    'success'
  );
};

window.clearProductImageField = (kind) => {
  const isCover = kind === 'cover';
  const fileEl = document.getElementById(isCover ? 'newProdImgFileInput' : 'newProdBannerFileInput');
  const urlEl = document.getElementById(isCover ? 'newProdImgUrlInput' : 'newProdBannerUrlInput');
  const boxEl = document.getElementById(isCover ? 'previewCover' : 'previewBanner');
  if (fileEl) fileEl.value = '';
  if (urlEl) urlEl.value = '';
  if (boxEl) boxEl.innerHTML = isCover ? '<span>معاينة الغلاف</span>' : '<span>معاينة البانر</span>';
};

window.syncImageUrlPreview = (inputId, previewBoxId) => {
  const url = safeUrlLocal(document.getElementById(inputId)?.value.trim() || '');
  const box = document.getElementById(previewBoxId);
  if (!box) return;
  const fallbackLabel = previewBoxId === 'previewBanner' ? 'معاينة البانر' : 'معاينة الغلاف';
  box.innerHTML = url
    ? `<img src="${url}" style="max-width:100%; max-height:100%; object-fit:contain;">`
    : `<span>${fallbackLabel}</span>`;
};

window.saveProduct = async () => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  const isActive = document.getElementById('newProdActive').checked;
  const isFeatured = document.getElementById('newProdFeatured').checked;
  const requireData = document.getElementById('newProdRequireData').checked;
  const titleAr = document.getElementById('newProdTitleAr').value.trim();
  let titleEn = document.getElementById('newProdTitleEn').value.trim();
  const category = document.getElementById('newProdCat').value || 'games';
  const platform = document.getElementById('newProdPlatform').value || '';
  const tags = document.getElementById('newProdTags').value.split(',').map(t => t.trim()).filter(t => t);
  let price = Number(document.getElementById('newProdPrice').value) || 0;
  const oldPrice = Number(document.getElementById('newProdOldPrice').value) || 0;

  const stockInputVal = document.getElementById('newProdStock').value;
  const stockQuantity = stockInputVal !== '' ? Number(stockInputVal) : null;

  const deliveryTime = document.getElementById('newProdDeliveryTime').value;
  const externalLink = document.getElementById('newProdExternalLink').value.trim();
  const generalVaultCodes = document.getElementById('newProdVault').value || '';

  const bundleProductId = document.getElementById('newProdBundleId')?.value.trim() || '';
  const rawBundleVarId = document.getElementById('newProdBundleTargetVariant')?.value.trim() || '';
  const bundleTargetVariantId = bundleProductId ? rawBundleVarId : '';
  const bundleDiscount = bundleProductId ? (Number(document.getElementById('newProdBundleDiscount')?.value) || 0) : 0;

  const qiAccount = document.getElementById('qiAccountCustom').value;
  const qiWarranty = document.getElementById('qiWarrantyCustom').value;
  const qiRegion = document.getElementById('qiRegionCustom').value;
  const quickInfo = {
    accountAr: qiAccount.split('|')[0]?.trim() || '',
    accountEn: qiAccount.split('|')[1]?.trim() || qiAccount,
    warrantyAr: qiWarranty.split('|')[0]?.trim() || '',
    warrantyEn: qiWarranty.split('|')[1]?.trim() || qiWarranty,
    regionAr: qiRegion.split('|')[0]?.trim() || '',
    regionEn: qiRegion.split('|')[1]?.trim() || qiRegion
  };
  const trailerUrl = document.getElementById('newProdTrailer').value.trim();
  const descAr = document.getElementById('newProdDescAr').value;
  let descEn = document.getElementById('newProdDescEn').value;
  const reqAr = document.getElementById('newProdReqAr').value;
  let reqEn = document.getElementById('newProdReqEn').value;
  const faqText = document.getElementById('newProdFaq').value;
  const badgeAr = document.getElementById('newProdBadgeAr').value;
  let badgeEn = document.getElementById('newProdBadgeEn').value;
  const crossSellIds = document.getElementById('newProdCrossSell').value.split(',').map(id => id.trim()).filter(id => id);

  const btn = document.getElementById('saveProductBtn');
  const origText = btn.textContent;
  btn.textContent = 'جاري الترجمة والرفع ⏳...';
  btn.disabled = true;

  try {
    const transTasks = [];
    if (titleAr && !titleEn) transTasks.push(window.translateArToEn(titleAr).then(v => { titleEn = v; }));
    if (descAr && !descEn) transTasks.push(window.translateArToEn(descAr).then(v => { descEn = v; }));
    if (reqAr && !reqEn) transTasks.push(window.translateArToEn(reqAr).then(v => { reqEn = v; }));
    if (badgeAr && !badgeEn) transTasks.push(window.translateArToEn(badgeAr).then(v => { badgeEn = v; }));

    const variants = [];
    const variantsVaultMap = {};
    const usedVariantIds = [];
    const varRows = document.querySelectorAll('#variantsList .variant-row');
    for (const row of varRows) {
      const vId = row.dataset.variantId || `v_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
      const nameAr = row.querySelector('.var-ar').value.trim();
      let nameEn = row.querySelector('.var-en').value.trim();
      const vPriceRaw = row.querySelector('.var-price').value.trim();
      const vPrice = Number(vPriceRaw);
      const vOld = Number(row.querySelector('.var-old').value) || 0;
      const vStock = row.querySelector('.var-stock').value;
      const vVault = row.querySelector('.var-vault').value;
      if (!nameAr && !vPriceRaw && !vVault.trim()) continue;
      if (!nameAr || !(vPrice > 0)) {
        btn.textContent = origText;
        btn.disabled = false;
        return window.showToast('تحقق من اسم وسعر كل باقة مضافة قبل الحفظ!', 'error');
      }
      const varEntry = { id: vId, nameAr, nameEn, price: vPrice, oldPrice: vOld, stockQuantity: vStock !== '' ? Number(vStock) : null };
      if (!nameEn) transTasks.push(window.translateArToEn(nameAr).then(v => { varEntry.nameEn = v; }));
      variants.push(varEntry);
      if (vVault && vVault.trim()) {
        variantsVaultMap[vId] = vVault;
        usedVariantIds.push(vId);
      }
    }
    await Promise.all(transTasks);

    if (variants.length > 0) price = Math.min(...variants.map(v => v.price));
    if (!titleAr || price <= 0) {
      btn.textContent = origText;
      btn.disabled = false;
      return window.showToast('تأكد من الاسم والسعر!', 'error');
    }

    const targetProductId = window.editingProductId || Date.now().toString();
    const oldP = window.editingProductId ? window.storeState.products.find(p => p.id === window.editingProductId) : null;
    const coverUrlEl = document.getElementById('newProdImgUrlInput');
    const bannerUrlEl = document.getElementById('newProdBannerUrlInput');
    let imgUrl = coverUrlEl ? (coverUrlEl.value.trim() ? safeUrlLocal(coverUrlEl.value.trim()) : '') : (oldP?.imgUrl || '');
    let bannerUrl = bannerUrlEl ? (bannerUrlEl.value.trim() ? safeUrlLocal(bannerUrlEl.value.trim()) : '') : (oldP?.bannerUrl || '');
    const gallery = Array.isArray(window.tempGalleryUrls) ? [...window.tempGalleryUrls] : [];

    let compTotals = { orig: 0, comp: 0, count: 0 };
    const trackCompression = (info) => {
      if (!info) return;
      compTotals.orig += info.originalSize || 0;
      compTotals.comp += info.compressedSize || 0;
      compTotals.count += 1;
    };
    const uploadTasks = [];
    const coverInput = document.getElementById('newProdImgFileInput');
    if (coverInput && coverInput.files[0]) {
      uploadTasks.push(window.uploadImageToImgBB(coverInput.files[0], { isReceipt: false, preset: 'cover', onCompressed: trackCompression }).then(url => { imgUrl = url; }));
    }
    const bannerInput = document.getElementById('newProdBannerFileInput');
    if (bannerInput && bannerInput.files[0]) {
      uploadTasks.push(window.uploadImageToImgBB(bannerInput.files[0], { isReceipt: false, preset: 'banner', onCompressed: trackCompression }).then(url => { bannerUrl = url; }));
    }
    const galleryInput = document.getElementById('newProdGallery');
    if (galleryInput && galleryInput.files.length > 0) {
      const galResults = [];
      Array.from(galleryInput.files).forEach((f, idx) => {
        uploadTasks.push(window.uploadImageToImgBB(f, { isReceipt: false, preset: 'gallery', onCompressed: trackCompression }).then(url => { galResults[idx] = url; }));
      });
      await Promise.all(uploadTasks);
      galResults.forEach(u => { if (u) gallery.push(u); });
    } else {
      await Promise.all(uploadTasks);
    }
    const compInfo = compTotals.count > 0 ? { originalSize: compTotals.orig, compressedSize: compTotals.comp } : null;

    let computedInStock = true;
    if (variants.length > 0) {
      computedInStock = variants.some(v => v.stockQuantity === null || v.stockQuantity === undefined || v.stockQuantity > 0);
    } else if (stockQuantity !== null) {
      computedInStock = stockQuantity > 0;
    }

    const prodData = {
      isActive, isFeatured, requireData, titleAr, titleEn, category, platform, tags,
      price, oldPrice, inStock: computedInStock, stockQuantity, deliveryTime, externalLink,
      bundleProductId, bundleTargetVariantId, bundleDiscount, quickInfo, trailerUrl, imgUrl, bannerUrl, gallery,
      descAr, descEn, reqAr, reqEn, faqText, badgeAr, badgeEn, crossSellIds, variants
    };

    if (window.editingProductId) {
      await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'products', window.editingProductId), prodData);
    } else {
      await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'products', targetProductId), prodData);
    }

    const vaultRef = doc(db, 'artifacts', appId, 'public', 'data', 'vault', targetProductId);
    let existingUsedVariantIds = [];
    if (window.editingProductId) {
      try {
        const oldVaultSnap = await getDoc(vaultRef);
        if (oldVaultSnap.exists() && Array.isArray(oldVaultSnap.data().usedVariantIds)) {
          existingUsedVariantIds = oldVaultSnap.data().usedVariantIds;
        }
      } catch (_) {}
    }

    const activeVariantIds = new Set(variants.map(v => v.id));
    existingUsedVariantIds.forEach(prevVId => {
      if (activeVariantIds.has(prevVId) && !usedVariantIds.includes(prevVId)) {
        usedVariantIds.push(prevVId);
        if (!Object.prototype.hasOwnProperty.call(variantsVaultMap, prevVId)) {
          variantsVaultMap[prevVId] = '';
        }
      }
    });

    await setDoc(vaultRef, {
      generalVaultCodes,
      variantsVaultCodes: variantsVaultMap,
      hasGeneralVault: Boolean(generalVaultCodes.trim()),
      usedVariantIds
    });

    let totalCodes = countVaultLines(generalVaultCodes);
    Object.values(variantsVaultMap).forEach(txt => { totalCodes += countVaultLines(txt); });
    window.vaultCountsCache[targetProductId] = totalCodes;

    const compNote = compInfo ? ` (ضغط الصور: ${formatImageBytes(compInfo.originalSize)} ← ${formatImageBytes(compInfo.compressedSize)})` : '';
    window.showToast((window.editingProductId ? '✏️ تم التعديل!' : '📦 تمت الإضافة بنجاح!') + compNote, 'success');
    window.cancelEdit();
  } catch (e) {
    console.error(e);
    window.showToast(e?.message || 'فشل العملية', 'error');
  } finally {
    btn.textContent = origText;
    btn.disabled = false;
  }
};

window.editProduct = async (id) => {
  const p = window.storeState.products.find(x => x.id === id);
  if (!p) return;

  // إعادة ضبط قوائم التوصيل والمعلومات السريعة قبل التعبئة لمنع بقاء بيانات منتج سابق
  ['newProdDeliverySelect', 'qiAccountSelect', 'qiWarrantySelect', 'qiRegionSelect'].forEach(selId => {
    const el = document.getElementById(selId);
    if (el) el.value = '';
  });
  ['newProdDeliveryTime', 'qiAccountCustom', 'qiWarrantyCustom', 'qiRegionCustom'].forEach(inpId => {
    const el = document.getElementById(inpId);
    if (el) { el.value = ''; el.style.display = 'none'; }
  });

  document.getElementById('newProdActive').checked = p.isActive !== false;
  document.getElementById('newProdFeatured').checked = p.isFeatured === true;
  document.getElementById('newProdRequireData').checked = p.requireData !== false;

  const setVal = (elmId, val) => { const el = document.getElementById(elmId); if (el) el.value = val ?? ''; };
  setVal('newProdTitleAr', p.titleAr || p.title);
  setVal('newProdTitleEn', p.titleEn || p.title);
  setVal('newProdCat', p.category || 'games');
  setVal('newProdPlatform', p.platform);
  setVal('newProdTags', p.tags ? p.tags.join(', ') : '');
  setVal('newProdPrice', p.price);
  setVal('newProdOldPrice', p.oldPrice);
  setVal('newProdStock', p.stockQuantity !== undefined && p.stockQuantity !== null ? p.stockQuantity : '');
  setVal('newProdExternalLink', p.externalLink);
  setVal('newProdTrailer', p.trailerUrl);
  window.populateBundleProductSelect(p.bundleProductId || '', p.bundleTargetVariantId || '', id);
  setVal('newProdBundleDiscount', p.bundleDiscount);
  setVal('newProdDescAr', p.descAr);
  setVal('newProdDescEn', p.descEn);
  setVal('newProdReqAr', p.reqAr);
  setVal('newProdReqEn', p.reqEn);
  setVal('newProdFaq', p.faqText);
  setVal('newProdBadgeAr', p.badgeAr);
  setVal('newProdBadgeEn', p.badgeEn);
  setVal('newProdCrossSell', p.crossSellIds ? p.crossSellIds.join(', ') : '');

  const clonedVariants = p.variants ? p.variants.map(v => ({ ...v })) : [];

  try {
    const vaultSnap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'vault', id));
    if (vaultSnap.exists()) {
      const vData = vaultSnap.data();
      setVal('newProdVault', vData.generalVaultCodes || '');
      clonedVariants.forEach(v => {
        const vMap = vData.variantsVaultCodes || {};
        if (vMap[v.id] !== undefined) {
          v.vaultCodes = vMap[v.id];
        } else if (v.nameEn && vMap[v.nameEn] !== undefined) {
          v.vaultCodes = vMap[v.nameEn];
        }
      });
    } else {
      setVal('newProdVault', '');
    }
  } catch (e) {}

  const handleDropdownCustom = (selectId, inputId, val) => {
    const selectEl = document.getElementById(selectId);
    const inputEl = document.getElementById(inputId);
    if (!selectEl || !inputEl) return;
    const arPrefix = String(val || '').split('|')[0]?.trim();
    let matched = false;
    for (const opt of selectEl.options) {
      if (opt.value && (opt.value === val || (arPrefix && opt.value.split('|')[0]?.trim() === arPrefix))) {
        selectEl.value = opt.value;
        inputEl.style.display = 'none';
        inputEl.value = opt.value;
        matched = true;
        break;
      }
    }
    if (!matched && val) {
      selectEl.value = 'other';
      inputEl.style.display = 'block';
      inputEl.value = val;
    }
  };

  if (p.deliveryTime) handleDropdownCustom('newProdDeliverySelect', 'newProdDeliveryTime', p.deliveryTime);
  if (p.quickInfo) {
    handleDropdownCustom('qiAccountSelect', 'qiAccountCustom', (p.quickInfo.accountAr || '') + (p.quickInfo.accountEn ? ' | ' + p.quickInfo.accountEn : ''));
    handleDropdownCustom('qiWarrantySelect', 'qiWarrantyCustom', (p.quickInfo.warrantyAr || '') + (p.quickInfo.warrantyEn ? ' | ' + p.quickInfo.warrantyEn : ''));
    handleDropdownCustom('qiRegionSelect', 'qiRegionCustom', (p.quickInfo.regionAr || '') + (p.quickInfo.regionEn ? ' | ' + p.quickInfo.regionEn : ''));
  }

  const list = document.getElementById('variantsList');
  if (list) {
    list.replaceChildren();
    clonedVariants.forEach(v => window.addVariantInput(v));
  }
  const coverFile = document.getElementById('newProdImgFileInput');
  if (coverFile) coverFile.value = '';
  const bannerFile = document.getElementById('newProdBannerFileInput');
  if (bannerFile) bannerFile.value = '';
  const galFile = document.getElementById('newProdGallery');
  if (galFile) galFile.value = '';
  setVal('newProdImgUrlInput', p.imgUrl || '');
  setVal('newProdBannerUrlInput', p.bannerUrl || '');

  const coverBox = document.getElementById('previewCover');
  if (coverBox) coverBox.innerHTML = p.imgUrl ? `<img src="${safeUrlLocal(p.imgUrl)}" style="max-width:100%; max-height:100%; object-fit:contain;">` : '<span>معاينة الغلاف</span>';
  const bannerBox = document.getElementById('previewBanner');
  if (bannerBox) bannerBox.innerHTML = p.bannerUrl ? `<img src="${safeUrlLocal(p.bannerUrl)}" style="max-width:100%; max-height:100%; object-fit:contain;">` : '<span>معاينة البانر</span>';
  window.tempGalleryUrls = p.gallery ? [...p.gallery] : [];
  window.renderGalleryPreview(window.tempGalleryUrls);

  window.editingProductId = id;
  window.updateBundleAdminPreview();
  document.getElementById('saveProductBtn').innerHTML = '💾 حفظ التعديلات';
  document.getElementById('cancelEditBtn').style.display = 'block';
  document.getElementById('productFormSection').scrollIntoView({ behavior: 'smooth' });
};

window.duplicateProduct = async (id) => {
  await window.editProduct(id);
  window.editingProductId = null;
  const titleArEl = document.getElementById('newProdTitleAr');
  if (titleArEl && titleArEl.value) titleArEl.value = `${titleArEl.value} (نسخة)`;
  const titleEnEl = document.getElementById('newProdTitleEn');
  if (titleEnEl && titleEnEl.value) titleEnEl.value = `${titleEnEl.value} (Copy)`;
  const vaultEl = document.getElementById('newProdVault');
  if (vaultEl) vaultEl.value = '';
  document.querySelectorAll('#variantsList .variant-row .var-vault').forEach(el => { el.value = ''; });
  window.populateBundleProductSelect(
    document.getElementById('newProdBundleId')?.value || '',
    document.getElementById('newProdBundleTargetVariant')?.value || '',
    null
  );
  const saveBtn = document.getElementById('saveProductBtn');
  if (saveBtn) saveBtn.innerHTML = '➕ حفظ المنتج ونشره';
  const cancelBtn = document.getElementById('cancelEditBtn');
  if (cancelBtn) cancelBtn.style.display = 'none';
  window.showToast('تم نسخ بيانات المنتج كمنتج جديد 📋 عدّل الاسم ثم اضغط حفظ.', 'info');
};

window.cancelEdit = () => {
  window.editingProductId = null;
  window.tempGalleryUrls = [];
  document.getElementById('saveProductBtn').innerHTML = '➕ حفظ المنتج ونشره';
  document.getElementById('cancelEditBtn').style.display = 'none';
  document.querySelectorAll('#productFormSection input[type="text"], #productFormSection input[type="number"], #productFormSection input[type="file"], #productFormSection textarea, #productFormSection select').forEach(el => {
    if (el.id !== 'newProdCat' && el.id !== 'newProdPlatform') el.value = '';
  });
  ['newProdDeliveryTime', 'qiAccountCustom', 'qiWarrantyCustom', 'qiRegionCustom'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  document.querySelectorAll('#productFormSection input[type="checkbox"]').forEach(el => el.checked = true);
  document.getElementById('newProdFeatured').checked = false;
  document.getElementById('variantsList').replaceChildren();
  document.getElementById('previewCover').innerHTML = '<span>معاينة الغلاف</span>';
  document.getElementById('previewBanner').innerHTML = '<span>معاينة البانر</span>';
  document.getElementById('previewGallery').innerHTML = '';
  window.populateBundleProductSelect('', '', null);
};

window.toggleProductActiveQuick = async (id, currentActive) => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  try {
    await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'products', id), { isActive: !currentActive });
    window.showToast(!currentActive ? 'تم تفعيل المنتج ✅' : 'تم إخفاء المنتج 👁️', 'success');
  } catch (e) {
    window.showToast('فشل تحديث حالة المنتج', 'error');
  }
};

window.setAdminProductFilter = (filterKey, btnEl) => {
  window.adminProductFilter = filterKey || 'all';
  document.querySelectorAll('#adminProductFilterBar .tab-btn').forEach(b => b.classList.remove('active'));
  if (btnEl) btnEl.classList.add('active');
  window.renderAdminProducts(true);
};

window.renderAdminProducts = (skipBundleRefresh = false) => {
  const list = document.getElementById('adminProductsList');
  const searchInput = document.getElementById('adminProductSearch');
  if (!list) return;
  list.replaceChildren();

  const searchVal = searchInput ? searchInput.value.trim().toLowerCase() : '';
  const filterKey = window.adminProductFilter || 'all';
  const products = window.storeState.products || [];

  const summaryEl = document.getElementById('adminProductStatsSummary');
  if (summaryEl) {
    const activeCount = products.filter(p => p.isActive !== false).length;
    const hiddenCount = products.length - activeCount;
    const noImgCount = products.filter(p => !safeUrlLocal(p.imgUrl)).length;
    summaryEl.textContent = `الإجمالي: ${products.length} | مفعل: ${activeCount} | مخفي: ${hiddenCount} | بدون صورة: ${noImgCount}`;
  }

  if (!skipBundleRefresh) {
    const curBundleId = document.getElementById('newProdBundleId')?.value || '';
    const curBundleVarId = document.getElementById('newProdBundleTargetVariant')?.value || '';
    window.populateBundleProductSelect?.(curBundleId, curBundleVarId, window.editingProductId || null);
  }

  const isLowStockProd = (p) => {
    if (p.variants && p.variants.length > 0) {
      return p.variants.some(v => v.stockQuantity !== null && v.stockQuantity !== undefined && v.stockQuantity <= 3);
    }
    return p.stockQuantity !== null && p.stockQuantity !== undefined && p.stockQuantity <= 3;
  };

  const filteredProds = products.filter(p => {
    if (filterKey === 'no_image' && safeUrlLocal(p.imgUrl)) return false;
    if (filterKey === 'hidden' && p.isActive !== false) return false;
    if (filterKey === 'low_stock' && !isLowStockProd(p)) return false;
    if (!searchVal) return true;
    const titleAr = String(p.titleAr || p.title || '').toLowerCase();
    const titleEn = String(p.titleEn || '').toLowerCase();
    const id = String(p.id || '').toLowerCase();
    return titleAr.includes(searchVal) || titleEn.includes(searchVal) || id.includes(searchVal);
  });

  if (!filteredProds.length) {
    list.innerHTML = '<p style="color:var(--text-muted); font-size:13px; text-align:center; padding:15px;">لا توجد منتجات مطابقة للبحث.</p>';
    return;
  }

  filteredProds.forEach(p => {
    const active = p.isActive !== false;
    const statusText = !active ? '<span style="color:var(--text-muted);">[مخفي]</span>' : '<span style="color:var(--success);">[مفعل]</span>';
    const featuredText = p.isFeatured ? '<span style="color:var(--accent-neon);">⭐ تثبيت</span>' : '';
    const safeImg = safeUrlLocal(p.imgUrl);
    const noImgBadge = !safeImg ? '<span style="color:var(--warning); font-size:11px; margin-inline-start:6px;">[بدون صورة 🖼️]</span>' : '';
    const thumbSrc = safeImg || 'Bn-max.jpg';
    const vaultCount = window.vaultCountsCache && Object.prototype.hasOwnProperty.call(window.vaultCountsCache, p.id)
      ? window.vaultCountsCache[p.id]
      : null;
    const vaultBadge = vaultCount !== null
      ? `<span style="color:${vaultCount > 0 ? 'var(--success)' : 'var(--danger)'}; margin-inline-start:8px;">[خزنة: ${vaultCount} كود]</span>`
      : '';
    const stockText = (p.variants && p.variants.length > 0)
      ? (p.variants.some(v => v.stockQuantity === undefined || v.stockQuantity === null || v.stockQuantity > 0) ? 'متاح (باقات)' : 'باقات نفذت')
      : (p.inStock && (p.stockQuantity === undefined || p.stockQuantity === null || p.stockQuantity > 0)
        ? `متاح (${p.stockQuantity !== undefined && p.stockQuantity !== null ? p.stockQuantity : '∞'})`
        : 'نفذت الكمية');
    const title = p.titleAr || p.title || '';

    const row = document.createElement('div');
    row.className = 'admin-item-row';
    row.innerHTML = `
      <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:200px;">
        <img src="${thumbSrc}" alt="${escapeHtml(title)}" loading="lazy" style="width:44px; height:44px; object-fit:contain; padding:2px; border-radius:8px; border:1px solid var(--border-color); flex-shrink:0; background:var(--surface-1);">
        <span style="flex:1; line-height:1.6;">
          ${statusText} ${featuredText} <strong>${escapeHtml(title)}</strong>${noImgBadge}
          <small style="color:var(--accent-neon); font-family:monospace;">(ID: ${escapeHtml(p.id)})</small>
          <button type="button" class="copy-prod-id-btn" style="background:var(--surface-1); color:var(--accent-neon); border:1px solid var(--border-color); padding:2px 8px; border-radius:4px; font-size:11px; cursor:pointer; margin-inline-start:5px;">نسخ ID 📋</button>
          - ${p.price} EGP <br><small><strong>المخزون:</strong> ${stockText}${vaultBadge}</small>
        </span>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" class="cancel-btn dup-prod-btn" style="padding:6px 10px; font-size:12px;">نسخ 📋</button>
        <button type="button" class="cancel-btn toggle-prod-btn" style="padding:6px 10px; font-size:12px;">${active ? 'إخفاء' : 'تفعيل'}</button>
        <button type="button" class="submit-btn edit-prod-btn" style="padding:6px 12px; font-size:12px;">تعديل</button>
        <button type="button" class="delete-btn delete-prod-btn">حذف</button>
      </div>`;

    row.querySelector('.copy-prod-id-btn').onclick = () => navigator.clipboard?.writeText(p.id).then(() => window.showToast('تم نسخ الـ ID بنجاح 📋', 'success')).catch(() => {});
    row.querySelector('.dup-prod-btn').onclick = () => window.duplicateProduct(p.id);
    row.querySelector('.toggle-prod-btn').onclick = () => window.toggleProductActiveQuick(p.id, active);
    row.querySelector('.edit-prod-btn').onclick = () => window.editProduct(p.id);
    row.querySelector('.delete-prod-btn').onclick = () => window.deleteProduct(p.id);
    list.appendChild(row);
  });
};

window.deleteProduct = async (id) => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح', 'error');
  const confirmed = await askConfirm('هل أنت متأكد من حذف هذا المنتج وخزنة أكواده نهائياً؟', 'حذف المنتج');
  if (!confirmed) return;
  try {
    await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'products', id));
    await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'vault', id));
    window.showToast('تم الحذف', 'success');
  } catch (e) {
    window.showToast('فشل الحذف', 'error');
  }
};

window.addSlide = async () => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  const title = document.getElementById('slideTitleInput').value.trim();
  const desc = document.getElementById('slideDescInput').value.trim();
  const link = document.getElementById('slideLinkInput').value.trim();
  const fileInput = document.getElementById('slideImgFileInput');
  if (!title || !fileInput || !fileInput.files[0]) return window.showToast('أدخل العنوان واختار صورة!', 'error');
  if ((window.storeState.slides ? window.storeState.slides.length : 0) >= 6) return window.showToast('أقصى حد 6 صور!', 'error');
  const btn = document.getElementById('saveSlideBtn');
  const origText = btn.textContent;
  btn.textContent = 'جاري الإضافة ⏳...';
  btn.disabled = true;
  try {
    const imgUrl = await window.uploadImageToImgBB(fileInput.files[0], { isReceipt: false, preset: 'slide' });
    const slides = window.storeState.slides ? [...window.storeState.slides] : [];
    slides.push({ title, desc, link, imgUrl });
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'main'), { slides }, { merge: true });
    window.showToast('تمت الإضافة!', 'success');
    document.getElementById('slideTitleInput').value = '';
    document.getElementById('slideDescInput').value = '';
    document.getElementById('slideLinkInput').value = '';
    document.getElementById('slideImgFileInput').value = '';
    window.storeState.slides = slides;
    window.renderAdminSlides();
    window.renderPromoSlider();
  } catch (e) {
    window.showToast(e?.message || 'فشل الإضافة', 'error');
  } finally {
    btn.textContent = origText;
    btn.disabled = false;
  }
};

window.deleteSlide = async (idx) => {
  if (!window.checkIsAdmin()) return;
  const confirmed = await askConfirm('هل تريد حذف هذا السلايد؟', 'حذف السلايد');
  if (!confirmed) return;
  try {
    const slides = [...window.storeState.slides];
    slides.splice(idx, 1);
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'main'), { slides }, { merge: true });
    window.storeState.slides = slides;
    window.renderAdminSlides();
    window.renderPromoSlider();
    window.showToast('تم الحذف', 'success');
  } catch (e) {}
};

window.renderAdminSlides = () => {
  const list = document.getElementById('adminSlidesList');
  if (!list) return;
  if (!window.storeState.slides || window.storeState.slides.length === 0) {
    list.innerHTML = '<div style="background: rgba(245,158,11,0.1); border: 1px solid var(--warning); padding: 14px; border-radius: 8px; color: var(--warning); text-align: center; font-size: 13px; margin-top:12px;">⚠️ السلايدر فارغ!</div>';
  } else {
    list.innerHTML = window.storeState.slides.map((s, i) => `
      <div class="admin-item-row">
        <span style="flex:1;"><strong>${escapeHtml(s.title)}</strong><br><small style="color:var(--accent-neon);">${s.link ? '🔗 ' + escapeHtml(s.link) : 'بدون توجيه'}</small></span>
        <button type="button" class="delete-btn" onclick="window.deleteSlide(${i})">حذف 🗑️</button>
      </div>`).join('');
  }
};

window.saveGeneralSettings = async () => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  try {
    const rates = {
      SAR: Number(document.getElementById('admRateSAR').value),
      AED: Number(document.getElementById('admRateAED').value),
      USD: Number(document.getElementById('admRateUSD').value)
    };
    if (!(rates.SAR > 0 && rates.AED > 0 && rates.USD > 0)) {
      return window.showToast('أسعار الصرف يجب أن تكون أكبر من صفر!', 'error');
    }
    const payments = {
      instapay: document.getElementById('admInstapay').value,
      vodafone: document.getElementById('admVodafone').value,
      orange: document.getElementById('admOrange').value,
      cryptoTRC20: document.getElementById('admCryptoTRC20').value,
      cryptoBEP20: document.getElementById('admCryptoBEP20').value
    };
    const whatsapp = document.getElementById('admWhatsapp').value;
    const promos = [];
    document.querySelectorAll('#promosList .promo-row').forEach(row => {
      const code = row.querySelector('.promo-code').value.trim();
      const discount = Number(row.querySelector('.promo-disc').value);
      const expiry = row.querySelector('.promo-exp').value;
      const productId = row.querySelector('.promo-prod').value.trim();
      if (code && discount > 0) promos.push({ code, discount, expiry, productId });
    });
    const categories = [];
    document.querySelectorAll('#categoriesAdminList .category-admin-row').forEach(row => {
      const id = row.querySelector('.cat-id').value.trim().toLowerCase().replace(/\s+/g, '_');
      const nameAr = row.querySelector('.cat-ar').value.trim();
      const name = row.querySelector('.cat-en').value.trim() || nameAr;
      const icon = row.querySelector('.cat-icon').value.trim() || '✨';
      if (id && (nameAr || name)) categories.push({ id, nameAr: nameAr || name, name, icon });
    });
    const announcementEnabled = document.getElementById('admAnnouncementEnabled')?.checked !== false;
    const bannerAr = document.getElementById('admBannerAr')?.value || '';
    const bannerEn = document.getElementById('admBannerEn')?.value || '';
    const bannerExpiry = document.getElementById('admBannerExpiry')?.value || '';
    const payload = { rates, payments, promos, whatsapp, announcementEnabled, bannerAr, bannerEn, bannerExpiry, categories };
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'main'), payload, { merge: true });
    window.storeState.announcementEnabled = announcementEnabled;
    window.storeState.bannerAr = bannerAr;
    window.storeState.bannerEn = bannerEn;
    window.storeState.bannerExpiry = bannerExpiry;
    if (window.renderAnnouncementBar) window.renderAnnouncementBar();
    window.showToast('✅ تم حفظ الإعدادات والأقسام بنجاح!', 'success');
  } catch (e) {
    window.showToast('خطأ في الحفظ', 'error');
  }
};

window.saveSeoSettings = async () => {
  if (!window.checkIsAdmin()) return window.showToast('غير مصرح!', 'error');
  try {
    const seo = {
      title: document.getElementById('seoTitle').value.trim(),
      desc: document.getElementById('seoDesc').value.trim(),
      keywords: document.getElementById('seoKeywords').value.trim()
    };
    await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'main'), { seo }, { merge: true });
    window.showToast('✅ تم حفظ السيو!', 'success');
    if (seo.title) {
      document.getElementById('metaTitle').textContent = seo.title;
      document.getElementById('metaOgTitle').content = seo.title;
    }
    if (seo.desc) {
      document.getElementById('metaDesc').content = seo.desc;
      document.getElementById('metaOgDesc').content = seo.desc;
    }
    if (seo.keywords) document.getElementById('metaKeywords').content = seo.keywords;
  } catch (e) {
    window.showToast('خطأ في الحفظ', 'error');
  }
};
