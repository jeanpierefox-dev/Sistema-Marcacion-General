export const encodeTransparentCanvas = (
  canvas: HTMLCanvasElement,
  targetMaxBytes = 65000
): string => {
  const webpHigh = canvas.toDataURL('image/webp', 0.88);
  if (webpHigh.startsWith('data:image/webp')) {
    if (webpHigh.length <= targetMaxBytes) return webpHigh;
    const webpMed = canvas.toDataURL('image/webp', 0.74);
    if (webpMed.length <= targetMaxBytes) return webpMed;
    const webpLow = canvas.toDataURL('image/webp', 0.58);
    if (webpLow.length <= targetMaxBytes) return webpLow;
    return canvas.toDataURL('image/webp', 0.45);
  }
  return canvas.toDataURL('image/png');
};

export const isAnimatedGifDataUrl = (url?: string): boolean => {
  if (!url) return false;
  return url.startsWith('data:image/gif') || /\.gif(\?|#|$)/i.test(url);
};

export interface ProcessedImageResult {
  url: string;
  isGif: boolean;
  warning?: string;
}

const MAX_GIF_WARN_BYTES = 450 * 1024;
const MAX_GIF_LIMIT_BYTES = 900 * 1024;

export const processUploadedImageFile = (
  file: File,
  maxSize = 320,
  targetMaxBytes = 48000
): Promise<ProcessedImageResult> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.onload = () => {
      const rawData = reader.result as string;
      const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name);

      // Preserve animated GIFs directly without drawing onto canvas
      if (isGif) {
        if (file.size > MAX_GIF_LIMIT_BYTES) {
          resolve({
            url: rawData,
            isGif: true,
            warning:
              'Este GIF es muy pesado (' +
              Math.round(file.size / 1024) +
              ' KB). Puede fallar al sincronizar en la nube; usa uno menor a 450 KB si es posible.',
          });
          return;
        }
        if (file.size > MAX_GIF_WARN_BYTES) {
          resolve({
            url: rawData,
            isGif: true,
            warning:
              'GIF animado conservado (' +
              Math.round(file.size / 1024) +
              ' KB). Para sincronización más rápida se recomienda menor a 450 KB.',
          });
          return;
        }
        resolve({ url: rawData, isGif: true });
        return;
      }

      // Preserve compact SVGs directly
      if (file.type === 'image/svg+xml' && rawData.length < 180000) {
        resolve({ url: rawData, isGif: false });
        return;
      }

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width || maxSize;
        let height = img.height || maxSize;
        if (width > height) {
          if (width > maxSize) {
            height = Math.round((height * maxSize) / width);
            width = maxSize;
          }
        } else if (height > maxSize) {
          width = Math.round((width * maxSize) / height);
          height = maxSize;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ url: rawData, isGif: false });
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        // Always preserve alpha transparency (WebP with PNG fallback)
        resolve({ url: encodeTransparentCanvas(canvas, targetMaxBytes), isGif: false });
      };
      img.onerror = () => resolve({ url: rawData, isGif: false });
      img.src = rawData;
    };
    reader.readAsDataURL(file);
  });
};

export const removeImageBackground = (
  imageUrl: string,
  tolerance = 58,
  maxSize = 360
): Promise<{ url: string; alreadyTransparent?: boolean }> => {
  return new Promise((resolve, reject) => {
    if (!imageUrl) {
      reject(new Error('No hay imagen seleccionada.'));
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        let width = img.width || 256;
        let height = img.height || 256;
        if (width > height) {
          if (width > maxSize) {
            height = Math.round((height * maxSize) / width);
            width = maxSize;
          }
        } else if (height > maxSize) {
          width = Math.round((width * maxSize) / height);
          height = maxSize;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo inicializar el editor de imagen.'));
          return;
        }

        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        const data = imageData.data;

        // Sample corners & mid-edges for robust studio background estimation
        const sampleCoords: [number, number][] = [
          [0, 0],
          [width - 1, 0],
          [0, height - 1],
          [width - 1, height - 1],
          [Math.floor(width / 2), 0],
          [0, Math.floor(height / 3)],
          [width - 1, Math.floor(height / 3)],
        ];

        const opaqueSamples = sampleCoords
          .map(([x, y]) => (y * width + x) * 4)
          .filter((idx) => data[idx + 3] >= 30);

        if (opaqueSamples.length === 0) {
          resolve({ url: encodeTransparentCanvas(canvas), alreadyTransparent: true });
          return;
        }

        // Use median of RGB channels across edge samples so a sleeve touching one edge doesn't skew it
        const rs = opaqueSamples.map((idx) => data[idx]).sort((a, b) => a - b);
        const gs = opaqueSamples.map((idx) => data[idx + 1]).sort((a, b) => a - b);
        const bs = opaqueSamples.map((idx) => data[idx + 2]).sort((a, b) => a - b);
        const mid = Math.floor(opaqueSamples.length / 2);
        const bgR = rs[mid];
        const bgG = gs[mid];
        const bgB = bs[mid];

        const totalPixels = width * height;
        const visited = new Uint8Array(totalPixels);
        const queue = new Int32Array(totalPixels);
        let head = 0;
        let tail = 0;

        const colorDist = (pIdx: number) => {
          const i = pIdx * 4;
          const dr = data[i] - bgR;
          const dg = data[i + 1] - bgG;
          const db = data[i + 2] - bgB;
          return Math.sqrt(dr * dr + dg * dg + db * db);
        };

        const HARD_TOLERANCE = Math.max(12, Math.min(180, tolerance));
        const SOFT_TOLERANCE = HARD_TOLERANCE + 28;

        const trySeed = (x: number, y: number) => {
          const pIdx = y * width + x;
          if (visited[pIdx]) return;
          if (data[pIdx * 4 + 3] < 20 || colorDist(pIdx) <= HARD_TOLERANCE) {
            visited[pIdx] = 1;
            queue[tail++] = pIdx;
          }
        };

        for (let x = 0; x < width; x++) {
          trySeed(x, 0);
          trySeed(x, height - 1);
        }
        for (let y = 0; y < height; y++) {
          trySeed(0, y);
          trySeed(width - 1, y);
        }

        while (head < tail) {
          const pIdx = queue[head++];
          const i = pIdx * 4;
          data[i + 3] = 0;

          const x = pIdx % width;
          const y = (pIdx - x) / width;
          const neighbors = [
            x > 0 ? pIdx - 1 : -1,
            x < width - 1 ? pIdx + 1 : -1,
            y > 0 ? pIdx - width : -1,
            y < height - 1 ? pIdx + width : -1,
          ];

          for (let n = 0; n < 4; n++) {
            const np = neighbors[n];
            if (np < 0 || visited[np]) continue;
            const d = colorDist(np);
            if (data[np * 4 + 3] < 20 || d <= HARD_TOLERANCE) {
              visited[np] = 1;
              queue[tail++] = np;
            } else if (d <= SOFT_TOLERANCE) {
              visited[np] = 1;
              const factor = (d - HARD_TOLERANCE) / (SOFT_TOLERANCE - HARD_TOLERANCE);
              data[np * 4 + 3] = Math.round(data[np * 4 + 3] * factor);
            }
          }
        }

        ctx.putImageData(imageData, 0, 0);
        resolve({ url: encodeTransparentCanvas(canvas) });
      } catch {
        reject(
          new Error(
            'No se pudo procesar esta URL externa por restricciones del navegador. Sube el archivo directamente.'
          )
        );
      }
    };
    img.onerror = () => {
      reject(new Error('No se pudo cargar la imagen para quitar el fondo.'));
    };
    img.src = imageUrl;
  });
};
