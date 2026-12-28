/**
 * FlowFRU Browser Extension — Canonical Field Normalization & Lookup Maps
 *
 * Adapted from CareerPulse/extension/normalize.js and extended for FlowFRU's
 * Mexico / LATAM / global markets, 4-dimension CEFR Language Proficiency,
 * Citizenship / work authorization, and localized EEO Response synonyms.
 *
 * Dual-mode UMD module: works directly via Chrome MV3 chrome.scripting.executeScript
 * (attaches to globalThis.__flowfruNormalize) and via Node/tsx imports in tests.
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruNormalize = exportsObj;
  }
})(typeof globalThis !== "undefined" ? globalThis : self, function () {
  "use strict";

  function stripDiacritics(raw) {
    return String(raw)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function cleanKey(raw) {
    return stripDiacritics(String(raw ?? ""))
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  // ─── Lookup Tables ────────────────────────────────────────────────────────

  const COUNTRIES = [
    ["mexico", "mx", "mex", "méxico", "estados unidos mexicanos", "república mexicana", "+52"],
    ["united states", "us", "usa", "u.s.", "u.s.a.", "united states of america", "america", "estados unidos", "eeuu", "ee.uu.", "+1"],
    ["canada", "ca", "can", "canadá", "+1"],
    ["spain", "es", "esp", "españa", "+34"],
    ["colombia", "co", "col", "+57"],
    ["argentina", "ar", "arg", "+54"],
    ["chile", "cl", "chl", "+56"],
    ["peru", "pe", "per", "perú", "+51"],
    ["brazil", "br", "bra", "brasil", "+55"],
    ["uruguay", "uy", "ury", "+598"],
    ["costa rica", "cr", "cri", "+506"],
    ["panama", "pa", "pan", "panamá", "+507"],
    ["ecuador", "ec", "ecu", "+593"],
    ["united kingdom", "uk", "gb", "gbr", "great britain", "britain", "england", "reino unido", "+44"],
    ["germany", "de", "deu", "deutschland", "alemania", "+49"],
    ["france", "fr", "fra", "francia", "+33"],
    ["italy", "it", "ita", "italia", "+39"],
    ["netherlands", "nl", "nld", "holland", "the netherlands", "países bajos", "+31"],
    ["portugal", "pt", "prt", "+351"],
    ["ireland", "ie", "irl", "irlanda", "+353"],
    ["switzerland", "ch", "che", "suiza", "+41"],
    ["sweden", "se", "swe", "suecia", "+46"],
    ["poland", "pl", "pol", "polska", "+48"],
    ["australia", "au", "aus", "+61"],
    ["new zealand", "nz", "nzl", "+64"],
    ["india", "in", "ind", "+91"],
    ["singapore", "sg", "sgp", "+65"],
    ["japan", "jp", "jpn", "+81"],
    ["south korea", "kr", "kor", "korea", "+82"],
    ["israel", "il", "isr", "+972"],
    ["philippines", "ph", "phl", "+63"],
  ];

  const PHONE_DEVICE_TYPES = [
    ["mobile", "cell", "cellular", "cell phone", "mobile phone", "movil", "móvil", "celular", "personal"],
    ["home", "landline", "casa", "fijo"],
    ["work", "office", "business", "trabajo", "oficina"],
  ];

  const MX_STATES = [
    ["ciudad de mexico", "cdmx", "ciudad de méxico", "mexico city", "df", "d.f.", "distrito federal", "cmx"],
    ["nuevo leon", "nl", "n.l.", "nuevo león", "nle", "monterrey"],
    ["jalisco", "jal", "guadalajara"],
    ["queretaro", "qro", "querétaro", "que"],
    ["estado de mexico", "edomex", "mex", "estado de méxico", "state of mexico"],
    ["aguascalientes", "ags", "agu"],
    ["baja california", "bc", "bcn", "tijuana", "mexicali"],
    ["baja california sur", "bcs"],
    ["campeche", "camp", "cam"],
    ["chiapas", "chis", "chp"],
    ["chihuahua", "chih", "chh"],
    ["coahuila", "coah", "coa", "coahuila de zaragoza"],
    ["colima", "col"],
    ["durango", "dgo", "dur"],
    ["guanajuato", "gto", "gua"],
    ["guerrero", "gro"],
    ["hidalgo", "hgo", "hid"],
    ["michoacan", "mich", "mic", "michoacán"],
    ["morelos", "mor"],
    ["nayarit", "nay"],
    ["oaxaca", "oax"],
    ["puebla", "pue"],
    ["quintana roo", "qroo", "q. roo", "roo", "cancun", "cancún"],
    ["san luis potosi", "slp", "san luis potosí"],
    ["sinaloa", "sin"],
    ["sonora", "son"],
    ["tabasco", "tab"],
    ["tamaulipas", "tamps", "tam"],
    ["tlaxcala", "tlax", "tla"],
    ["veracruz", "ver"],
    ["yucatan", "yuc", "yucatán", "merida", "mérida"],
    ["zacatecas", "zac"],
  ];

  const US_STATES = [
    ["alabama", "al"],
    ["alaska", "ak"],
    ["arizona", "az"],
    ["arkansas", "ar"],
    ["california", "ca", "calif"],
    ["colorado", "co"],
    ["connecticut", "ct", "conn"],
    ["delaware", "de"],
    ["florida", "fl", "fla"],
    ["georgia", "ga"],
    ["hawaii", "hi"],
    ["idaho", "id"],
    ["illinois", "il", "ill"],
    ["indiana", "in", "ind"],
    ["iowa", "ia"],
    ["kansas", "ks", "kans"],
    ["kentucky", "ky"],
    ["louisiana", "la"],
    ["maine", "me"],
    ["maryland", "md"],
    ["massachusetts", "ma", "mass"],
    ["michigan", "mi", "mich"],
    ["minnesota", "mn", "minn"],
    ["mississippi", "ms", "miss"],
    ["missouri", "mo"],
    ["montana", "mt", "mont"],
    ["nebraska", "ne", "neb", "nebr"],
    ["nevada", "nv", "nev"],
    ["new hampshire", "nh", "n.h."],
    ["new jersey", "nj", "n.j."],
    ["new mexico", "nm", "n.m."],
    ["new york", "ny", "n.y."],
    ["north carolina", "nc", "n.c."],
    ["north dakota", "nd", "n.d."],
    ["ohio", "oh"],
    ["oklahoma", "ok", "okla"],
    ["oregon", "or", "ore"],
    ["pennsylvania", "pa", "penn"],
    ["rhode island", "ri", "r.i."],
    ["south carolina", "sc", "s.c."],
    ["south dakota", "sd", "s.d."],
    ["tennessee", "tn", "tenn"],
    ["texas", "tx", "tex"],
    ["utah", "ut"],
    ["vermont", "vt"],
    ["virginia", "va"],
    ["washington", "wa", "wash"],
    ["west virginia", "wv", "w.v."],
    ["wisconsin", "wi", "wis"],
    ["wyoming", "wy", "wyo"],
    ["district of columbia", "dc", "d.c.", "washington dc", "washington d.c."],
  ];

  const CA_PROVINCES = [
    ["alberta", "ab"],
    ["british columbia", "bc", "b.c."],
    ["manitoba", "mb"],
    ["new brunswick", "nb"],
    ["newfoundland and labrador", "nl", "newfoundland"],
    ["northwest territories", "nt", "nwt"],
    ["nova scotia", "ns", "n.s."],
    ["nunavut", "nu"],
    ["ontario", "on", "ont"],
    ["prince edward island", "pe", "pei"],
    ["quebec", "qc", "que", "québec"],
    ["saskatchewan", "sk", "sask"],
    ["yukon", "yt"],
  ];

  const DEGREES = [
    ["high school", "hs", "high school diploma", "ged", "preparatoria", "bachillerato", "secondary education", "secondary school"],
    [
      "associate",
      "associates",
      "associate's",
      "aa",
      "a.a.",
      "as",
      "a.s.",
      "associate of arts",
      "associate of science",
      "associate degree",
      "associate's degree",
      "2-year degree",
      "técnico superior",
      "tecnico superior",
      "tsu",
    ],
    [
      "bachelor",
      "bachelors",
      "bachelor's",
      "bs",
      "b.s.",
      "ba",
      "b.a.",
      "bsc",
      "b.sc.",
      "beng",
      "b.eng",
      "b.eng.",
      "btech",
      "b.tech",
      "b.tech.",
      "bba",
      "bachelor of science",
      "bachelor of arts",
      "bachelor of engineering",
      "bachelor of technology",
      "bachelor of business administration",
      "bachelor's degree",
      "bachelors degree",
      "undergraduate",
      "undergraduate degree",
      "4-year degree",
      "4-year undergraduate",
      "four-year degree",
      "licenciatura",
      "ingenieria",
      "ingeniería",
      "ing.",
      "lic.",
    ],
    [
      "master",
      "masters",
      "master's",
      "ms",
      "m.s.",
      "ma",
      "m.a.",
      "msc",
      "m.sc.",
      "meng",
      "m.eng",
      "m.eng.",
      "mtech",
      "m.tech",
      "master of science",
      "master of arts",
      "master of engineering",
      "master's degree",
      "masters degree",
      "graduate degree",
      "postgraduate",
      "maestria",
      "maestría",
      "posgrado",
    ],
    ["mba", "m.b.a.", "master of business administration"],
    ["doctorate", "doctoral", "phd", "ph.d.", "ph.d", "doctor of philosophy", "doctoral degree", "doctorado", "md", "m.d.", "jd", "j.d."],
  ];

  const FIELD_OF_STUDY_ABBREVIATIONS = {
    cs: "Computer Science",
    cse: "Computer Science and Engineering",
    ee: "Electrical Engineering",
    ece: "Electrical and Computer Engineering",
    ce: "Computer Engineering",
    me: "Mechanical Engineering",
    swe: "Software Engineering",
    se: "Software Engineering",
    mis: "Management Information Systems",
    ds: "Data Science",
    it: "Information Technology",
    ai: "Artificial Intelligence",
    ml: "Machine Learning",
    stats: "Statistics",
    stat: "Statistics",
    math: "Mathematics",
    maths: "Mathematics",
    econ: "Economics",
    biochem: "Biochemistry",
    bioeng: "Bioengineering",
    ie: "Industrial Engineering",
    ise: "Industrial and Systems Engineering",
    cheme: "Chemical Engineering",
    aero: "Aerospace Engineering",
    biostats: "Biostatistics",
    biostat: "Biostatistics",
    bioinfo: "Bioinformatics",
    bba: "Business Administration",
    fin: "Finance",
    acct: "Accounting",
    psych: "Psychology",
    bio: "Biology",
    chem: "Chemistry",
    phys: "Physics",
  };

  const FIELD_OF_STUDY = [
    [
      "computer science",
      "computer & information sciences",
      "computer and information sciences",
      "computer science and engineering",
      "computing",
      "informatics",
      "ciencias de la computacion",
      "ingenieria en sistemas computacionales",
      "sistemas computacionales",
    ],
    [
      "software engineering",
      "software development",
      "ingenieria de software",
      "computer software engineering",
    ],
    [
      "data science",
      "data analytics",
      "data science and analytics",
      "business analytics",
      "analytics",
      "ciencia de datos",
      "analitica de datos",
    ],
    [
      "information technology",
      "information systems",
      "management information systems",
      "computer information systems",
      "tecnologias de la informacion",
    ],
    [
      "electrical engineering",
      "electrical and computer engineering",
      "electrical & computer engineering",
      "electronics engineering",
      "ingenieria electrica",
      "ingenieria electronica",
    ],
    [
      "mechanical engineering",
      "mechatronics",
      "mechatronics engineering",
      "ingenieria mecanica",
      "ingenieria mecatronica",
    ],
    [
      "industrial engineering",
      "industrial & systems engineering",
      "industrial and systems engineering",
      "operations research",
      "ingenieria industrial",
    ],
    [
      "aerospace engineering",
      "aeronautical engineering",
      "ingenieria aeroespacial",
      "ingenieria aeronautica",
    ],
    [
      "biostatistics",
      "biostatistics / epidemiology",
      "epidemiology",
      "clinical research",
      "clinical data management",
      "public health",
      "bioestadistica",
    ],
    [
      "bioinformatics",
      "computational biology",
      "biomedical engineering",
      "bioengineering",
      "biotechnology",
      "life sciences",
      "biology",
      "biotecnologia",
    ],
    [
      "mathematics",
      "applied mathematics",
      "mathematics and statistics",
      "statistics",
      "actuarial science",
      "matematicas",
      "estadistica",
    ],
    [
      "business administration",
      "business",
      "management",
      "business management",
      "administracion de empresas",
    ],
    [
      "economics",
      "finance",
      "accounting",
      "econometrics",
      "economia",
      "finanzas",
      "contabilidad",
    ],
  ];

  const CEFR_LEVELS = [
    ["a1", "beginner", "beginner (a1)", "basic", "novice", "basico", "básico", "principiante"],
    ["a2", "elementary", "elementary (a2)", "pre-intermediate", "elementary proficiency", "basico alto"],
    ["b1", "intermediate", "intermediate (b1)", "limited working", "limited working proficiency", "conversational", "intermedio"],
    ["b2", "upper intermediate", "upper intermediate (b2)", "professional working", "professional working proficiency", "intermedio alto", "business proficient"],
    ["c1", "advanced", "advanced (c1)", "full professional", "full professional proficiency", "full professional / fluent (c1)", "fluent", "fluent (c1)", "avanzado", "fluido"],
    ["c2", "proficient", "proficient (c2)", "mastery", "mastery (c2)", "near native", "near-native"],
    ["native", "native or bilingual", "native / bilingual", "native or bilingual proficiency", "bilingual", "mother tongue", "nativo", "lengua materna", "bilingue", "bilingüe"],
  ];

  const LANGUAGES = [
    ["english", "en", "inglés", "ingles"],
    ["spanish", "es", "español", "espanol", "castellano"],
    ["portuguese", "pt", "portugués", "portugues"],
    ["french", "fr", "francés", "frances", "francais", "français"],
    ["german", "de", "alemán", "aleman", "deutsch"],
    ["italian", "it", "italiano"],
    ["mandarin", "chinese", "zh", "chino", "mandarin chinese"],
    ["japanese", "ja", "japonés", "japones"],
    ["korean", "ko", "coreano"],
    ["russian", "ru", "ruso"],
    ["arabic", "ar", "arabe", "árabe"],
    ["dutch", "nl", "holandes", "holandés", "neerlandes"],
    ["hindi", "hi"],
    ["polish", "pl", "polaco"],
    ["swedish", "sv", "sueco"],
    ["turkish", "tr", "turco"],
  ];

  const GENDER = [
    ["male", "m", "man", "hombre", "masculino", "cis male", "cisgender male"],
    ["female", "f", "woman", "mujer", "femenino", "cis female", "cisgender female"],
    ["non-binary", "nb", "nonbinary", "non binary", "no binario", "genderqueer", "gender non-conforming"],
    [
      "decline to self-identify",
      "decline",
      "prefer not to say",
      "prefer not to answer",
      "prefer not to disclose",
      "do not wish to answer",
      "choose not to disclose",
      "i do not wish to self-identify",
      "decline to answer",
      "decline to state",
      "prefiero no responder",
      "prefiero no decir",
    ],
    ["other", "self-describe", "not listed", "otro"],
  ];

  const RACE_ETHNICITY = [
    [
      "hispanic or latino",
      "hispanic",
      "latino",
      "latina",
      "latinx",
      "latine",
      "hispanic/latino",
      "hispanic or latino/a",
      "hispano o latino",
    ],
    ["white", "caucasian", "white (not hispanic or latino)", "white/caucasian", "blanco"],
    [
      "black or african american",
      "black",
      "african american",
      "black/african american",
      "black or african american (not hispanic or latino)",
    ],
    ["asian", "asian american", "east asian", "south asian", "southeast asian", "asian (not hispanic or latino)"],
    [
      "american indian or alaska native",
      "native american",
      "american indian",
      "alaska native",
      "indigenous",
      "american indian or alaska native (not hispanic or latino)",
    ],
    [
      "native hawaiian or other pacific islander",
      "native hawaiian",
      "pacific islander",
      "nhpi",
      "native hawaiian or other pacific islander (not hispanic or latino)",
    ],
    ["two or more races", "multiracial", "mixed race", "biracial", "two or more races (not hispanic or latino)"],
    [
      "decline to self-identify",
      "decline",
      "prefer not to say",
      "prefer not to answer",
      "prefer not to disclose",
      "choose not to disclose",
      "decline to answer",
      "i do not wish to self-identify",
      "decline to state",
      "prefiero no responder",
    ],
  ];

  const DISABILITY_STATUS = [
    [
      "yes",
      "i have a disability",
      "yes, i have a disability",
      "yes, i have a disability (or previously had a disability)",
      "disabled",
      "si, tengo una discapacidad",
    ],
    [
      "no",
      "i do not have a disability",
      "no, i do not have a disability",
      "no, i don't have a disability",
      "i don't have a disability",
      "not disabled",
      "no tengo una discapacidad",
    ],
    [
      "decline to self-identify",
      "decline",
      "prefer not to say",
      "prefer not to answer",
      "i do not wish to answer",
      "i don't wish to answer",
      "do not wish to answer",
      "choose not to disclose",
      "decline to answer",
      "decline to state",
      "prefiero no responder",
    ],
  ];

  const VETERAN_STATUS = [
    [
      "i am a protected veteran",
      "protected veteran",
      "yes",
      "veteran",
      "i am a veteran",
      "i identify as one or more of the classifications of a protected veteran",
    ],
    [
      "i am not a protected veteran",
      "not a protected veteran",
      "no",
      "not a veteran",
      "i am not a veteran",
      "non-veteran",
      "no soy veterano",
    ],
    [
      "decline to self-identify",
      "decline",
      "prefer not to say",
      "prefer not to answer",
      "i do not wish to answer",
      "i don't wish to answer",
      "do not wish to answer",
      "choose not to disclose",
      "decline to answer",
      "decline to state",
      "prefiero no responder",
    ],
  ];

  const CITIZENSHIP_WORK_AUTH = [
    [
      "authorized",
      "authorized to work",
      "yes",
      "citizen",
      "legally authorized",
      "legally authorized to work",
      "i am authorized to work in this country",
      "autorizado para trabajar",
    ],
    ["permanent resident", "green card", "lawful permanent resident", "lpr"],
    ["require sponsorship", "need sponsorship", "work visa", "visa holder", "h1b", "h-1b", "tn visa"],
    ["not authorized", "no", "not authorized to work", "not legally authorized"],
  ];

  const SPONSORSHIP = [
    [
      "yes",
      "y",
      "si",
      "sí",
      "will require sponsorship",
      "require sponsorship",
      "need sponsorship",
      "yes, i will require sponsorship",
      "i will require sponsorship now or in the future",
      "yes, now or in the future",
    ],
    [
      "no",
      "n",
      "will not require sponsorship",
      "do not require sponsorship",
      "no sponsorship required",
      "no, i will not require sponsorship",
      "i will not require sponsorship now or in the future",
      "no, not now or in the future",
    ],
  ];

  const BOOLEAN_YES_NO = [
    ["yes", "y", "true", "1", "si", "sí", "affirmative", "correct"],
    ["no", "n", "false", "0", "negative"],
  ];

  const ALL_TABLES = {
    COUNTRIES,
    MX_STATES,
    US_STATES,
    CA_PROVINCES,
    DEGREES,
    FIELD_OF_STUDY,
    CEFR_LEVELS,
    LANGUAGES,
    GENDER,
    RACE_ETHNICITY,
    DISABILITY_STATUS,
    VETERAN_STATUS,
    CITIZENSHIP_WORK_AUTH,
    SPONSORSHIP,
    BOOLEAN_YES_NO,
  };

  // ─── Index Cache ──────────────────────────────────────────────────────────

  const indexCache = new Map();

  function buildIndex(table) {
    if (indexCache.has(table)) return indexCache.get(table);
    const index = new Map();
    for (const group of table) {
      const canonical = cleanKey(group[0]);
      for (const variant of group) {
        index.set(cleanKey(variant), canonical);
      }
    }
    indexCache.set(table, index);
    return index;
  }

  function normalizeValue(value, table) {
    if (value == null) return null;
    const cleaned = cleanKey(value);
    if (!cleaned) return null;
    return buildIndex(table).get(cleaned) || null;
  }

  function areEquivalent(a, b) {
    if (a == null || b == null) return false;
    const cleanA = cleanKey(a);
    const cleanB = cleanKey(b);
    if (!cleanA || !cleanB) return false;
    if (cleanA === cleanB) return true;

    for (const table of Object.values(ALL_TABLES)) {
      const idx = buildIndex(table);
      const canonA = idx.get(cleanA);
      const canonB = idx.get(cleanB);
      if (canonA && canonB && canonA === canonB) return true;
    }
    return false;
  }

  // ─── Degree & Field of Study Smart Matchers ───────────────────────────────

  function detectDegreeTier(raw) {
    const cleaned = cleanKey(raw);
    if (!cleaned) return null;
    const direct = buildIndex(DEGREES).get(cleaned);
    if (direct) return direct;

    if (/\b(ph\.?\s*d\.?|doctorate|doctoral|doctor\s+of\s+philosophy|doctorado|post-?doc)\b/i.test(cleaned)) {
      return "doctorate";
    }
    if (/\b(m\.?\s*b\.?\s*a\.?|master\s+of\s+business\s+administration)\b/i.test(cleaned)) {
      return "mba";
    }
    if (/\b(master(?:'?s)?|m\.?\s*s\.?c?\.?|m\.?\s*a\.?|m\.?\s*eng\.?|m\.?\s*tech\.?|maestria|posgrado|postgraduate|graduate\s+degree)\b/i.test(cleaned)) {
      return "master";
    }
    if (/\b(bachelor(?:'?s)?|b\.?\s*s\.?c?\.?|b\.?\s*a\.?|b\.?\s*eng\.?|b\.?\s*tech\.?|b\.?\s*b\.?\s*a\.?|undergraduate|4-?year|four-?year|licenciatura|lic\.?|ingenieria|ing\.?)\b/i.test(cleaned)) {
      return "bachelor";
    }
    if (/\b(associate(?:'?s)?|a\.?\s*s\.?|a\.?\s*a\.?|2-?year|tecnico\s+superior|tsu)\b/i.test(cleaned)) {
      return "associate";
    }
    if (/\b(high\s*school|ged|preparatoria|bachillerato|secondary)\b/i.test(cleaned)) {
      return "high school";
    }
    return null;
  }

  function detectDegreeSubtype(raw) {
    const cleaned = cleanKey(raw);
    if (!cleaned) return null;
    if (/\b(m\.?\s*b\.?\s*a\.?|b\.?\s*b\.?\s*a\.?|business\s+administration)\b/i.test(cleaned)) {
      return "business";
    }
    if (/\b(b\.?\s*eng\.?|m\.?\s*eng\.?|engineering|ingenieria|ing\.?)\b/i.test(cleaned)) {
      return "engineering";
    }
    if (/\b(b\.?\s*tech\.?|m\.?\s*tech\.?|technology)\b/i.test(cleaned)) {
      return "technology";
    }
    if (/\b(of\s+science|b\.?\s*s\.?c?\.?|m\.?\s*s\.?c?\.?|a\.?\s*s\.?)\b/i.test(cleaned)) {
      return "science";
    }
    if (/\b(of\s+arts|b\.?\s*a\.?|m\.?\s*a\.?|a\.?\s*a\.?)\b/i.test(cleaned)) {
      return "arts";
    }
    return null;
  }

  function matchDegreeOption(options, targetValue) {
    if (!Array.isArray(options) || options.length === 0 || targetValue == null) return -1;
    const targetClean = cleanKey(targetValue);
    if (!targetClean) return -1;

    // 1. Exact text match
    for (let i = 0; i < options.length; i++) {
      if (cleanKey(options[i]) === targetClean) return i;
    }

    const targetTier = detectDegreeTier(targetClean);
    if (!targetTier) return -1;
    const targetSubtype = detectDegreeSubtype(targetClean);

    let bestIdx = -1;
    let bestScore = -1;

    for (let i = 0; i < options.length; i++) {
      const optClean = cleanKey(options[i]);
      if (!optClean) continue;
      const optTier = detectDegreeTier(optClean);
      // Strict tier safety: never cross tiers (allow MBA <-> Master only when option explicitly lists MBA/Master)
      const sameTier =
        optTier === targetTier ||
        (targetTier === "mba" && optTier === "master" && /\b(mba|master)\b/i.test(optClean)) ||
        (targetTier === "master" && optTier === "mba" && /\bmaster\b/i.test(optClean));
      if (!sameTier) continue;

      const optSubtype = detectDegreeSubtype(optClean);
      let score = 50;
      if (targetSubtype && optSubtype) {
        score = targetSubtype === optSubtype ? 120 : 10;
      } else if (!targetSubtype && !optSubtype) {
        score = 80;
      } else if (targetSubtype && !optSubtype) {
        score = 60;
      } else {
        score = 40;
      }
      if (optTier === targetTier) score += 10;

      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    return bestIdx;
  }

  const FIELD_STOP_WORDS = new Set([
    "and",
    "of",
    "in",
    "the",
    "for",
    "with",
    "a",
    "an",
    "de",
    "en",
    "y",
    "la",
    "el",
    "los",
    "las",
    "general",
    "studies",
  ]);

  function tokenizeMeaningful(raw) {
    return cleanKey(raw)
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !FIELD_STOP_WORDS.has(t));
  }

  function normalizeFieldOfStudy(raw) {
    let text = String(raw ?? "").trim();
    if (!text) return "";
    // Strip minor / concentration / emphasis parenthetical or trailing clauses
    text = text
      .replace(/\s*\((?:minor|concentration|emphasis|focus|track|specialization)[^)]*\)/gi, "")
      .replace(/\s*,?\s*(?:with\s+(?:a\s+)?(?:minor|concentration|emphasis|focus)\s+in\b.*$)/i, "")
      .replace(/\s+/g, " ")
      .trim();

    const lower = cleanKey(text).replace(/\./g, "");
    if (FIELD_OF_STUDY_ABBREVIATIONS[lower]) {
      return FIELD_OF_STUDY_ABBREVIATIONS[lower];
    }
    return text;
  }

  function buildFieldOfStudyQueries(raw) {
    const primary = normalizeFieldOfStudy(raw);
    if (!primary) return [];

    const queries = [];
    const seen = new Set();
    const push = (q) => {
      const cleaned = String(q || "").trim();
      const key = cleanKey(cleaned);
      if (cleaned && !seen.has(key)) {
        seen.add(key);
        queries.push(cleaned);
      }
    };

    push(primary);

    // Compound field splits (e.g. "Computer Science and Engineering" -> "Computer Science", "Engineering")
    const parts = primary
      .split(/\s+(?:and|&|\/)\s+|\s*[,/]\s*/i)
      .map((p) => p.trim())
      .filter((p) => p.length >= 3);
    if (parts.length > 1) {
      for (const part of parts) {
        push(normalizeFieldOfStudy(part));
      }
    }

    // Canonical synonym group primary label
    const canon = normalizeValue(primary, FIELD_OF_STUDY);
    if (canon) {
      push(canon.replace(/\b\w/g, (c) => c.toUpperCase()));
    }

    return queries;
  }

  function matchFieldOfStudyOption(options, targetValue) {
    if (!Array.isArray(options) || options.length === 0 || targetValue == null) return -1;
    const normalizedTarget = normalizeFieldOfStudy(targetValue);
    const targetClean = cleanKey(normalizedTarget);
    if (!targetClean) return -1;

    // 1. Exact match
    for (let i = 0; i < options.length; i++) {
      if (cleanKey(options[i]) === targetClean) return i;
    }

    // 2. Canonical synonym table match (exact or group-contained)
    const fosIndex = buildIndex(FIELD_OF_STUDY);
    const targetCanon = fosIndex.get(targetClean) || null;
    if (targetCanon) {
      for (let i = 0; i < options.length; i++) {
        const optClean = cleanKey(options[i]);
        if (fosIndex.get(optClean) === targetCanon) return i;
      }
    }

    // 3. Substring / prefix containment against normalized target or its compound stems
    const stems = buildFieldOfStudyQueries(normalizedTarget).map((q) => cleanKey(q));
    for (const stem of stems) {
      if (stem.length < 4) continue;
      for (let i = 0; i < options.length; i++) {
        const optClean = cleanKey(options[i]);
        if (optClean === stem || optClean.startsWith(`${stem} `) || optClean.startsWith(`${stem} -`) || optClean.startsWith(`${stem}/`)) {
          return i;
        }
      }
    }

    // 4. Token overlap / fuzzy scoring (handles "Computer Science" <-> "Computer & Information Sciences")
    const targetTokens = tokenizeMeaningful(normalizedTarget);
    if (targetTokens.length === 0) return -1;

    const stemTokenMatch = (a, b) => {
      if (a === b) return true;
      const minLen = Math.min(a.length, b.length);
      if (minLen >= 5 && (a.startsWith(b) || b.startsWith(a))) return true;
      return false;
    };

    let bestIdx = -1;
    let bestScore = 0;

    for (let i = 0; i < options.length; i++) {
      const optClean = cleanKey(options[i]);
      const optTokens = tokenizeMeaningful(optClean);
      if (optTokens.length === 0) continue;

      let matchedTarget = 0;
      for (const tt of targetTokens) {
        if (optTokens.some((ot) => stemTokenMatch(tt, ot))) {
          matchedTarget += 1;
        }
      }
      if (matchedTarget === 0) continue;

      const recall = matchedTarget / targetTokens.length;
      const precision = matchedTarget / optTokens.length;
      const score = recall * 0.65 + precision * 0.35;

      if (score >= 0.45 && score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    return bestIdx;
  }

  // ─── CEFR -> 4-Tier / 3-Tier / Exact Language Proficiency Matcher ─────────

  const CEFR_EXACT_PREFERENCES = {
    a1: ["a1", "beginner (a1)", "beginner", "novice", "principiante", "basic", "basico", "1"],
    a2: ["a2", "elementary (a2)", "elementary", "pre-intermediate", "elementary proficiency", "basico alto"],
    b1: ["b1", "intermediate (b1)", "limited working proficiency", "limited working", "conversational", "intermediate", "intermedio"],
    b2: ["b2", "upper intermediate (b2)", "upper intermediate", "upper-intermediate", "professional working proficiency", "professional working", "intermedio alto", "business proficient"],
    c1: ["c1", "full professional / fluent (c1)", "full professional proficiency", "full professional", "advanced (c1)", "advanced", "fluent (c1)", "avanzado"],
    c2: ["c2", "proficient (c2)", "mastery (c2)", "mastery", "near native", "near-native", "proficient"],
    native: ["native or bilingual", "native / bilingual", "native or bilingual proficiency", "native", "bilingual", "mother tongue", "nativo", "lengua materna", "bilingue"],
  };

  const CEFR_TIER_FALLBACKS = {
    a1: ["beginner", "basic", "elementary", "novice", "low", "1"],
    a2: ["beginner", "basic", "elementary", "novice", "low", "1"],
    b1: ["intermediate", "conversational", "working", "moderate", "medium", "2"],
    b2: ["intermediate", "working", "professional", "moderate", "3", "2"],
    c1: ["advanced", "fluent", "full professional", "proficient", "high", "4"],
    c2: ["fluent", "native", "bilingual", "advanced", "proficient", "5", "4"],
    native: ["fluent", "native", "bilingual", "advanced", "proficient", "5", "4"],
  };

  function isFluentLanguageLevel(level) {
    const cleaned = cleanKey(level);
    if (!cleaned) return false;
    const canon = normalizeValue(cleaned, CEFR_LEVELS);
    if (canon === "c1" || canon === "c2" || canon === "native") return true;
    return /\b(c1|c2|native|bilingual|fluent|full\s+professional|mastery|near-?native|mother\s+tongue|nativo|fluido)\b/i.test(
      cleaned
    );
  }

  function matchWordBoundaryToken(text, token) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text);
  }

  function matchCefrProficiencyOption(options, targetValue) {
    if (!Array.isArray(options) || options.length === 0 || targetValue == null) return -1;
    const targetClean = cleanKey(targetValue);
    if (!targetClean) return -1;

    // 1. Exact option match
    for (let i = 0; i < options.length; i++) {
      if (cleanKey(options[i]) === targetClean) return i;
    }

    const canon = normalizeValue(targetClean, CEFR_LEVELS);
    if (!canon || !CEFR_EXACT_PREFERENCES[canon]) return -1;

    const cleanedOptions = options.map((o) => cleanKey(o));

    // 2. Exact CEFR / level preference pass (preserves exact 5/7-tier CEFR dropdowns)
    for (const pref of CEFR_EXACT_PREFERENCES[canon]) {
      for (let i = 0; i < cleanedOptions.length; i++) {
        if (cleanedOptions[i] === pref) return i;
      }
      for (let i = 0; i < cleanedOptions.length; i++) {
        if (matchWordBoundaryToken(cleanedOptions[i], pref)) return i;
      }
    }

    // 3. 4-tier (Beginner/Intermediate/Advanced/Fluent) & 3-tier (Basic/Intermediate/Fluent) fallback pass
    for (const fallback of CEFR_TIER_FALLBACKS[canon] || []) {
      for (let i = 0; i < cleanedOptions.length; i++) {
        if (cleanedOptions[i] === fallback) return i;
      }
      for (let i = 0; i < cleanedOptions.length; i++) {
        if (matchWordBoundaryToken(cleanedOptions[i], fallback)) return i;
      }
    }

    return -1;
  }

  // ─── Boolean / Screening Verbose Option Matcher ──────────────────────────

  function matchBooleanOption(options, targetValue) {
    if (!Array.isArray(options) || options.length === 0 || targetValue == null) return -1;
    const targetClean = cleanKey(targetValue);
    const canon = normalizeValue(targetClean, BOOLEAN_YES_NO);
    if (canon !== "yes" && canon !== "no") return -1;

    const cleanedOptions = options.map((o) => cleanKey(o));
    const startsYes = (text) => /^(?:yes|si|true|affirmative|correct)(?:$|[^a-z0-9])/.test(text);
    const startsNo = (text) => /^(?:no|false|negative)(?:$|[^a-z0-9])/.test(text);

    // Pass 1: exact match against canonical boolean tokens
    const exactTokens =
      canon === "yes"
        ? new Set(["yes", "y", "true", "1", "si", "affirmative", "correct"])
        : new Set(["no", "n", "false", "0", "negative"]);
    for (let i = 0; i < cleanedOptions.length; i++) {
      if (exactTokens.has(cleanedOptions[i])) return i;
    }

    // Pass 2: leading polarity ("No, I have not..." vs "Yes, I have...")
    for (let i = 0; i < cleanedOptions.length; i++) {
      const opt = cleanedOptions[i];
      if (canon === "no" && startsNo(opt)) return i;
      if (canon === "yes" && startsYes(opt)) return i;
    }

    // Pass 3: semantic negative/affirmative phrasing when option omits leading Yes/No
    const negativePhrase =
      /\b(i\s+(?:have\s+not|haven't|do\s+not|don't|am\s+not|will\s+not|won't)|not\s+applicable|none|never|no\s+(?:tengo|he|soy|requiero))\b/;
    const affirmativePhrase =
      /\b(i\s+(?:agree|accept|acknowledge|confirm|certify|meet|am\s+at\s+least|am\s+authorized|have\s+worked|will\s+require)|agree|accept|confirm)\b/;

    for (let i = 0; i < cleanedOptions.length; i++) {
      const opt = cleanedOptions[i];
      if (canon === "no") {
        if (startsYes(opt)) continue;
        if (negativePhrase.test(opt)) return i;
      } else {
        if (startsNo(opt)) continue;
        if (affirmativePhrase.test(opt) && !negativePhrase.test(opt)) return i;
      }
    }

    // Pass 4: safe word-boundary match excluding opposite-polarity leading options and 1-char tokens
    const safeToken = canon === "yes" ? "yes" : "no";
    for (let i = 0; i < cleanedOptions.length; i++) {
      const opt = cleanedOptions[i];
      if (canon === "no" && startsYes(opt)) continue;
      if (canon === "yes" && startsNo(opt)) continue;
      if (matchWordBoundaryToken(opt, safeToken)) return i;
    }

    return -1;
  }

  /**
   * 3-phase synonym-aware option matcher:
   *  1. Exact case/accent-insensitive match against target + its canonical forms
   *  2. Canonical table match (option variant -> canonical matches target canonical)
   *  3. Substring containment fallback (for tokens >= 3 chars or CEFR code boundary)
   */
  function normalizedMatch(options, targetValue, tables) {
    if (!Array.isArray(options) || options.length === 0 || targetValue == null) {
      return -1;
    }
    const target = cleanKey(targetValue);
    if (!target) return -1;

    const tablesToUse =
      Array.isArray(tables) && tables.length > 0
        ? tables
        : Object.values(ALL_TABLES);

    // Specialized tier-safe Degree matcher when matching degree dropdowns
    if (tablesToUse.includes(DEGREES) && detectDegreeTier(target)) {
      return matchDegreeOption(options, targetValue);
    }

    // Specialized Field of Study fuzzy/synonym matcher when matching major/field dropdowns
    if (tablesToUse.includes(FIELD_OF_STUDY)) {
      const fosIdx = matchFieldOfStudyOption(options, targetValue);
      if (fosIdx >= 0) return fosIdx;
    }

    // Specialized CEFR -> exact / 4-tier / 3-tier language proficiency matcher
    if (tablesToUse.includes(CEFR_LEVELS) && normalizeValue(target, CEFR_LEVELS)) {
      const cefrIdx = matchCefrProficiencyOption(options, targetValue);
      if (cefrIdx >= 0) return cefrIdx;
    }

    // Specialized Boolean / Screening verbose-option matcher (handles short "No"/"Yes" safely)
    const targetBool = normalizeValue(target, BOOLEAN_YES_NO);
    if (
      targetBool &&
      tablesToUse.includes(BOOLEAN_YES_NO) &&
      tablesToUse.length <= 2 &&
      !tablesToUse.includes(DISABILITY_STATUS) &&
      !tablesToUse.includes(VETERAN_STATUS)
    ) {
      const boolIdx = matchBooleanOption(options, targetValue);
      if (boolIdx >= 0) return boolIdx;
    }

    const targetCanonicals = new Set([target]);
    for (const table of tablesToUse) {
      const idx = buildIndex(table);
      const canon = idx.get(target);
      if (canon) targetCanonicals.add(canon);
    }

    // Phase 1: exact match
    for (let i = 0; i < options.length; i++) {
      const optText = cleanKey(options[i]);
      if (targetCanonicals.has(optText)) return i;
    }

    // Phase 2: canonical match through tables
    for (let i = 0; i < options.length; i++) {
      const optText = cleanKey(options[i]);
      for (const table of tablesToUse) {
        const optCanon = buildIndex(table).get(optText);
        if (optCanon && targetCanonicals.has(optCanon)) return i;
      }
    }

    // Phase 2.5: CEFR / synonym token inside parenthetical or compound label (e.g. "Full Professional / Fluent (C1)")
    for (let i = 0; i < options.length; i++) {
      const optText = cleanKey(options[i]);
      for (const table of tablesToUse) {
        for (const group of table) {
          const canon = cleanKey(group[0]);
          if (!targetCanonicals.has(canon)) continue;
          for (const variant of group) {
            const v = cleanKey(variant);
            if (!v) continue;
            const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(optText)) {
              return i;
            }
          }
        }
      }
    }

    // Phase 3: substring fallback (>= 3 chars)
    for (let i = 0; i < options.length; i++) {
      const optText = cleanKey(options[i]);
      if (optText.length < 3 || target.length < 3) continue;
      for (const canon of targetCanonicals) {
        if (canon.length < 3) continue;
        if (optText.includes(canon) || canon.includes(optText)) return i;
      }
    }

    return -1;
  }

  // ─── Field Category Detection ─────────────────────────────────────────────

  const FIELD_PATTERNS = [
    { pattern: /\b(state|province|region|estado|entidad)\b/i, tables: [MX_STATES, US_STATES, CA_PROVINCES] },
    { pattern: /\b(countr\w*|pais|país|nationality|citizenship|ciudadania|nacionalidad)\b/i, tables: [COUNTRIES] },
    { pattern: /\b(degree|education|qualification|diploma|titulo|título|licenciatura)\b/i, tables: [DEGREES] },
    { pattern: /\b(field.?of.?study|major|discipline|carrera|concentration)\b/i, tables: [FIELD_OF_STUDY] },
    { pattern: /\b(cefr|proficiency|fluency|language\s*level|english\s*level|spanish\s*level|nivel\s*de\s*ingl\w*|reading|speaking|writing|comprehension|overall|listening|language_proficiency)\b/i, tables: [CEFR_LEVELS] },
    { pattern: /\b(language_name|^language$|idioma)\b/i, tables: [LANGUAGES] },
    { pattern: /\b(gender|sex|genero|género)\b/i, tables: [GENDER] },
    { pattern: /\b(race|racial|ethnicity|ethnic|hispanic|latino)\b/i, tables: [RACE_ETHNICITY] },
    { pattern: /\b(disabilit\w*|discapacidad)\b/i, tables: [DISABILITY_STATUS] },
    { pattern: /\b(veteran\w*|veterano)\b/i, tables: [VETERAN_STATUS] },
    { pattern: /\b(work\s*auth\w*|authorized?\s*to\s*work|legally\s*auth\w*|employment\s*eligib\w*|permiso\s*de\s*trabajo)\b/i, tables: [CITIZENSHIP_WORK_AUTH, BOOLEAN_YES_NO] },
    { pattern: /\b(sponsorship|visa\s*sponsor\w*|patrocinio)\b/i, tables: [SPONSORSHIP, BOOLEAN_YES_NO] },
    { pattern: /\b(phone\s*device\s*type|device\s*type|phone\s*type|tipo\s*de\s*tel[eé]fono)\b/i, tables: [PHONE_DEVICE_TYPES] },
    { pattern: /\b(yes.?no|true.?false|agree|confirm|screening_|18\s*years|worked\s*(?:here|for)|previously\s*(?:been\s*)?employed|former\s*employee|relatives?|government\s*official|non.?compete|infonavit|fonacot|basic\s*qualifications|minimum\s*qualifications|privacy|terms|consent|acknowledge|certify)\b/i, tables: [BOOLEAN_YES_NO] },
  ];

  function detectFieldCategory(fieldHints) {
    if (!fieldHints) return [];
    const combined = cleanKey(
      Array.isArray(fieldHints) ? fieldHints.join(" ") : String(fieldHints)
    );
    const matched = new Set();
    for (const { pattern, tables } of FIELD_PATTERNS) {
      if (pattern.test(combined)) {
        for (const t of tables) matched.add(t);
      }
    }
    return [...matched];
  }

  // ─── Phone & Name Helpers ─────────────────────────────────────────────────

  const KNOWN_COUNTRY_DIAL_CODES = ["52", "1", "34", "44", "57", "54", "56", "55", "51", "49", "33"];

  function normalizePhone(value) {
    if (value == null) return "";
    return String(value).replace(/\D/g, "");
  }

  const COUNTRY_TO_DIAL_CODE = {
    mexico: "+52",
    "united states": "+1",
    canada: "+1",
    spain: "+34",
    colombia: "+57",
    argentina: "+54",
    chile: "+56",
    peru: "+51",
    brazil: "+55",
    uruguay: "+598",
    "costa rica": "+506",
    panama: "+507",
    ecuador: "+593",
    "united kingdom": "+44",
    germany: "+49",
    france: "+33",
    italy: "+39",
    netherlands: "+31",
    portugal: "+351",
    ireland: "+353",
    switzerland: "+41",
    sweden: "+46",
    poland: "+48",
    australia: "+61",
    "new zealand": "+64",
    india: "+91",
    singapore: "+65",
    japan: "+81",
    "south korea": "+82",
    israel: "+972",
    philippines: "+63",
  };

  function extractCountryDialCode(phone, fallbackCountryOrCitizenship = "") {
    const raw = String(phone ?? "").trim();
    const plusMatch = raw.match(/^\+(\d{1,3})/);
    if (plusMatch) {
      for (const cc of KNOWN_COUNTRY_DIAL_CODES) {
        if (plusMatch[1].startsWith(cc)) return `+${cc}`;
      }
      return `+${plusMatch[1]}`;
    }
    const digits = normalizePhone(raw);
    if (digits.length === 12 && digits.startsWith("52")) return "+52";
    if (digits.length === 11 && digits.startsWith("1")) return "+1";

    if (fallbackCountryOrCitizenship) {
      const canon = canonicalCountryCode(fallbackCountryOrCitizenship);
      if (canon && COUNTRY_TO_DIAL_CODE[canon]) {
        return COUNTRY_TO_DIAL_CODE[canon];
      }
    }
    return "";
  }

  function stripLeadingCountryCode(digits, preferredCountryCode) {
    let d = normalizePhone(digits);
    if (!d) return "";
    const pref = normalizePhone(preferredCountryCode);
    if (pref && d.startsWith(pref) && d.length - pref.length >= 9) {
      return d.slice(pref.length);
    }
    for (const cc of KNOWN_COUNTRY_DIAL_CODES) {
      if (d.startsWith(cc) && d.length - cc.length === 10) {
        return d.slice(cc.length);
      }
    }
    return d;
  }

  function formatPhoneLike(value, formatHint, options = {}) {
    if (!value) return "";
    let d = normalizePhone(value);
    if (!d) return "";

    if (options.stripCountryCode) {
      d = stripLeadingCountryCode(d, options.countryCode);
    }

    if (formatHint) {
      const hint = String(formatHint);
      const slotCount = (hint.match(/[_X#0x\d]/gi) || []).length;
      if (slotCount > 0 && slotCount <= d.length) {
        let result = "";
        let di = 0;
        for (let i = 0; i < hint.length && di < d.length; i++) {
          const ch = hint[i];
          if (/[_X#0x\d]/i.test(ch)) {
            result += d[di++];
          } else {
            result += ch;
          }
        }
        if (di < d.length) result += d.slice(di);
        return result;
      }
    }

    if (d.length === 10) {
      return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
    }
    if (d.length === 11 && d[0] === "1") {
      return `+1 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
    }
    if (d.length > 10) {
      return `+${d}`;
    }
    return d;
  }

  // ─── Date Parsing (Month / Year for Workday Split Date Inputs) ────────────

  const MONTH_NAME_TO_NUMBER = {
    jan: "01",
    january: "01",
    ene: "01",
    enero: "01",
    feb: "02",
    february: "02",
    febrero: "02",
    mar: "03",
    march: "03",
    marzo: "03",
    apr: "04",
    april: "04",
    abr: "04",
    abril: "04",
    may: "05",
    mayo: "05",
    jun: "06",
    june: "06",
    junio: "06",
    jul: "07",
    july: "07",
    julio: "07",
    aug: "08",
    august: "08",
    ago: "08",
    agosto: "08",
    sep: "09",
    sept: "09",
    september: "09",
    septiembre: "09",
    oct: "10",
    october: "10",
    octubre: "10",
    nov: "11",
    november: "11",
    noviembre: "11",
    dec: "12",
    december: "12",
    dic: "12",
    diciembre: "12",
  };

  function parseMonthYear(raw) {
    const str = String(raw ?? "").trim();
    if (!str || /^(present|presente|current|now|actual|ongoing)$/i.test(str)) {
      return { month: "", year: "" };
    }
    // ISO YYYY-MM or YYYY-MM-DD
    const iso = str.match(/^((?:19|20)\d{2})[-/.](0?[1-9]|1[0-2])(?:[-/.]\d{1,2})?$/);
    if (iso) {
      return { month: iso[2].padStart(2, "0"), year: iso[1] };
    }
    // MM/YYYY or MM-YYYY
    const mmyyyy = str.match(/^(0?[1-9]|1[0-2])[-/.]((?:19|20)\d{2})$/);
    if (mmyyyy) {
      return { month: mmyyyy[1].padStart(2, "0"), year: mmyyyy[2] };
    }
    // MonthName YYYY (e.g. "Jan 2023", "May 2024", "Enero de 2023")
    const cleaned = cleanKey(str);
    const yearMatch = cleaned.match(/\b((?:19|20)\d{2})\b/);
    const year = yearMatch ? yearMatch[1] : "";
    let month = "";
    for (const [token, num] of Object.entries(MONTH_NAME_TO_NUMBER)) {
      if (new RegExp(`(^|[^a-z])${token}\\.?([^a-z]|$)`).test(cleaned)) {
        month = num;
        break;
      }
    }
    return { month, year };
  }

  function splitFullName(fullName) {
    const cleaned = String(fullName ?? "").trim().replace(/\s+/g, " ");
    if (!cleaned) return { firstName: "", lastName: "" };
    const parts = cleaned.split(" ");
    if (parts.length === 1) return { firstName: parts[0], lastName: "" };
    return {
      firstName: parts[0],
      lastName: parts.slice(1).join(" "),
    };
  }

  // ─── 4-Dimension Language Proficiency Resolver ────────────────────────────

  function resolveLanguageLevel(languageProficiencies, languageName, dimension = "general") {
    if (!Array.isArray(languageProficiencies) || languageProficiencies.length === 0) {
      return "";
    }
    const targetLang = cleanKey(languageName);
    const targetCanon = normalizeValue(targetLang, LANGUAGES) || targetLang;

    const match = languageProficiencies.find((entry) => {
      if (!entry || typeof entry.language !== "string") return false;
      const entryClean = cleanKey(entry.language);
      const entryCanon = normalizeValue(entryClean, LANGUAGES) || entryClean;
      return entryClean === targetLang || entryCanon === targetCanon;
    });

    if (!match) return "";
    const dim = cleanKey(dimension);
    if (dim === "reading" && match.reading) return String(match.reading).trim();
    if (dim === "speaking" && match.speaking) return String(match.speaking).trim();
    if (dim === "writing" && match.writing) return String(match.writing).trim();
    return String(match.general || match.speaking || match.reading || match.writing || "").trim();
  }

  // ─── Citizenship & Work Authorization Resolver ────────────────────────────

  function canonicalCountryCode(value) {
    const canon = normalizeValue(value, COUNTRIES);
    if (canon) return canon;
    return cleanKey(value);
  }

  function extractMentionedCountry(text) {
    const cleaned = cleanKey(text);
    for (const group of COUNTRIES) {
      const canon = cleanKey(group[0]);
      for (const variant of group) {
        const v = cleanKey(variant);
        if (v.length < 2 || v.startsWith("+")) continue;
        // Skip ambiguous 2-letter tokens like "in", "ar", "co", "de", "es" inside sentences
        if (v.length === 2 && !["us", "uk", "mx"].includes(v)) continue;
        const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`).test(cleaned)) {
          return canon;
        }
      }
    }
    return "";
  }

  function resolveCitizenshipAnswer(profile, fieldHints = {}, options = [], context = {}) {
    if (!profile) return "";
    const hintText = cleanKey(
      [fieldHints.label, fieldHints.name, fieldHints.id, fieldHints.placeholder]
        .filter(Boolean)
        .join(" ")
    );

    const citizenships = [profile.primaryCitizenship, profile.secondaryCitizenship]
      .filter(Boolean)
      .map(canonicalCountryCode)
      .filter(Boolean);

    const primaryCanon = citizenships[0] || canonicalCountryCode(profile.country || "");
    const postingCanon = canonicalCountryCode(context.postingCountry || "");
    const mentionedCountry = extractMentionedCountry(hintText);

    // 1. Sponsorship question: requires sponsorship if NOT a citizen of the posting's country
    if (/\b(sponsor|sponsorship|visa\s*sponsor|patrocinio)\b/i.test(hintText)) {
      const targetCountry = mentionedCountry || postingCanon || primaryCanon;
      const isCitizen = Boolean(targetCountry && citizenships.includes(targetCountry));
      const rawAnswer = isCitizen ? "No" : "Yes";
      if (Array.isArray(options) && options.length > 0) {
        const idx = normalizedMatch(options, rawAnswer, [SPONSORSHIP, BOOLEAN_YES_NO]);
        if (idx >= 0) return options[idx];
      }
      return rawAnswer;
    }

    // 2. Work authorization question
    if (/\b(work\s*auth|authorized?\s*to\s*work|legally\s*auth|eligib.*work|permiso\s*de\s*trabajo)\b/i.test(hintText)) {
      const targetCountry = mentionedCountry || postingCanon || primaryCanon;
      const isAuthorized = Boolean(targetCountry && citizenships.includes(targetCountry));
      const rawAnswer = isAuthorized ? "Yes" : "No";
      if (Array.isArray(options) && options.length > 0) {
        const idx = normalizedMatch(options, rawAnswer, [CITIZENSHIP_WORK_AUTH, BOOLEAN_YES_NO]);
        if (idx >= 0) return options[idx];
      }
      return rawAnswer;
    }

    // 3. Direct Citizenship / Nationality field
    if (/\b(citizenship|nationality|ciudadania|nacionalidad)\b/i.test(hintText)) {
      const candidateVal = profile.primaryCitizenship || profile.country || "";
      if (Array.isArray(options) && options.length > 0) {
        const idx = normalizedMatch(options, candidateVal, [COUNTRIES]);
        if (idx >= 0) return options[idx];
      }
      // Return human-friendly canonical country name (Title Case)
      const canon = canonicalCountryCode(candidateVal);
      return canon
        ? canon.replace(/\b\w/g, (c) => c.toUpperCase())
        : String(candidateVal);
    }

    return "";
  }

  // ─── Company-Scoped Screening Defaults Resolution ─────────────────────────

  const SCREENING_LEGAL_SUFFIX_PATTERNS = [
    /\bs\s+a\s+p\s+i\s+de\s+c\s+v$/i,
    /\bsapi\s+de\s+cv$/i,
    /\bs\s+a\s+b\s+de\s+c\s+v$/i,
    /\bsab\s+de\s+cv$/i,
    /\bs\s+a\s+de\s+c\s+v$/i,
    /\bsa\s+de\s+cv$/i,
    /\bs\s+de\s+r\s+l\s+de\s+c\s+v$/i,
    /\bs\s+de\s+rl\s+de\s+cv$/i,
    /\bs\s+de\s+r\s+l$/i,
    /\bs\s+de\s+rl$/i,
    /\bpty\s+ltd$/i,
    /\bs\s+a\s+s$/i,
    /\bs\s+a$/i,
    /\bs\s+l$/i,
    /\b(?:inc|incorporated|llc|ltd|limited|corp|corporation|co|company|plc|gmbh|ag|bv|nv|sa|sapi|sas|sl|sarl|holdings|group)$/i,
  ];

  const DEFAULT_SCREENING_DEFAULTS = {
    age18Plus: true,
    meetsBasicQualifications: true,
    acceptPrivacyNotice: true,
    workedHereBefore: false,
    relativesAtCompany: false,
    governmentOfficial: false,
    previousEmployerRestriction: false,
    activeInfonavitFonacotLoan: false,
    workedAtCompanies: [],
    relativesAtCompanies: [],
  };

  function normalizeCompanyNameForScreening(raw) {
    const cleaned = stripDiacritics(String(raw || ""))
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (!cleaned) return "";

    let stripped = cleaned;
    let changed = true;
    while (changed) {
      changed = false;
      for (const pattern of SCREENING_LEGAL_SUFFIX_PATTERNS) {
        const next = stripped.replace(pattern, "").trim();
        if (next && next !== stripped) {
          stripped = next;
          changed = true;
        }
      }
    }
    return stripped || cleaned;
  }

  function matchesCompanyExceptionList(companyName, companies) {
    if (!companyName || !Array.isArray(companies) || companies.length === 0) {
      return false;
    }
    const target = normalizeCompanyNameForScreening(companyName);
    if (!target) return false;
    const targetCompact = target.replace(/\s+/g, "");

    for (const item of companies) {
      if (typeof item !== "string") continue;
      const entry = normalizeCompanyNameForScreening(item);
      if (!entry) continue;
      if (target === entry) return true;
      const entryCompact = entry.replace(/\s+/g, "");
      if (entryCompact.length >= 3 && targetCompact === entryCompact) return true;
      if (entry.length >= 2) {
        const escaped = entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(target)) return true;
      }
    }
    return false;
  }

  function resolveScreeningDefaultForCompany(rawDefaults, key, companyName) {
    const src =
      rawDefaults && typeof rawDefaults === "object" && !Array.isArray(rawDefaults)
        ? rawDefaults
        : {};
    const acceptPrivacyNotice =
      src.acceptPrivacyNotice !== undefined
        ? Boolean(src.acceptPrivacyNotice)
        : src.privacyNoticeConsent !== undefined
          ? Boolean(src.privacyNoticeConsent)
          : DEFAULT_SCREENING_DEFAULTS.acceptPrivacyNotice;

    const merged = {
      ...DEFAULT_SCREENING_DEFAULTS,
      ...src,
      acceptPrivacyNotice,
      workedAtCompanies: Array.isArray(src.workedAtCompanies)
        ? src.workedAtCompanies
        : [],
      relativesAtCompanies: Array.isArray(src.relativesAtCompanies)
        ? src.relativesAtCompanies
        : [],
    };

    if (key === "workedHereBefore") {
      return (
        Boolean(merged.workedHereBefore) ||
        matchesCompanyExceptionList(companyName, merged.workedAtCompanies)
      );
    }
    if (key === "relativesAtCompany") {
      return (
        Boolean(merged.relativesAtCompany) ||
        matchesCompanyExceptionList(companyName, merged.relativesAtCompanies)
      );
    }
    return Boolean(merged[key]);
  }

  return {
    COUNTRIES,
    MX_STATES,
    US_STATES,
    CA_PROVINCES,
    DEGREES,
    FIELD_OF_STUDY,
    CEFR_LEVELS,
    LANGUAGES,
    GENDER,
    RACE_ETHNICITY,
    DISABILITY_STATUS,
    VETERAN_STATUS,
    CITIZENSHIP_WORK_AUTH,
    SPONSORSHIP,
    BOOLEAN_YES_NO,
    ALL_TABLES,
    stripDiacritics,
    cleanKey,
    normalizeValue,
    areEquivalent,
    normalizedMatch,
    detectDegreeTier,
    matchDegreeOption,
    normalizeFieldOfStudy,
    buildFieldOfStudyQueries,
    matchFieldOfStudyOption,
    isFluentLanguageLevel,
    matchCefrProficiencyOption,
    matchBooleanOption,
    detectFieldCategory,
    normalizePhone,
    extractCountryDialCode,
    formatPhoneLike,
    parseMonthYear,
    splitFullName,
    extractMentionedCountry,
    resolveLanguageLevel,
    resolveCitizenshipAnswer,
    normalizeCompanyNameForScreening,
    matchesCompanyExceptionList,
    resolveScreeningDefaultForCompany,
  };
});
