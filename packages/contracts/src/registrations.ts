import { z } from "zod";
import { IdSchema, ImageUrlSchema, IsoDateTime } from "./common";

/** Season registration ("Ficha de Inscrição"): private details, the club's form text, and the registration itself. */

/** A category code (what registrations store). Each club has its own list. */
export const CategoryCodeSchema = z.string().regex(/^[A-Z0-9_]{1,32}$/, "Invalid category.");

/** A box at the top of the form: the club's own list, in order. */
export const RegistrationCategorySchema = z.object({ code: CategoryCodeSchema, label: z.string() });
export type RegistrationCategory = z.infer<typeof RegistrationCategorySchema>;

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

/** One line of a season's price list. `quota`: the membership quota, what `{fee}` prints on the form. */
export const SeasonPriceSchema = z.object({
  label: z.string().min(1).max(60),
  amountEuros: z.number().min(0).max(10_000),
  per: z.enum(["once", "month", "year"]),
  quota: z.boolean(),
});
export type SeasonPrice = z.infer<typeof SeasonPriceSchema>;

/** A club's season ("época"): dates, price list, and whether members register for it now. */
export const SeasonSchema = z.object({
  id: IdSchema,
  name: z.string(),
  startsOn: Day,
  endsOn: Day,
  prices: z.array(SeasonPriceSchema),
  current: z.boolean(),
});
export type Season = z.infer<typeof SeasonSchema>;

export const SeasonBodySchema = z.object({
  name: z.string().min(1).max(20),
  startsOn: Day,
  endsOn: Day,
  prices: z.array(SeasonPriceSchema).max(12),
});
export type SeasonBody = z.infer<typeof SeasonBodySchema>;

/** Seasons and categories of a club, with how many registrations use each (in use = can't be deleted). */
export const RegistrationSetupSchema = z.object({
  seasons: z.array(SeasonSchema.extend({ registrations: z.number().int().nonnegative() })),
  categories: z.array(RegistrationCategorySchema.extend({ registrations: z.number().int().nonnegative() })),
});
export type RegistrationSetup = z.infer<typeof RegistrationSetupSchema>;

/** The whole list, in order. An entry with a known `code` is that category (renamed or not); without one it's new. */
export const SaveCategoriesBodySchema = z.object({
  categories: z.array(z.object({ code: CategoryCodeSchema.nullable().optional(), label: z.string().min(1).max(24) })).min(1).max(6),
});
export const SeasonParamsSchema = z.object({ id: IdSchema, seasonId: IdSchema });
export const ClubRegistrationsQuerySchema = z.object({ season: z.string().min(1).max(20).optional() });

const optionalText = (max: number) => z.string().max(max).nullable();

export const PersonalDetailsSchema = z.object({
  fullName: optionalText(120),
  sex: z.enum(["M", "F"]).nullable(),
  /** YYYY-MM-DD. */
  birthday: optionalText(10),
  nationality: optionalText(60),
  address: optionalText(160),
  locality: optionalText(80),
  municipality: optionalText(80),
  /** 0000-000. */
  postalCode: optionalText(8),
  idNumber: optionalText(30),
  /** YYYY-MM-DD. */
  idValidUntil: optionalText(10),
  nif: optionalText(12),
  phone: optionalText(30),
  email: optionalText(200),
  profession: optionalText(80),
});
export type PersonalDetails = z.infer<typeof PersonalDetailsSchema>;

export const RegistrationFormSchema = z.object({
  /** `{fee}`, `{season}` and `{club}` are filled in when printed. */
  declaration: z.string().max(4000),
  /** Centered lines at the bottom of the form. */
  footer: z.string().max(600),
});
export type RegistrationForm = z.infer<typeof RegistrationFormSchema>;

export const RegistrationSchema = z.object({
  id: IdSchema,
  userId: IdSchema,
  clubId: IdSchema,
  season: z.string(),
  /** Category codes. */
  categories: z.array(CategoryCodeSchema),
  status: z.enum(["pending", "received", "approved"]),
  signedReceived: z.boolean(),
  hasSignedFile: z.boolean(),
  signedFileType: z.string().nullable(),
  approvedAt: IsoDateTime.nullable(),
  notes: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Registration = z.infer<typeof RegistrationSchema>;

/** Everything needed to draw one member's form. */
export const RegistrationSheetSchema = z.object({
  member: z.object({ id: IdSchema, name: z.string().nullable(), photoUrl: ImageUrlSchema }),
  club: z.object({ id: IdSchema, name: z.string(), pictureUrl: ImageUrlSchema }),
  form: RegistrationFormSchema,
  /** The season members register for now. */
  season: SeasonSchema,
  categories: z.array(RegistrationCategorySchema),
  /** Stored details; gaps are filled from the profile (name, sex, birthday, phone, email). */
  person: PersonalDetailsSchema,
  nib: z.string().nullable(),
  guardian: PersonalDetailsSchema.nullable(),
  hasStoredDetails: z.boolean(),
  registration: RegistrationSchema.nullable(),
  canManage: z.boolean(),
  storageConfigured: z.boolean(),
});
export type RegistrationSheet = z.infer<typeof RegistrationSheetSchema>;

export const SaveDetailsBodySchema = z.object({
  person: PersonalDetailsSchema.partial(),
  nib: z.string().max(40).nullable().optional(),
  guardian: PersonalDetailsSchema.partial().nullable().optional(),
});
export type SaveDetailsBody = z.infer<typeof SaveDetailsBodySchema>;

export const PrepareRegistrationBodySchema = z.object({ categories: z.array(CategoryCodeSchema).max(6) });

export const ClubRegistrationListSchema = z.object({
  season: z.string(),
  categories: z.array(RegistrationCategorySchema),
  storageConfigured: z.boolean(),
  rows: z.array(
    z.object({
      member: z.object({ id: IdSchema, name: z.string().nullable(), email: z.string().nullable(), photoUrl: ImageUrlSchema }),
      registration: RegistrationSchema.nullable(),
    }),
  ),
});
export type ClubRegistrationList = z.infer<typeof ClubRegistrationListSchema>;

export const UpdateRegistrationBodySchema = z.object({
  signedReceived: z.boolean().optional(),
  approved: z.boolean().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const SignedUploadBodySchema = z.object({ contentType: z.string().max(60), bytes: z.number().int().positive() });
export const SignedUploadSchema = z.object({ key: z.string(), url: z.string(), contentType: z.string() });
export const CompleteSignedUploadBodySchema = z.object({ key: z.string().max(300), contentType: z.string().max(60) });
export const SignedFileUrlSchema = z.object({ url: z.string(), contentType: z.string().nullable() });
export const UserParamsSchema = z.object({ userId: IdSchema });
