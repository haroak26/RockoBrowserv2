import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

type TranslatorAvailability = "unavailable" | "downloadable" | "downloading" | "available";

interface BrowserTranslator {
  translate(text: string): Promise<string>;
  destroy?(): void | Promise<void>;
}

interface BrowserTranslatorConstructor {
  availability(options: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<TranslatorAvailability>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
  }): Promise<BrowserTranslator>;
}

const translationCache = new Map<string, string>();
let activeLanguage = "";
let activeTranslator: BrowserTranslator | null = null;
let translatorPromise: Promise<BrowserTranslator | null> | null = null;

function translatorConstructor(): BrowserTranslatorConstructor | null {
  if (typeof window === "undefined") return null;
  return (window as Window & { Translator?: BrowserTranslatorConstructor }).Translator ?? null;
}

async function getTranslator(targetLanguage: string): Promise<BrowserTranslator | null> {
  if (typeof window === "undefined" || targetLanguage === "en") return null;

  if (translatorPromise && activeLanguage === targetLanguage) return translatorPromise;

  if (activeTranslator && activeLanguage !== targetLanguage) {
    void activeTranslator.destroy?.();
    activeTranslator = null;
  }

  activeLanguage = targetLanguage;
  translatorPromise = (async () => {
    const Constructor = translatorConstructor();
    if (!Constructor) return null;

    try {
      const availability = await Constructor.availability({
        sourceLanguage: "en",
        targetLanguage,
      });
      if (availability === "unavailable") return null;
      const translator = await Constructor.create({
        sourceLanguage: "en",
        targetLanguage,
      });
      activeTranslator = translator;
      return translator;
    } catch {
      return null;
    }
  })();

  return translatorPromise;
}

export function canLiveTranslate(): boolean {
  return Boolean(translatorConstructor());
}

export async function translateText(
  text: string,
  targetLanguage: string,
): Promise<string> {
  const value = text.trim();
  if (!value || targetLanguage === "en") return text;

  const key = `${targetLanguage}\u0000${value}`;
  const cached = translationCache.get(key);
  if (cached) return cached;

  const translator = await getTranslator(targetLanguage);
  if (!translator) return text;

  try {
    const translated = (await translator.translate(value)).trim();
    if (!translated) return text;
    translationCache.set(key, translated);
    return translated;
  } catch {
    return text;
  }
}

/** Live, best-effort translation for launch content via the browser API. */
export function useLiveTranslation(text: string | null | undefined): string {
  const { i18n } = useTranslation();
  const source = text ?? "";
  const [translated, setTranslated] = useState(source);

  useEffect(() => {
    let active = true;
    setTranslated(source);

    if (!source || i18n.language === "en") return;

    void translateText(source, i18n.language).then((value) => {
      if (active) setTranslated(value);
    });

    return () => {
      active = false;
    };
  }, [source, i18n.language]);

  return translated;
}
