"""Automated test suite for FortiGate 7.6 NetRAG backend."""

import pytest
from fastapi.testclient import TestClient

from backend.llm_factory import LLMFactory, ProviderRoute
from backend.main import app
from backend.normalizer import clean_page_text, tokenize_bilingual
from backend.rag_engine import PRIMARY_DOC_ID, rag_engine


def test_arabic_pdf_normalizer_and_bilingual_tokenizer():
    raw = "Mohamed Sami\n\n411\n\n Troubleshoot Application Control\nلو الي افيك اتعرف غلط على اللىي مطبق"
    cleaned = clean_page_text(raw)
    assert "Mohamed Sami" not in cleaned
    assert "### Troubleshoot Application Control" in cleaned
    assert "الترافيك" in cleaned
    assert "اللي" in cleaned

    tokens = tokenize_bilingual("إزاي أعمل Troubleshoot للـ SD-WAN و IPSec VPN؟")
    assert "troubleshoot" in tokens
    assert "sd-wan" in tokens
    assert "wan" in tokens
    assert "ipsec" in tokens


def test_llm_factory_failover_recovers_on_primary_error(monkeypatch):
    factory = LLMFactory()
    fake_routes = [
        ProviderRoute(
            id="route_fail",
            provider="gemini",
            label="Broken Primary",
            model="bad-model",
            kind="gemini",
            api_key="test-key",
            priority=1,
        ),
        ProviderRoute(
            id="route_ok",
            provider="groq",
            label="Healthy Fallback",
            model="llama-3.3-70b-versatile",
            kind="openai_compat",
            base_url="https://api.groq.com/openai/v1",
            api_key="test-key",
            priority=2,
        ),
    ]
    monkeypatch.setattr(factory, "get_all_routes", lambda: fake_routes)

    def fail_gemini(*args, **kwargs):
        raise RuntimeError("503 UNAVAILABLE")
        yield  # pragma: no cover

    def ok_openai(*args, **kwargs):
        yield "Grounded answer [p. 150]"

    monkeypatch.setattr(factory, "_stream_gemini", fail_gemini)
    monkeypatch.setattr(factory, "_stream_openai_compat", ok_openai)

    events = list(factory.stream_with_failover("sys", "prompt", preferred_route_id="auto"))
    assert events[0][0] == "meta"
    assert events[0][1]["route_id"] == "route_ok"
    assert len(events[0][1]["failover_chain"]) == 1
    assert events[1] == ("delta", "Grounded answer [p. 150]")
    assert factory._is_in_cooldown("route_fail") is True


def test_api_endpoints_and_document_lifecycle():
    rag_engine.initialize()
    client = TestClient(app)

    # 1. Health & status
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["corpus_ready"] is True
    assert health.json()["primary_chunks"] > 600

    st = client.get("/api/status").json()
    assert st["total_pages"] == 820
    assert st["total_chapters"] == 20
    assert "providers" in st

    # 2. Primary document is locked against deletion
    del_primary = client.delete(f"/api/documents/{PRIMARY_DOC_ID}")
    assert del_primary.status_code == 403

    # 3. Upload a custom FortiGate lab note, verify retrieval, then delete cleanly
    sample_md = b"# Custom Lab Note\nLab FortiGate HA Cluster ID is 77 and uses port3 for heartbeat."
    up = client.post(
        "/api/documents/upload",
        files={"file": ("lab_notes.md", sample_md, "text/markdown")},
    )
    assert up.status_code == 200
    uploaded_id = up.json()["document"]["id"]

    search = client.get("/api/search", params={"q": "Cluster ID 77 heartbeat port3"}).json()
    assert any(r["doc_id"] == uploaded_id for r in search["results"])

    # Clean up uploaded test file
    rem = client.delete(f"/api/documents/{uploaded_id}")
    assert rem.status_code == 200
    assert all(d["id"] != uploaded_id for d in rem.json()["documents"])


def test_user_byok_merges_with_server_env_and_custom_system_prompt(monkeypatch):
    factory = LLMFactory()
    server_route = ProviderRoute(
        id="server_env_gemini",
        provider="gemini",
        label="Server Env Gemini",
        model="gemini-3.8-flash",
        kind="gemini",
        api_key="server-key",
        priority=1,
    )
    monkeypatch.setattr(factory, "get_all_routes", lambda: [server_route])

    # User adds a personal Groq key besides server .env key
    chain = factory._build_candidate_chain(
        preferred_route_id="auto",
        user_providers={"groq_api_key": "gsk_user_personal"},
    )
    route_ids = [r.id for r in chain]
    assert route_ids[0] == "byok:groq"
    assert "server_env_gemini" in route_ids

    # Custom system prompt append mode preserves strict grounding rules
    appended = rag_engine._compose_system_instruction("Respond as a 3-bullet summary.", False)
    assert "NON-NEGOTIABLE GROUNDING RULES" in appended
    assert "Respond as a 3-bullet summary." in appended

    # Full override mode replaces completely
    replaced = rag_engine._compose_system_instruction("Only output valid JSON.", True)
    assert replaced == "Only output valid JSON."

    client = TestClient(app)
    resp = client.get("/api/prompt/default")
    assert resp.status_code == 200
    assert "NON-NEGOTIABLE GROUNDING RULES" in resp.json()["system_prompt"]

