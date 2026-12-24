"""Wind fragility and the Enhanced Fujita scale: concepts, with pointers to the primary sources."""

SOURCE_META = {
    "source": "Wind fragility and EF scale (summary; see Hazus and EF-scale documents)",
    "url": "https://incore.ncsa.illinois.edu/",
    "doc_type": "fragility_reference",
    "year": 2026,
}

TEXT = """
Wind fragility functions and the Enhanced Fujita scale

A fragility function gives the probability that a building reaches or exceeds a damage state at a given
wind speed. Wind fragility functions are commonly lognormal, described by a median wind speed (the speed at
which the probability is 50%) and a logarithmic standard deviation. Parameters differ by building archetype
and damage state; the values used in IN-CORE are in the IN-CORE fragility service, and Hazus documents its
own wind damage functions in the Hazus technical manuals in the knowledge base. Quote fragility parameters
only from those sources.

Enhanced Fujita (EF) scale, estimated 3-second gust: EF0 65–85 mph, EF1 86–110 mph, EF2 111–135 mph,
EF3 136–165 mph, EF4 166–200 mph, EF5 over 200 mph. EF ratings for a tornado come from the National Weather
Service damage survey; the TORAL model rates building damage states, not tornado intensity.

Using fragility with TORAL output: TORAL's damage states per building can be compared with the damage
expected from a fragility function at the surveyed wind speed, for example to check a fragility model
against observed damage. This needs a wind-speed estimate for each location, which TORAL does not produce.
"""
