export const LINT_TARGET: RegExp;
export function pickTarget(input: unknown, projectDir: string): string | null;
export function formatErrors(
  results: { filePath: string; messages: { severity: number; line?: number; column?: number; message: string; ruleId?: string | null }[] }[],
  projectDir: string,
): string[];
