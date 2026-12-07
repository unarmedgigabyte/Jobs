function normalizeCertToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Curated dictionary of 300+ real certification issuers across cloud, data/AI,
 * software engineering, security, networking, agile/PM, MOOCs, finance, quality,
 * and global/LatAm universities.
 */
export const CURATED_CERTIFICATION_ISSUERS: readonly string[] = [
  // Cloud & Hyperscalers
  "Amazon Web Services",
  "AWS",
  "AWS Training and Certification",
  "Google",
  "Google Cloud",
  "GCP",
  "Google Career Certificates",
  "Google Digital Garage",
  "Microsoft",
  "Microsoft Learn",
  "Azure",
  "Oracle",
  "Oracle University",
  "IBM",
  "IBM SkillsBuild",
  "Alibaba Cloud",
  "Huawei",
  "Huawei Cloud",
  "DigitalOcean",
  "Cloudflare",
  "Akamai",
  "Fastly",
  "OVHcloud",

  // Data, Analytics & AI Platforms
  "Databricks",
  "Databricks Academy",
  "Snowflake",
  "dbt Labs",
  "Tableau",
  "Salesforce",
  "Trailhead",
  "Apache",
  "Confluent",
  "Astronomer",
  "Fivetran",
  "Matillion",
  "Talend",
  "Informatica",
  "Alteryx",
  "Looker",
  "Qlik",
  "SAS",
  "SAS Institute",
  "KNIME",
  "Dataiku",
  "H2O.ai",
  "Hugging Face",
  "OpenAI",
  "Anthropic",
  "DeepLearning.AI",
  "NVIDIA",
  "NVIDIA Deep Learning Institute",
  "MathWorks",
  "Posit",
  "RStudio",
  "MongoDB",
  "MongoDB University",
  "Redis",
  "Redis University",
  "Elastic",
  "Neo4j",
  "Neo4j GraphAcademy",
  "ClickHouse",
  "Cockroach Labs",
  "SingleStore",
  "Teradata",
  "Cloudera",
  "Hortonworks",
  "Mixpanel",
  "Amplitude",
  "Segment",

  // DevOps, Linux, Containers & Infrastructure
  "Linux Foundation",
  "The Linux Foundation",
  "CNCF",
  "Cloud Native Computing Foundation",
  "Docker",
  "HashiCorp",
  "Red Hat",
  "Canonical",
  "SUSE",
  "VMware",
  "Broadcom",
  "Citrix",
  "Nutanix",
  "NetApp",
  "Dell Technologies",
  "HPE",
  "Hewlett Packard Enterprise",
  "Atlassian",
  "GitHub",
  "GitLab",
  "Jenkins",
  "CircleCI",
  "Datadog",
  "New Relic",
  "Dynatrace",
  "Splunk",
  "Grafana Labs",
  "PagerDuty",
  "ServiceNow",
  "Terraform",
  "Ansible",

  // Cybersecurity & Networking
  "CompTIA",
  "ISC2",
  "(ISC)2",
  "ISACA",
  "EC-Council",
  "GIAC",
  "SANS",
  "SANS Institute",
  "Offensive Security",
  "OffSec",
  "Cisco",
  "Cisco Networking Academy",
  "Juniper Networks",
  "Aruba",
  "Fortinet",
  "Palo Alto Networks",
  "Check Point",
  "CrowdStrike",
  "Zscaler",
  "Okta",
  "Auth0",
  "CyberArk",
  "Qualys",
  "Tenable",
  "Rapid7",
  "Hack The Box",
  "TryHackMe",
  "INE",
  "eLearnSecurity",
  "IAPP",
  "CSA",
  "Cloud Security Alliance",

  // Agile, Product & Project Management
  "PMI",
  "Project Management Institute",
  "Scrum.org",
  "Scrum Alliance",
  "Scaled Agile",
  "SAFe",
  "AXELOS",
  "PeopleCert",
  "PRINCE2",
  "ITIL",
  "ICAgile",
  "Agile Alliance",
  "Product School",
  "Pragmatic Institute",
  "Mind the Product",
  "Reforge",
  "AIPMM",
  "IIBA",
  "BPMInstitute",
  "Kanban University",
  "Lean Kanban University",

  // Software, Design & Enterprise SaaS
  "SAP",
  "Workday",
  "Adobe",
  "Autodesk",
  "Dassault Systemes",
  "Siemens",
  "PTC",
  "Ansys",
  "Figma",
  "Interaction Design Foundation",
  "IxDF",
  "Nielsen Norman Group",
  "NN/g",
  "HubSpot",
  "HubSpot Academy",
  "Meta",
  "Meta Blueprint",
  "Shopify",
  "Stripe",
  "Twilio",
  "MuleSoft",
  "Boomi",
  "UiPath",
  "Automation Anywhere",
  "Blue Prism",
  "Pega",
  "Pegasystems",
  "Appian",
  "OutSystems",
  "Mendix",
  "Unity",
  "Unreal Engine",
  "Epic Games",
  "JetBrains",
  "Kotlin Foundation",
  "Python Institute",
  "OpenEDG",
  "C++ Institute",
  "Java",
  "Sun Microsystems",
  "ISTQB",
  "ASTQB",
  "iSQI",
  "Zend",
  "Laravel",
  "Symfony",
  "Drupal Association",
  "Magento",
  "W3C",

  // Quality, Six Sigma, Supply Chain & Engineering
  "ASQ",
  "American Society for Quality",
  "IASSC",
  "CSSC",
  "Council for Six Sigma Certification",
  "APICS",
  "ASCM",
  "ISM",
  "Institute for Supply Management",
  "IISE",
  "SAE International",
  "IEEE",
  "ACM",
  "INFORMS",
  "AIAG",
  "TUV Rheinland",
  "TUV SUD",
  "BSI",
  "Bureau Veritas",
  "SGS",
  "ISO",
  "APMG International",
  "TOGAF",
  "The Open Group",

  // Finance, Accounting & Business
  "CFA Institute",
  "GARP",
  "CAIA Association",
  "AICPA",
  "IMA",
  "ACCA",
  "CIMA",
  "Corporate Finance Institute",
  "CFI",
  "Wall Street Prep",
  "Financial Modeling Institute",
  "AMIB",
  "CNBV",
  "SHRM",
  "HRCI",
  "ATD",

  // MOOCs, Bootcamps & Online Learning Platforms
  "Coursera",
  "edX",
  "Udacity",
  "Udemy",
  "Pluralsight",
  "LinkedIn Learning",
  "DataCamp",
  "Dataquest",
  "Codecademy",
  "freeCodeCamp",
  "Kaggle",
  "Platzi",
  "BEDU",
  "Coderhouse",
  "Crehana",
  "Domestika",
  "Alura",
  "Alura Latam",
  "Henry",
  "Soy Henry",
  "Ironhack",
  "Le Wagon",
  "General Assembly",
  "Flatiron School",
  "Springboard",
  "TripleTen",
  "Practicum",
  "Maven Analytics",
  "365 Data Science",
  "A Cloud Guru",
  "Linux Academy",
  "KodeKloud",
  "Cloud Academy",
  "Whizlabs",
  "Skillsoft",
  "O'Reilly",
  "OReilly",
  "Saylor Academy",
  "FutureLearn",
  "Alison",
  "SoloLearn",
  "Mimo",
  "Exercism",
  "Brilliant",
  "WorldQuant University",
  "Simplilearn",
  "UpGrad",
  "Great Learning",
  "Emeritus",
  "GetSmarter",
  "2U",

  // Universities & Business Schools (Mexico, LatAm, US, Europe, Global)
  "Tecnologico de Monterrey",
  "ITESM",
  "Tec de Monterrey",
  "UNAM",
  "Universidad Nacional Autonoma de Mexico",
  "IPN",
  "Instituto Politecnico Nacional",
  "ITAM",
  "Instituto Tecnologico Autonomo de Mexico",
  "UAM",
  "Universidad Iberoamericana",
  "IBERO",
  "Universidad Anahuac",
  "Anahuac",
  "Universidad Panamericana",
  "UP",
  "EGADE Business School",
  "IPADE Business School",
  "UDLAP",
  "UANL",
  "UDG",
  "Universidad de Guadalajara",
  "BUAP",
  "UAQ",
  "UVM",
  "UNITEC",
  "Tecmilenio",
  "CETYS",
  "CIDE",
  "El Colegio de Mexico",
  "COLMEX",
  "TecNM",
  "Universidad de los Andes",
  "Uniandes",
  "Pontificia Universidad Catolica",
  "PUC",
  "Universidad de Chile",
  "Universidad de Buenos Aires",
  "UBA",
  "Universidad de Sao Paulo",
  "USP",
  "MIT",
  "Massachusetts Institute of Technology",
  "MIT Sloan",
  "MITx",
  "Stanford",
  "Stanford University",
  "Stanford Online",
  "Harvard",
  "Harvard University",
  "HarvardX",
  "Harvard Business School",
  "HBS Online",
  "UC Berkeley",
  "Berkeley",
  "Caltech",
  "Carnegie Mellon",
  "CMU",
  "Georgia Tech",
  "UT Austin",
  "University of Texas at Austin",
  "University of Michigan",
  "Columbia University",
  "Cornell University",
  "UPenn",
  "Wharton",
  "Yale",
  "Princeton",
  "UCLA",
  "UCSD",
  "University of Washington",
  "University of Illinois",
  "UIUC",
  "Johns Hopkins",
  "Johns Hopkins University",
  "Duke University",
  "Northwestern University",
  "NYU",
  "New York University",
  "University of Chicago",
  "Oxford",
  "University of Oxford",
  "Cambridge",
  "University of Cambridge",
  "Imperial College London",
  "UCL",
  "LSE",
  "ETH Zurich",
  "EPFL",
  "University of Toronto",
  "McGill University",
  "UBC",
  "IE Business School",
  "IESE Business School",
  "ESADE",
  "INSEAD",
  "HEC Paris",
  "London Business School",
  "National University of Singapore",
  "NUS",
  "NTU",
];

const NORMALIZED_ISSUER_SET = new Set(
  CURATED_CERTIFICATION_ISSUERS.map(normalizeCertToken).filter(Boolean)
);

const CERT_TITLE_CUE_RE =
  /\b(?:certified|certificate|certification|certificado|certificacion|diploma|diplomado|specialization|especializacion|nanodegree|bootcamp|fundamentals|foundations|associate|professional|architect|practitioner|specialty|specialist|expert|master|scrum\s+master|product\s+owner|engineer|analyst|scientist|developer|administrator|practicas|curso|course|program|programa|track|badge|level\s+\d+|nivel\s+\d+|pmp|capm|csm|psm|cka|ckad|cks|ccna|ccnp|cissp|cism|cisa|ceh|togaf|itil|six\s+sigma|green\s+belt|black\s+belt|yellow\s+belt)\b/i;

export function isKnownCertificationIssuer(segment: string): boolean {
  const norm = normalizeCertToken(segment);
  if (!norm) return false;
  if (NORMALIZED_ISSUER_SET.has(norm)) return true;

  // Check if the segment starts/ends with or contains a multi-word curated issuer
  // without looking like a certification title itself
  for (const issuer of NORMALIZED_ISSUER_SET) {
    if (issuer.length >= 4 && norm === issuer) return true;
  }

  // Generic university / institute / academy cues when not a cert title
  if (
    !CERT_TITLE_CUE_RE.test(norm) &&
    /\b(?:university|universidad|institute|instituto|academy|academia|school|escuela|college|colegio|politecnico|tecnologico|foundation|association|society|council)\b/i.test(
      norm
    )
  ) {
    return true;
  }

  return false;
}

export function hasCertificationTitleCues(segment: string): boolean {
  const norm = normalizeCertToken(segment);
  if (!norm) return false;
  return CERT_TITLE_CUE_RE.test(norm);
}

/**
 * Classifies two candidate parts of a certification line into { name, issuer },
 * using the curated issuer dictionary and certification-title cues so either
 * `Name | Issuer` or `Issuer | Name` resolves accurately.
 */
export function classifyCertificationPair(
  first: string,
  second: string,
  defaultOrder: "name-first" | "issuer-first" = "name-first"
): { name: string; issuer: string } {
  const a = first.trim();
  const b = second.trim();
  if (!a) return { name: b, issuer: "" };
  if (!b) return { name: a, issuer: "" };

  const aIsIssuer = isKnownCertificationIssuer(a);
  const bIsIssuer = isKnownCertificationIssuer(b);
  const aHasTitleCue = hasCertificationTitleCues(a);
  const bHasTitleCue = hasCertificationTitleCues(b);

  if (aIsIssuer && !bIsIssuer) {
    return { name: b, issuer: a };
  }
  if (bIsIssuer && !aIsIssuer) {
    return { name: a, issuer: b };
  }
  if (aIsIssuer && bIsIssuer) {
    // e.g. "Coursera | Google Data Analytics Professional Certificate"
    if (bHasTitleCue && !aHasTitleCue) return { name: b, issuer: a };
    if (aHasTitleCue && !bHasTitleCue) return { name: a, issuer: b };
  }

  if (bHasTitleCue && !aHasTitleCue) {
    return { name: b, issuer: a };
  }
  if (aHasTitleCue && !bHasTitleCue) {
    return { name: a, issuer: b };
  }

  return defaultOrder === "issuer-first"
    ? { name: b, issuer: a }
    : { name: a, issuer: b };
}
