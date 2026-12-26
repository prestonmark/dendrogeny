# Synthetic test data

Made-up family tree files for automated tests. Every person, place, source and date here is invented: the surnames are deliberately fanciful and Esterland is not a real country. Real family data must never be committed to this public repository ([ADR 0005](../../docs/adr/0005-family-data-stays-out-of-the-repository.md)); problems found in a real file are reproduced here as invented cases.

`packages/gedcom/src/synthetic-fixtures.test.ts` checks that these files are well formed: every line parses, levels never skip, pointers resolve, and family links agree in both directions. Keep it passing when you edit them, and update the tables below.

## `sample-family-5.5.1.ged`

GEDCOM 5.5.1 in UTF-8: 40 people and 15 families over five generations, from 1700 to the 1840s.

### Families

| Family | Partners                     | Children                                             | Notes                                          |
| ------ | ---------------------------- | ---------------------------------------------------- | ---------------------------------------------- |
| F1     | Josiah I1, Prudence I2       | Nathaniel I5, Hester I6                              | Generation 1                                   |
| F2     | Ezekiel I3, Mercy I4         | Charity I7                                           | Generation 1                                   |
| F3     | Nathaniel I5, Charity I7     | Silas I10, Agnes I11                                 | Ends with Charity's death in 1755              |
| F4     | Jonas I8, Hester I6          | Temperance I12, Barnaby I13                          |                                                |
| F5     | Nathaniel I5, Rosalind I9    | Jasper I40, Edmund I14                               | Nathaniel's remarriage; Jasper is a step-child |
| F6     | Silas I10, Temperance I12    | Abel I17, Patience I18                               | First cousins who married                      |
| F7     | Barnaby I13, Winifred I15    | Oswin I19                                            | Divorced in 1785                               |
| F8     | Cuthbert I16, Winifred I15   | Marigold I20, Oswin I19, Linnea I21                  | Per-parent relationships, see below            |
| F9     | Cuthbert I16, unknown mother | Marigold I20                                         | One parent unknown                             |
| F10    | Edmund I14, Cornelius I25    | Tobias I26, Wren I39                                 | Two men; partnership event, foster children    |
| F11    | Abel I17, Lydia I22          | Gideon I28, Clementine I29, Cordelia I30, Rupert I31 | Clementine and Cordelia are twins              |
| F12    | Ambrose I23, Patience I18    | Honora I32, Felix I33, I38                           | I38 died at birth, unnamed                     |
| F13    | Oswin I19, Zoë I24           | Aurelie I34, Lucien I35                              |                                                |
| F14    | Horatio I27, Linnea I21      | Posy I36                                             |                                                |
| F15    | unknown father, Rosalind I9  | Jasper I40                                           | One parent unknown                             |

### Cases covered

| Case                          | Where                                                                                                                                                                                                                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Half-siblings                 | Edmund I14 is half-brother to Silas I10 and Agnes I11 (father Nathaniel) and to Jasper I40 (mother Rosalind). Linnea I21 is half-sister to Oswin I19 (mother Winifred) and to Marigold I20 (father Cuthbert).                                                                          |
| Remarriage after a death      | Nathaniel I5: F3, then F5 after Charity I7 died.                                                                                                                                                                                                                                       |
| Remarriage after a divorce    | Winifred I15: F7 (divorced), then F8.                                                                                                                                                                                                                                                  |
| Adoption by one parent        | Oswin I19: birth child of F7; in F8 adopted by Cuthbert (`_FREL Adopted`) and born to Winifred (`_MREL Natural`), with `PEDI adopted` and an `ADOP` event whose `FAMC.ADOP` is `HUSB`. Oswin and Marigold I20 share Cuthbert, as adoptive father to one and birth father to the other. |
| Step-child                    | Jasper I40 in F5 (`_FREL Step`, `_MREL Natural`) and Marigold I20 in F8 (`_FREL Natural`, `_MREL Step`). Jasper is a step-brother to Silas I10 and Agnes I11: a parent of each are partners, and they share no parent.                                                                 |
| Cousins who married           | Silas I10 and Temperance I12 (F6) share grandparents Josiah I1 and Prudence I2, so Abel I17 and Patience I18 reach them by two paths.                                                                                                                                                  |
| Same-sex couple with children | F10: Edmund I14 and Cornelius I25, two men. GEDCOM 5.5.1 only has `HUSB` and `WIFE`, so the second partner is in `WIFE`, as many programs write it. Their children are fostered (`PEDI foster`, `_FREL`/`_MREL Foster`).                                                               |
| One parent unknown            | F9 has only a father; F15 has only a mother.                                                                                                                                                                                                                                           |
| Several names                 | Charity I7 and Winifred I15 have birth and married names (`TYPE`).                                                                                                                                                                                                                     |
| Name parts                    | Prefix: Silas I10 (`NPFX Rev.`). Suffix: Rupert I31 (`NSFX Esq.`). Surname prefix: Zoë I24 (`SPFX de`). Nickname: Gideon I28 (`NICK Gid`). No given name: I38. No surname: Wren I39.                                                                                                   |
| Person in no family           | Margery I37, Gideon's godparent through `ASSO`.                                                                                                                                                                                                                                        |
| Sex                           | `M`, `F` and `U` (I38, I39).                                                                                                                                                                                                                                                           |
| Twins                         | Clementine I29 and Cordelia I30, same birth date.                                                                                                                                                                                                                                      |
| Restriction                   | Posy I36 has `RESN privacy`.                                                                                                                                                                                                                                                           |
| Sources and citations         | S1 and S2 in repository R1 (`CALN`). Citations with `PAGE`, `QUAY` and `DATA` (F3 marriage), and a 5.5.1 text-only citation (Gideon I28's birth).                                                                                                                                      |
| Notes                         | Shared note N1 used by Prudence I2 and Ezekiel I3. Nathaniel I5 has a note joined with `CONC` mid-word and continued with `CONT`.                                                                                                                                                      |
| Media                         | Marigold I20 has an `OBJE` link.                                                                                                                                                                                                                                                       |
| Extension tags                | `_UID` (I1, I10, I28), `_FREL` and `_MREL` (F8, F10).                                                                                                                                                                                                                                  |
| Events and attributes         | Birth, christening, death, burial, adoption, residence, emigration, occupation (`OCCU`), custom event (`EVEN` with `TYPE`), marriage, divorce, partnership. Place with coordinates (`MAP`) on Josiah I1's birth; event `AGE` on Mercy I4's death.                                      |
| Non-ASCII text                | Zoë I24, Saint-Émile-sur-Lac.                                                                                                                                                                                                                                                          |

### Dates

| Form              | Example                                  | Where                    |
| ----------------- | ---------------------------------------- | ------------------------ |
| Exact             | `12 APR 1725`                            | Nathaniel I5, birth      |
| Month and year    | `MAR 1752`                               | Silas I10, birth         |
| Year              | `1728`                                   | Hester I6, birth         |
| About             | `ABT 1705`                               | Prudence I2, birth       |
| Estimated         | `EST 1702`                               | Ezekiel I3, birth        |
| Calculated        | `CAL 1706`                               | Mercy I4, birth          |
| Before            | `BEF 1760`                               | Prudence I2, death       |
| After             | `AFT 1790`                               | Hester I6, death         |
| Between           | `BET 1727 AND 1730`                      | Charity I7, birth        |
| From and to       | `FROM 1750 TO 1785`                      | Nathaniel I5, occupation |
| From only         | `FROM 1788`                              | F10, partnership         |
| Dual year         | `15 MAR 1700/01`                         | Josiah I1, birth         |
| Julian            | `@#DJULIAN@ 2 SEP 1752`                  | Silas I10, christening   |
| French Republican | `@#DFRENCH R@ 12 BRUM 2`                 | Zoë I24, birth           |
| Interpreted       | `INT 1825 (shortly after the mill fire)` | Temperance I12, death    |
| Phrase            | `(during the great frost)`               | Rupert I31, birth        |

## `sample-family-7.0.ged`

GEDCOM 7.0: 10 people and 5 families over three generations, from 1850 to the 1920s, using forms that only 7.0 has.

| Family | Partners                | Children               | Notes                                             |
| ------ | ----------------------- | ---------------------- | ------------------------------------------------- |
| F1     | Augustin I1, Ilse I2    | Konstantin I3, Jory I4 |                                                   |
| F2     | Konstantin I3, `@VOID@` | Mila I5                | Mother not recorded (`WIFE @VOID@` with `PHRASE`) |
| F3     | Jory I4, Theodora I6    | Mila I5, Bram I7       | Jory has `SEX X`                                  |
| F4     | Anselm I8, Liesl I9     | Bram I7                |                                                   |
| F5     | Ottilie I10             | Anselm I8, Theodora I6 | One parent                                        |

| Case                     | Where                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------- |
| Adoption by both parents | Mila I5 in F3: `PEDI ADOPTED` and an `ADOP` event with `FAMC.ADOP BOTH` and a citation. |
| Other relationship       | Bram I7 in F3: `PEDI OTHER` with `PHRASE Raised by his aunt`.                           |
| Names                    | Ilse I2 has `TYPE BIRTH` and `TYPE MARRIED` names.                                      |
| Shared note              | `SNOTE` N1, used by Theodora I6 and Anselm I8.                                          |
| Multi-line note          | Augustin I1, with `CONT` (7.0 has no `CONC`).                                           |
| Date phrase              | Augustin I1's death: `1915` with `PHRASE`.                                              |
| Calendars                | `JULIAN 5 JAN 1850` (Augustin I1), `HEBREW 14 NSN 5614` (Ilse I2).                      |
| Other dates              | `ABT`, `AFT`, `FROM … TO …`, `BET … AND …`, `BEF`, `CAL`, `EST`.                        |
| Custom fact              | Jory I4: `FACT` with `TYPE Hobby`.                                                      |
| Extension tag            | `_HOBBY` on Jory I4, declared in `HEAD.SCHMA`.                                          |
| Identifier               | `UID` on Augustin I1.                                                                   |
| Sources                  | S1 in repository R1 (`CALN`).                                                           |
