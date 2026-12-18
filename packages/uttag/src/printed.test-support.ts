/** Every way an error is commonly printed or passed on; for tests. */
export function printedForms(error: unknown): string[] {
  const e = error as Error;
  return [
    String(e),
    e.message,
    JSON.stringify(e),
    JSON.stringify({ e }),
    Bun.inspect(e),
    e.stack ?? "",
    Object.keys(e).join(","),
  ];
}
