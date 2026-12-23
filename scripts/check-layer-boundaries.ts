import { Glob } from "bun"

type Violation = {
	readonly file: string
	readonly line: number
	readonly rule: string
}

const IMPORT_FROM_PATTERN = /^\s*(?:(?:import|export)\s+(?:type\s+)?(?:[^"'`]*?\s+from\s+)?|\}\s*from\s+)["']([^"']+)["']/
const MODULE_ROOT_FACADE_PATTERN = /^src\/module\/[^/]+\/index\.ts$/
const MODULE_OWNER_PATTERN = /^src\/module\/([^/]+)\//
const MODULE_INTERNAL_SPECIFIER_PATTERN = /^src\/module\/([^/]+)\/.+/
const ELYSIA_CTOR_PATTERN = /\bnew\s+Elysia\s*\(/

function isForbiddenFrameworkImport(specifier: string, forbidden: readonly string[]): boolean {
	for (const pkg of forbidden) {
		if (specifier === pkg || specifier.startsWith(`${pkg}/`)) {
			return true
		}
	}
	return false
}

function hasNormalizeFalseInCtor(lines: readonly string[], startIndex: number): boolean {
	let depth = 0
	let started = false
	let snippet = ""

	for (let i = startIndex; i < lines.length; i++) {
		const line = lines[i] ?? ""
		const startCol = i === startIndex ? line.indexOf("new Elysia") : 0
		for (let j = Math.max(0, startCol); j < line.length; j++) {
			const ch = line[j]
			if (ch === "(") {
				depth++
				started = true
			} else if (ch === ")") {
				depth--
			}
			snippet += ch
			if (started && depth === 0) {
				return /\bnormalize\s*:\s*false\b/.test(snippet)
			}
		}
		snippet += "\n"
	}

	return /\bnormalize\s*:\s*false\b/.test(snippet)
}

async function main(): Promise<void> {
	const glob = new Glob("src/**/*.ts")
	const files: string[] = []
	for await (const path of glob.scan(".")) {
		if (path.startsWith("src/shared/db/generated/")) {
			continue
		}
		files.push(path)
	}
	files.sort()

	const violations: Violation[] = []

	for (const file of files) {
		if (file.endsWith("/index.ts") && file !== "src/index.ts" && !MODULE_ROOT_FACADE_PATTERN.test(file)) {
			violations.push({
				file: file,
				line: 1,
				rule: "Barrel index.ts in subfolders is forbidden; only src/index.ts and module root facades src/module/<feature>/index.ts are allowed",
			})
		}

		const content = await Bun.file(file).text()
		const lines = content.split("\n")
		const isTestFile = file.endsWith(".test.ts")
		const isCoreOrDomain = file.startsWith("src/core/") || /^src\/module\/[^/]+\/domain\//.test(file)
		const isRouteFile = !isTestFile && (file === "src/app.ts" || /^src\/module\/[^/]+\/routes(?:\.ts|\/.*\.ts)$/.test(file))
		const isUseCaseOrRoutes = /^src\/module\/[^/]+\/use-case\//.test(file) || /^src\/module\/[^/]+\/routes(?:\.ts|\/.*\.ts)$/.test(file)
		const allowProcessEnv = isTestFile || file === "src/shared/config/env.ts" || file === "src/index.ts"
		const ownModule = file.match(MODULE_OWNER_PATTERN)?.[1] ?? null

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i] ?? ""
			const lineNum = i + 1
			const importMatch = line.match(IMPORT_FROM_PATTERN)

			if (importMatch !== null) {
				const specifier = importMatch[1] ?? ""
				if (specifier.startsWith("../..")) {
					violations.push({
						file: file,
						line: lineNum,
						rule: `Deep relative import "${specifier}" is forbidden; use "src/..." alias`,
					})
				}

				const crossModuleMatch = specifier.match(MODULE_INTERNAL_SPECIFIER_PATTERN)
				if (crossModuleMatch !== null) {
					const targetModule = crossModuleMatch[1] ?? ""
					if (targetModule !== ownModule) {
						violations.push({
							file: file,
							line: lineNum,
							rule: `Cross-module internal import "${specifier}" is forbidden; import from "src/module/${targetModule}" facade instead`,
						})
					}
				}

				if (isCoreOrDomain && isForbiddenFrameworkImport(specifier, ["elysia", "@elysiajs", "kysely", "postgres"])) {
					violations.push({
						file: file,
						line: lineNum,
						rule: `Forbidden framework/DB import "${specifier}" in core/domain layer`,
					})
				}

				if (isUseCaseOrRoutes && isForbiddenFrameworkImport(specifier, ["kysely", "postgres"])) {
					violations.push({
						file: file,
						line: lineNum,
						rule: `Forbidden SQL/DB import "${specifier}" in use-case/routes layer`,
					})
				}
			}

			if (isRouteFile && ELYSIA_CTOR_PATTERN.test(line) && !hasNormalizeFalseInCtor(lines, i)) {
				violations.push({
					file: file,
					line: lineNum,
					rule: "Elysia app/route plugins must set normalize: false so additionalProperties: false strictly rejects unknown fields with 400",
				})
			}

			if (!allowProcessEnv && /\bprocess\.env\b/.test(line)) {
				violations.push({
					file: file,
					line: lineNum,
					rule: "Direct process.env access is only allowed in src/shared/config/env.ts and src/index.ts",
				})
			}

			if (!isTestFile && /\bsql\.raw\s*\(/.test(line)) {
				violations.push({
					file: file,
					line: lineNum,
					rule: "sql.raw() is banned outside tests",
				})
			}
		}
	}

	if (violations.length > 0) {
		for (const v of violations) {
			process.stderr.write(`${v.file}:${v.line}: ${v.rule}\n`)
		}
		process.exit(1)
	}

	process.stdout.write(`lint:boundaries passed (${files.length} files checked)\n`)
}

await main()
