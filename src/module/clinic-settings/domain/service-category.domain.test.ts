import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import { ServiceCategory, type ServiceCategoryDbSnapshot } from "./service-category.domain"

function makeRootSnapshot(overrides?: Partial<ServiceCategoryDbSnapshot>): ServiceCategoryDbSnapshot {
	return {
		id: 1,
		code: "CONSULTATION",
		name: "บริการตรวจและให้คำปรึกษา",
		description: "ตรวจอาการเจ็บป่วยทั่วไป",
		parentCategoryId: null,
		isCustom: false,
		isActive: true,
		displayOrder: 10,
		...overrides,
	}
}

function makeCustomSnapshot(overrides?: Partial<ServiceCategoryDbSnapshot>): ServiceCategoryDbSnapshot {
	return {
		id: 20,
		code: null,
		name: "ตรวจสุขภาพแมวสูงวัย",
		description: "โปรแกรมสำหรับแมวอายุ 7 ปีขึ้นไป",
		parentCategoryId: 2,
		isCustom: true,
		isActive: true,
		displayOrder: 25,
		...overrides,
	}
}

describe("ServiceCategory", () => {
	describe("validateCreate", () => {
		describe("Happy cases", () => {
			test("applies domain defaults and trims name/description", () => {
				const result = ServiceCategory.validateCreate({
					name: "  คลินิกโรคผิวหนัง  ",
					description: "  ตรวจเช็คราและภูมิแพ้  ",
					parentCategoryId: 1,
				})

				expect(result.isOk()).toBe(true)
				if (result.isErr()) {
					return
				}
				expect(result.value).toEqual({
					name: "คลินิกโรคผิวหนัง",
					description: "ตรวจเช็คราและภูมิแพ้",
					parentCategoryId: 1,
					isCustom: true,
					isActive: true,
					displayOrder: 0,
				})
			})

			test("coerces blank description to null and preserves explicit optional values", () => {
				const result = ServiceCategory.validateCreate({
					name: "กายภาพบำบัด",
					description: "   ",
					parentCategoryId: 4,
					displayOrder: 32767,
					isActive: false,
				})

				expect(result.isOk()).toBe(true)
				if (result.isErr()) {
					return
				}
				expect(result.value).toEqual({
					name: "กายภาพบำบัด",
					description: null,
					parentCategoryId: 4,
					isCustom: true,
					isActive: false,
					displayOrder: 32767,
				})
			})

			test("accepts omitted and null description", () => {
				const omitted = ServiceCategory.validateCreate({ name: "A", parentCategoryId: 1 })
				const explicitNull = ServiceCategory.validateCreate({ name: "B", description: null, parentCategoryId: 1 })

				expect(omitted.isOk() && omitted.value.description).toBeNull()
				expect(explicitNull.isOk() && explicitNull.value.description).toBeNull()
			})
		})

		describe("Unhappy cases", () => {
			test("rejects blank or whitespace-only name", () => {
				for (const name of ["", "   ", "\t\n"]) {
					const result = ServiceCategory.validateCreate({ name: name, parentCategoryId: 1 })
					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
						expect(result.error.message).toBe("Field 'name' cannot be blank.")
					}
				}
			})

			test("rejects name longer than 150 characters", () => {
				const result = ServiceCategory.validateCreate({ name: "a".repeat(151), parentCategoryId: 1 })
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Field 'name' must be at most 150 characters.")
				}
			})

			test("rejects description longer than 500 characters", () => {
				const result = ServiceCategory.validateCreate({ name: "Valid", description: "d".repeat(501), parentCategoryId: 1 })
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Field 'description' must be at most 500 characters.")
				}
			})

			test("rejects invalid parentCategoryId", () => {
				for (const badId of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
					const result = ServiceCategory.validateCreate({ name: "Valid", parentCategoryId: badId })
					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
						expect(result.error.message).toBe("Field 'parent_category_id' must be a positive safe integer.")
					}
				}
			})

			test("rejects displayOrder outside 0..32767 or non-integer", () => {
				for (const badOrder of [-1, 32768, 1.5, Number.NaN]) {
					const result = ServiceCategory.validateCreate({ name: "Valid", parentCategoryId: 1, displayOrder: badOrder })
					expect(result.isErr()).toBe(true)
					if (result.isErr()) {
						expect(result.error).toBeInstanceOf(DomainValidationError)
						expect(result.error.message).toBe("Field 'display_order' must be an integer between 0 and 32767.")
					}
				}
			})
		})
	})

	describe("validateParentForCreate", () => {
		describe("Happy cases", () => {
			test("allows standard root category as parent", () => {
				const result = ServiceCategory.validateParentForCreate(makeRootSnapshot())
				expect(result.isOk()).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects custom subcategory as parent", () => {
				const result = ServiceCategory.validateParentForCreate(makeCustomSnapshot())
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Parent category must be a standard root category.")
				}
			})

			test("rejects non-root snapshot even if isCustom is false", () => {
				const result = ServiceCategory.validateParentForCreate(makeRootSnapshot({ parentCategoryId: 9 }))
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Parent category must be a standard root category.")
				}
			})
		})
	})

	describe("validateUpdate & validateUpdateAgainstParent", () => {
		describe("Happy cases", () => {
			test("allows editing name, description, and displayOrder on standard root with null parent and isActive true", () => {
				const root = ServiceCategory.fromServiceCategoryDb(makeRootSnapshot())
				const validated = ServiceCategory.validateUpdate({
					name: "  ตรวจทั่วไปและปรึกษา  ",
					description: "   ",
					parentCategoryId: null,
					displayOrder: 15,
					isActive: true,
				})
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const parentCheck = root.validateUpdateAgainstParent(validated.value, null)
				expect(parentCheck.isOk()).toBe(true)
				expect(validated.value.description).toBeNull()
			})

			test("allows custom subcategory reparenting to standard root and deactivating", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot())
				const validated = ServiceCategory.validateUpdate({
					name: "ตรวจสุขภาพแมวสูงวัย",
					description: null,
					parentCategoryId: 1,
					displayOrder: 30,
					isActive: false,
				})
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const parentCheck = custom.validateUpdateAgainstParent(validated.value, makeRootSnapshot({ id: 1 }))
				expect(parentCheck.isOk()).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects setting parentCategoryId on standard root", () => {
				const root = ServiceCategory.fromServiceCategoryDb(makeRootSnapshot())
				const validated = ServiceCategory.validateUpdate({
					name: root.name,
					description: root.description,
					parentCategoryId: 2,
					displayOrder: root.displayOrder,
					isActive: true,
				})
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const result = root.validateUpdateAgainstParent(validated.value, makeRootSnapshot({ id: 2 }))
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Standard root category cannot have a parent category.")
				}
			})

			test("rejects deactivating standard root", () => {
				const root = ServiceCategory.fromServiceCategoryDb(makeRootSnapshot())
				const validated = ServiceCategory.validateUpdate({
					name: root.name,
					description: root.description,
					parentCategoryId: null,
					displayOrder: root.displayOrder,
					isActive: false,
				})
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const result = root.validateUpdateAgainstParent(validated.value, null)
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Standard root category cannot be deactivated.")
				}
			})

			test("rejects null parentCategoryId on custom subcategory", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot())
				const validated = ServiceCategory.validateUpdate({
					name: custom.name,
					description: custom.description,
					parentCategoryId: null,
					displayOrder: custom.displayOrder,
					isActive: true,
				})
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const result = custom.validateUpdateAgainstParent(validated.value, null)
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Custom service category must specify a parent standard root category.")
				}
			})

			test("rejects self-parent on custom subcategory", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot({ id: 20 }))
				const validated = ServiceCategory.validateUpdate({
					name: custom.name,
					description: custom.description,
					parentCategoryId: 20,
					displayOrder: custom.displayOrder,
					isActive: true,
				})
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const result = custom.validateUpdateAgainstParent(validated.value, makeCustomSnapshot({ id: 20 }))
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Service category cannot be its own parent.")
				}
			})

			test("rejects custom subcategory as parent when reparenting", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot({ id: 20 }))
				const validated = ServiceCategory.validateUpdate({
					name: custom.name,
					description: custom.description,
					parentCategoryId: 21,
					displayOrder: custom.displayOrder,
					isActive: true,
				})
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const result = custom.validateUpdateAgainstParent(validated.value, makeCustomSnapshot({ id: 21 }))
				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
					expect(result.error.message).toBe("Parent category must be a standard root category.")
				}
			})
		})
	})

	describe("planUpdate", () => {
		describe("Happy cases", () => {
			test("returns hasChanges false when normalized values match snapshot", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot())
				const plan = custom.planUpdate({
					name: custom.name,
					description: custom.description,
					parentCategoryId: custom.parentCategoryId,
					displayOrder: custom.displayOrder,
					isActive: custom.isActive,
				})

				expect(plan).toEqual({ hasChanges: false, changes: {} })
			})

			test("returns only changed fields", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot())
				const plan = custom.planUpdate({
					name: custom.name,
					description: null,
					parentCategoryId: 1,
					displayOrder: custom.displayOrder,
					isActive: false,
				})

				expect(plan).toEqual({
					hasChanges: true,
					changes: {
						description: null,
						parentCategoryId: 1,
						isActive: false,
					},
				})
			})
		})
	})
})
