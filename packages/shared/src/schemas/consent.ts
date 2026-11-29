import { z } from 'zod';
const idSchema = z.number().int().positive();

/**
 * Consent records (Personal Data Protection Act No. 9 of 2022: Schedule I(a)/II(a) consent, s.14 withdrawal; ADR 0013).
 * The school defines what it asks consent for (purposes). For a child (under 16, s.56) consent is the parent's or legal
 * guardian's; a student aged 16 or over consents for themself. Every change is a new record: history is never rewritten.
 */
export const CONSENT_STATUSES = ['given', 'withdrawn'] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];
export const CONSENT_METHODS = ['form', 'in_person', 'email', 'phone', 'portal'] as const;
export type ConsentMethod = (typeof CONSENT_METHODS)[number];
/** Age below which the Act treats a person as a child (s.56). */
export const CHILD_AGE = 16;

export const createConsentPurposeSchema = z.object({
  name: z.string().trim().min(3).max(120),
  description: z.string().trim().max(500).nullable().default(null),
});
export const updateConsentPurposeSchema = z
  .object({ name: z.string().trim().min(3).max(120), description: z.string().trim().max(500).nullable(), isActive: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

/** Recorded by the school office. Methods other than "portal" are for consent given on paper, in person, etc. */
export const recordConsentSchema = z.object({
  purposeId: idSchema,
  status: z.enum(CONSENT_STATUSES),
  method: z.enum(CONSENT_METHODS).exclude(['portal']),
  /** The parent or guardian who gave or withdrew it; null when the student (16+) did. */
  guardianId: idSchema.nullable().default(null),
});
/** From the family portal: the signed-in guardian (or a student aged 16+) for one child. */
export const familyConsentSchema = z.object({ studentId: idSchema, purposeId: idSchema, status: z.enum(CONSENT_STATUSES) });

export interface ConsentPurposeItem {
  id: number;
  name: string;
  description: string | null;
  isActive: boolean;
  counts: { given: number; withdrawn: number };
}
export interface ConsentEntry {
  id: number;
  purposeId: number;
  status: ConsentStatus;
  method: ConsentMethod;
  /** Who decided: a parent/guardian or the student (16+). */
  givenByKind: 'guardian' | 'student';
  /** Their name; null when that guardian's record no longer exists. */
  givenBy: string | null;
  recordedBy: string | null;
  recordedAt: string;
}
export interface StudentConsents {
  /** Whether the student is a child under the Act (under 16, or date of birth unknown). */
  isChild: boolean;
  purposes: Array<{ id: number; name: string; description: string | null; isActive: boolean; current: ConsentEntry | null }>;
  history: ConsentEntry[];
}
