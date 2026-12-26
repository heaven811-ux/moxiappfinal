import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export interface PlateScanResult {
  plateText: string;
  isPlateVisible: boolean;
  isBlurryOrUnreadable: boolean;
  reason: string;
}

const verifiedPlateScans = new Map<string, number>();
const SCAN_VERIFICATION_TTL_MS = 10 * 60 * 1000;

export function markPlateScanVerified(uid: string, plate: string): void {
  verifiedPlateScans.set(`${uid}:${plate.toUpperCase()}`, Date.now());
}

export function hasRecentPlateScanVerification(uid: string, plate: string): boolean {
  const key = `${uid}:${plate.toUpperCase()}`;
  const ts = verifiedPlateScans.get(key);
  if (!ts) return false;
  if (Date.now() - ts > SCAN_VERIFICATION_TTL_MS) {
    verifiedPlateScans.delete(key);
    return false;
  }
  return true;
}

export function clearPlateScanVerification(uid: string, plate: string): void {
  verifiedPlateScans.delete(`${uid}:${plate.toUpperCase()}`);
}

export function clearAllPlateScanVerifications(uid?: string): void {
  if (!uid) {
    verifiedPlateScans.clear();
    return;
  }
  const prefix = `${uid}:`;
  for (const key of verifiedPlateScans.keys()) {
    if (key.startsWith(prefix)) {
      verifiedPlateScans.delete(key);
    }
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error(
      'Falta configurar GEMINI_API_KEY en el servidor para el escáner automático de placas.'
    );
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractInlineImage(dataUrl: string): { mimeType: string; data: string } {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    const err = new Error('Formato de fotografía de placa inválido. Usa la cámara en vivo.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  return { mimeType, data: match[2] };
}

export async function scanColombianPlateFromImage(imageDataUrl: string): Promise<PlateScanResult> {
  const { mimeType, data } = extractInlineImage(imageDataUrl);
  const ai = getGeminiClient();

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data,
            },
          },
          {
            text: 'Lee la placa de la motocicleta en esta fotografía capturada con cámara en vivo. Extrae únicamente los caracteres alfanuméricos de la placa colombiana (ej. ABC12D o ABC123) en mayúsculas y sin espacios, e indica si la foto es clara o está borrosa.',
          },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'Eres un lector OCR especializado en placas vehiculares colombianas (motos: 3 letras + 2 números + 1 letra como ABC12D, o vehículos/motos: 3 letras + 3 números como ABC123). Devuelve únicamente letras y números en mayúsculas sin espacios ni guiones. Si no se distingue una placa real o está borrosa/sucia/ilegible, marca isBlurryOrUnreadable en true y deja plateText vacío. No inventes caracteres.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            plateText: {
              type: Type.STRING,
              description:
                'Caracteres alfanuméricos en mayúsculas de la placa sin espacios ni guiones (ej. ABC12D o ABC123), o vacío si no es legible.',
            },
            isPlateVisible: {
              type: Type.BOOLEAN,
              description: 'true solo si aparece una placa vehicular real en la imagen.',
            },
            isBlurryOrUnreadable: {
              type: Type.BOOLEAN,
              description:
                'true si la fotografía está borrosa, desenfocada, cortada o muy oscura para leer la placa con seguridad.',
            },
            reason: {
              type: Type.STRING,
              description: 'Motivo breve en español del resultado.',
            },
          },
        },
      },
    });

    const rawText = (response.text || '{}').trim();
    const parsed = JSON.parse(rawText) as Partial<PlateScanResult>;
    const normalizedPlate =
      typeof parsed.plateText === 'string'
        ? parsed.plateText.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
        : '';

    return {
      plateText: normalizedPlate,
      isPlateVisible: Boolean(parsed.isPlateVisible && normalizedPlate.length >= 5),
      isBlurryOrUnreadable: Boolean(parsed.isBlurryOrUnreadable || normalizedPlate.length < 5),
      reason:
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : normalizedPlate
          ? `Placa leída: ${normalizedPlate}`
          : 'No se pudo leer la placa con claridad.',
    };
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : 502;
    const msg =
      err instanceof Error && err.message
        ? err.message
        : 'No se pudo analizar la fotografía de la placa con Gemini.';
    const wrapped = new Error(msg);
    (wrapped as Error & { statusCode?: number }).statusCode = Number.isFinite(status) ? status : 502;
    throw wrapped;
  }
}
