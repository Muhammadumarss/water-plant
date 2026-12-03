"""Concurrent shift opening returns one success and one stable business conflict, never a 500."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from rest_framework.test import APIClient

from modules.finance.models import CashShift

pytestmark = pytest.mark.django_db(transaction=True)


def test_concurrent_open_shift_returns_conflict(demo):
    barrier = Barrier(2)

    def attempt():
        client = APIClient()
        client.force_authenticate(demo.cashier)
        barrier.wait(timeout=10)
        response = client.post("/api/v1/cash-shifts/open", {
            "cash_account_id": str(demo.till_cash.id), "opening_float": "0",
        }, format="json")
        try:
            code = response.json().get("error", {}).get("code")
        finally:
            client.logout()
        return response.status_code, code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = sorted(pool.map(lambda _: attempt(), range(2)))

    assert [status for status, _ in results] == [201, 409]
    assert results[1][1] == "SHIFT_ALREADY_OPEN"
    assert CashShift.objects.filter(cash_account=demo.till_cash, status="OPEN").count() == 1
