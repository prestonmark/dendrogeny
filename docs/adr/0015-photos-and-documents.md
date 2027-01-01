# 0015. Photos and documents

- Status: Accepted
- Date: 2026-12-31

## Context

The first release left out photo and document uploads (roadmap). Milestone 9 adds them. Today:

- No file is kept for longer than a week. The transfers bucket holds imports, exports and proposals, and deletes everything in it (ADR 0009).
- An imported file's media links are kept as raw GEDCOM and written back on download. The pictures they name aren't in the file, and the app doesn't show the links (ADR 0008).
- API requests and answers are capped at 6 MB, and family data is never kept in the browser's cache (ADR 0009).

The owner agreed these points while planning (#232):

- Photos and PDFs. No audio or video.
- A photo's location is removed before it leaves the device. The picture keeps its full size and quality, and the date it was taken.
- A person's main photo shows on their page, in lists and in the tree's boxes.
- Owners and editors add; every member sees. One photo can be linked to several people, families and sources.
- A deleted file can be put back for 30 days.
- At most 25 MB a file and 5 GB a tree.
- A ZIP download with the files comes later. Until then the only full copy is in AWS, and the app asks people to keep their originals.

## Decision

### Records and links (#233)

- **A `media` record** is a fourth type beside people, families and sources. It has a UUID, a version, its file's ID, format, size in bytes, a photo's width and height, and optionally a title, a date (`dates.ts`), a place and notes. It goes through the changes endpoint, with the same versions, conflicts and history as the others.
- **Links are on the person, family or source**, as a list of media IDs, as citations are. The other way round, a list of people on each photo, would need every photo of a person changed when they're merged or deleted, which can be more than one request allows. This way:
  - deleting a person or undoing it touches no photos;
  - merging two people joins two lists in one record;
  - a person's history shows photos being added to them and taken off them. Editing a photo's details doesn't change the person, so that shows in Recent changes only (#243);
  - GEDCOM already works like this.
- **Deleting media removes its links**, as deleting a source removes its citations.
- **Limits:** 500 media on one record, and 50 records linked to one photo or document, so that deleting it fits in one transaction. Undoing that takes 51 changes, so a request may now hold 60 instead of 50.
- **Only new links are checked.** A record's other links are still good: the version it's updated from had them, and deleting the media would have changed it. New links to media already in the tree are checked against the tree as read at one version, and the write is refused if the tree has changed since, as for a cascading delete (ADR 0009). That reads every record that can be linked, to count the links. Adding a photo and linking it in the same request reads nothing extra.
- A count kept on each photo was considered. Deleting a person with hundreds of photos would then have to change each photo's count, which is more than one transaction holds.
- **A main photo** (#240) is on the person: the ID of a small square file, and of the photo it was cropped from. It's a file of its own, as a face cut from a group photo's small version would be blurred. It stays if the photo it came from is deleted.
- **`GET /media`** gives a compact list of the tree's media, each with what it's linked to, and carries the tree version as its ETag, as the graph does (ADR 0002). The web app sorts, narrows and searches it in the browser. The graph gains only each person's main photo.

### Where files are kept (#234)

A private S3 bucket, `<project>-<env>-media-<account ID>`, set up as the transfers bucket is: encrypted, HTTPS only, nothing public, and open in a browser only to the site.

| Key                                        | Holds                                        | Kept                                   |
| ------------------------------------------ | -------------------------------------------- | -------------------------------------- |
| `uploads/<treeId>/<fileId>/<version>`      | What a browser sent, not yet checked         | A day                                  |
| `trees/<treeId>/<fileId>/original`         | The photo or PDF                             | While its file item exists (see below) |
| `trees/<treeId>/<fileId>/preview`, `small` | A photo to fill a screen, and one for a list | The same                               |

- **Keys hold only IDs**, never a title or file name.
- **Files never change.** A media record keeps its file for life, and a file belongs to one record. Another picture is another record.
- **Old versions are kept for 35 days** after a file is deleted, then S3 removes them. That matches the table's point-in-time recovery, so a restored table's files can be restored too. Only someone with AWS access can reach them, as with the table's backups: no function may read or delete an old version. An upload's old versions go after a day instead, as it may have been refused for holding a location.
- **A file item**, `FILE#<fileId>` in the tree's partition, says that a file was checked, its format and size, and what it takes up with its smaller versions. It's what the API trusts, not what the browser says.

### Preparing a photo (#237)

The browser does this, so a location never leaves the device and no function has to process pictures.

- **Only three hidden details are kept:** orientation, the date taken and the color profile. Everything else goes: EXIF, XMP, IPTC, embedded previews, and anything after the end of the picture. A list of what to keep is safer than a list of what to remove, because phones record a location in several places, including in a motion clip added to the end of the photo. It does mean that details such as the camera's model are lost, and that a photo with extra brightness for HDR screens, which phones keep as a second picture, looks as it does on other screens.
- **The picture itself isn't compressed again**, so its quality is the original's. The parts that may stay are copied as they are, by the code the API's check reads them with, and the details kept are written afresh in one fixed layout. The 25 MB limit is on what's left.
- **Smaller versions** are drawn by the browser: a preview at most 2,048 pixels across and a small one at most 400. Drawing them leaves all hidden details behind, and they're cleaned as well, as a browser may add some of its own. They are JPEGs, the right way up, with white where a photo is clear, and never larger than the photo. The media record's width and height are the right way up too.
- **HEIC:** most browsers can't show it, so it isn't stored. Safari can open one, so it makes a full-size JPEG of it, the only photo that's compressed again, and the date taken is read from the HEIC file. Any other browser refuses one, saying how to save it as JPEG. File pickers offer HEIC files everywhere, as otherwise they'd be grayed out with no reason given.
- **Drawn in a phone's colors:** a web page's usual range is narrower than a phone's, and drawing in it turned bright colors dull. So everything is drawn in Display P3.
- **Tried on a real iPhone (#237):** HEIC and JPEG photos kept their dates, up to 24 megapixels. A photo taken from the page itself came without one, so none is offered: the file's own date can't stand in, as it can be the day a photo was copied.
- **PDFs are uploaded as they are.** One can hold hidden details too, such as its author, and the help page says so.
- **File names aren't sent**, as they can say who is in a photo.
- **`pnpm photos:try`** serves a page for trying this on a real phone, where nothing leaves the phone. Only the end-to-end build has it.

### Uploading (#235)

1. The browser prepares the photo, then calls `POST /files` with its format and the size of each version. The API checks the role and how much the tree holds, and returns the file's ID and a presigned POST for each version, limited to its stated size and to 15 minutes. A preview may be at most 5 MB and a small version 500 KB.
2. The browser sends the files straight to `uploads/`.
3. `POST /files/:id/check` reads them and works out their format from what they hold, whatever was stated. It keeps a JPEG, PNG, WebP or PDF; the smaller versions must be photos of at most the pixels above. A photo may hold only its picture and the three details above, so a location is refused wherever it is. Anything else is deleted and refused with a reason.
   - It writes the file item first, expiring in a day, then stores the files in `trees/`, then adds the format and size to the item. Until then nothing can use the file. So if a check stops half way, the item still leads to the files, and they go with it.
   - It stores the bytes it read, not a copy of the upload, which a link that still works could have replaced.
   - Asked again, it gives the same answer. A kept file is never replaced.
4. `POST /changes` creates the media record and its links in one transaction, which also checks and claims the file item.

The API checks photos as well as the browser, because a request needn't come from our page. Both use the same code. It follows the parts of a file from start to end but doesn't draw the picture, so a photo with a damaged picture can pass. PDFs are only recognized.

The 5 GB limit adds up the tree's file items when an upload starts, counting smaller versions, and deleted files until they go. Several uploads at once can pass it by a few files.

### Adding from a page (#238)

- **Nothing is sent until the member presses Add.** They choose up to 20 files, which are made ready one at a time, as an open photo can take hundreds of megabytes of memory. Each then has its own title, date, place, note and people.
- **Each file is its own change**, with its links, so each has its own history entry and one that fails doesn't stop the others. Three are sent at once, but they're saved one at a time, because each changes the same person's record, and in the order they were chosen, which is the order they show in.
- **If someone else changes a person meanwhile**, the photo is added to their latest version, up to three times. The record's ID stays the same however often saving is tried, so a save whose answer was lost isn't made twice.
- **Progress** comes from `XMLHttpRequest`, as `fetch` can't say how much it has sent.

### A page for each (#239)

- **Its address is `/trees/:treeId/media/:mediaId`**, so members can send each other the link. `?person=` says whose page it was opened from: next and previous go through that person's photos, replacing the address, so that one press of Back leaves.
- **It shows the preview**, at most 2,048 pixels across. The original is fetched with its link and saved under the photo's title, because a link to another site can't name the file it downloads.
- **Editing** sends one change: the details if they changed, and each person linked or unlinked. If someone else changed a person meanwhile it's tried again, but if they changed the photo, their version is shown first, as for a person.
- **Everyone can be unlinked** (#242). Until a page listed all photos, someone had to stay linked, or it would have shown on no page.

### A main photo (#240)

- **It's a file like any other**, so uploading, checking, viewing, cloning, clearing and restoring need no rules of their own. It's at most 400 pixels across, so the one small JPEG is sent as all three versions. A person's record has its file, its size and the photo it came from, which isn't checked, as that photo may be deleted later.
- **It's cut out in the browser**, from the preview if that has enough pixels in the square to be sharp. If not, as for a small face in a large photo, the original is fetched.
- **Dragging is never the only way** to place the square: arrow keys, a button for each direction and a slider do the same.
- **The change decides what happens to the files.** It compares the main photos of the people it names before and after. One that's new is kept, and one that's gone expires in 30 days. One that moves between two of them, as when they're merged or that's undone, isn't touched. So each person updated or deleted is read first, and the write is refused if they've changed since.
- **Undoing or restoring after its file has gone** brings the person back without it. Otherwise an old main photo would stop a deleted person from ever coming back.
- **The graph gives only its file**, which adds about 0.5 MB, uncompressed, to a tree of 10,000 people who all have one. `GET /media` says whose main photo came from each photo, for the warning before deleting one.

### Main photos in the tree (#241)

- **Boxes stay one size.** The photo is a 52-pixel square at the left, with the words beside it. There's room for about 13 letters a line instead of 22, so a name can take three lines. Someone without one, or whose photo can't be loaded, has the same box as before.
- **Each is fetched once and kept in memory as a data URL**, as browsers may not keep the files themselves. The screen, the print and the saved image use the same one, so the saved file has no links in it that would stop working.
- **Only those near the screen are fetched**: in view or up to half a view beyond, six at a time, once the tree stops moving. Zoomed out until a face would be under 16 pixels, no more are.
- **Print and Save as image first fetch the rest.** If some can't be loaded, they go on without them and say how many. Printing from the browser's own menu can't wait, so it has only those already loaded.
- **Show photos**, in Options, turns them off everywhere in the tree. Turning them off is kept in the browser's storage, which says nothing about anyone. This differs from the choice of view (ADR 0013), which is in the address, as it changes what a link shows.
- **Dragging moves only the frame around the boxes**, instead of drawing each box again. On a phone-sized screen with its processor slowed six times, in a made-up tree of 10,000 people who all have a photo, usual views drag at full speed. With 766 boxes, 95% of the steps of a drag take at most 50 ms, and took 167 before.

### All photos, families and sources (#242)

- **One page lists everything**, at `/trees/:treeId/media`, for every member. `GET /media` already sends the whole tree's list, so sorting, narrowing and searching happen in the browser and nothing typed is sent. It shows 24 at a time, and each photo loads as it comes near the screen.
- **Newest added** uses the time its record was created, which `GET /media` now gives as `addedAt`. A cloned tree's were all created at about the same time, so those go by date taken, then title. One put back after being deleted counts as new.
- **A search finds** the start of any word of its title, its place, the names of the people linked, and the names of the partners in a family linked. Notes aren't in the list, so they aren't searched.
- **The search, order and number shown stay in memory**, so that coming back from a photo finds the same list, from its top. They're never in the address, as a name typed there would stay in browser history (ADR 0010).
- **Next and previous follow where it was opened**: `?person=`, with `&family=` or `&source=` for one of those on their page, or `?from=all` for all of them as last listed. Without a list to follow, as from a link, all of them go newest first.
- **A family's photos show with that family** on each partner's page, and a source's with its citations. They aren't mixed with the person's own, which say who is in them.
- **Families and sources wait behind a button** when adding and editing, as most photos are only of people. A family is found by the name of anyone in it. The limit of 50 links counts all three kinds together.

### Viewing (#235)

- **`POST /file-links`** gives presigned links for up to 100 of a tree's files, for any member. Each lasts 15 minutes. The key is built from the tree in the address, whose membership was checked, so a link can't reach another tree. Files the tree doesn't have, or that have gone, are left out of the answer.
- **Someone removed from a tree** can use the links they already have for up to 15 minutes.
- **Nothing is kept in the browser's cache:** links ask S3 to send `no-store`, as every API answer does. The app keeps what it has loaded in memory while it's open.
- **PDFs open in a new tab** from the bucket's address, so a script in one can't reach the app.
- **Lists and the tree** ask for links only for pictures near what's on screen, together, and use each until a minute before it stops working (#238). A picture that fails to load gets one fresh link.

CloudFront with signed cookies was considered. It would cache files closer to people, but needs a private key to look after and a second way to check who may see what. A family's use doesn't need it.

### Deleting and putting back (#236, #243)

The file item decides how long a file lives, using the table's own expiry (`ttl`):

| When                                              | The file item                              |
| ------------------------------------------------- | ------------------------------------------ |
| A file passes its check                           | Written, expiring in a day                 |
| A change starts using it                          | The expiry is removed, in that transaction |
| A change stops using it, such as deleting a photo | Set to expire in 30 days, in the same way  |
| Undo or restore uses it again                     | The expiry is removed                      |
| The tree is cleared or deleted                    | Deleted                                    |
| An owner removes a deleted photo's history (#211) | Deleted                                    |

- **When a file item goes, for any reason, the history function deletes the files.** It already reads the table's stream, with retries and a failure queue (ADR 0014). So there's one place that deletes files, and none are left behind when a tree is cleared.
- **A clear deletes the file items last**, once the media records have gone. One that stops part way leaves no photo without its file, and clearing again finishes it.
- **A clear during a file's check** deletes its item before the file is stored. The check then writes the item again, unusable and expiring in a day, so the file still goes, and asks for it to be uploaded again.
- **DynamoDB can take a few days to delete an expired item.** One past its time is treated as gone.
- **Undo is a normal change**, so it's refused if the file has gone (`file_missing`), and the page says why. The page asks for a link to the file first, so it doesn't offer to undo a deletion whose file has gone.
- **What comes back leaves out photos that no longer exist**, and the page says how many. This covers restoring an older version of a person, and undoing the deletion of a person, family or source: otherwise one photo deleted since would keep them from ever coming back. Undoing only an unlinking is refused instead, as there'd be nothing left to put back.
- **Removing a record's history deletes the files only it needs**: a deleted photo's own, or main photos a person had before. The API deletes their file items on condition that they have an expiry, so a file in use is never touched. If that fails after the copies have gone, the files still go within the 30 days.
- **After a clear, files go at once.** As now, a clear can't be undone in the app.

### Cloning and merging (#236)

- **A clone copies** media records, file items and files, under the same IDs in the new tree. The two trees' files are separate, so clearing one leaves the other's alone. The copying is done inside S3, by the job that copies the records. It writes the file items first, then copies the files, then writes the records. So if it fails, deleting the new tree deletes the files copied so far. Only files in use are copied: a deleted photo can't be put back in a clone, as it has no history. If the source is cleared meanwhile, the clone fails with `source_changed`.
- **Merging two people** keeps both lists without repeats, as it does for families and sources that are joined, and the kept person's main photo, or the other's if they have none (#240).
- **A merge that would give a record more than 500** is refused (`too_many_photos`).
- **A merged import** adds no files, as a GEDCOM file holds none.

### Restoring from a backup (#236)

A table restored to an earlier moment can name files that have been deleted since, and lacks files added since. S3 keeps deleted files as old versions for 35 days, the same as the table's recovery. `pnpm restore-files` compares the two, puts back what the table names and deletes what it doesn't. The [restore runbook](../runbooks/restore.md) says when to run it.

### GEDCOM (#244)

- **A download has an `OBJE` record** for each photo and document, linked from its people, families and sources. It has the title, date, place, notes and `_UID`, and names the file `media/<fileId>.jpg`, or `.png`, `.webp` or `.pdf`, as the later ZIP will. GEDCOM 5.5.1 has no tags for a photo's date and place, so they are `_DATE`, which Gramps reads, and `_PLAC`. The photo a person's main photo was cropped from comes first and is marked `_PRIM Y`, which some other programs read. None is marked if that photo has been deleted or taken off the person since.
- **Importing a download into the same tree** matches each `OBJE` record by its `_UID` and changes nothing. The record and every link to it are left out as the file is read, so the tree's own details and links stand, even if the file was edited in another program.
- **Importing into another tree**, or after a clear, keeps `OBJE` records raw, as today, because there's no file to show.

### Permissions

- Each function's role names the prefixes and actions it needs. The integration tests refuse a bucket action that a role doesn't allow, as they do for the main table since #230. Only the history function may delete a kept file.
- Clearing and cloning handle files (#236) before any page can upload (#238), so no release can leave files behind.
- Logs hold IDs, formats and sizes, never titles or file names.

### Cost

At about $0.023 per GB a month:

| Held                                                 | A month     |
| ---------------------------------------------------- | ----------- |
| One tree at its 5 GB limit: about 900 photos of 5 MB | about $0.12 |
| All 20 trees one person may own, all full            | about $2.30 |

Requests cost a fraction of a cent for a family's use. AWS includes 100 GB a month of downloads. No new function or fixed cost is added. The budget alerts from ADR 0004 still apply.

## Consequences

- Photos are as private as the rest of the tree: only signed-in members see them, and nothing is public.
- Changes, undo, history and merging work for photos without rules of their own, because media are records and links are fields.
- A lost AWS account would lose the photos, as there's no other copy until the ZIP download is built.
- Someone who removes a photo should know it can be put back for 30 days, and stays in backups for up to 35 more. The privacy page says so (#244).
- A browser that can't read or draw a photo can't upload it, as nothing on the server can prepare it instead.
- The app doesn't scan PDFs for harmful content. Only owners and editors can add them, and the browser's own viewer opens them.
- Marking where someone is in a picture, albums, and reading pictures that an imported file points to are left for later.
