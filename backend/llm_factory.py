"""
Multi-Provider LLM Factory with Smart Automatic Failover.

Supports:
- Google Gemini (gemini-3.8-flash, gemini-3.5-flash-lite, gemini-3.5-flash)
- FreeLLMAPI unified router (https://github.com/tashfeenahmed/freellmapi -> /v1)
- Direct OpenAI-compatible free-tier providers: Groq, OpenRouter, Cerebras, or Custom /v1
"""

import json
import time
from dataclasses import dataclass
from typing import Any, Dict, Generator, List, Optional, Tuple

import requests
from google import genai
from google.genai import types

from .config import get_api_key, get_env


@dataclass
class ProviderRoute:
    id: str
    provider: str
    label: str
    model: str
    kind: str  # "gemini" | "openai_compat"
    base_url: str = ""
    api_key: str = ""
    tier: str = "free"
    priority: int = 10


class LLMFactory:
    """Manages multiple LLM providers with health cooldowns and automatic failover."""

    def __init__(self) -> None:
        # route_id -> unix timestamp when cooldown ends
        self._cooldowns: Dict[str, float] = {}
        self._last_errors: Dict[str, str] = {}

    def get_all_routes(self) -> List[ProviderRoute]:
        """Build the current ordered catalog of provider routes from active env config."""
        routes: List[ProviderRoute] = []
        gemini_key = get_api_key()

        # 1. Google Gemini routes (native google-genai SDK)
        routes.append(
            ProviderRoute(
                id="gemini:gemini-3.8-flash",
                provider="gemini",
                label="Gemini 3.8 Flash",
                model="gemini-3.8-flash",
                kind="gemini",
                api_key=gemini_key,
                tier="Primary · Fast Bilingual",
                priority=1,
            )
        )
        routes.append(
            ProviderRoute(
                id="gemini:gemini-3.5-flash-lite",
                provider="gemini",
                label="Gemini 3.5 Flash-Lite",
                model="gemini-3.5-flash-lite",
                kind="gemini",
                api_key=gemini_key,
                tier="High-Quota Fallback",
                priority=2,
            )
        )
        routes.append(
            ProviderRoute(
                id="gemini:gemini-3.5-flash",
                provider="gemini",
                label="Gemini 3.5 Flash",
                model="gemini-3.5-flash",
                kind="gemini",
                api_key=gemini_key,
                tier="Backup Gemini",
                priority=3,
            )
        )

        # 2. FreeLLMAPI Gateway (tashfeenahmed/freellmapi unified /v1 router)
        freellm_url = get_env("FREELMAPI_BASE_URL", "")
        freellm_key = get_env("FREELMAPI_API_KEY", "")
        freellm_model = get_env("FREELMAPI_MODEL", "auto")
        routes.append(
            ProviderRoute(
                id="freellmapi",
                provider="freellmapi",
                label=f"FreeLLMAPI ({freellm_model})",
                model=freellm_model,
                kind="openai_compat",
                base_url=freellm_url.rstrip("/"),
                api_key=freellm_key or ("freellmapi-local" if freellm_url else ""),
                tier="87-Provider Router",
                priority=4,
            )
        )

        # 3. Groq (ultra-fast free tier)
        groq_key = get_env("GROQ_API_KEY", "")
        groq_model = get_env("GROQ_MODEL", "llama-3.3-70b-versatile")
        routes.append(
            ProviderRoute(
                id="groq",
                provider="groq",
                label=f"Groq · {groq_model}",
                model=groq_model,
                kind="openai_compat",
                base_url="https://api.groq.com/openai/v1",
                api_key=groq_key,
                tier="Free · Ultra-Fast",
                priority=5,
            )
        )

        # 4. OpenRouter (free open-weight models)
        or_key = get_env("OPENROUTER_API_KEY", "")
        or_model = get_env("OPENROUTER_MODEL", "meta-llama/llama-3.3-70b-instruct:free")
        routes.append(
            ProviderRoute(
                id="openrouter",
                provider="openrouter",
                label=f"OpenRouter · {or_model.split('/')[-1]}",
                model=or_model,
                kind="openai_compat",
                base_url="https://openrouter.ai/api/v1",
                api_key=or_key,
                tier="Free Pool",
                priority=6,
            )
        )

        # 5. Cerebras (high-speed free inference)
        cer_key = get_env("CEREBRAS_API_KEY", "")
        cer_model = get_env("CEREBRAS_MODEL", "llama-3.3-70b")
        routes.append(
            ProviderRoute(
                id="cerebras",
                provider="cerebras",
                label=f"Cerebras · {cer_model}",
                model=cer_model,
                kind="openai_compat",
                base_url="https://api.cerebras.ai/v1",
                api_key=cer_key,
                tier="Free · Wafer-Scale",
                priority=7,
            )
        )

        # 6. Custom OpenAI-compatible /v1 endpoint
        cust_url = get_env("CUSTOM_LLM_BASE_URL", "")
        cust_key = get_env("CUSTOM_LLM_API_KEY", "")
        cust_model = get_env("CUSTOM_LLM_MODEL", "gpt-4o-mini")
        routes.append(
            ProviderRoute(
                id="custom_openai",
                provider="custom_openai",
                label=f"Custom /v1 · {cust_model}",
                model=cust_model,
                kind="openai_compat",
                base_url=cust_url.rstrip("/"),
                api_key=cust_key,
                tier="Custom OpenAI-Compat",
                priority=8,
            )
        )

        return routes

    def _is_configured(self, route: ProviderRoute) -> bool:
        if route.kind == "gemini":
            return bool(route.api_key)
        if route.provider == "freellmapi":
            return bool(route.base_url)
        return bool(route.base_url and route.api_key)

    def _is_in_cooldown(self, route_id: str) -> bool:
        until = self._cooldowns.get(route_id, 0.0)
        return time.time() < until

    def _mark_cooldown(self, route_id: str, error_text: str) -> None:
        self._last_errors[route_id] = error_text[:220]
        err_low = error_text.lower()
        if "404" in err_low or "not_found" in err_low:
            ttl = 300.0
        elif "429" in err_low or "503" in err_low or "unavailable" in err_low:
            ttl = 45.0
        else:
            ttl = 30.0
        self._cooldowns[route_id] = time.time() + ttl

    def clear_cooldowns(self) -> None:
        self._cooldowns.clear()
        self._last_errors.clear()

    def list_provider_status(self) -> Dict[str, Any]:
        """Return safe, secret-free provider telemetry for the frontend switcher & settings."""
        routes = self.get_all_routes()
        now = time.time()
        items = []
        configured_count = 0

        for r in routes:
            configured = self._is_configured(r)
            if configured:
                configured_count += 1
            cd_remaining = max(0, int(self._cooldowns.get(r.id, 0.0) - now))
            items.append(
                {
                    "id": r.id,
                    "provider": r.provider,
                    "label": r.label,
                    "model": r.model,
                    "kind": r.kind,
                    "tier": r.tier,
                    "configured": configured,
                    "healthy": configured and cd_remaining == 0,
                    "cooldown_seconds": cd_remaining,
                    "last_error": self._last_errors.get(r.id),
                    "base_url": r.base_url if r.kind == "openai_compat" else None,
                }
            )

        return {
            "configured_count": configured_count,
            "routes": items,
            "env_summary": {
                "gemini": bool(get_api_key()),
                "freellmapi": bool(get_env("FREELMAPI_BASE_URL")),
                "freellmapi_url": get_env("FREELMAPI_BASE_URL", "http://localhost:3001/v1"),
                "freellmapi_model": get_env("FREELMAPI_MODEL", "auto"),
                "groq": bool(get_env("GROQ_API_KEY")),
                "groq_model": get_env("GROQ_MODEL", "llama-3.3-70b-versatile"),
                "openrouter": bool(get_env("OPENROUTER_API_KEY")),
                "openrouter_model": get_env(
                    "OPENROUTER_MODEL", "meta-llama/llama-3.3-70b-instruct:free"
                ),
                "cerebras": bool(get_env("CEREBRAS_API_KEY")),
                "cerebras_model": get_env("CEREBRAS_MODEL", "llama-3.3-70b"),
                "custom_openai": bool(get_env("CUSTOM_LLM_BASE_URL") and get_env("CUSTOM_LLM_API_KEY")),
                "custom_url": get_env("CUSTOM_LLM_BASE_URL", ""),
                "custom_model": get_env("CUSTOM_LLM_MODEL", "gpt-4o-mini"),
            },
        }

    def _build_user_byok_routes(
        self, user_providers: Optional[Dict[str, Any]]
    ) -> List[ProviderRoute]:
        """Build ephemeral per-request routes from user-supplied BYOK API keys (never stored on server)."""
        if not user_providers:
            return []

        routes: List[ProviderRoute] = []

        u_gemini = (user_providers.get("gemini_api_key") or "").strip()
        if u_gemini:
            u_g_model = (user_providers.get("gemini_model") or "gemini-3.8-flash").strip()
            routes.append(
                ProviderRoute(
                    id="byok:gemini",
                    provider="gemini",
                    label=f"My Key · {u_g_model}",
                    model=u_g_model,
                    kind="gemini",
                    api_key=u_gemini,
                    tier="User BYOK",
                    priority=0,
                )
            )
            if u_g_model != "gemini-3.5-flash-lite":
                routes.append(
                    ProviderRoute(
                        id="byok:gemini-lite",
                        provider="gemini",
                        label="My Key · gemini-3.5-flash-lite",
                        model="gemini-3.5-flash-lite",
                        kind="gemini",
                        api_key=u_gemini,
                        tier="User BYOK Fallback",
                        priority=0,
                    )
                )

        u_groq = (user_providers.get("groq_api_key") or "").strip()
        if u_groq:
            u_groq_model = (
                user_providers.get("groq_model") or "llama-3.3-70b-versatile"
            ).strip()
            routes.append(
                ProviderRoute(
                    id="byok:groq",
                    provider="groq",
                    label=f"My Key · Groq ({u_groq_model})",
                    model=u_groq_model,
                    kind="openai_compat",
                    base_url="https://api.groq.com/openai/v1",
                    api_key=u_groq,
                    tier="User BYOK",
                    priority=0,
                )
            )

        u_or = (user_providers.get("openrouter_api_key") or "").strip()
        if u_or:
            u_or_model = (
                user_providers.get("openrouter_model")
                or "meta-llama/llama-3.3-70b-instruct:free"
            ).strip()
            routes.append(
                ProviderRoute(
                    id="byok:openrouter",
                    provider="openrouter",
                    label=f"My Key · OpenRouter ({u_or_model.split('/')[-1]})",
                    model=u_or_model,
                    kind="openai_compat",
                    base_url="https://openrouter.ai/api/v1",
                    api_key=u_or,
                    tier="User BYOK",
                    priority=0,
                )
            )

        u_cer = (user_providers.get("cerebras_api_key") or "").strip()
        if u_cer:
            u_cer_model = (user_providers.get("cerebras_model") or "llama-3.3-70b").strip()
            routes.append(
                ProviderRoute(
                    id="byok:cerebras",
                    provider="cerebras",
                    label=f"My Key · Cerebras ({u_cer_model})",
                    model=u_cer_model,
                    kind="openai_compat",
                    base_url="https://api.cerebras.ai/v1",
                    api_key=u_cer,
                    tier="User BYOK",
                    priority=0,
                )
            )

        u_cust_url = (user_providers.get("custom_base_url") or "").strip().rstrip("/")
        u_cust_key = (user_providers.get("custom_api_key") or "").strip()
        if u_cust_url and (u_cust_key or "localhost" in u_cust_url or "127.0.0.1" in u_cust_url):
            u_cust_model = (user_providers.get("custom_model") or "auto").strip()
            routes.append(
                ProviderRoute(
                    id="byok:custom",
                    provider="custom_openai",
                    label=f"My Key · Custom ({u_cust_model})",
                    model=u_cust_model,
                    kind="openai_compat",
                    base_url=u_cust_url,
                    api_key=u_cust_key or "local-key",
                    tier="User BYOK",
                    priority=0,
                )
            )

        return routes

    def has_any_configured_llm(self, user_providers: Optional[Dict[str, Any]] = None) -> bool:
        if self._build_user_byok_routes(user_providers):
            return True
        return any(self._is_configured(r) for r in self.get_all_routes())

    def _build_candidate_chain(
        self,
        preferred_route_id: Optional[str],
        user_providers: Optional[Dict[str, Any]] = None,
    ) -> List[ProviderRoute]:
        byok_routes = self._build_user_byok_routes(user_providers)
        env_configured = [r for r in self.get_all_routes() if self._is_configured(r)]
        # Combine user BYOK routes alongside server .env routes (BYOK prioritized first in auto mode,
        # falling back seamlessly to server .env routes if user key hits rate limits!)
        combined = byok_routes + env_configured
        if not combined:
            return []

        healthy = [r for r in combined if not self._is_in_cooldown(r.id)]
        cooled = [r for r in combined if self._is_in_cooldown(r.id)]
        ordered = healthy + cooled

        if preferred_route_id and preferred_route_id != "auto":
            exact = [r for r in ordered if r.id == preferred_route_id]
            others = [r for r in ordered if r.id != preferred_route_id]
            return exact + others

        return ordered

    def test_single_route(self, provider: str, api_key: str, model: str = "", base_url: str = "") -> Dict[str, Any]:
        """Lightweight live connectivity check for a user-supplied BYOK key without persisting it."""
        cleaned_key = api_key.strip()
        if provider == "gemini":
            client = genai.Client(api_key=cleaned_key)
            client.models.embed_content(model="gemini-embedding-001", contents="FortiGate")
            return {"ok": True, "provider": "gemini", "message": "Gemini API key verified!"}

        url_map = {
            "groq": "https://api.groq.com/openai/v1",
            "openrouter": "https://openrouter.ai/api/v1",
            "cerebras": "https://api.cerebras.ai/v1",
            "custom": base_url.strip().rstrip("/"),
        }
        target_base = url_map.get(provider, base_url.strip().rstrip("/"))
        if not target_base:
            raise ValueError("Missing base URL for custom OpenAI-compatible provider.")

        headers = {"Authorization": f"Bearer {cleaned_key}"} if cleaned_key else {}
        resp = requests.get(f"{target_base}/models", headers=headers, timeout=12)
        if resp.status_code >= 400:
            raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:180]}")
        return {"ok": True, "provider": provider, "message": f"{provider.upper()} key verified!"}

    def _stream_gemini(
        self,
        route: ProviderRoute,
        system_instruction: str,
        prompt: str,
        temperature: float,
    ) -> Generator[str, None, None]:
        client = genai.Client(api_key=route.api_key)
        stream = client.models.generate_content_stream(
            model=route.model,
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                temperature=temperature,
            ),
        )
        for chunk in stream:
            txt = getattr(chunk, "text", None)
            if txt:
                yield txt

    def _stream_openai_compat(
        self,
        route: ProviderRoute,
        system_instruction: str,
        prompt: str,
        temperature: float,
    ) -> Generator[str, None, None]:
        endpoint = f"{route.base_url}/chat/completions"
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {route.api_key}",
        }
        if route.provider == "openrouter":
            headers["HTTP-Referer"] = "https://github.com/fortigate-netrag"
            headers["X-Title"] = "FortiGate 7.6 NetRAG"

        payload = {
            "model": route.model,
            "messages": [
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": prompt},
            ],
            "temperature": temperature,
            "stream": True,
        }

        with requests.post(
            endpoint,
            headers=headers,
            json=payload,
            stream=True,
            timeout=(15, 90),
        ) as resp:
            if resp.status_code >= 400:
                detail = resp.text[:300]
                raise RuntimeError(f"HTTP {resp.status_code}: {detail}")

            for raw_line in resp.iter_lines(decode_unicode=True):
                if not raw_line:
                    continue
                line = raw_line.strip()
                if not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    evt = json.loads(data_str)
                    choices = evt.get("choices") or []
                    if choices:
                        delta = choices[0].get("delta") or {}
                        content = delta.get("content")
                        if content:
                            yield content
                except json.JSONDecodeError:
                    continue

    def stream_with_failover(
        self,
        system_instruction: str,
        prompt: str,
        preferred_route_id: Optional[str] = "auto",
        temperature: float = 0.15,
        user_providers: Optional[Dict[str, Any]] = None,
    ) -> Generator[Tuple[str, Any], None, None]:
        """
        Yield tuples of:
          ("meta", {"route_id": ..., "provider": ..., "model": ..., "label": ..., "failover_chain": [...]})
          ("delta", "<text chunk>")
        Automatically fails over across both user BYOK keys and server .env providers.
        """
        candidates = self._build_candidate_chain(preferred_route_id, user_providers=user_providers)
        if not candidates:
            raise RuntimeError("No LLM provider configured.")

        failures: List[str] = []

        for route in candidates:
            emitted_any = False
            try:
                gen = (
                    self._stream_gemini(route, system_instruction, prompt, temperature)
                    if route.kind == "gemini"
                    else self._stream_openai_compat(route, system_instruction, prompt, temperature)
                )
                for text_piece in gen:
                    if not emitted_any:
                        emitted_any = True
                        yield (
                            "meta",
                            {
                                "route_id": route.id,
                                "provider": route.provider,
                                "model": route.model,
                                "label": route.label,
                                "failover_chain": failures,
                            },
                        )
                    yield ("delta", text_piece)

                if emitted_any:
                    # Successful completion — clear any previous error state
                    self._last_errors.pop(route.id, None)
                    self._cooldowns.pop(route.id, None)
                    return

                # Empty stream without error — treat as retryable failure
                raise RuntimeError("Empty response stream from model.")
            except Exception as exc:
                err_msg = str(exc)
                self._mark_cooldown(route.id, err_msg)
                failures.append(f"{route.label} ({err_msg[:90]})")
                if emitted_any:
                    # Already started streaming to user — surface error rather than corrupting text
                    raise RuntimeError(
                        f"Stream interrupted on {route.label}: {err_msg[:200]}"
                    )
                continue

        raise RuntimeError(
            "All configured LLM providers failed: " + " | ".join(failures)
        )


llm_factory = LLMFactory()
