# Screen content sync

Each location has one shared screen that shows content (advertisers' images
and videos). Operators manage that content in the dashboard. This is how a
change in a table reaches the physical screen.

```mermaid
flowchart LR
  A["Operator edits content"] --> T["Database trigger<br/>works out which locations are affected"]
  T -->|"async HTTP from the database"| F["Sync function<br/>re-queries current active content"]
  F -->|"broadcast on that port's channel"| G["Charger gateway"]
  G -->|"live connection"| P["Screen port"]
  P -->|"reports received or failed"| G
```

## Design decisions

- **Every push is the complete current list, never a diff.** The port deletes
  any cached file that is not in the list it just received. There is no
  separate delete message: sending the full list every time is what drives
  cleanup. An empty list is valid and means "show the idle screen".
- **The trigger decides who is affected,** the function decides **what** they
  get. The trigger takes the union of locations on the old and new row, or
  every location if either side targets all. The function never recomputes
  "who", and it always queries current state at push time, so there is one
  source of truth for "what is active".
- **Active means:** switched on and inside its start and end window, if set.
- **Sorted deterministically:** by display order (empty last), then by URL as a
  tiebreak, so two pushes of the same data are identical.
- **Only the screen-driving port receives pushes.** The other port at a
  location has no display, and pushing to it would make it cache media it can
  never show.
- **Reports back:** the port says whether it received the list and, if a
  download failed, which item. A failure raises a warning alert. A timestamp
  records "this port reported on a sync attempt", which is deliberately not
  claimed as "the sync fully succeeded".
- **The trigger's secret lives in a vault,** not in a migration file.

## The preview

Operators schedule overlapping items that rotate together. Adding blindly
would make it impossible to know how a new item fits. The dashboard shows the
day's loop for a location with the draft item included, so you can see the
loop before saving.

The preview reuses **the same rule** as the sync function (which items apply
to this location, and whether now is inside their window), so what the
operator sees is what that location would actually receive. See
[`content-window.ts`](../code/backend/content-window.ts).

## Not done

A recurring-schedule column exists in the table but its format was never
defined, so the sync function does not evaluate it. Honoring it would have
meant guessing a format. It is documented as unimplemented instead.
