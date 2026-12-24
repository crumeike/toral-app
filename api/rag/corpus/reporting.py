"""How TORAL reports should be written (the app's own guidance, not an official standard)."""

SOURCE_META = {
    "source": "TORAL report guidance",
    "url": "https://github.com/crumeike/TORAL",
    "doc_type": "reporting_guidance",
    "year": 2026,
}

TEXT = """
Writing a TORAL damage report (app guidance)

A report should let a reader check every damage state it states.
1. Event and survey: the event name and date if known, location, imagery source and capture date, and the
   detection model used.
2. Inventory: how many buildings were assessed and how many fell in each damage state, from TORAL's output.
   Do not recount buildings from the images.
3. Per building, where discussed: the damage state, which element decided it under the IN-CORE matrix
   (roof covering, windows and doors, roof sheathing, roof-to-wall connection), and what is visible.
4. Uncertainty: say when a view is partly blocked, distant or blurred, and recommend field verification
   for DS3 and DS4 buildings and for low-confidence detections.
5. Recommendations: restrict access to DS3 and DS4 buildings until inspected by an engineer; weatherize
   open roofs; note hazards such as downed lines and debris.

Pitfalls:
- Roof covering loss alone, however extensive, is not DS4; DS4 needs more than 35% of the roof sheathing
  failed or a roof-to-wall connection failure.
- Missing shingles (roof covering) are not structural roof failure.
- Name the deciding element for every damage state you state.
- Do not cite figures, events or documents that are not in the session data or the knowledge base.
"""
