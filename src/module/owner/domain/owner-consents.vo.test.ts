import { describe, expect, test } from "bun:test"

import { DomainValidationError } from "src/core/errors"
import { OwnerConsents } from "./owner-consents.vo"

describe("OwnerConsents", () => {
	describe("createInitial", () => {
		describe("Happy cases", () => {
			test("creates 2 PDPA consent records when privacyPolicy is true and appointment is true", () => {
				const result = OwnerConsents.createInitial({
					privacyPolicy: true,
					appointment: true,
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.toRecords()).toEqual([
						{ type: "PRIVACY_POLICY", isGranted: true },
						{ type: "APPOINTMENT", isGranted: true },
					])
				}
			})

			test("creates 2 PDPA consent records when privacyPolicy is true and appointment is false", () => {
				const result = OwnerConsents.createInitial({
					privacyPolicy: true,
					appointment: false,
				})

				expect(result.isOk()).toBe(true)
				if (result.isOk()) {
					expect(result.value.toRecords()).toEqual([
						{ type: "PRIVACY_POLICY", isGranted: true },
						{ type: "APPOINTMENT", isGranted: false },
					])
				}
			})
		})

		describe("Unhappy cases", () => {
			test("rejects when privacyPolicy is false", () => {
				const result = OwnerConsents.createInitial({
					privacyPolicy: false,
					appointment: true,
				})

				expect(result.isErr()).toBe(true)
				if (result.isErr()) {
					expect(result.error).toBeInstanceOf(DomainValidationError)
				}
			})
		})
	})

	describe("diffFrom", () => {
		describe("Happy cases", () => {
			test("returns empty array when all consent categories match existing state", () => {
				const consents = OwnerConsents.createInitial({
					privacyPolicy: true,
					appointment: false,
				})
				expect(consents.isOk()).toBe(true)
				if (consents.isOk()) {
					const diff = consents.value.diffFrom({
						privacyPolicy: true,
						appointment: false,
					})
					expect(diff).toEqual([])
				}
			})

			test("returns APPOINTMENT when appointment toggles from false to true", () => {
				const consents = OwnerConsents.createInitial({
					privacyPolicy: true,
					appointment: true,
				})
				expect(consents.isOk()).toBe(true)
				if (consents.isOk()) {
					const diff = consents.value.diffFrom({
						privacyPolicy: true,
						appointment: false,
					})
					expect(diff).toEqual([{ type: "APPOINTMENT", isGranted: true }])
				}
			})

			test("returns APPOINTMENT when appointment toggles from true to false", () => {
				const consents = OwnerConsents.createInitial({
					privacyPolicy: true,
					appointment: false,
				})
				expect(consents.isOk()).toBe(true)
				if (consents.isOk()) {
					const diff = consents.value.diffFrom({
						privacyPolicy: true,
						appointment: true,
					})
					expect(diff).toEqual([{ type: "APPOINTMENT", isGranted: false }])
				}
			})

			test("includes PRIVACY_POLICY when existing snapshot had privacyPolicy false", () => {
				const consents = OwnerConsents.createInitial({
					privacyPolicy: true,
					appointment: true,
				})
				expect(consents.isOk()).toBe(true)
				if (consents.isOk()) {
					const diff = consents.value.diffFrom({
						privacyPolicy: false,
						appointment: false,
					})
					expect(diff).toEqual([
						{ type: "PRIVACY_POLICY", isGranted: true },
						{ type: "APPOINTMENT", isGranted: true },
					])
				}
			})

			test("appends both PRIVACY_POLICY and APPOINTMENT (false) when existing consent state is null/null", () => {
				const consents = OwnerConsents.createInitial({
					privacyPolicy: true,
					appointment: false,
				})
				expect(consents.isOk()).toBe(true)
				if (consents.isOk()) {
					const diff = consents.value.diffFrom({
						privacyPolicy: null,
						appointment: null,
					})
					expect(diff).toEqual([
						{ type: "PRIVACY_POLICY", isGranted: true },
						{ type: "APPOINTMENT", isGranted: false },
					])
				}
			})
		})
	})
})
