import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { jsPDF } from "jspdf";
import {
  extractTextFromFile,
  parseCvTextWithHeuristics,
} from "../src/lib/cv-parser";

const FIXTURES_DIR = join(process.cwd(), "tests", "fixtures");

test("parseCvTextWithHeuristics extracts applicant details, contact, and skills", () => {
  const sampleResume = `
Carlos Hernandez
carlos.hernandez@example.com | +52 55 1234 5678 | Mexico City, Mexico

Summary
Experienced Aerospace Engineer with 6+ years in CAD modeling, CATIA, and structural analysis.

Skills
SolidWorks, CATIA, Python, Project Management, Agile

Work Experience
Senior Design Engineer at Safran
- Led CAD modeling for turbine components
- Reduced structural defects by 15%

Education
B.S. Aerospace Engineering, UNAM
  `;

  const result = parseCvTextWithHeuristics(sampleResume);

  assert.equal(result.fullName, "Carlos Hernandez");
  assert.equal(result.email, "carlos.hernandez@example.com");
  assert.equal(result.phone, "+52 55 1234 5678");
  assert.equal(result.city, "Mexico City");
  assert.equal(result.country, "Mexico");
  assert.ok(result.skills.includes("CATIA"));
  assert.ok(result.skills.includes("Python"));
  assert.ok(result.workHistory.length > 0);
  assert.ok(result.education.length > 0);
});

test("parseCvTextWithHeuristics preserves Spanish diacritics and extracts punctuation skills", () => {
  const spanishResume = `
María José Núñez
maria.nunez@example.com | +52 442 555 0198 | Querétaro, Mexico

Summary
Senior Data Engineer focused on BI pipelines and backend tooling.

Skills
C++, C#, .NET, Node.js, Power BI, SQL, Python

Work Experience
Analytics Engineer at DataMX (2021 - 2025)

Education
B.S. Computer Science, Tecnológico de Monterrey
  `;

  const result = parseCvTextWithHeuristics(spanishResume);

  assert.equal(result.fullName, "María José Núñez");
  assert.equal(result.city, "Querétaro");
  assert.equal(result.region, "Querétaro");
  assert.equal(result.country, "Mexico");
  for (const expectedSkill of ["C++", "C#", ".NET", "Node.js", "Power BI", "SQL", "Python"]) {
    assert.ok(
      result.skills.includes(expectedSkill),
      `Expected skill "${expectedSkill}" in [${result.skills.join(", ")}]`
    );
  }
});

test("parseCvTextWithHeuristics does not falsely extract .NET from .net email addresses", () => {
  const resumeWithDotNetEmail = `
Ana Sofía Pérez
ana.perez@company.net | Monterrey, Nuevo León

Skills
SQL, Power BI, Python
  `;

  const result = parseCvTextWithHeuristics(resumeWithDotNetEmail);

  assert.equal(result.fullName, "Ana Sofía Pérez");
  assert.equal(result.city, "Monterrey");
  assert.ok(result.skills.includes("SQL"));
  assert.ok(result.skills.includes("Power BI"));
  assert.ok(!result.skills.includes(".NET"), "Should not match .NET inside company.net email");
});

test("extractTextFromFile extracts readable text from real PDF fixture", async () => {
  const pdfBuffer = readFileSync(join(FIXTURES_DIR, "sample-resume.pdf"));
  const text = await extractTextFromFile(pdfBuffer, "sample-resume.pdf");

  assert.ok(text.includes("María José Núñez"), `PDF text missing Spanish name: ${text}`);
  assert.ok(text.includes("Querétaro"), `PDF text missing Querétaro: ${text}`);
  assert.ok(text.includes("C++"), `PDF text missing C++: ${text}`);
  assert.ok(text.includes("Power BI"), `PDF text missing Power BI: ${text}`);

  const parsed = parseCvTextWithHeuristics(text);
  assert.equal(parsed.fullName, "María José Núñez");
  assert.equal(parsed.city, "Querétaro");
  assert.ok(parsed.skills.includes("C++"));
  assert.ok(parsed.skills.includes("C#"));
  assert.ok(parsed.skills.includes(".NET"));
  assert.ok(parsed.skills.includes("Node.js"));
  assert.ok(parsed.skills.includes("Power BI"));
  assert.ok(parsed.skills.includes("SQL"));
});

test("extractTextFromFile extracts readable text from real DOCX fixture", async () => {
  const docxBuffer = readFileSync(join(FIXTURES_DIR, "sample-resume.docx"));
  const text = await extractTextFromFile(docxBuffer, "sample-resume.docx");

  assert.ok(text.includes("María José Núñez"), `DOCX text missing Spanish name: ${text}`);
  assert.ok(text.includes("Querétaro"), `DOCX text missing Querétaro: ${text}`);
  assert.ok(!text.includes("PK\u0003\u0004"), "DOCX extraction must not return raw ZIP bytes");

  const parsed = parseCvTextWithHeuristics(text);
  assert.equal(parsed.fullName, "María José Núñez");
  assert.equal(parsed.city, "Querétaro");
  assert.ok(parsed.skills.includes("C++"));
  assert.ok(parsed.skills.includes("C#"));
  assert.ok(parsed.skills.includes(".NET"));
  assert.ok(parsed.skills.includes("Node.js"));
  assert.ok(parsed.skills.includes("Power BI"));
  assert.ok(parsed.skills.includes("SQL"));
});

test("extractTextFromFile rejects corrupted PDF/DOCX binaries and unsupported formats", async () => {
  const garbage = Buffer.from("not-a-valid-document-binary", "utf-8");

  await assert.rejects(() => extractTextFromFile(garbage, "broken.pdf"));
  await assert.rejects(() => extractTextFromFile(garbage, "broken.docx"));
  await assert.rejects(() => extractTextFromFile(garbage, "photo.png"));
});

test("parseCvTextWithHeuristics segments English multi-job experience, multi-education, and projects", () => {
  const multiJobResume = `
Valeria Cruz Mendoza
valeria.cruz@example.com | +52 55 8765 4321 | Mexico City, Mexico | https://linkedin.com/in/valeriacruz

Professional Summary
Staff Analytics Engineer specializing in Snowflake, dbt, Python, and executive BI systems across LatAm fintechs.

Technical Skills
SQL, Python, dbt, Snowflake, Power BI, Airflow, TypeScript, C++, C#, .NET

Work Experience
Senior Analytics Engineer | Nubank
Mexico City, Mexico | Jan 2022 – Present
- Built incremental dbt Core models powering credit-risk reporting for 12M accounts.
- Cut warehouse query spend by 38% via Snowflake clustering and partition pruning.

Data Engineer — Mercado Libre | Mar 2020 - Dec 2021
- Designed Airflow + PySpark ETL pipelines processing 1.5B daily marketplace events.
- Mentored 4 junior analysts on dimensional modeling and automated SQL testing.

Junior Business Intelligence Analyst at BBVA México (2018 - 2020)
- Automated weekly Power BI executive dashboards for retail banking leadership.

Education
M.S. in Data Science | Tecnológico de Monterrey | 2020 - 2022 | GPA: 3.95
B.S. in Applied Mathematics — UNAM (2014 - 2018)

Projects
MX FinTech Benchmark | Lead Maintainer | 2023 - 2024 | https://github.com/valeriacruz/mx-fintech
- Open-source dbt package benchmarking Mexican banking KPIs.
  `;

  const parsed = parseCvTextWithHeuristics(multiJobResume);

  assert.equal(parsed.fullName, "Valeria Cruz Mendoza");
  assert.equal(parsed.linkedin, "https://linkedin.com/in/valeriacruz");
  assert.equal(parsed.experienceEntries.length, 3);

  assert.equal(parsed.experienceEntries[0].title, "Senior Analytics Engineer");
  assert.equal(parsed.experienceEntries[0].company, "Nubank");
  assert.equal(parsed.experienceEntries[0].location, "Mexico City, Mexico");
  assert.equal(parsed.experienceEntries[0].startDate, "Jan 2022");
  assert.equal(parsed.experienceEntries[0].endDate, "Present");
  assert.equal(parsed.experienceEntries[0].current, true);
  assert.equal(parsed.experienceEntries[0].bullets.length, 2);

  assert.equal(parsed.experienceEntries[1].title, "Data Engineer");
  assert.equal(parsed.experienceEntries[1].company, "Mercado Libre");
  assert.equal(parsed.experienceEntries[1].startDate, "Mar 2020");
  assert.equal(parsed.experienceEntries[1].endDate, "Dec 2021");
  assert.equal(parsed.experienceEntries[1].current, false);
  assert.equal(parsed.experienceEntries[1].bullets.length, 2);

  assert.equal(parsed.experienceEntries[2].title, "Junior Business Intelligence Analyst");
  assert.equal(parsed.experienceEntries[2].company, "BBVA México");
  assert.equal(parsed.experienceEntries[2].startDate, "2018");
  assert.equal(parsed.experienceEntries[2].endDate, "2020");
  assert.equal(parsed.experienceEntries[2].current, false);
  assert.equal(parsed.experienceEntries[2].bullets.length, 1);

  assert.equal(parsed.educationEntries.length, 2);
  assert.equal(parsed.educationEntries[0].school, "Tecnológico de Monterrey");
  assert.equal(parsed.educationEntries[0].degree, "M.S.");
  assert.equal(parsed.educationEntries[0].field, "Data Science");
  assert.equal(parsed.educationEntries[0].startDate, "2020");
  assert.equal(parsed.educationEntries[0].endDate, "2022");
  assert.equal(parsed.educationEntries[0].gpa, "3.95");

  assert.equal(parsed.educationEntries[1].school, "UNAM");
  assert.equal(parsed.educationEntries[1].degree, "B.S.");
  assert.equal(parsed.educationEntries[1].field, "Applied Mathematics");
  assert.equal(parsed.educationEntries[1].startDate, "2014");
  assert.equal(parsed.educationEntries[1].endDate, "2018");

  assert.equal(parsed.projectEntries.length, 1);
  assert.equal(parsed.projectEntries[0].name, "MX FinTech Benchmark");
  assert.equal(parsed.projectEntries[0].role, "Lead Maintainer");
  assert.equal(parsed.projectEntries[0].url, "https://github.com/valeriacruz/mx-fintech");
  assert.equal(parsed.projectEntries[0].bullets.length, 1);

  // structuredContent mirrors parsed entries
  assert.deepEqual(parsed.structuredContent.experience, parsed.experienceEntries);
  assert.deepEqual(parsed.structuredContent.education, parsed.educationEntries);
  assert.deepEqual(parsed.structuredContent.projects, parsed.projectEntries);
});

test("parseCvTextWithHeuristics segments Spanish sections, dates, diacritics, and punctuation skills", () => {
  const spanishResume = `
Andrés Felipe García López
andres.garcia@ejemplo.net | +52 81 5555 0102 | Monterrey, Nuevo León

Perfil Profesional
Ingeniero de Datos Senior con experiencia en arquitectura cloud, SQL, Python y C++.

Habilidades Técnicas
SQL, Python, Power BI, C++, C#, .NET, Databricks, Spark

Experiencia Laboral
Ingeniero de Datos Senior | Banorte
Monterrey, México | Ene 2021 – Actualidad
- Lideré la migración de 60 flujos ETL hacia Databricks y Spark.
- Reduje tiempos de procesamiento nocturno en 52%.

Analista de Datos en Konfío | Ago 2018 – Dic 2020
- Desarrollé tableros ejecutivos en Power BI para riesgo crediticio.

Formación Académica
Maestría en Ciencia de Datos — Tecnológico de Monterrey (2019 - 2021)
Ingeniería en Sistemas Computacionales | UANL | 2013 - 2018

Proyectos Destacados
Monitor de Liquidez MX (2022 - 2023)
- Pipeline en Python y PostgreSQL para métricas bancarias.
  `;

  const parsed = parseCvTextWithHeuristics(spanishResume);

  assert.equal(parsed.fullName, "Andrés Felipe García López");
  assert.equal(parsed.city, "Monterrey");
  assert.ok(parsed.skills.includes("C++"));
  assert.ok(parsed.skills.includes("C#"));
  assert.ok(parsed.skills.includes(".NET"));
  assert.ok(parsed.skills.includes("Databricks"));

  assert.equal(parsed.experienceEntries.length, 2);
  assert.equal(parsed.experienceEntries[0].title, "Ingeniero de Datos Senior");
  assert.equal(parsed.experienceEntries[0].company, "Banorte");
  assert.equal(parsed.experienceEntries[0].startDate, "Ene 2021");
  assert.equal(parsed.experienceEntries[0].endDate, "Actualidad");
  assert.equal(parsed.experienceEntries[0].current, true);
  assert.equal(parsed.experienceEntries[0].bullets.length, 2);

  assert.equal(parsed.experienceEntries[1].title, "Analista de Datos");
  assert.equal(parsed.experienceEntries[1].company, "Konfío");
  assert.equal(parsed.experienceEntries[1].startDate, "Ago 2018");
  assert.equal(parsed.experienceEntries[1].endDate, "Dic 2020");
  assert.equal(parsed.experienceEntries[1].current, false);
  assert.equal(parsed.experienceEntries[1].bullets.length, 1);

  assert.equal(parsed.educationEntries.length, 2);
  assert.equal(parsed.educationEntries[0].school, "Tecnológico de Monterrey");
  assert.equal(parsed.educationEntries[0].degree, "Maestría");
  assert.equal(parsed.educationEntries[0].field, "Ciencia de Datos");
  assert.equal(parsed.educationEntries[1].school, "UANL");
  assert.equal(parsed.educationEntries[1].degree, "Ingeniería");
  assert.equal(parsed.educationEntries[1].field, "Sistemas Computacionales");

  assert.equal(parsed.projectEntries.length, 1);
  assert.equal(parsed.projectEntries[0].name, "Monitor de Liquidez MX");
});

test("extractTextFromFile + parseCvTextWithHeuristics parses multi-job PDF cleanly without page markers", async () => {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const lines = [
    "Lucía Fernández Ramírez",
    "lucia.fernandez@example.com | +52 55 2222 3333 | Mexico City, Mexico",
    "Summary",
    "Analytics Engineer building SQL and Python pipelines.",
    "Skills",
    "SQL, Python, dbt, Power BI, C++, .NET",
    "Work Experience",
    "Senior Data Engineer | Clip",
    "Mexico City, Mexico | Feb 2022 - Present",
    "- Built real-time merchant settlement pipelines in Python and Snowflake.",
    "Data Analyst | Kavak",
    "CDMX | Jan 2020 - Jan 2022",
    "- Created Power BI inventory dashboards for Mexico operations.",
    "Education",
    "B.S. in Computer Science | UNAM | 2015 - 2019",
  ];
  let y = 50;
  for (const line of lines) {
    doc.text(line, 40, y);
    y += 18;
  }

  const pdfBuf = Buffer.from(doc.output("arraybuffer"));
  const text = await extractTextFromFile(pdfBuf, "multi-job.pdf");
  const parsed = parseCvTextWithHeuristics(text);

  assert.equal(parsed.fullName, "Lucía Fernández Ramírez");
  assert.equal(parsed.experienceEntries.length, 2);
  assert.equal(parsed.experienceEntries[0].company, "Clip");
  assert.equal(parsed.experienceEntries[0].current, true);
  assert.equal(parsed.experienceEntries[1].company, "Kavak");
  assert.equal(parsed.experienceEntries[1].current, false);
  assert.equal(parsed.educationEntries.length, 1);
  assert.equal(parsed.educationEntries[0].school, "UNAM");
  // Ensure pdf-parse page footer marker "-- 1 of 1 --" did not leak into education
  assert.ok(
    !parsed.educationEntries.some((e) => e.school.includes("1 of 1") || e.degree.includes("1 of 1")),
    `Page footer marker leaked into education: ${JSON.stringify(parsed.educationEntries)}`
  );
});

test("parseCvTextWithHeuristics merges wrapped multi-line bullets, recognizes Unicode PDF glyphs, and prevents phantom entries", () => {
  const wrappedPdfText = `
Diego Armando Reyes
diego.reyes@example.com | +52 55 4444 7777 | Mexico City, Mexico

Work Experience
Senior Data Engineer | Nubank
Mexico City, Mexico | Jan 2022 - Present
\uF0B7 Built incremental dbt Core pipelines processing 12M accounts
at scale across Mexico and Brazil using Airflow and
Snowflake - cutting warehouse compute spend by 38%.
● Partnered with Risk | Finance teams en Ciudad de México
to automate monthly regulatory reporting with zero SLA misses.
▸Led migration of legacy SQL scripts into Python microservices
delivering 4x throughput during peak billing windows.

Analytics Engineer | Konfío
CDMX | Mar 2019 - Dec 2021
▪ Designed dimensional data models for credit underwriting
serving 80 analysts at headquarters and remote hubs.
➤ Automated executive Power BI dashboards across Latin America
reducing manual reconciliation effort by 14 hours per week.

Projects
MX Real-Time Payments Monitor | Lead Developer | 2023 - 2024
◆ Built streaming anomaly detection in Python and Kafka to flag
unusual SPEI transfer bursts - achieving 99.2% precision at
sub-second latency across Finance | Ops dashboards.
○ Published reusable validation rules for Mexican banking schemas.
  `;

  const parsed = parseCvTextWithHeuristics(wrappedPdfText);

  // Exactly 2 real Experience entries (zero phantom entries from "at", "en", "-", "|")
  assert.equal(parsed.experienceEntries.length, 2, `Got unexpected experience entries: ${JSON.stringify(parsed.experienceEntries)}`);

  assert.equal(parsed.experienceEntries[0].title, "Senior Data Engineer");
  assert.equal(parsed.experienceEntries[0].company, "Nubank");
  assert.equal(parsed.experienceEntries[0].bullets.length, 3, `Expected 3 merged bullets, got: ${JSON.stringify(parsed.experienceEntries[0].bullets)}`);
  assert.equal(
    parsed.experienceEntries[0].bullets[0],
    "Built incremental dbt Core pipelines processing 12M accounts at scale across Mexico and Brazil using Airflow and Snowflake - cutting warehouse compute spend by 38%."
  );
  assert.equal(
    parsed.experienceEntries[0].bullets[1],
    "Partnered with Risk | Finance teams en Ciudad de México to automate monthly regulatory reporting with zero SLA misses."
  );
  assert.equal(
    parsed.experienceEntries[0].bullets[2],
    "Led migration of legacy SQL scripts into Python microservices delivering 4x throughput during peak billing windows."
  );

  assert.equal(parsed.experienceEntries[1].title, "Analytics Engineer");
  assert.equal(parsed.experienceEntries[1].company, "Konfío");
  assert.equal(parsed.experienceEntries[1].bullets.length, 2, `Expected 2 merged bullets, got: ${JSON.stringify(parsed.experienceEntries[1].bullets)}`);
  assert.equal(
    parsed.experienceEntries[1].bullets[0],
    "Designed dimensional data models for credit underwriting serving 80 analysts at headquarters and remote hubs."
  );
  assert.equal(
    parsed.experienceEntries[1].bullets[1],
    "Automated executive Power BI dashboards across Latin America reducing manual reconciliation effort by 14 hours per week."
  );

  // Exactly 1 real Project entry with 2 merged bullets (zero phantom project splits)
  assert.equal(parsed.projectEntries.length, 1, `Got unexpected project entries: ${JSON.stringify(parsed.projectEntries)}`);
  assert.equal(parsed.projectEntries[0].name, "MX Real-Time Payments Monitor");
  assert.equal(parsed.projectEntries[0].bullets.length, 2, `Expected 2 merged project bullets, got: ${JSON.stringify(parsed.projectEntries[0].bullets)}`);
  assert.equal(
    parsed.projectEntries[0].bullets[0],
    "Built streaming anomaly detection in Python and Kafka to flag unusual SPEI transfer bursts - achieving 99.2% precision at sub-second latency across Finance | Ops dashboards."
  );
  assert.equal(
    parsed.projectEntries[0].bullets[1],
    "Published reusable validation rules for Mexican banking schemas."
  );
});

test("parseCvTextWithHeuristics detects English and Spanish plain-text Projects headers without bleeding into Work Experience", () => {
  const projectHeaders = [
    "Academic Projects",
    "Technical Projects",
    "Engineering Projects",
    "Research Projects",
    "Relevant Projects",
    "Project Experience",
    "Proyectos Académicos",
    "Proyectos Técnicos",
  ];

  for (const header of projectHeaders) {
    const resumeText = `
Sofía Mendoza Ruiz
sofia.mendoza@example.com | Mexico City, Mexico

Work Experience
Data Analyst | Clip
Mexico City, Mexico | Jan 2022 - Present
- Built SQL reporting marts for merchant retention.

${header}
Autonomous Demand Forecaster | Lead | 2023 - 2024
- Built time-series forecasting pipeline in Python and BigQuery.
    `;

    const parsed = parseCvTextWithHeuristics(resumeText);
    assert.equal(
      parsed.experienceEntries.length,
      1,
      `Header "${header}" bled into Work Experience: ${JSON.stringify(parsed.experienceEntries)}`
    );
    assert.equal(parsed.experienceEntries[0].company, "Clip");
    assert.equal(
      parsed.projectEntries.length,
      1,
      `Header "${header}" did not produce a Project entry: ${JSON.stringify(parsed.projectEntries)}`
    );
    assert.equal(parsed.projectEntries[0].name, "Autonomous Demand Forecaster");
    assert.equal(parsed.projectEntries[0].bullets.length, 1);
  }
});

test("parseCvTextWithHeuristics separates bilingual EN/ES Degree vs. Field of Study across multi-word, pipe, and newline formats", () => {
  const resumeText = `
Alejandro Morales Castro
alejandro@example.com | Mexico City, Mexico

Education
Bachelor of Science in Computer Science | Tecnológico de Monterrey | 2018 - 2022
Master of Engineering in Aerospace Engineering — MIT (2022 - 2024)
B.Sc. (Hons) in Applied Mathematics | University of Toronto | 2016 - 2020
Ingeniero en Sistemas Computacionales | IPN | 2015 - 2019
Licenciado en Economía — ITAM (2014 - 2018)
Maestro en Ciencia de Datos | UNAM | 2020 - 2022
Ingeniera Industrial | UANL | 2016 - 2020
Bachelor of Science | Computer Science | UNAM | 2016 - 2020
  `;

  const parsed = parseCvTextWithHeuristics(resumeText);
  assert.equal(parsed.educationEntries.length, 8, `Unexpected entries: ${JSON.stringify(parsed.educationEntries)}`);

  assert.equal(parsed.educationEntries[0].degree, "Bachelor of Science");
  assert.equal(parsed.educationEntries[0].field, "Computer Science");
  assert.equal(parsed.educationEntries[0].school, "Tecnológico de Monterrey");

  assert.equal(parsed.educationEntries[1].degree, "Master of Engineering");
  assert.equal(parsed.educationEntries[1].field, "Aerospace Engineering");
  assert.equal(parsed.educationEntries[1].school, "MIT");

  assert.equal(parsed.educationEntries[2].degree, "B.Sc. (Hons)");
  assert.equal(parsed.educationEntries[2].field, "Applied Mathematics");
  assert.equal(parsed.educationEntries[2].school, "University of Toronto");

  assert.equal(parsed.educationEntries[3].degree, "Ingeniero");
  assert.equal(parsed.educationEntries[3].field, "Sistemas Computacionales");
  assert.equal(parsed.educationEntries[3].school, "IPN");

  assert.equal(parsed.educationEntries[4].degree, "Licenciado");
  assert.equal(parsed.educationEntries[4].field, "Economía");
  assert.equal(parsed.educationEntries[4].school, "ITAM");

  assert.equal(parsed.educationEntries[5].degree, "Maestro");
  assert.equal(parsed.educationEntries[5].field, "Ciencia de Datos");
  assert.equal(parsed.educationEntries[5].school, "UNAM");

  assert.equal(parsed.educationEntries[6].degree, "Ingeniera");
  assert.equal(parsed.educationEntries[6].field, "Industrial");
  assert.equal(parsed.educationEntries[6].school, "UANL");

  assert.equal(parsed.educationEntries[7].degree, "Bachelor of Science");
  assert.equal(parsed.educationEntries[7].field, "Computer Science");
  assert.equal(parsed.educationEntries[7].school, "UNAM");

  // Multi-line formats: School + Location, 3-line School/Degree/Field, and Field-only never defaulting into Degree
  const multilineEduResume = `
Camila Herrera
camila@example.com | Monterrey, Mexico

Education
Tecnológico de Monterrey | Monterrey, Mexico
Bachelor of Science in Data Science | Aug 2018 - Jun 2022

Universidad Nacional Autónoma de México
Bachelor of Arts
Economics
2015 - 2019

ITAM
Applied Mathematics | 2016 - 2020
  `;

  const multiParsed = parseCvTextWithHeuristics(multilineEduResume);
  assert.equal(multiParsed.educationEntries.length, 3, `Unexpected multi-line entries: ${JSON.stringify(multiParsed.educationEntries)}`);

  assert.equal(multiParsed.educationEntries[0].school, "Tecnológico de Monterrey");
  assert.equal(multiParsed.educationEntries[0].degree, "Bachelor of Science");
  assert.equal(multiParsed.educationEntries[0].field, "Data Science");
  assert.equal(multiParsed.educationEntries[0].startDate, "Aug 2018");
  assert.equal(multiParsed.educationEntries[0].endDate, "Jun 2022");

  assert.equal(multiParsed.educationEntries[1].school, "Universidad Nacional Autónoma de México");
  assert.equal(multiParsed.educationEntries[1].degree, "Bachelor of Arts");
  assert.equal(multiParsed.educationEntries[1].field, "Economics");
  assert.equal(multiParsed.educationEntries[1].startDate, "2015");
  assert.equal(multiParsed.educationEntries[1].endDate, "2019");

  assert.equal(multiParsed.educationEntries[2].school, "ITAM");
  assert.equal(multiParsed.educationEntries[2].degree, "");
  assert.equal(multiParsed.educationEntries[2].field, "Applied Mathematics");
});

test("parseCvTextWithHeuristics extracts Certifications in English and Spanish instead of discarding them", () => {
  const bilingualCertsResume = `
Fernanda Ortiz Vega
fernanda.ortiz@example.com | Mexico City, Mexico

Work Experience
Data Engineer | Clara
Mexico City, Mexico | Jan 2022 - Present
- Built Snowflake and dbt pipelines.

Licenses & Certifications
• AWS Certified Solutions Architect | Amazon Web Services | Jan 2024 - Jan 2027 | Credential ID: AWS-99812 | https://aws.amazon.com/verify/99812
• Microsoft Certified: Power BI Data Analyst (PL-300) — Microsoft (Mar 2023)
  `;

  const parsed = parseCvTextWithHeuristics(bilingualCertsResume);
  assert.equal(parsed.certificationEntries.length, 2, `Got certs: ${JSON.stringify(parsed.certificationEntries)}`);
  assert.equal(parsed.certificationEntries[0].name, "AWS Certified Solutions Architect");
  assert.equal(parsed.certificationEntries[0].issuer, "Amazon Web Services");
  assert.equal(parsed.certificationEntries[0].issueDate, "Jan 2024");
  assert.equal(parsed.certificationEntries[0].expirationDate, "Jan 2027");
  assert.equal(parsed.certificationEntries[0].credentialId, "AWS-99812");
  assert.equal(parsed.certificationEntries[0].url, "https://aws.amazon.com/verify/99812");

  assert.equal(parsed.certificationEntries[1].name, "Microsoft Certified: Power BI Data Analyst (PL-300)");
  assert.equal(parsed.certificationEntries[1].issuer, "Microsoft");
  assert.equal(parsed.certificationEntries[1].issueDate, "Mar 2023");
  assert.deepEqual(parsed.structuredContent.certifications, parsed.certificationEntries);

  const spanishCertsResume = `
Luis Ángel Navarro
luis.navarro@example.com | Monterrey, Mexico

Certificaciones
- SnowPro Core Certification — Snowflake (2024)
- Certificación en Ciencia de Datos | Tecnológico de Monterrey | 2023
  `;
  const parsedEs = parseCvTextWithHeuristics(spanishCertsResume);
  assert.equal(parsedEs.certificationEntries.length, 2);
  assert.equal(parsedEs.certificationEntries[0].name, "SnowPro Core Certification");
  assert.equal(parsedEs.certificationEntries[0].issuer, "Snowflake");
  assert.equal(parsedEs.certificationEntries[1].name, "Certificación en Ciencia de Datos");
  assert.equal(parsedEs.certificationEntries[1].issuer, "Tecnológico de Monterrey");
});

test("parseCvTextWithHeuristics extracts Languages/Idiomas and seeds 4-dimension CEFR Language Proficiency without matching programming languages", () => {
  const resumeWithLanguages = `
Mateo Salgado
mateo.salgado@example.com | Mexico City, Mexico

Technical Skills
Languages: Python, SQL, TypeScript, C++
Tools: dbt, Snowflake, Power BI

Languages
• Spanish: Native
• English — C1 (Advanced)
• French (Intermediate)
  `;

  const parsed = parseCvTextWithHeuristics(resumeWithLanguages);
  assert.equal(parsed.languageProficiencies.length, 3, `Got languages: ${JSON.stringify(parsed.languageProficiencies)}`);
  assert.deepEqual(
    parsed.languageProficiencies.map((l) => ({
      language: l.language,
      general: l.general,
      reading: l.reading,
      speaking: l.speaking,
      writing: l.writing,
    })),
    [
      { language: "Spanish", general: "Native", reading: "Native", speaking: "Native", writing: "Native" },
      { language: "English", general: "C1", reading: "C1", speaking: "C1", writing: "C1" },
      { language: "French", general: "B1", reading: "B1", speaking: "B1", writing: "B1" },
    ]
  );

  // Resume Profile stores concise Language (General) projection
  assert.deepEqual(parsed.structuredContent.languages, [
    { language: "Spanish", general: "Native" },
    { language: "English", general: "C1" },
    { language: "French", general: "B1" },
  ]);

  // Programming languages under Technical Skills stay in skills, NOT spoken languages
  assert.ok(parsed.skills.includes("Python"));
  assert.ok(parsed.skills.includes("TypeScript"));
  assert.ok(!parsed.languageProficiencies.some((l) => /python|sql|typescript/i.test(l.language)));

  // Spanish Idiomas inline format
  const spanishResume = `
Valeria Pineda
valeria.pineda@example.com | Monterrey, Mexico

Idiomas
Español (Nativo) | Inglés (B2 - Intermedio Alto) | Alemán: Básico
  `;
  const parsedEs = parseCvTextWithHeuristics(spanishResume);
  assert.deepEqual(
    parsedEs.languageProficiencies.map((l) => ({ language: l.language, general: l.general })),
    [
      { language: "Español", general: "Native" },
      { language: "Inglés", general: "B2" },
      { language: "Alemán", general: "A1" },
    ]
  );
});
