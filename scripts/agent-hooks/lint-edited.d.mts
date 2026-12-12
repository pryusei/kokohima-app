export const LINT_TARGET: RegExp;
export function pickTarget(input: unknown, projectDir: string): string | null;
export function summarize(message: unknown): string;
export function resolveRoot(input: unknown, projectDir: string): string;
export function formatErrors(
  results: { filePath: string; messages: { severity: number; line?: number; column?: number; message: string; ruleId?: string | null }[] }[],
  projectDir: string,
): string[];
