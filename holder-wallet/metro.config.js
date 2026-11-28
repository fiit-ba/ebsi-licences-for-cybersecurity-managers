// Expo's Metro configuration, with one change to module resolution.
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)

// multiformats and @noble/hashes list their subpaths twice: in a "browser" map and in "exports".
// Metro applies the "browser" map first, so `multiformats/bases/base58` becomes the file path
// `multiformats/cjs/src/bases/base58.js`, which "exports" does not list; Metro then warns
// ("Attempted to import the module … which is not listed in the exports") and falls back to the
// same file. Resolving these two packages through "exports" alone reaches the same files directly.
const exportsOnly = ['multiformats/', '@noble/hashes/']

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (exportsOnly.some((prefix) => moduleName.startsWith(prefix)))
    return context.resolveRequest(
      { ...context, mainFields: context.mainFields.filter((field) => field !== 'browser') },
      moduleName,
      platform,
    )
  return context.resolveRequest(context, moduleName, platform)
}

module.exports = config
