import os
from dataclasses import dataclass


@dataclass
class Config:
    decision_base: str
    decision_model: str
    decision_key: str
    answer_base: str
    answer_model: str
    answer_key: str
    fill_base: str
    fill_model: str
    fill_key: str
    max_turns: int
    decision_timeout: float
    fill_timeout: float
    decision_retries: int
    fill_retries: int
    search_results: int
    obs_max_chars: int
    transcript_budget: int
    runs_dir: str
    brave_key: str
    tavily_key: str
    parallel_key: str
    decision_price_in: float
    fill_price_in: float
    fill_price_out: float
    answer_price_in: float
    answer_price_out: float
    search_price: float
    quiet: bool


def load(env=None):
    env = os.environ if env is None else env
    liquid_key = env.get("LIQUID_API_KEY", "")
    return Config(
        decision_base=env.get("ROCKO_DECISION_BASE_URL", "https://api.liquid.ai"),
        decision_model=env.get("ROCKO_DECISION_MODEL", "d1.2"),
        decision_key=env.get("ROCKO_DECISION_API_KEY", liquid_key),
        answer_base=env.get("ROCKO_ANSWER_BASE_URL", "https://api.mistral.ai/v1"),
        answer_model=env.get("ROCKO_ANSWER_MODEL", "mistral-small-2603"),
        answer_key=env.get("ROCKO_ANSWER_API_KEY", env.get("MISTRAL_API_KEY", "")),
        fill_base=env.get("ROCKO_FILL_BASE_URL", "https://api.liquid.ai/openai/v1"),
        fill_model=env.get("ROCKO_FILL_MODEL", "lfm3-1.7b"),
        fill_key=env.get("ROCKO_FILL_API_KEY", liquid_key),
        max_turns=int(env.get("ROCKO_MAX_TURNS", "8")),
        decision_timeout=float(env.get("ROCKO_DECISION_TIMEOUT", "20")),
        fill_timeout=float(env.get("ROCKO_FILL_TIMEOUT", "15")),
        decision_retries=int(env.get("ROCKO_DECISION_RETRIES", "1")),
        fill_retries=int(env.get("ROCKO_FILL_RETRIES", "1")),
        search_results=int(env.get("ROCKO_SEARCH_RESULTS", "5")),
        obs_max_chars=int(env.get("ROCKO_OBS_MAX_CHARS", "3000")),
        transcript_budget=int(env.get("ROCKO_TRANSCRIPT_BUDGET", "24000")),
        runs_dir=env.get("ROCKO_RUNS_DIR", "runs"),
        brave_key=env.get("ROCKO_BRAVE_API_KEY", ""),
        tavily_key=env.get("ROCKO_TAVILY_API_KEY", ""),
        parallel_key=env.get("ROCKO_PARALLEL_API_KEY", env.get("PARALLEL_API_KEY", "")),
        decision_price_in=float(env.get("ROCKO_DECISION_PRICE_IN", "0.02")),
        fill_price_in=float(env.get("ROCKO_FILL_PRICE_IN", "0.08")),
        fill_price_out=float(env.get("ROCKO_FILL_PRICE_OUT", "0.20")),
        answer_price_in=float(env.get("ROCKO_ANSWER_PRICE_IN", "0.15")),
        answer_price_out=float(env.get("ROCKO_ANSWER_PRICE_OUT", "0.60")),
        search_price=float(env.get("ROCKO_SEARCH_PRICE", "0.001")),
        quiet=False,
    )
