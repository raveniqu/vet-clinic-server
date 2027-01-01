import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import {
	MAX_REORDERABLE_SERVICE_CATEGORIES,
	ServiceCategory,
	type ServiceCategoryDbSnapshot,
	type ServiceCategoryRecord,
	buildServiceCategoryTree,
} from "./service-category.domain"

function makeRootSnapshot(overrides?: Partial<ServiceCategoryDbSnapshot>): ServiceCategoryDbSnapshot {
	return {
		id: 1,
		code: "CONSULTATION",
		name: "บริการตรวจและให้คำปรึกษา",
		description: "ตรวจอาการเจ็บป่วยทั่วไป",
		parentCategoryId: null,
		isCustom: false,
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
				})
			})

			test("coerces blank description to null", () => {
				const result = ServiceCategory.validateCreate({
					name: "กายภาพบำบัด",
					description: "   ",
					parentCategoryId: 4,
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
		})
	})

	describe("computeNextSiblingDisplayOrder", () => {
		test("handles empty, normal step, near-cap +1, and cap overflow", () => {
			expect(ServiceCategory.computeNextSiblingDisplayOrder(null)._unsafeUnwrap()).toBe(10)
			expect(ServiceCategory.computeNextSiblingDisplayOrder(0)._unsafeUnwrap()).toBe(10)
			expect(ServiceCategory.computeNextSiblingDisplayOrder(20)._unsafeUnwrap()).toBe(30)
			expect(ServiceCategory.computeNextSiblingDisplayOrder(32757)._unsafeUnwrap()).toBe(32767)
			expect(ServiceCategory.computeNextSiblingDisplayOrder(32760)._unsafeUnwrap()).toBe(32761)
			expect(ServiceCategory.computeNextSiblingDisplayOrder(32766)._unsafeUnwrap()).toBe(32767)
			expect(ServiceCategory.computeNextSiblingDisplayOrder(32767)._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
		})
	})

	describe("validateReorder, validateReorderParent & planReorder", () => {
		test("validates reorder inputs and rejects empty, over-cap, non-positive, or duplicate IDs", () => {
			expect(ServiceCategory.validateReorder({ parentCategoryId: null, sortedIds: [2, 1] }).isOk()).toBe(true)
			expect(ServiceCategory.validateReorder({ parentCategoryId: 1, sortedIds: [20, 21] }).isOk()).toBe(true)
			expect(ServiceCategory.validateReorder({ parentCategoryId: 0, sortedIds: [1] })._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			expect(ServiceCategory.validateReorder({ parentCategoryId: null, sortedIds: [] })._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			expect(
				ServiceCategory.validateReorder({
					parentCategoryId: null,
					sortedIds: Array.from({ length: MAX_REORDERABLE_SERVICE_CATEGORIES + 1 }, (_, i) => i + 1),
				})._unsafeUnwrapErr()
			).toBeInstanceOf(DomainValidationError)
			expect(ServiceCategory.validateReorder({ parentCategoryId: null, sortedIds: [1, 1] })._unsafeUnwrapErr().message).toBe(
				"Field 'sorted_ids' must not contain duplicate IDs."
			)
			expect(ServiceCategory.validateReorder({ parentCategoryId: null, sortedIds: [0] })._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
		})

		test("validates reorder parent is a standard root", () => {
			expect(ServiceCategory.validateReorderParent(makeRootSnapshot()).isOk()).toBe(true)
			expect(ServiceCategory.validateReorderParent(makeCustomSnapshot())._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			expect(ServiceCategory.validateReorderParent(makeRootSnapshot({ parentCategoryId: 9 }))._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
		})

		test("plans only changed display orders and rejects wrong-parent, duplicate, or incomplete sibling sets", () => {
			const s1 = makeCustomSnapshot({ id: 10, displayOrder: 10 })
			const s2 = makeCustomSnapshot({ id: 20, displayOrder: 20 })
			const s3 = makeCustomSnapshot({ id: 30, displayOrder: 30 })

			expect(ServiceCategory.planReorder([10, 20, 30], [s1, s2, s3])._unsafeUnwrap()).toEqual([])
			expect(ServiceCategory.planReorder([10, 30, 20], [s1, s2, s3])._unsafeUnwrap()).toEqual([
				{ id: 30, displayOrder: 20 },
				{ id: 20, displayOrder: 30 },
			])
			expect(ServiceCategory.planReorder([10, 20], [s1, s2, s3])._unsafeUnwrapErr().message).toBe(
				"Field 'sorted_ids' must include all sibling categories under the target parent."
			)
			expect(ServiceCategory.planReorder([10, 20, 99], [s1, s2, s3])._unsafeUnwrapErr().message).toBe("All service category IDs must belong to the target parent.")
			expect(ServiceCategory.planReorder([10, 10, 20], [s1, s2, s3])._unsafeUnwrapErr().message).toBe("Field 'sorted_ids' must not contain duplicate IDs.")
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
			test("allows editing name and description on standard root with null parent", () => {
				const root = ServiceCategory.fromServiceCategoryDb(makeRootSnapshot())
				const validated = ServiceCategory.validateUpdate({
					name: "  ตรวจทั่วไปและปรึกษา  ",
					description: "   ",
					parentCategoryId: null,
				})
				expect(validated.isOk()).toBe(true)
				if (validated.isErr()) {
					return
				}

				const parentCheck = root.validateUpdateAgainstParent(validated.value, null)
				expect(parentCheck.isOk()).toBe(true)
				expect(validated.value.description).toBeNull()
			})

			test("allows custom subcategory reparenting to standard root", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot())
				const validated = ServiceCategory.validateUpdate({
					name: "ตรวจสุขภาพแมวสูงวัย",
					description: null,
					parentCategoryId: 1,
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

			test("rejects null parentCategoryId on custom subcategory", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot())
				const validated = ServiceCategory.validateUpdate({
					name: custom.name,
					description: custom.description,
					parentCategoryId: null,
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

	describe("validateDelete", () => {
		describe("Happy cases", () => {
			test("allows deleting a custom subcategory", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot())
				expect(custom.validateDelete().isOk()).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects standard root and malformed root-like snapshot with DomainValidationError", () => {
				const root = ServiceCategory.fromServiceCategoryDb(makeRootSnapshot())
				const rootErr = root.validateDelete()._unsafeUnwrapErr()
				expect(rootErr).toBeInstanceOf(DomainValidationError)
				expect(rootErr.message).toBe("Standard root service category cannot be deleted.")

				const malformedRoot = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot({ parentCategoryId: null }))
				expect(malformedRoot.validateDelete()._unsafeUnwrapErr()).toBeInstanceOf(DomainValidationError)
			})
		})
	})

	describe("buildServiceCategoryTree", () => {
		describe("Happy cases", () => {
			test("groups custom subcategories under their root while preserving input order and defaulting empty subcategories to []", () => {
				const ts = { createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }
				const r1: ServiceCategoryRecord = { ...makeRootSnapshot({ id: 1, displayOrder: 10 }), ...ts }
				const r2: ServiceCategoryRecord = { ...makeRootSnapshot({ id: 2, code: "HEALTH_CHECK", displayOrder: 20 }), ...ts }
				const c1: ServiceCategoryRecord = { ...makeCustomSnapshot({ id: 20, parentCategoryId: 1, displayOrder: 10 }), ...ts }
				const c2: ServiceCategoryRecord = { ...makeCustomSnapshot({ id: 21, parentCategoryId: 1, displayOrder: 20 }), ...ts }

				const tree = buildServiceCategoryTree([c1, r1, r2, c2])
				expect(tree).toEqual([
					{ ...r1, subcategories: [c1, c2] },
					{ ...r2, subcategories: [] },
				])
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
				})

				expect(plan).toEqual({ hasChanges: false, changes: {} })
			})

			test("returns only changed fields and sets displayOrder only when nextDisplayOrder differs", () => {
				const custom = ServiceCategory.fromServiceCategoryDb(makeCustomSnapshot())
				const sameOrder = custom.planUpdate(
					{
						name: custom.name,
						description: null,
						parentCategoryId: 1,
					},
					custom.displayOrder
				)

				expect(sameOrder).toEqual({
					hasChanges: true,
					changes: {
						description: null,
						parentCategoryId: 1,
					},
				})

				const newOrder = custom.planUpdate(
					{
						name: custom.name,
						description: custom.description,
						parentCategoryId: 1,
					},
					40
				)

				expect(newOrder).toEqual({
					hasChanges: true,
					changes: {
						parentCategoryId: 1,
						displayOrder: 40,
					},
				})
			})
		})
	})
})
