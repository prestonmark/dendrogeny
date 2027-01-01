import { z } from 'zod'
import { genealogicalDateSchema } from './dates.ts'

/**
 * The records a tree holds: people, families and sources (ADR 0008), and photos and documents,
 * called media (ADR 0015). Shared by the web app,
 * the API and GEDCOM import, so data is validated the same way everywhere.
 */

/** Names, places, titles and labels. */
export const SHORT_TEXT = 500
/** Citation page details, descriptions and attribute values. */
export const MEDIUM_TEXT = 2_000
/** Notes and transcriptions: about ten pages. */
export const LONG_TEXT = 20_000

const shortText = z.string().max(SHORT_TEXT)
const mediumText = z.string().max(MEDIUM_TEXT)
const longText = z.string().max(LONG_TEXT)

export const recordIdSchema = z.uuid()

/** The kinds of record a tree holds, as the API names them (ADR 0009). */
export const RECORD_TYPES = ['person', 'family', 'source', 'media'] as const

export type RecordType = (typeof RECORD_TYPES)[number]

/** The record's ID in the GEDCOM file it came from, such as `I23`, without the `@` signs. */
const gedcomIdSchema = z.string().min(1).max(64)

const versionSchema = z.number().int().min(1)

// --- Kept raw GEDCOM ---

/** A GEDCOM structure the importer didn't map, kept so export can write it back. */
export interface RawGedcom {
  tag: string
  xref?: string
  pointer?: string
  value?: string
  children: RawGedcom[]
}

export const rawGedcomSchema = z.object({
  tag: z
    .string()
    .max(64)
    .regex(/^[A-Za-z0-9_]+$/),
  xref: gedcomIdSchema.optional(),
  pointer: gedcomIdSchema.optional(),
  value: longText.optional(),
  get children(): z.ZodArray<typeof rawGedcomSchema> {
    return z.array(rawGedcomSchema)
  },
})

// --- Shared parts ---

export const placeSchema = z.object({
  name: shortText.min(1),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
})

export const citationSchema = z.object({
  sourceId: recordIdSchema,
  /** Where in the source: a page, entry or URL. Often holds most of the detail. */
  page: mediumText.optional(),
  /** GEDCOM's QUAY: 0 unreliable, 1 questionable, 2 secondary, 3 direct and primary. */
  quality: z.number().int().min(0).max(3).optional(),
  date: genealogicalDateSchema.optional(),
  text: longText.optional(),
  notes: z.array(longText).optional(),
  raw: z.array(rawGedcomSchema).optional(),
})

const annotations = {
  notes: z.array(longText).optional(),
  citations: z.array(citationSchema).optional(),
  raw: z.array(rawGedcomSchema).optional(),
}

// --- Links to photos and documents ---

/** The most photos and documents one record can be linked to. */
export const MAX_MEDIA_PER_RECORD = 500
/**
 * The most records one photo or document can be linked to, so deleting it, which takes it off
 * them all, fits in one transaction. The API checks it, as no one record shows it.
 */
export const MAX_LINKS_PER_MEDIA = 50

/** The media a person, family or source is linked to, in the order they show. */
const mediaLinksSchema = z
  .array(recordIdSchema)
  .max(MAX_MEDIA_PER_RECORD)
  .refine((ids) => new Set(ids).size === ids.length, {
    error: 'A photo or document is listed twice',
  })
  .optional()

/** The largest main photo: the same as the small version of any photo. */
export const MAX_MAIN_PHOTO_BYTES = 500_000

/**
 * A person's main photo (ADR 0015): a small square JPEG with a file of its own, and the photo it
 * was cropped from, which may have been deleted since.
 */
const mainPhotoSchema = z.object({
  fileId: recordIdSchema,
  size: z.number().int().min(1).max(MAX_MAIN_PHOTO_BYTES),
  mediaId: recordIdSchema,
})

// --- Names ---

export const NAME_TYPES = ['birth', 'married', 'aka', 'other'] as const

export const nameSchema = z
  .object({
    type: z.enum(NAME_TYPES).optional(),
    prefix: shortText.optional(),
    given: shortText.optional(),
    surnamePrefix: shortText.optional(),
    surname: shortText.optional(),
    suffix: shortText.optional(),
    nickname: shortText.optional(),
    ...annotations,
  })
  .refine((name) => Boolean(name.given || name.surname || name.nickname), {
    error: 'A name needs a given name, surname or nickname',
  })

// --- Events and attributes ---

export const PERSON_EVENT_TYPES = [
  'birth',
  'christening',
  'baptism',
  'adoption',
  'death',
  'burial',
  'cremation',
  'census',
  'residence',
  'emigration',
  'immigration',
  'naturalisation',
  'graduation',
  'retirement',
  'probate',
  'will',
  'custom',
] as const

export const FAMILY_EVENT_TYPES = [
  'engagement',
  'marriage',
  'divorce',
  'annulment',
  'custom',
] as const

export const ATTRIBUTE_TYPES = [
  'occupation',
  'education',
  'religion',
  'nationality',
  'title',
  'physical-description',
  'custom',
] as const

/** What events and attributes share. */
const eventFields = {
  /** The name of a custom type, such as "Apprenticeship". */
  label: shortText.min(1).optional(),
  date: genealogicalDateSchema.optional(),
  place: placeSchema.optional(),
  description: mediumText.optional(),
  cause: mediumText.optional(),
  /** Age at the time, kept as written, such as `74y` or `CHILD`. */
  age: z.string().max(50).optional(),
  ...annotations,
}

const customNeedsLabel = {
  check: (event: { type: string; label?: string | undefined }) =>
    event.type !== 'custom' || event.label !== undefined,
  error: 'A custom type needs a label',
}

export const personEventSchema = z
  .object({ type: z.enum(PERSON_EVENT_TYPES), ...eventFields })
  .refine(customNeedsLabel.check, { error: customNeedsLabel.error })

export const familyEventSchema = z
  .object({ type: z.enum(FAMILY_EVENT_TYPES), ...eventFields })
  .refine(customNeedsLabel.check, { error: customNeedsLabel.error })

export const attributeSchema = z
  .object({ type: z.enum(ATTRIBUTE_TYPES), value: mediumText.min(1), ...eventFields })
  .refine(customNeedsLabel.check, { error: customNeedsLabel.error })

// --- People ---

export const SEXES = ['male', 'female', 'other', 'unknown'] as const

export const personSchema = z.object({
  id: recordIdSchema,
  gedcomId: gedcomIdSchema.optional(),
  sex: z.enum(SEXES),
  /** The first is the primary name. Empty when no name was recorded. */
  names: z.array(nameSchema),
  events: z.array(personEventSchema).optional(),
  attributes: z.array(attributeSchema).optional(),
  media: mediaLinksSchema,
  mainPhoto: mainPhotoSchema.optional(),
  ...annotations,
  version: versionSchema,
})

// --- Families ---

/** How a child relates to one partner. A partner with no entry is a birth parent. */
export const CHILD_RELATIONSHIPS = [
  'birth',
  'adopted',
  'step',
  'foster',
  'other',
  'unknown',
] as const

export const familyChildSchema = z.object({
  personId: recordIdSchema,
  /** Keyed by the partner's person ID. */
  relationships: z.record(recordIdSchema, z.enum(CHILD_RELATIONSHIPS)).optional(),
})

const familyShape = z.object({
  id: recordIdSchema,
  gedcomId: gedcomIdSchema.optional(),
  /** At most two, of any sex. Empty or one when parents are unknown. */
  partners: z.array(recordIdSchema).max(2),
  events: z.array(familyEventSchema).optional(),
  /** In birth order, as the tree shows them. */
  children: z.array(familyChildSchema),
  media: mediaLinksSchema,
  ...annotations,
})

/** The checks every family must pass, with or without its version. */
function checkFamily(family: z.infer<typeof familyShape>, context: z.RefinementCtx): void {
  const fail = (message: string, path: (string | number)[]) => {
    context.addIssue({ code: 'custom', message, path })
  }
  if (new Set(family.partners).size !== family.partners.length) {
    fail('The same person is both partners', ['partners'])
  }
  const seen = new Set<string>()
  family.children.forEach((child, index) => {
    if (family.partners.includes(child.personId)) {
      fail('A child cannot also be a partner', ['children', index, 'personId'])
    }
    if (seen.has(child.personId)) fail('A child is listed twice', ['children', index, 'personId'])
    seen.add(child.personId)
    for (const partnerId of Object.keys(child.relationships ?? {})) {
      if (!family.partners.includes(partnerId)) {
        fail('A relationship names someone who is not a partner', [
          'children',
          index,
          'relationships',
          partnerId,
        ])
      }
    }
  })
}

export const familySchema = familyShape.extend({ version: versionSchema }).superRefine(checkFamily)

// --- Sources ---

export const sourceSchema = z.object({
  id: recordIdSchema,
  gedcomId: gedcomIdSchema.optional(),
  title: shortText.min(1),
  author: shortText.optional(),
  publication: mediumText.optional(),
  abbreviation: shortText.optional(),
  text: longText.optional(),
  /** Copied from the repository record, which import keeps raw under its GEDCOM ID. */
  repository: z
    .object({
      gedcomId: gedcomIdSchema.optional(),
      name: shortText.min(1),
      callNumber: shortText.optional(),
    })
    .optional(),
  media: mediaLinksSchema,
  notes: annotations.notes,
  raw: annotations.raw,
  version: versionSchema,
})

// --- Photos and documents ---

export const MEDIA_FORMATS = ['jpeg', 'png', 'webp', 'pdf'] as const

/** How the name of a file of each format ends, without the dot. */
export const MEDIA_ENDINGS: Record<(typeof MEDIA_FORMATS)[number], string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  pdf: 'pdf',
}

/** The largest photo or PDF. */
export const MAX_FILE_BYTES = 25_000_000

const pixelsSchema = z.number().int().min(1)

const mediaShape = z.object({
  id: recordIdSchema,
  /** The stored file. It never changes: another picture is another record. */
  fileId: recordIdSchema,
  format: z.enum(MEDIA_FORMATS),
  size: z.number().int().min(1).max(MAX_FILE_BYTES),
  /** In pixels, for photos only. */
  width: pixelsSchema.optional(),
  height: pixelsSchema.optional(),
  title: shortText.min(1).optional(),
  /** When a photo was taken, or a document made. */
  date: genealogicalDateSchema.optional(),
  place: placeSchema.optional(),
  notes: annotations.notes,
})

/** A photo has a width and height, and a PDF has neither. */
function checkMedia(media: z.infer<typeof mediaShape>, context: z.RefinementCtx): void {
  for (const side of ['width', 'height'] as const) {
    if ((media[side] === undefined) !== (media.format === 'pdf')) {
      const message = 'A photo needs a width and height, and a PDF has none'
      context.addIssue({ code: 'custom', message, path: [side] })
    }
  }
}

export const mediaSchema = mediaShape.extend({ version: versionSchema }).superRefine(checkMedia)

/*
 * Records as edited (ADR 0009): without the version, which the API sets and each change
 * carries separately.
 */
export const personContentSchema = personSchema.omit({ version: true })
export const familyContentSchema = familyShape.superRefine(checkFamily)
export const sourceContentSchema = sourceSchema.omit({ version: true })
export const mediaContentSchema = mediaShape.superRefine(checkMedia)

export type Place = z.infer<typeof placeSchema>
export type Citation = z.infer<typeof citationSchema>
export type Name = z.infer<typeof nameSchema>
export type PersonEvent = z.infer<typeof personEventSchema>
export type FamilyEvent = z.infer<typeof familyEventSchema>
export type Attribute = z.infer<typeof attributeSchema>
export type Person = z.infer<typeof personSchema>
export type MainPhoto = z.infer<typeof mainPhotoSchema>
export type FamilyChild = z.infer<typeof familyChildSchema>
export type ChildRelationship = (typeof CHILD_RELATIONSHIPS)[number]
export type Family = z.infer<typeof familySchema>
export type Source = z.infer<typeof sourceSchema>
export type MediaFormat = (typeof MEDIA_FORMATS)[number]
export type Media = z.infer<typeof mediaSchema>
