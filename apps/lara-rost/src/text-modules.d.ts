/** Files imported with { type: "text" } arrive as their text (Bun). */
declare module "*.css" {
  const text: string;
  export default text;
}
declare module "*.svg" {
  const text: string;
  export default text;
}
