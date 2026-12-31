/**
 * Given names that are often one person's (#200): other spellings of a name, and common
 * nicknames. Both lists are short on purpose, and hold names as `wordsOf` folds them.
 */

/** A spelling, then other spellings of it. */
const SPELLINGS = `
  alan allan allen
  alastair alasdair alistair alister
  ann anne
  anthony antony
  catherine catharine katharine katherine kathryn cathrine kathrine catrin
  christopher kristopher
  eleanor elinor eleanore
  elizabeth elisabeth
  frederick frederic fredrick
  geoffrey jeffrey
  george georg
  harriet harriett harriot
  helen hellen
  henry henri
  isabella isabel isobel isabelle
  john jon johann
  joseph josef
  lawrence laurence
  lewis louis
  louisa louise
  margaret margret margaretta
  marian marion
  marie maria
  matthew mathew
  nicholas nicolas
  philip phillip
  rachel rachael
  rebecca rebekah
  sarah sara
  sidney sydney
  sophia sophie
  stephen steven
  susannah susanna susan
  theresa teresa
  thomas tomas
  walter walther
`

/** A nickname, then the names it can be short for. */
const NICKNAMES = `
  abe abraham
  addie adelaide adeline ada
  aggie agnes
  alec alexander
  alex alexander alexandra
  alf alfred
  andy andrew
  annie ann anna
  archie archibald
  art arthur
  bab barbara
  barney barnabas bernard
  bea beatrice
  becky rebecca
  bella isabella arabella
  ben benjamin
  bert albert robert herbert hubert bertram
  bertie albert robert herbert hubert bertram
  bess elizabeth
  bessie elizabeth
  beth elizabeth bethany
  betsy elizabeth
  betty elizabeth
  biddy bridget
  bill william
  billy william
  bob robert
  bobby robert
  cassie cassandra catherine
  charlie charles charlotte
  chris christopher christian christine
  cissie cecilia
  connie constance
  dan daniel
  dave david
  dick richard
  dolly dorothy
  dora dorothy theodora
  dot dorothy
  ed edward edmund edwin
  eddie edward edmund edwin
  effie euphemia
  eliza elizabeth
  ella eleanor isabella
  ellie eleanor ellen helen
  elsie elizabeth
  ettie henrietta esther
  fanny frances
  flo florence
  florrie florence
  fred frederick alfred
  geoff geoffrey
  gertie gertrude
  greg gregory
  gus augustus
  hal henry
  hattie harriet
  harry henry harold
  hetty henrietta esther hester
  jack john
  jake jacob
  jamie james
  jennie jane jennifer
  jenny jane jennifer
  jerry jeremiah gerald
  jess jessica janet
  jessie jessica janet
  jim james
  jimmy james
  jock john
  joe joseph
  johnny john
  josie josephine
  kate catherine
  kathleen catherine
  katie catherine
  kit christopher catherine
  kitty catherine
  larry lawrence
  lena helena magdalena
  libby elizabeth
  lizzie elizabeth
  lottie charlotte
  lou louisa lewis
  madge margaret
  maggie margaret
  maisie margaret
  mamie mary
  matt matthew
  mattie martha matilda
  may mary
  meg margaret
  mick michael
  mike michael
  millie mildred amelia millicent
  minnie wilhelmina minerva
  moll mary
  molly mary
  nan ann
  nancy ann
  nat nathaniel
  ned edward edmund
  nell ellen helen eleanor
  nellie ellen helen eleanor
  nettie janet annette
  nick nicholas
  nora honora eleanor
  paddy patrick
  pat patrick patricia
  patsy patrick martha
  patty martha patricia
  peg margaret
  peggy margaret
  pete peter
  phil philip
  polly mary
  ray raymond
  reg reginald
  rob robert
  robbie robert
  ron ronald
  rosie rose rosemary
  sadie sarah
  sally sarah
  sam samuel samantha
  sandy alexander
  sid sidney
  sophy sophia
  steve stephen
  sue susannah
  susie susannah
  ted edward theodore
  teddy edward theodore
  tess theresa
  tilly matilda
  tim timothy
  tom thomas
  tommy thomas
  tony anthony
  vicky victoria
  wat walter
  will william
  willie william
  winnie winifred
  zeke ezekiel
`

const lines = (list: string) =>
  list
    .trim()
    .split('\n')
    .map((line) => line.trim().split(' '))

const spellings = new Map(
  lines(SPELLINGS).flatMap(([first = '', ...others]) =>
    others.map((other): [string, string] => [other, first]),
  ),
)

const nicknames = new Map(
  lines(NICKNAMES).map(([nickname = '', ...names]): [string, string[]] => [nickname, names]),
)

/** One spelling to stand for all the spellings of a name. */
export function usualSpelling(name: string): string {
  return spellings.get(name) ?? name
}

/** Whether one name is a nickname for the other, or both are nicknames for the same name. */
export function shareNickname(first: string, second: string): boolean {
  const [short, other] = [nicknames.get(first), nicknames.get(second)]
  if (short?.includes(second) || other?.includes(first)) return true
  return short !== undefined && other !== undefined && short.some((name) => other.includes(name))
}
