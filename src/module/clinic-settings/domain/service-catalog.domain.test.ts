import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import {
	MAX_SERVICE_CATALOG_DESCRIPTION_LENGTH,
	MAX_SERVICE_CATALOG_DISPLAY_ORDER,
	MAX_SERVICE_CATALOG_NAME_LENGTH,
	SERVICE_CATALOG_STATUSES,
	ServiceCatalog,
	type ServiceCatalogDbSnapshot,
} from "src/module/clinic-settings/domain/service-catalog.domain"

const baseSnapshot: ServiceCatalogDbSnapshot = {
	id: 1,
	serviceName: "General Checkup",
	serviceCategoryId: 2,
	description: "Routine exam",
	serviceDurationMinutes: 30,
	preBufferMinutes: 5,
	postBufferMinutes: 10,
	requiresAppointment: true,
	requiresVeterinarian: true,
	isTaxable: true,
	status: "ACTIVE",
	displayOrder: 10,
}

const validInitialPrice = {
	unitPrice: 300,
	effectiveFrom: "2026-01-01T00:00:00Z",
	effectiveTo: null,
	status: "ACTIVE" as const,
}

describe("ServiceCatalog domain", () => {
	describe("validateCreate", () => {
		describe("Happy cases", () => {
			test("applies semantic defaults and trims strings", () => {
				const res = ServiceCatalog.validateCreate({
					serviceName: "  Rabies Vaccine  ",
					serviceCategoryId: 3,
					description: "   ",
					serviceDurationMinutes: 15,
					initialPrice: validInitialPrice,
				})
				expect(res.isOk()).toBe(true)
				const { catalog, initialPrice } = res._unsafeUnwrap()

				expect(catalog).toEqual({
					serviceName: "Rabies Vaccine",
					serviceCategoryId: 3,
					description: null,
					serviceDurationMinutes: 15,
					preBufferMinutes: 0,
					postBufferMinutes: 0,
					requiresAppointment: false,
					requiresVeterinarian: false,
					isTaxable: false,
					status: "ACTIVE",
					displayOrder: 0,
				})
				expect(initialPrice.unitPrice).toBe(300)
				expect(initialPrice.status).toBe("ACTIVE")
			})

			test("allows ACTIVE catalog status with DRAFT initial price or 0 unit_price", () => {
				const res = ServiceCatalog.validateCreate({
					serviceName: "Custom Quote",
					serviceCategoryId: 1,
					serviceDurationMinutes: 480,
					preBufferMinutes: 120,
					postBufferMinutes: 120,
					requiresAppointment: true,
					requiresVeterinarian: true,
					isTaxable: false,
					status: "ACTIVE",
					displayOrder: MAX_SERVICE_CATALOG_DISPLAY_ORDER,
					initialPrice: {
						unitPrice: 0,
						effectiveFrom: "2026-01-01T00:00:00Z",
						effectiveTo: null,
						status: "DRAFT",
					},
				})
				expect(res.isOk()).toBe(true)
				expect(res._unsafeUnwrap().catalog.status).toBe("ACTIVE")
				expect(res._unsafeUnwrap().initialPrice.status).toBe("DRAFT")
				expect(res._unsafeUnwrap().initialPrice.unitPrice).toBe(0)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects blank or overlong service_name and overlong description", () => {
				expect(
					ServiceCatalog.validateCreate({
						serviceName: "   ",
						serviceCategoryId: 1,
						serviceDurationMinutes: 30,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'service_name' cannot be blank.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "a".repeat(MAX_SERVICE_CATALOG_NAME_LENGTH + 1),
						serviceCategoryId: 1,
						serviceDurationMinutes: 30,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'service_name' must be at most 200 characters.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 1,
						description: "a".repeat(MAX_SERVICE_CATALOG_DESCRIPTION_LENGTH + 1),
						serviceDurationMinutes: 30,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'description' must be at most 500 characters.")
			})

			test("rejects invalid duration, buffers, display_order, category id, status, and initial_price", () => {
				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 0,
						serviceDurationMinutes: 30,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'service_category_id' must be a positive safe integer.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 1,
						serviceDurationMinutes: 0,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'service_duration_minutes' must be an integer between 1 and 480.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 1,
						serviceDurationMinutes: 481,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'service_duration_minutes' must be an integer between 1 and 480.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 1,
						serviceDurationMinutes: 30,
						preBufferMinutes: 121,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'pre_buffer_minutes' must be an integer between 0 and 120.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 1,
						serviceDurationMinutes: 30,
						postBufferMinutes: -1,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'post_buffer_minutes' must be an integer between 0 and 120.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 1,
						serviceDurationMinutes: 30,
						displayOrder: MAX_SERVICE_CATALOG_DISPLAY_ORDER + 1,
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'display_order' must be an integer between 0 and 32767.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 1,
						serviceDurationMinutes: 30,
						status: "INVALID" as "ACTIVE",
						initialPrice: validInitialPrice,
					})._unsafeUnwrapErr().message
				).toBe("Field 'status' must be one of DRAFT, ACTIVE, SUSPENDED, DISCONTINUED.")

				expect(
					ServiceCatalog.validateCreate({
						serviceName: "Valid",
						serviceCategoryId: 1,
						serviceDurationMinutes: 30,
						initialPrice: { ...validInitialPrice, unitPrice: -1 },
					})._unsafeUnwrapErr()
				).toBeInstanceOf(DomainValidationError)
			})
		})
	})

	describe("validateCategoryForAssignment", () => {
		describe("Happy cases", () => {
			test("allows active categories (both standard root and custom subcategory)", () => {
				expect(
					ServiceCatalog.validateCategoryForAssignment({
						id: 1,
						code: "CONSULTATION",
						name: "Root",
						description: null,
						parentCategoryId: null,
						isCustom: false,
						isActive: true,
						displayOrder: 10,
					}).isOk()
				).toBe(true)

				expect(
					ServiceCatalog.validateCategoryForAssignment({
						id: 12,
						code: null,
						name: "Custom",
						description: null,
						parentCategoryId: 1,
						isCustom: true,
						isActive: true,
						displayOrder: 15,
					}).isOk()
				).toBe(true)
			})
		})

		describe("Unhappy cases", () => {
			test("rejects inactive category", () => {
				const res = ServiceCatalog.validateCategoryForAssignment({
					id: 12,
					code: null,
					name: "Retired",
					description: null,
					parentCategoryId: 1,
					isCustom: true,
					isActive: false,
					displayOrder: 15,
				})
				expect(res.isErr()).toBe(true)
				expect(res._unsafeUnwrapErr().message).toBe("Service category must be active.")
			})
		})
	})

	describe("planUpdate", () => {
		describe("Happy cases", () => {
			test("returns hasChanges=false when all fields match current snapshot", () => {
				const catalog = ServiceCatalog.fromServiceCatalogDb(baseSnapshot)
				const plan = catalog.planUpdate({
					serviceName: baseSnapshot.serviceName,
					serviceCategoryId: baseSnapshot.serviceCategoryId,
					description: baseSnapshot.description,
					serviceDurationMinutes: baseSnapshot.serviceDurationMinutes,
					preBufferMinutes: baseSnapshot.preBufferMinutes,
					postBufferMinutes: baseSnapshot.postBufferMinutes,
					requiresAppointment: baseSnapshot.requiresAppointment,
					requiresVeterinarian: baseSnapshot.requiresVeterinarian,
					isTaxable: baseSnapshot.isTaxable,
					status: baseSnapshot.status,
					displayOrder: baseSnapshot.displayOrder,
				})
				expect(plan.hasChanges).toBe(false)
				expect(plan.changes).toEqual({})
			})

			test("allows all four statuses to transition freely and reports only changed columns", () => {
				const catalog = ServiceCatalog.fromServiceCatalogDb({ ...baseSnapshot, status: "DISCONTINUED" })
				for (const target of SERVICE_CATALOG_STATUSES) {
					const plan = catalog.planUpdate({
						serviceName: baseSnapshot.serviceName,
						serviceCategoryId: baseSnapshot.serviceCategoryId,
						description: baseSnapshot.description,
						serviceDurationMinutes: baseSnapshot.serviceDurationMinutes,
						preBufferMinutes: baseSnapshot.preBufferMinutes,
						postBufferMinutes: baseSnapshot.postBufferMinutes,
						requiresAppointment: baseSnapshot.requiresAppointment,
						requiresVeterinarian: baseSnapshot.requiresVeterinarian,
						isTaxable: baseSnapshot.isTaxable,
						status: target,
						displayOrder: baseSnapshot.displayOrder,
					})
					if (target === "DISCONTINUED") {
						expect(plan.hasChanges).toBe(false)
					} else {
						expect(plan.hasChanges).toBe(true)
						expect(plan.changes).toEqual({ status: target })
					}
				}
			})

			test("tracks changes across every editable column", () => {
				const catalog = ServiceCatalog.fromServiceCatalogDb(baseSnapshot)
				const plan = catalog.planUpdate({
					serviceName: "Updated Checkup",
					serviceCategoryId: 5,
					description: null,
					serviceDurationMinutes: 45,
					preBufferMinutes: 10,
					postBufferMinutes: 15,
					requiresAppointment: false,
					requiresVeterinarian: false,
					isTaxable: false,
					status: "SUSPENDED",
					displayOrder: 20,
				})
				expect(plan.hasChanges).toBe(true)
				expect(plan.changes).toEqual({
					serviceName: "Updated Checkup",
					serviceCategoryId: 5,
					description: null,
					serviceDurationMinutes: 45,
					preBufferMinutes: 10,
					postBufferMinutes: 15,
					requiresAppointment: false,
					requiresVeterinarian: false,
					isTaxable: false,
					status: "SUSPENDED",
					displayOrder: 20,
				})
			})
		})
	})
})
