"""Helpers for human-readable model labels (what Django Admin and logs show instead of 'Model object (uuid)').

Every label should answer two questions: what is this record, and who or what is it for or by.
Labels must never raise, so nullable relations are checked through their ``*_id`` before use."""

from datetime import date, datetime
from zoneinfo import ZoneInfo

from django.conf import settings


def _local(value):
    if isinstance(value, datetime) and value.tzinfo is not None:
        return value.astimezone(ZoneInfo(settings.BUSINESS_TIMEZONE))
    return value


def day(value) -> str:
    """'16 Nov 2026' in business time."""
    if value is None:
        return "no date"
    value = _local(value)
    return value.strftime("%d %b %Y") if isinstance(value, (date, datetime)) else str(value)


def when(value) -> str:
    """'16 Nov 2026 19:41' in business time."""
    if value is None:
        return "no date"
    value = _local(value)
    if isinstance(value, datetime):
        return value.strftime("%d %b %Y %H:%M")
    return day(value)


def who(obj, default="system") -> str:
    """Name of a nullable user/customer/etc."""
    return str(obj) if obj is not None else default


def short(value) -> str:
    """First 8 characters of an id, for records that have no better name."""
    return str(value)[:8] if value else "-"


def nice(value) -> str:
    """'PARTIALLY_RECEIVED' -> 'partially received'."""
    return str(value or "").replace("_", " ").lower()


def label_relations(model, _seen=None, _depth=0) -> list[str]:
    """select_related() paths a model's __str__ needs, so lists do not run a query per row.

    Reads the attribute chains in ``__str__`` (``self.customer.display_name`` -> ``customer``). When a
    label prints a related record directly (``f"{self.order}"``), that record's own label relations
    are included too (``order__customer``)."""
    import ast
    import inspect
    import textwrap

    seen = (_seen or set()) | {model}
    fn = model.__dict__.get("__str__")
    if fn is None or _depth > 3:
        return []
    try:
        tree = ast.parse(textwrap.dedent(inspect.getsource(fn)))
    except (OSError, TypeError, SyntaxError):
        return []

    paths: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Attribute):
            continue
        chain, cur = [], node
        while isinstance(cur, ast.Attribute):
            chain.append(cur.attr)
            cur = cur.value
        if not (isinstance(cur, ast.Name) and cur.id == "self"):
            continue
        chain.reverse()
        current, trail = model, []
        for part in chain:
            try:
                field = current._meta.get_field(part)
            except Exception:
                break
            # ``customer_id`` resolves to the same field as ``customer`` but is the raw id, not a join.
            if field.name != part:
                break
            if not (field.is_relation and (field.many_to_one or field.one_to_one) and field.concrete):
                break
            trail.append(part)
            current = field.related_model
            paths.add("__".join(trail))
        else:
            # The chain ended on a relation that is printed whole, so include its own label needs.
            if trail and current not in seen:
                for sub in label_relations(current, seen, _depth + 1):
                    paths.add("__".join(trail) + "__" + sub)
    return sorted(paths)
