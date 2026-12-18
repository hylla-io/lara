/**
 * lara-applet: packs the page into an offline bundle for a host that opens applets from
 * applet://<name>/, checks such a bundle, and describes the host's appletHost.
 */
export { DEFAULT_MAX_BYTES, describeRef, PackError, type Plan, type PlanOptions, planBundle } from "./bundle.ts";
export { contentType } from "./content-type.ts";
export { AppletRuleError, createFakeHost, type FakeHost, type FakeServer, type PassedRequest, requestPathProblem } from "./fake-host.ts";
export {
  API_PREFIX,
  type BundleFile,
  type BundleManifest,
  decodeManifest,
  encodeManifest,
  FormatError,
  MANIFEST_FILE,
  versionProblem,
} from "./host-format.ts";
export * from "./host.ts";
export { NAME_RULE, nameProblem } from "./name.ts";
export { bareOrigin, type OriginCheck } from "./origin.ts";
export { checkOutPlace, type GitAnswer, type GitRunner, type OutCheck } from "./out-place.ts";
export { pack, type PackOptions, type PackResult, type PackSource, readSite, type SiteBuild } from "./pack.ts";
export { type Has, NAMESPACE_NAMES, type NetworkRef, type RefKind, scanBundle, scanFile, type ScanResult, targetProblem } from "./scan.ts";
export { verify, verifyFiles, type VerifyOptions, type VerifyResult } from "./verify.ts";
