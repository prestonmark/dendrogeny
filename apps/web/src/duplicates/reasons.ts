import { MATCH_WEIGHTS, type MatchReason } from '@dendrogeny/domain'

/** The matcher's reasons for or against two people being one (#200), in words. */
const WORDS: Record<MatchReason, string> = {
  same_permanent_id: 'same permanent ID',

  same_name: 'same name',
  same_surname: 'same surname',
  same_other_surname: "one has the other's surname as another name",
  similar_surname: 'similar surname',
  same_given_name: 'same given name',
  similar_given_name: 'similar given name',
  nickname: 'nickname',
  initial: 'same initial',
  given_as_middle_name: "given name is the other's middle name",
  different_middle_name: 'different middle name',
  different_suffix: 'different suffix',

  same_birth_date: 'same birth date',
  same_birth_year: 'same birth year',
  similar_birth_date: 'birth dates that could be the same',
  close_birth_date: 'birth dates close together',
  same_baptism_date: 'same baptism date',
  same_baptism_year: 'same baptism year',
  similar_baptism_date: 'baptism dates that could be the same',
  close_baptism_date: 'baptism dates close together',
  different_baptism_date: 'different baptism date',
  same_death_date: 'same death date',
  same_death_year: 'same death year',
  similar_death_date: 'death dates that could be the same',
  close_death_date: 'death dates close together',
  same_burial_date: 'same burial date',
  same_burial_year: 'same burial year',
  similar_burial_date: 'burial dates that could be the same',
  close_burial_date: 'burial dates close together',
  different_burial_date: 'different burial date',

  same_birth_place: 'same birthplace',
  different_birth_place: 'different birthplace',
  same_baptism_place: 'same baptism place',
  different_baptism_place: 'different baptism place',
  same_death_place: 'same place of death',
  different_death_place: 'different place of death',
  same_burial_place: 'same burial place',
  different_burial_place: 'different burial place',

  same_father: 'same father',
  different_father: 'different father',
  same_mother: 'same mother',
  different_mother: 'different mother',
  same_parent: 'same parent',
  same_partner: 'same partner',
  different_partner: 'different partner',
  same_child: 'same child',
  different_child: 'different children',
}

/** The reasons that count for a pair, and those that count against it. */
export function reasonWords(reasons: readonly MatchReason[]): {
  alike: string[]
  unlike: string[]
} {
  const words = (against: boolean) =>
    reasons.filter((reason) => MATCH_WEIGHTS[reason] < 0 === against).map((each) => WORDS[each])
  return { alike: words(false), unlike: words(true) }
}
