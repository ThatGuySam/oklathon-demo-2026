// @env bun

import { afterEach, describe, expect, it } from "bun:test"
import { createHash } from "node:crypto"
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import {
  atomicWrite,
  loadJson,
  ROOT,
  renderInitialization,
  slugify,
  verifyRepository,
} from "../scripts/project-starter"

type CliResult = {
  exitCode: number
  stdout: string
  stderr: string
}

type RulesetRecipe = {
  rules: {
    type: string
  }[]
}

type BaselineManifest = {
  manual_reconcile?: string[]
  owned_paths: {
    path: string
  }[]
}

// Init, profile, and baseline mechanics run against the uninitialized
// template. A generated project cannot re-run init, so it skips them.
const isTemplate = !loadJson<{ initialized: boolean }>(join(ROOT, ".starter", "project.json"))
  .initialized
const templateIt = it.skipIf(!isTemplate)

const temporaryDirectories: string[] = []

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix))
  temporaryDirectories.push(directory)
  return directory
}

// Copy only what the starter tracks. A generated project can hold gigabytes of
// its own data, and none of it affects these checks.
function copyRepository(parent: string, name: string): string {
  const target = join(parent, name)
  const manifest = JSON.parse(readFileSync(join(ROOT, ".starter", "baseline.json"), "utf8")) as {
    tracked_roots: string[]
  }
  const roots = new Set([".starter", ...manifest.tracked_roots.map((root) => root.split("/")[0])])
  cpSync(ROOT, target, {
    recursive: true,
    filter: (source) => {
      const parts = source
        .slice(ROOT.length)
        .replace(/^[/\\]/, "")
        .split(/[/\\]/)
      if (!parts[0]) return true
      return (
        roots.has(parts[0]) &&
        !parts.some((part) => [".git", "__pycache__", "node_modules"].includes(part))
      )
    },
  })
  return target
}

function cli(repository: string, ...arguments_: string[]): CliResult {
  const result = Bun.spawnSync(["bun", "scripts/project-starter.ts", ...arguments_], {
    cwd: repository,
    stdout: "pipe",
    stderr: "pipe",
  })
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

function requiredChange(changes: Map<string, string>, path: string): string {
  const content = changes.get(path)
  if (content === undefined) throw new Error(`expected generated change for ${path}`)
  return content
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe("project starter", () => {
  it("slugifies names deterministically", () => {
    expect(slugify("Sam's WordPress Lab")).toBe("sam-s-wordpress-lab")
  })

  it("rejects empty slugs", () => {
    expect(() => slugify("---")).toThrow()
  })

  templateIt("renders initialization tokens and removes the starter section", () => {
    const changes = renderInitialization("Example Project", "A clearly labeled test project.")
    const readme = requiredChange(changes, join(ROOT, "README.md"))
    const contract = requiredChange(changes, join(ROOT, "PROJECT.md"))
    const config = JSON.parse(requiredChange(changes, join(ROOT, ".starter", "project.json")))

    expect(readme).not.toContain("__PROJECT_")
    expect(readme).not.toContain("STARTER_ONLY_")
    expect(contract).not.toContain("__PROJECT_")
    expect(config.initialized).toBe(true)
    expect(config.slug).toBe("example-project")
  })

  it("atomically replaces complete content", () => {
    const directory = temporaryDirectory("project-starter-atomic-")
    const target = join(directory, "nested", "file.txt")
    atomicWrite(target, "first\n")
    atomicWrite(target, "second\n")
    expect(readFileSync(target, "utf8")).toBe("second\n")
  })

  it("keeps the ruleset compatible with direct pushes to main", () => {
    const recipe = loadJson<RulesetRecipe>(join(ROOT, ".github", "rulesets", "main.json"))
    const types = recipe.rules.map((rule) => rule.type).toSorted()
    expect(types).toEqual(["deletion", "non_fast_forward"])
  })

  it("fails when AGENTS.md outgrows its line budget", () => {
    const repository = copyRepository(temporaryDirectory("project-starter-budget-"), "project")
    const path = join(repository, "AGENTS.md")
    writeFileSync(path, `${readFileSync(path, "utf8")}${"- filler rule\n".repeat(200)}`)
    const verified = cli(repository, "verify")
    expect(verified.exitCode).toBe(1)
    expect(verified.stdout + verified.stderr).toContain("the budget is 200")
  })

  it("fails when a bunfig.toml drops the release-age delay", () => {
    const repository = copyRepository(temporaryDirectory("project-starter-age-"), "project")
    const path = join(repository, "bunfig.toml")
    writeFileSync(path, readFileSync(path, "utf8").replace("604800", "60"))
    const verified = cli(repository, "verify")
    expect(verified.exitCode).toBe(1)
    expect(verified.stdout + verified.stderr).toContain("minimumReleaseAge")
  })

  it("keeps the repository contract structurally valid", () => {
    expect(verifyRepository().errors).toEqual([])
  })

  templateIt("applies every profile idempotently after initialization", () => {
    const parent = temporaryDirectory("project-starter-profiles-")
    const repository = copyRepository(parent, "project")
    const initialized = cli(
      repository,
      "init",
      "apply",
      "--name",
      "Profile Test",
      "--description",
      "A generated test repository.",
    )
    expect(initialized.exitCode, initialized.stderr).toBe(0)

    const profileNames = Array.from(
      new Bun.Glob("*/profile.json").scanSync({
        cwd: join(repository, "profiles"),
        onlyFiles: true,
      }),
      (path) => dirname(path),
    ).toSorted()
    const applied = cli(repository, "profile", "apply", ...profileNames)
    expect(applied.exitCode, applied.stderr).toBe(0)
    const repeated = cli(repository, "profile", "apply", ...profileNames)
    expect(repeated.exitCode, repeated.stderr).toBe(0)
    const verified = cli(repository, "verify")
    expect(verified.exitCode, verified.stderr).toBe(0)

    const config = JSON.parse(readFileSync(join(repository, ".starter", "project.json"), "utf8"))
    expect(config.profiles).toEqual(profileNames)
    const wrangler = readFileSync(join(repository, "wrangler.jsonc"), "utf8")
    expect(wrangler).toContain('"name": "profile-test"')
    expect(wrangler).not.toContain("__TODAY__")
    expect(statSync(join(repository, "scripts", "wordpress-verify.sh")).mode & 0o111).not.toBe(0)
    expect(readFileSync(join(repository, "bunfig.toml"), "utf8")).toContain("globalStore = true")
    expect(readFileSync(join(repository, "packages", "library", "bunfig.toml"), "utf8")).toContain(
      "globalStore = true",
    )

    const wordpress = Bun.spawnSync(["bash", "scripts/wordpress-verify.sh"], {
      cwd: repository,
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(wordpress.exitCode, wordpress.stderr.toString()).toBe(0)

    const inputBytes = Buffer.from("project-starter synthetic unit-test input")
    const now = new Date().toISOString()
    const ledger = {
      schema_version: 1,
      run_id: "unit-test-run",
      job: "unit-test",
      status: "succeeded",
      started_at: now,
      completed_at: now,
      idempotency_key: "unit-test",
      inputs: [
        {
          source: "synthetic-unit-test",
          retrieved_at: now,
          content_sha256: createHash("sha256").update(inputBytes).digest("hex"),
        },
      ],
      publication: {
        status: "not-attempted",
      },
    }
    const ledgerPath = join(repository, ".starter", "tmp", "unit-test-ledger.json")
    mkdirSync(dirname(ledgerPath), { recursive: true })
    writeFileSync(ledgerPath, JSON.stringify(ledger), "utf8")
    const ledgerCheck = Bun.spawnSync(["python3", "scripts/validate-run-ledger.py", ledgerPath], {
      cwd: repository,
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(ledgerCheck.exitCode, ledgerCheck.stderr.toString()).toBe(0)
  })

  templateIt("refuses a different existing profile file", () => {
    const parent = temporaryDirectory("project-starter-conflict-")
    const repository = copyRepository(parent, "project")
    const initialized = cli(
      repository,
      "init",
      "apply",
      "--name",
      "Conflict Test",
      "--description",
      "A generated test repository.",
    )
    expect(initialized.exitCode, initialized.stderr).toBe(0)
    const packagePath = join(repository, "package.json")
    writeFileSync(packagePath, '{"private": false}\n', "utf8")

    const applied = cli(repository, "profile", "apply", "bun-typescript")
    expect(applied.exitCode).not.toBe(0)
    expect(readFileSync(packagePath, "utf8")).toBe('{"private": false}\n')
  })

  templateIt("updates safe baseline files and preserves merge conflicts", () => {
    const parent = temporaryDirectory("project-starter-baseline-")
    const local = copyRepository(parent, "local")
    const source = copyRepository(parent, "source")
    const initialized = cli(
      local,
      "init",
      "apply",
      "--name",
      "Baseline Test",
      "--description",
      "A generated test repository.",
    )
    expect(initialized.exitCode, initialized.stderr).toBe(0)

    const managed = join(source, "docs", "templates", "research.md")
    writeFileSync(managed, `${readFileSync(managed, "utf8")}\nSource update.\n`, "utf8")
    const sourceReadme = join(source, "README.md")
    writeFileSync(
      sourceReadme,
      `${readFileSync(sourceReadme, "utf8")}\nSource README update.\n`,
      "utf8",
    )
    const refreshed = cli(source, "baseline-refresh", "apply", "--source-revision", "test-source")
    expect(refreshed.exitCode, refreshed.stderr).toBe(0)

    const applied = cli(local, "baseline", "apply", "--source", source)
    expect(applied.exitCode, applied.stderr).toBe(0)
    expect(readFileSync(join(local, "docs", "templates", "research.md"), "utf8")).toContain(
      "Source update.",
    )
    expect(readFileSync(join(local, "README.md"), "utf8")).not.toContain("Source README update.")
    const manifest = JSON.parse(
      readFileSync(join(local, ".starter", "baseline.json"), "utf8"),
    ) as BaselineManifest
    expect(manifest.manual_reconcile).toContain("README.md")
  })

  it("excludes generated files from baseline refresh", () => {
    const parent = temporaryDirectory("project-starter-generated-")
    const repository = copyRepository(parent, "project")
    const cache = join(repository, "scripts", "__pycache__")
    mkdirSync(cache)
    writeFileSync(join(cache, "generated.pyc"), "not repository source")

    const refreshed = cli(repository, "baseline-refresh", "apply")
    expect(refreshed.exitCode, refreshed.stderr).toBe(0)
    const manifest = JSON.parse(
      readFileSync(join(repository, ".starter", "baseline.json"), "utf8"),
    ) as BaselineManifest
    const owned = new Set(manifest.owned_paths.map((entry) => entry.path))
    expect(owned.has("scripts/__pycache__/generated.pyc")).toBe(false)
  })
})
