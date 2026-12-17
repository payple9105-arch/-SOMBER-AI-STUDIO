"""Editor: subtítulos automáticos, música con IA y mejorar calidad (sin red)."""

import asyncio
import unittest
from types import SimpleNamespace
from unittest import mock

from fastapi.testclient import TestClient

import server

JOB = "11111111-2222-3333-4444-555555555555"
AUTH = {"Authorization": "Bearer token"}


class EditorApiTests(unittest.TestCase):
    def setUp(self) -> None:
        server._hits.clear()
        self.sent: list[tuple[str, dict]] = []

        async def paid(http_request, job_id, kind, payload, model=None):
            self.sent.append((kind, payload))
            return {"estado": "procesando", "tipo": kind, "request_id": "r1"}

        self.p = mock.patch.object(server, "_paid_submit", paid)
        self.p.start()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        self.p.stop()

    def test_captions(self) -> None:
        r = self.client.post("/captions", json={"audio": "https://x/a.wav", "lang": "es", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.sent[0], ("stt", {"audio_url": "https://x/a.wav", "task": "transcribe", "chunk_level": "segment", "language": "es"}))

    def test_captions_https_only(self) -> None:
        r = self.client.post("/captions", json={"audio": "file:///etc/passwd", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 400)

    def test_music(self) -> None:
        r = self.client.post("/music", json={"prompt": "lofi tranquilo con piano", "seconds": 20, "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.sent[0], ("music", {"prompt": "lofi tranquilo con piano", "seconds_total": 20}))

    def test_music_max_47s(self) -> None:
        r = self.client.post("/music", json={"prompt": "épica", "seconds": 60, "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 422)

    def test_upscale(self) -> None:
        self.client.post("/image/upscale", json={"image": "https://x/a.png", "anime": True, "job_id": JOB}, headers=AUTH)
        kind, payload = self.sent[0]
        self.assertEqual((kind, payload["model"], payload["scale"]), ("upscale", "RealESRGAN_x4plus_anime_6B", 2))


class ExtractTests(unittest.TestCase):
    def test_captions_from_whisper_chunks(self) -> None:
        caps = server._extract_captions({"chunks": [
            {"timestamp": [0.0, 2.5], "text": " Hola a todos "},
            {"timestamp": [2.5, None], "text": "bienvenidos"},
            {"timestamp": [3, 4], "text": "  "},
        ]})
        self.assertEqual(caps, [{"start": 0.0, "end": 2.5, "text": "Hola a todos"}, {"start": 2.5, "end": 5.5, "text": "bienvenidos"}])

    def test_music_audio_file(self) -> None:
        self.assertEqual(server._extract_audio({"audio_file": {"url": "https://x/m.wav"}}), "https://x/m.wav")

    def test_status_includes_captions(self) -> None:
        class Client:
            def __init__(self, **kw): ...
            async def __aenter__(self): return self
            async def __aexit__(self, *a): return False
            async def get(self, url, headers=None):
                if url.endswith("/status"):
                    return SimpleNamespace(status_code=200, json=lambda: {"status": "COMPLETED"})
                return SimpleNamespace(status_code=200, json=lambda: {"text": "Hola", "chunks": [{"timestamp": [0, 1], "text": "Hola"}]})

        with mock.patch.object(server, "FAL_KEY", "k"), mock.patch.object(server.httpx, "AsyncClient", Client):
            r = asyncio.run(server._fal_status("stt", "r1"))
        self.assertEqual(r["captions"], [{"start": 0.0, "end": 1.0, "text": "Hola"}])
        self.assertEqual(r["text"], "Hola")


if __name__ == "__main__":
    unittest.main()
