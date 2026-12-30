export const KYC_IMAGE_MAX_WIDTH = 1024;
export const KYC_IMAGE_JPEG_QUALITY = 0.75;

function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth = KYC_IMAGE_MAX_WIDTH
): { width: number; height: number } {
  const safeW = Math.max(1, srcWidth);
  const safeH = Math.max(1, srcHeight);
  const scale = Math.min(1, maxWidth / safeW);
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Compresses an HTMLVideoElement frame or HTMLImageElement to JPEG
 * (max width 1024px, quality 0.75) for fast uploads to kyc-documentos.
 */
export function compressMediaElementToJpegDataUrl(
  source: HTMLVideoElement | HTMLImageElement,
  maxWidth = KYC_IMAGE_MAX_WIDTH,
  quality = KYC_IMAGE_JPEG_QUALITY
): string | null {
  const srcW =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth || source.width;
  const srcH =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight || source.height;
  if (!srcW || !srcH) return null;

  const { width, height } = computeScaledDimensions(srcW, srcH, maxWidth);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(source, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Compresses a data URL image to JPEG (max width 1024px, quality 0.75).
 * Returns original string if not an image data URL or on decode error.
 */
export function compressDataUrlToJpeg(
  dataUrl: string,
  maxWidth = KYC_IMAGE_MAX_WIDTH,
  quality = KYC_IMAGE_JPEG_QUALITY
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return Promise.resolve(dataUrl);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const compressed = compressMediaElementToJpegDataUrl(img, maxWidth, quality);
      resolve(compressed || dataUrl);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Compresses a File/Blob image to JPEG (max width 1024px, quality 0.75),
 * returning both a File ready for upload and a preview data URL.
 */
export function compressImageFileToJpegResult(
  file: File,
  fallbackName: string,
  maxWidth = KYC_IMAGE_MAX_WIDTH,
  quality = KYC_IMAGE_JPEG_QUALITY
): Promise<{ file: File; previewDataUrl: string }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        const { width, height } = computeScaledDimensions(srcW, srcH, maxWidth);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo procesar la fotografía en el dispositivo.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const previewDataUrl = canvas.toDataURL('image/jpeg', quality);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve({ file, previewDataUrl });
              return;
            }
            const compressedFile = new File([blob], `${fallbackName}.jpg`, {
              type: 'image/jpeg',
              lastModified: Date.now(),
            });
            resolve({ file: compressedFile, previewDataUrl });
          },
          'image/jpeg',
          quality
        );
      } catch (err) {
        reject(
          err instanceof Error
            ? err
            : new Error('No se pudo comprimir la fotografía capturada.')
        );
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo leer la fotografía capturada. Intenta nuevamente.'));
    };
    img.src = objectUrl;
  });
}
