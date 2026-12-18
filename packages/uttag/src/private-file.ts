/** A file only this user can read, for text that must not go on a command line. */
export interface PrivateFile {
  readonly path: string;
  /** Removes the file and its directory. */
  remove(): Promise<void>;
}

/** File access for claudeCode; tests pass a hand-written fake. */
export interface PrivateFiles {
  /** Writes text to a new file with mode 0600 inside a new directory with mode 0700. */
  write(text: string): Promise<PrivateFile>;
}

/** The real file system: a fresh directory under the system temporary directory each call. */
export const tempPrivateFiles: PrivateFiles = {
  async write(text) {
    const { mkdtemp, writeFile, rm, chmod } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(), "uttag-"));
    const remove = () => rm(dir, { recursive: true, force: true });
    try {
      await chmod(dir, 0o700);
      const path = join(dir, "system-prompt.txt");
      await writeFile(path, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
      await chmod(path, 0o600);
      return { path, remove };
    } catch (error) {
      await remove();
      throw error;
    }
  },
};
