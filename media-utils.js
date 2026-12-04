// media-utils.js
const IMGBB_API_KEY = "84cc90fc7047a2277b2080e5e79b23d2";

const COMPRESS_PRESETS = Object.freeze({
  cover: { maxWidth: 800, maxHeight: 800, quality: 0.82 },
  banner: { maxWidth: 1280, maxHeight: 720, quality: 0.82 },
  slide: { maxWidth: 1280, maxHeight: 720, quality: 0.82 },
  hero: { maxWidth: 1400, maxHeight: 900, quality: 0.82 },
  gallery: { maxWidth: 1100, maxHeight: 1100, quality: 0.80 },
  receipt: { maxWidth: 1200, maxHeight: 1600, quality: 0.80 }
});

const replaceExtension = (filename, newExt) => {
  const base = String(filename || 'image').trim() || 'image';
  return /\.[^.]+$/.test(base) ? base.replace(/\.[^.]+$/, newExt) : `${base}${newExt}`;
};

const canvasToBlobAsync = (canvas, mimeType, quality) => {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), mimeType, quality));
};

/**
 * Compresses and resizes an image file to WebP (preserving transparency) with JPEG fallback.
 */
export const compressImage = (file, preset = 'cover') => {
  const cfg = typeof preset === 'object' ? preset : (COMPRESS_PRESETS[preset] || COMPRESS_PRESETS.cover);
  return new Promise((resolve) => {
    if (!file || !file.type?.startsWith('image/') || file.type === 'image/svg+xml' || file.type === 'image/gif' || file.size < 50 * 1024) {
      resolve(file);
      return;
    }

    const img = new Image();
    const objUrl = URL.createObjectURL(file);

    img.onload = async () => {
      URL.revokeObjectURL(objUrl);
      const scale = Math.min(1, cfg.maxWidth / img.width, cfg.maxHeight / img.height);
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }

      ctx.drawImage(img, 0, 0, targetW, targetH);

      let blob = await canvasToBlobAsync(canvas, 'image/webp', cfg.quality);
      let outMime = 'image/webp';
      let outExt = '.webp';

      if (!blob || blob.type !== 'image/webp') {
        outMime = 'image/jpeg';
        outExt = '.jpg';
        blob = await canvasToBlobAsync(canvas, outMime, cfg.quality);
      }

      if (!blob || (blob.size >= file.size && scale === 1)) {
        resolve(file);
        return;
      }

      resolve(new File([blob], replaceExtension(file.name, outExt), { type: outMime }));
    };

    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(file);
    };

    img.src = objUrl;
  });
};

/**
 * Compresses and uploads an image to ImgBB, throwing a descriptive Error on failure.
 */
export const uploadImageToImgBB = async (file, options = {}) => {
  const opts = typeof options === 'boolean' ? { isReceipt: options, preset: options ? 'receipt' : 'cover' } : options;
  const isReceipt = Boolean(opts.isReceipt);
  const preset = opts.preset || (isReceipt ? 'receipt' : 'cover');

  if (!file) throw new Error('لم يتم اختيار ملف صورة.');
  if (!isReceipt && !window.checkIsAdmin?.()) throw new Error('غير مصرح برفع الصور!');
  if (isReceipt && !window.auth?.currentUser) throw new Error('يجب تسجيل الدخول لرفع الإيصال!');

  const compressedFile = await compressImage(file, preset);
  const formData = new FormData();
  formData.append('image', compressedFile);

  const res = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}`, {
    method: 'POST',
    body: formData
  });

  const rawText = await res.text();
  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch (e) {
    throw new Error(`استجابة غير متوقعة من ImgBB (HTTP ${res.status})`);
  }

  if (res.ok && data?.success && (data?.data?.url || data?.data?.display_url)) {
    return data.data.url || data.data.display_url;
  }

  const apiMsg = data?.error?.message || `فشل الرفع لـ ImgBB (HTTP ${res.status})`;
  throw new Error(apiMsg);
};
