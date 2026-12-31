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
const REQUEST_SCHEMA_DECL_PATTERN = /(?:export\s+)?const\s+([A-Za-z0-9_]+(?:Body|Query|Input)Schema)\s*=/g
const T_OBJECT_PATTERN = /\bt\.Object\s*\(/g
const T_INTEGER_PATTERN = /\bt\.Integer\s*\(/g

function lineNumberAt(text: string, index: number): number {
	let line = 1
	for (let i = 0; i < index; i++) {
		if (text.charCodeAt(i) === 10) {
			line++
		}
	}
	return line
}

function skipStringOrComment(text: string, index: number): number {
	const ch = text[index]
	const next = text[index + 1]

	if (ch === "/" && next === "/") {
		let i = index + 2
		while (i < text.length && text[i] !== "\n") {
			i++
		}
		return i
	}

	if (ch === "/" && next === "*") {
		let i = index + 2
		while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
			i++
		}
		return Math.min(text.length, i + 2)
	}

	if (ch === '"' || ch === "'" || ch === "`") {
		const quote = ch
		let i = index + 1
		while (i < text.length) {
			if (text[i] === "\\") {
				i += 2
				continue
			}
			if (text[i] === quote) {
				return i + 1
			}
			i++
		}
		return text.length
	}

	return index
}

function maskStringsAndComments(text: string): string {
	let out = ""
	let i = 0
	while (i < text.length) {
		const nextIdx = skipStringOrComment(text, i)
		if (nextIdx > i) {
			for (let j = i; j < nextIdx; j++) {
				out += text[j] === "\n" ? "\n" : " "
			}
			i = nextIdx
		} else {
			out += text[i]
			i++
		}
	}
	return out
}

function findMatchingParen(text: string, openIndex: number): number {
	let depth = 0
	let i = openIndex
	while (i < text.length) {
		const nextIdx = skipStringOrComment(text, i)
		if (nextIdx > i) {
			i = nextIdx
			continue
		}
		const ch = text[i]
		if (ch === "(") {
			depth++
		} else if (ch === ")") {
			depth--
			if (depth === 0) {
				return i
			}
		}
		i++
	}
	return -1
}

function findSecondArgSlice(text: string, openIndex: number, closeIndex: number): string {
	let depth = 0
	let i = openIndex
	while (i <= closeIndex) {
		const nextIdx = skipStringOrComment(text, i)
		if (nextIdx > i) {
			i = nextIdx
			continue
		}
		const ch = text[i]
		if (ch === "(" || ch === "{" || ch === "[") {
			depth++
		} else if (ch === ")" || ch === "}" || ch === "]") {
			depth--
		} else if (ch === "," && depth === 1) {
			return text.slice(i + 1, closeIndex)
		}
		i++
	}
	return ""
}

function extractDeclarationRange(content: string, startIndex: number): { start: number; end: number } | null {
	let parenDepth = 0
	let braceDepth = 0
	let bracketDepth = 0
	let hasToken = false
	let i = startIndex

	while (i < content.length) {
		const nextIdx = skipStringOrComment(content, i)
		if (nextIdx > i) {
			i = nextIdx
			continue
		}
		const ch = content[i]
		if (ch === "(") {
			parenDepth++
			hasToken = true
		} else if (ch === ")") {
			parenDepth--
		} else if (ch === "{") {
			braceDepth++
			hasToken = true
		} else if (ch === "}") {
			braceDepth--
		} else if (ch === "[") {
			bracketDepth++
			hasToken = true
		} else if (ch === "]") {
			bracketDepth--
		} else if (ch === ";" && hasToken && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
			return { start: startIndex, end: i }
		} else if (ch === "\n" && hasToken && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
			return { start: startIndex, end: i }
		} else if (ch !== " " && ch !== "\t" && ch !== "\r" && ch !== "\n") {
			hasToken = true
		}
		i++
	}

	return hasToken ? { start: startIndex, end: content.length } : null
}

function checkRequestContractSchemas(file: string, content: string, violations: Violation[]): void {
	const masked = maskStringsAndComments(content)
	for (const declMatch of masked.matchAll(REQUEST_SCHEMA_DECL_PATTERN)) {
		const exprStart = declMatch.index + declMatch[0].length
		const range = extractDeclarationRange(content, exprStart)
		if (range === null) {
			continue
		}

		const blockMasked = masked.slice(range.start, range.end)
		for (const intMatch of blockMasked.matchAll(T_INTEGER_PATTERN)) {
			violations.push({
				file: file,
				line: lineNumberAt(content, range.start + intMatch.index),
				rule: "t.Integer() is forbidden in request Body/Query/Input schemas (Elysia 1.4 coerces numeric strings even with normalize: false); use t.Number({ ..., multipleOf: 1 })",
			})
		}

		for (const objMatch of blockMasked.matchAll(T_OBJECT_PATTERN)) {
			const absObjStart = range.start + objMatch.index
			const openIndex = content.indexOf("(", absObjStart)
			if (openIndex === -1 || openIndex >= range.end) {
				continue
			}
			const closeIndex = findMatchingParen(content, openIndex)
			if (closeIndex === -1) {
				continue
			}
			const secondArg = findSecondArgSlice(content, openIndex, closeIndex)
			if (!/\badditionalProperties\s*:\s*false\b/.test(maskStringsAndComments(secondArg))) {
				violations.push({
					file: file,
					line: lineNumberAt(content, absObjStart),
					rule: "t.Object() in request Body/Query/Input schemas must set { additionalProperties: false }",
				})
			}
		}
	}
}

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
		const isContractFile = !isTestFile && /^src\/module\/[^/]+\/contracts(?:\.ts|\/.*\.contracts\.ts)$/.test(file)
		const allowProcessEnv = isTestFile || file === "src/shared/config/env.ts" || file === "src/index.ts"
		const ownModule = file.match(MODULE_OWNER_PATTERN)?.[1] ?? null

		if (isContractFile) {
			checkRequestContractSchemas(file, content, violations)
		}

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
