import { NextRequest, NextResponse } from "next/server";
import {
  Document,
  Packer,
  Paragraph,
  ParagraphChild,
  TextRun,
  Tab,
  ExternalHyperlink,
  AlignmentType,
  BorderStyle,
  TabStopType,
} from "docx";

type Link = {
  label: string;
  url: string;
};

type Contact = {
  email?: string;
  phone?: string;
  location?: string;
  linkedin?: string;
};

type SubRole = {
  title: string;
  subtitle?: string | null;
  duration?: string | null;
  bullets: string[];
};

type Experience = {
  company: string;
  duration: string;
  location?: string | null;
  context?: string | null;
  sub_roles?: SubRole[];
  // legacy flat fields (backward compat with old localStorage data)
  title?: string;
  bullets?: string[];
};

type Education = {
  degree: string;
  institution: string;
  year: string;
  gpa_or_percentage?: string | null;
  details?: string | null;
};

type Project = {
  name: string;
  description?: string | null;
  tech_stack?: string | null;
  links?: Link[];
  bullets: string[];
};

type AdditionalSection = {
  title: string;
  items: string[];
};

type SkillCategories = {
  languages?: string[];
  frameworks_and_tools?: string[];
  cloud_databases_infra?: string[];
  tools_and_platforms?: string[];
  coursework?: string[];
};

type CVData = {
  name: string;
  // New flat contact fields (preferred by schema v2)
  email?: string;
  phone?: string;
  location?: string;
  links?: Link[];
  // Legacy nested contact object (backward compat)
  contact?: Contact;
  tagline?: string;
  summary: string;
  skills?: string[] | SkillCategories;
  experience: Experience[];
  education: Education[];
  projects?: Project[];
  certifications?: string[];
  publications?: string[];
  interests?: string[];
  additional_sections?: AdditionalSection[];
};

// Split "**bold**" markers into TextRun arrays
function parseBoldRuns(text: string, size: number, color: string): TextRun[] {
  const safe = typeof text === 'string' ? text : String(text ?? '');
  const parts = safe.split(/\*\*(.*?)\*\*/);
  return parts.map(
    (part, i) => new TextRun({ text: part, bold: i % 2 === 1, size, color })
  );
}

// Right tab stop (twips). A4 text width with 720-twip margins ≈ 10466 twips.
const RIGHT_TAB = 10100;

type WordLayoutParams = {
  bodySize: number;
  sectionBefore: number;
  sectionAfter: number;
  margin: number;
};

const WORD_LAYOUT_ATTEMPTS: WordLayoutParams[] = [
  { bodySize: 21, sectionBefore: 80, sectionAfter: 40, margin: 720 },
  { bodySize: 20, sectionBefore: 80, sectionAfter: 40, margin: 720 },
  { bodySize: 19, sectionBefore: 80, sectionAfter: 40, margin: 720 },
  { bodySize: 19, sectionBefore: 40, sectionAfter: 20, margin: 720 },
  { bodySize: 19, sectionBefore: 20, sectionAfter: 10, margin: 576 },
];

function scaleSize(size: number, bodySize: number): number {
  return Math.round(size * bodySize / 21);
}

function sectionHeader(title: string, layout: WordLayoutParams): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text: title, bold: true, size: 22, color: "333333" })],
    border: {
      bottom: { color: "CCCCCC", style: BorderStyle.SINGLE, size: 4, space: 4 },
    },
    spacing: { before: layout.sectionBefore, after: layout.sectionAfter },
  });
}

function bulletParagraph(text: string, layout: WordLayoutParams): Paragraph {
  return new Paragraph({
    children: [
      new TextRun({ text: "•\t", size: layout.bodySize, color: "1A1A1A" }),
      ...parseBoldRuns(text, layout.bodySize, "1A1A1A"),
    ],
    indent: { left: 240, hanging: 240 },
    spacing: { before: 0, after: 20, line: 240 },
  });
}

function safeHref(url: string): string {
  return url.startsWith("http") ? url : `https://${url}`;
}

function normalizeExp(exp: Experience): { company: string; duration: string; location?: string | null; context?: string | null; sub_roles: SubRole[] } {
  if (exp.sub_roles?.length) {
    return {
      company: exp.company,
      duration: exp.duration,
      location: exp.location,
      context: exp.context,
      sub_roles: exp.sub_roles,
    };
  }
  return {
    company: exp.company,
    duration: exp.duration,
    location: exp.location,
    context: exp.context,
    sub_roles: [{ title: exp.title || '', bullets: exp.bullets || [] }],
  };
}

function safeText(text: unknown): string {
  const s = typeof text === 'string' ? text : String(text ?? '');
  if (s.includes('₹')) console.log('[download-word] ₹ detected in text:', s.substring(0, 80));
  return s;
}

function estimateTextLines(text: string, width: number, fontSize: number): number {
  const charsPerLine = Math.max(40, Math.floor(width / (fontSize * 0.45)));
  return Math.max(1, Math.ceil(text.length / charsPerLine));
}

function estimateWordHeight(cvData: CVData, layout: WordLayoutParams): number {
  const pageWidth = 12240 - layout.margin * 2;
  const body = layout.bodySize;
  let height = 0;

  const addText = (text: string, size = body, spacing = 0) => {
    const lines = estimateTextLines(text, pageWidth, size);
    height += lines * size * 12 + spacing;
  };

  addText(cvData.name, 28, 40);
  if (cvData.tagline?.trim()) addText(cvData.tagline, 21, 20);

  const contactParts = [cvData.email, cvData.phone, cvData.location, cvData.contact?.email, cvData.contact?.phone, cvData.contact?.location]
    .filter((value): value is string => Boolean(value?.trim()));
  if (contactParts.length) addText(contactParts.join(' | '), 20, 80);

  const addSection = () => {
    height += layout.sectionBefore + layout.sectionAfter + 22 * 12;
  };

  if (cvData.summary?.trim()) {
    addSection();
    addText(cvData.summary, body - 2, 60);
  }

  if (cvData.experience?.length) {
    addSection();
    for (const rawExp of cvData.experience) {
      const exp = normalizeExp(rawExp);
      height += 80;
      addText(exp.context?.trim() ? `${exp.company} — ${exp.context}` : exp.company, body + 1, 0);
      for (const sr of exp.sub_roles) {
        if (sr.title?.trim()) addText(sr.title, body - 1, 0);
        if (sr.subtitle?.trim()) addText(sr.subtitle, body - 2, 0);
        for (const bullet of sr.bullets) addText(bullet, body, 20);
      }
    }
  }

  if (cvData.education?.length) {
    addSection();
    for (const edu of cvData.education) {
      addText(`${edu.institution} — ${edu.degree}${edu.gpa_or_percentage ? ` | ${edu.gpa_or_percentage}` : ''} ${edu.year}`, body - 2, 0);
    }
  }

  if (cvData.skills) {
    addSection();
    const values = Array.isArray(cvData.skills)
      ? [cvData.skills.join(' • ')]
      : Object.values(cvData.skills).filter((value): value is string[] => Array.isArray(value)).map((value) => value.join(' • '));
    for (const value of values) addText(value, body - 2, 20);
  }

  if (cvData.projects?.length) {
    addSection();
    for (const proj of cvData.projects) {
      addText(proj.name, body - 1, 0);
      if (proj.tech_stack?.trim()) addText(proj.tech_stack, body - 4, 0);
      if (proj.description?.trim()) addText(proj.description, body - 4, 0);
      for (const bullet of proj.bullets) addText(bullet, body, 20);
    }
  }

  for (const item of cvData.certifications || []) {
    addSection();
    addText(item, body - 2, 0);
  }
  for (const item of cvData.publications || []) {
    addSection();
    addText(item, body - 2, 0);
  }
  if (cvData.interests?.length) {
    addSection();
    addText(cvData.interests.join(' • '), body - 2, 0);
  }
  for (const section of cvData.additional_sections || []) {
    if (!section.title || !section.items?.length) continue;
    addSection();
    for (const item of section.items) addText(item, body, 20);
  }

  return height;
}

function selectWordLayout(cvData: CVData): WordLayoutParams {
  const pageHeight = 15840;
  for (const layout of WORD_LAYOUT_ATTEMPTS) {
    const contentHeight = pageHeight - layout.margin * 2;
    const estimatedHeight = estimateWordHeight(cvData, layout);
    if (estimatedHeight <= contentHeight) {
      console.log('[download-word] Estimated height:', estimatedHeight, 'content height:', contentHeight);
      return layout;
    }
  }
  const layout = WORD_LAYOUT_ATTEMPTS[WORD_LAYOUT_ATTEMPTS.length - 1];
  console.log(
    '[download-word] Estimated height:',
    estimateWordHeight(cvData, layout),
    'content height:',
    pageHeight - layout.margin * 2
  );
  return layout;
}

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { cvData }: { cvData: CVData } = body;

    if (!cvData) {
      return NextResponse.json(
        { success: false, error: "CV data is required" },
        { status: 400 }
      );
    }

    const cvName = cvData.name?.trim() || 'Candidate';
    const layout = selectWordLayout(cvData);
    console.log('[download-word] Selected layout:', layout);

    const children: Paragraph[] = [];

    // ── Name ──────────────────────────────────────────────────────────────
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: cvName.toUpperCase(),
            bold: true,
            size: 28,
            color: "000000",
          }),
        ],
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 40 },
      })
    );

    // ── Tagline ───────────────────────────────────────────────────────────
    if (cvData.tagline?.trim()) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: cvData.tagline, size: 21, color: "444444" }),
          ],
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 20 },
        })
      );
    }

    // ── Contact + Links ───────────────────────────────────────────────────
    // Resolve contact from flat fields (schema v2) or legacy contact object
    const contactEmail = cvData.email || cvData.contact?.email;
    const contactPhone = cvData.phone || cvData.contact?.phone;
    const contactLocation = cvData.location || cvData.contact?.location;
    const legacyLinkedIn = cvData.contact?.linkedin;

    const allLinks: Link[] = [
      ...(legacyLinkedIn?.trim() ? [{ label: "LinkedIn", url: legacyLinkedIn.trim() }] : []),
      ...(cvData.links || []).filter((l) => l.url?.trim()),
    ];

    const textContactItems = [contactEmail, contactPhone, contactLocation].filter(
      (v): v is string => Boolean(v?.trim())
    );

    if (textContactItems.length || allLinks.length) {
      const sep = () => new TextRun({ text: "  |  ", size: scaleSize(20, layout.bodySize), color: "888888" });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lineChildren: any[] = [];

      textContactItems.forEach((item, i) => {
        if (i > 0) lineChildren.push(sep());
        lineChildren.push(new TextRun({ text: item.trim(), size: scaleSize(20, layout.bodySize), color: "888888" }));
      });

      allLinks.forEach((link, i) => {
        if (textContactItems.length > 0 || i > 0) lineChildren.push(sep());
        lineChildren.push(
          new ExternalHyperlink({
            link: safeHref(link.url),
            children: [new TextRun({ text: link.label || link.url, size: scaleSize(20, layout.bodySize) })],
          })
        );
      });

      children.push(
        new Paragraph({
          children: lineChildren,
          alignment: AlignmentType.CENTER,
          spacing: { before: 20, after: 80 },
        })
      );
    }

    // ── Summary ───────────────────────────────────────────────────────────
    if (cvData.summary?.trim()) {
      children.push(sectionHeader("SUMMARY", layout));
      children.push(
        new Paragraph({
          children: parseBoldRuns(cvData.summary, scaleSize(19, layout.bodySize), "1A1A1A"),
          spacing: { before: 40, after: 60 },
        })
      );
    }

    // ── Experience ────────────────────────────────────────────────────────
    if (cvData.experience?.length) {
      children.push(sectionHeader("EXPERIENCE", layout));

      for (const rawExp of cvData.experience) {
        const exp = normalizeExp(rawExp);

        // Company + description + duration line
        const companyLineChildren: ParagraphChild[] = [
          new TextRun({ text: exp.company, bold: true, size: scaleSize(22, layout.bodySize), color: "1A1A1A" }),
        ];
        if (exp.context?.trim()) {
          companyLineChildren.push(new TextRun({
            text: "  —  " + exp.context.trim(),
            italics: true,
            size: scaleSize(19, layout.bodySize),
            color: "444444",
          }));
        }
        companyLineChildren.push(new Tab());
        companyLineChildren.push(new TextRun({
          text: exp.duration,
          italics: true,
          size: scaleSize(19, layout.bodySize),
          color: "888888",
        }));

        children.push(new Paragraph({
          children: companyLineChildren,
          tabStops: [{ type: TabStopType.RIGHT, position: RIGHT_TAB }],
          spacing: { before: 80, after: 0 },
        }));

        // Sub-roles
        for (const sr of exp.sub_roles) {
          if (sr.title?.trim()) {
            const roleChildren: ParagraphChild[] = [
              new TextRun({
                text: sr.title,
                bold: true,
                size: scaleSize(20, layout.bodySize),
                color: "444444",
              }),
            ];
            const roleDuration = sr.duration?.trim() || (exp.sub_roles.length === 1 ? exp.duration : '');
            if (roleDuration) {
              roleChildren.push(new Tab());
              roleChildren.push(new TextRun({
                text: roleDuration,
                italics: true,
                size: scaleSize(19, layout.bodySize),
                color: "888888",
              }));
            }
            children.push(new Paragraph({
              children: roleChildren,
              tabStops: roleDuration ? [{ type: TabStopType.RIGHT, position: RIGHT_TAB }] : undefined,
              spacing: { before: exp.sub_roles.length > 1 ? 60 : 0, after: 0 },
            }));
          }
          if (sr.subtitle?.trim()) {
            children.push(new Paragraph({
              children: [new TextRun({ text: safeText(sr.subtitle.trim()), bold: true, size: 19, color: "1A1A1A" })],
              spacing: { before: 20, after: 0 },
            }));
          }
          for (const bullet of sr.bullets) {
            children.push(bulletParagraph(safeText(bullet), layout));
          }
        }
      }
    }

    // ── Education ─────────────────────────────────────────────────────────
    if (cvData.education?.length) {
      children.push(sectionHeader("EDUCATION", layout));

      for (const edu of cvData.education) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const eduChildren: any[] = [
          new TextRun({ text: edu.institution, bold: true, size: scaleSize(19, layout.bodySize), color: "1A1A1A" }),
          new TextRun({ text: "  —  " + edu.degree, size: scaleSize(19, layout.bodySize), color: "1A1A1A" }),
        ];

        if (edu.gpa_or_percentage?.trim()) {
          eduChildren.push(
            new TextRun({ text: "  |  " + edu.gpa_or_percentage.trim(), size: scaleSize(19, layout.bodySize), color: "444444" })
          );
        }

        eduChildren.push(new Tab());
        eduChildren.push(new TextRun({ text: edu.year, italics: true, size: scaleSize(19, layout.bodySize), color: "888888" }));

        children.push(
          new Paragraph({
            children: eduChildren,
            tabStops: [{ type: TabStopType.RIGHT, position: RIGHT_TAB }],
            spacing: { before: 60, after: 0 },
          })
        );

      }
    }

    // ── Skills ────────────────────────────────────────────────────────────
    if (cvData.skills) {
      const isArr = Array.isArray(cvData.skills);
      const hasSkills = isArr
        ? (cvData.skills as string[]).length > 0
        : Object.values(cvData.skills as SkillCategories).some((v) => v?.length);

      if (hasSkills) {
        children.push(sectionHeader("SKILLS", layout));

        if (isArr) {
          children.push(
            new Paragraph({
              children: [
                new TextRun({ text: (cvData.skills as string[]).join("  •  "), size: scaleSize(19, layout.bodySize), color: "1A1A1A" }),
              ],
              spacing: { before: 40, after: 0 },
            })
          );
        } else {
          const cats = cvData.skills as Record<string, string[]>;
          const knownOrder = ["languages", "frameworks_and_tools", "tools_and_platforms", "cloud_databases_infra", "coursework"];
          const knownLabels: Record<string, string> = {
            languages: "Languages",
            frameworks_and_tools: "Frameworks & Tools",
            tools_and_platforms: "Tools & Platforms",
            cloud_databases_infra: "Tools & Platforms",
            coursework: "Coursework",
          };
          const toLabel = (k: string) =>
            knownLabels[k] ?? k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
          const allKeys = [
            ...knownOrder.filter((k) => Array.isArray(cats[k]) && cats[k].length),
            ...Object.keys(cats).filter((k) => !knownOrder.includes(k) && Array.isArray(cats[k]) && cats[k].length),
          ];
          for (const key of allKeys) {
            children.push(
              new Paragraph({
                children: [
                  new TextRun({ text: toLabel(key) + ": ", bold: true, size: scaleSize(19, layout.bodySize), color: "1A1A1A" }),
                  new TextRun({ text: cats[key].join("  •  "), size: scaleSize(19, layout.bodySize), color: "1A1A1A" }),
                ],
                spacing: { before: 20, after: 0 },
              })
            );
          }
        }
      }
    }

    // ── Projects ──────────────────────────────────────────────────────────
    if (cvData.projects?.length) {
      children.push(sectionHeader("PROJECTS", layout));

      for (const proj of cvData.projects) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const projNameChildren: any[] = [
          new TextRun({ text: proj.name, bold: true, size: scaleSize(20, layout.bodySize), color: "1A1A1A" }),
        ];

        if (proj.links?.length) {
          for (const link of proj.links) {
            projNameChildren.push(new TextRun({ text: "  ", size: 19 }));
            projNameChildren.push(
              new ExternalHyperlink({
                link: safeHref(link.url),
                children: [new TextRun({ text: `[${link.label}]`, size: scaleSize(17, layout.bodySize), color: "2B579A" })],
              })
            );
          }
        }

        children.push(
          new Paragraph({ children: projNameChildren, spacing: { before: 60, after: 0 } })
        );

        if (proj.tech_stack?.trim()) {
          children.push(
            new Paragraph({
              children: [
                new TextRun({ text: proj.tech_stack.trim(), size: scaleSize(17, layout.bodySize), italics: true, color: "444444" }),
              ],
              spacing: { before: 0, after: 0 },
            })
          );
        }

        if (proj.description?.trim()) {
          children.push(
            new Paragraph({
              children: [new TextRun({ text: proj.description.trim(), size: scaleSize(17, layout.bodySize), color: "444444" })],
              spacing: { before: 0, after: 0 },
            })
          );
        }

        for (const bullet of proj.bullets) {
          children.push(bulletParagraph(bullet, layout));
        }
      }
    }

    // ── Certifications ────────────────────────────────────────────────────
    if (cvData.certifications?.length) {
      children.push(sectionHeader("CERTIFICATIONS", layout));
      for (const cert of cvData.certifications) {
        children.push(
          new Paragraph({
            children: parseBoldRuns(cert, scaleSize(19, layout.bodySize), "1A1A1A"),
            spacing: { before: 40, after: 0 },
          })
        );
      }
    }

    // ── Publications ──────────────────────────────────────────────────────
    if (cvData.publications?.length) {
      children.push(sectionHeader("PUBLICATIONS", layout));
      for (const pub of cvData.publications) {
        children.push(
          new Paragraph({
            children: parseBoldRuns(pub, scaleSize(19, layout.bodySize), "1A1A1A"),
            spacing: { before: 40, after: 0 },
          })
        );
      }
    }

    // ── Interests ─────────────────────────────────────────────────────────
    if (cvData.interests?.length) {
      children.push(sectionHeader("INTERESTS", layout));
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: cvData.interests.join("  •  "), size: scaleSize(19, layout.bodySize), color: "1A1A1A" }),
          ],
          spacing: { before: 40, after: 0 },
        })
      );
    }

    // ── Additional sections (Achievements, Positions of Responsibility, etc.)
    if (cvData.additional_sections?.length) {
      for (const section of cvData.additional_sections) {
        if (!section.title || !section.items?.length) continue;
        children.push(sectionHeader(section.title.toUpperCase(), layout));
        for (const item of section.items) {
          children.push(bulletParagraph(item, layout));
        }
      }
    }

    // ── Assemble document ─────────────────────────────────────────────────
    const doc = new Document({
      styles: {
        default: {
          document: { run: { font: "Calibri" } },
        },
      },
      sections: [
        {
          properties: {
            page: { margin: { top: layout.margin, bottom: layout.margin, left: layout.margin, right: layout.margin } },
          },
          children,
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);
    const safeName = cvName.replace(/[^a-zA-Z0-9\s-]/g, "").replace(/\s+/g, "-") || 'cv';

    console.log(`[download-word] Generated file size: ${buffer.length} bytes`);

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${safeName}-tailored-cv.docx"`,
        "Content-Length": buffer.length.toString(),
        "Cache-Control": "no-cache, no-store, must-revalidate",
      },
    });
  } catch (error) {
    console.error("[download-word] Error:", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
