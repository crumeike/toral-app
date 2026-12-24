"""IN-CORE damage-state criteria for archetypes T1–T5, exactly as used to label the TORAL dataset."""

SOURCE_META = {
    "source": "IN-CORE damage-state criteria (TORAL paper, Table S2)",
    "url": "https://incore.ncsa.illinois.edu/",
    "doc_type": "damage_standard",
    "year": 2026,
}

TEXT = """
IN-CORE damage states for wood-frame archetypes T1–T5

The TORAL and TornadoNet datasets were labelled with the IN-CORE five-level damage-state classification:
DS0 Undamaged, DS1 Slight, DS2 Moderate, DS3 Extensive, DS4 Complete. For archetypes T1–T5 the damage state
comes from a decision matrix over four building elements (TORAL paper supplement, Table S2).

Roof covering: DS1 2–15% damaged. DS2 15–50% damaged. DS3 more than 50% damaged. DS4 more than 50% damaged
(typically).
Windows and doors: DS1 one window or door failure. DS2 two or three failed. DS3 more than three failed.
DS4 more than three failed (typically).
Roof sheathing: DS1 no roof sheathing failure. DS2 1–3 sections of roof sheathing failed. DS3 more than 3
sections and less than 35% of roof sheathing failed. DS4 more than 35% of roof sheathing failed.
Roof-to-wall connection: DS1, DS2 and DS3 no roof-to-wall connection failure. DS4 roof-to-wall connection
failure.

DS0 Undamaged: a building that meets none of the DS1 criteria.

How to combine the elements: the criteria in the four rows are combined with and/or. The building's damage
state is the highest state reached by any single element. Either more than 35% of the roof sheathing failed
or any roof-to-wall connection failure is enough for DS4 on its own. DS4 does not require wall collapse: a
house whose roof structure has been lifted or lost is DS4 even if its walls still stand. Roof covering loss
alone, however extensive, does not make a building DS4.
"""
