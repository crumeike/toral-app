"""Reading damage from street-view images, consistent with the IN-CORE T1–T5 matrix; ATC-20 placards."""

SOURCE_META = {
    "source": "Visual damage indicators (IN-CORE matrix) and ATC-20 placards",
    "url": "https://www.atcouncil.org/",
    "doc_type": "field_assessment",
    "year": 2026,
}

TEXT = """
Reading damage states from street-view images

Roof covering (non-structural): count the share of the roof covering lost. 2–15% is DS1, 15–50% is DS2,
more than 50% is DS3. Roof covering loss alone never reaches DS4.
Windows and doors: one failure is DS1, two or three DS2, more than three DS3.
Roof sheathing (structural): look for bare deck or missing panels. 1–3 failed sections is DS2; more than 3
sections but less than 35% of the deck is DS3; more than 35% of the deck is DS4.
Roof-to-wall connection (structural): any failure is DS4, such as the roof lifted, shifted off the wall
line, partly separated or gone.
The building's damage state is the highest reached by any one of these elements.

What street-view images cannot show well: the far side of the roof, interior damage, and roof decks hidden
by tarps or debris. A tarp usually means the roof needed covering; check under it before confirming the
damage state.

ATC-20 safety placards (post-event building safety evaluation; the ATC-20 document is in the knowledge
base): INSPECTED (green), no apparent hazard found; RESTRICTED USE (yellow), entry limited to specified
areas or conditions; UNSAFE (red), do not enter. Placards are assigned by trained evaluators on site.
IN-CORE damage states and placards are different systems with no official one-to-one mapping; do not
present one as equal to the other.

Field priorities: life safety first (signs of occupants, unstable structures, downed power lines), then
document each damaged element with photos, then confirm the damage state against the matrix.
"""
