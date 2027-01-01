# 0013. Tree views

- Status: Accepted
- Date: 2026-12-29

## Context

The tree page has one view (ADR 0010): an hourglass centered on one person, with their ancestors above and their descendants below. The first relatives invited found it confusing for two reasons. #154 fixed the first: the lines didn't show which partner each child came from. The second is what the view leaves out. They expected to see a person's whole family: brothers and sisters, aunts and uncles, cousins, nieces and nephews. The hourglass shows only someone's direct line.

The hourglass is still useful for tracing a line back, and it stays. The tree page needs a second view, and a way to switch between them that leaves room for more views later, such as a fan chart.

## Decision

### Two views, and a switch (#156)

- **Whole family**, the new view, opens by default. **Hourglass** is today's view, unchanged.
- **The switch** is a pair of links above the tree, labelled "Whole family" and "Hourglass". The current one is marked with `aria-current`. It sits beside the Options button (below).
- **The view is in the address**, as `view=hourglass`. The default, Whole family, has no parameter, so existing links and bookmarks open the new default. Tapping someone, Back and reloading all keep the view. An unknown value falls back to the default, as other search parameters do.
- **Switching keeps the person in the center** and drops `up` and `down`, so each view opens at its own size. The two views count generations differently (below), so carrying the numbers across would surprise people.
- **Each view has its own usual numbers and limits**, kept in `apps/web/src/tree/views.ts` with no layout code, so reading the address doesn't download the layouts. An address asking for more than a view allows, such as `up=7` in Whole family, shows the most it allows. The usual number for the view shown is left out of the address.
- **The view isn't remembered between visits**, only in the address. That keeps it out of the browser's storage and keeps the default the same for everyone. A member who prefers the hourglass can bookmark it.
- **Print and Save as image** show the view on screen. The picture's title says which view it is.

### Controls (#160)

Members could show more generations but not fewer, and every feature so far has added a button above the tree. With a view switch as well, the row would wrap onto three lines on a phone. Instead:

- **Above the tree** sit only the view switch and an **Options** button. Zoom in, Zoom out and Center stay on the tree itself, as now.
- **Options opens a panel** below it, following the disclosure pattern: the button says whether it's open (`aria-expanded`), and the panel is ordinary page content, not a menu. It stays open while a member uses it, so they can step through several generations, and closes from the button or with Escape, which returns focus to the button.
- **The panel holds:**
  - **Generations above** and **Generations below**, each a stepper: a "Fewer" button, the number, and a "More" button. Their names say which they change, such as "Fewer generations above", and the number is announced when it changes, as "4 generations above". A button is turned off at the view's limit: 1 to 10 above and 0 to 10 below in the Hourglass, and 1 to 4 above and 0 to 4 below in Whole family. It's turned off with `aria-disabled` rather than `disabled`, so a button that reaches its limit while it has focus keeps it.
  - **Print** and **Save as image**, moved from the row above the tree.
  - **Show photos**, a checkbox (#241, ADR 0015).
- **The numbers stay in the address** as `up` and `down`, as now, and are left out when they're the view's default. Each step replaces the address, as "More generations" did, so Back leaves the tree rather than taking one step back; stepping from 1 to 10 would otherwise take 10 presses of Back to leave.
- **Later features go in the panel**, not in new buttons above the tree.

### The tree uses the whole window (#161, #164)

Every page in the app sat in a column at most 1024px wide, and the tree's own area was at most 640px tall. On a large screen most of the window stayed empty, and the tree, which can be very wide, was a small box in the middle.

- **The header and footer are as wide as the window**, on every page inside the app.
- **The tree page is as wide as the window**, with the usual small margins. Every other page's body keeps a centered reading column, at most 1024px wide, so forms and lists don't stretch across a wide screen. (#161 first made every page full width; on a wide monitor that spread forms and lists too far, so #164 brought the column back.)
- **Standalone text pages keep their own, narrower column**: the help page, the privacy page, sign-in and the goodbye page.
- **The tree takes the height left** in the page after the controls above it, the link and instructions below it, and the footer, so on a computer everything is on screen without scrolling the page. It's plain CSS: the tree's frame grows to fill the page's column (`flex-1`). It's at least 20rem tall, so on a short window, such as some phones, the page scrolls on to what's below.
- **It opens as now**, centered on the person at the usual size. A bigger window shows more of the tree around them, and resizing keeps the same point in the middle.
- **Printing is unchanged**: the picture is the whole tree as set up, whatever the window's size.

### What Whole family shows

Centered on one person, the view shows their blood relatives within a number of generations, each with their partners beside them:

- **Up** counts generations of ancestors, and with them each ancestor's other descendants. With 1 up, the view shows parents, siblings and half-siblings. With 2 up, it adds grandparents, aunts and uncles, and first cousins. With 3 up, it adds great-aunts and great-uncles and second cousins.
- **Down** counts generations below the person, for everyone shown: the person's children and grandchildren, and their siblings' and cousins' children and grandchildren. Every branch stops at the same row, so the bottom of the chart is even.
- **The defaults are 2 up and 2 down**, so the view reaches from grandparents to grandchildren. The maximum is 4 each way, which is about third cousins. Beyond that the chart is too wide to read, and the Hourglass reaches further back, to 10 generations.
- **Partners** of blood relatives sit beside them. Partners' own parents, brothers and sisters aren't shown: a member can tap a partner to center the tree on them.
- **Every family of an ancestor is shown**, so half-siblings and half-aunts and half-uncles appear with the other parent beside them. The exception is below, under "Couples stay together".
- **Missing parents** get placeholders only in the direct line, as in the hourglass, so editors can add them there.
- **Someone reached by two paths**, as when cousins marry, appears in each place, marked as repeated, as in the hourglass.
- **Choosing which family to show above someone** who is a child in more than one (ADR 0010) works the same way in both views.

### Layout

- **Our own layout, as pure, test-first functions** (#157), next to the hourglass's in `apps/web/src/tree`. It returns the same boxes and connectors (#154), so the drawing, keyboard, screen-reader outline, printing and Save as image work for both views. Lines follow the #154 rules in both: each couple's children hang from one line dropped from between them, and lines from different families never run along the same stretch.
- **Each side of the family stays on its side.** The father's brothers and sisters, and their families, sit to the left of him. The mother's sit to the right of her. Further up, the same holds for each ancestor couple. The person and their brothers and sisters sit together under their parents, in the order recorded. Each direct-line ancestor sits at the end of their own brothers and sisters nearest their partner, and their other marriages go on their outer side.
- **Couples stay together (#157).** Some relatives would have to sit between a direct-line couple. For example, if the father's mother later married again, her side of the family sits to her right, which is towards the mother. Her children by that marriage, the father's half-brothers and sisters, would land between the father and the mother. At 3 or 4 up, the same is true of the great-aunts' and great-uncles' families on the father's mother's side and the mother's father's side. No flat drawing can show them there without either pushing the couple apart or crossing lines, and the first relatives found lines hard to follow. So every direct-line couple sits side by side with nobody between, and no lines cross. Relatives on that inner side are shown down to the row above the couple: the grandmother's later husband appears beside her, and a great-aunt appears with her partner, but their children don't.
- **A marker shows where children are left out.** The layout reports each family whose children it leaves out, with how many and where their line would drop. The drawing (#158) shows a marker there: a short line down from where their line would drop, to a dashed tag such as "2 more". Centering the tree on either parent shows them, and the tag's tooltip says so. The tag is only a picture, not a button, so the tree keeps its one tab stop; the outline says the same in words. Branches that stop at the bottom row aren't marked, since every branch stops there.
- **Pieces are pushed together row by row.** Each relative's own family below them is laid out as in the hourglass. These blocks, and each side of the family, are then pushed together as close as they can go without boxes overlapping or lines from different families running along the same stretch. A direct-line couple can end up more than one box apart when their sides need room above them, with a straight line between them. Lines below a direct-line ancestor's row stay on their own side of them, so the line down to the couple's children never runs through another family's.
- **Graph layout libraries were considered and not chosen.** dagre, d3-dag and ELK lay out general graphs. None of them knows that partners sit side by side with their children's line dropping from between them, and that is the hard part here. Their output would need the same rules applied afterwards, and the download would grow by tens to hundreds of KB. The hourglass layout already does the hard parts: partners on both sides, blocks that can't overlap, and lines that don't share a stretch. The family view grows from it.
- **Keyboard and outline (#158).** The arrow keys need no change: up goes to the first parent shown, down to the leftmost child, and left and right along the row, which now holds brothers, sisters and cousins. The screen-reader outline adds, for the person and each ancestor, a "Brothers and sisters" list, each with their own partners and children, and for each ancestor an "Other partners and children" list for their families other than the direct line. A family whose children are left out says "2 children not shown here". The Hourglass's outline is unchanged.
- **Budget:** the default view of a 10,000-person tree lays out in a few milliseconds, as the hourglass does (ADR 0010). It measured well under a millisecond, and 4 up and 4 down under 20 milliseconds even when that showed all 10,000 people.

### More views later

A new view is a name in the `view` parameter, a link in the switch, and a layout function that returns boxes and connectors. Views that aren't boxes and lines, such as a fan chart, would also need their own drawing and outline. None is planned yet.

## Consequences

- The tree opens with more people on screen than before. A phone shows part of it at the usual size, and members pan or zoom out to see the rest. The view opens centered on the person, as the hourglass does.
- Two layouts to maintain. They share their pieces, types and tests, and the shared rules are checked on generated trees for both.
- Some relatives on the inner sides need a tap to see: the children of a grandparent's later marriage on the father's mother's or the mother's father's side, and at 3 or 4 up, the families of the great-aunts and great-uncles on those sides.
- Wide families make wide charts. At the maximum of 4 up, a large family can be hundreds of boxes across, which SVG handles, though it takes some panning.
- Links to the tree without `view` change meaning: they used to open the hourglass and now open Whole family. Nothing outside the app links to the tree page, so nothing breaks.
- Print and Save as image take one more tap, inside Options. They're occasional, and the toolbar stays one line on a phone.
- The help page describes both views, the switch, the Options panel and the marker (#158).
