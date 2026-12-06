// Excerpt: which screen content applies to a location right now.
//
// Trimmed and generalized. It shows the design and is not a runnable service.
//
// This one rule is used twice: the sync function applies it to decide what to
// push to a screen, and the dashboard's rotation preview mirrors it so an
// operator sees exactly what that location would be sent right now, not an
// approximation.
//
// Every push is the COMPLETE current list, never a diff. The screen deletes any
// cached file not in the list it just received, so there is no separate delete
// message to get wrong. An empty list is valid and means "show the idle screen".

type ContentRow = {
  media_url: string;
  duration_seconds: number | null;
  display_order: number | null;
  media_type: "image" | "video" | "gif" | "html";
  location_ids: string[] | null;
  target_all_locations: boolean | null;
  starts_at: string | null;
  ends_at: string | null;
};

const isWithinWindow = (row: ContentRow, now: number) => {
  if (row.starts_at && new Date(row.starts_at).getTime() > now) return false;
  if (row.ends_at && new Date(row.ends_at).getTime() < now) return false;
  return true;
};

const appliesTo = (row: ContentRow, locationId: string) =>
  row.target_all_locations === true || (row.location_ids ?? []).includes(locationId);

function activeContentFor(locationId: string, rows: ContentRow[], now = Date.now()): ContentRow[] {
  return rows
    .filter((row) => isWithinWindow(row, now) && appliesTo(row, locationId))
    .sort((a, b) => {
      const oa = a.display_order ?? Number.POSITIVE_INFINITY;   // empty order sorts last
      const ob = b.display_order ?? Number.POSITIVE_INFINITY;
      if (oa !== ob) return oa - ob;
      return a.media_url.localeCompare(b.media_url);            // stable, deterministic tiebreak
    });
}

// Not handled on purpose: a recurring-schedule column exists, but its format was
// never defined, so honoring it would mean guessing. It is documented as
// unimplemented instead.
export { activeContentFor };
