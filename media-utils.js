// media-utils.js
const IMGBB_API_KEY = "84cc90fc7047a2277b2080e5e79b23d2";

const COMPRESS_PRESETS = Object.freeze({
  cover: { maxWidth: 640, maxHeight: 640, quality: 0.74, targetBytes: 45 * 1024 },
  banner: { maxWidth: 1080, maxHeight: 608, quality: 0.76, targetBytes: 85 * 1024 },
  slide: { maxWidth: 1080, maxHeight: 608, quality: 0.76, targetBytes: 85 * 1024 },
  hero: { maxWidth: 1280, maxHeight: 720, quality: 0.76, targetBytes: 95 * 1024 },
  gallery: { maxWidth: 900, maxHeight: 900, quality: 0.74, targetBytes: 75 * 1024 },
  receipt: { maxWidth: 1000, maxHeight: 1400, quality: 0.74, targetBytes: 95 * 1024 }
});

const replaceExtension = (filename, newExt) => {
  const base = String(filename || 'image').trim() || 'image';
  return /\.[^.]+$/.test(base) ? base.replace(/\.[^.]+$/, newExt) : `${base}${newExt}`;
};

const canvasToBlobAsync = (canvas, mimeType, quality) => {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), mimeType, quality));
};

export const formatImageBytes = (bytes) => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
};

/**
 * Aggressively compresses and resizes an image file to WebP (with JPEG fallback)
 * using adaptive quality steps to hit compact target byte sizes while keeping sharp edges.
 */
export const compressImage = (file, preset = 'cover') => {
  const cfg = typeof preset === 'object' ? preset : (COMPRESS_PRESETS[preset] || COMPRESS_PRESETS.cover);
  const targetBytes = cfg.targetBytes || 80 * 1024;
  return new Promise((resolve) => {
    if (!file || !file.type?.startsWith('image/') || file.type === 'image/svg+xml' || file.type === 'image/gif') {
      resolve(file);
      return;
    }

    const img = new Image();
    const objUrl = URL.createObjectURL(file);

    img.onload = async () => {
      URL.revokeObjectURL(objUrl);
      const scale = Math.min(1, cfg.maxWidth / img.width, cfg.maxHeight / img.height);
      if (file.size < 15 * 1024 && scale === 1) {
        resolve(file);
        return;
      }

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

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const qualities = [...new Set([cfg.quality ?? 0.75, 0.62, 0.50, 0.42])];
      let bestBlob = null;
      let outMime = 'image/webp';
      let outExt = '.webp';

      for (const q of qualities) {
        const candidate = await canvasToBlobAsync(canvas, 'image/webp', q);
        if (!candidate || candidate.type !== 'image/webp') {
          bestBlob = null;
          break;
        }
        bestBlob = candidate;
        if (candidate.size <= targetBytes) break;
      }

      if (!bestBlob) {
        outMime = 'image/jpeg';
        outExt = '.jpg';
        for (const q of qualities) {
          const candidate = await canvasToBlobAsync(canvas, outMime, q);
          if (!candidate) break;
          bestBlob = candidate;
          if (candidate.size <= targetBytes) break;
        }
      }

      if (!bestBlob || (bestBlob.size >= file.size && scale === 1)) {
        resolve(file);
        return;
      }

      const outFile = new File([bestBlob], replaceExtension(file.name, outExt), { type: outMime });
      window.lastImageCompressionInfo = {
        originalSize: file.size,
        compressedSize: outFile.size,
        savedPercent: file.size > 0 ? Math.max(0, Math.round(((file.size - outFile.size) / file.size) * 100)) : 0
      };
      resolve(outFile);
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

  let compInfo = null;
  const origBefore = file.size;
  const compressedFile = await compressImage(file, preset);
  if (compressedFile && compressedFile !== file) {
    compInfo = { originalSize: origBefore, compressedSize: compressedFile.size };
    if (typeof opts.onCompressed === 'function') opts.onCompressed(compInfo);
  }
  const formData = new FormData();
  formData.append('image', compressedFile);

  const resController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = resController ? setTimeout(() => resController.abort(), 25000) : null;
  let res;
  try {
    res = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_API_KEY}`, {
      method: 'POST',
      body: formData,
      signal: resController ? resController.signal : undefined
    });
  } catch (fetchErr) {
    if (fetchErr?.name === 'AbortError') {
      throw new Error('انتهى وقت رفع الصورة إلى ImgBB، حاول مرة أخرى.');
    }
    throw fetchErr;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }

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
