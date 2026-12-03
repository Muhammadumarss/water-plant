"""Customers made at the counter: name-only creation, permissions, idempotency, search, guest sales."""

import pytest

from modules.audit.models import AuditEvent
from modules.customers.models import Customer, CustomerContact
from modules.fulfillment.models import Handover
from modules.identity.models import User

from .conftest import client_for, op_id, post_sale

pytestmark = pytest.mark.django_db


def create(client, body, key=None):
    extra = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
    return client.post("/api/v1/customers", body, format="json", **extra)


def test_cashier_creates_customer_with_name_only(demo, cashier_client):
    users_before = User.objects.count()
    r = create(cashier_client, {"display_name": "  Bilal  "})
    assert r.status_code == 201, r.content
    body = r.json()
    assert body["display_name"] == "Bilal"
    assert body["contacts"] == [] and body["addresses"] == []
    assert body["credit_limit"] == "0.00"
    assert User.objects.count() == users_before  # no login account
    assert AuditEvent.objects.filter(action="customer.created", target_id=body["id"]).exists()


def test_blank_phone_and_address_are_ignored_and_bad_phone_is_rejected(demo, cashier_client):
    r = create(cashier_client, {"display_name": "Sara", "phones": [""], "address": {"line1": "  "}})
    assert r.status_code == 201, r.content
    assert r.json()["contacts"] == [] and r.json()["addresses"] == []
    bad = create(cashier_client, {"display_name": "Sara", "phones": ["12"]})
    assert bad.status_code == 400
    assert "phones.0" in bad.json()["error"]["fields"]
    empty = create(cashier_client, {"display_name": "   "})
    assert empty.status_code == 400
    assert "display_name" in empty.json()["error"]["fields"]


def test_cashier_cannot_set_credit_or_terms(demo, cashier_client):
    assert create(cashier_client, {"display_name": "X", "credit_limit": "500"}).status_code == 403
    assert create(cashier_client, {"display_name": "X", "credit_terms_days": 30}).status_code == 403
    assert not Customer.objects.filter(display_name="X").exists()


def test_rider_cannot_create_customer(demo):
    r = create(client_for(demo.rider), {"display_name": "Nope"})
    assert r.status_code == 403
    assert not Customer.objects.filter(display_name="Nope").exists()


def test_same_name_and_shared_phone_make_separate_customers(demo, cashier_client, customer):
    a = create(cashier_client, {"display_name": "Ahmed Household", "phones": ["0300-1234567"]})
    assert a.status_code == 201
    assert a.json()["id"] != str(customer.id)  # never merged
    assert Customer.objects.filter(display_name="Ahmed Household").count() == 2
    assert CustomerContact.objects.filter(phone_normalized="+923001234567").count() == 2


def test_repeat_with_same_operation_id_returns_the_same_customer(demo, cashier_client):
    key = op_id()
    first = create(cashier_client, {"operation_id": key, "display_name": "Zara"}, key=key)
    again = create(cashier_client, {"operation_id": key, "display_name": "Zara"}, key=key)
    assert first.status_code == 201 and again.status_code == 201
    assert first.json()["id"] == again.json()["id"]
    assert Customer.objects.filter(display_name="Zara").count() == 1
    changed = create(cashier_client, {"operation_id": key, "display_name": "Zara B"}, key=key)
    assert changed.status_code == 409
    assert changed.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"


def test_header_key_alone_is_enough_and_mismatch_is_rejected(demo, cashier_client):
    key = op_id()
    assert create(cashier_client, {"display_name": "Hina"}, key=key).status_code == 201
    assert create(cashier_client, {"display_name": "Hina"}, key=key).status_code == 201
    assert Customer.objects.filter(display_name="Hina").count() == 1
    r = create(cashier_client, {"operation_id": op_id(), "display_name": "Hina"}, key=key)
    assert r.status_code == 400


def test_search_by_name_and_phone_with_pagination(demo, cashier_client, customer):
    for i in range(25):
        create(cashier_client, {"display_name": f"Test Person {i:02d}"})
    by_name = cashier_client.get("/api/v1/customers", {"q": "ahmed"}).json()
    assert [c["display_name"] for c in by_name["results"]] == ["Ahmed Household"]
    for q in ["0300 1234567", "03001234567", "1234567", "+923001234567"]:
        hits = cashier_client.get("/api/v1/customers", {"q": q}).json()["results"]
        assert [c["id"] for c in hits] == [str(customer.id)], q
    page1 = cashier_client.get("/api/v1/customers", {"q": "Test Person", "page_size": 10}).json()
    assert page1["count"] == 25 and len(page1["results"]) == 10 and page1["next"]
    page3 = cashier_client.get("/api/v1/customers", {"q": "Test Person", "page_size": 10, "page": 3}).json()
    assert len(page3["results"]) == 5


def _shift(demo, client):
    r = client.post("/api/v1/cash-shifts/open", {"cash_account_id": str(demo.till_cash.id), "opening_float": "0"},
                    format="json")
    assert r.status_code == 201, r.content
    return r.json()["id"]


def guest_sale(demo, shift_id, *, product=None, qty="2", apply="160.00", tendered=None, returns=None):
    product = product or demo.product_refill
    return {
        "operation_id": op_id(), "customer_id": None, "cash_shift_id": shift_id,
        "lines": [{"product_id": str(product.id), "quantity": qty}],
        "bottle_returns": returns or [],
        "payment": {"method": "CASH", "apply_amount": apply, "tendered_amount": tendered or apply, "currency": "PKR"},
    }


def test_guest_refill_sale_paid_in_full(demo, cashier_client):
    shift_id = _shift(demo, cashier_client)
    customers_before = Customer.objects.filter(is_walk_in=False).count()
    r = post_sale(cashier_client, guest_sale(demo, shift_id, tendered="500.00"))
    assert r.status_code == 201, r.content
    body = r.json()
    assert body["guest"] is True and body["account_summary"] is None
    assert body["change_due"]["amount"] == "340.00"
    assert Customer.objects.filter(is_walk_in=False).count() == customers_before  # no new customer
    assert "GUEST_SALE" in Handover.objects.get(id=body["handover_id"]).flags
    # A second guest sale reuses the one hidden walk-in record.
    assert post_sale(cashier_client, guest_sale(demo, shift_id)).status_code == 201
    assert Customer.objects.filter(is_walk_in=True).count() == 1
    # The walk-in record never shows in search or detail.
    names = [c["display_name"] for c in cashier_client.get("/api/v1/customers").json()["results"]]
    assert "Walk-in customer" not in names


@pytest.mark.parametrize("case,code", [
    ("bottle", "CUSTOMER_REQUIRED"), ("returns", "CUSTOMER_REQUIRED"), ("unpaid", "CUSTOMER_REQUIRED"),
    ("overpaid", "VALIDATION_ERROR"),
])
def test_guest_sale_limits(demo, cashier_client, case, code):
    shift_id = _shift(demo, cashier_client)
    body = {
        "bottle": guest_sale(demo, shift_id, product=demo.product_bottle, qty="1", apply="600.00"),
        "returns": guest_sale(demo, shift_id, returns=[{"container_type_id": str(demo.bottle.id), "quantity": 1}]),
        "unpaid": guest_sale(demo, shift_id, apply="0"),
        "overpaid": guest_sale(demo, shift_id, apply="500.00"),
    }[case]
    r = post_sale(cashier_client, body)
    assert r.json()["error"]["code"] == code, r.content
    assert not Handover.objects.exists()


def test_walk_in_record_cannot_be_used_directly(demo, cashier_client, owner_ctx):
    from modules.customers.services import walk_in_customer

    walk_in = walk_in_customer(owner_ctx)
    shift_id = _shift(demo, cashier_client)
    body = guest_sale(demo, shift_id)
    body["customer_id"] = str(walk_in.id)
    assert post_sale(cashier_client, body).status_code == 404
    assert cashier_client.get(f"/api/v1/customers/{walk_in.id}/account-summary").status_code == 404


def test_guest_sale_requires_cash_even_for_an_authorized_owner(demo, owner_client):
    shift_id = _shift(demo, owner_client)
    body = guest_sale(demo, shift_id)
    body["payment"].update(method="BANK_TRANSFER", reference="verified-bank-ref")
    r = post_sale(owner_client, body)
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "CUSTOMER_REQUIRED"
    assert r.json()["error"]["details"]["reason"] == "CASH_ONLY"
    assert not Handover.objects.exists()
