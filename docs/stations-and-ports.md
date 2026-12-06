# Stations and ports

## The discovery

The system started with one table, `stations`, for everything. Late in the
build I learned that each physical location has **two independent charging
ports**, each with its own complete hardware stack, so two cars can charge at
once. Only a handful of columns (name, address, map position) described the
location. Everything else (readings, connection, sessions, QR codes, commands)
described one port.

So the model had to change from "station" to two concepts:

- **Location** (a kiosk): name, address, map position, one shared screen.
- **Port:** the technical unit. One connection, one set of readings, one
  active session at most.

## Rename, don't add a child table

Every existing foreign key to the station table already meant "port":
sessions, alerts, QR tokens and commands all described one board. Only seven
columns were truly location-level.

So I **renamed `stations` to `ports`** and created a new `stations` table
above it. Existing ids stayed valid as port ids, every foreign key value was
already correct, and the columns became pure renames. Creating a separate
`ports` table and minting new ids would have done the same job with more
moving parts, and would have invalidated the simulator's ids for no gain.

## The cost of that choice, and how I paid it

Renaming a table silently re-points every unqualified reference inside every
function body at the **new** table. A function that looked up a port id in the
location table would find nothing and return an empty result. No error, just a
wrong number.

So the migration:

- dumped the live catalog to find every dependent object: 20 functions, 15
  triggers and 8 tables carrying a station reference (the full live schema was
  recorded as a baseline file in the same change)
- rewrote every one of them **in the same migration,** with no window between
  the rename and the rewrite
- dropped and rebuilt the view that depended on moved columns
- ran in one transaction

## Safety: stopping one port must never stop its sibling

Two independent mechanisms make that true by construction:

1. **Addressing.** Each port listens on its own broadcast channel. A command
   aimed at one port structurally cannot reach the other.
2. **The database.** The function that cancels sessions on an emergency
   shutdown used to take a station. After the split that would have cancelled
   the car charging on the sibling port. It now takes a port.

I verified this behaviorally before applying the migration: cancelling one
port's session left the other port's session active.

## Smaller consequences

- "The current session here" must be scoped by port. Scoped by location it
  would return two rows whenever both ports are busy, which would have broken
  the driver's "stop my session" path at the busiest moment.
- The voltage alert had to become session-aware per port. Per location, a car
  charging on one port would hide a fault on the idle sibling.
- Alerts carry the port, so the operator sees "Location, Port 2" instead of a
  coin flip about which board reported.
- Only one port per location drives the shared screen. The other is skipped
  by content pushes, so it never caches media it can never show.
- Each port gets its own QR code, so a location has two.
- The charger gateway rejects the old identifier outright. A hard cutover, no
  compatibility window, because silently accepting the old name would let the
  one identity that must never be ambiguous arrive under a name that now
  means two boards.
