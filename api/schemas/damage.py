from typing import Literal
from pydantic import BaseModel, Field

DSCode = Literal["DS0", "DS1", "DS2", "DS3", "DS4"]


class ElementAssessment(BaseModel):
    obs: str = Field(description="Brief visual observation of this structural element")
    ds: DSCode = Field(description="IN-CORE damage state for this element")


class BuildingAssessment(BaseModel):
    building: int = Field(description="Sequential building number in the scene")
    location_description: str = Field(description="Location in frame, e.g. 'left foreground'")
    color: str = Field(description="Dominant exterior color of the structure")
    stories: str | int | float = Field(description="Estimated number of stories")
    structure_type: str = Field(description="Structure type, e.g. 'wood-frame residential'")
    plan_type: str = Field(description="Floor plan shape, e.g. 'rectangular', 'L-shaped'")
    roof_type: str = Field(description="Roof form, e.g. 'gable', 'hip', 'flat'")
    roofCovering: ElementAssessment
    windowDoor: ElementAssessment
    roofSheathing: ElementAssessment
    roofWall: ElementAssessment
    overall: DSCode = Field(description="Final DS assignment using the rightmost-column rule")
    confidence_pct: int = Field(ge=0, le=100, description="Analyst confidence 0–100")
    rationale: str = Field(description="One sentence referencing the rightmost-column rule")


class MultiAssessmentResult(BaseModel):
    buildings: list[BuildingAssessment]
