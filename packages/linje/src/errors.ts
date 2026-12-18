/** The one error type for bad stroke data, in its own module so the shape module can throw it too. */

/** Bad stroke data. `path` names the field, for example `samples[3].pressure`. */
export class StrokeFormatError extends Error {
  readonly path: string;
  constructor(options: { path: string; problem: string }) {
    super(`linje stroke: ${options.path}: ${options.problem}`);
    this.name = "StrokeFormatError";
    this.path = options.path;
  }
}

export function fail(path: string, problem: string): never {
  throw new StrokeFormatError({ path, problem });
}
