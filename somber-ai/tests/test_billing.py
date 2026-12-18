"""Pagos con Stripe y borrado de cuenta (sin red)."""

import hashlib
import hmac
import json
import time
import unittest
from unittest import mock

from fastapi.testclient import TestClient

import server

USER = "11111111-2222-3333-4444-555555555555"
AUTH = {"Authorization": "Bearer token"}
SECRET = "whsec_test"


def signed(body: dict, secret: str = SECRET, ts: int | None = None) -> tuple[bytes, dict]:
    raw = json.dumps(body).encode()
    ts = ts or int(time.time())
    sig = hmac.new(secret.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()
    return raw, {"stripe-signature": f"t={ts},v1={sig}", "content-type": "application/json"}


class BillingTests(unittest.TestCase):
    def setUp(self) -> None:
        server._hits.clear()
        self.rpcs: list[tuple[str, dict]] = []
        self.stripe_calls: list[tuple[str, str, dict | None]] = []

        async def rpc(name, args):
            self.rpcs.append((name, args))
            return True

        async def user(_req):
            return USER

        async def stripe(method, path, data=None):
            self.stripe_calls.append((method, path, data))
            if path.startswith("/subscriptions?"):
                return {"data": [{"id": "sub_1"}]}
            return {"url": "https://checkout.stripe.com/c/pay/cs_test"}

        self.profile: dict = {}

        async def field(_uid, name):
            return self.profile.get(name)

        self.patches = [
            mock.patch.object(server, "_rpc", rpc),
            mock.patch.object(server, "_current_user", user),
            mock.patch.object(server, "_stripe", stripe),
            mock.patch.object(server, "_profile_field", field),
            mock.patch.object(server, "STRIPE_SECRET_KEY", "sk_test_x"),
            mock.patch.object(server, "STRIPE_WEBHOOK_SECRET", SECRET),
            mock.patch.object(server, "SUPABASE_SERVICE_KEY", "sb_secret_x"),
        ]
        for p in self.patches:
            p.start()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        for p in self.patches:
            p.stop()

    def test_checkout_builds_subscription(self) -> None:
        r = self.client.post("/billing/checkout", json={"plan": "Pro", "lang": "es"}, headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["url"], "https://checkout.stripe.com/c/pay/cs_test")
        method, path, data = self.stripe_calls[0]
        self.assertEqual((method, path), ("POST", "/checkout/sessions"))
        self.assertEqual(data["mode"], "subscription")
        self.assertEqual(data["line_items[0][price_data][unit_amount]"], "999")
        self.assertEqual(data["line_items[0][price_data][recurring][interval]"], "month")
        self.assertEqual(data["subscription_data[metadata][user_id]"], USER)
        self.assertEqual(data["subscription_data[metadata][plan]"], "Pro")
        self.assertEqual(data["client_reference_id"], USER)
        self.assertNotIn("customer", data)
        self.assertTrue(data["success_url"].endswith("?pago=ok"))

    def test_checkout_reuses_customer(self) -> None:
        self.profile["stripe_customer_id"] = "cus_9"
        self.client.post("/billing/checkout", json={"plan": "Basico"}, headers=AUTH)
        self.assertEqual(self.stripe_calls[0][2]["customer"], "cus_9")

    def test_checkout_rejects_unknown_plan(self) -> None:
        r = self.client.post("/billing/checkout", json={"plan": "Gratis"}, headers=AUTH)
        self.assertEqual(r.status_code, 422)

    def test_not_configured(self) -> None:
        with mock.patch.object(server, "STRIPE_SECRET_KEY", None):
            r = self.client.post("/billing/checkout", json={"plan": "Pro"}, headers=AUTH)
            self.assertEqual(r.status_code, 503)
            self.assertFalse(self.client.get("/health").json()["pagos_configurados"])

    def test_portal_needs_subscription(self) -> None:
        self.assertEqual(self.client.post("/billing/portal", headers=AUTH).status_code, 404)
        self.profile["stripe_customer_id"] = "cus_9"
        r = self.client.post("/billing/portal", headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.stripe_calls[-1][1], "/billing_portal/sessions")

    def test_webhook_rejects_bad_signature(self) -> None:
        raw, headers = signed({"id": "evt_1", "type": "invoice.paid"}, secret="otro")
        r = self.client.post("/billing/webhook", content=raw, headers=headers)
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.rpcs, [])

    def test_webhook_rejects_old_timestamp(self) -> None:
        raw, headers = signed({"id": "evt_1", "type": "invoice.paid"}, ts=int(time.time()) - 3600)
        self.assertEqual(self.client.post("/billing/webhook", content=raw, headers=headers).status_code, 400)

    def invoice(self, **extra) -> dict:
        inv = {
            "id": "in_1",
            "customer": "cus_1",
            "amount_paid": 999,
            "parent": {"subscription_details": {"metadata": {"user_id": USER, "plan": "Pro"}}},
            "lines": {"data": [{"period": {"end": 1800000000}}]},
        }
        inv.update(extra)
        return {"id": "evt_1", "type": "invoice.paid", "data": {"object": inv}}

    def test_invoice_paid_adds_credits(self) -> None:
        raw, headers = signed(self.invoice())
        r = self.client.post("/billing/webhook", content=raw, headers=headers)
        self.assertEqual(r.status_code, 200)
        name, args = self.rpcs[0]
        self.assertEqual(name, "server_apply_payment")
        self.assertEqual(args["p_user_id"], USER)
        self.assertEqual(args["p_plan"], "Pro")
        self.assertEqual(args["p_credits"], 500)
        self.assertEqual(args["p_event_id"], "invoice:in_1")
        self.assertEqual(args["p_customer"], "cus_1")
        self.assertEqual(args["p_period_end"], "2027-01-15T08:00:00Z")

    def test_invoice_old_api_metadata(self) -> None:
        body = self.invoice(parent=None, subscription_details={"metadata": {"user_id": USER, "plan": "Ultra"}})
        raw, headers = signed(body)
        self.client.post("/billing/webhook", content=raw, headers=headers)
        self.assertEqual(self.rpcs[0][1]["p_credits"], 1000)

    def test_invoice_zero_amount_ignored(self) -> None:
        raw, headers = signed(self.invoice(amount_paid=0))
        self.client.post("/billing/webhook", content=raw, headers=headers)
        self.assertEqual(self.rpcs, [])

    def test_checkout_completed_saves_customer(self) -> None:
        body = {"id": "evt_2", "type": "checkout.session.completed",
                "data": {"object": {"client_reference_id": USER, "customer": "cus_7"}}}
        raw, headers = signed(body)
        self.client.post("/billing/webhook", content=raw, headers=headers)
        self.assertEqual(self.rpcs[0], ("server_set_stripe_customer", {"p_user_id": USER, "p_customer": "cus_7"}))

    def test_subscription_deleted(self) -> None:
        body = {"id": "evt_3", "type": "customer.subscription.deleted",
                "data": {"object": {"metadata": {"user_id": USER, "plan": "Pro"}}}}
        raw, headers = signed(body)
        self.client.post("/billing/webhook", content=raw, headers=headers)
        self.assertEqual(self.rpcs[0], ("server_end_subscription", {"p_user_id": USER, "p_event_id": "evt_3"}))

    def test_delete_account(self) -> None:
        self.profile["stripe_customer_id"] = "cus_1"
        calls: list[tuple[str, str]] = []

        class FakeResp:
            def __init__(self, status=200, data=None):
                self.status_code = status
                self._data = data
                self.text = ""

            def json(self):
                return self._data

        listed = {"n": 0}

        class FakeClient:
            def __init__(self, *a, **k):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *a):
                return False

            async def post(self, url, **k):
                calls.append(("POST", url))
                listed["n"] += 1
                return FakeResp(200, [{"name": "a.png"}] if listed["n"] == 1 else [])

            async def request(self, method, url, **k):
                calls.append((method, url + " " + json.dumps(k.get("json"))))
                return FakeResp(200, [])

            async def delete(self, url, **k):
                calls.append(("DELETE", url))
                return FakeResp(200, {})

        with mock.patch.object(server.httpx, "AsyncClient", FakeClient):
            r = self.client.delete("/account", headers=AUTH)
        self.assertEqual(r.status_code, 200)
        self.assertIn(("DELETE", "/subscriptions/sub_1", None), self.stripe_calls)
        self.assertTrue(any(f"{USER}/a.png" in c[1] for c in calls))
        self.assertEqual(calls[-1], ("DELETE", f"{server.SUPABASE_URL}/auth/v1/admin/users/{USER}"))


if __name__ == "__main__":
    unittest.main()
