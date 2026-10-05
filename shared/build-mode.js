// The production branch pins this to production; explicit Deno launch modes
// also override it through /api/app-mode. Static previews remain development.
export const BUILD_MODE = 'development';
