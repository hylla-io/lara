/**
 * lara-applet: packs the page into an offline bundle for a host that opens applets from
 * applet://<name>/, checks such a bundle, and describes the host's appletHost.
 */
export { DEFAULT_MAX_BYTES, describeRef, PackError, type Plan, type PlanOptions, planBundle } from "./bundle.ts";
export { contentType } from "./content-type.ts";
export {
  AppletRuleError,
  BUSY_WORDS,
  createFakeHost,
  type FakeHost,
  type FakeServer,
  NOT_TEXT_WORDS,
  type PassedRequest,
  requestMethodProblem,
  requestPathProblem,
  TOO_LARGE_WORDS,
  UNREACHABLE_WORDS,
} from "./fake-host.ts";
export {
  API_PREFIX,
  type BundleFile,
  type BundleManifest,
  decodeManifest,
  encodeManifest,
  ENTRY,
  FormatError,
  MANIFEST_FILE,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_TOTAL_BYTES,
  mediaTypeProblem,
  versionProblem,
} from "./host-format.ts";
export * from "./host.ts";
export { NAME_RULE, nameProblem } from "./name.ts";
export { bareOrigin, type OriginCheck } from "./origin.ts";
export { checkOutPlace, type GitAnswer, type GitRunner, type OutCheck } from "./out-place.ts";
export { pack, type PackOptions, type PackResult, type PackSource, readSite, type SiteBuild } from "./pack.ts";
export { type Has, NAMESPACE_NAMES, type NetworkRef, type RefKind, scanBundle, scanFile, type ScanResult, targetProblem } from "./scan.ts";
export { verify, verifyFiles, type VerifyOptions, type VerifyResult } from "./verify.ts";
