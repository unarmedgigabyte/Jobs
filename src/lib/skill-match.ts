const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_RE = /\bhttps?:\/\/[^\s)<>]+/gi;
const NON_ASCII_RE = /[^\x00-\x7F]/;

interface AmbiguousSkillGuard {
  /** Unambiguous explicit phrases that match immediately (e.g. `Apache Spark`, `Express.js`). */
  explicitRe?: RegExp;
  /** Token pattern enforcing proper casing and excluding obvious prose neighbors. */
  tokenRe: RegExp;
  /** Optional technical context pattern checked against the full document context. */
  contextRe?: RegExp;
  /** Optional prose-phrase exclusion checked on the matched occurrence's local window. */
  localProseRejectRe?: RegExp;
  /** Fast lowercase substring prefilter before executing regexes. */
  prefilter: string;
}

const LEAD_BOUNDARY = "(?<![\\p{L}\\p{N}_+#.-])";
const TRAIL_BOUNDARY = "(?![\\p{L}\\p{N}_+#]|\\.[\\p{L}\\p{N}])";

/**
 * Case-sensitivity and technical-context guards for ambiguous catalog terms that
 * collide with ordinary English or Spanish prose (`Less`, `SAFe`, `Excel`, `Creo`,
 * `Miro`, `R`, `Go`, `Lean`, `Express`, `Swift`, `Spark`, `Notion`, `Workday`,
 * `Sanity`, `Sketch`, `Lit`, `Bun`, `Gin`, `Helm`, `Envoy`, `SOAP`, `ARIA`).
 */
const AMBIGUOUS_SKILL_GUARDS: Record<string, AmbiguousSkillGuard> = {
  less: {
    prefilter: "less",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])(?:less\.js|less\s+css|css\s+less)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}(?:Less|LESS)${TRAIL_BOUNDARY}(?!\\s+(?:than|complex|time|effort|cost|expensive|likely|often|frequent|common|experienced|senior|flexible|manual|friction|risk|important)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:css|css3|sass|scss|stylus|postcss|preprocessor|stylesheet|tailwind|html|html5|webpack|frontend|front-end)\b/i,
  },
  safe: {
    prefilter: "safe",
    explicitRe:
      /(?<![\p{L}\p{N}_+#.-])(?:SAFe|scaled\s+agile(?:\s+framework)?)(?![\p{L}\p{N}_+#])/u,
    tokenRe: new RegExp(`${LEAD_BOUNDARY}SAFe${TRAIL_BOUNDARY}`, "u"),
  },
  excel: {
    prefilter: "excel",
    explicitRe:
      /(?<![\p{L}\p{N}_+#.-])(?:(?:microsoft|ms)\s+excel|excel\s+(?:vba|macros?|pivot|spreadsheets?|formulas?|reporting|models?|modeling|dashboards?)|advanced\s+excel|excel\s+avanzado)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}(?:Excel|EXCEL)${TRAIL_BOUNDARY}(?!\\s+(?:in|at|under|within|across|as|beyond|during)\\b)`,
      "u"
    ),
    localProseRejectRe:
      /\b(?:to|will|can|could|would|should|must|you|they|we|who|help\s+\w+)\s+excel\b/i,
    contextRe:
      /\b(?:sql|power\s*bi|tableau|looker|vba|macros?|pivot|vlookup|xlookup|google\s+sheets|spreadsheets?|hojas\s+de\s+c[aá]lculo|tablas\s+din[aá]micas|etl|python|analytics|reporting|bi|financial\s+modeling|data|kpi|dashboards?|power\s+query|dax)\b/i,
  },
  creo: {
    prefilter: "creo",
    explicitRe:
      /(?<![\p{L}\p{N}_+#.-])(?:ptc\s+creo|creo\s+parametric|creo\s+elements)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}(?:Creo|CREO)${TRAIL_BOUNDARY}(?!\\s+que\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:cad|solidworks|catia|autocad|siemens\s+nx|\bnx\b|pdm|plm|windchill|teamcenter|3d|gd&t|fea|mechanical|aerospace|automotive|modeling|assembly|manufacturing)\b/i,
  },
  miro: {
    prefilter: "miro",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])miro\s+(?:boards?|whiteboards?)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}(?:Miro|MIRO)${TRAIL_BOUNDARY}(?!\\s+(?:hacia|a|el|la|los|las|con|por|para|en|que|oportunidades)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:figma|jira|confluence|notion|sketch|lucidchart|mural|trello|asana|whiteboard|wirefram|prototyp|ux|ui|product|agile|scrum|workshop|design|collaboration)\b/i,
  },
  r: {
    prefilter: "r",
    explicitRe:
      /(?<![\p{L}\p{N}_+#.-])(?:rstudio|r\s+programming|r\s+language|tidyverse|ggplot2?|r\s+shiny|cran)(?![\p{L}\p{N}_+#])/iu,
    tokenRe:
      /(?<![\p{L}\p{N}_+#.-])R(?![\p{L}\p{N}_+#]|\.[\p{L}\p{N}]|\s*&\s*D\b|-\d)/u,
    contextRe:
      /\b(?:python|sql|sas|spss|stata|matlab|power\s*bi|tableau|biostatistics|statistics|statistical|estad[ií]stica|data\s+science|analytics|machine\s+learning|shiny|ggplot|tidyverse|rstudio|programming|scripting|modeling|pandas|numpy)\b/i,
  },
  go: {
    prefilter: "go",
    explicitRe: /(?<![\p{L}\p{N}_+#.])golang(?![\p{L}\p{N}_+#]|\.[a-z0-9])/iu,
    tokenRe:
      /(?<![\p{L}\p{N}_+#.-])Go(?![\p{L}\p{N}_+#-]|\.[a-z0-9])(?!\s+(?:to|live|above|beyond|through|into|back|with|from|on|in|for|up|down|out|about|around|further|fast|far|ahead|over|after|against|along|away|off|by)\b)/u,
    contextRe:
      /\b(?:golang|python|java|rust|typescript|javascript|c\+\+|c#|kotlin|scala|kubernetes|docker|postgresql|mysql|redis|kafka|grpc|microservices|backend|back-end|api|apis|rest|graphql|distributed|services|programming|sdk|cli|terraform|cloud)\b/i,
  },
  lean: {
    prefilter: "lean",
    explicitRe:
      /(?<![\p{L}\p{N}_+#.-])(?:lean\s+six\s+sigma|lean\s+manufacturing|lean\s+principles?|lean\s+methodology|lean\s+management|lean\s+production|lean\s+operations|lean\s+agile|lean\s+bronze|lean\s+silver)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}(?:Lean|LEAN)${TRAIL_BOUNDARY}(?!\\s+(?:team|teams|startup|into|on|organization|org|budget|structure)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:six\s+sigma|kaizen|5s|kanban|dmaic|continuous\s+improvement|value\s+stream|manufacturing|supply\s+chain|quality|iso\s+9001|as9100|iatf|apqp|fmea|toyota|process\s+improvement)\b/i,
  },
  express: {
    prefilter: "express",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])(?:express\.?js)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `(?<!(?:American|Pony|Federal)\\s)${LEAD_BOUNDARY}(?:Express|EXPRESS)${TRAIL_BOUNDARY}(?!\\s+(?:your|yourself|interest|ideas|written|consent|permission|shipping|delivery|opinion|concerns|views)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:node\.?js|javascript|typescript|react|mongodb|mern|mean|nestjs|fastify|koa|rest|api|apis|backend|back-end|middleware|graphql|postgresql|web\s+framework)\b/i,
  },
  swift: {
    prefilter: "swift",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])(?:swiftui|swift\s+concurrency|swift\s+package)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}Swift${TRAIL_BOUNDARY}(?!\\s+(?:action|resolution|response|decision|delivery|execution|change|pace|turnaround|communication|onboarding)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:ios|macos|xcode|objective-c|uikit|swiftui|cocoapods|kotlin|react\s+native|flutter|mobile|apple|iphone|ipad|app\s+store|programming|languages)\b/i,
  },
  spark: {
    prefilter: "spark",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])(?:apache\s+spark|pyspark|spark\s+sql|spark\s+streaming)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}(?:Spark|SPARK)${TRAIL_BOUNDARY}(?!\\s+(?:innovation|curiosity|interest|ideas|creativity|conversations?|change|growth|joy|discussion)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:pyspark|databricks|hadoop|kafka|scala|python|sql|etl|elt|big\s+data|data\s+engineering|airflow|snowflake|bigquery|redshift|emr|glue|hive|delta\s+lake|parquet|distributed|pipelines?|clusters?|flink|beam)\b/i,
  },
  notion: {
    prefilter: "notion",
    tokenRe: new RegExp(
      `(?<!(?:the|a|an|any|this|that|preconceived)\\s)${LEAD_BOUNDARY}(?:Notion|NOTION)${TRAIL_BOUNDARY}(?!\\s+(?:of|that)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:jira|confluence|slack|linear|asana|trello|figma|miro|google\s+workspace|documentation|wiki|knowledge\s+base|workspace|product|agile|project\s+management)\b/i,
  },
  workday: {
    prefilter: "workday",
    explicitRe:
      /(?<![\p{L}\p{N}_+#.-])workday\s+(?:hcm|hris|erp|studio|eib|prism|extend|financials|reporting|integration|integrations|payroll|recruiting|adaptive)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `(?<!(?:the|a|an|each|every|typical|standard|normal|regular|full|hybrid|remote|hour)\\s)${LEAD_BOUNDARY}(?:Workday|WORKDAY)${TRAIL_BOUNDARY}`,
      "u"
    ),
    contextRe:
      /\b(?:hcm|hris|erp|sap|oracle|netsuite|salesforce|servicenow|eib|integration|integrations|payroll|people\s+analytics|workday\s+studio|report\s+writer|calculated\s+fields|enterprise\s+systems)\b/i,
  },
  sanity: {
    prefilter: "sanity",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])(?:sanity\.io|sanity\s+cms|sanity\s+studio)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}(?:Sanity|SANITY)${TRAIL_BOUNDARY}(?!\\s+(?:checks?|tests?|testing)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:cms|contentful|strapi|headless|groq|next\.?js|react|gatsby|astro|typescript|graphql|netlify|vercel|frontend|front-end)\b/i,
  },
  sketch: {
    prefilter: "sketch",
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}(?:Sketch|SKETCH)${TRAIL_BOUNDARY}(?!\\s+(?:out|up|ideas|notes)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:figma|adobe\s+xd|invision|zeplin|photoshop|illustrator|ui|ux|wirefram|prototyp|design\s+system|product\s+design|visual\s+design|mockups?)\b/i,
  },
  lit: {
    prefilter: "lit",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])(?:litelement|lit-html|lithtml|lit\.dev)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `(?<!(?:well|dimly|poorly|brightly|sun|back)[\\s-])${LEAD_BOUNDARY}Lit${TRAIL_BOUNDARY}(?!\\s+(?:up|by|review|office|space|room)\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:web\s+components|shadow\s+dom|custom\s+elements|polymer|typescript|javascript|react|angular|vue|stencil|vite|storybook|frontend|front-end)\b/i,
  },
  bun: {
    prefilter: "bun",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])(?:bun\.sh|bun\s+runtime|bun\s+test)(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(`${LEAD_BOUNDARY}(?:Bun|BUN)${TRAIL_BOUNDARY}`, "u"),
    contextRe:
      /\b(?:node\.?js|deno|typescript|javascript|npm|pnpm|yarn|vite|esbuild|monorepo|runtime|bundler|package\s+manager)\b/i,
  },
  gin: {
    prefilter: "gin",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])gin-gonic(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(`${LEAD_BOUNDARY}(?:Gin|GIN)${TRAIL_BOUNDARY}`, "u"),
    contextRe:
      /\b(?:golang|\bGo\b|echo|fiber|chi|grpc|rest|api|apis|microservices|backend|back-end|web\s+framework|http|router|gorm)\b/,
  },
  helm: {
    prefilter: "helm",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])helm\s+charts?(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `(?<!the\\s)${LEAD_BOUNDARY}(?:Helm|HELM)${TRAIL_BOUNDARY}(?!\\s+of\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:kubernetes|k8s|docker|terraform|argocd|fluxcd|istio|openshift|eks|aks|gke|devops|ci\/cd|charts?|yaml|containers?|microservices)\b/i,
  },
  envoy: {
    prefilter: "envoy",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])envoy\s+proxy(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(
      `(?<!(?:special|brand|diplomatic|trade)\\s)${LEAD_BOUNDARY}(?:Envoy|ENVOY)${TRAIL_BOUNDARY}`,
      "u"
    ),
    contextRe:
      /\b(?:istio|kubernetes|k8s|nginx|haproxy|traefik|api\s+gateway|service\s+mesh|grpc|load\s+balanc|proxy|microservices|cncf|devops|docker)\b/i,
  },
  soap: {
    prefilter: "soap",
    tokenRe: new RegExp(
      `${LEAD_BOUNDARY}SOAP${TRAIL_BOUNDARY}(?!\\s+notes?\\b)`,
      "u"
    ),
    contextRe:
      /\b(?:rest|restful|xml|wsdl|api|apis|web\s+services?|json|graphql|grpc|http|postman|integration|integrations|microservices|backend|back-end|middleware)\b/i,
  },
  aria: {
    prefilter: "aria",
    explicitRe: /(?<![\p{L}\p{N}_+#.-])(?:wai-aria|aria-(?:label|labelledby|describedby|hidden|live|expanded|controls|roles?))(?![\p{L}\p{N}_+#])/iu,
    tokenRe: new RegExp(`${LEAD_BOUNDARY}ARIA${TRAIL_BOUNDARY}`, "u"),
    contextRe:
      /\b(?:wcag|accessibility|a11y|screen\s+reader|html|html5|css|dom|frontend|front-end|react|angular|vue|semantic\s+html|keyboard\s+navigation|wai-aria|section\s+508)\b/i,
  },
};

const MAX_REGEX_CACHE_SIZE = 4096;
const SKILL_REGEX_CACHE = new Map<string, RegExp>();
const FOLDED_SKILL_CACHE = new Map<string, string>();
const NORMALIZED_SKILL_NEEDLE_CACHE = new Map<string, string>();

export function stripDiacritics(value: string): string {
  if (!NON_ASCII_RE.test(value)) return value;
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripEmailsAndUrls(text: string): string {
  return text.replace(EMAIL_RE, " ").replace(URL_RE, " ");
}

function normalizeSkillCacheKey(skill: string): string {
  return skill.trim().replace(/\s+/g, " ").toLowerCase();
}

function getFoldedSkill(trimmedSkill: string): string {
  const cached = FOLDED_SKILL_CACHE.get(trimmedSkill);
  if (cached !== undefined) return cached;
  const folded = stripDiacritics(trimmedSkill);
  if (FOLDED_SKILL_CACHE.size >= MAX_REGEX_CACHE_SIZE) {
    FOLDED_SKILL_CACHE.clear();
  }
  FOLDED_SKILL_CACHE.set(trimmedSkill, folded);
  return folded;
}

function getNormalizedSkillNeedle(foldedSkill: string): string {
  const cached = NORMALIZED_SKILL_NEEDLE_CACHE.get(foldedSkill);
  if (cached !== undefined) return cached;
  const needle = foldedSkill.toLowerCase().replace(/\s+/g, " ");
  if (NORMALIZED_SKILL_NEEDLE_CACHE.size >= MAX_REGEX_CACHE_SIZE) {
    NORMALIZED_SKILL_NEEDLE_CACHE.clear();
  }
  NORMALIZED_SKILL_NEEDLE_CACHE.set(foldedSkill, needle);
  return needle;
}

function matchGuardedSkill(
  rawText: string,
  contextText: string,
  guard: AmbiguousSkillGuard
): boolean {
  if (guard.explicitRe && guard.explicitRe.test(rawText)) {
    return true;
  }
  if (!guard.tokenRe.test(rawText)) {
    return false;
  }
  if (guard.localProseRejectRe && guard.localProseRejectRe.test(rawText)) {
    // Only reject if there is no explicit technical form AND every occurrence is inside a prose verb phrase
    const strippedProse = rawText.replace(
      new RegExp(guard.localProseRejectRe.source, "gi"),
      " "
    );
    if (!guard.tokenRe.test(strippedProse)) {
      return false;
    }
  }
  if (guard.contextRe && !guard.contextRe.test(contextText)) {
    return false;
  }
  return true;
}

/**
 * Builds (and caches) a Unicode-aware, token-boundary-safe regular expression for
 * a skill or keyword token (handles punctuation skills like C++, C#, .NET, Node.js,
 * Power BI, SQL, R without false substring matches like nx->nginx, lean->clean, sap->asap).
 */
export function buildSkillTokenRegex(skill: string): RegExp {
  const cacheKey = normalizeSkillCacheKey(skill);
  const cached = SKILL_REGEX_CACHE.get(cacheKey);
  if (cached) return cached;

  // Special case: single-letter "R" must be uppercase and not match "R&D"
  if (cacheKey === "r") {
    const rRe = AMBIGUOUS_SKILL_GUARDS.r.tokenRe;
    SKILL_REGEX_CACHE.set(cacheKey, rRe);
    return rRe;
  }

  const escaped = cacheKey
    .split(" ")
    .map((part) => escapeRegex(part))
    .join("\\s+");

  // Leading boundary: disallow alphanumeric, underscore, +, #, or dot before token
  // For leading-dot skills like ".NET", also forbid '@' and '-' before the dot
  const leading = cacheKey.startsWith(".")
    ? "(?<![\\p{L}\\p{N}_@.-])"
    : "(?<![\\p{L}\\p{N}_+#.])";

  // Trailing boundary: disallow alphanumeric, underscore, +, #, or dot-followed-by-alnum
  // (so "SQL." or "C++." at sentence end still matches, while "file.net" / "node.js" won't leak)
  const trailing = "(?![\\p{L}\\p{N}_+#]|\\.[\\p{L}\\p{N}])";

  const regex = new RegExp(`${leading}${escaped}${trailing}`, "iu");
  if (SKILL_REGEX_CACHE.size >= MAX_REGEX_CACHE_SIZE) {
    SKILL_REGEX_CACHE.clear();
  }
  SKILL_REGEX_CACHE.set(cacheKey, regex);
  return regex;
}

export interface SkillTextMatcher {
  has: (skill: string) => boolean;
}

export interface SkillMatcherOptions {
  /** Broader document text used for technical-context verification of ambiguous catalog terms. */
  contextText?: string;
}

/**
 * Pre-folds diacritics once per document and lazily strips emails/URLs at most once
 * for leading-dot skills (e.g. `.NET`), making repeated catalog checks orders of
 * magnitude faster with 100% parity against `hasSkillToken`.
 */
export function createSkillMatcher(
  text: string,
  options?: SkillMatcherOptions
): SkillTextMatcher {
  if (!text) {
    return { has: () => false };
  }

  const raw = text;
  const trimmedRawLower = raw.trim().toLowerCase();
  const contextTarget = options?.contextText || raw;
  const foldedRaw = stripDiacritics(raw);
  const rawHasDiacritics = foldedRaw !== raw;
  const foldedCompactLower = foldedRaw.toLowerCase().replace(/\s+/g, " ");

  let cleanedRaw: string | null = null;
  let foldedCleaned: string | null = null;

  const getCleaned = () => {
    if (cleanedRaw === null) {
      cleanedRaw = stripEmailsAndUrls(raw);
    }
    return cleanedRaw;
  };

  const getFoldedCleaned = () => {
    if (foldedCleaned === null) {
      const cleaned = getCleaned();
      foldedCleaned = rawHasDiacritics ? stripDiacritics(cleaned) : cleaned;
    }
    return foldedCleaned;
  };

  return {
    has(skill: string): boolean {
      const trimmed = skill.trim();
      if (!trimmed) return false;

      const lowerKey = trimmed.toLowerCase();
      if (trimmedRawLower === lowerKey) {
        return true;
      }

      const guard = AMBIGUOUS_SKILL_GUARDS[lowerKey];
      if (guard) {
        if (
          !foldedCompactLower.includes(guard.prefilter) &&
          !(guard.explicitRe && guard.explicitRe.test(raw))
        ) {
          return false;
        }
        return matchGuardedSkill(raw, contextTarget, guard);
      }

      const foldedSkill = getFoldedSkill(trimmed);
      const needle = getNormalizedSkillNeedle(foldedSkill);
      if (!foldedCompactLower.includes(needle)) {
        return false;
      }

      const isLeadingDot = trimmed.startsWith(".");
      const foldedTarget = isLeadingDot ? getFoldedCleaned() : foldedRaw;
      return buildSkillTokenRegex(foldedSkill).test(foldedTarget);
    },
  };
}

/**
 * Checks whether a text contains a skill or keyword token with safe token boundaries
 * and prose false-positive guards for ambiguous catalog terms.
 */
export function hasSkillToken(
  text: string,
  skill: string,
  contextText?: string
): boolean {
  const trimmed = skill.trim();
  if (!text || !trimmed) return false;

  const lowerKey = trimmed.toLowerCase();
  if (text.trim().toLowerCase() === lowerKey) {
    return true;
  }

  const guard = AMBIGUOUS_SKILL_GUARDS[lowerKey];
  if (guard) {
    return matchGuardedSkill(text, contextText || text, guard);
  }

  const cleanedText = trimmed.startsWith(".") ? stripEmailsAndUrls(text) : text;

  const regex = buildSkillTokenRegex(trimmed);
  if (regex.test(cleanedText)) return true;

  // Fallback diacritic-insensitive check (e.g., "analítica" vs "analitica")
  const foldedSkill = getFoldedSkill(trimmed);
  const foldedText = stripDiacritics(cleanedText);
  if (foldedSkill !== trimmed || foldedText !== cleanedText) {
    return buildSkillTokenRegex(foldedSkill).test(foldedText);
  }

  return false;
}

export interface PruneSubsumedSkillsOptions {
  /** Only treat multi-word skills (containing whitespace) as subsuming containers. */
  multiWordContainersOnly?: boolean;
  /** Lowercase skill keys that must never be pruned. */
  protectedLower?: ReadonlySet<string>;
  /** Optional custom predicate checking if candidate still appears in stripped text. */
  stillPresent?: (strippedText: string, candidate: string, sourceText: string) => boolean;
}

/**
 * Prunes shorter matched skills/keywords that only occur inside a longer matched
 * skill phrase in `sourceText` (e.g. drops `"GitHub"` when only `"GitHub Actions"`
 * appears), while preserving shorter skills that also appear standalone elsewhere.
 */
export function pruneSubsumedSkills(
  candidates: readonly string[],
  sourceText: string,
  options: PruneSubsumedSkillsOptions = {}
): string[] {
  if (candidates.length <= 1 || !sourceText) return [...candidates];

  const { multiWordContainersOnly = false, protectedLower, stillPresent } = options;
  const containerPool = multiWordContainersOnly
    ? candidates.filter((kw) => kw.includes(" "))
    : candidates;
  if (containerPool.length === 0) return [...candidates];

  return candidates.filter((candidate) => {
    const lower = candidate.toLowerCase();
    if (protectedLower?.has(lower)) return true;

    const containers = containerPool.filter(
      (longer) =>
        longer.length > candidate.length &&
        hasSkillToken(longer, candidate, sourceText)
    );
    if (containers.length === 0) return true;

    let stripped = sourceText;
    for (const longer of containers) {
      const escaped = escapeRegex(longer).replace(/\s+/g, "\\s+");
      stripped = stripped.replace(new RegExp(escaped, "gi"), " ");
    }

    return stillPresent
      ? stillPresent(stripped, candidate, sourceText)
      : hasSkillToken(stripped, candidate, sourceText);
  });
}
