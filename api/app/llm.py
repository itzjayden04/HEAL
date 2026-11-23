"""LLM client. DeepSeek via the OpenAI SDK, with a stub when no key is set.

The LLM only writes prose (rationales, drafts). It never decides a number,
a tier, or whether something is allowed.
"""

import logging
from typing import Protocol

from app.config import get_settings

log = logging.getLogger(__name__)


class LLMClient(Protocol):
    name: str

    def complete(self, system: str, user: str, max_tokens: int = 400) -> str: ...

    def complete_json(self, system: str, user: str, max_tokens: int = 800) -> dict | None: ...


class StubLLM:
    """Used when DEEPSEEK_API_KEY is missing, so the app runs fully offline."""

    name = "stub"

    def complete(self, system: str, user: str, max_tokens: int = 400) -> str:
        text = " ".join(line.strip() for line in user.strip().splitlines() if line.strip())
        return f"(Offline draft, no DeepSeek key set) {text[:300]}"

    def complete_json(self, system: str, user: str, max_tokens: int = 800) -> dict | None:
        return None  # callers fall back to their deterministic path


class DeepSeekLLM:
    name = "deepseek"

    def __init__(self, api_key: str, base_url: str, model: str) -> None:
        from openai import OpenAI

        self._client = OpenAI(api_key=api_key, base_url=base_url, timeout=30)
        self._model = model

    def complete(self, system: str, user: str, max_tokens: int = 400) -> str:
        try:
            resp = self._client.chat.completions.create(
                model=self._model,
                messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
                max_tokens=max_tokens,
                temperature=0.2,
            )
            return resp.choices[0].message.content or ""
        except Exception as exc:  # keep the demo alive if the API hiccups
            log.warning("DeepSeek call failed, falling back to stub: %s", exc)
            return StubLLM().complete(system, user, max_tokens)

    def complete_json(self, system: str, user: str, max_tokens: int = 800) -> dict | None:
        """JSON mode. Returns None on any failure so the caller can fall back."""
        import json

        try:
            resp = self._client.chat.completions.create(
                model=self._model,
                messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
                max_tokens=max_tokens,
                temperature=0,
                response_format={"type": "json_object"},
            )
            return json.loads(resp.choices[0].message.content or "")
        except Exception as exc:
            log.warning("DeepSeek JSON call failed, using the keyword path: %s", exc)
            return None


_client: LLMClient | None = None


def get_llm() -> LLMClient:
    global _client
    if _client is None:
        s = get_settings()
        if s.deepseek_api_key:
            _client = DeepSeekLLM(s.deepseek_api_key, s.deepseek_base_url, s.deepseek_model)
        else:
            _client = StubLLM()
    return _client
