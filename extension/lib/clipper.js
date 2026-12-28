/**
 * FlowFRU Browser Extension — On-Demand Job Posting Extractor (Job Clipper)
 *
 * Adapted from job-sentinel/extension with layered extraction:
 *   1. schema.org/JobPosting JSON-LD (@graph + root array + nested arrays)
 *   2. Site-specific live DOM extractors for logged-in/bot-protected boards
 *      (LinkedIn, Indeed, Glassdoor, OCCMundial, Computrabajo) and direct ATS
 *      pages (Greenhouse, Lever, Workday, Ashby, Workable)
 *   3. OpenGraph / <title> / <meta> fallback
 *
 * IMPORTANT: extractJobPostingFromPage MUST remain 100% self-contained (zero
 * outer module references) so chrome.scripting.executeScript({ func }) can
 * serialize and execute it cleanly inside any active tab.
 */

export function extractJobPostingFromPage(docOverride, urlOverride) {
  const doc = docOverride || (typeof document !== "undefined" ? document : null);
  const pageUrl =
    urlOverride ||
    (doc && doc.location && doc.location.href) ||
    (typeof window !== "undefined" && window.location ? window.location.href : "");

  function cleanText(raw) {
    if (typeof raw !== "string") return "";
    return raw
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/\s*(p|div|li|h1|h2|h3|h4|h5|h6|tr)\s*>/gi, "\n")
      .replace(/<\s*li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function sanitizeDescriptionHtml(raw) {
    if (typeof raw !== "string" || !raw.trim()) return "";
    if (!/<[a-z][\s\S]*>/i.test(raw)) return "";
    let cleaned = raw
      .replace(/<\s*(script|style|noscript|svg|iframe|object|embed)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, "")
      .replace(/<\s*(script|style|noscript|svg|iframe|object|embed)[^>]*\/?>/gi, "")
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    const allowedTags = new Set([
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "p",
      "ul",
      "ol",
      "li",
      "strong",
      "b",
      "em",
      "i",
      "br",
    ]);
    cleaned = cleaned.replace(/<\/?\s*([a-z0-9-]+)(?:\s+[^>]*)?\s*\/?>/gi, (match, tagName) => {
      const tag = String(tagName || "").toLowerCase();
      const isClose = match.startsWith("</");
      if (tag === "br") return isClose ? "" : "<br>";
      if (allowedTags.has(tag)) {
        return isClose ? `</${tag}>` : `<${tag}>`;
      }
      if (tag === "div" || tag === "section" || tag === "article") {
        return isClose ? "</p>" : "<p>";
      }
      return "";
    });
    return cleaned
      .replace(/<p>\s*<\/p>/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function querySelectorDeep(sel) {
    if (!doc) return null;
    try {
      const direct = doc.querySelector(sel);
      if (direct) return direct;
    } catch {
      // Ignore invalid selector in older engines
    }
    try {
      const allNodes = doc.querySelectorAll("*");
      const queue = [];
      for (let i = 0; i < allNodes.length && i < 500; i++) {
        if (allNodes[i] && allNodes[i].shadowRoot) {
          queue.push(allNodes[i].shadowRoot);
        }
      }
      const seen = new Set();
      while (queue.length > 0) {
        const root = queue.shift();
        if (!root || seen.has(root)) continue;
        seen.add(root);
        try {
          if (typeof root.querySelector === "function") {
            const found = root.querySelector(sel);
            if (found) return found;
          }
          if (typeof root.querySelectorAll === "function") {
            const nested = root.querySelectorAll("*");
            for (let j = 0; j < nested.length && queue.length < 100; j++) {
              if (nested[j] && nested[j].shadowRoot) {
                queue.push(nested[j].shadowRoot);
              }
            }
          }
        } catch {
          // Ignore invalid selector in shadow root
        }
      }
    } catch {
      // Ignore
    }
    return null;
  }

  function firstText(selectors) {
    if (!doc) return "";
    for (const sel of selectors) {
      const el = querySelectorDeep(sel);
      if (!el) continue;
      const txt = cleanText(el.innerText || el.textContent || "");
      if (txt) return txt;
    }
    return "";
  }

  function firstRichDescription(selectors) {
    if (!doc) return { text: "", html: "" };
    for (const sel of selectors) {
      const el = querySelectorDeep(sel);
      if (!el) continue;
      const rawHtml = typeof el.innerHTML === "string" ? el.innerHTML : "";
      const html = sanitizeDescriptionHtml(rawHtml);
      const txt = cleanText(el.innerText || el.textContent || rawHtml);
      if (txt) return { text: txt, html };
    }
    return { text: "", html: "" };
  }

  function firstAttr(selectors, attr) {
    if (!doc) return "";
    for (const sel of selectors) {
      const el = querySelectorDeep(sel);
      if (!el || typeof el.getAttribute !== "function") continue;
      const val = (el.getAttribute(attr) || "").trim();
      if (val) return val;
    }
    return "";
  }

  function getMeta(prop) {
    if (!doc) return "";
    const byProp = firstAttr([`meta[property="${prop}"]`], "content");
    if (byProp) return byProp;
    return firstAttr([`meta[name="${prop}"]`], "content");
  }

  function detectSource(rawUrl) {
    let host = "";
    try {
      host = new URL(rawUrl).hostname.toLowerCase();
    } catch {
      host = "";
    }
    if (host.includes("linkedin.com")) return "linkedin";
    if (host.includes("indeed.com")) return "indeed";
    if (host.includes("glassdoor.")) return "glassdoor";
    if (host.includes("occ.com.mx")) return "occmundial";
    if (host.includes("computrabajo.")) return "computrabajo";
    if (host.includes("greenhouse.io")) return "greenhouse";
    if (host.includes("lever.co")) return "lever";
    if (host.includes("myworkdayjobs.com")) return "workday";
    if (host.includes("ashbyhq.com")) return "ashby";
    if (host.includes("workable.com")) return "workable";
    if (host.includes("smartrecruiters.com")) return "smartrecruiters";
    return "web";
  }

  function isGenericBoardName(name) {
    const lower = (name || "").trim().toLowerCase();
    return (
      !lower ||
      lower === "linkedin" ||
      lower === "indeed" ||
      lower === "glassdoor" ||
      lower === "occmundial" ||
      lower === "occ" ||
      lower === "computrabajo" ||
      lower === "greenhouse" ||
      lower === "lever" ||
      lower === "workday" ||
      lower === "ashby" ||
      lower === "workable" ||
      lower === "smartrecruiters" ||
      lower === "careers" ||
      lower === "jobs"
    );
  }

  function isJobPostingType(typeVal) {
    if (!typeVal) return false;
    if (Array.isArray(typeVal)) return typeVal.some(isJobPostingType);
    if (typeof typeVal !== "string") return false;
    return typeVal === "JobPosting" || typeVal.endsWith("/JobPosting");
  }

  function collectJobPostings(node, acc) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) collectJobPostings(item, acc);
      return;
    }
    if (isJobPostingType(node["@type"])) {
      acc.push(node);
    }
    if (node["@graph"]) {
      collectJobPostings(node["@graph"], acc);
    }
  }

  function collectOrganizationName(node) {
    if (!node || typeof node !== "object") return "";
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = collectOrganizationName(item);
        if (found) return found;
      }
      return "";
    }
    const typeVal = node["@type"];
    const isOrg =
      typeVal === "Organization" ||
      (Array.isArray(typeVal) && typeVal.includes("Organization")) ||
      (typeof typeVal === "string" && typeVal.endsWith("/Organization"));
    if (isOrg && typeof node.name === "string" && node.name.trim()) {
      return cleanText(node.name);
    }
    if (node["@graph"]) {
      const fromGraph = collectOrganizationName(node["@graph"]);
      if (fromGraph) return fromGraph;
    }
    return "";
  }

  function formatCompanySlug(slug) {
    if (typeof slug !== "string") return "";
    const cleaned = slug.trim();
    if (!cleaned || isGenericBoardName(cleaned)) return "";
    return cleaned
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }

  function deriveCompanyFromUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return "";
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return "";
    }
    const host = parsed.hostname.toLowerCase();
    const segments = parsed.pathname.split("/").filter(Boolean);

    if (
      host === "boards.greenhouse.io" ||
      host === "job-boards.greenhouse.io" ||
      host === "jobs.lever.co" ||
      host === "jobs.ashbyhq.com" ||
      host === "apply.workable.com" ||
      host === "jobs.smartrecruiters.com"
    ) {
      if (segments[0] && segments[0] !== "embed") {
        return formatCompanySlug(segments[0]);
      }
    }

    const wdMatch = host.match(/^([a-z0-9-]+?)(?:\.wd\d+)?\.myworkdayjobs\.com$/i);
    if (wdMatch && wdMatch[1]) {
      return formatCompanySlug(wdMatch[1]);
    }

    const workableSubMatch = host.match(/^([a-z0-9-]+)\.workable\.com$/i);
    if (workableSubMatch && workableSubMatch[1] && workableSubMatch[1] !== "apply") {
      return formatCompanySlug(workableSubMatch[1]);
    }

    const careerSubMatch = host.match(
      /^(?:careers|jobs|apply|talent|join|hiring)\.([a-z0-9-]+)\.[a-z.]+$/i
    );
    if (careerSubMatch && careerSubMatch[1]) {
      return formatCompanySlug(careerSubMatch[1]);
    }

    return "";
  }

  const source = detectSource(pageUrl);
  let title = "";
  let company = "";
  let orgJsonLdCompany = "";
  let location = "";
  let postedAt = "";
  let url = "";
  let description = "";
  let descriptionHtml = "";
  let remote = false;
  let method = "";

  /* ── Layer 1: schema.org/JobPosting JSON-LD ────────────────────── */
  if (doc) {
    try {
      const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
      const postings = [];
      for (const s of scripts) {
        const raw = s && typeof s.textContent === "string" ? s.textContent.trim() : "";
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          collectJobPostings(parsed, postings);
          if (!orgJsonLdCompany) {
            orgJsonLdCompany = collectOrganizationName(parsed);
          }
        } catch {
          // Ignore malformed JSON-LD blocks
        }
      }

      if (postings.length > 0) {
        const item = postings[0];
        method = "json-ld";
        title = cleanText(item.title || item.name || "");

        const ho = item.hiringOrganization;
        if (typeof ho === "string") {
          company = cleanText(ho);
        } else if (ho && typeof ho === "object") {
          company = cleanText(ho.name || "");
        }

        const locList = Array.isArray(item.jobLocation)
          ? item.jobLocation
          : item.jobLocation
            ? [item.jobLocation]
            : [];
        for (const loc of locList) {
          if (!loc) continue;
          const addr = loc.address || loc;
          if (typeof addr === "string" && addr.trim()) {
            location = cleanText(addr);
            break;
          }
          if (addr && typeof addr === "object") {
            const parts = [
              addr.addressLocality,
              addr.addressRegion,
              typeof addr.addressCountry === "string"
                ? addr.addressCountry
                : addr.addressCountry && addr.addressCountry.name,
            ]
              .map((p) => (typeof p === "string" ? p.trim() : ""))
              .filter(Boolean);
            if (parts.length > 0) {
              location = parts.join(", ");
              break;
            }
          }
        }

        const locType = Array.isArray(item.jobLocationType)
          ? item.jobLocationType.join(" ")
          : String(item.jobLocationType || "");
        if (locType.toUpperCase().includes("TELECOMMUTE")) {
          remote = true;
          if (!location) {
            location = "Remote";
          } else if (!/remote|remoto/i.test(location)) {
            location = `${location} (Remote)`;
          }
        }

        if (typeof item.datePosted === "string") {
          postedAt = item.datePosted.trim();
        }
        if (typeof item.url === "string" && item.url.trim()) {
          url = item.url.trim();
        }
        if (typeof item.description === "string") {
          description = cleanText(item.description);
          descriptionHtml = sanitizeDescriptionHtml(item.description);
        }
      }
    } catch {
      // Fall through to site DOM extractors
    }
  }

  /* ── Layer 2: Site-specific live DOM extractors ────────────────── */
  const SITE_SELECTORS = {
    linkedin: {
      title: [
        ".job-details-jobs-unified-top-card__job-title h1",
        ".job-details-jobs-unified-top-card__job-title",
        ".jobs-unified-top-card__job-title",
        "h1.top-card-layout__title",
        "h1.t-24",
      ],
      company: [
        ".job-details-jobs-unified-top-card__company-name a",
        ".job-details-jobs-unified-top-card__company-name",
        ".jobs-unified-top-card__company-name a",
        ".topcard__org-name-link",
        ".top-card-layout__company-name",
      ],
      location: [
        ".job-details-jobs-unified-top-card__bullet",
        ".jobs-unified-top-card__bullet",
        ".topcard__flavor--bullet",
        ".job-details-jobs-unified-top-card__primary-description-container",
      ],
      postedAt: [
        ".posted-time-ago__text",
        ".jobs-unified-top-card__posted-date",
      ],
      description: [
        "#job-details",
        ".jobs-description__content",
        ".jobs-description-content__text",
        ".show-more-less-html__markup",
      ],
    },
    indeed: {
      title: [
        '[data-testid="jobsearch-JobInfoHeader-title"]',
        "h1.jobsearch-JobInfoHeader-title",
        "h1",
      ],
      company: [
        '[data-testid="inlineHeader-companyName"] a',
        '[data-testid="inlineHeader-companyName"]',
        '[data-company-name="true"]',
        '[data-testid="company-name"]',
      ],
      location: [
        '[data-testid="inlineHeader-companyLocation"]',
        '[data-testid="jobsearch-JobInfoHeader-companyLocation"]',
        '[data-testid="job-location"]',
      ],
      postedAt: ['[data-testid="myJobsStateDate"]'],
      description: [
        "#jobDescriptionText",
        ".jobsearch-jobDescriptionText",
      ],
    },
    glassdoor: {
      title: [
        '[data-test="job-title"]',
        'h1[id^="jd-job-title"]',
        "h1",
      ],
      company: [
        '[data-test="employer-name"]',
        '[class*="EmployerProfile_employerName"]',
      ],
      location: ['[data-test="location"]', '[data-test="emp-location"]'],
      postedAt: ['[data-test="job-age"]'],
      description: [
        '[data-test="jobDescriptionContent"]',
        ".jobDescriptionContent",
        '[class*="JobDetails_jobDescription"]',
      ],
    },
    occmundial: {
      title: [
        '[data-testid="job-title"]',
        'h1[id*="title"]',
        "h1",
      ],
      company: [
        '[data-testid="company-name"]',
        '[class*="companyName"]',
        'a[href*="/empleos/de-"]',
      ],
      location: [
        '[data-testid="job-location"]',
        '[class*="location"]',
      ],
      postedAt: ['[data-testid="job-date"]', "time"],
      description: [
        '[data-testid="job-description"]',
        '[id*="jobbody"]',
        '[class*="description"]',
      ],
    },
    computrabajo: {
      title: ["h1.title_offer", "h1"],
      company: [".info_company a", ".company_name", "a.dIB.fs16"],
      location: [".location", ".box_detail p.fs16"],
      postedAt: ["p.fc_aux", "time"],
      description: ["div.box_detail", ".bWord", '[itemprop="description"]'],
    },
    greenhouse: {
      title: [".app-title", "h1.section-header", "h1"],
      company: [".company-name", ".company--name"],
      location: [".location", ".job__location"],
      postedAt: ["time"],
      description: ["#content", ".job__description", ".content"],
    },
    lever: {
      title: [".posting-headline h2", "h1"],
      company: [".posting-headline .company", ".company-name"],
      location: [
        ".posting-categories .location",
        ".posting-categories .workplaceTypes",
      ],
      postedAt: ["time"],
      description: ['[data-qa="job-description"]', ".section-wrapper"],
    },
    workday: {
      title: [
        '[data-automation-id="jobPostingHeader"]',
        'h2[data-automation-id="jobPostingHeader"]',
        "h1",
      ],
      company: ['[data-automation-id="companyName"]'],
      location: [
        '[data-automation-id="locations"] dd',
        '[data-automation-id="locations"]',
      ],
      postedAt: [
        '[data-automation-id="postedOn"] dd',
        '[data-automation-id="postedOn"]',
      ],
      description: ['[data-automation-id="jobPostingDescription"]'],
    },
    ashby: {
      title: ["h1.ashby-job-posting-heading", "h1"],
      company: [".ashby-job-posting-company-name"],
      location: [".ashby-job-posting-brief-list", '[class*="job-posting-brief"]'],
      postedAt: ["time"],
      description: [
        ".ashby-job-posting-description",
        '[class*="job-posting-description"]',
      ],
    },
    workable: {
      title: ['[data-ui="job-title"]', "h1"],
      company: ['[data-ui="company-name"]'],
      location: ['[data-ui="job-location"]'],
      postedAt: ['[data-ui="job-posted"]', "time"],
      description: ['[data-ui="job-description"]', '[data-ui="job-requirements"]'],
    },
  };

  const GENERIC_SELECTORS = {
    title: ["h1", '[class*="job-title"]', '[data-testid*="title"]'],
    company: [
      "[data-company]",
      ".company-name",
      ".employer-name",
      ".company--name",
      '[class*="company"][class*="name"]',
    ],
    location: [
      '[data-testid="job-location"]',
      ".job-location",
      ".location",
      '[class*="location"]',
    ],
    postedAt: ["time"],
    description: [
      '[itemprop="description"]',
      ".job-description",
      "#job-description",
      "article",
      "main",
    ],
  };

  const siteSpec = SITE_SELECTORS[source] || null;
  let usedSiteDom = false;

  if (doc && siteSpec) {
    const sTitle = firstText(siteSpec.title);
    const sCompany = firstText(siteSpec.company);
    const sLocation = firstText(siteSpec.location);
    const sPosted = firstText(siteSpec.postedAt);
    const sDesc = firstRichDescription(siteSpec.description);

    if (!title && sTitle) {
      title = sTitle;
      usedSiteDom = true;
    }
    if (!company && sCompany) {
      company = sCompany.replace(/^at\s+/i, "").trim();
      usedSiteDom = true;
    }
    if (!location && sLocation) {
      location = sLocation;
      usedSiteDom = true;
    }
    if (!postedAt && sPosted) {
      postedAt = sPosted;
      usedSiteDom = true;
    }
    if (
      sDesc.text &&
      (!description ||
        (description.length < 300 && sDesc.text.length > description.length + 100))
    ) {
      description = sDesc.text;
      if (sDesc.html) descriptionHtml = sDesc.html;
      usedSiteDom = true;
    }
    if (!company && source === "lever") {
      const logoAlt = firstAttr([".main-header-logo img"], "alt");
      if (logoAlt) {
        company = logoAlt.replace(/\s+logo$/i, "").trim();
        usedSiteDom = true;
      }
    }
    if (!method && usedSiteDom) {
      method = "site-dom";
    }
  }

  /* ── Layer 2.5: Generic live DOM / Shadow DOM BEFORE og:description ── */
  if (doc) {
    let usedGenericDom = false;
    if (!title) {
      const gTitle = firstText(GENERIC_SELECTORS.title);
      if (gTitle) {
        title = gTitle;
        usedGenericDom = true;
      }
    }
    if (!company) {
      const gCompany = firstText(GENERIC_SELECTORS.company);
      if (gCompany) {
        company = gCompany;
        usedGenericDom = true;
      }
    }
    if (!location) {
      const gLocation = firstText(GENERIC_SELECTORS.location);
      if (gLocation) {
        location = gLocation;
        usedGenericDom = true;
      }
    }
    if (!postedAt) {
      const gPosted = firstText(GENERIC_SELECTORS.postedAt);
      if (gPosted) {
        postedAt = gPosted;
        usedGenericDom = true;
      }
    }
    if (!description) {
      const gDesc = firstRichDescription(GENERIC_SELECTORS.description);
      if (gDesc.text) {
        description = gDesc.text;
        if (gDesc.html) descriptionHtml = gDesc.html;
        usedGenericDom = true;
      }
    }
    if (!method && usedGenericDom) {
      method = "site-dom";
    }
  }

  /* ── Layer 3: OpenGraph / <title> / <meta> / Logo / URL fallback ─ */
  const ogTitle = getMeta("og:title") || getMeta("twitter:title");
  const ogSiteName = getMeta("og:site_name") || getMeta("application-name");
  const ogUrl = getMeta("og:url");
  const canonicalUrl = firstAttr(['link[rel="canonical"]'], "href");
  const ogDescription = getMeta("og:description") || getMeta("description");
  const rawDocTitle = doc && typeof doc.title === "string" ? doc.title.trim() : "";

  const rawTitleCandidate = ogTitle || rawDocTitle;
  if (rawTitleCandidate && (!title || !company)) {
    // Strip trailing board/careers suffixes like "| LinkedIn", "| Stripe Careers", "- Indeed"
    const stripped = rawTitleCandidate
      .replace(
        /\s*[|\-–—]\s*(?:[^|\-–—]*\b(?:LinkedIn|Indeed|Glassdoor|OCCMundial|Computrabajo|Careers|Jobs)\b[^|\-–—]*)$/i,
        ""
      )
      .trim();

    const atMatch = stripped.match(/^(.+?)\s+(?:at|@|en)\s+(.+)$/i);
    if (atMatch) {
      if (!title) title = atMatch[1].replace(/^Job Application for\s+/i, "").trim();
      if (!company && !isGenericBoardName(atMatch[2])) {
        company = atMatch[2].trim();
      }
    } else {
      const dashParts = stripped.split(/\s+[|\-–—]\s+/);
      if (dashParts.length >= 2) {
        if (!title) title = dashParts[0].trim();
        const candidateCompany = dashParts[dashParts.length - 1].trim();
        if (!company && candidateCompany && !isGenericBoardName(candidateCompany)) {
          company = candidateCompany;
        }
      } else if (!title) {
        title = stripped;
      }
    }
    if (!method) method = "opengraph";
  }

  if (!company && orgJsonLdCompany && !isGenericBoardName(orgJsonLdCompany)) {
    company = orgJsonLdCompany;
    if (!method) method = "json-ld";
  }

  if (!company && ogSiteName && !isGenericBoardName(ogSiteName)) {
    company = ogSiteName.trim();
    if (!method) method = "opengraph";
  }

  if (!company && doc) {
    const logoAlt = firstAttr(
      [
        'header img[alt]',
        'a[href="/"] img[alt]',
        'img[class*="logo"][alt]',
        'img[alt*="logo" i]',
      ],
      "alt"
    );
    if (logoAlt) {
      const cleanedLogo = logoAlt
        .replace(/\s+(?:company\s+)?logo$/i, "")
        .replace(/\s+careers?$/i, "")
        .trim();
      if (cleanedLogo && !isGenericBoardName(cleanedLogo)) {
        company = cleanedLogo;
        if (!method) method = "site-dom";
      }
    }
  }

  if (!company) {
    const derived = deriveCompanyFromUrl(canonicalUrl || ogUrl || pageUrl);
    if (derived) {
      company = derived;
    }
  }

  if (!description && ogDescription) {
    description = cleanText(ogDescription);
    if (!method) method = "opengraph";
  }

  if (!url) {
    url = canonicalUrl || ogUrl || pageUrl;
  }

  if (!remote && /\b(remote|remoto|telecommute|work from home)\b/i.test(`${location} ${title}`)) {
    remote = true;
  }

  // Trim excessively long extracted descriptions to match server limit (100k)
  if (description.length > 50_000) {
    description = description.slice(0, 50_000).trim();
  }
  if (descriptionHtml.length > 80_000) {
    descriptionHtml = descriptionHtml.slice(0, 80_000).trim();
  }

  function normalizeCompanyBrand(rawName, rawUrl) {
    const original = String(rawName || "").replace(/\s+/g, " ").trim();
    const urlSlug = deriveCompanyFromUrl(rawUrl || "");
    if (!original) return urlSlug;

    const legalSuffixRe =
      /(?:(?:,\s*corp\.?|\s+corp\.|\s+corporation)|[\s,–—-]+(?:\([^)]*\)\s*)?(?:s\.?\s*de\s*r\.?\s*l\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*r\.?\s*l\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*a\.?\s*p\.?\s*i\.?\s*b?\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*a\.?\s*b\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*a\.?\s*s\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*a\.?(?:\s*de\s*c\.?\s*v\.?)?|de\s+c\.?\s*v\.?|instituci[oó]n\s+de\s+banca\s+m[uú]ltiple|ltda\.?|s\.?\s*p\.?\s*a\.?|s\.?\s*l\.?\s*u?\.?|incorporated|inc\.?|l\.?\s*l\.?\s*c\.?|limited|ltd\.?|p\.?\s*l\.?\s*c\.?|gmbh|b\.?\s*v\.?|n\.?\s*v\.?|s\.?\s*a\.?\s*r\.?\s*l\.?))+[\s.,–—-]*$/i;
    const regionTailRe =
      /(?:[\s,–—-]+(?:de\s+)?(?:m[eé]xico|mexico|mx|latam|latin\s+america|americas|usa|united\s+states|us|global|international))+[\s.,–—-]*$/i;
    const subsidiaryTailRe =
      /(?:[\s,–—-]+(?:clinical\s+development|clinical\s+research|business\s+services|shared\s+services|financial\s+services|technologies|technology|solutions|operations|development|services|rds|holdings?|group|grupo|industries|commercial))+[\s.,–—-]*$/i;

    let current = original;
    let hadNoise = false;
    for (let i = 0; i < 3; i += 1) {
      const stripped = current.replace(legalSuffixRe, "").trim();
      if (!stripped || stripped === current) break;
      current = stripped;
      hadNoise = true;
    }

    const noNumericCode = current.replace(/^[A-Z]{1,5}[-_]?\d{1,4}[\s\-_]+(?=[A-ZÁÉÍÓÚÑ])/, "").trim();
    if (noNumericCode && noNumericCode !== current) {
      current = noNumericCode;
      hadNoise = true;
    } else {
      const noRegionCode = current
        .replace(
          /^([A-Z]{2,5}(?:MEX|MX|USA|US|BRA|BR|COL|CO|ARG|AR|LATAM|EMEA|APAC|NAM|EU|UK|CORP)|(?:MX|US|BR|CO|AR|LATAM|EMEA|APAC)[A-Z]{2,4})[\s\-_]+(?=[A-ZÁÉÍÓÚÑ][a-zA-ZáéíóúñÁÉÍÓÚÑ]{2,})/,
          ""
        )
        .trim();
      if (noRegionCode && noRegionCode !== current) {
        current = noRegionCode;
        hadNoise = true;
      }
    }

    if (urlSlug) {
      const slugKey = urlSlug.toLowerCase().replace(/[^a-z0-9]/g, "");
      const words = current.split(/\s+/).filter(Boolean);
      const matchedWord = words.find(
        (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "") === slugKey
      );
      if (matchedWord && (hadNoise || words.length >= 3)) {
        return matchedWord;
      }
    }

    if (hadNoise) {
      for (let i = 0; i < 3; i += 1) {
        const afterRegion = current.replace(regionTailRe, "").trim();
        if (afterRegion && afterRegion.length >= 2) current = afterRegion;
        const afterSub = current.replace(subsidiaryTailRe, "").trim();
        if (afterSub && afterSub.length >= 2 && afterSub !== current) {
          current = afterSub;
        } else {
          break;
        }
      }
    }

    return current.replace(/^[\s,–—-]+|[\s,–—-]+$/g, "").trim() || original;
  }

  company = normalizeCompanyBrand(company, url || canonicalUrl || ogUrl || pageUrl);

  return {
    title,
    company,
    location,
    postedAt,
    url: url || pageUrl,
    description,
    descriptionHtml,
    source,
    method: method || "heuristic",
    remote,
  };
}

export function buildClipJobPayload(extracted = {}, overrides = {}) {
  const merged = {
    title: String(overrides.title ?? extracted.title ?? "").trim(),
    company: String(overrides.company ?? extracted.company ?? "").trim(),
    location: String(overrides.location ?? extracted.location ?? "").trim(),
    postedAt: String(overrides.postedAt ?? extracted.postedAt ?? "").trim(),
    url: String(overrides.url ?? extracted.url ?? "").trim(),
    description: String(overrides.description ?? extracted.description ?? "").trim(),
    ...(String(overrides.descriptionHtml ?? extracted.descriptionHtml ?? "").trim()
      ? {
          descriptionHtml: String(
            overrides.descriptionHtml ?? extracted.descriptionHtml ?? ""
          ).trim(),
        }
      : {}),
    source: String(overrides.source ?? extracted.source ?? "extension").trim() || "extension",
  };

  if (!merged.title) {
    return { ok: false, error: "Job title is required before saving to FlowFRU." };
  }
  if (!merged.company) {
    return { ok: false, error: "Company name is required before saving to FlowFRU." };
  }
  if (!merged.url || !/^https?:\/\//i.test(merged.url)) {
    return { ok: false, error: "A valid http(s) Job Posting URL is required." };
  }
  if (!merged.description) {
    return {
      ok: false,
      error: "Job description snippet is required before saving to FlowFRU.",
    };
  }

  return { ok: true, payload: merged };
}

export function mergeExtractedJobFrames(frameResults = [], fallbackUrl = "") {
  const valid = (Array.isArray(frameResults) ? frameResults : [])
    .map((entry) => ({
      frameId: typeof entry?.frameId === "number" ? entry.frameId : 0,
      result: entry?.result || null,
    }))
    .filter((entry) => entry.result && typeof entry.result === "object");

  if (valid.length === 0) return null;

  const topFrame = valid.find((e) => e.frameId === 0)?.result || valid[0].result;

  const scoreResult = (res) => {
    let score = 0;
    if (res.title) score += 20;
    if (res.company) score += 20;
    if (res.description) score += Math.min(40, Math.floor(res.description.length / 50));
    if (res.location) score += 5;
    if (res.source && res.source !== "web") score += 10;
    return score;
  };

  const sorted = [...valid].sort((a, b) => scoreResult(b.result) - scoreResult(a.result));
  const best = sorted[0].result;

  const merged = {
    title: topFrame.title || best.title || "",
    company: best.company || topFrame.company || "",
    location: best.location || topFrame.location || "",
    postedAt: best.postedAt || topFrame.postedAt || "",
    url: topFrame.url || fallbackUrl || best.url || "",
    description: best.description || topFrame.description || "",
    descriptionHtml: best.descriptionHtml || topFrame.descriptionHtml || "",
    source: best.source && best.source !== "web" ? best.source : topFrame.source || "web",
    method: best.method || topFrame.method || "heuristic",
    remote: Boolean(best.remote || topFrame.remote),
  };

  for (const item of sorted) {
    if (!merged.title && item.result.title) merged.title = item.result.title;
    if (!merged.company && item.result.company) merged.company = item.result.company;
    if (!merged.location && item.result.location) merged.location = item.result.location;
    if (!merged.description && item.result.description) {
      merged.description = item.result.description;
      if (item.result.descriptionHtml) merged.descriptionHtml = item.result.descriptionHtml;
    }
  }

  return merged;
}
