"""Bill notices staff send by hand: paid, or not paid yet.

Rules proven here: the notice must match the bill's state, a repeat click sends one message, the
customer's own channel still decides, and guest bills cannot be messaged."""

from decimal import Decimal

import pytest

from infrastructure.messaging.fake import FakeAdapter
from modules.customers.models import Customer
from modules.notifications.models import Notification, NotificationPreference
from modules.organization.models import Business

from .conftest import client_for, op_id, post_sale

pytestmark = pytest.mark.django_db


def _drain():
    """Run the outbox dispatcher once: emitted events become message intents."""
    from infrastructure.outbox import process_delivery
    from modules.jobs.services import lease_due_deliveries

    for delivery_id in lease_due_deliveries():
        process_delivery(delivery_id)


def notice(client, invoice_id, kind, key=None):
    key = key or op_id()
    return client.post(f"/api/v1/invoices/{invoice_id}/notices", {"operation_id": key, "kind": kind},
                       format="json", HTTP_IDEMPOTENCY_KEY=key)


PRICE = "80.00"  # one refill on the customer's own bottle: no deposit, so the bill can stay unpaid


def bill(client, demo, customer, shift, *, apply="0"):
    """One refill sale -> one bill. apply="0" leaves it unpaid; PRICE pays it in full."""
    if apply == "0":  # an unpaid bill needs approved credit
        Customer.objects.filter(id=customer.id).update(credit_limit=Decimal("1000.00"))
    body = {
        "operation_id": op_id(), "customer_id": str(customer.id), "cash_shift_id": shift["id"],
        "lines": [{"product_id": str(demo.product_refill.id), "quantity": "1"}],
        "bottle_returns": [],
        "payment": {"method": "CASH", "apply_amount": apply, "tendered_amount": apply, "currency": "PKR"},
    }
    r = post_sale(client, body)
    assert r.status_code == 201, r.content
    return r.json()["invoice"]


def test_unpaid_bill_can_be_chased_and_paid_bill_cannot(demo, cashier_client, customer, shift):
    invoice = bill(cashier_client, demo, customer, shift, apply="0")
    assert invoice["outstanding"]["amount"] == "80.00"
    listed = cashier_client.get("/api/v1/invoices", {"q": invoice["document_number"]}).json()["results"][0]
    assert listed["outstanding"] == "80.00" and listed["can_message"] is True

    wrong = notice(cashier_client, invoice["id"], "PAID")
    assert wrong.status_code == 409
    assert wrong.json()["error"]["code"] == "BILL_NOT_PAID"
    assert wrong.json()["error"]["details"]["outstanding"] == "80.00"

    ok = notice(cashier_client, invoice["id"], "UNPAID")
    assert ok.status_code in (200, 201), ok.content
    _drain()  # the dispatcher turns the event into one message intent
    assert Notification.objects.filter(purpose="BILL_UNPAID", customer=customer).count() == 1


def test_paid_bill_gets_a_paid_notice_only(demo, cashier_client, customer, shift):
    invoice = bill(cashier_client, demo, customer, shift, apply="80.00")
    assert notice(cashier_client, invoice["id"], "PAID").status_code in (200, 201)
    _drain()  # the dispatcher turns the event into one message intent
    assert Notification.objects.filter(purpose="BILL_PAID", customer=customer).count() == 1

    again = notice(cashier_client, invoice["id"], "UNPAID")
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "BILL_ALREADY_PAID"


def test_repeat_click_with_the_same_operation_id_sends_one_message(demo, cashier_client, customer, shift):
    invoice = bill(cashier_client, demo, customer, shift)
    key = op_id()
    first = notice(cashier_client, invoice["id"], "UNPAID", key=key)
    second = notice(cashier_client, invoice["id"], "UNPAID", key=key)
    assert first.status_code in (200, 201) and second.status_code in (200, 201)
    _drain()  # the dispatcher turns the event into one message intent
    assert Notification.objects.filter(purpose="BILL_UNPAID").count() == 1

    changed = notice(cashier_client, invoice["id"], "PAID", key=key)
    assert changed.status_code == 409
    assert changed.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"


def test_notice_goes_on_the_customers_own_channel_only(demo, cashier_client, owner_client, customer, shift):
    Business.objects.filter(id=demo.business.id).update(default_message_channel="WHATSAPP")
    r = owner_client.patch("/api/v1/me/notification-preference",
                           {"customer_id": str(customer.id), "selected_channel": "SMS", "consent": True},
                           format="json")
    assert r.status_code == 200, r.content

    invoice = bill(cashier_client, demo, customer, shift)
    assert notice(cashier_client, invoice["id"], "UNPAID").status_code in (200, 201)
    from infrastructure.notify import submit

    _drain()

    n = Notification.objects.get(purpose="BILL_UNPAID")
    submit(n.id)
    n.refresh_from_db()
    # The customer chose SMS, so SMS it is: the business default (WhatsApp) does not override it,
    # and exactly one message goes out. No automatic second channel.
    assert n.channel == "SMS" and n.state == "ACCEPTED_BY_PROVIDER"
    assert len(FakeAdapter.sent) == 1
    assert invoice["document_number"] in FakeAdapter.sent[0]["body"]


def test_no_consent_means_the_message_is_not_sent(demo, cashier_client, customer, shift):
    invoice = bill(cashier_client, demo, customer, shift)
    assert NotificationPreference.objects.filter(customer=customer).exists() is False
    Business.objects.filter(id=demo.business.id).update(default_message_channel="WHATSAPP")
    assert notice(cashier_client, invoice["id"], "UNPAID").status_code in (200, 201)
    from infrastructure.notify import submit

    _drain()

    n = Notification.objects.get(purpose="BILL_UNPAID")
    submit(n.id)
    n.refresh_from_db()
    # A configured business default is not a substitute for this customer's consent.
    assert n.channel == "NONE" and n.state == "CANCELLED" and FakeAdapter.sent == []


def test_a_bill_paid_before_dispatch_does_not_get_the_unpaid_message(demo, cashier_client, customer, shift):
    invoice = bill(cashier_client, demo, customer, shift)
    assert notice(cashier_client, invoice["id"], "UNPAID").status_code in (200, 201)
    paid = cashier_client.post("/api/v1/payments/receive",
                               {"operation_id": op_id(), "customer_id": str(customer.id), "amount": "80.00",
                                "method": "CASH", "cash_shift_id": shift["id"]}, format="json")
    assert paid.status_code in (200, 201), paid.content

    from infrastructure.notify import submit

    _drain()

    n = Notification.objects.get(purpose="BILL_UNPAID")
    submit(n.id)
    n.refresh_from_db()
    assert n.state == "CANCELLED" and FakeAdapter.sent == []


def test_guest_bill_cannot_be_messaged(demo, cashier_client):
    from .test_customers import _shift, guest_sale

    shift_id = _shift(demo, cashier_client)
    r = post_sale(cashier_client, guest_sale(demo, shift_id))
    assert r.status_code == 201, r.content
    invoice = r.json()["invoice"]
    listed = cashier_client.get("/api/v1/invoices", {"q": invoice["document_number"]}).json()["results"][0]
    assert listed["can_message"] is False  # a guest bill has nobody to message

    blocked = notice(cashier_client, invoice["id"], "PAID")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "CUSTOMER_REQUIRED"
    assert not Notification.objects.filter(purpose="BILL_PAID").exists()


def test_rider_cannot_send_bill_notices(demo, cashier_client, customer, shift):
    invoice = bill(cashier_client, demo, customer, shift)
    assert notice(client_for(demo.rider), invoice["id"], "UNPAID").status_code == 403
    assert not Notification.objects.filter(purpose="BILL_UNPAID").exists()


def test_bills_list_filters_by_state_and_search(demo, cashier_client, customer, shift):
    unpaid = bill(cashier_client, demo, customer, shift, apply="0")
    paid = bill(cashier_client, demo, customer, shift, apply="80.00")

    only_unpaid = cashier_client.get("/api/v1/invoices", {"status": "UNPAID"}).json()["results"]
    ids = [i["id"] for i in only_unpaid]
    assert unpaid["id"] in ids and paid["id"] not in ids
    assert only_unpaid[0]["customer_name"] == "Ahmed Household"

    by_number = cashier_client.get("/api/v1/invoices", {"q": paid["document_number"]}).json()["results"]
    assert [i["id"] for i in by_number] == [paid["id"]]
    by_name = cashier_client.get("/api/v1/invoices", {"q": "ahmed"}).json()["count"]
    assert by_name >= 2


def test_same_operation_id_cannot_be_reused_for_another_bill(demo, cashier_client, customer, shift):
    first = bill(cashier_client, demo, customer, shift)
    second = bill(cashier_client, demo, customer, shift)
    key = op_id()
    assert notice(cashier_client, first["id"], "UNPAID", key=key).status_code == 201
    conflict = notice(cashier_client, second["id"], "UNPAID", key=key)
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"


def test_fresh_operation_can_send_a_second_reminder(demo, cashier_client, customer, shift):
    invoice = bill(cashier_client, demo, customer, shift)
    first = notice(cashier_client, invoice["id"], "UNPAID")
    second = notice(cashier_client, invoice["id"], "UNPAID")
    assert first.status_code == 201 and second.status_code == 201
    _drain()
    assert Notification.objects.filter(purpose="BILL_UNPAID", customer=customer).count() == 2


def test_business_default_does_not_replace_customer_consent(demo, cashier_client, customer, shift):
    Business.objects.filter(id=demo.business.id).update(default_message_channel="WHATSAPP")
    invoice = bill(cashier_client, demo, customer, shift)
    assert notice(cashier_client, invoice["id"], "UNPAID").status_code == 201
    _drain()

    from infrastructure.notify import submit

    n = Notification.objects.get(purpose="BILL_UNPAID")
    submit(n.id)
    n.refresh_from_db()
    assert n.channel == "NONE" and n.state == "CANCELLED"
    assert FakeAdapter.sent == []


def test_problem_message_filter_and_count_are_server_side(demo, cashier_client, customer):
    from modules.jobs.models import OutboxEvent

    for i, state in enumerate(["FAILED", "UNKNOWN", "CANCELLED", "DELIVERED"]):
        event = OutboxEvent.objects.create(business=demo.business, aggregate_type="test", aggregate_id=op_id(),
                                           aggregate_version=1, event_type=f"test.{i}", payload={})
        Notification.objects.create(business=demo.business, event=event, customer=customer,
                                    purpose="PAYMENT_RECEIVED", channel="NONE", recipient="", language="en",
                                    state=state)
    result = cashier_client.get("/api/v1/notifications", {"problem": "true", "page_size": 2}).json()
    assert result["count"] == 3 and len(result["results"]) == 2 and result["next"]
    assert {row["state"] for row in result["results"]}.issubset({"FAILED", "UNKNOWN", "CANCELLED"})
