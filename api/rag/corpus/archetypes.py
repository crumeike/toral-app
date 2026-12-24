"""IN-CORE archetypes: what is known in this app's sources."""

SOURCE_META = {
    "source": "IN-CORE archetypes (TORAL paper)",
    "url": "https://incore.ncsa.illinois.edu/",
    "doc_type": "archetype_reference",
    "year": 2026,
}

TEXT = """
IN-CORE tornado archetypes T1–T19

IN-CORE defines 19 structural archetypes for tornado damage (T1–T19), with archetype-specific damage
indicators (van de Lindt et al., 2023, cited in the TORAL paper). The tornado fragility portfolio for these
19 archetypes comes from Memari, M., Attary, N., Masoomi, H., van de Lindt, J. W., Pilkington, S. F.,
Ameri, M. R. and Mahmoud, H. (2018), "Minimal Building Fragility Portfolio for Damage Assessment of
Communities Subjected to Tornadoes", Journal of Structural Engineering,
doi:10.1061/(ASCE)ST.1943-541X.0002047. That paper's table is the authoritative definition of T1–T19. The buildings in the TORAL dataset are
mostly archetypes T1–T5: residential wood-frame structures with varying plan dimensions and roof
configurations. Their damage states follow the T1–T5 decision matrix over roof covering, windows and
doors, roof sheathing and roof-to-wall connections.

The exact definition of each archetype (plan size, roof shape and other attributes) is set in the IN-CORE
documentation, not in this app's sources. When asked to name an archetype for a building, describe what is
visible (number of stories, roof shape such as gable or hip, wall cladding) and say that the archetype
assignment should be checked against the IN-CORE definitions. Do not state construction eras, wind speeds
or damage thresholds for individual archetypes unless a cited source gives them.
"""
