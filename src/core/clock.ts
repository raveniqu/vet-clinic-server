export type Clock = {
	now(): Date
}

const BANGKOK_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
	timeZone: "Asia/Bangkok",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
})

export function toBangkokDateParts(date: Date): {
	readonly isoDate: string
	readonly compactDate: string
	readonly yearMonth: string
	readonly monthStartIso: string
} {
	const parts = BANGKOK_DATE_FORMATTER.formatToParts(date)
	const year = parts.find((p) => p.type === "year")?.value ?? ""
	const month = parts.find((p) => p.type === "month")?.value ?? ""
	const day = parts.find((p) => p.type === "day")?.value ?? ""
	return {
		isoDate: `${year}-${month}-${day}`,
		compactDate: `${year}${month}${day}`,
		yearMonth: `${year}${month}`,
		monthStartIso: `${year}-${month}-01`,
	}
}
