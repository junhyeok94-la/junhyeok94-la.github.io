import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

const text = z.string().refine((value) => value.trim().length > 0, 'Expected non-empty text');
const textList = z.array(text);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Expected a lowercase URL slug');
const dimension = z.number().int().positive();
const webUrl = z.url({ protocol: /^https?$/ });

const publicFile = z.string().refine((value) => {
  if (!/^\/(?:[\w-]+\/)*[\w.-]+$/.test(value)) return false;
  return statSync(join(process.cwd(), 'public', value), { throwIfNoEntry: false })?.isFile();
}, 'Expected a path to an existing file under public/');
const diagram = publicFile.refine((value) => value.endsWith('.svg'), 'Expected an SVG diagram');

const profileSchema = z.object({
  updatedAt: text,
  name: text,
  nameEn: text,
  role: text,
  email: z.email(),
});
const projectSchema = z.object({
  id: slug,
  title: text,
  category: text,
  period: text,
  role: text,
  contribution: z.object({ rate: text, basis: text }).optional(),
  company: text,
  featured: z.boolean(),
  award: text.optional(),
  detailPath: text.optional(),
  summary: text,
  stack: textList,
  achievements: z.array(z.object({
    title: text,
    problem: text,
    action: text,
    result: text,
    summary: text.optional(),
  })),
});
const architectureSchema = z.object({
  title: text,
  description: text,
  image: diagram.optional(),
  alt: text.optional(),
  steps: textList.optional(),
  caption: text,
}).superRefine(({ image, alt, steps }, ctx) => {
  if (image && !alt) {
    ctx.addIssue({ code: 'custom', path: ['alt'], message: 'Required for a diagram' });
  }
  if (!image && !steps?.length) {
    ctx.addIssue({ code: 'custom', path: ['steps'], message: 'Add at least one step when there is no diagram' });
  }
});
const publicMaterialSchema = z.object({
  title: text,
  url: webUrl,
  publisher: text,
  date: text,
  description: text,
  image: z.union([webUrl, publicFile]).optional(),
  width: dimension.optional(),
  height: dimension.optional(),
  credit: text.optional(),
}).superRefine(({ image, width, height }, ctx) => {
  if (!image) return;
  if (!width) ctx.addIssue({ code: 'custom', path: ['width'], message: 'Required for an image' });
  if (!height) ctx.addIssue({ code: 'custom', path: ['height'], message: 'Required for an image' });
});
const caseStudySchema = z.object({
  id: slug.refine((id) => id !== 'pop-talk', 'This route belongs to the Pop Talk page'),
  type: z.enum(['platform', 'web']),
  label: text,
  question: text,
  overview: text,
  scope: textList,
  serviceContext: z.object({ title: text, description: text, items: textList, note: text }).optional(),
  architecture: architectureSchema,
  figures: z.array(z.object({
    title: text,
    image: diagram,
    maxWidth: dimension.optional(),
    alt: text,
    caption: text,
  })),
  publicMaterialsTitle: text.optional(),
  publicMaterialsNote: text.optional(),
  publicMaterials: z.array(publicMaterialSchema).optional(),
  results: textList,
  limits: text,
  takeaway: text,
});
const imageExample = z.object({
  title: text,
  description: text,
  image: publicFile,
  width: dimension,
  height: dimension,
  alt: text,
});
const popTalkSchema = z.object({
  title: text,
  subtitle: text,
  context: text,
  period: text,
  team: text,
  award: text,
  role: text,
  overview: text,
  problem: textList,
  values: z.array(z.object({ name: text, description: text })),
  contributions: z.array(z.object({ area: text, title: text, description: text })),
  productViews: z.tuple([imageExample], imageExample),
  demoSnapshot: z.array(z.object({ label: text, value: text })),
  dataFlow: textList,
  agentFlow: z.array(z.object({ stage: text, detail: text })),
  architecture: z.array(z.object({ layer: text, detail: text })),
  stack: z.record(text, textList),
  roadmap: z.array(z.object({ title: text, description: text })),
  sourcesNote: text,
  logExamples: uniqueIds(imageExample.extend({ id: slug, rawFile: publicFile })),
});

function uniqueIds<T extends z.ZodType<{ id: string }>>(schema: T) {
  return z.array(schema).superRefine((items, ctx) => {
    const seen = new Set<string>();
    for (const [index, item] of items.entries()) {
      if (seen.has(item.id)) {
        ctx.addIssue({ code: 'custom', path: [index, 'id'], message: `Duplicate ID "${item.id}"` });
      }
      seen.add(item.id);
    }
  });
}

function loadYaml<T>(filename: string, schema: z.ZodType<T>): T {
  const path = `content/${filename}`;
  let data: unknown;
  try {
    data = parse(readFileSync(join(process.cwd(), path), 'utf8'));
  } catch (cause) {
    throw new Error(`Unable to read YAML from ${path}`, { cause });
  }

  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const issues = result.error.issues.map(({ path: field, message }) =>
    `  ${field.join('.') || '(root)'}: ${message}`,
  );
  throw new Error(`Invalid portfolio content in ${path}:\n${issues.join('\n')}`);
}

export const profile = loadYaml('profile.yaml', profileSchema);
export const popTalk = loadYaml('pop-talk.yaml', popTalkSchema);

const projects = loadYaml('projects.yaml', uniqueIds(projectSchema));
const projectsById = new Map(projects.map((project) => [project.id, project]));
const caseStudies = loadYaml('case-studies.yaml', uniqueIds(caseStudySchema));

export const portfolioProjects = caseStudies.map((study, index) => {
  const project = projectsById.get(study.id);
  if (!project) {
    throw new Error(`Invalid portfolio content in content/case-studies.yaml:\n  ${index}.id: No matching project "${study.id}" in content/projects.yaml`);
  }
  return { study, project };
});
