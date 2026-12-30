// jsdom is optional at runtime. The test runner skips the UI suite when it is absent;
// this declaration allows TypeScript to check the shim without forcing a runtime dependency.
declare module "jsdom" {
  export const JSDOM: new (html?: string, options?: Record<string, unknown>) => {
    window: any;
  };
}
