export interface TermCorrection {
  from: string;
  to: string;
}

const TERM_TYPOS: Record<string, string> = {
  acomplish: "accomplish",
  acheive: "achieve",
  adress: "address",
  aggresive: "aggressive",
  arguement: "argument",
  begining: "beginning",
  beleive: "believe",
  buisness: "business",
  calender: "calendar",
  comittee: "committee",
  comming: "coming",
  competetive: "competitive",
  competetor: "competitor",
  concensus: "consensus",
  definately: "definitely",
  developement: "development",
  embarass: "embarrass",
  enviroment: "environment",
  existance: "existence",
  experiance: "experience",
  familar: "familiar",
  finaly: "finally",
  foriegn: "foreign",
  freind: "friend",
  futher: "further",
  goverment: "government",
  happend: "happened",
  immediatly: "immediately",
  independant: "independent",
  intrest: "interest",
  knowlege: "knowledge",
  langauge: "language",
  maintainance: "maintenance",
  managment: "management",
  mangement: "management",
  neccessary: "necessary",
  negociate: "negotiate",
  noticable: "noticeable",
  occassion: "occasion",
  occured: "occurred",
  oppurtunity: "opportunity",
  perfomance: "performance",
  persoanl: "personal",
  posession: "possession",
  preceed: "precede",
  prefered: "preferred",
  priviledge: "privilege",
  probaly: "probably",
  proffesional: "professional",
  promot: "promote",
  propoganda: "propaganda",
  puch: "pitch",
  putch: "pitch",
  pich: "pitch",
  reccomend: "recommend",
  reccommend: "recommend",
  recieve: "receive",
  recieved: "received",
  recieving: "receiving",
  recomend: "recommend",
  refered: "referred",
  relevent: "relevant",
  reponse: "response",
  responsability: "responsibility",
  seperate: "separate",
  similer: "similar",
  sincerly: "sincerely",
  stratgey: "strategy",
  stratgy: "strategy",
  succesful: "successful",
  suprise: "surprise",
  thier: "their",
  togther: "together",
  truely: "truly",
  unfortunatly: "unfortunately",
  untill: "until",
  usefull: "useful",
  wich: "which",
  wierd: "weird",
  writting: "writing",
};

const PHRASE_FIXES: [RegExp, string][] = [
  [/\bpitch\s*deck\b/gi, "pitch deck"],
  [/\bpower\s*point\b/gi, "PowerPoint"],
  [/\bgo\s*to\s*market\b/gi, "go-to-market"],
  [/\bproduct\s*market\s*fit\b/gi, "product-market fit"],
  [/\bq\s*&\s*a\b/gi, "Q&A"],
];

const PROTECTED =
  /(```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s<>"']+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b)/gi;

function transformOutsideProtected(
  text: string,
  transform: (segment: string) => string,
): string {
  let result = "";
  let last = 0;
  for (const match of text.matchAll(PROTECTED)) {
    const index = match.index ?? 0;
    result += transform(text.slice(last, index));
    result += match[0];
    last = index + match[0].length;
  }
  result += transform(text.slice(last));
  return result;
}

function preserveCase(source: string, replacement: string): string {
  if (!source) return replacement;
  if (source === source.toUpperCase() && source.length > 1) {
    return replacement.toUpperCase();
  }
  if (source[0] === source[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function fixSegment(segment: string): string {
  let next = segment.replace(/\b[a-z]+\b/gi, (word) => {
    const replacement = TERM_TYPOS[word.toLowerCase()];
    return replacement ? preserveCase(word, replacement) : word;
  });
  for (const [pattern, replacement] of PHRASE_FIXES) {
    next = next.replace(pattern, (match) => preserveCase(match, replacement));
  }
  return next;
}

export function normalizeText(text: string): {
  text: string;
  corrections: TermCorrection[];
} {
  const corrections: TermCorrection[] = [];
  const normalized = transformOutsideProtected(text, (segment) => {
    const fixed = fixSegment(segment);
    if (fixed !== segment) {
      const words = segment.split(/(\s+)/);
      const fixedWords = fixed.split(/(\s+)/);
      for (let index = 0; index < words.length; index += 1) {
        const before = words[index];
        const after = fixedWords[index];
        if (before && after && before !== after) {
          corrections.push({ from: before, to: after });
        }
      }
    }
    return fixed;
  });
  return { text: normalized, corrections };
}

export function normalizeRequest(text: string): {
  text: string;
  corrections: TermCorrection[];
} {
  return normalizeText(text);
}

export function fixKnownTypos(text: string): {
  text: string;
  edits: { find: string; replace: string }[];
} {
  const edits: { find: string; replace: string }[] = [];
  const fixed = transformOutsideProtected(text, (segment) => {
    const next = fixSegment(segment);
    if (next !== segment) {
      const words = segment.split(/(\s+)/);
      const fixedWords = next.split(/(\s+)/);
      for (let index = 0; index < words.length; index += 1) {
        const before = words[index];
        const after = fixedWords[index];
        if (before && after && before !== after && before.trim()) {
          edits.push({ find: before, replace: after });
        }
      }
    }
    return next;
  });
  return { text: fixed, edits };
}

export function typoHint(corrections: TermCorrection[]): string {
  const unique = new Map<string, string>();
  for (const correction of corrections) {
    if (correction.from.trim() && correction.to.trim()) {
      unique.set(correction.from.trim().toLowerCase(), correction.to.trim());
    }
  }
  if (unique.size === 0) return "";
  const pairs = [...unique.entries()].slice(0, 6).map(([from, to]) => `${from} -> ${to}`);
  return `Possible user typos: ${pairs.join(", ")}. Use the corrected terms in the answer.`;
}
