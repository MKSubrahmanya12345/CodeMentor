import { z } from 'zod';

export const GITHUB_URL_REGEX = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(\.git)?\/?$/;

export const FlawCategorySchema = z.enum([
  'security',
  'performance',
  'scalability',
  'db_design',
  'error_handling',
]);

export const FlawSeveritySchema = z.enum(['critical', 'high', 'medium', 'low']);

export const FlawSourceSchema = z.enum(['llm', 'eslint', 'semgrep', 'audit', 'graph']);

export const VerdictSchema = z.enum(['correct', 'partial', 'incorrect']);

export const UuidParamSchema = z.object({
  id: z.string().uuid('Invalid UUID'),
});

export const CreateProjectBodySchema = z.object({
  githubUrl: z
    .string()
    .trim()
    .regex(GITHUB_URL_REGEX, 'Must be a valid https://github.com/<owner>/<repo> URL'),
});

export const CheckAnswerBodySchema = z.object({
  answer: z.string().trim().min(1, 'Answer is required').max(4000, 'Answer too long'),
});

export const AttemptFixBodySchema = z.object({
  code: z.string().min(1, 'Code submission is required').max(40000, 'Code submission too long'),
});

export const ReviewedFlawSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().min(1),
  issue: z.string().min(1),
  severity: FlawSeveritySchema,
  category: FlawCategorySchema,
  why: z.string().min(1),
  hint: z.string().min(1),
});

export const ReviewOutputSchema = z.object({
  flaws: z.array(ReviewedFlawSchema),
});

export const HintLadderOutputSchema = z.object({
  level1_concept: z.string().min(1),
  level2_approach: z.string().min(1),
  level3_code: z.string().min(1),
  check_question: z.string().min(1),
  check_answer_key: z.string().min(1),
});

export const GradeOutputSchema = z.object({
  verdict: VerdictSchema,
  feedback: z.string().min(1),
});

export type CreateProjectBody = z.infer<typeof CreateProjectBodySchema>;
export type CheckAnswerBody = z.infer<typeof CheckAnswerBodySchema>;
export type AttemptFixBody = z.infer<typeof AttemptFixBodySchema>;
export type ReviewedFlaw = z.infer<typeof ReviewedFlawSchema>;
export type ReviewOutput = z.infer<typeof ReviewOutputSchema>;
export type HintLadderOutput = z.infer<typeof HintLadderOutputSchema>;
export type GradeOutput = z.infer<typeof GradeOutputSchema>;
