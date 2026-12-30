# 0008. Family data model

- Status: Accepted
- Date: 2026-12-25

## Context

The app imports GEDCOM, lets owners and editors change the tree, and exports GEDCOM as a long-term backup. The data model has to hold what real GEDCOM files contain, stay simple enough to edit in forms, and fit DynamoDB items (ADR 0002). Running the GEDCOM report (#37) on the owner's real file, a Gramps export, showed what one real tree uses.

## Decision

The records are Zod schemas in `packages/domain` (`records.ts`), shared by the web app, the API and import.

- **Records:** people, families and sources, each with a UUID, a version number for optimistic locking, and the GEDCOM ID it was imported with (`gedcomId`, such as `I23`) so import reports can refer to records without naming anyone. Export reuses that ID where it's still unique. Since #194, export also writes each record's UUID as `_UID`, and import makes a valid `_UID` the record's ID, so a downloaded file keeps its IDs when imported again (ADR 0014).
- **People** have a sex (male, female, other or unknown), names, events, attributes, notes and citations. A person may have no names, when none was recorded. Each name needs at least a given name, surname or nickname. The first name is the primary one.
- **Families have at most two partners, of any sex.** GEDCOM and Gramps allow only two, so a larger union couldn't be exported faithfully; other unions are separate families. A family may have one partner or none, when parents are unknown.
- **Children have a relationship to each partner:** birth, adopted, step, foster, other or unknown. A missing entry means birth, as in GEDCOM. This covers a child adopted by a step-parent but born to the other partner.
- **Events and attributes share one shape:** type, date (`dates.ts`), place, description, cause, age, notes and citations. Attributes also have a value. Anything not in the fixed lists is `custom` with a label. Ages are kept as written, such as `74y`.
- **Places are text**, with optional latitude and longitude. There are no place records until maps arrive.
- **Shared notes are copied** into each record that uses them, and exported inline. A shared note that nothing uses is kept raw.
- **Sources** have a title, author, publication, abbreviation, text and notes, and the name and call number of their repository. Repository records are kept raw; a source keeps its repository's GEDCOM ID so export can link them again. A GEDCOM 5.5.1 citation that describes its source in text instead of pointing to one becomes a new source.
- **Citations** point to a source and carry page or detail text, a quality from 0 to 3, a date, text and notes. In a real file most source detail sits in citations, not sources.
- **Unmapped GEDCOM is kept raw** on the nearest record, name, event or citation, as tags, values and pointers, and is written back on export. This covers media links, associations, restrictions and extension tags. Records the model doesn't hold, such as repositories, media and submitters, are kept whole. The app doesn't show any of it.
- **Change stamps are dropped** on import, from records of every type: `CHAN` holds the old program's last-edited time, not family data. The app keeps its own change times.
- **Dates:** Hebrew and French Republican dates are shown as written but not sorted; relationship names are in English only; export writes GEDCOM 5.5.1.
- **Text limits:** 500 characters for short text such as names, places and titles; 2,000 for page details, descriptions and values; 20,000 for notes and transcriptions.

## Consequences

- Import and export map to and from this model, and the editing forms follow it.
- A union of more than two people, or a note shared between records, can't round-trip exactly: each becomes separate families or copied notes.
- Raw GEDCOM survives export, but isn't searchable or editable in the app.
- A DynamoDB item holds at most 400 KB. The text limits keep ordinary records well under it; the API still checks the size of whole records (Milestone 3).
- Adding a field later is cheap, because stored records are validated with these schemas when read.
