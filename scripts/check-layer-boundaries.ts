import { Glob } from "bun"

type Violation = {
	readonly file: string
	readonly line: number
	readonly rule: string
}

const IMPORT_PATTERN = /^\s*import\s+(?:type\s+)?(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/

function isForbiddenFrameworkImport(specifier: string, forbidden: readonly string[]): boolean {
	for (const pkg of forbidden) {
		if (specifier === pkg || specifier.startsWith(`${pkg}/`)) {
			return true
		}
	}
	return false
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
		const content = await Bun.file(file).text()
		const lines = content.split("\n")
		const isTestFile = file.endsWith(".test.ts")
		const isCoreOrDomain = file.startsWith("src/core/") || /^src\/module\/[^/]+\/domain\//.test(file)
		const isUseCaseOrRoutes = /^src\/module\/[^/]+\/use-case\//.test(file) || /^src\/module\/[^/]+\/routes(?:\.ts|\/.*\.ts)$/.test(file)
		const allowProcessEnv = isTestFile || file === "src/shared/config/env.ts" || file === "src/index.ts"

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i] ?? ""
			const lineNum = i + 1
			const importMatch = line.match(IMPORT_PATTERN)

			if (importMatch !== null) {
				const specifier = importMatch[1] ?? ""
				if (specifier.startsWith("../..")) {
					violations.push({
						file: file,
						line: lineNum,
						rule: `Deep relative import "${specifier}" is forbidden; use "src/..." alias`,
					})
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
