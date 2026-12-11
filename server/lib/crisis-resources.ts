export interface CrisisResources {
  region: string;
  phone: string;
  note: string;
}

const RESOURCES: Record<string, CrisisResources> = {
  US: {
    region: "United States",
    phone: "Call or text 988",
    note: "24/7 Suicide & Crisis Lifeline. If you are in immediate danger, call 911.",
  },
  GB: {
    region: "United Kingdom",
    phone: "Call 116 123 (Samaritans)",
    note: "Free and available 24/7. If you are in immediate danger, call 999.",
  },
  CA: {
    region: "Canada",
    phone: "Call or text 988",
    note: "24/7 Suicide Crisis Helpline. If you are in immediate danger, call 911.",
  },
  AU: {
    region: "Australia",
    phone: "Call 13 11 14 (Lifeline)",
    note: "Available 24/7. If you are in immediate danger, call 000.",
  },
  IE: {
    region: "Ireland",
    phone: "Call 116 123 (Samaritans)",
    note: "Available 24/7. If you are in immediate danger, call 112 or 999.",
  },
  NZ: {
    region: "New Zealand",
    phone: "Call or text 1737",
    note: "Available 24/7. If you are in immediate danger, call 111.",
  },
  IN: {
    region: "India",
    phone: "Call 14416 (Tele-MANAS)",
    note: "Available 24/7. If you are in immediate danger, call 112.",
  },
  DE: {
    region: "Germany",
    phone: "Call 0800 111 0 111 (Telefonseelsorge)",
    note: "Available 24/7. If you are in immediate danger, call 112.",
  },
  FR: {
    region: "France",
    phone: "Call 3114",
    note: "Available 24/7. If you are in immediate danger, call 112.",
  },
  ES: {
    region: "Spain",
    phone: "Call 024",
    note: "Available 24/7. If you are in immediate danger, call 112.",
  },
  IT: {
    region: "Italy",
    phone: "Call 02 2327 2327 (Telefono Amico)",
    note: "If you are in immediate danger, call 112.",
  },
  NL: {
    region: "Netherlands",
    phone: "Call 113 or 0800 0113 (113 Zelfmoordpreventie)",
    note: "If you are in immediate danger, call 112.",
  },
  BR: {
    region: "Brazil",
    phone: "Call 188 (CVV)",
    note: "Available 24/7. If you are in immediate danger, call 190 or 192.",
  },
  MX: {
    region: "Mexico",
    phone: "Call 800 911 2000 (Línea de la Vida)",
    note: "If you are in immediate danger, call 911.",
  },
  ZA: {
    region: "South Africa",
    phone: "Call 0800 567 567 (SADAG)",
    note: "If you are in immediate danger, call 10111.",
  },
  JP: {
    region: "Japan",
    phone: "Call 0120 783 556 (Yorisoi Hotline)",
    note: "If you are in immediate danger, call 110 or 119.",
  },
  KR: {
    region: "South Korea",
    phone: "Call 109 (Suicide Prevention Hotline)",
    note: "If you are in immediate danger, call 112 or 119.",
  },
  SG: {
    region: "Singapore",
    phone: "Call 1767 (SOS)",
    note: "Available 24/7. If you are in immediate danger, call 995.",
  },
};

const INTERNATIONAL: CrisisResources = {
  region: "International",
  phone: "Find a local crisis line at findahelpline.com",
  note: "If you are in immediate danger, call your local emergency number.",
};

export function resolveCountry(input: {
  countryHeader?: string | null;
  acceptLanguage?: string | null;
}): string | null {
  const header = (input.countryHeader ?? "").trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(header)) return header;

  const language = (input.acceptLanguage ?? "").trim();
  const region = language.match(/[_-]([A-Za-z]{2})\b/);
  if (region) return region[1].toUpperCase();

  return null;
}

export function crisisResourcesFor(countryCode: string | null): CrisisResources {
  if (!countryCode) return INTERNATIONAL;
  return RESOURCES[countryCode.toUpperCase()] ?? INTERNATIONAL;
}
