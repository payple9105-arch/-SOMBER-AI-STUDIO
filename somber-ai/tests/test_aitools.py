"""Paquete IA: precios, duración de MP4, clips automáticos y endpoints (sin red)."""

import asyncio
import json
import struct
import unittest
from unittest import mock

from fastapi.testclient import TestClient

import aitools
import server

JOB = "11111111-2222-3333-4444-555555555555"
AUTH = {"Authorization": "Bearer token"}


def box(kind: bytes, body: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(body), kind) + body


def mp4(seconds: float, version: int = 0, moov_last: bool = True) -> bytes:
    if version == 1:
        mvhd = box(b"mvhd", bytes([1, 0, 0, 0]) + b"\0" * 16 + struct.pack(">IQ", 600, int(seconds * 600)) + b"\0" * 80)
    else:
        mvhd = box(b"mvhd", bytes([0, 0, 0, 0]) + b"\0" * 8 + struct.pack(">II", 1000, int(seconds * 1000)) + b"\0" * 80)
    moov = box(b"moov", mvhd + box(b"trak", b"\0" * 40))
    ftyp = box(b"ftyp", b"isom\0\0\0\0isomiso2")
    mdat = box(b"mdat", b"\0" * 5000)
    return ftyp + (mdat + moov if moov_last else moov + mdat)


def reader(data: bytes, calls: list | None = None):
    async def read(a: int, b: int) -> bytes:
        if calls is not None:
            calls.append((a, b))
        return data[a : b + 1]
    return read


class PricingTests(unittest.TestCase):
    def test_avatar_price_grows_with_text(self) -> None:
        self.assertEqual(aitools.avatar_seconds("Hola"), 3)  # mínimo 3 s
        self.assertEqual(aitools.avatar_seconds("x" * 140), 10)
        self.assertEqual(aitools.avatar_credits("x" * 140), 10 * aitools.AVATAR_CREDITS_PER_SEC)

    def test_dub_price_per_started_minute(self) -> None:
        self.assertEqual(aitools.dub_credits(10), aitools.DUB_CREDITS_PER_MIN)
        self.assertEqual(aitools.dub_credits(60), aitools.DUB_CREDITS_PER_MIN)
        self.assertEqual(aitools.dub_credits(61), 2 * aitools.DUB_CREDITS_PER_MIN)

    def test_max_price_fits_charge_limit(self) -> None:
        # charge_job acepta como mucho 100 créditos por trabajo.
        self.assertLessEqual(aitools.avatar_credits("x" * aitools.AVATAR_MAX_CHARS), 100)
        self.assertLessEqual(aitools.dub_credits(aitools.DUB_MAX_SEC), 100)


class Mp4Tests(unittest.TestCase):
    def test_duration_moov_at_end_reads_only_headers(self) -> None:
        data = mp4(42.5)
        calls: list = []
        d = asyncio.run(aitools.mp4_duration(reader(data, calls), len(data)))
        self.assertAlmostEqual(d, 42.5, places=2)
        self.assertLess(sum(b - a + 1 for a, b in calls), 1000)  # no descarga el mdat

    def test_duration_version1_and_moov_first(self) -> None:
        data = mp4(95, version=1, moov_last=False)
        self.assertAlmostEqual(asyncio.run(aitools.mp4_duration(reader(data), len(data))), 95, places=2)

    def test_not_mp4(self) -> None:
        data = b"\x1aE\xdf\xa3" + b"\0" * 100  # WebM
        self.assertIsNone(asyncio.run(aitools.mp4_duration(reader(data), len(data))))


SEGS = [
    {"start": 0.0, "end": 4.0, "text": "Hola a todos"},
    {"start": 4.0, "end": 12.0, "text": "hoy os cuento el truco que me cambió la vida"},
    {"start": 12.0, "end": 30.0, "text": "primero abres la app"},
    {"start": 30.0, "end": 45.0, "text": "y luego viene lo mejor de todo, mirad"},
    {"start": 45.0, "end": 70.0, "text": "gracias por ver"},
]


class ClipsTests(unittest.TestCase):
    def test_parse_snaps_and_drops_bad(self) -> None:
        reply = "Aquí van: " + json.dumps({"clips": [
            {"start": 3.6, "end": 29.0, "title": "El truco", "why": "engancha"},
            {"start": 10, "end": 20, "title": "solapado"},
            {"start": "x", "end": 9},
            {"start": 30.2, "end": 44.1, "title": "Lo mejor"},
        ]})
        clips = aitools.parse_clips(reply, SEGS, 3, 20)
        self.assertEqual([(c["start"], c["end"], c["title"]) for c in clips], [(4.0, 30.0, "El truco"), (30.0, 45.0, "Lo mejor")])

    def test_parse_garbage(self) -> None:
        self.assertEqual(aitools.parse_clips("no sé", SEGS, 3, 20), [])

    def test_fallback(self) -> None:
        clips = aitools.fallback_clips(SEGS, 2, 15)
        self.assertTrue(1 <= len(clips) <= 2)
        for a, b in zip(clips, clips[1:]):
            self.assertLessEqual(a["end"], b["start"])


class EndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        server._hits.clear()
        self.sent: list = []

        async def paid(http_request, job_id, kind, payload, model=None, min_credits=None, prepare=None):
            if prepare is not None:
                payload = await prepare(payload)
            self.sent.append((kind, payload, min_credits))
            return {"estado": "procesando", "tipo": kind, "request_id": "r1"}

        self.patches = [mock.patch.object(server, "_paid_submit", paid)]
        for p in self.patches:
            p.start()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        for p in self.patches:
            p.stop()

    def test_costs(self) -> None:
        r = self.client.get("/costs")
        self.assertEqual(r.json()["avatar_per_sec"], aitools.AVATAR_CREDITS_PER_SEC)

    def test_avatar_makes_voice_then_charges_by_text(self) -> None:
        async def run(model, payload):
            self.assertEqual(model, "fal-ai/kokoro/spanish")
            self.assertEqual(payload["prompt"], "x" * 70)
            return {"audio": {"url": "https://fal.media/voz.wav"}}

        with mock.patch.object(server, "_fal_run", run):
            r = self.client.post("/avatar", json={"image": "https://img/cara.png", "text": "x" * 70, "voice": "ef_dora", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        kind, payload, price = self.sent[0]
        self.assertEqual(kind, "avatar")
        self.assertEqual(payload["audio_url"], "https://fal.media/voz.wav")
        self.assertEqual(payload["image_url"], "https://img/cara.png")
        self.assertEqual(price, 5 * aitools.AVATAR_CREDITS_PER_SEC)

    def test_avatar_rejects_bad_voice_and_long_text(self) -> None:
        r = self.client.post("/avatar", json={"image": "https://img/c.png", "text": "hola", "voice": "nadie", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 400)
        r = self.client.post("/avatar", json={"image": "https://img/c.png", "text": "x" * 400, "voice": "ef_dora", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 422)

    def test_dub_only_app_media_and_charges_by_length(self) -> None:
        r = self.client.post("/dub", json={"video": "https://evil.test/v.mp4", "target_lang": "en", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 400)
        url = server.MEDIA_PREFIX + "u/v.mp4"

        async def dur(u):
            return 75.0

        with mock.patch.object(server, "_video_duration", dur):
            r = self.client.post("/dub", json={"video": url, "target_lang": "en", "job_id": JOB}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.sent[-1], ("dub", {"video_url": url, "target_lang": "en"}, 2 * aitools.DUB_CREDITS_PER_MIN))

    def test_dub_too_long_or_unreadable(self) -> None:
        url = server.MEDIA_PREFIX + "u/v.mp4"
        for value in (500.0, None):
            async def dur(u, value=value):
                return value
            with mock.patch.object(server, "_video_duration", dur):
                r = self.client.post("/dub", json={"video": url, "target_lang": "en", "job_id": JOB}, headers=AUTH)
            self.assertEqual(r.status_code, 400)

    def test_clips_local_without_ai(self) -> None:
        with mock.patch.object(server, "ANTHROPIC_API_KEY", None):
            r = self.client.post("/clips/suggest", json={"segments": SEGS, "count": 2, "seconds": 15, "lang": "es"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["fuente"], "local")
        self.assertTrue(r.json()["clips"])

    def test_clips_with_ai(self) -> None:
        async def llm(system, messages, max_tokens=800, **kw):
            self.assertIn("[4.0-12.0]", messages[0]["content"])
            return json.dumps({"clips": [{"start": 4, "end": 30, "title": "El truco", "why": "engancha"}]})

        with mock.patch.object(server, "ANTHROPIC_API_KEY", "k"), mock.patch.object(server, "_llm", llm):
            r = self.client.post("/clips/suggest", json={"segments": SEGS, "count": 1, "seconds": 20, "lang": "es"})
        self.assertEqual(r.json(), {"clips": [{"start": 4.0, "end": 30.0, "title": "El truco", "why": "engancha"}], "fuente": "ia"})


class PaidSubmitMinTests(unittest.TestCase):
    """El servidor exige el precio mínimo y devuelve el crédito si falla la preparación."""

    def test_uses_min_claim_and_refunds_when_prepare_fails(self) -> None:
        calls: list = []

        async def rpc(name, args):
            calls.append((name, args))
            return True

        async def user(req):
            return "u1"

        async def boom(payload):
            raise server.HTTPException(status_code=502, detail="voz")

        async def refund(user_id, job_id, request_id, error):
            calls.append(("refund", job_id))
            return True

        with mock.patch.object(server, "_rpc", rpc), mock.patch.object(server, "_current_user", user), \
             mock.patch.object(server, "_safe_refund", refund), mock.patch.object(server, "FAL_KEY", "k"), \
             mock.patch.object(server, "SUPABASE_SERVICE_KEY", "s"):
            with self.assertRaises(server.HTTPException):
                asyncio.run(server._paid_submit(None, JOB, "avatar", {}, min_credits=15, prepare=boom))
        self.assertEqual(calls[0], ("server_claim_job_min", {"p_user_id": "u1", "p_job_id": JOB, "p_min": 15}))
        self.assertEqual(calls[1], ("refund", JOB))

    def test_rejects_when_not_paid_enough(self) -> None:
        async def rpc(name, args):
            return False

        async def user(req):
            return "u1"

        with mock.patch.object(server, "_rpc", rpc), mock.patch.object(server, "_current_user", user), \
             mock.patch.object(server, "FAL_KEY", "k"), mock.patch.object(server, "SUPABASE_SERVICE_KEY", "s"):
            with self.assertRaises(server.HTTPException) as ctx:
                asyncio.run(server._paid_submit(None, JOB, "dub", {}, min_credits=30))
        self.assertEqual(ctx.exception.status_code, 402)


if __name__ == "__main__":
    unittest.main()
