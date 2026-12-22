/** Images are inlined as data URIs, so that apps need no asset pipeline for them. */
declare module "*.webp" {
  const url: string;
  export default url;
}

declare module "*.svg" {
  const url: string;
  export default url;
}
