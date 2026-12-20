/**
 * What a page's delete leaves behind, as plain data. A project is never left with no page: deleting
 * its last one makes one fresh, empty page in the same project. The page being shown, deleted,
 * gives way to the most recent other page of its project (else of any project), or to the fresh one.
 */
export interface PageStamp {
  readonly id: string;
  readonly updated: number;
  readonly created: number;
}

export type AfterDelete =
  /** Another page is shown: nothing to open. */
  | { readonly kind: "stay" }
  /** The page shown was deleted: open this one. */
  | { readonly kind: "open"; readonly id: string }
  /** The project's last page: make a fresh one there; open it when the page shown was the one deleted. */
  | { readonly kind: "fresh"; readonly open: boolean };

const recent = (a: PageStamp, b: PageStamp): number => b.updated - a.updated || b.created - a.created;

/**
 * After deleting `deleted`: `pages` are all the pages before it (it among them), `shown` the page on
 * screen, `sameProject` whether a page is in the deleted page's project.
 */
export function afterDelete(deleted: string, pages: readonly PageStamp[], shown: string, sameProject: (id: string) => boolean): AfterDelete {
  const left = pages.filter((p) => p.id !== deleted);
  const inProject = left.filter((p) => sameProject(p.id)).sort(recent);
  const leaving = deleted === shown;
  if (inProject.length === 0) return { kind: "fresh", open: leaving };
  if (!leaving) return { kind: "stay" };
  return { kind: "open", id: inProject[0]!.id };
}
