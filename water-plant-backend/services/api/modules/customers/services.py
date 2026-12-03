import re

from django.db import IntegrityError, transaction
from django.db.models import Q

from common.errors import NotFound, ValidationFailed
from common.money import money
from common.phone import normalize_phone

from .models import Customer, CustomerAccountLink, CustomerAddress, CustomerContact, CustomerCreditAccount

NAME_MAX = 200
WALK_IN_NAME = "Walk-in customer"


def create_customer(ctx, *, display_name, customer_type="INDIVIDUAL", phones=(), address=None,
                    credit_limit="0", credit_terms_days=0, notes="") -> Customer:
    name = (display_name or "").strip()
    if not name:
        raise ValidationFailed(fields={"display_name": ["Enter the customer's name."]})
    if len(name) > NAME_MAX:
        raise ValidationFailed(fields={"display_name": [f"Use {NAME_MAX} letters or fewer."]})
    if credit_limit and money(credit_limit) > 0:
        ctx.require("credit.approve")
    # Blank phone boxes are not phones. Each real one must look like a phone number.
    phones = [p for p in phones if str(p or "").strip()]
    normalized_phones = []
    for index, phone in enumerate(phones):
        normalized = normalize_phone(phone)
        if not 10 <= len(normalized) - 1 <= 15:
            raise ValidationFailed(fields={f"phones.{index}": ["Enter a valid phone number."]})
        normalized_phones.append((phone, normalized))
    if address is not None and not (address.get("line1") or "").strip():
        address = None  # an empty address box means "no address yet"
    customer = Customer.objects.create(
        business=ctx.business, display_name=name, customer_type=customer_type,
        credit_limit=money(credit_limit or 0), credit_terms_days=credit_terms_days, notes=notes,
        created_by=ctx.user,
    )
    CustomerCreditAccount.objects.create(business=ctx.business, customer=customer)
    for index, (raw, normalized) in enumerate(normalized_phones):
        CustomerContact.objects.create(business=ctx.business, customer=customer, phone_raw=raw,
                                       phone_normalized=normalized, is_primary=index == 0)
    if address:
        allowed = {k: str(v).strip() for k, v in address.items() if k in {"line1", "area", "landmark"}}
        CustomerAddress.objects.create(business=ctx.business, customer=customer, is_default=True, **allowed)
    return customer


def walk_in_customer(ctx) -> Customer:
    """The business's one guest record, created on first use. Safe under concurrent first use."""
    existing = Customer.objects.filter(business=ctx.business, is_walk_in=True).first()
    if existing is not None:
        return existing
    try:
        with transaction.atomic():  # savepoint: a lost race must not break the caller's transaction
            customer = Customer.objects.create(business=ctx.business, display_name=WALK_IN_NAME, is_walk_in=True,
                                               created_by=ctx.user)
            CustomerCreditAccount.objects.create(business=ctx.business, customer=customer)
            return customer
    except IntegrityError:
        return Customer.objects.get(business=ctx.business, is_walk_in=True)


def get_customer(ctx, customer_id) -> Customer:
    customer = Customer.objects.filter(business=ctx.business, id=customer_id, is_walk_in=False).first()
    if customer is None or not can_view_customer(ctx, customer):
        raise NotFound()
    return customer


def can_view_customer(ctx, customer) -> bool:
    if customer.business_id != ctx.business_id:
        return False
    if ctx.is_customer:
        return CustomerAccountLink.objects.filter(
            user=ctx.user, customer=customer, revoked_at__isnull=True
        ).exists()
    return ctx.has("customer.view") or ctx.has("sale.counter")


def scoped_customers(ctx):
    qs = Customer.objects.filter(business=ctx.business)
    if ctx.is_customer:
        return qs.filter(account_links__user=ctx.user, account_links__revoked_at__isnull=True).distinct()
    ctx.require("customer.view", "sale.counter", "delivery.assigned")
    if ctx.role == "RIDER":
        # Riders only see customers on their assigned stops.
        return qs.filter(orders__delivery_stops__run__rider=ctx.user).distinct()
    return qs


def search_customers(ctx, query: str | None):
    """Name contains the text, or a phone contains the typed digits ("0300 123", "1234567", "+92300...").
    The walk-in guest record never appears."""
    qs = scoped_customers(ctx).filter(is_walk_in=False, is_active=True)
    query = (query or "").strip()
    if query:
        condition = Q(display_name__icontains=query)
        normalized = normalize_phone(query)
        if len(normalized) >= 6:
            condition |= Q(contacts__phone_normalized__startswith=normalized)
        digits = re.sub(r"\D", "", query).lstrip("0")
        if len(digits) >= 4:
            condition |= Q(contacts__phone_normalized__contains=digits)
        qs = qs.filter(condition).distinct()
    return qs.order_by("display_name", "id")


def link_account(ctx, *, customer, user, relationship="account_holder") -> CustomerAccountLink:
    ctx.require("customer.manage")
    if user.contact_verified_at is None:
        raise ValidationFailed("The portal user must verify their contact before linking.",
                               fields={"user_id": ["Contact not verified."]})
    link, _ = CustomerAccountLink.objects.get_or_create(
        business=ctx.business, user=user, customer=customer, revoked_at=None,
        defaults={"relationship": relationship, "linked_by": ctx.user},
    )
    return link


def lock_credit_account(customer) -> CustomerCreditAccount:
    account = CustomerCreditAccount.objects.select_for_update().filter(customer=customer).first()
    if account is None:
        CustomerCreditAccount.objects.get_or_create(business_id=customer.business_id, customer=customer)
        account = CustomerCreditAccount.objects.select_for_update().get(customer=customer)
    return account
