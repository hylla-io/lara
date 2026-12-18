import { appendFile } from 'node:fs/promises';

/** Appends one line to a file; the runner's default sink. */
export async function appendLineToFile(path: string, line: string): Promise<void> {
  await appendFile(path, line.endsWith('\n') ? line : line + '\n', 'utf8');
}

/** Reads JSON lines back. */
export function parseJsonLines(text: string): unknown[] {
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as unknown);
}
