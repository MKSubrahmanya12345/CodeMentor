from agents import ModelSettings
from agents.extensions.models.litellm_model import LitellmModel
from .config import (
    BEDROCK_FAST_MODEL_ID,
    BEDROCK_MODEL_ID,
    MODEL_PROVIDER,
    OPENAI_FAST_MODEL,
    OPENAI_MODEL,
)

SETTINGS = ModelSettings(temperature=0)


def get_model(fast: bool = False) -> LitellmModel | str:
    if MODEL_PROVIDER == "bedrock":
        mid = BEDROCK_FAST_MODEL_ID if fast else BEDROCK_MODEL_ID
        return LitellmModel(model=f"bedrock/converse/{mid}")
    return OPENAI_FAST_MODEL if fast else OPENAI_MODEL
