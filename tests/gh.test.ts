import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { GhCommandError, nodeGhRunner, runGh, validateCwd } from "../src/server/gh"

const tempDirs: string[] = []

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-review-gh-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const canTestPermissions = process.platform !== "win32" && (typeof process.getuid !== "function" || process.getuid() !== 0)
const itPermissions = canTestPermissions ? it : it.skip
const itPosix = process.platform === "win32" ? it.skip : it

describe("validateCwd", () => {
  it("detects missing, non-directory, and valid directories", () => {
    const base = tempDir()
    const file = path.join(base, "file.txt")
    fs.writeFileSync(file, "x")

    expect(validateCwd(path.join(base, "missing"))).toBe("missing")
    expect(validateCwd(file)).toBe("not-directory")
    expect(validateCwd(path.join(file, "child"))).toBe("not-directory")
    expect(validateCwd(base)).toBeNull()
  })

  itPermissions("detects an unreadable directory", () => {
    const base = tempDir()
    const locked = path.join(base, "locked")
    fs.mkdirSync(locked)
    fs.chmodSync(locked, 0o000)
    try {
      expect(validateCwd(locked)).toBe("unreadable")
    } finally {
      fs.chmodSync(locked, 0o700)
    }
  })
})

describe("nodeGhRunner directory validation", () => {
  it("returns a directory error for a missing cwd instead of spawning gh", async () => {
    const missing = path.join(tempDir(), "missing")
    const result = await nodeGhRunner.run(["pr", "view"], { cwd: missing })
    expect(result).toMatchObject({
      cwd: missing,
      cwdError: "missing",
      spawnError: "ENOENT",
      spawnErrorSyscall: "chdir",
      spawnErrorPath: missing,
    })

    const error = await runGh(nodeGhRunner, ["pr", "view"], { cwd: missing }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(GhCommandError)
    expect(error).toMatchObject({ code: "invalid-directory" })
    if (!(error instanceof GhCommandError)) return
    expect(error.message).toContain("does not exist")
    expect(error.message).toContain(missing)
    expect(error.message).not.toContain("GitHub CLI")
    expect(error.hint).toContain("directory")
  })

  it("returns a directory error when cwd is a file", async () => {
    const base = tempDir()
    const file = path.join(base, "not-a-directory")
    fs.writeFileSync(file, "x")

    const result = await nodeGhRunner.run(["pr", "view"], { cwd: file })
    expect(result).toMatchObject({
      cwd: file,
      cwdError: "not-directory",
      spawnError: "ENOTDIR",
      spawnErrorSyscall: "chdir",
    })

    await expect(runGh(nodeGhRunner, ["pr", "view"], { cwd: file })).rejects.toMatchObject({
      code: "invalid-directory",
      message: expect.stringContaining("not a directory"),
    })
  })

  itPermissions("returns a directory error when cwd is unreadable", async () => {
    const base = tempDir()
    const locked = path.join(base, "locked")
    fs.mkdirSync(locked)
    fs.chmodSync(locked, 0o000)
    try {
      const result = await nodeGhRunner.run(["pr", "view"], { cwd: locked })
      expect(result).toMatchObject({
        cwd: locked,
        cwdError: "unreadable",
        spawnError: "EACCES",
        spawnErrorSyscall: "chdir",
      })
      await expect(runGh(nodeGhRunner, ["pr", "view"], { cwd: locked })).rejects.toMatchObject({
        code: "invalid-directory",
        message: expect.stringContaining("not readable"),
      })
    } finally {
      fs.chmodSync(locked, 0o700)
    }
  })
})

describe("nodeGhRunner missing gh classification", () => {
  itPosix("reports gh-missing when gh is absent from PATH in a valid directory", async () => {
    const cwd = tempDir()
    const emptyPath = path.join(cwd, "empty-path")
    fs.mkdirSync(emptyPath)
    const originalPath = process.env.PATH
    process.env.PATH = emptyPath
    try {
      const result = await nodeGhRunner.run(["--version"], { cwd })
      expect(result.spawnError).toBe("ENOENT")
      expect(result.cwdError).toBeUndefined()
      await expect(runGh(nodeGhRunner, ["--version"], { cwd })).rejects.toMatchObject({
        code: "gh-missing",
        message: expect.stringContaining("GitHub CLI"),
      })
    } finally {
      if (originalPath === undefined) delete process.env.PATH
      else process.env.PATH = originalPath
    }
  })
})
