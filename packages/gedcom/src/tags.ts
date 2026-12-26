import type {
  Attribute,
  ChildRelationship,
  FamilyEvent,
  Name,
  Person,
  PersonEvent,
} from '@dendrogeny/domain'

/** GEDCOM tags and values and what they mean in the data model, for import and export. */

export const PERSON_EVENTS: Record<string, PersonEvent['type']> = {
  BIRT: 'birth',
  CHR: 'christening',
  BAPM: 'baptism',
  ADOP: 'adoption',
  DEAT: 'death',
  BURI: 'burial',
  CREM: 'cremation',
  CENS: 'census',
  RESI: 'residence',
  EMIG: 'emigration',
  IMMI: 'immigration',
  NATU: 'naturalisation',
  GRAD: 'graduation',
  RETI: 'retirement',
  PROB: 'probate',
  WILL: 'will',
}

/** Standard GEDCOM events with no type of their own in the model. */
export const PERSON_CUSTOM_EVENTS: Record<string, string> = {
  CONF: 'Confirmation',
  FCOM: 'First communion',
  BARM: 'Bar mitzvah',
  BASM: 'Bat mitzvah',
  BLES: 'Blessing',
  CHRA: 'Adult christening',
  ORDN: 'Ordination',
}

export const FAMILY_EVENTS: Record<string, FamilyEvent['type']> = {
  ENGA: 'engagement',
  MARR: 'marriage',
  DIV: 'divorce',
  ANUL: 'annulment',
}

export const FAMILY_CUSTOM_EVENTS: Record<string, string> = {
  MARB: 'Marriage banns',
  MARC: 'Marriage contract',
  MARL: 'Marriage licence',
  MARS: 'Marriage settlement',
  DIVF: 'Divorce filed',
  CENS: 'Census',
  RESI: 'Residence',
}

export const ATTRIBUTES: Record<string, Attribute['type']> = {
  OCCU: 'occupation',
  EDUC: 'education',
  RELI: 'religion',
  NATI: 'nationality',
  TITL: 'title',
  DSCR: 'physical-description',
}

export const CUSTOM_ATTRIBUTES: Record<string, string> = {
  CAST: 'Caste',
  NCHI: 'Number of children',
  NMR: 'Number of marriages',
  PROP: 'Property',
}

export const SEXES: Record<string, Person['sex']> = {
  M: 'male',
  F: 'female',
  X: 'other',
  U: 'unknown',
}

export const NAME_TYPES: Record<string, Name['type']> = {
  birth: 'birth',
  maiden: 'birth',
  married: 'married',
  aka: 'aka',
}

export const PEDIGREES: Record<string, ChildRelationship> = {
  birth: 'birth',
  adopted: 'adopted',
  foster: 'foster',
  step: 'step',
  sealing: 'other',
  other: 'other',
  // Gramps writes these two.
  stepchild: 'step',
  unknown: 'unknown',
}

/** `_FREL` and `_MREL` values written by Ancestry, Family Tree Maker and Gramps. */
export const PARENT_RELATIONSHIPS: Record<string, ChildRelationship> = {
  natural: 'birth',
  birth: 'birth',
  adopted: 'adopted',
  step: 'step',
  stepchild: 'step',
  foster: 'foster',
  unknown: 'unknown',
  guardian: 'other',
  sealed: 'other',
  sealing: 'other',
  sponsored: 'other',
  related: 'other',
  private: 'other',
  other: 'other',
}
