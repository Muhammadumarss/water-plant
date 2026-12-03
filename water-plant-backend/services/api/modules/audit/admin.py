"""Django Admin is for authorized operational support only.
Posted ledgers and projections are read-only; corrections go through commands."""

from django.contrib import admin

from common.labels import label_relations
from modules.audit.models import AuditEvent
from modules.billing.models import CreditNote, Invoice, InvoiceBalance, InvoiceLine
from modules.catalog.models import ContainerType, DepositPolicy, PriceRule, Product
from modules.customers.models import Customer
from modules.finance.models import (
    CashAccount,
    CashMovement,
    CashShift,
    DepositAccount,
    DepositEntry,
    PaymentReceipt,
    ReceiptAllocation,
    Refund,
)
from modules.fulfillment.models import DeliveryRun, Handover
from modules.identity.models import Device, Membership, User
from modules.inventory.models import StockBucket, StockItem, StockLocation, StockMovement, StockPostingGroup
from modules.jobs.models import EventDelivery, OutboxEvent
from modules.notifications.models import Notification
from modules.orders.models import Order
from modules.organization.models import Branch, Business, ServiceArea
from modules.production.models import ProductionBatch
from modules.synchronization.models import SyncOperation


class LabelQuerysetMixin:
    """Preload the records each row's label reads, so a list page does not run a query per row."""

    def get_queryset(self, request):
        queryset = super().get_queryset(request)
        paths = label_relations(self.model)
        return queryset.select_related(*paths) if paths else queryset


class ReadOnlyAdmin(LabelQuerysetMixin, admin.ModelAdmin):
    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


READ_ONLY = [
    AuditEvent, InvoiceLine, CreditNote, PriceRule, DepositPolicy, PaymentReceipt,
    ReceiptAllocation, DepositAccount, DepositEntry, Refund, CashMovement, CashShift, Handover, StockBucket,
    StockMovement, StockPostingGroup, OutboxEvent, EventDelivery, Notification, SyncOperation, Order, DeliveryRun,
    ProductionBatch,
]
for model in READ_ONLY:
    admin.site.register(model, ReadOnlyAdmin)


@admin.register(Invoice)
class InvoiceAdmin(ReadOnlyAdmin):
    list_display = ["document_number", "customer_name_snapshot", "total", "currency", "issued_at"]
    search_fields = ["document_number", "customer_name_snapshot"]
    ordering = ["-issued_at"]


@admin.register(InvoiceBalance)
class InvoiceBalanceAdmin(ReadOnlyAdmin):
    list_display = ["customer", "invoice", "net_due", "allocated", "outstanding_amount", "status", "due_date"]
    list_filter = ["status"]
    search_fields = ["customer__display_name", "invoice__document_number"]
    list_select_related = ["customer", "invoice"]
    ordering = ["-updated_at"]

    @admin.display(description="Outstanding")
    def outstanding_amount(self, obj):
        return obj.outstanding


class NoDeleteAdmin(LabelQuerysetMixin, admin.ModelAdmin):
    def has_delete_permission(self, request, obj=None):
        return False


for model in [Business, Branch, ServiceArea, Customer, Product, ContainerType, StockItem, StockLocation,
              CashAccount, Device, Membership]:
    admin.site.register(model, NoDeleteAdmin)


@admin.register(User)
class UserAdmin(NoDeleteAdmin):
    list_display = ["username", "full_name", "is_active", "is_staff"]
    exclude = ["password"]
