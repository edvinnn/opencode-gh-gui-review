import fs from "node:fs"
import path from "node:path"
import vm from "node:vm"

/** Loads a CommonJS plugin file in tests even though the package is "type": "module". */
export function loadCjs<T = any>(relativeFile: string, mocks: Record<string, any> = {}): T {
  const cache = new Map<string, { exports: any }>()

  function load(filename: string): any {
    const absolute = path.resolve(filename)
    const cached = cache.get(absolute)
    if (cached) return cached.exports

    const mod = { exports: {} as any }
    cache.set(absolute, mod)
    const code = fs.readFileSync(absolute, "utf8")
    const wrapper = vm.runInThisContext(
      `(function (require, module, exports, __filename, __dirname) {${code}\n})`,
      { filename: absolute },
    )
    const localRequire = (specifier: string) => {
      if (Object.prototype.hasOwnProperty.call(mocks, specifier)) return mocks[specifier]
      if (!specifier.startsWith(".")) throw new Error(`Unsupported test require: ${specifier}`)
      const target = specifier.endsWith(".js") ? specifier : `${specifier}.js`
      return load(path.resolve(path.dirname(absolute), target))
    }
    wrapper(localRequire, mod, mod.exports, absolute, path.dirname(absolute))
    return mod.exports
  }

  return load(relativeFile) as T
}
