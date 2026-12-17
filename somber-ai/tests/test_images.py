"""Creador de imágenes: 4 variantes, editar con instrucción y quitar fondo (sin red)."""

import asyncio
import unittest
from types import SimpleNamespace
from unittest import mock

from fastapi.testclient import TestClient

import server

JOB = "11111111-2222-3333-4444-555555555555"
AUTH = {"Authorization": "Bearer token"}


class CreatorTests(unittest.TestCase):
    def setUp(self) -> None:
        server._hits.clear()
        self.sent: list[tuple[str, dict, str | None]] = []

        async def paid(http_request, job_id, kind, payload, model=None):
            self.sent.append((kind, payload, model))
            return {"estado": "procesando", "tipo": kind, "request_id": "r1"}

        self.p = mock.patch.object(server, "_paid_submit", paid)
        self.p.start()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        self.p.stop()

    def test_four_variants(self) -> None:
        r = self.client.post("/image", json={"text": "un zorro astronauta", "aspect": "1:1", "anime": False, "num_images": 4, "creator": True, "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        kind, payload, _ = self.sent[0]
        self.assertEqual((kind, payload["num_images"], payload["image_size"]), ("image", 4, "square_hd"))

    def test_more_than_four_rejected(self) -> None:
        r = self.client.post("/image", json={"text": "un zorro", "aspect": "1:1", "num_images": 5, "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 422)

    def test_creator_has_own_limit(self) -> None:
        with mock.patch.object(server, "RATE_LIMIT", 1):
            codes = [self.client.post("/image", json={"text": "zorro", "aspect": "1:1", "creator": True, "job_id": JOB}, headers=AUTH).status_code for _ in range(3)]
        self.assertEqual(codes, [200, 200, 200])

    def test_edit(self) -> None:
        r = self.client.post("/image/edit", json={"image": "https://x/a.jpg", "prompt": "ponle un sombrero", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        kind, payload, _ = self.sent[0]
        self.assertEqual(kind, "image_edit")
        self.assertEqual(payload["image_url"], "https://x/a.jpg")
        self.assertEqual(payload["prompt"], "ponle un sombrero")

    def test_remove_background(self) -> None:
        r = self.client.post("/image/remove-background", json={"image": "https://x/a.jpg", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.sent[0][:2], ("bg", {"image_url": "https://x/a.jpg", "output_format": "png"}))

    def test_only_https_images(self) -> None:
        for path, body in [("/image/edit", {"image": "data:image/png;base64,AAA", "prompt": "otra cosa"}), ("/image/remove-background", {"image": "http://x/a.jpg"})]:
            r = self.client.post(path, json={**body, "job_id": JOB}, headers=AUTH)
            self.assertEqual(r.status_code, 400, path)
        self.assertEqual(self.sent, [])


class StatusTests(unittest.TestCase):
    def test_status_returns_all_images_and_bg_image(self) -> None:
        class Client:
            def __init__(self, **kw): ...
            async def __aenter__(self): return self
            async def __aexit__(self, *a): return False
            async def get(self, url, headers=None):
                if url.endswith("/status"):
                    return SimpleNamespace(status_code=200, json=lambda: {"status": "COMPLETED"})
                if "birefnet" in url:
                    return SimpleNamespace(status_code=200, json=lambda: {"image": {"url": "https://x/sin-fondo.png"}})
                return SimpleNamespace(status_code=200, json=lambda: {"images": [{"url": f"https://x/{i}.jpg"} for i in range(4)]})

        with mock.patch.object(server, "FAL_KEY", "k"), mock.patch.object(server.httpx, "AsyncClient", Client):
            many = asyncio.run(server._fal_status("image", "r1"))
            bg = asyncio.run(server._fal_status("bg", "r2"))
        self.assertEqual(many["image_urls"], [f"https://x/{i}.jpg" for i in range(4)])
        self.assertEqual(many["image_url"], "https://x/0.jpg")
        self.assertEqual(bg["image_url"], "https://x/sin-fondo.png")


if __name__ == "__main__":
    unittest.main()
