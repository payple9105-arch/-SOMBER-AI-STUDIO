"""Historias largas: guion por capítulos, imagen con personajes y voz (sin red)."""

import json
import unittest
from unittest import mock

from fastapi import HTTPException
from fastapi.testclient import TestClient

import server
import story

JOB = "11111111-2222-3333-4444-555555555555"
USER = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
AUTH = {"Authorization": "Bearer token"}


async def fake_user(_request):
    return USER


async def no_user(_request):
    raise HTTPException(status_code=401, detail="Inicia sesión")


class StoryHelpers(unittest.TestCase):
    def test_chapter_count_and_words(self) -> None:
        self.assertEqual(story.story_chapter_count(25), 10)
        self.assertEqual(story.story_chapter_count(1), 1)
        # 25 min * 150 palabras / 10 capítulos
        self.assertEqual(story.words_per_chapter(25, 10), 375)

    def test_parse_json_tolerates_wrapping(self) -> None:
        self.assertEqual(story.parse_json_object('```json\n{"a": 1}\n```'), {"a": 1})
        self.assertEqual(story.parse_json_object("nada"), {})

    def test_chapter_prompt_marks_current(self) -> None:
        txt = story.chapter_user_prompt("T", "L", [{"title": "A", "summary": "a"}, {"title": "B", "summary": "b"}], 1, 300, None, [])
        self.assertIn(">> 2. B: b", txt)
        self.assertNotIn(">> 1.", txt)


class PaidPatches(unittest.TestCase):
    def setUp(self) -> None:
        server._hits.clear()
        self.submitted: list[tuple[str, dict]] = []
        self.models: list[str | None] = []

        async def paid(http_request, job_id, kind, payload, model=None):
            self.submitted.append((kind, payload))
            self.models.append(model)
            return {"estado": "procesando", "tipo": kind, "request_id": "r1"}

        self.patches = [mock.patch.object(server, "_paid_submit", paid), mock.patch.object(server, "_current_user", fake_user)]
        for p in self.patches:
            p.start()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        for p in self.patches:
            p.stop()


class ImageAndVoiceTests(PaidPatches):
    def test_image_with_character_refs_uses_reference_model(self) -> None:
        r = self.client.post(
            "/image",
            json={"text": "Ana camina", "aspect": "16:9", "job_id": JOB, "reference_urls": ["https://x/ana.png"], "story": True},
            headers=AUTH,
        )
        self.assertEqual(r.status_code, 200)
        kind, payload = self.submitted[0]
        self.assertEqual(kind, "image_ref")
        self.assertEqual(payload["image_urls"], ["https://x/ana.png"])
        self.assertEqual(payload["aspect_ratio"], "16:9")

    def test_image_without_refs_unchanged(self) -> None:
        self.client.post("/image", json={"text": "un bosque", "aspect": "1:1", "job_id": JOB}, headers=AUTH)
        self.assertEqual(self.submitted[0][0], "image")

    def test_refs_must_be_https(self) -> None:
        r = self.client.post(
            "/image", json={"text": "Ana", "aspect": "1:1", "job_id": JOB, "reference_urls": ["http://x/a.png"]}, headers=AUTH
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.submitted, [])

    def test_voice(self) -> None:
        r = self.client.post("/voice", json={"text": "Había una vez", "voice": "em_alex", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.submitted[0], ("tts", {"prompt": "Había una vez", "voice": "em_alex", "speed": 1.0}))

    def test_voice_languages_pick_their_model(self) -> None:
        for voice in ("af_heart", "pf_dora", "ff_siwis", "im_nicola"):
            self.client.post("/voice", json={"text": "Hi", "voice": voice, "job_id": JOB}, headers=AUTH)
        self.assertEqual(self.models, [
            "fal-ai/kokoro/american-english", "fal-ai/kokoro/brazilian-portuguese",
            "fal-ai/kokoro/french", "fal-ai/kokoro/italian",
        ])
        self.assertTrue(all(k == "tts" for k, _ in self.submitted))

    def test_german_voice_uses_elevenlabs(self) -> None:
        r = self.client.post("/voice", json={"text": "Es war einmal", "voice": "Daniel", "speed": 2.0, "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.submitted[0], ("tts_el", {"text": "Es war einmal", "voice": "Daniel", "speed": 1.2}))
        self.assertEqual(self.models[0], "fal-ai/elevenlabs/tts/multilingual-v2")

    def test_voice_rejects_unknown(self) -> None:
        r = self.client.post("/voice", json={"text": "Hola", "voice": "otra", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 400)

    def test_story_images_have_higher_limit(self) -> None:
        with mock.patch.object(server, "RATE_LIMIT", 2):
            codes = [
                self.client.post("/image", json={"text": "bosque", "aspect": "1:1", "job_id": JOB, "story": True}, headers=AUTH).status_code
                for _ in range(5)
            ]
        self.assertEqual(codes, [200] * 5)

    def test_audio_url_extracted(self) -> None:
        self.assertEqual(server._extract_audio({"audio": {"url": "https://a/x.wav"}}), "https://a/x.wav")


class ScriptTests(unittest.TestCase):
    def setUp(self) -> None:
        server._hits.clear()
        self.calls: list[dict] = []

        async def llm(system, messages, max_tokens=800, schema=None, timeout=60.0):
            self.calls.append({"system": system, "content": messages[0]["content"], "schema": schema})
            if "chapters" in schema["properties"]:
                return json.dumps({
                    "title": "El faro", "logline": "Una niña y un faro",
                    "chapters": [{"title": f"Cap {i}", "summary": "pasa algo"} for i in range(10)],
                })
            return json.dumps({"scenes": [
                {"narration": "Ana subió al faro.", "visual": "Ana climbs a lighthouse", "characters": ["ana", "Desconocido"]},
                {"narration": "  ", "visual": "vacía", "characters": []},
            ]})

        self.patches = [mock.patch.object(server, "_llm", llm), mock.patch.object(server, "_current_user", fake_user)]
        for p in self.patches:
            p.start()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        for p in self.patches:
            p.stop()

    def test_outline_25_minutes(self) -> None:
        r = self.client.post(
            "/story/outline",
            json={"idea": "Una niña descubre que el faro de su pueblo habla", "minutes": 25, "characters": [{"name": "Ana", "description": "pelo rojo"}]},
            headers=AUTH,
        )
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(len(body["chapters"]), 10)
        self.assertEqual(body["words_per_chapter"], 375)
        self.assertIn("Número de capítulos: 10", self.calls[0]["content"])
        self.assertIn("- Ana: pelo rojo", self.calls[0]["content"])

    def test_chapter_filters_unknown_characters_and_empty_scenes(self) -> None:
        r = self.client.post(
            "/story/chapter",
            json={"title": "El faro", "chapters": [{"title": "A", "summary": "a"}], "index": 0,
                  "characters": [{"name": "Ana"}]},
            headers=AUTH,
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["scenes"], [{"narration": "Ana subió al faro.", "visual": "Ana climbs a lighthouse", "characters": ["Ana"]}])

    def test_script_requires_login(self) -> None:
        with mock.patch.object(server, "_current_user", no_user):
            r = self.client.post("/story/outline", json={"idea": "una idea bastante larga", "minutes": 3})
        self.assertEqual(r.status_code, 401)
        self.assertEqual(self.calls, [])

    def test_story_language_in_prompts(self) -> None:
        self.client.post("/story/outline", json={"idea": "Ein Mädchen und ein Leuchtturm", "minutes": 3, "lang": "de"}, headers=AUTH)
        self.client.post("/story/chapter", json={"title": "T", "chapters": [{"title": "A", "summary": "a"}], "index": 0, "lang": "fr"}, headers=AUTH)
        self.assertIn("Idioma de la historia: Deutsch", self.calls[0]["content"])
        self.assertIn("Idioma de la historia: français", self.calls[1]["content"])

    def test_unknown_language_rejected(self) -> None:
        r = self.client.post("/story/outline", json={"idea": "una idea bastante larga", "minutes": 3, "lang": "xx"}, headers=AUTH)
        self.assertEqual(r.status_code, 422)

    def test_minutes_capped_at_25(self) -> None:
        r = self.client.post("/story/outline", json={"idea": "una idea bastante larga", "minutes": 26}, headers=AUTH)
        self.assertEqual(r.status_code, 422)


class LlmBodyTests(unittest.TestCase):
    def test_schema_sent_as_output_config(self) -> None:
        sent = {}

        class Resp:
            status_code = 200
            text = ""

            def json(self):
                return {"stop_reason": "end_turn", "content": [{"type": "text", "text": '{"scenes": []}'}]}

        class Client:
            def __init__(self, **kw):
                sent["timeout"] = kw.get("timeout")

            async def __aenter__(self):
                return self

            async def __aexit__(self, *a):
                return False

            async def post(self, url, headers=None, json=None):
                sent["body"] = json
                return Resp()

        import asyncio

        with mock.patch.object(server, "ANTHROPIC_API_KEY", "k"), mock.patch.object(server.httpx, "AsyncClient", Client):
            out = asyncio.run(server._llm("s", [{"role": "user", "content": "x"}], schema={"type": "object"}, timeout=99))
        self.assertEqual(out, '{"scenes": []}')
        self.assertEqual(sent["body"]["output_config"], {"format": {"type": "json_schema", "schema": {"type": "object"}}})
        self.assertEqual(sent["timeout"], 99)


class ChatLangTests(unittest.TestCase):
    def test_chat_answers_in_app_language(self) -> None:
        seen = {}

        async def llm(system, messages, max_tokens=800, schema=None, timeout=60.0):
            seen["system"] = system
            return "Hallo!"

        server._hits.clear()
        with mock.patch.object(server, "_llm", llm):
            r = TestClient(server.app).post("/chat", json={"messages": [{"role": "user", "content": "hola"}], "lang": "de"})
        self.assertEqual(r.json(), {"reply": "Hallo!"})
        self.assertIn("responde en Deutsch", seen["system"])


if __name__ == "__main__":
    unittest.main()
