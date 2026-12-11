export interface TermCorrection {
  from: string;
  to: string;
}

const TERM_TYPOS: Record<string, string> = {
  accomodate: "accommodate",
  accomodation: "accommodation",
  alot: "a lot",
  arent: "aren't",
  aswell: "as well",
  cant: "can't",
  couldnt: "couldn't",
  didnt: "didn't",
  doesnt: "doesn't",
  dont: "don't",
  everytime: "every time",
  hadnt: "hadn't",
  hasnt: "hasn't",
  havent: "haven't",
  incase: "in case",
  infact: "in fact",
  isnt: "isn't",
  shouldnt: "shouldn't",
  thats: "that's",
  wasnt: "wasn't",
  werent: "weren't",
  whats: "what's",
  wont: "won't",
  wouldnt: "wouldn't",
  acheiving: "achieving",
  begginer: "beginner",
  commited: "committed",
  comitted: "committed",
  concious: "conscious",
  definatly: "definitely",
  definitly: "definitely",
  enviroment: "environment",
  enviromental: "environmental",
  familar: "familiar",
  finaly: "finally",
  govermental: "governmental",
  greatful: "grateful",
  harrass: "harass",
  liason: "liaison",
  noticable: "noticeable",
  occassion: "occasion",
  occurence: "occurrence",
  occured: "occurred",
  oppurtunity: "opportunity",
  perfomance: "performance",
  puch: "pitch",
  putch: "pitch",
  pich: "pitch",
  preceed: "precede",
  prefered: "preferred",
  priviledge: "privilege",
  recieve: "receive",
  recieveing: "receiving",
  recieved: "received",
  recieving: "receiving",
  reccomend: "recommend",
  reccommend: "recommend",
  recomendation: "recommendation",
  relevent: "relevant",
  seperate: "separate",
  seperately: "separately",
  succesfully: "successfully",
  suprise: "surprise",
  thier: "their",
  togther: "together",
  tommorow: "tomorrow",
  truely: "truly",
  unneccessary: "unnecessary",
  wether: "whether",
  withing: "within",
  acomplish: "accomplish",
  acheive: "achieve",
  achievment: "achievement",
  adress: "address",
  advertisment: "advertisement",
  aggresive: "aggressive",
  agressive: "aggressive",
  allready: "already",
  amoung: "among",
  aplication: "application",
  apparant: "apparent",
  arguement: "argument",
  atribute: "attribute",
  avaible: "available",
  basicly: "basically",
  becuase: "because",
  becasue: "because",
  begining: "beginning",
  beleive: "believe",
  benifit: "benefit",
  beter: "better",
  buisness: "business",
  calcualte: "calculate",
  calender: "calendar",
  catagory: "category",
  cemetary: "cemetery",
  changable: "changeable",
  cheif: "chief",
  collegue: "colleague",
  colum: "column",
  comittee: "committee",
  commitee: "committee",
  comming: "coming",
  comparision: "comparison",
  competetive: "competitive",
  competetor: "competitor",
  completly: "completely",
  concider: "consider",
  concensus: "consensus",
  critisism: "criticism",
  decison: "decision",
  definately: "definitely",
  dependant: "dependent",
  desicion: "decision",
  developement: "development",
  diffrent: "different",
  dilemna: "dilemma",
  disapoint: "disappoint",
  disapear: "disappear",
  dissapoint: "disappoint",
  ecstacy: "ecstasy",
  embarass: "embarrass",
  equiptment: "equipment",
  exagerate: "exaggerate",
  excelent: "excellent",
  excercise: "exercise",
  existance: "existence",
  expereince: "experience",
  explaination: "explanation",
  foriegn: "foreign",
  forseeable: "foreseeable",
  foward: "forward",
  fourty: "forty",
  freind: "friend",
  fufill: "fulfill",
  gaurd: "guard",
  generaly: "generally",
  garentee: "guarantee",
  genetation: "generation",
  garantee: "guarantee",
  gramatical: "grammatical",
  grammer: "grammar",
  happend: "happened",
  hopless: "hopeless",
  humerous: "humorous",
  ignorence: "ignorance",
  immediatly: "immediately",
  incidently: "incidentally",
  independant: "independent",
  indispensible: "indispensable",
  intrest: "interest",
  irrelevent: "irrelevant",
  knowlege: "knowledge",
  langauge: "language",
  lenght: "length",
  libary: "library",
  millenium: "millennium",
  mischevious: "mischievous",
  mispell: "misspell",
  negociate: "negotiate",
  neice: "niece",
  oportunity: "opportunity",
  paralell: "parallel",
  personel: "personnel",
  persoanl: "personal",
  persue: "pursue",
  pharoah: "pharaoh",
  phenomonon: "phenomenon",
  playwrite: "playwright",
  posession: "possession",
  possable: "possible",
  practicle: "practical",
  preceeding: "preceding",
  preferance: "preference",
  privelege: "privilege",
  probaly: "probably",
  proffesional: "professional",
  promot: "promote",
  pronounciation: "pronunciation",
  propoganda: "propaganda",
  publically: "publicly",
  questionaire: "questionnaire",
  recomend: "recommend",
  referal: "referral",
  refered: "referred",
  religous: "religious",
  remeber: "remember",
  reponse: "response",
  repitition: "repetition",
  resistence: "resistance",
  responsibilty: "responsibility",
  restarant: "restaurant",
  scedule: "schedule",
  similer: "similar",
  sincerly: "sincerely",
  sieze: "seize",
  stratgey: "strategy",
  stratgy: "strategy",
  streching: "stretching",
  strenght: "strength",
  successfull: "successful",
  supress: "suppress",
  threshhold: "threshold",
  throughly: "thoroughly",
  twelth: "twelfth",
  unforseen: "unforeseen",
  unfortunatly: "unfortunately",
  untill: "until",
  usefull: "useful",
  usualy: "usually",
  vaccum: "vacuum",
  vegatarian: "vegetarian",
  vehical: "vehicle",
  visable: "visible",
  acess: "access",
  availble: "available",
  beofre: "before",
  compair: "compare",
  consistant: "consistent",
  consistantly: "consistently",
  definly: "definitely",
  detial: "detail",
  detials: "details",
  evedence: "evidence",
  evidance: "evidence",
  importent: "important",
  informaiton: "information",
  intergration: "integration",
  maintainence: "maintenance",
  necassary: "necessary",
  possiblity: "possibility",
  reccuring: "recurring",
  requirment: "requirement",
  responce: "response",
  specifc: "specific",
  specifially: "specifically",
  sucess: "success",
  sucessful: "successful",
  sucessfully: "successfully",
  targetting: "targeting",
  therefor: "therefore",
  whithin: "within",
  writen: "written",
  yuo: "you",
  tehir: "their",
  teh: "the",
  adn: "and",
  taht: "that",
  jsut: "just",
  waht: "what",
  wnat: "want",
  ahve: "have",
  ive: "I've",
  youre: "you're",
  theyre: "they're",
  wouldve: "would've",
  couldve: "could've",
  shouldve: "should've",
};

const PHRASE_FIXES: [RegExp, string][] = [
  [/\b(?:outch|puch|putch|pich|pitc h|pitchdeck)\s+deck\b/gi, "pitch deck"],
  [/\bpitch-?\s?deck\b/gi, "pitch deck"],
  [/\bweb\s?site\b/gi, "website"],
  [/\bpower\s*point\b/gi, "PowerPoint"],
  [/\bgo\s*to\s*market\b/gi, "go-to-market"],
  [/\bproduct\s*market\s*fit\b/gi, "product-market fit"],
  [/\bq\s*&\s*a\b/gi, "Q&A"],
  [/\bwait\s+list\b/gi, "waitlist"],
];

const PROTECTED =
  /(```[\s\S]*?```|`[^`\n]+`|https?:\/\/[^\s<>"']+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b)/gi;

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

function preservePhraseCase(source: string, replacement: string): string {
  const sourceWords = source.split(/\s+/);
  const replacementWords = replacement.split(/\s+/);
  if (sourceWords.length !== replacementWords.length) {
    return preserveCase(source, replacement);
  }
  return replacementWords
    .map((word, index) => preserveCase(sourceWords[index], word))
    .join(" ");
}

function fixSegment(segment: string): string {
  let next = segment.replace(/\b[a-z]+\b/gi, (word) => {
    const replacement = TERM_TYPOS[word.toLowerCase()];
    return replacement ? preserveCase(word, replacement) : word;
  });
  next = next.replace(/\bi\b(?!\.)/g, "I");
  for (const [pattern, replacement] of PHRASE_FIXES) {
    next = next.replace(pattern, (match) => preservePhraseCase(match, replacement));
  }
  return fixRepeatedWords(next);
}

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

const REPEATABLE = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "but",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "was",
  "were",
  "with",
]);

export function fixRepeatedWords(value: string): string {
  return value.replace(/\b([A-Za-z]+)([ \t]+)\1\b/gi, (match, word: string) =>
    REPEATABLE.has(word.toLowerCase()) ? word : match,
  );
}

export function fixTypos(value: string): string {
  return transformOutsideProtected(value, fixSegment);
}

export function normalizeTerms(value: string): {
  text: string;
  corrections: TermCorrection[];
} {
  const corrections: TermCorrection[] = [];
  const text = transformOutsideProtected(value, (segment) => {
    const fixed = fixSegment(segment);
    if (fixed !== segment) {
      const words = segment.split(/(\s+)/);
      const fixedWords = fixed.split(/(\s+)/);
      for (let index = 0; index < words.length; index += 1) {
        const before = words[index];
        const after = fixedWords[index];
        if (!before || !after || before === after || !before.trim()) continue;
        const from = before.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
        const to = after.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
        if (from && to && from.toLowerCase() !== to.toLowerCase()) {
          corrections.push({ from, to });
        }
      }
    }
    return fixed;
  });
  return { text, corrections };
}

export function typoHint(corrections: TermCorrection[]): string {
  const unique = new Map<string, string>();
  for (const correction of corrections) {
    const from = correction.from.trim();
    const to = correction.to.trim();
    if (from && to) unique.set(from.toLowerCase(), to);
  }
  if (unique.size === 0) return "";
  const pairs = [...unique.entries()]
    .slice(0, 6)
    .map(([from, to]) => `${from} -> ${to}`);
  return `The user may have misspelled these terms: ${pairs.join(
    ", ",
  )}. Read them as the corrected terms and never repeat the misspellings in the answer.`;
}
