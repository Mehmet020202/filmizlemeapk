import {GoogleGenAI, Type} from '@google/genai';

const DEFAULT_AI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isAiConfigured(): boolean {
  return getAiClient() !== null;
}

export interface AiRecommendInput {
  prompt: string;
  catalogSummary: Array<{title: string; year?: string | null; mediaType: string; genres?: string[]; description?: string | null}>;
  historyTitles?: string[];
  favoriteGenres?: string[];
}

export interface AiRecommendResult {
  reply: string;
  matchedTitles: string[];
  searchQueries: string[];
  moodTag: string;
  followUpPrompts: string[];
}

export async function aiRecommend(input: AiRecommendInput): Promise<AiRecommendResult> {
  const ai = getAiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY tanımlı değil.');
  }

  const catalogText = input.catalogSummary
    .slice(0, 40)
    .map(c => `- ${c.title} (${c.year ?? '?'}, ${c.mediaType === 'series' ? 'Dizi' : 'Film'}${c.genres?.length ? `, ${c.genres.join('/')}` : ''})`)
    .join('\n');

  const historyLine = input.historyTitles?.length
    ? `Kullanıcının son izledikleri: ${input.historyTitles.slice(0, 8).join(', ')}.`
    : '';
  const genreLine = input.favoriteGenres?.length
    ? `Sevdiği türler: ${input.favoriteGenres.slice(0, 6).join(', ')}.`
    : '';

  const response = await ai.models.generateContent({
    model: DEFAULT_AI_MODEL,
    contents: [
      `Kullanıcı isteği: "${input.prompt}"`,
      historyLine,
      genreLine,
      'Mevcut katalog içerikleri:',
      catalogText,
    ]
      .filter(Boolean)
      .join('\n\n'),
    config: {
      systemInstruction:
        'Sen Özgürce İzle platformunun samimi, sinema bilgisi yüksek Türkçe içerik asistanısın. Kullanıcının ruh haline ve isteğine göre katalogdan en uygun yapımları seç. Katalogda tam eşleşme yoksa Internet Archive açık sinema arşivinde aranabilecek 1-2 klasik İngilizce/Türkçe arama terimi öner. Yanıtın kısa, doğal ve sıcak Türkçe olsun.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: {
            type: Type.STRING,
            description: 'Kullanıcıya yönelik kısa, samimi Türkçe öneri açıklaması (2-3 cümle).',
          },
          matchedTitles: {
            type: Type.ARRAY,
            items: {type: Type.STRING},
            description: 'Katalogdan seçilen birebir eşleşen içerik başlıkları (en fazla 6 adet).',
          },
          searchQueries: {
            type: Type.ARRAY,
            items: {type: Type.STRING},
            description: 'Katalogda yoksa arşivde aranabilecek alternatif başlık veya anahtar kelimeler.',
          },
          moodTag: {
            type: Type.STRING,
            description: 'İsteğin ruh halini özetleyen 1-2 kelimelik Türkçe etiket (örn. Gizem & Gerilim).',
          },
          followUpPrompts: {
            type: Type.ARRAY,
            items: {type: Type.STRING},
            description: 'Kullanıcının tek tıkla sorabileceği 2-3 kısa devam sorusu.',
          },
        },
        required: ['reply', 'matchedTitles', 'searchQueries', 'moodTag', 'followUpPrompts'],
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  return JSON.parse(raw) as AiRecommendResult;
}

export interface AiSummarizeInput {
  title: string;
  originalTitle?: string | null;
  year?: string | null;
  mediaType: string;
  description?: string | null;
  genres?: string[];
  episodeTitle?: string | null;
}

export interface AiSummarizeResult {
  spoilerFreeSummary: string;
  whyWatch: string;
  moodTags: string[];
  audienceNote: string;
}

export async function aiSummarize(input: AiSummarizeInput): Promise<AiSummarizeResult> {
  const ai = getAiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY tanımlı değil.');
  }

  const context = [
    `Başlık: ${input.title}`,
    input.originalTitle ? `Orijinal Adı: ${input.originalTitle}` : '',
    input.year ? `Yıl: ${input.year}` : '',
    `Tür: ${input.mediaType === 'series' ? 'Dizi' : 'Film'}`,
    input.genres?.length ? `Kategoriler: ${input.genres.join(', ')}` : '',
    input.episodeTitle ? `Bölüm: ${input.episodeTitle}` : '',
    input.description ? `Açıklama: ${input.description}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await ai.models.generateContent({
    model: DEFAULT_AI_MODEL,
    contents: context,
    config: {
      systemInstruction:
        'Sen bir sinema editörüsün. Verilen film veya dizi hakkında spoiler vermeden Türkçe kısa bir değerlendirme, atmosfer analizi ve izleyici rehberi hazırla.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          spoilerFreeSummary: {
            type: Type.STRING,
            description: 'Spoiler içermeyen akıcı Türkçe özet (2-3 cümle).',
          },
          whyWatch: {
            type: Type.STRING,
            description: 'Bu yapımın öne çıkan görsel/hikaye gücü (1-2 cümle).',
          },
          moodTags: {
            type: Type.ARRAY,
            items: {type: Type.STRING},
            description: 'Atmosferi anlatan 3 kısa Türkçe etiket.',
          },
          audienceNote: {
            type: Type.STRING,
            description: 'Kimler özellikle sevecektir (1 cümle).',
          },
        },
        required: ['spoilerFreeSummary', 'whyWatch', 'moodTags', 'audienceNote'],
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  return JSON.parse(raw) as AiSummarizeResult;
}
